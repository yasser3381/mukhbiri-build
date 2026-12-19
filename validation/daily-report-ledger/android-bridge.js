'use strict';
// طبقة أندرويد: تُعرّف window.mukhbiriAPI بنفس عقد نسخة سطح المكتب (preload.js)
// فتعمل بقية الواجهة دون تعديل. تُفعَّل داخل تطبيق Capacitor فقط.
(function () {
  var C = window.Capacitor;
  if (!C || !C.isNativePlatform || !C.isNativePlatform()) return;
  var P = C.Plugins || {};
  var LanSync = P.MukhbiriLanSync;
  var OwnerAuth = P.MukhbiriOwnerAuth, OwnerIdentity = P.MukhbiriOwnerIdentity, OwnerData = P.MukhbiriOwnerData, MigrationBackup = P.MukhbiriMigrationBackup, MigrationBackupLock = P.MukhbiriMigrationBackupLock, SecureStore = P.MukhbiriSecureStore; var RootRecovery = P.MukhbiriRootRecovery;
  var FS = P.Filesystem, Share = P.Share, LN = P.LocalNotifications, Http = P.CapacitorHttp, DocumentShare = P.MukhbiriDocumentShare;

  var NOTIF_CHANNEL = 'mukhbiri_requests_sound_v1';
  var KEY = 'madrasati_lab_sim_v1';
  var DIR = 'DATA';
  var MAIN = 'mukhbiri-data.json';
  var MAX_BACKUPS = 30, ARCHIVE_DAYS = 365, BACKUP_EVERY_MS = 10 * 60 * 1000;
  var HOSTS = ['marw.gov.dz', 'www.marw.gov.dz', 'api.alquran.cloud', 'docs.google.com'];

  function hostAllowed(h) { return HOSTS.indexOf(h) !== -1 || /\.googleusercontent\.com$/.test(h); }
  function msg(e) { return (e && e.message) || String(e); }
  function two(n) { return String(n).padStart(2, '0'); }
  function dayKey(d) { return d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()); }
  function toast(t) {
    var el = document.getElementById('toast');
    if (!el) { try { alert(t); } catch (_) {} return; }
    el.textContent = t; el.classList.add('show');
    setTimeout(function () { el.classList.remove('show'); }, 3000);
  }

  /* ---------- الحفظ على ذاكرة الجهاز: ملف رئيسي + نسخ احتياطية + أرشيف يومي ---------- */
  var ready = Promise.resolve(false), chain = Promise.resolve(), pending = null, lastBackup = 0;
  var lanSyncPersistence = null, lanSyncPersistenceOpening = null;

  // Archive browsing is read-only: fail closed if the session flag cannot be inspected.
  function archiveViewActive() {
    try { return !!(window.sessionStorage && window.sessionStorage.getItem('mk_archive_view')); }
    catch (_) { return true; }
  }

  async function pruneDir(path, keep, test) {
    var r = await FS.readdir({ path: path, directory: DIR });
    var names = (r.files || []).map(function (f) { return typeof f === 'string' ? f : f.name; }).filter(test).sort();
    for (var i = 0; i < names.length - keep; i++) {
      await FS.deleteFile({ path: path + '/' + names[i], directory: DIR }).catch(function () {});
    }
  }
  async function doSave(text) {
    var persistence = await ensureLanSyncPersistence();
    var committed = await persistence.save(text);
    if (!committed || committed.ok !== true || typeof committed.text !== 'string') {
      throw new Error('لم يُرجع مخزن العمليات نصاً ملتزماً يمكن استخدامه بأمان.');
    }
    var committedText = committed.text;
    try { window.localStorage.setItem(KEY, committedText); } catch (_) { /* durable commit remains authoritative */ }
    // The encrypted journal and full-state snapshot have both passed durable read-back.
    // Legacy backup/archive files remain best-effort recovery copies, never the commit point.
    var now = Date.now(), d = new Date(now);
    // journal + encrypted full-state snapshot هما نقطة الالتزام؛ النسخ المحلية المساندة best-effort فقط.
    if (now - lastBackup > BACKUP_EVERY_MS) {
      try {
        var stamp = d.toISOString().replace(/[:.]/g, '-');
        await FS.writeFile({ path: 'backups/mukhbiri-data-' + stamp + '.json', data: committedText, directory: DIR, encoding: 'utf8', recursive: true });
        lastBackup = now; // لا نحدّث المؤقت إلا بعد نجاح إنشاء النسخة؛ كي يعاد المحاولة عند فشل الكتابة.
        await pruneDir('backups', MAX_BACKUPS, function (n) { return /^mukhbiri-data-.*\.json$/.test(n); }).catch(function () {});
      } catch (_) { /* فشل النسخة الدورية لا يلغي نجاح كتابة الملف الرئيسي؛ وتبقى إعادة المحاولة ممكنة. */ }
    }
    var arch = 'archive/daily-' + dayKey(d) + '.json';
    var exists = true;
    try { await FS.stat({ path: arch, directory: DIR }); } catch (_) { exists = false; }
    if (!exists) {
      try {
        await FS.writeFile({ path: arch, data: committedText, directory: DIR, encoding: 'utf8', recursive: true });
        await pruneDir('archive', ARCHIVE_DAYS, function (n) { return /^daily-\d{4}-\d{2}-\d{2}\.json$/.test(n); }).catch(function () {});
      } catch (_) { /* الأرشيف اليومي مساند؛ لا يغيّر نتيجة حفظ البيانات المشفرة. */ }
    }
    return committed;
  }
  function saveData(text) {
    if (archiveViewActive()) return Promise.resolve({ ok: false, error: 'لا يمكن حفظ بيانات العمل أثناء تصفح الأرشيف.' });
    return authSessionStatus().then(function (session) {
      if (!session || session.ok !== true || session.role !== 'OWNER') {
        return { ok: false, error: 'يلزم فتح جلسة المالك قبل حفظ البيانات الدائمة.' };
      }
      return queueSaveData(text);
    }).catch(function (error) {
      return { ok: false, error: msg(error) };
    });
  }
  function queueSaveData(text) {
    if (archiveViewActive()) return Promise.resolve({ ok: false, error: 'لا يمكن حفظ بيانات العمل أثناء تصفح الأرشيف.' });
    if (!validStateText(text)) return Promise.resolve({ ok: false, error: 'بنية بيانات غير صالحة — لم يُحفظ شيء' });
    // أثناء فحص الاسترجاع عند الإقلاع تُؤجَّل الكتابة؛ وإن حدث استرجاع تُهمل لأنها بيانات قديمة.
    pending = text; // الحفظ المتتابع يُدمج: يُكتب آخر نص فقط
    chain = chain.then(function () { return ready; }).then(function (restored) {
      // Re-check after the startup wait: archive mode may have opened while this save was queued.
      if (archiveViewActive()) {
        pending = null;
        return { ok: false, error: 'أُلغي الحفظ لأن التطبيق انتقل إلى وضع تصفح الأرشيف.' };
      }
      if (restored) {
        pending = null;
        return { ok: false, error: 'توجد مصالحة أو استعادة معلّقة؛ لم يُسمح بالكتابة فوق النسخة الدائمة' };
      }
      if (pending === null) return { ok: true };
      var t = pending; pending = null;
      return doSave(t).then(function (result) { return { ok: true, text: result && result.text }; }, function (e) { return { ok: false, error: msg(e) }; });
    });
    return chain;
  }
  function validStateText(text) {
    try {
      var state = JSON.parse(text);
      return !!state && typeof state === 'object' && !Array.isArray(state)
        && !!state.settings && typeof state.settings === 'object'
        && !!state.reference && typeof state.reference === 'object';
    } catch (_) { return false; }
  }
  var MAX_BACKUP_BYTES = 25 * 1024 * 1024;
  function isMissingFileError(error) {
    var code = error && (error.code || error.errorCode);
    var message = String(error && error.message || error || '');
    return code === 'ENOENT' || code === 'OS-PLUG-FILE-0008'
      || /file does not exist|no such file or directory/i.test(message);
  }
  async function readBoundedStateFile(filePath) {
    try {
      var info = await FS.stat({ path: filePath, directory: DIR });
      if (!info || !Number.isSafeInteger(info.size) || info.size < 0 || info.size > MAX_BACKUP_BYTES) return null;
      var saved = await FS.readFile({ path: filePath, directory: DIR, encoding: 'utf8' });
      return saved && typeof saved.data === 'string' && validStateText(saved.data) ? saved.data : null;
    } catch (error) {
      // الغياب الحقيقي مسموح في التثبيت الجديد؛ أما أخطاء الصلاحيات/التخزين فيجب أن توقف المصالحة.
      if (isMissingFileError(error)) return null;
      throw error;
    }
  }
  async function preserveDataConflict(input) {
    if (!input || !validStateText(input.local) || !validStateText(input.durable)) {
      throw new Error('لا يمكن حفظ التعارض: إحدى النسختين لا تطابق بنية بيانات التطبيق.');
    }
    var session = await authSessionStatus();
    if (!session || session.ok !== true || session.role !== 'OWNER') throw new Error('يلزم فتح جلسة المالك لحفظ نسختي التعارض.');
    var stamp = new Date().toISOString().replace(/[:.]/g, '-') + '-' + Math.random().toString(36).slice(2, 10);
    var localPath = 'conflicts/conflict-' + stamp + '-local.json';
    var durablePath = 'conflicts/conflict-' + stamp + '-durable.json';
    await FS.writeFile({ path: localPath, data: input.local, directory: DIR, encoding: 'utf8', recursive: true });
    await FS.writeFile({ path: durablePath, data: input.durable, directory: DIR, encoding: 'utf8', recursive: true });
    var localCheck = await FS.readFile({ path: localPath, directory: DIR, encoding: 'utf8' });
    var durableCheck = await FS.readFile({ path: durablePath, directory: DIR, encoding: 'utf8' });
    if (!localCheck || localCheck.data !== input.local || !durableCheck || durableCheck.data !== input.durable) {
      throw new Error('تعذّر التحقق من نسختي التعارض؛ لم يُسمح باستبدال أي نسخة.');
    }
    return { ok: true, local: localPath, durable: durablePath };
  }
  async function resolveDataConflict(input) {
    if (!input || typeof input.useDurable !== 'boolean') throw new Error('اختيار نسخة التعارض غير صالح.');
    await preserveDataConflict(input);
    var session = await authSessionStatus();
    if (!session || session.ok !== true || session.role !== 'OWNER') throw new Error('انتهت جلسة المالك قبل اعتماد النسخة؛ بقيت نسختا التعارض محفوظتين.');
    var selected = input.useDurable ? input.durable : input.local;
    // لا نمسح أو نستبدل أي مصدر قبل حفظ النسختين والتحقق من قراءتهما.
    await doSave(selected);
    // أُنجزت المصالحة؛ أزل حالة الحجب كي تستأنف عمليات الحفظ اللاحقة.
    pending = null;
    ready = Promise.resolve(false);
    return { ok: true, selected: input.useDurable ? 'durable' : 'local' };
  }

  async function listDataConflicts() {
    var session = await authSessionStatus();
    if (!session || session.ok !== true || session.role !== 'OWNER') throw new Error('يلزم فتح جلسة المالك لاستعراض نسخ الاسترداد.');
    var grouped = Object.create(null);
    var listing;
    try {
      listing = await FS.readdir({ path: 'conflicts', directory: DIR });
    } catch (readError) {
      // قد لا يكون مجلد التعارض قد أُنشئ بعد على جهاز جديد؛ أنشئه ثم أعد القراءة.
      // إذا كان السبب صلاحية أو خطأ تخزين حقيقياً فسيفشل الإنشاء/إعادة القراءة وتبقى الحماية قائمة.
      await FS.mkdir({ path: 'conflicts', directory: DIR, recursive: true });
      listing = await FS.readdir({ path: 'conflicts', directory: DIR });
    }
    var names = (listing.files || []).map(function (f) { return typeof f === 'string' ? f : f.name; });
    names.forEach(function (name) {
      var match = /^conflict-([A-Za-z0-9T Z._-]{1,100})-(local|durable)\.json$/.exec(name);
      if (!match) return;
      var entry = grouped[match[1]] || { id: match[1], local: null, durable: null };
      entry[match[2]] = { path: 'conflicts/' + name, valid: false, size: null };
      grouped[match[1]] = entry;
    });
    var entries = Object.keys(grouped).map(function (id) { return grouped[id]; });
    for (var i = 0; i < entries.length; i++) {
      for (var kind of ['local', 'durable']) {
        var item = entries[i][kind];
        if (!item) continue;
        try {
          var info = await FS.stat({ path: item.path, directory: DIR });
          item.size = info && Number.isSafeInteger(info.size) ? info.size : null;
          item.valid = (await readBoundedStateFile(item.path)) !== null;
          if (info && info.mtime) item.modifiedAt = info.mtime;
        } catch (_) { item.valid = false; }
      }
      entries[i].restorable = !!(entries[i].local && entries[i].local.valid && entries[i].durable && entries[i].durable.valid);
    }
    entries.sort(function (a, b) { return b.id.localeCompare(a.id); });
    return entries;
  }

  async function restoreDataConflict(input) {
    if (!input || typeof input.id !== 'string' || !/^[A-Za-z0-9T Z._-]{1,100}$/.test(input.id) || typeof input.useDurable !== 'boolean') {
      throw new Error('معرّف أو اختيار نسخة الاسترداد غير صالح.');
    }
    var session = await authSessionStatus();
    if (!session || session.ok !== true || session.role !== 'OWNER') throw new Error('يلزم فتح جلسة المالك لاستعادة نسخة محفوظة.');
    var local = await readBoundedStateFile('conflicts/conflict-' + input.id + '-local.json');
    var durable = await readBoundedStateFile('conflicts/conflict-' + input.id + '-durable.json');
    if (!local || !durable) throw new Error('زوج نسخ الاسترداد غير مكتمل أو غير صالح؛ لم تتغير البيانات الحالية.');
    return resolveDataConflict({ local: local, durable: durable, useDurable: input.useDurable });
  }

  async function loadLegacyData() {
    var main = await readBoundedStateFile(MAIN);
    if (main !== null) return main;
    // إذا فُقد الملف الرئيسي أو تلف، جرّب النسخ الدورية من الأحدث إلى الأقدم.
    for (var dirs of [
      { path: 'backups', test: function (n) { return /^mukhbiri-data-.*\.json$/.test(n); } },
      { path: 'archive', test: function (n) { return /^daily-\d{4}-\d{2}-\d{2}\.json$/.test(n); } }
    ]) {
      var listing;
      try {
        listing = await FS.readdir({ path: dirs.path, directory: DIR });
      } catch (error) {
        if (isMissingFileError(error)) continue;
        throw error;
      }
      var names = (listing.files || []).map(function (f) { return typeof f === 'string' ? f : f.name; }).filter(dirs.test).sort().reverse();
      for (var i = 0; i < names.length; i++) {
        var restored = await readBoundedStateFile(dirs.path + '/' + names[i]);
        if (restored !== null) return restored;
      }
    }
    return null;
  }

  async function loadData() {
    if (lanSyncPersistence) {
      var coordinated = await lanSyncPersistence.load();
      if (coordinated !== null && coordinated !== undefined) return coordinated;
    }
    return loadLegacyData();
  }

  /* ---------- الشبكة (أصلية، بلا قيود CORS) مع القائمة المسموحة نفسها ---------- */
  function get(url) {
    var u = new URL(String(url).trim());
    if (u.protocol !== 'https:' || !hostAllowed(u.hostname)) return Promise.reject(new Error('عنوان غير مسموح'));
    return Http.get({ url: u.toString(), responseType: 'text', headers: { 'Accept': 'text/csv,text/plain;q=0.9,*/*;q=0.8' }, connectTimeout: 8000, readTimeout: 12000 })
      .then(function (r) {
        if (r.status >= 400) throw new Error('HTTP ' + r.status);
        return typeof r.data === 'string' ? r.data : JSON.stringify(r.data);
      });
  }
  function httpGet(url) {
    return get(url).then(function (body) { return { ok: true, body: body }; }, function (e) { return { ok: false, error: msg(e) }; });
  }

  // طلبات API للوحة إدارة الوسائل: مضيف ومسارات محددة فقط، مع إعادة نتيجة موحدة.
  async function httpRequest(input) {
    try {
      // لا تسمح للصفحات الخارجية باستخدام جسر API أو رمز جلسة المدير.
      if (!window.location || window.location.origin !== 'https://localhost') throw new Error('مصدر التطبيق غير موثوق');
      // Mirror Windows Main Process: every Worker administration request,
      // including setup/login, is available only inside an active local OWNER session.
      if (!OwnerAuth || typeof OwnerAuth.touchSession !== 'function') throw new Error('مصادقة المالك الأصلية غير متاحة؛ أُوقف اتصال الإدارة.');
      var ownerSession = await OwnerAuth.touchSession();
      if (!ownerSession || ownerSession.state !== 'UNLOCKED') throw new Error('يلزم تسجيل دخول المالك المحلي قبل الاتصال بخدمة الإدارة.');
      if (!input || typeof input !== 'object') throw new Error('طلب غير صالح');
      var u = new URL(String(input.url || '').trim());
      if (u.protocol !== 'https:' || u.hostname !== 'talabat-alwasail-api.doubaabdelbassit.workers.dev'
          || u.port || u.username || u.password || u.hash || !u.pathname.startsWith('/api/v1/')) {
        throw new Error('عنوان خدمة الطلبات غير مسموح');
      }
      var method = String(input.method || 'GET').toUpperCase();
      if (['GET', 'POST', 'PATCH'].indexOf(method) === -1) throw new Error('طريقة الطلب غير مسموحة');
      var route = u.pathname;
      var routeAllowed =
        (method === 'GET' && ['/api/v1/admin/setup-status', '/api/v1/admin/teachers', '/api/v1/admin/requests'].indexOf(route) !== -1)
        || (method === 'POST' && ['/api/v1/admin/setup', '/api/v1/admin/login', '/api/v1/admin/teachers', '/api/v1/auth/logout'].indexOf(route) !== -1)
        || (method === 'PATCH' && (/^\/api\/v1\/admin\/teachers\/[A-Za-z0-9_-]{1,128}$/.test(route)
          || /^\/api\/v1\/admin\/requests\/[A-Za-z0-9_-]{1,128}$/.test(route)));
      if (!routeAllowed) throw new Error('مسار API غير مدرج ضمن عمليات إدارة تطبيق الأستاذ المسموحة');
      var headers = { 'Content-Type': 'application/json', 'Accept': 'application/json' };
      var auth = input.headers && input.headers.authorization ? String(input.headers.authorization) : '';
      if (auth) {
        if (auth.length > 2048 || !/^Bearer [A-Za-z0-9_-]{30,}$/.test(auth)) throw new Error('رمز جلسة غير صالح');
        headers.Authorization = auth;
      }
      var body = method === 'GET' ? undefined : String(input.body || '');
      if (body && new TextEncoder().encode(body).length > 24 * 1024) throw new Error('حجم الطلب أكبر من المسموح');
      if (!Http || typeof Http.request !== 'function') throw new Error('قناة الاتصال الآمنة غير متاحة في هذا الإصدار.');
      var response = await Http.request({
        url: u.toString(), method: method, headers: headers, data: body,
        responseType: 'text', connectTimeout: 10000, readTimeout: 15000, disableRedirects: true
      });
      var responseBody = typeof response.data === 'string' ? response.data : JSON.stringify(response.data == null ? {} : response.data);
      if (new TextEncoder().encode(responseBody).length > 512 * 1024) throw new Error('استجابة الخدمة أكبر من المسموح');
      return { ok: response.status >= 200 && response.status < 300, status: response.status, body: responseBody };
    } catch (e) {
      return { ok: false, status: 0, error: msg(e) };
    }
  }
  var calCache = null;
  function getCalendar() {
    if (calCache && Date.now() - calCache.at < 6 * 3600 * 1000) return Promise.resolve(calCache.data);
    return get('https://marw.gov.dz/').then(function (html) {
      var p = window.MukhbiriCalendar && window.MukhbiriCalendar.parseHijriGregorian(html);
      if (!p) throw new Error('لم يُعثر على التاريخ في الصفحة');
      var data = { ok: true, hijri: p.hijri, gregorian: p.gregorian, source: 'marw' };
      calCache = { at: Date.now(), data: data };
      return data;
    }).catch(function (e) { return { ok: false, error: msg(e) }; });
  }

  /* ---------- الإشعارات ---------- */
  function hashId(str) { var h = 2166136261; str = String(str); for (var i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0) % 2000000000; }
  // إلغاء إشعار طلب (الظاهر في الشريط أو المجدول) عند معالجته من داخل التطبيق
  async function cancelNotify(key) {
    try {
      var id = hashId(key);
      try { await LN.removeDeliveredNotifications({ notifications: [{ id: id }] }); } catch (_) {}
      try { await LN.cancel({ notifications: [{ id: id }] }); } catch (_) {}
      return { ok: true };
    } catch (_) { return { ok: false }; }
  }
  async function notify(title, body, extra, largeBody) {
    try {
      var perm = await LN.checkPermissions();
      if (perm.display !== 'granted') perm = await LN.requestPermissions();
      if (perm.display !== 'granted') return { ok: false };
      await LN.schedule({ notifications: [{ id: (extra && extra.key) ? hashId(extra.key) : Date.now() % 2000000000, title: String(title).slice(0, 100), body: String(body).slice(0, 200), largeBody: largeBody ? String(largeBody).slice(0, 600) : undefined, channelId: NOTIF_CHANNEL, extra: extra || null }] });
      return { ok: true };
    } catch (_) { return { ok: false }; }
  }
  // الضغط على الإشعار يفتح الإجراء المرتبط به (مثل تقرير الطلب)
  try {
    if (LN && LN.addListener) {
      LN.addListener('localNotificationActionPerformed', function (e) {
        var x = e && e.notification && e.notification.extra;
        if (x) { window.__mkNotifAction = x; window.dispatchEvent(new CustomEvent('mk-notif', { detail: x })); }
      });
    }
  } catch (_) {}

  /* ---------- الملفات: حفظ ومشاركة عبر قائمة أندرويد (Drive / الملفات / واتساب / الطباعة) ---------- */
  function blobToBase64(blob) {
    return new Promise(function (res, rej) {
      var r = new FileReader();
      r.onload = function () { res(String(r.result).split(',')[1]); };
      r.onerror = function () { rej(r.error); };
      r.readAsDataURL(blob);
    });
  }
  async function shareFile(name, base64) {
    var safe = String(name).replace(/[\/:*?"<>|]/g, '-');
    var path = 'exports/' + safe;
    await FS.writeFile({ path: path, data: base64, directory: 'CACHE', recursive: true });
    var u = await FS.getUri({ path: path, directory: 'CACHE' });
    await Share.share({ title: safe, url: u.uri, dialogTitle: 'حفظ أو مشاركة الملف' });
  }
  function saveFile(name, base64) {
    return shareFile(name, base64).then(function () { return { ok: true }; }, function (e) {
      return /cancel/i.test(msg(e)) ? { ok: false, canceled: true } : { ok: false, error: msg(e) };
    });
  }
  async function createDocumentShare(name) {
    if (!DocumentShare || !DocumentShare.createSession) return { ok: false, error: 'ميزة مشاركة الوثائق المحلية غير متاحة في هذه النسخة.' };
    try { return await DocumentShare.createSession({ name: String(name || 'وثيقة') }); }
    catch (e) { return { ok: false, error: msg(e) }; }
  }
  async function publishDocumentPdf(token, name, base64) {
    if (!token) return { ok: false, error: 'لا يوجد رمز مشاركة لهذه الوثيقة.' };
    if (!DocumentShare || !DocumentShare.publishPdf) return { ok: false, error: 'خدمة مشاركة PDF المحلية غير متاحة.' };
    try { return await DocumentShare.publishPdf({ token: token, name: name, base64: base64 }); }
    catch (e) { return { ok: false, error: msg(e) }; }
  }
  function documentPdfName(title) {
    var dateName = new Intl.DateTimeFormat('ar-DZ', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date());
    var cleanTitle = String(title || 'وثيقة').replace(/[\\\/:*?"<>|]/g, '-').trim();
    return cleanTitle + ' ' + dateName + '.pdf';
  }
  // أي تحميل عبر <a download> (PDF، Excel، Word، JSON) يُحوَّل إلى مشاركة ملف
  function handleDownload(a) {
    var name = a.getAttribute('download') || 'ملف';
    fetch(a.href).then(function (r) { return r.blob(); }).then(blobToBase64)
      .then(function (b) { return saveFile(name, b); })
      .then(function (r) { if (r && r.error) toast('تعذّر حفظ الملف: ' + r.error); });
  }
  var origClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    if (this.hasAttribute('download') && /^blob:/.test(this.href)) { handleDownload(this); return; }
    return origClick.apply(this, arguments);
  };

  /* ---------- النسخ الاحتياطي اليدوي: نفس الصيغة والاسم كما في سطح المكتب (mukhbiri-backup-التاريخ.json) ---------- */
  var BACKUP_RE = /^mukhbiri-backup-\d{4}-\d{2}-\d{2}(?:-\d{6}-\d{3}-[a-z0-9]{6})?\.json$/;
  function backupNameSortKey(name) {
    var m = String(name).match(/^mukhbiri-backup-(\d{4}-\d{2}-\d{2})(?:-(\d{6})-(\d{3})-([a-z0-9]{6}))?\.json$/);
    return m ? m[1] + '-' + (m[2] || '000000') + '-' + (m[3] || '000') + '-' + (m[4] || '000000') : '';
  }
  // يمنع استدعاءين متزامنين داخل الجسر نفسه من اجتياز فحص الاسم والكتابة معاً.
  // لا يغني ذلك عن اختبار دلالات FS.stat/writeFile على Capacitor الفعلي.
  var backupWritesInFlight = Object.create(null);
  // يحتفظ بكل النسخ المؤرخة داخل التطبيق وذاكرة التصدير، ثم يعرض قائمة المشاركة لحفظ نسخة خارجية.
  async function backupExport(text, fileName) {
    // The bridge also runs in lightweight VM test contexts where Blob may not be exposed.
    // encodeURIComponent + unescape gives the UTF-8 byte count used by the share/base64 path.
    var backupBytes = typeof text === 'string' ? unescape(encodeURIComponent(text)).length : Infinity;
    if (typeof text !== 'string' || backupBytes > 25 * 1024 * 1024) {
      return { ok: false, error: 'حجم النسخة الاحتياطية يتجاوز الحد المشترك (25 ميغابايت) أو أن المحتوى غير صالح؛ لم يُكتب أي ملف' };
    }
    fileName = String(fileName);
    if (backupWritesInFlight[fileName]) return { ok: false, error: 'عملية تصدير بهذا الاسم قيد التنفيذ؛ لم يتم استبدال أي ملف' };
    backupWritesInFlight[fileName] = true;
    try {
      if (!BACKUP_RE.test(fileName)) return { ok: false, error: 'اسم ملف غير صالح' };
      var backupChecker = window.MukhbiriBackup;
      var checkedBackup = backupChecker && typeof backupChecker.parse === 'function'
        ? backupChecker.parse(text)
        : { ok: false };
      if (!checkedBackup.ok || checkedBackup.kind === 'archive') {
        return { ok: false, error: 'محتوى النسخة غير صالح؛ لم يُكتب أي ملف' };
      }
      var backupPath = 'backup/' + fileName;
      try {
        await FS.stat({ path: backupPath, directory: DIR });
        return { ok: false, error: 'توجد نسخة بهذا الاسم؛ لم يتم استبدالها' };
      } catch (statError) {
        if (!/not found|does not exist|no such file|enoent/i.test(msg(statError))) throw statError;
      }
      await FS.writeFile({ path: backupPath, data: text, directory: DIR, encoding: 'utf8', recursive: true });
      // حفظ النسخة داخل مجلد التطبيق هو النجاح الأساسي؛ فشل/إلغاء نافذة المشاركة لا يعني فشل الحفظ.
      try {
        await shareFile(fileName, btoa(unescape(encodeURIComponent(text))));
        return { ok: true, saved: true, shared: true };
      } catch (shareError) {
        return { ok: true, saved: true, shared: false, shareCanceled: /cancel/i.test(msg(shareError)), shareError: msg(shareError) };
      }
    } catch (e) {
      return /cancel/i.test(msg(e)) ? { ok: false, canceled: true } : { ok: false, error: msg(e) };
    } finally {
      delete backupWritesInFlight[fileName];
    }
  }
  async function backupInfo() {
    try {
      var listing = await FS.readdir({ path: 'backup', directory: DIR });
      var names = (listing.files || []).map(function (f) { return typeof f === 'string' ? f : f.name; })
        .filter(function (name) { return BACKUP_RE.test(name); }).sort(function (a, b) { return backupNameSortKey(a).localeCompare(backupNameSortKey(b)); });
      if (!names.length) return { folder: 'backup', last: null };
      var name = names[names.length - 1];
      try {
        var storedPath = 'backup/' + name;
        var stat = await FS.stat({ path: storedPath, directory: DIR });
        if (!stat || !Number.isFinite(Number(stat.size)) || Number(stat.size) > 25 * 1024 * 1024) {
          return { folder: 'backup', last: { name: name, invalid: true, oversized: !!(stat && Number(stat.size) > 25 * 1024 * 1024) } };
        }
        var file = await FS.readFile({ path: storedPath, directory: DIR, encoding: 'utf8' });
        var checker = window.MukhbiriBackup;
        var checked = checker && typeof checker.parse === 'function'
          ? checker.parse(file.data)
          : { ok: false };
        return {
          folder: 'backup',
          last: {
            name: name,
            exportedAt: checked.ok ? checked.exportedAt : null,
            updatedAt: checked.ok ? checked.updatedAt : null,
            device: checked.ok ? checked.device : null,
            invalid: !checked.ok
          }
        };
      } catch (_) {
        return { folder: 'backup', last: { name: name, invalid: true } };
      }
    } catch (_) {
      return { folder: 'backup', last: null };
    }
  }

  /* ---------- المعاينة والطباعة ---------- */
  function cleanHtml(html) { return String(html || '').replace(/<link[^>]*mobile\.css[^>]*>/gi, ''); }
  // حاضن مخفي خارج الشاشة، وبداخله عنصر نظيف هو الذي يُلتقط. (لو وُضع الإخفاء على العنصر الملتقَط نفسه لانتقل إلى الصورة فتخرج الصفحة بيضاء)
  function makeHost(html) {
    var wrap = document.createElement('div');
    wrap.style.cssText = 'position:fixed;left:-10000px;top:0;background:#fff;pointer-events:none;';
    var target = document.createElement('div');
    var doc = new DOMParser().parseFromString(cleanHtml(html), 'text/html');
    var styles = Array.prototype.map.call(doc.querySelectorAll('style'), function (x) { return '<style>' + x.textContent + '</style>'; }).join('');
    target.innerHTML = styles + doc.body.innerHTML;
    if (!doc.body.textContent.trim()) {
      var pa = document.getElementById('printArea');
      if (pa) target.innerHTML = styles + pa.innerHTML;
    }
    wrap.appendChild(target);
    document.body.appendChild(wrap);
    target.__wrap = wrap;
    return target;
  }
  function withHost(html, fn) {
    var host = makeHost(html);
    var drop = function () { if (host.__wrap) host.__wrap.remove(); };
    return Promise.resolve().then(function () { return fn(host); }).then(function (r) { drop(); return r; }, function (e) { drop(); throw e; });
  }
  function fitAuto(root) {
    try {
      var w = root.querySelector('#wrap'), t = w && w.querySelector('table[data-autofit]');
      if (!t) return;
      t.style.zoom = ''; var a = w.clientWidth, n = t.scrollWidth;
      if (n > a + 1) t.style.zoom = (a / n).toFixed(3);
    } catch (_) {}
  }
  function toPdf(html, title, land, pageSize, marginsMm, shareToken, previewSession) {
    if (!previewSessionActive(previewSession)) return Promise.resolve({ ok: false, cancelled: true });
    if (!window.MukhbiriPdf) { toast('وحدة PDF غير محمّلة'); return Promise.resolve(); }
    return withHost(html, function (h) {
      if (!previewSessionActive(previewSession)) return { ok: false, cancelled: true };
      fitAuto(h);
      return window.MukhbiriPdf.export(h, title || 'وثيقة', undefined, !!land, pageSize || 'A4', marginsMm || 12, async function (blob, name) {
        if (!shareToken || !previewSessionActive(previewSession)) return;
        try {
          var base64 = await blobToBase64(blob);
          if (!previewSessionActive(previewSession)) return;
          var result = await publishDocumentPdf(shareToken, name, base64);
          if (!previewSessionActive(previewSession)) return;
          if (!result || !result.ok) toast('تم إنشاء PDF، لكن تعذّر تفعيل تنزيل QR: ' + (result && result.error || 'خطأ غير معروف'));
        } catch (error) { toast('تعذّر تجهيز تنزيل QR: ' + msg(error)); }
      });
    }).catch(function (e) { toast('تعذّر إنشاء PDF: ' + msg(e)); });
  }
  async function publishPreviewPdf(html, title, land, pageSize, marginsMm, shareToken, previewSession) {
    if (!shareToken || !window.MukhbiriPdf) return { ok: false, error: 'لا توجد جلسة مشاركة للوثيقة.' };
    if (!previewSessionActive(previewSession)) return { ok: false, cancelled: true };
    try {
      return await withHost(html, async function (h) {
        fitAuto(h);
        var blob = await window.MukhbiriPdf.blob(h, 2, !!land, pageSize || 'A4', marginsMm || 12);
        if (!previewSessionActive(previewSession)) return { ok: false, cancelled: true };
        var base64 = await blobToBase64(blob);
        if (!previewSessionActive(previewSession)) return { ok: false, cancelled: true };
        var result = await publishDocumentPdf(shareToken, documentPdfName(title), base64);
        if (!previewSessionActive(previewSession)) return { ok: false, cancelled: true };
        return result;
      });
    } catch (error) { return { ok: false, error: msg(error) }; }
  }
  function toWord(html, title, previewSession) {
    if (!previewSessionActive(previewSession)) return Promise.resolve({ ok: false, cancelled: true });
    if (!window.MukhbiriWord || !window.MukhbiriWord.exportToFile) { toast('وحدة Word غير محمّلة'); return Promise.resolve(); }
    return withHost(html, function (h) {
      if (!previewSessionActive(previewSession)) return { ok: false, cancelled: true };
      return window.MukhbiriWord.exportToFile(h, title || 'وثيقة');
    }).catch(function (e) { toast('تعذّر إنشاء Word: ' + msg(e)); });
  }
  async function nativePrint(html, title, land, pageSize, marginsMm, shareToken, previewSession) {
    if (!previewSessionActive(previewSession)) return { ok: false, cancelled: true };
    var NP = P.MukhbiriPrint;
    if (!NP || !NP.printHtml) return Promise.reject(new Error('no-native'));
    pageSize = pageSize === 'A2' ? 'A2' : pageSize === 'A3' ? 'A3' : 'A4';
    marginsMm = marginsMm && typeof marginsMm === 'object' ? marginsMm : { top: marginsMm || 12, right: marginsMm || 12, bottom: marginsMm || 12, left: marginsMm || 12 };
    function marginValue(key) { var value = Number(marginsMm[key]); return Math.max(0, Math.min(30, isFinite(value) ? value : 12)); }
    var h = cleanHtml(html), css = '<style>@page{size:' + pageSize + ' ' + (land ? 'landscape' : 'portrait') + ';margin:0}</style>';
    h = /<\/head>/i.test(h) ? h.replace(/<\/head>/i, css + '</head>') : css + h;
    var dateName = new Intl.DateTimeFormat('ar-DZ', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date());
    var printName = (title || 'وثيقة') + ' ' + dateName;
    if (shareToken) {
      var shared = await publishPreviewPdf(html, title, land, pageSize, marginsMm, shareToken, previewSession);
      if (!previewSessionActive(previewSession)) return { ok: false, cancelled: true };
      if (!shared || !shared.ok) toast('تعذّر تجهيز رابط QR قبل الطباعة: ' + (shared && shared.error || 'خطأ غير معروف'));
    }
    if (!previewSessionActive(previewSession)) return { ok: false, cancelled: true };
    return NP.printHtml({ html: h, name: printName, landscape: !!land, pageSize: pageSize,
      marginTopMm: marginValue('top'), marginRightMm: marginValue('right'), marginBottomMm: marginValue('bottom'), marginLeftMm: marginValue('left') });
  }
  function prevCss() {
    if (document.getElementById('mkPrevCss')) return;
    var st = document.createElement('style'); st.id = 'mkPrevCss';
    st.textContent = '#mkPrev{position:fixed;inset:0;z-index:10070;display:flex;flex-direction:column;background:#454b52;direction:rtl;font-family:inherit}'
      + '#mkPrev .bar{display:flex;align-items:center;gap:8px;padding:calc(8px + env(safe-area-inset-top,0px)) 10px 8px;background:#FBF7E8;color:#29271F;border-bottom:1px solid #e7ddbd}'
      + '#mkPrev .bar b{flex:1;font-size:15px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}'
      + '#mkPrev button{font:inherit;border:0;border-radius:12px;min-height:46px;min-width:46px;padding:0 14px;cursor:pointer;background:#EDE4C9;color:#29271F}'
      + '#mkPrev button:active{transform:scale(.95)}#mkPrev button[disabled]{opacity:.5}'
      + '#mkPrev .workspace{display:flex;flex:1;min-height:0;overflow:hidden;direction:rtl;background:#454b52}'
      + '#mkPrev .settings{width:236px;flex:none;display:flex;flex-direction:column;overflow:auto;background:#FBF7E8;border-left:1px solid #e7ddbd}'
      + '#mkPrev .stage{flex:1;min-width:0;min-height:0;overflow:auto;padding:12px 8px;-webkit-overflow-scrolling:touch}'
      + '#mkPrev .pg{margin:0 auto;background:#fff;box-shadow:0 6px 24px rgba(0,0,0,.45);overflow:hidden;position:relative}'
      + '#mkPrev iframe{border:0;position:absolute;top:0;left:0;width:794px;transform-origin:top left;background:#fff}'
      + '#mkPrev .acts{display:flex;flex-wrap:wrap;gap:8px;padding:10px 10px calc(10px + env(safe-area-inset-bottom,0px));background:#FBF7E8;border-top:1px solid #e7ddbd}'
      + '#mkPrev .acts button{flex:1;font-size:14px;background:#EDE4C9;color:#29271F}#mkPrev .acts .main{flex:1.5;background:#E9C46A;color:#1C1C1C;font-weight:700}'
      + '#mkPrev .bar select{max-width:94px;min-height:40px;border:1px solid #D9CDAA;border-radius:10px;background:#fffdf5;color:#29271F;font:inherit;padding:4px}'
      + '#mkPrev .paper-controls{display:grid;grid-template-columns:1fr;gap:8px;padding:10px;background:#FBF7E8;border-bottom:1px solid #e7ddbd}'
      + '#mkPrev .paper-controls label{display:flex;flex-direction:column;gap:4px;font-size:11px;color:#615b49}'
      + '#mkPrev .paper-controls select{width:100%;min-height:38px;border:1px solid #D9CDAA;border-radius:8px;background:#fffdf5;color:#29271F;font:inherit;padding:5px}'
      + '#mkPrev .margins{display:grid;grid-template-columns:1fr;gap:7px;padding:10px;background:#FBF7E8}#mkPrev .margins label{display:flex;flex-direction:column;gap:4px;font-size:12px;color:#615b49}#mkPrev .margins select{width:100%;box-sizing:border-box;min-height:40px;border:1px solid #D9CDAA;border-radius:8px;background:#fffdf5;color:#29271F;font:inherit;font-size:13px;padding:5px}'
      + '@media(max-width:700px){#mkPrev .workspace{flex-direction:column}#mkPrev .settings{width:auto;max-height:190px;border-left:0;border-bottom:1px solid #e7ddbd}#mkPrev .paper-controls{grid-template-columns:1fr 1fr;padding:6px 10px}#mkPrev .margins{grid-template-columns:1fr;padding:6px 10px}#mkPrev .stage{padding:8px 4px}}'
      + '#mkPrev .printer-hint{flex-basis:100%;text-align:center;color:#615b49;font-size:11px;padding:0 4px}'
      + '#mkPrev .font-controls{display:grid;grid-template-columns:1fr;gap:6px;padding:8px 10px;border-bottom:1px solid #eee5ca}#mkPrev .font-controls label{font-size:12px;color:#615b49}#mkPrev .font-controls select,#mkPrev .font-controls input{width:100%;box-sizing:border-box;min-height:34px;border:1px solid #d9cdaa;border-radius:7px;padding:5px;background:#fff;font:inherit}';
    document.head.appendChild(st);
  }
  var activePreviewSession = null;
  function previewSessionActive(session) {
    return !session || (session.active === true && activePreviewSession === session);
  }
  function previewPrint(html, title, layout, shareToken) {
    if (activePreviewSession) {
      activePreviewSession.active = false;
      activePreviewSession = null;
      window.dispatchEvent(new CustomEvent('mukhbiri:preview-cancelled'));
    }
    var previewSession = { active: true };
    activePreviewSession = previewSession;
    // يدعم العقد الجديد (layout ثم shareToken) ويحافظ على الاستدعاءات القديمة التي مررت الرمز ثالثاً.
    if (layout && typeof layout === 'object') {
      window.__printOrient = layout.landscape === true ? 'landscape' : 'portrait';
      window.__printPageSize = layout.pageSize === 'A2' ? 'A2' : layout.pageSize === 'A3' ? 'A3' : 'A4';
    } else if (typeof layout === 'string' && !shareToken) {
      shareToken = layout;
    }
    var old = document.getElementById('mkPrev'); if (old) old.remove();
    prevCss();
    var src = cleanHtml(html);
    if (!/<body[\s>]/i.test(src) || !String(html || '').trim()) {
      var pa = document.getElementById('printArea');
      src = '<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"></head><body style="margin:0;padding:14px;background:#fff"><div id="printArea">' + (pa ? pa.innerHTML : '') + '</div></body></html>';
    }
    var savedPrintPrefs = {};
    try { savedPrintPrefs = JSON.parse(localStorage.getItem('mukhbiri_print_preferences_v1') || '{}') || {}; } catch (_) {}
    var land = window.__printOrient === 'landscape';
    window.__printOrient = null;
    var pageSize = window.__printPageSize === 'A2' ? 'A2' :
      window.__printPageSize === 'A3' ? 'A3' :
      window.__printPageSize === 'A4' ? 'A4' :
      savedPrintPrefs.pageSize === 'A2' ? 'A2' : savedPrintPrefs.pageSize === 'A3' ? 'A3' : 'A4';
    window.__printPageSize = null;
    var marginChoices = [5, 8, 12, 15, 20];
    var previewMarginPreset = Number(savedPrintPrefs.marginPreset);
    if (marginChoices.indexOf(previewMarginPreset) < 0) {
      var oldMargins = savedPrintPrefs.margins || {};
      var oldTop = Number(oldMargins.top);
      var oldUniform = ['right','bottom','left'].every(function(side){ return Number(oldMargins[side]) === oldTop; });
      previewMarginPreset = oldUniform && marginChoices.indexOf(oldTop) >= 0 ? oldTop : 12;
    }
    var previewMargins = { top: previewMarginPreset, right: previewMarginPreset, bottom: previewMarginPreset, left: previewMarginPreset };
    function savePrintPreferences(){
      try { localStorage.setItem('mukhbiri_print_preferences_v1', JSON.stringify({
        pageSize: pageSize, landscape: land, margins: previewMargins, marginPreset: previewMarginPreset, documentFont: fontSelect ? fontSelect.value : (savedPrintPrefs.documentFont || 'Amiri')
      })); } catch (_) {}
    }
    // أبعاد المعاينة بالبكسل وفق مقاس الورق واتجاهه (96dpi تقريبًا).
    var a2 = pageSize === 'A2', a3 = pageSize === 'A3';
    var PGW = a2 ? (land ? 2245 : 1587) : a3 ? (land ? 1587 : 1123) : (land ? 1123 : 794);
    var PGH = a2 ? (land ? 1587 : 2245) : a3 ? (land ? 1123 : 1587) : (land ? 794 : 1123);
    var ov = document.createElement('div'); ov.id = 'mkPrev';
    ov.innerHTML = '<div class="bar"><button data-a="close" aria-label="إغلاق">✖</button><b></b><button data-a="zo" aria-label="تصغير">−</button><button data-a="zi" aria-label="تكبير">+</button></div>'
      + '<div class="workspace"><aside class="settings"><div class="paper-controls"><label>حجم الورق<select id="mkPaperSize"><option value="A4">A4</option><option value="A3">A3</option><option value="A2">A2</option></select></label><label>الاتجاه<select id="mkPaperOrientation"><option value="portrait">عمودي</option><option value="landscape">أفقي</option></select></label></div>'
      + '<div class="font-controls"><label for="mkPreviewFont">خط الوثيقة</label><select id="mkPreviewFont"><option value="Amiri">Amiri</option><option value="Cairo">Cairo</option><option value="Tajawal">Tajawal</option><option value="Noto Naskh Arabic">Noto Naskh Arabic</option><option value="IBM Plex Sans Arabic">IBM Plex Sans Arabic</option><option value="Changa">Changa</option><option value="Almarai">Almarai</option><option value="Tahoma">Tahoma</option></select></div>'
      + '<div class="margins"><label for="mkMarginPreset">هوامش الصفحة</label><select id="mkMarginPreset"><option value="5">ضيقة جداً — 5 مم</option><option value="8">ضيقة — 8 مم</option><option value="12">متوسطة — 12 مم</option><option value="15">واسعة — 15 مم</option><option value="20">واسعة جداً — 20 مم</option></select></div></aside>'
      + '<div class="stage"><div class="pg"><iframe sandbox="allow-same-origin" title="معاينة"></iframe></div></div></div>'
      + '<div class="acts"><small class="printer-hint">تُستخدم خدمة الطباعة الافتراضية المضبوطة في الهاتف</small><button class="main" data-a="print">🖨️ طباعة</button><button data-a="pdf">📄 PDF</button><button data-a="word">📝 Word</button></div>';
    ov.querySelector('.bar b').textContent = title || 'معاينة الطباعة';
    document.body.appendChild(ov);
    var stage = ov.querySelector('.stage'), pg = ov.querySelector('.pg'), fr = ov.querySelector('iframe');
    var fit = Math.min(1, (stage.clientWidth - 16) / PGW), zoom = fit, docH = PGH;
    ov.querySelector('#mkPaperSize').value = pageSize;
    ov.querySelector('#mkPaperOrientation').value = land ? 'landscape' : 'portrait';
    ov.querySelector('#mkMarginPreset').value = String(previewMarginPreset);
    function layout() { fr.style.width = PGW + 'px'; fr.style.height = docH + 'px'; fr.style.transform = 'scale(' + zoom + ')'; pg.style.width = Math.round(PGW * zoom) + 'px'; pg.style.height = Math.round(docH * zoom) + 'px'; }
    function applyPaperSettings(){
      var selectedSize = ov.querySelector('#mkPaperSize').value;
      pageSize = selectedSize === 'A2' ? 'A2' : selectedSize === 'A3' ? 'A3' : 'A4';
      land = ov.querySelector('#mkPaperOrientation').value === 'landscape';
      var a2Now = pageSize === 'A2', a3Now = pageSize === 'A3';
      PGW = a2Now ? (land ? 2245 : 1587) : a3Now ? (land ? 1587 : 1123) : (land ? 1123 : 794);
      PGH = a2Now ? (land ? 1587 : 2245) : a3Now ? (land ? 1123 : 1587) : (land ? 794 : 1123);
      fit = Math.min(1, (stage.clientWidth - 16) / PGW);
      zoom = fit; docH = PGH;
      try {
        var cssNode = fr.contentDocument.getElementById('mk-preview-page-css');
        if (cssNode) cssNode.textContent = marginCss(readPreviewMargins());
        fitAuto(fr.contentDocument);
        docH = Math.max(PGH, fr.contentDocument.documentElement.scrollHeight);
      } catch (_) {}
      savePrintPreferences();
      layout();
    }
    ov.querySelector('#mkPaperSize').addEventListener('change', applyPaperSettings);
    ov.querySelector('#mkPaperOrientation').addEventListener('change', applyPaperSettings);
    fr.addEventListener('load', function () {
      try { fitAuto(fr.contentDocument); docH = Math.max(PGH, fr.contentDocument.documentElement.scrollHeight); } catch (_) {}
      layout();
    });
    function readPreviewMargins() {
      var input = ov.querySelector('#mkMarginPreset');
      var value = Number(input && input.value);
      previewMarginPreset = marginChoices.indexOf(value) >= 0 ? value : 12;
      ['top','right','bottom','left'].forEach(function (side) { previewMargins[side] = previewMarginPreset; });
      return previewMargins;
    }
    function marginCss(m) { return '@page{size:' + pageSize + ' ' + (land ? 'landscape' : 'portrait') + ';margin:0}html,body{margin:0!important;background:#fff!important}body{padding:' + Math.round(m.top*96/25.4) + 'px ' + Math.round(m.right*96/25.4) + 'px ' + Math.round(m.bottom*96/25.4) + 'px ' + Math.round(m.left*96/25.4) + 'px!important;box-sizing:border-box!important}#printArea{box-sizing:border-box!important;max-width:100%!important}'; }
    var fontSelect=ov.querySelector('#mkPreviewFont');
    var appSettings=window.mukhbiri&&window.mukhbiri.state&&window.mukhbiri.state.settings||{};
    var allowedFonts=['Amiri','Cairo','Tajawal','Noto Naskh Arabic','IBM Plex Sans Arabic','Changa','Almarai','Tahoma'];
    fontSelect.value=allowedFonts.indexOf(savedPrintPrefs.documentFont||appSettings.documentFont)>=0?(savedPrintPrefs.documentFont||appSettings.documentFont):'Amiri';
    var qrPublished = !shareToken;
    function buildPreviewSrc(hideQrUntilPublished){
      var family=fontSelect.value;
      var fontHead='<style id="mk-preview-font-css">body,body *{font-family:"'+family.replace(/["<>]/g,'')+'",Tahoma,sans-serif!important}</style>';
      if(fontSelect.value!=='Tahoma') fontHead='<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family='+encodeURIComponent(fontSelect.value).replace(/%20/g,'+')+':wght@400;500;700&display=swap">'+fontHead;
      var pageCssNow='<style id="mk-preview-page-css">'+marginCss(readPreviewMargins())+'</style>';
      // Keep the QR invisible until the exact PDF bytes are published to the local download server.
      var qrPendingCss=hideQrUntilPublished&&shareToken&&!qrPublished?'<style id="mk-qr-pending">.mk-document-share-qr{visibility:hidden!important}</style>':'';
      return /<\/head>/i.test(src)?src.replace(/<\/head>/i,pageCssNow+fontHead+qrPendingCss+'</head>'):pageCssNow+fontHead+qrPendingCss+src;
    }
    fontSelect.addEventListener('change',function(){appSettings.documentFont=fontSelect.value;if(window.mukhbiri&&window.mukhbiri.save)window.mukhbiri.save();savePrintPreferences();fr.srcdoc=buildPreviewSrc(true);});

    var previewCss = '<style id="mk-preview-page-css">' + marginCss(previewMargins) + '</style>';
    var previewSrc = buildPreviewSrc(true);
    fr.srcdoc = previewSrc; savePrintPreferences(); layout();
    ov.querySelector('#mkMarginPreset').addEventListener('change', function () {
      readPreviewMargins();
      savePrintPreferences();
      try { var cssNode = fr.contentDocument.getElementById('mk-preview-page-css'); if (cssNode) cssNode.textContent = marginCss(previewMargins); fitAuto(fr.contentDocument); docH = Math.max(PGH, fr.contentDocument.documentElement.scrollHeight); layout(); } catch (_) {}
    });
    var closed = false;
    function close(fromPop) {
      if (closed) return; closed = true; previewSession.active = false;
      if (activePreviewSession === previewSession) {
        activePreviewSession = null;
        window.dispatchEvent(new CustomEvent('mukhbiri:preview-cancelled'));
      }
      if (window.__mukhbiriClosePrintPreview === closePreview) {
        try { delete window.__mukhbiriClosePrintPreview; } catch (_) { window.__mukhbiriClosePrintPreview = null; }
      }
      window.removeEventListener('popstate', onPop); ov.remove();
      if (!fromPop) { try { history.back(); } catch (_) {} }
    }
    var closePreview = function () { close(false); return true; };
    window.__mukhbiriClosePrintPreview = closePreview;
    function onPop() { close(true); }
    try { history.pushState({ mkprev: 1 }, ''); window.addEventListener('popstate', onPop); } catch (_) {}
    function busy(btn, p) { btn.disabled = true; return p.then(function () { btn.disabled = false; }, function () { btn.disabled = false; }); }
    ov.addEventListener('click', function (e) {
      var b = e.target.closest && e.target.closest('button'); if (!b) return;
      var a = b.getAttribute('data-a');
      if (a === 'close') close(false);
      else if (a === 'zi') { zoom = Math.min(2.5, zoom * 1.25); layout(); }
      else if (a === 'zo') { zoom = Math.max(0.3, zoom / 1.25); layout(); }
      else if (a === 'pdf') busy(b, toPdf(buildPreviewSrc(), title, land, pageSize, readPreviewMargins(), shareToken, previewSession));
      else if (a === 'word') busy(b, toWord(buildPreviewSrc(), title, previewSession));
      else if (a === 'print') busy(b, nativePrint(buildPreviewSrc(), title, land, pageSize, readPreviewMargins(), shareToken, previewSession).catch(function (err) {
        if (msg(err) === 'no-native') { toast('الطباعة المباشرة غير متاحة في هذه النسخة، أنشأت لك PDF'); return toPdf(buildPreviewSrc(), title, land, pageSize, readPreviewMargins(), shareToken, previewSession); }
        toast('تعذّرت الطباعة: ' + msg(err));
      }));
    });
    if (shareToken) {
      return publishPreviewPdf(buildPreviewSrc(false), title, land, pageSize, previewMargins, shareToken, previewSession).then(function(result){
        if (!previewSessionActive(previewSession)) return { ok: false, cancelled: true };
        if(result && result.ok){
          qrPublished = true;
          try {
            var pendingQrStyle = fr.contentDocument.getElementById('mk-qr-pending');
            if (pendingQrStyle) pendingQrStyle.remove();
          } catch (_) {}
        } else {
          // Never leave a visible QR that points to an unpublished or unavailable PDF.
          shareToken = null;
          try {
            var failedDoc = new DOMParser().parseFromString(src, 'text/html');
            Array.prototype.forEach.call(failedDoc.querySelectorAll('.mk-document-share-qr'), function(node){ node.remove(); });
            src = '<!doctype html>' + failedDoc.documentElement.outerHTML;
            readPreviewMargins();
            fr.srcdoc = buildPreviewSrc();
          } catch (_) {}
          toast('تعذّر تجهيز تنزيل QR: '+(result && result.error || 'خطأ غير معروف')+'؛ أزيل الرمز غير الصالح من المعاينة.');
        }
        return { ok: true };
      });
    }
    return Promise.resolve({ ok: true });
  }


  // نوافذ الطباعة (window.open + document.write + print) غير متاحة في WebView: نحوّلها إلى PDF
  var origOpen = window.open ? window.open.bind(window) : null;
  window.open = function (url) {
    if (url === '' || url == null) {
      var buf = [];
      var fake = {
        closed: false, focus: function () {}, close: function () { fake.closed = true; },
        document: {
          open: function () { buf = []; },
          write: function (x) { buf.push(String(x)); },
          writeln: function (x) { buf.push(String(x) + '\n'); },
          close: function () {}
        },
        print: function () {
          var html = buf.join(''), m = /<title>([^<]*)<\/title>/i.exec(html);
          var title = m && m[1] ? m[1] : 'وثيقة';
          if (typeof window.previewDocumentWithQr === 'function') window.previewDocumentWithQr(html, title);
          else previewPrint(html, title);
        }
      };
      return fake;
    }
    if (/^(mailto|tel):/i.test(String(url))) { window.location.href = String(url); return null; }
    return origOpen ? origOpen.apply(window, arguments) : null;
  };
  window.print = function () { if (typeof window.previewDocumentWithQr === 'function') window.previewDocumentWithQr('', window.lastDocTitle || 'وثيقة'); else previewPrint('', window.lastDocTitle || 'وثيقة'); };

  /* ---------- الفحص الخلفي (Background Runner): يعمل والتطبيق مغلق ---------- */
  var BR = P.BackgroundRunner, BR_LABEL = 'dz.mukhbiri.app.check', permAsked = false;
  async function ensureNotifPermission() {
    if (permAsked) return; permAsked = true;
    try { var perm = await LN.checkPermissions(); if (perm.display !== 'granted') await LN.requestPermissions(); } catch (_) {}
    try { if (BR && BR.requestPermissions) await BR.requestPermissions({ apis: ['notifications'] }); } catch (_) {}
  }
  // dispatchEvent قد لا يُرجع نتيجة والتطبيق في الواجهة، فنضع مهلة ولا نعتمد عليه
  function brCall(event, details, ms) {
    if (!BR || !BR.dispatchEvent) return Promise.resolve({ unavailable: true });
    return Promise.race([
      Promise.resolve(BR.dispatchEvent({ label: BR_LABEL, event: event, details: details || {} })),
      new Promise(function (r) { setTimeout(function () { r({ timeout: true }); }, ms || 4000); })
    ]).catch(function (e) { return { error: msg(e) }; });
  }
  function runnerConfig(cfg) { ensureNotifPermission(); return brCall('saveConfig', cfg); }
  function runnerStatus() { return brCall('getStatus', {}); }
  async function runnerCheckNow() { await ensureNotifPermission(); return brCall('checkRequests', { manual: true }, 20000); }

  /* ---------- مراسلات Gmail: تفويض Android أصلي ورمز قصير العمر في الذاكرة فقط ---------- */
  var gmailConnected = false;
  var MAIL_WORKER_URL = 'https://mukhbiri-mail.doubaabdelbassit.workers.dev';
  async function connectGoogleMail() {
    var nativeMail = P.MukhbiriGmail;
    if (!nativeMail || typeof nativeMail.authorize !== 'function') {
      return { ok: false, error: 'خدمة ربط Google غير موجودة في هذا الإصدار. حدّث التطبيق أولاً.' };
    }
    try {
      var auth = await nativeMail.authorize();
      if (!auth || !auth.accessToken) throw new Error('لم تمنح Google صلاحية Gmail.');
      gmailConnected = true;
      return { ok: true };
    } catch (e) {
      return { ok: false, error: msg(e) };
    }
  }
  async function googleMailStatus() {
    var serviceReady = false, serviceError = '';
    try {
      var response = await fetch(MAIL_WORKER_URL + '/health', { method: 'GET', cache: 'no-store' });
      var body = await response.json();
      serviceReady = !!(response.ok && body && body.configured === true && body.originAllowed === true);
      if (!serviceReady) serviceError = 'خدمة الإرسال غير مهيأة لهذا التطبيق أو أن مصدر الاتصال غير مصرح به.';
    } catch (error) {
      serviceError = 'تعذر الوصول إلى خدمة الإرسال: ' + msg(error);
    }
    return { connected: gmailConnected, serviceReady: serviceReady, serviceError: serviceError };
  }
  async function sendCorrespondence(input) {
    var o = input || {};
    var nativeMail = P.MukhbiriGmail;
    if (!nativeMail || typeof nativeMail.authorize !== 'function') throw new Error('خدمة ربط Google غير متاحة على هذا الجهاز.');
    if (!window.MukhbiriCorrespondence || typeof window.MukhbiriCorrespondence.send !== 'function') throw new Error('وحدة المراسلات غير محمّلة.');
    var attachment = o.attachment || {};
    var blob = attachment.blob;
    if (!blob || typeof blob.arrayBuffer !== 'function') throw new Error('لم يتم إنشاء ملف PDF للتقرير المختار.');
    var auth = await nativeMail.authorize();
    if (!auth || !auth.accessToken) throw new Error('لم تمنح Google صلاحية إرسال Gmail.');
    var result = await window.MukhbiriCorrespondence.send({
      endpoint: MAIL_WORKER_URL,
      accessToken: auth.accessToken,
      to: o.to,
      subject: o.subject,
      text: o.text,
      attachments: [{ name: attachment.name || 'تقرير.pdf', mimeType: 'application/pdf', blob: blob }]
    });
    gmailConnected = true;
    return { ok: true, sent: true, messageId: result.messageId, to: result.to };
  }

  /* ---------- مفتاح إثبات هوية المالك العالمي: المفتاح الخاص يبقى داخل Android Keystore ---------- */
  async function requireOwnerIdentitySession() {
    if (!OwnerAuth || typeof OwnerAuth.touchSession !== 'function') throw new Error('مصادقة المالك الأصلية غير متاحة؛ أُوقف إثبات الهوية.');
    var session = await OwnerAuth.touchSession();
    if (!session || session.state !== 'UNLOCKED') throw new Error('يلزم تسجيل دخول المالك المحلي قبل استخدام مفتاح هوية الجهاز.');
    return session;
  }
  async function ownerIdentityGetOrCreate() {
    await requireOwnerIdentitySession();
    if (!OwnerIdentity || typeof OwnerIdentity.getOrCreate !== 'function') throw new Error('إضافة مفتاح هوية المالك غير متاحة في هذا الإصدار.');
    return OwnerIdentity.getOrCreate();
  }
  async function ownerIdentitySignChallenge(challengeId, nonce, deviceId) {
    await requireOwnerIdentitySession();
    if (!OwnerIdentity || typeof OwnerIdentity.signChallenge !== 'function') throw new Error('توقيع تحدي هوية المالك غير متاح في هذا الإصدار.');
    return OwnerIdentity.signChallenge({ challengeId: challengeId, nonce: nonce, deviceId: deviceId });
  }

  /* ---------- استرداد Root محلياً: لا تمر الأسرار أو PKCS#8 عبر WebView ---------- */
  async function rootRecoveryStatus() {
    if (!RootRecovery || typeof RootRecovery.status !== 'function') throw new Error('إضافة استرداد Root الأصلية غير متاحة.');
    return RootRecovery.status();
  }
  async function rootRecoveryCreate() {
    if (!RootRecovery || typeof RootRecovery.createRecovery !== 'function') throw new Error('إضافة استرداد Root الأصلية غير متاحة.');
    return RootRecovery.createRecovery();
  }
  async function rootRecoveryImport(trustedFingerprint) {
    if (!RootRecovery || typeof RootRecovery.importRecovery !== 'function') throw new Error('إضافة استرداد Root الأصلية غير متاحة.');
    return RootRecovery.importRecovery({ trustedFingerprint: String(trustedFingerprint || '') });
  }

  /* ---------- مصادقة المالك المحلي ومخزن البيانات المشفر (غير مفعل تلقائياً) ---------- */
  async function ownerAuthStatus() {
    if (!OwnerAuth || typeof OwnerAuth.status !== 'function') return { state: 'UNAVAILABLE', globalOwner: 'NOT_ASSERTED' };
    return OwnerAuth.status();
  }
  // Adapter contract consumed by extras-ui.js. Local OWNER is device-scoped;
  // this adapter never asserts or manufactures GLOBAL OWNER.
  async function authProfile() {
    var s = await ownerAuthStatus();
    if (!s || s.state === 'UNAVAILABLE') return { configured: false, error: 'إضافة مصادقة المالك الأصلية غير متاحة.', scope: 'DEVICE_LOCAL', globalOwner: 'NOT_ASSERTED' };
    return { configured: s.configured === true, user: s.user || '', idleMinutes: Number(s.idleMinutes) || 10, scope: 'DEVICE_LOCAL', globalOwner: 'NOT_ASSERTED' };
  }
  async function authLoginLockout() {
    var s = await ownerAuthStatus();
    if (!s || s.state === 'UNAVAILABLE') return { ok: false, error: 'تعذّر قراءة حالة قفل المصادقة الأصلية.' };
    return { ok: true, locked: s.locked === true || s.state === 'LOCKED_OUT', remainingMs: Number(s.remainingMs || s.retryAfterMs) || 0 };
  }
  async function authBootstrap(record, password) {
    var migrated = await ownerAuthMigrateLegacyCredential(record, password);
    if (!migrated || migrated.state !== 'MIGRATED_LOCKED') return { ok: false, error: 'لم يكتمل ترحيل اعتماد المالك القديم.' };
    return authLogin(password);
  }
  async function authLogin(password) {
    var result = await ownerAuthLogin(password);
    if (!result || result.state !== 'UNLOCKED') {
      return { ok: false, state: result && result.state, error: result && result.state === 'LOCKED_OUT' ? 'تم قفل الدخول مؤقتاً.' : 'كلمة المرور غير صحيحة.', remainingAttempts: result && result.remainingAttempts, retryAfterMs: result && result.retryAfterMs };
    }
    try {
      var bootstrapResult = await initializeAndroidPersistence();
      if (bootstrapResult.reload) window.location.reload();
      return { ok: true, state: 'UNLOCKED', recoveryRequired: false, reload: bootstrapResult.reload === true };
    } catch (error) {
      ready = Promise.resolve(true);
      if (error && error.code === 'PERSISTENCE_CONFLICT') {
        toast('توجد نسختان مختلفتان؛ حُفظتا دون استبدال، والحفظ متوقف حتى اختيار نسخة الاسترداد.');
        return { ok: true, state: 'UNLOCKED', recoveryRequired: true, error: 'توجد مصالحة بيانات مطلوبة.' };
      }
      toast('تعذّر التحقق من سجل البيانات المشفر؛ تم إيقاف الحفظ لحماية البيانات.');
      return { ok: false, state: 'RECOVERY_REQUIRED', error: 'تعذّر التحقق من مخزن البيانات الآمن؛ لم يُسمح بالكتابة.' };
    }
  }
  async function authSessionStatus() {
    var result = await ownerAuthTouch();
    return { ok: !!(result && result.state === 'UNLOCKED'), role: result && result.state === 'UNLOCKED' ? 'OWNER' : null, scope: 'DEVICE_LOCAL', globalOwner: 'NOT_ASSERTED', error: 'جلسة المالك المحلي غير نشطة.' };
  }
  async function authLogout() { try { if (SecureStore && SecureStore.cancelRemote) await SecureStore.cancelRemote(); } catch (_) {} return ownerAuthLogout(); }
  async function authCreateOwner(user, password, recoveryKey) {
    if (!OwnerAuth || typeof OwnerAuth.createOwner !== 'function') throw new Error('إنشاء حساب المالك الأصلي غير متاح في هذا الإصدار.');
    var result = await OwnerAuth.createOwner({ user: user, password: password, recoveryKey: recoveryKey });
    if (!result || result.ok !== true || result.state !== 'UNLOCKED') throw new Error('لم يكتمل إنشاء حساب المالك المحلي.');
    return result;
  }
  async function authChangeOwnerPassword(currentPassword, newPassword) {
    try { if (SecureStore && SecureStore.cancelRemote) await SecureStore.cancelRemote(); } catch (_) {}
    if (!OwnerAuth || typeof OwnerAuth.changePassword !== 'function') throw new Error('تغيير كلمة المرور الأصلية غير متاح.');
    return OwnerAuth.changePassword({ currentPassword: currentPassword, newPassword: newPassword });
  }
  async function authChangeOwnerRecovery(currentPassword, newRecoveryKey) {
    try { if (SecureStore && SecureStore.cancelRemote) await SecureStore.cancelRemote(); } catch (_) {}
    if (!OwnerAuth || typeof OwnerAuth.changeRecovery !== 'function') throw new Error('تغيير كود الاسترجاع الأصلي غير متاح.');
    return OwnerAuth.changeRecovery({ currentPassword: currentPassword, newRecoveryKey: newRecoveryKey });
  }
  async function authResetOwnerRecovery(recoveryKey, newPassword) {
    try { if (SecureStore && SecureStore.cancelRemote) await SecureStore.cancelRemote(); } catch (_) {}
    if (!OwnerAuth || typeof OwnerAuth.resetRecovery !== 'function') throw new Error('استرجاع الحساب الأصلي غير متاح.');
    return OwnerAuth.resetRecovery({ recoveryKey: recoveryKey, newPassword: newPassword });
  }
  async function authSetIdleMinutes(minutes) {
    if (!OwnerAuth || typeof OwnerAuth.setIdleMinutes !== 'function') throw new Error('تغيير مهلة الخمول الأصلية غير متاح.');
    return OwnerAuth.setIdleMinutes({ minutes: minutes });
  }
  async function ownerAuthMigrateLegacyCredential(record, password) {
    if (!OwnerAuth || typeof OwnerAuth.migrateLegacyCredential !== 'function') throw new Error('إضافة مصادقة المالك المحلي غير متاحة.');
    return OwnerAuth.migrateLegacyCredential({ record: record, password: password });
  }
  async function ownerAuthLogin(password) {
    if (!OwnerAuth || typeof OwnerAuth.login !== 'function') throw new Error('إضافة مصادقة المالك المحلي غير متاحة.');
    return OwnerAuth.login({ password: password });
  }
  async function ownerAuthTouch() {
    if (!OwnerAuth || typeof OwnerAuth.touchSession !== 'function') return { state: 'UNAVAILABLE' };
    return OwnerAuth.touchSession();
  }
  async function ownerAuthLogout() {
    try { if (SecureStore && SecureStore.cancelRemote) await SecureStore.cancelRemote(); } catch (_) {}
    if (!OwnerAuth || typeof OwnerAuth.logout !== 'function') return { state: 'UNAVAILABLE' };
    return OwnerAuth.logout();
  }
  async function ownerDataStatus(lockContext) {
    if (!OwnerData || typeof OwnerData.status !== 'function') return { state: 'UNAVAILABLE', integrationEnabled: false };
    return withMigrationLockToken(lockContext, function (lockToken) {
      return OwnerData.status({ lockToken: lockToken });
    });
  }
  function requireOwnerDataLockContext(lockContext) {
    if (!lockContext || typeof lockContext.assertCurrent !== 'function'
        || typeof lockContext.getNativeToken !== 'function') {
      var error = new Error('OwnerData journal and snapshot IO must use the active persistence lock.');
      error.code = 'OWNER_DATA_LOCK_REQUIRED';
      throw error;
    }
    return lockContext;
  }
  async function ownerDataWrite(fileType, fileId, data, lockContext) {
    if (!OwnerData || typeof OwnerData.writeEncrypted !== 'function') throw new Error('مخزن بيانات المالك المحلي غير متاح.');
    return withMigrationLockToken(requireOwnerDataLockContext(lockContext), function (lockToken) {
      return OwnerData.writeEncrypted({ fileType: fileType, fileId: fileId, data: data, lockToken: lockToken });
    });
  }
  async function ownerDataRead(fileType, fileId, lockContext) {
    if (!OwnerData || typeof OwnerData.readEncrypted !== 'function') throw new Error('مخزن بيانات المالك المحلي غير متاح.');
    return withMigrationLockToken(requireOwnerDataLockContext(lockContext), function (lockToken) {
      return OwnerData.readEncrypted({ fileType: fileType, fileId: fileId, lockToken: lockToken });
    });
  }
  async function ownerDataExists(fileType, fileId, lockContext) {
    if (!OwnerData || typeof OwnerData.existsEncrypted !== 'function') throw new Error('مخزن بيانات المالك المحلي غير متاح.');
    const result = await withMigrationLockToken(requireOwnerDataLockContext(lockContext), function (lockToken) {
      return OwnerData.existsEncrypted({ fileType: fileType, fileId: fileId, lockToken: lockToken });
    });
    return !!(result && result.exists === true);
  }
  var migrationLockProvider = null;
  function getMigrationLockProvider() {
    if (migrationLockProvider) return migrationLockProvider;
    var api = window.MukhbiriAndroidMigrationLockProvider;
    if (!MigrationBackupLock || !api || typeof api.createAndroidMigrationLockProvider !== 'function') {
      throw new Error('قفل Android المشترك لعمليات التخزين والنسخ الاحتياطي غير متاح.');
    }
    migrationLockProvider = api.createAndroidMigrationLockProvider(MigrationBackupLock);
    return migrationLockProvider;
  }
  async function withMigrationLockToken(lockContext, operation) {
    if (lockContext && typeof lockContext.getNativeToken === 'function'
        && typeof lockContext.assertCurrent === 'function') {
      await lockContext.assertCurrent();
      var existingToken = lockContext.getNativeToken();
      var existingResult = await operation(existingToken);
      await lockContext.assertCurrent();
      return existingResult;
    }
    var lock = await getMigrationLockProvider().acquire();
    var primary = null;
    try {
      await lock.assertCurrent();
      var result = await operation(lock.getNativeToken());
      await lock.assertCurrent();
      return result;
    } catch (error) {
      primary = error;
      throw error;
    } finally {
      try { await lock.close(); }
      catch (closeError) {
        if (primary) primary.suppressed = (primary.suppressed || []).concat(closeError);
        else {
          var releaseError = new Error('تعذّر تحرير قفل عمليات التخزين والنسخ الاحتياطي بصورة سليمة.');
          releaseError.code = 'PERSISTENCE_LOCK_CLOSE_FAILED';
          releaseError.outcomeMayBeCommitted = true;
          releaseError.cause = closeError;
          throw releaseError;
        }
      }
    }
  }
  async function migrationBackupStatus(lockContext) {
    if (!MigrationBackup || typeof MigrationBackup.status !== 'function'
        || (!MigrationBackupLock && !(lockContext && typeof lockContext.getNativeToken === 'function'))) {
      return { state: 'UNAVAILABLE', integrationEnabled: false };
    }
    return withMigrationLockToken(lockContext, function (lockToken) {
      return MigrationBackup.status({ lockToken: lockToken });
    });
  }
  async function migrationBackupWrite(data, lockContext) {
    if (!MigrationBackup || typeof MigrationBackup.write !== 'function') throw new Error('مخزن نسخة الترحيل المشفرة غير متاح.');
    return withMigrationLockToken(lockContext, function (lockToken) {
      return MigrationBackup.write({ data: data, lockToken: lockToken });
    });
  }
  async function migrationBackupRead(operationId, lockContext) {
    if (!MigrationBackup || typeof MigrationBackup.read !== 'function') throw new Error('مخزن نسخة الترحيل المشفرة غير متاح.');
    return withMigrationLockToken(lockContext, function (lockToken) {
      return MigrationBackup.read({ operationId: operationId, lockToken: lockToken });
    });
  }
  function createLanSyncJournalStorage() {
    var adapter = window.MukhbiriLanSyncAndroidStorage;
    if (!adapter || typeof adapter.createAndroidJournalStorage !== 'function') throw new Error('محول سجل المزامنة المشفر غير متاح.');
    return adapter.createAndroidJournalStorage({ ownerDataExists: ownerDataExists, ownerDataRead: ownerDataRead, ownerDataWrite: ownerDataWrite });
  }

  function emptyLanSyncState() {
    return {
      damageReports: [], materialRequests: [], emailContacts: [], supplyRequests: [],
      exitDocuments: [], loanDocuments: [], triFolds: [], customExperiments: [],
      settings: {}, reference: {}
    };
  }

  async function ensureLanSyncPersistence() {
    if (lanSyncPersistence) return lanSyncPersistence;
    if (lanSyncPersistenceOpening) return lanSyncPersistenceOpening;
    lanSyncPersistenceOpening = (async function () {
      await requireOwnerIdentitySession();
      var identity = await ownerIdentityGetOrCreate();
      if (!identity || typeof identity.deviceId !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(identity.deviceId)) {
        throw new Error('هوية الجهاز المحمية غير صالحة؛ لم يُفتح مخزن البيانات.');
      }
      var journalApi = window.MukhbiriLanSyncV2Journal;
      var persistenceApi = window.MukhbiriLanSyncV2Persistence;
      var snapshotApi = window.MukhbiriLanSyncAndroidSnapshotStorage;
      var lockProvider = getMigrationLockProvider();
      if (!journalApi || typeof journalApi.createJournalStore !== 'function'
          || !persistenceApi || typeof persistenceApi.createPersistence !== 'function'
          || !snapshotApi || typeof snapshotApi.createAndroidSnapshotStorage !== 'function') {
        throw new Error('مكونات التخزين الآمن غير مكتملة في هذا الإصدار.');
      }
      var journalStorage = createLanSyncJournalStorage();
      var journal = journalApi.createJournalStore({
        deviceId: identity.deviceId,
        storage: journalStorage
      });
      var snapshotStorage = snapshotApi.createAndroidSnapshotStorage({
        ownerDataExists: ownerDataExists,
        ownerDataRead: ownerDataRead,
        ownerDataWrite: ownerDataWrite
      });
      var persistence = persistenceApi.createPersistence({
        journal: journal,
        snapshotStorage: snapshotStorage,
        lockProvider: lockProvider,
        lockContextTargets: [journalStorage, snapshotStorage],
        emptyState: emptyLanSyncState()
      });
      await persistence.ensureReady();
      lanSyncPersistence = persistence;
      return persistence;
    })();
    try { return await lanSyncPersistenceOpening; }
    catch (error) { lanSyncPersistenceOpening = null; throw error; }
    finally { if (lanSyncPersistence) lanSyncPersistenceOpening = null; }
  }

  async function initializeAndroidPersistence() {
    var persistence = await ensureLanSyncPersistence();
    var bootstrapApi = window.MukhbiriLanSyncAndroidBootstrap;
    var recovery = window.MukhbiriDataRecovery;
    if (!bootstrapApi || typeof bootstrapApi.bootstrap !== 'function'
        || !recovery || typeof recovery.classify !== 'function') {
      throw new Error('مكونات مصالحة بيانات Android غير متاحة.');
    }
    return bootstrapApi.bootstrap({
      persistence: persistence,
      recovery: recovery,
      // Match index.html's auth-unlocked reconciliation baseline; startup migrations may have changed localStorage while the owner session was locked.
      localText: typeof window.__mkStartupLocalSnapshot !== 'undefined' ? window.__mkStartupLocalSnapshot : window.localStorage.getItem(KEY),
      legacyText: await loadLegacyData(),
      writeLocalState: function (text) { window.localStorage.setItem(KEY, text); },
      preserveConflict: preserveDataConflict
    });
  }

  async function syncTokenStatus() {
    if (!SecureStore || typeof SecureStore.status !== 'function') throw new Error('التخزين الآمن للمزامنة غير متاح.');
    return SecureStore.status({ key: 'github-sync-token' });
  }
  async function setSyncToken(token) {
    try { if (SecureStore && SecureStore.cancelRemote) await SecureStore.cancelRemote(); } catch (_) {}
    if (!SecureStore || typeof SecureStore.set !== 'function') throw new Error('التخزين الآمن للمزامنة غير متاح.');
    return SecureStore.set({ key: 'github-sync-token', value: String(token || '') });
  }
  async function removeSyncToken() {
    try { if (SecureStore && SecureStore.cancelRemote) await SecureStore.cancelRemote(); } catch (_) {}
    if (!SecureStore || typeof SecureStore.remove !== 'function') throw new Error('التخزين الآمن للمزامنة غير متاح.');
    return SecureStore.remove({ key: 'github-sync-token' });
  }
  async function syncGitHubAuthorizeTarget(input) {
    if (!SecureStore || typeof SecureStore.authorizeTarget !== 'function') throw new Error('اعتماد وجهة المزامنة الأصلية غير متاح.');
    return SecureStore.authorizeTarget({ repo: input && input.repo, path: input && input.path });
  }
  async function syncGitHubRead(input) {
    if (!SecureStore || typeof SecureStore.readRemote !== 'function') throw new Error('وسيط مزامنة GitHub الأصلي غير متاح.');
    return SecureStore.readRemote({ repo: input && input.repo, path: input && input.path });
  }
  async function syncGitHubWrite(input) {
    if (!SecureStore || typeof SecureStore.writeRemote !== 'function') throw new Error('وسيط مزامنة GitHub الأصلي غير متاح.');
    return SecureStore.writeRemote({ repo: input && input.repo, path: input && input.path, envelope: input && input.envelope, sha: input && input.sha });
  }

  /* ---------- مزامنة LAN مباشرة: لا تمر عبر GitHub أو خدمة سحابية ---------- */
  async function lanSyncPair(input) {
    await requireOwnerIdentitySession();
    if (!LanSync || typeof LanSync.pair !== 'function') throw new Error('إضافة مزامنة Wi-Fi الأصلية غير متاحة.');
    var identity = await ownerIdentityGetOrCreate();
    return LanSync.pair({
      host: String(input && input.host || ''),
      port: Number(input && input.port || 38741),
      pairingId: String(input && input.pairingId || ''),
      secret: String(input && input.secret || ''),
      label: String(input && input.label || 'Android'),
      identity: identity
    });
  }
  async function lanSyncSync(hostDeviceId, payload) {
    await requireOwnerIdentitySession();
    if (!LanSync || typeof LanSync.sync !== 'function') throw new Error('عميل مزامنة Wi-Fi الأصلي غير متاح.');
    var identity = await ownerIdentityGetOrCreate();
    return LanSync.sync({ hostDeviceId: String(hostDeviceId || ''), deviceId: identity.deviceId, payload: payload || {} });
  }
  async function lanSyncListPeers() {
    await requireOwnerIdentitySession();
    if (!LanSync || typeof LanSync.listPeers !== 'function') throw new Error('قائمة أجهزة LAN غير متاحة.');
    return LanSync.listPeers();
  }
  async function lanSyncRevokePeer(hostDeviceId) {
    await requireOwnerIdentitySession();
    if (!LanSync || typeof LanSync.revokePeer !== 'function') throw new Error('إلغاء إقران LAN غير متاح.');
    return LanSync.revokePeer({ hostDeviceId: String(hostDeviceId || '') });
  }

  async function previewDailyReportLedgerMigration() {
    await requireOwnerIdentitySession();
    var gate = await migrationBackupStatus();
    if (!gate || gate.integrationEnabled !== true) {
      return { ok: false, ready: false, readOnly: true, code: 'MIGRATION_INTEGRATION_DISABLED' };
    }
    var persistence = await ensureLanSyncPersistence();
    if (!persistence || typeof persistence.previewDailyReportLedgerMigration !== 'function') {
      return { ok: false, ready: false, readOnly: true, code: 'MIGRATION_PREVIEW_UNAVAILABLE' };
    }
    return persistence.previewDailyReportLedgerMigration();
  }
  async function commitDailyReportLedgerMigration(preview, confirmed) {
    await requireOwnerIdentitySession();
    var gate = await migrationBackupStatus();
    if (!gate || gate.integrationEnabled !== true) {
      return { ok: false, committed: false, migrated: false, backupVerified: false, code: 'MIGRATION_INTEGRATION_DISABLED' };
    }
    if (confirmed !== true) return { ok: false, committed: false, code: 'MIGRATION_CONFIRMATION_REQUIRED' };
    if (!preview || typeof preview.previewId !== 'string') return { ok: false, committed: false, code: 'MIGRATION_PREVIEW_INVALID' };
    var persistence = await ensureLanSyncPersistence();
    if (!persistence || typeof persistence.commitDailyReportLedgerMigration !== 'function') {
      return { ok: false, committed: false, code: 'MIGRATION_COMMIT_UNAVAILABLE' };
    }
    return persistence.commitDailyReportLedgerMigration(preview, true);
  }

  window.mukhbiriAPI = {
    saveData: saveData, loadData: loadData, preserveDataConflict: preserveDataConflict, resolveDataConflict: resolveDataConflict, listDataConflicts: listDataConflicts, restoreDataConflict: restoreDataConflict, getCalendar: getCalendar, httpGet: httpGet, httpRequest: httpRequest,
    notify: notify, saveFile: saveFile, previewPrint: previewPrint, createDocumentShare: createDocumentShare, publishDocumentPdf: publishDocumentPdf, backupExport: backupExport, backupInfo: backupInfo, cancelNotify: cancelNotify, directPreview: true,
    isAndroid: true, googleMailStatus: googleMailStatus, connectGoogleMail: connectGoogleMail, sendCorrespondence: sendCorrespondence,
    hasRunner: !!BR, runnerConfig: runnerConfig, runnerStatus: runnerStatus, runnerCheckNow: runnerCheckNow,
    ownerIdentityGetOrCreate: ownerIdentityGetOrCreate, ownerIdentitySignChallenge: ownerIdentitySignChallenge,
    rootRecoveryStatus: rootRecoveryStatus, rootRecoveryCreate: rootRecoveryCreate, rootRecoveryImport: rootRecoveryImport,
    ownerAuthStatus: ownerAuthStatus, ownerAuthMigrateLegacyCredential: ownerAuthMigrateLegacyCredential,
    ownerAuthLogin: ownerAuthLogin, ownerAuthTouch: ownerAuthTouch, ownerAuthLogout: ownerAuthLogout,
    authProfile: authProfile, authLoginLockout: authLoginLockout, authBootstrap: authBootstrap,
    authLogin: authLogin, authSessionStatus: authSessionStatus, authLogout: authLogout,
    authCreateOwner: authCreateOwner, authChangeOwnerPassword: authChangeOwnerPassword,
    authChangeOwnerRecovery: authChangeOwnerRecovery, authResetOwnerRecovery: authResetOwnerRecovery,
    authSetIdleMinutes: authSetIdleMinutes,
    ownerDataStatus: ownerDataStatus, ownerDataWrite: ownerDataWrite, ownerDataRead: ownerDataRead, ownerDataExists: ownerDataExists, createLanSyncJournalStorage: createLanSyncJournalStorage,
    migrationBackupStatus: migrationBackupStatus, migrationBackupWrite: migrationBackupWrite, migrationBackupRead: migrationBackupRead,
    previewDailyReportLedgerMigration: previewDailyReportLedgerMigration, commitDailyReportLedgerMigration: commitDailyReportLedgerMigration,
    syncTokenStatus: syncTokenStatus, setSyncToken: setSyncToken, removeSyncToken: removeSyncToken,
    syncGitHubAuthorizeTarget: syncGitHubAuthorizeTarget, syncGitHubRead: syncGitHubRead, syncGitHubWrite: syncGitHubWrite,
    lanSyncPair: lanSyncPair, lanSyncSync: lanSyncSync, lanSyncListPeers: lanSyncListPeers, lanSyncRevokePeer: lanSyncRevokePeer
  };

  /* ---------- مصالحة النسخ قبل السماح بالحفظ أو فتح مسارات البيانات ---------- */
  try {
    if (!archiveViewActive()) {
      ready = (async function () {
        if (document.readyState === 'loading') {
          await new Promise(function (resolve) { document.addEventListener('DOMContentLoaded', resolve, { once: true }); });
        }
        if (archiveViewActive()) return false;
        var session = await authSessionStatus();
        if (session && session.ok === true && session.role === 'OWNER') {
          try {
            var boot = await initializeAndroidPersistence();
            if (boot.reload) {
              window.location.reload();
              return true;
            }
            return false;
          } catch (error) {
            // Test-host diagnostic: preserve the exact startup failure instead of hiding it
            // behind the user-facing recovery message. This candidate is isolated from production.
            try { window.__bridgeStartupError = msg(error); } catch (_) {}
            if (error && error.code === 'PERSISTENCE_CONFLICT') {
              toast('توجد نسختان مختلفتان؛ حُفظتا دون استبدال، والحفظ متوقف حتى اختيار نسخة الاسترداد.');
            } else {
              toast('تعذّر التحقق من سجل البيانات المشفر؛ تم إيقاف الحفظ لحماية البيانات.');
            }
            return true;
          }
        }
        var currentState = window.localStorage.getItem(KEY);
        var durableState = await loadLegacyData();
        if (archiveViewActive()) return false;
        var recovery = window.MukhbiriDataRecovery;
        if (!recovery || typeof recovery.classify !== 'function') return true;
        var decision = recovery.classify(currentState, durableState);
        if (decision.status === 'identical' || decision.status === 'local-only' || decision.status === 'empty') return false;
        if (decision.status === 'durable-only') {
          window.localStorage.setItem(KEY, durableState);
          window.location.reload();
          return true;
        }
        return true;
      })().catch(function () {
        // فشل القراءة أو الاسترداد عند الإقلاع لا يبرر الكتابة فوق أي نسخة.
        return true;
      });
    }
  } catch (_) { ready = Promise.resolve(true); }
})();
