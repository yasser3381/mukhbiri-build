'use strict';
// صيغة النسخة الاحتياطية — واحدة في سطح المكتب والأندرويد (ملف مشترك).
// الاسم: mukhbiri-backup-YYYY-MM-DD-HHMMSS-mmm-nonce.json؛ تبقى الأسماء اليومية القديمة مقبولة للاستيراد.
// المخبري المتميز — إعداد وملكية: دوبة عبد الباسط، ملحق رئيسي بالمخبر
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MukhbiriBackup = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  var APP = 'mukhbiri', FORMAT = 1, PREFIX = 'mukhbiri-backup-', EXT = '.json';
  var NAME_RE = /^mukhbiri-backup-\d{4}-\d{2}-\d{2}(?:-\d{6}-\d{3}-[a-z0-9]{6})?\.json$/;
  var ARCHIVE_PREFIX = 'mukhbiri-archive-';
  function two(n) { return String(n).padStart(2, '0'); }
  function dayStamp(d) { return d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()); }
  function fileName(d) {
    d = d || new Date();
    var time = two(d.getHours()) + two(d.getMinutes()) + two(d.getSeconds());
    var millis = String(d.getMilliseconds()).padStart(3, '0');
    var nonce = Math.random().toString(36).slice(2, 8).padEnd(6, '0');
    return PREFIX + dayStamp(d) + '-' + time + '-' + millis + '-' + nonce + EXT;
  }
  // اسم ملف أرشيف السنة: mukhbiri-archive-2025-2026.json (يختلف عن النسخ الاحتياطية في الاسم والنوع)
  function archiveFileName(schoolYear, d) {
    var y = String(schoolYear || '').match(/\d{4}/g) || [];
    var slug = y.length >= 2 ? y[0] + '-' + y[1] : y.length === 1 ? y[0] : dayStamp(d || new Date());
    return ARCHIVE_PREFIX + slug + EXT;
  }
  function isBackupName(n) { return NAME_RE.test(String(n)); }
  function backupNameSortKey(n) {
    var m = String(n).match(/^mukhbiri-backup-(\d{4}-\d{2}-\d{2})(?:-(\d{6})-(\d{3})-([a-z0-9]{6}))?\.json$/);
    return m ? m[1] + '-' + (m[2] || '000000') + '-' + (m[3] || '000') + '-' + (m[4] || '000000') : '';
  }
  function looksLikeState(o) {
    return !!o && typeof o === 'object' && !Array.isArray(o)
      && !!o.settings && typeof o.settings === 'object' && !Array.isArray(o.settings)
      && !!o.reference && typeof o.reference === 'object' && !Array.isArray(o.reference);
  }
  // يبني ملف النسخة من نص بيانات البرنامج
  function build(stateText, opts) {
    opts = opts || {};
    var s = JSON.parse(stateText);
    if (!looksLikeState(s)) throw new Error('ليست بيانات المخبري المتميز');
    return JSON.stringify({
      app: APP, format: FORMAT,
      exportedAt: (opts.now || new Date()).toISOString(),
      device: opts.device || 'unknown',
      updatedAt: s.updatedAt || null,
      data: s
    });
  }
  function buildArchive(stateText, opts) {
    opts = opts || {};
    var s = JSON.parse(stateText);
    if (!looksLikeState(s)) throw new Error('ليست بيانات المخبري المتميز');
    return JSON.stringify({
      app: APP, format: FORMAT, kind: 'archive',
      schoolYear: opts.schoolYear || (s.settings && s.settings.year) || '',
      archivedAt: (opts.now || new Date()).toISOString(),
      device: opts.device || 'unknown',
      updatedAt: s.updatedAt || null,
      data: s
    });
  }
  // لا تسمح لأغلفة التطبيق/الأرشيف بتجاوز رقم صيغة أحدث أو غير صالح.
  // غياب format مسموح فقط للتوافق مع أغلفة تاريخية سابقة؛ البيانات الخام لها مسار مستقل.
  function invalidEnvelopeFormat(o) {
    return o && o.format !== undefined &&
      (!Number.isInteger(o.format) || o.format < 1 || o.format > FORMAT);
  }
  // يقرأ ملفًا ويتحقق منه؛ يقبل الصيغة الحالية والنسخ القديمة (بيانات خام أو أرشيف السنة)
  function parse(text) {
    var o;
    try { o = JSON.parse(text); } catch (_) { return { ok: false, error: 'الملف ليس بصيغة JSON صالحة' }; }
    if (o && o.app === APP && o.kind === 'archive' && o.data !== undefined) {
      if (invalidEnvelopeFormat(o)) return { ok: false, error: o.format > FORMAT ? 'هذا الأرشيف أحدث من البرنامج، حدّث البرنامج أولًا' : 'رقم صيغة الأرشيف غير صالح' };
      if (!looksLikeState(o.data)) return { ok: false, error: 'محتوى الأرشيف غير صالح' };
      return { ok: true, kind: 'archive', schoolYear: o.schoolYear || '', exportedAt: o.archivedAt || null, device: o.device || null, updatedAt: o.updatedAt || o.data.updatedAt || null, state: o.data };
    }
    if (o && o.app === APP && o.data !== undefined) {
      if (invalidEnvelopeFormat(o)) return { ok: false, error: o.format > FORMAT ? 'هذه النسخة أحدث من البرنامج، حدّث البرنامج أولًا' : 'رقم صيغة النسخة غير صالح' };
      if (!looksLikeState(o.data)) return { ok: false, error: 'محتوى النسخة غير صالح' };
      return { ok: true, kind: 'backup', exportedAt: o.exportedAt || null, device: o.device || null, updatedAt: o.updatedAt || o.data.updatedAt || null, state: o.data };
    }
    if (o && o.archive && looksLikeState(o.data)) return { ok: true, kind: 'archive', schoolYear: o.schoolYear || '', exportedAt: o.archivedAt || null, device: null, updatedAt: o.data.updatedAt || null, state: o.data };
    if (looksLikeState(o)) return { ok: true, kind: 'legacy', exportedAt: null, device: null, updatedAt: o.updatedAt || null, state: o };
    return { ok: false, error: 'الملف ليس نسخة احتياطية من المخبري المتميز' };
  }

  // تنفيذ استيراد/تراجع ذري قدر الإمكان مع حفظ نسخة التراجع حتى نجاح التخزين الدائم.
  function commitImport(storage, key, preKey, nextText, save) {
    if (!storage || typeof storage.getItem !== 'function' || typeof storage.setItem !== 'function'
      || typeof storage.removeItem !== 'function' || typeof save !== 'function') {
      return Promise.reject(new Error('واجهة التخزين أو الحفظ غير متاحة'));
    }
    // Enforce the shared import ceiling at the storage boundary as well as in the UI.
    if (typeof nextText !== 'string' || new Blob([nextText]).size > 25 * 1024 * 1024) {
      return Promise.reject(new Error('حجم البيانات المستوردة يتجاوز الحد المشترك (25 ميغابايت)؛ لم تتغير البيانات الحالية'));
    }
    // commitImport is also a public module boundary: never mutate storage unless
    // the supplied text is raw application state accepted by the same validator.
    var candidate;
    try { candidate = JSON.parse(nextText); }
    catch (_) { return Promise.reject(new Error('ملف البيانات المستوردة ليس JSON صالحاً')); }
    if (!looksLikeState(candidate)) {
      return Promise.reject(new Error('بنية البيانات المستوردة غير صالحة؛ لم تتغير البيانات الحالية'));
    }
    var current, previousUndo;
    try {
      current = storage.getItem(key);
      if (typeof current !== 'string' || !current) throw new Error('تعذّر قراءة البيانات الحالية؛ أُلغي الاستيراد لحمايتها');
      previousUndo = storage.getItem(preKey);
      storage.setItem(preKey, current);
      if (storage.getItem(preKey) !== current) {
        throw new Error('تعذّر التحقق من حفظ نسخة الأمان؛ أُلغي الاستيراد دون تغيير البيانات الحالية');
      }
      try {
        storage.setItem(key, nextText);
        if (storage.getItem(key) !== nextText) throw new Error('تعذّر التحقق من حفظ البيانات المستوردة');
      }
      catch (writeError) {
        if (previousUndo === null) storage.removeItem(preKey);
        else storage.setItem(preKey, previousUndo);
        storage.setItem(key, current);
        throw writeError;
      }
    } catch (error) {
      return Promise.reject(error);
    }
    return Promise.resolve().then(function () { return save(nextText); }).then(function (result) {
      if (result && result.ok === true) {
        var committedText = typeof result.text === 'string' ? result.text : nextText;
        storage.setItem(key, committedText);
        if (storage.getItem(key) !== committedText) throw new Error('تعذّر مزامنة نسخة WebView مع الحالة المعتمدة');
        return { ok: true };
      }
      throw new Error('تعذّر حفظ النسخة المستوردة في التخزين الدائم');
    }).catch(function (error) {
      try { storage.setItem(key, current); }
      catch (_) { return { ok: false, rolledBack: false, error: error }; }
      return Promise.resolve().then(function () { return save(current); }).then(function (rollback) {
        if (rollback && rollback.ok === true) {
          try {
            storage.setItem(key, typeof rollback.text === 'string' ? rollback.text : current);
            if (previousUndo === null) storage.removeItem(preKey);
            else storage.setItem(preKey, previousUndo);
          } catch (_) {}
          return { ok: false, rolledBack: true, error: error };
        }
        return { ok: false, rolledBack: false, error: error };
      }, function () {
        return { ok: false, rolledBack: false, error: error };
      });
    });
  }

  function commitUndo(storage, key, preKey, save) {
    if (!storage || typeof storage.getItem !== 'function' || typeof storage.setItem !== 'function'
      || typeof storage.removeItem !== 'function' || typeof save !== 'function') {
      return Promise.reject(new Error('واجهة التخزين أو الحفظ غير متاحة'));
    }
    var current, previous;
    try {
      current = storage.getItem(key);
      previous = storage.getItem(preKey);
      if (typeof current !== 'string' || !current || typeof previous !== 'string' || !previous) {
        throw new Error('لا توجد نسخة أمان صالحة أو تعذّرت قراءة البيانات الحالية');
      }
      if (new Blob([previous]).size > 25 * 1024 * 1024) {
        throw new Error('نسخة الأمان تتجاوز الحد المشترك (25 ميغابايت)؛ لم تتغير البيانات الحالية');
      }
      var previousState;
      try { previousState = JSON.parse(previous); }
      catch (_) { throw new Error('نسخة الأمان تالفة؛ لم تتغير البيانات الحالية'); }
      if (!looksLikeState(previousState)) {
        throw new Error('بنية نسخة الأمان غير صالحة؛ لم تتغير البيانات الحالية');
      }
      // لا نحذف PRE هنا؛ يبقى متاحاً حتى نجاح الحفظ الدائم.
      storage.setItem(key, previous);
      if (storage.getItem(key) !== previous) {
        throw new Error('تعذّر التحقق من استعادة البيانات محلياً؛ بقيت نسخة الأمان محفوظة');
      }
    } catch (error) {
      try {
        if (typeof current === 'string' && current) {
          storage.setItem(key, current);
          if (storage.getItem(key) !== current) throw new Error('تعذّر التحقق من إعادة البيانات الحالية');
        }
      } catch (_) {
        return Promise.reject(new Error('تعذّر التراجع المحلي بأمان؛ احتفظ بنسخة الأمان ولا تغلق التطبيق'));
      }
      return Promise.reject(error);
    }
    return Promise.resolve().then(function () { return save(previous); }).then(function (result) {
      if (!result || result.ok !== true) throw new Error('تعذّر حفظ البيانات المستعادة');
      var committedText = typeof result.text === 'string' ? result.text : previous;
      storage.setItem(key, committedText);
      if (storage.getItem(key) !== committedText) throw new Error('تعذّر مزامنة نسخة WebView مع الحالة المستعادة');
      var cleanupPending = false;
      try { storage.removeItem(preKey); } catch (_) { cleanupPending = true; }
      return { ok: true, cleanupPending: cleanupPending };
    }).catch(function (error) {
      try { storage.setItem(key, current); }
      catch (_) { return { ok: false, rolledBack: false, error: error }; }
      return Promise.resolve().then(function () { return save(current); }).then(function (rollback) {
        if (rollback && rollback.ok === true && typeof rollback.text === 'string') {
          try { storage.setItem(key, rollback.text); } catch (_) {}
        }
        return { ok: false, rolledBack: !!(rollback && rollback.ok === true), error: error };
      }, function () {
        return { ok: false, rolledBack: false, error: error };
      });
    });
  }

  return { APP: APP, FORMAT: FORMAT, PREFIX: PREFIX, fileName: fileName, archiveFileName: archiveFileName, buildArchive: buildArchive, isBackupName: isBackupName, backupNameSortKey: backupNameSortKey, looksLikeState: looksLikeState, build: build, parse: parse, commitImport: commitImport, commitUndo: commitUndo };
});
