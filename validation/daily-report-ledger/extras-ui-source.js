(function () {
"use strict";
// واجهة: شاشة الحساب والقفل، الساعة والتاريخ الهجري، قسم الحساب، زر التحديث.
var A = window.MukhbiriAuth, C = window.MukhbiriCalendar;
var AUTH_KEY = "mukhbiri_auth", FAIL_KEY = "mukhbiri_fail";
var MONTHS = ["جانفي","فيفري","مارس","أفريل","ماي","جوان","جويلية","أوت","سبتمبر","أكتوبر","نوفمبر","ديسمبر"];
var DAYS = ["الأحد","الاثنين","الثلاثاء","الأربعاء","الخميس","الجمعة","السبت"];

function $(id) { return document.getElementById(id); }
function card() { return $("mkCard"); }
function esc(s) {
  return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
  });
}
function readJSON(k, def) {
  try { var v = JSON.parse(localStorage.getItem(k) || "null"); return v == null ? def : v; }
  catch (e) { return def; }
}
function writeJSON(k, v) { localStorage.setItem(k, JSON.stringify(v)); }
function getAuth() { return readJSON(AUTH_KEY, null); }
function setAuth(r) { writeJSON(AUTH_KEY, r); }
function currentIdleMinutes() {
  var nativeMinutes = state.authProfile && state.authProfile.idleMinutes;
  if (Number.isInteger(nativeMinutes) && nativeMinutes >= 1 && nativeMinutes <= 120) return nativeMinutes;
  var legacy = getAuth(), legacyMinutes = legacy && legacy.idleMinutes;
  return Number.isInteger(legacyMinutes) && legacyMinutes >= 1 && legacyMinutes <= 120 ? legacyMinutes : A.DEFAULT_IDLE_MIN;
}
function currentUserName() {
  if (state.authProfile && state.authProfile.configured && typeof state.authProfile.user === "string") return state.authProfile.user;
  var legacy = getAuth();
  return legacy && typeof legacy.user === "string" ? legacy.user : "";
}
function hasNativeSecureAuth(api) {
  return !!(api && typeof api.authProfile === "function");
}
function requireNativeAuthMethod(api, method) {
  if (hasNativeSecureAuth(api) && typeof api[method] !== "function") {
    throw new Error("واجهة المصادقة الأصلية غير مكتملة (" + method + ")؛ أُوقفت العملية دون الرجوع إلى التخزين المحلي.");
  }
}
async function confirmNativeOwnerSession(api) {
  requireNativeAuthMethod(api, "authProfile");
  requireNativeAuthMethod(api, "authSessionStatus");
  var profile = await api.authProfile();
  var session = await api.authSessionStatus();
  if (!profile || profile.configured !== true || profile.error) {
    throw new Error(profile && profile.error || "لم يتم تأكيد إعداد الحماية على الجهاز بعد العملية.");
  }
  if (profile.scope !== "DEVICE_LOCAL" || profile.globalOwner !== "NOT_ASSERTED"
      || !session || session.scope !== "DEVICE_LOCAL" || session.globalOwner !== "NOT_ASSERTED") {
    throw new Error("تعذّر تأكيد نطاق جلسة الحماية المحلية.");
  }
  if (session.ok !== true || session.role !== "OWNER") {
    throw new Error(session && session.error || "لم يتم تأكيد جلسة الحماية؛ أبقينا بيانات التوافق دون تغيير.");
  }
  state.authProfile = profile;
  state.secureAuthConfigured = true;
  // Remove the old renderer verifier only after native profile and OWNER session both verify.
  try { localStorage.removeItem(AUTH_KEY); localStorage.removeItem(FAIL_KEY); } catch (_) {}
  return profile;
}
function setMsg(text, kind) {
  var m = $("mk-msg"); if (!m) return;
  m.textContent = text || "";
  m.className = "mk-msg" + (kind === "err" ? " mk-err" : kind === "warn" ? " mk-warn" : "");
}

var state = { unlocked: false, lastAct: Date.now(), cal: null };
var lockTimer = null;
function stopLockTimer() { if (lockTimer) { clearInterval(lockTimer); lockTimer = null; } }

var STYLE = [
  "#mkAuth{position:fixed;inset:0;z-index:10000;display:flex;flex-direction:column;align-items:center;justify-content:center;",
  "padding:20px;background:linear-gradient(160deg,#1F4B41,#0F2A24);direction:rtl;font-family:Tajawal,Tahoma,sans-serif;color:#1A2E28}",
  ".mk-bless{text-align:center;color:#F0E1C2;margin-bottom:18px}",
  ".mk-bless-1{font-family:Amiri,serif;font-size:22px;font-weight:700}",
  ".mk-bless-2{font-family:Amiri,serif;font-size:16px;opacity:.9;margin-top:6px}",
  ".mk-card{background:#FBFAF4;border-radius:10px;padding:24px 26px;width:100%;max-width:420px;box-shadow:0 10px 30px rgba(0,0,0,.3)}",
  ".mk-card h3{margin:0 0 12px;color:#1F4B41;font-size:19px}",
  ".mk-card label{display:block;font-size:13px;margin:10px 0 4px;color:#48594F}",
  ".mk-card input[type=text],.mk-card input[type=password],.mk-card input:not([type]){width:100%;padding:9px 10px;border:1px solid #B9AD8D;border-radius:4px;font-size:14px;box-sizing:border-box;font-family:inherit}",
  ".mk-row{position:relative}.mk-row input{padding-left:40px !important}",
  ".mk-eye{position:absolute;left:8px;top:8px;border:0;background:transparent;cursor:pointer;font-size:16px}",
  ".mk-btn{width:100%;margin-top:14px;background:#1F4B41;color:#fff;border:0;border-radius:5px;padding:10px;font-size:15px;font-weight:700;cursor:pointer}",
  ".mk-btn:disabled{opacity:.5;cursor:not-allowed}",
  ".mk-link{background:none;border:0;color:#2E6656;text-decoration:underline;cursor:pointer;font-size:13px;margin-top:10px;padding:0}",
  ".mk-msg{font-size:13px;margin-top:10px;min-height:18px}.mk-err{color:#8C3A2B}.mk-warn{color:#9C6B2B}",
  ".mk-key{font-family:monospace;font-size:20px;letter-spacing:2px;background:#F4F0E4;border:1px dashed #9C6B2B;padding:12px;text-align:center;border-radius:6px;direction:ltr;margin:10px 0}",
  ".mk-clock{font-size:12px;color:#48594F;line-height:1.5;text-align:left;min-width:210px}",
  ".mk-clock b{color:#1F4B41;font-size:15px}",
  ".mk-dua{background:#F0E1C2;border-radius:4px;padding:6px 8px;margin-top:4px;font-family:Amiri,serif;font-size:13px;color:#1A2E28}"
].join("");

function pwRow(id, label) {
  return "<label>" + label + '</label><div class="mk-row"><input type="password" id="' + id +
    '" autocomplete="new-password"><button type="button" class="mk-eye" title="إظهار/إخفاء">👁️</button></div>';
}
function capsHTML() {
  return '<div id="mk-caps" class="mk-msg mk-warn" style="display:none">⚠️ مفتاح Caps Lock مفعّل</div>';
}
function bindCommon() {
  var c = card();
  c.querySelectorAll(".mk-eye").forEach(function (b) {
    b.onclick = function () {
      var inp = b.previousElementSibling;
      inp.type = inp.type === "password" ? "text" : "password";
    };
  });
  c.querySelectorAll("input[type=password]").forEach(function (inp) {
    var caps = function (e) {
      var on = e.getModifierState && e.getModifierState("CapsLock");
      var box = $("mk-caps"); if (box) box.style.display = on ? "block" : "none";
    };
    inp.addEventListener("keydown", caps);
    inp.addEventListener("keyup", caps);
  });
}

function unlockApp() {
  stopLockTimer();
  state.unlocked = true; state.lastAct = Date.now();
  $("mkAuth").style.display = "none";
  try { window.dispatchEvent(new Event("mukhbiri:auth-unlocked")); } catch (_) {}
}
window.addEventListener("mukhbiri:auth-required", function(){
  if (state.unlocked) lockApp("انتهت جلسة الحماية؛ سجّل الدخول مجدداً.");
});
function lockApp(note) {
  state.unlocked = false;
  try { window.dispatchEvent(new Event("mukhbiri:auth-locked")); } catch (_) {}
  var api = window.mukhbiriAPI;
  if (api && typeof api.authLogout === "function") api.authLogout().catch(function () {});
  $("mkAuth").style.display = "flex";
  screenLogin(note);
}
// واجهة صغيرة وآمنة يستعملها الأرشيف لمعرفة أن الجلسة الحالية موثّقة قبل إعادة تحميل الصفحة.
window.MukhbiriAuthUI = {
  isUnlocked: function () { return !!state.unlocked; }
};

function screenSetup() {
  stopLockTimer();
  card().innerHTML = "<h3>إعداد حماية البرنامج</h3>"
    + '<p class="hint">أول تشغيل على هذا الجهاز. أنشئ بيانات الدخول لحماية البرنامج.</p>'
    + '<p class="hint">ستستخدم كلمة المرور وكود الاسترجاع للدخول واستعادة الحساب عند الحاجة.</p>'
    + "<label>اسم المستخدم</label><input type=\"text\" id=\"mk-user\" autocomplete=\"username\">"
    + pwRow("mk-pw", "كلمة المرور (10 أحرف على الأقل)") + pwRow("mk-pw2", "تأكيد كلمة المرور")
    + pwRow("mk-rk", "كود الاسترجاع (8 أحرف أو أرقام على الأقل، تختاره أنت)") + pwRow("mk-rk2", "تأكيد كود الاسترجاع")
    + capsHTML() + '<div id="mk-msg" class="mk-msg"></div>'
    + '<button class="mk-btn" id="mk-go">حفظ بيانات الحماية</button>';
  bindCommon();
  $("mk-go").onclick = async function () {
    var u = $("mk-user").value.trim();
    var err = u ? A.validatePassword($("mk-pw").value, $("mk-pw2").value) : "أدخل اسم المستخدم";
    if (!err) err = A.validateRecoveryKey($("mk-rk").value, $("mk-pw").value);
    if (!err && $("mk-rk").value !== $("mk-rk2").value) err = "كودا الاسترجاع غير متطابقين";
    if (err) return setMsg(err, "err");
    try {
      var api = window.mukhbiriAPI;
      if (hasNativeSecureAuth(api)) {
        requireNativeAuthMethod(api, "authCreateOwner");
        var secured = await api.authCreateOwner(u, $("mk-pw").value, $("mk-rk").value);
        if (!secured || secured.ok !== true) throw new Error(secured && secured.error || "تعذّر إعداد الحماية الآمنة.");
        await confirmNativeOwnerSession(api);
      } else {
        var res = await A.makeAccount(u, $("mk-pw").value, undefined, $("mk-rk").value);
        setAuth(res.record);
      }
      unlockApp();
    } catch (e) { setMsg(e.message, "err"); }
  };
}

function screenKey(key) {
  stopLockTimer();
  card().innerHTML = "<h3>مفتاح الاسترجاع</h3>"
    + '<p class="mk-msg mk-warn">هذا المفتاح لن يُعرض مرة أخرى. احفظه خارج البرنامج (ورقة أو ملف آمن). بدونه لا يمكن استرجاع الحساب إذا نسيت كلمة المرور.</p>'
    + '<div class="mk-key">' + esc(key) + "</div>"
    + '<button class="mk-link" id="mk-copy">📋 نسخ المفتاح</button>'
    + '<label style="display:flex;gap:8px;align-items:center;margin-top:14px"><input type="checkbox" id="mk-saved" style="width:auto"> حفظت المفتاح في مكان آمن</label>'
    + '<div id="mk-msg" class="mk-msg"></div>'
    + '<button class="mk-btn" id="mk-go" disabled>متابعة</button>';
  $("mk-copy").onclick = function () {
    try { navigator.clipboard.writeText(key); setMsg("تم النسخ"); }
    catch (e) { setMsg("تعذّر النسخ — انسخه يدويًا", "err"); }
  };
  $("mk-saved").onchange = function () { $("mk-go").disabled = !$("mk-saved").checked; };
  $("mk-go").onclick = function () { unlockApp(); };
}

function screenLogin(note) {
  stopLockTimer();
  var rec = getAuth();
  var firstOwnerAction = hasNativeSecureAuth(window.mukhbiriAPI)
    && state.authProfile && state.authProfile.configured === false
    ? '<button class="mk-link" id="mk-first-owner">إعداد الحماية على هذا الجهاز</button>'
    : '';
  card().innerHTML = "<h3>تسجيل الدخول</h3>"
    + '<p class="hint">مرحبًا ' + esc((state.authProfile && state.authProfile.user) || (rec && rec.user)) + "</p>"
    + ''
    + pwRow("mk-pw", "كلمة المرور") + capsHTML()
    + '<div id="mk-msg" class="mk-msg' + (note ? " mk-warn" : "") + '">' + esc(note || "") + "</div>"
    + '<button class="mk-btn" id="mk-go">دخول</button>'
    + '<button class="mk-link" id="mk-forgot">نسيت كلمة المرور؟</button>'
    + firstOwnerAction;
  bindCommon();
  var firstOwnerButton = $("mk-first-owner");
  if (firstOwnerButton) firstOwnerButton.onclick = function () { screenSetup(); };
  var go = $("mk-go"), shown = false, nativeLockChecking = false, nativeLockRequest = 0;
  async function tick() {
    var g = $("mk-go");
    if (!g) { nativeLockRequest++; return stopLockTimer(); }
    var ls;
    var api = window.mukhbiriAPI;
    if (hasNativeSecureAuth(api)) {
      if (nativeLockChecking) return;
      nativeLockChecking = true;
      var request = ++nativeLockRequest;
      g.disabled = true;
      try {
        requireNativeAuthMethod(api, "authLoginLockout");
        var nativeStatus = await api.authLoginLockout();
        if (request !== nativeLockRequest || $("mk-go") !== g) return;
        if (!nativeStatus || nativeStatus.ok !== true) {
          shown = true;
          setMsg(nativeStatus && nativeStatus.error || "تعذّر التحقق من حالة قفل الدخول؛ أُوقف الدخول مؤقتًا.", "err");
          return;
        }
        ls = { locked: nativeStatus.locked === true, remainingMs: Number(nativeStatus.remainingMs) || 0 };
      } catch (error) {
        if (request !== nativeLockRequest || $("mk-go") !== g) return;
        shown = true;
        setMsg(error && error.message || "تعذّر التحقق من حالة قفل الدخول؛ أُوقف الدخول مؤقتًا.", "err");
        return;
      } finally {
        nativeLockChecking = false;
      }
    } else {
      ls = A.lockState(readJSON(FAIL_KEY, { n: 0, until: 0 }));
    }
    if (ls.locked) {
      g.disabled = true; shown = true;
      setMsg("تم قفل الدخول مؤقتًا. أعد المحاولة بعد " + Math.ceil(ls.remainingMs / 1000) + " ثانية", "err");
    } else {
      g.disabled = false;
      if (shown) { setMsg(""); shown = false; }
    }
  }
  tick();
  lockTimer = setInterval(tick, 1000);

  $("mk-pw").addEventListener("keydown", function (e) { if (e.key === "Enter") go.click(); });
  go.onclick = async function () {
    if (!hasNativeSecureAuth(window.mukhbiriAPI) && A.lockState(readJSON(FAIL_KEY, { n: 0, until: 0 })).locked) return;
    var password = $("mk-pw").value;
    var api = window.mukhbiriAPI, ok = false;
    if (hasNativeSecureAuth(api) || (api && typeof api.authLogin === "function")) {
      try {
        var authResult;
        if (state.secureAuthConfigured) {
          requireNativeAuthMethod(api, "authLogin");
          authResult = await api.authLogin(password);
        } else {
          var legacyRecord = getAuth();
          if (!legacyRecord) { screenSetup(); return; }
          requireNativeAuthMethod(api, "authBootstrap");
          authResult = await api.authBootstrap(legacyRecord, password);
          if (authResult && authResult.ok) state.secureAuthConfigured = true;
        }
        if (!authResult || authResult.ok !== true) {
          setMsg(authResult && authResult.error || "كلمة المرور غير صحيحة", "err");
          $("mk-pw").value = "";
          await tick();
          return;
        }
        await confirmNativeOwnerSession(api);
        ok = true;
      } catch (error) {
        setMsg(error && error.message || "تعذّر التحقق من بيانات الحماية الآمنة.", "err");
        $("mk-pw").value = "";
        return;
      }
    } else {
      ok = await A.verifyPassword(getAuth(), password);
    }
    if (ok) { if (!hasNativeSecureAuth(window.mukhbiriAPI)) writeJSON(FAIL_KEY, { n: 0, until: 0 }); unlockApp(); return; }
    if (hasNativeSecureAuth(api)) {
      // Native credential storage owns lockout state; never mirror failed attempts in Renderer storage.
      await tick();
      return;
    }
    var nf = A.registerFailure(readJSON(FAIL_KEY, { n: 0, until: 0 }));
    writeJSON(FAIL_KEY, nf);
    if (nf.until) setMsg("تم قفل الدخول لمدة دقيقتين بعد 5 محاولات خاطئة", "err");
    else setMsg("كلمة المرور غير صحيحة — المحاولات المتبقية: " + (A.MAX_FAILS - nf.n), "err");
    $("mk-pw").value = "";
  };
  $("mk-forgot").onclick = screenRecover;
}

function screenRecover() {
  stopLockTimer();
  card().innerHTML = "<h3>استرجاع الحساب</h3>"
    + '<p class="hint">أدخل كود الاسترجاع الذي اخترته عند إنشاء الحساب، ثم كلمة مرور جديدة. الكود لا يتغير بالاسترجاع.</p>'
    + '<label>كود الاسترجاع</label><input type="password" id="mk-rkey" dir="ltr">'
    + pwRow("mk-pw", "كلمة المرور الجديدة") + pwRow("mk-pw2", "تأكيد كلمة المرور الجديدة") + capsHTML()
    + '<div id="mk-msg" class="mk-msg"></div>'
    + '<button class="mk-btn" id="mk-go">استرجاع الحساب</button>'
    + '<button class="mk-link" id="mk-back">رجوع</button>';
  bindCommon();
  $("mk-back").onclick = function () { screenLogin(""); };
  $("mk-go").onclick = async function () {
    var err = A.validatePassword($("mk-pw").value, $("mk-pw2").value);
    if (err) return setMsg(err, "err");
    try {
      var api = window.mukhbiriAPI;
      if (hasNativeSecureAuth(api)) {
        requireNativeAuthMethod(api, "authResetOwnerRecovery");
        var secured = await api.authResetOwnerRecovery($("mk-rkey").value, $("mk-pw").value);
        if (!secured || secured.ok !== true) throw new Error(secured && secured.error || "تعذّر استرجاع بيانات الدخول الآمنة.");
        await confirmNativeOwnerSession(api);
      } else {
        var res = await A.resetWithRecovery(getAuth(), $("mk-rkey").value, $("mk-pw").value);
        setAuth(res.record);
        writeJSON(FAIL_KEY, { n: 0, until: 0 });
      }
      unlockApp();
    } catch (e) { setMsg(e.message, "err"); }
  };
}

// ---------- القفل التلقائي بعد الخمول ----------
function idleCheck() {
  if (!state.unlocked) return;
  var mins = currentIdleMinutes();
  if (Date.now() - state.lastAct > mins * 60000) lockApp("تم القفل تلقائيًا بعد فترة خمول");
}

// ---------- ترحيل سجل التقارير اليومية: معاينة فقط حتى تأكيد المالك ----------
function renderDailyReportMigrationCard(host) {
  var api = window.mukhbiriAPI || {};
  if (typeof api.previewDailyReportLedgerMigration !== "function"
      || typeof api.commitDailyReportLedgerMigration !== "function") return;
  var old = document.getElementById("mk-migration-card");
  if (old) old.remove();

  var card = document.createElement("div");
  card.className = "card";
  card.id = "mk-migration-card";
  var title = document.createElement("h2");
  title.textContent = "ترحيل سجل التقارير اليومية";
  var explanation = document.createElement("p");
  explanation.className = "hint";
  explanation.textContent = "المعاينة لا تغيّر البيانات. لن يبدأ الترحيل إلا بعد تأكيد صريح منك، وبعد إنشاء نسخة احتياطية والتحقق منها وإعادة فحص جيل البيانات تحت قفل حصري.";
  var previewButton = document.createElement("button");
  previewButton.className = "btn secondary sm";
  previewButton.textContent = "فحص إمكانية الترحيل";
  var status = document.createElement("p");
  status.className = "hint";
  status.setAttribute("role", "status");
  var details = document.createElement("pre");
  details.className = "hint";
  details.style.whiteSpace = "pre-wrap";
  details.style.direction = "ltr";
  details.style.textAlign = "left";
  var commitButton = document.createElement("button");
  commitButton.className = "btn sm";
  commitButton.textContent = "تأكيد الترحيل";
  commitButton.hidden = true;
  var reloadButton = document.createElement("button");
  reloadButton.className = "btn secondary sm";
  reloadButton.textContent = "إعادة تحميل التطبيق";
  reloadButton.hidden = true;
  card.append(title, explanation, previewButton, status, details, commitButton, reloadButton);
  host.appendChild(card);

  var currentPreview = null;
  var busy = false;
  var gateOpen = false;
  async function refreshGate() {
    try {
      var gate = await api.migrationBackupStatus();
      gateOpen = !!(gate && gate.integrationEnabled === true);
      previewButton.disabled = !gateOpen || busy;
      status.textContent = gateOpen
        ? "بوابة الترحيل مفتوحة؛ يمكنك طلب معاينة للقراءة فقط."
        : "بوابة الترحيل مغلقة حالياً. لن تُنفّذ معاينة أو عملية ترحيل قبل اعتماد التفعيل بعد اكتمال اختبارات القبول.";
    } catch (error) {
      gateOpen = false;
      previewButton.disabled = true;
      status.textContent = "تعذّر التحقق من بوابة الترحيل؛ أبقيناها مغلقة: "
        + String(error && (error.code || error.message) || error);
    }
  }
  function setBusy(value) {
    busy = value;
    previewButton.disabled = value || !gateOpen;
    commitButton.disabled = value || !gateOpen;
    previewButton.textContent = value ? "جارٍ التحقق..." : "فحص إمكانية الترحيل";
  }
  previewButton.addEventListener("click", async function () {
    if (busy || !gateOpen) return;
    await refreshGate();
    if (!gateOpen) return;
    currentPreview = null;
    commitButton.hidden = true;
    reloadButton.hidden = true;
    details.textContent = "";
    setBusy(true);
    try {
      var result = await api.previewDailyReportLedgerMigration();
      if (!result || result.ok !== true) {
        status.textContent = "تعذّرت المعاينة: " + String(result && result.code || "MIGRATION_PREVIEW_FAILED");
        details.textContent = result && result.blockers ? JSON.stringify(result.blockers, null, 2) : "";
        return;
      }
      if (result.ready !== true) {
        status.textContent = result.code === "ALREADY_MIGRATED"
          ? "سجل التقارير اليومية مرحّل بالفعل؛ لم تتغير البيانات."
          : "الترحيل غير جاهز: " + String(result.code || "MIGRATION_BLOCKED") + ". لم تتغير البيانات.";
        details.textContent = result.blockers ? JSON.stringify(result.blockers, null, 2) : "";
        return;
      }
      currentPreview = result;
      status.textContent = "المعاينة جاهزة للقراءة فقط. جيل المصدر: " + result.sourceGeneration
        + ". تنتهي صلاحيتها: " + new Date(result.expiresAt).toLocaleString() + ".";
      details.textContent = "أعداد السجلات المرشحة:\n" + JSON.stringify(result.counts || {}, null, 2)
        + "\n\nبصمة المصدر SHA-256:\n" + String(result.sourceSha256 || "");
      commitButton.hidden = false;
    } catch (error) {
      status.textContent = "فشلت المعاينة: " + String(error && (error.code || error.message) || error);
    } finally { setBusy(false); }
  });

  commitButton.addEventListener("click", async function () {
    if (busy || !currentPreview || !gateOpen) return;
    await refreshGate();
    if (!gateOpen) { currentPreview = null; commitButton.hidden = true; return; }
    var accepted = window.confirm(
      "سيُنشئ التطبيق نسخة احتياطية موثّقة من المصدر الحالي، ثم يعيد التحقق من البيانات والقفل قبل حفظ سجل التقارير الجديد.\n\nلن تُحذف النسخة الاحتياطية. هل تؤكد تنفيذ الترحيل الآن؟"
    );
    if (!accepted) return;
    setBusy(true);
    try {
      var result = await api.commitDailyReportLedgerMigration(currentPreview, true);
      currentPreview = null;
      commitButton.hidden = true;
      if (result && result.ok === true && result.migrated === true && result.backupVerified === true) {
        status.textContent = "نجح الترحيل وحُفظت النسخة الاحتياطية والتحقق منها. أعد تحميل التطبيق لعرض السجل الجديد.";
        reloadButton.hidden = false;
      } else {
        status.textContent = "لم يُؤكَّد تنفيذ الترحيل: " + String(result && result.code || "MIGRATION_NOT_COMMITTED")
          + ". أعد المعاينة قبل أي محاولة أخرى.";
        details.textContent = result && result.backupVerified === true
          ? "النسخة الاحتياطية تحققت بنجاح، لكن لم يتم تأكيد الالتزام."
          : "لم يُؤكَّد حفظ الترحيل.";
      }
    } catch (error) {
      currentPreview = null;
      commitButton.hidden = true;
      status.textContent = "توقفت العملية دون تأكيد نجاح الترحيل: "
        + String(error && (error.code || error.message) || error)
        + ". افحص حالة السجل قبل إعادة المحاولة.";
    } finally { setBusy(false); }
  });
  reloadButton.addEventListener("click", function () { window.location.reload(); });
  refreshGate();
}

// ---------- قسم الحساب ----------
function openAccount() {
  var main = document.querySelector("main");
  var panel = $("panel-account");
  if (!panel) {
    panel = document.createElement("section");
    panel.id = "panel-account"; panel.className = "panel";
    main.appendChild(panel);
  }
  document.querySelectorAll(".panel").forEach(function (p) { p.classList.remove("active"); });
  panel.classList.add("active");
  document.querySelectorAll(".navbtn").forEach(function (b) {
    b.classList.toggle("active", b.dataset.sec === "account");
  });
  var top = $("topTitle"); if (top) top.textContent = "الحساب";
  var rec = getAuth() || {};
  var ownerName = currentUserName();
  var idleMinutes = currentIdleMinutes();
  panel.innerHTML = '<div class="card"><h2>الحساب <small>' + esc(ownerName) + "</small></h2>"
    + '<label>القفل التلقائي بعد الخمول (دقائق، من 1 إلى 120)</label>'
    + '<div style="display:flex;gap:8px;align-items:center"><input id="ac-idle" type="number" min="1" max="120" value="' + idleMinutes + '" style="max-width:120px">'
    + '<button class="btn secondary sm" id="ac-idle-save">حفظ</button></div><div id="ac-idle-msg" class="hint"></div></div>'
    + '<div class="card"><h2>تغيير كلمة المرور</h2>'
    + '<label>كلمة المرور الحالية</label><input type="password" id="ac-cur">'
    + '<label>كلمة المرور الجديدة</label><input type="password" id="ac-new">'
    + '<label>تأكيد كلمة المرور الجديدة</label><input type="password" id="ac-new2">'
    + '<button class="btn sm" id="ac-pw-save" style="margin-top:10px">تغيير كلمة المرور</button>'
    + '<div id="ac-pw-msg" class="hint"></div></div>'
    + '<div class="card"><h2>تغيير كود الاسترجاع <small>تختاره أنت، 8 أحرف أو أرقام على الأقل</small></h2>'
    + '<label>كلمة المرور الحالية</label><input type="password" id="ac-rk-cur">'
    + '<label>كود الاسترجاع الجديد</label><input type="password" id="ac-rk-new" dir="ltr">'
    + '<label>تأكيد كود الاسترجاع الجديد</label><input type="password" id="ac-rk-new2" dir="ltr">'
    + '<button class="btn sm" id="ac-rk-save" style="margin-top:10px">تغيير كود الاسترجاع</button>'
    + '<div id="ac-rk-msg" class="hint"></div></div>'
    + '<div class="card"><h2>إجراءات</h2><div class="pill-list">'
    + '<button class="btn secondary" id="ac-lock">🔒 قفل البرنامج الآن</button>'
    + '<button class="btn secondary" id="ac-reload">🔄 إعادة تحميل البرنامج بالكامل</button></div>'
    + '<p class="hint">مفتاح الاسترجاع لا يُعرض مرة أخرى. عند الاسترجاع يُولَّد مفتاح جديد.</p></div>';

  $("ac-idle-save").onclick = async function () {
    var raw = $("ac-idle").value, v = Number(raw), msg = $("ac-idle-msg");
    if (!Number.isInteger(v) || v < 1 || v > 120) { msg.textContent = "أدخل عددًا صحيحًا بين 1 و120"; return; }
    var api = window.mukhbiriAPI;
    try {
      // On Windows, Main Process is authoritative; do not report success from localStorage alone.
      if (hasNativeSecureAuth(api)) {
        requireNativeAuthMethod(api, "authSetIdleMinutes");
        var secured = await api.authSetIdleMinutes(v);
        if (!secured || secured.ok !== true) throw new Error(secured && secured.error || "تعذّر حفظ مهلة الخمول في التخزين الآمن.");
      }
      state.authProfile = Object.assign({}, state.authProfile || {}, { configured: true, idleMinutes: v });
      var r = getAuth();
      if (r) { r.idleMinutes = v; setAuth(r); }
      msg.textContent = "تم حفظ مهلة الخمول";
    } catch (error) {
      msg.textContent = error && error.message || "تعذّر حفظ مهلة الخمول.";
    }
  };
  $("ac-rk-save").onclick = async function () {
    var msg = $("ac-rk-msg");
    var cur = $("ac-rk-cur").value, nk = $("ac-rk-new").value, nk2 = $("ac-rk-new2").value;
    var err = A.validateRecoveryKey(nk, cur);
    if (!err && nk !== nk2) err = "كودا الاسترجاع غير متطابقين";
    if (err) { msg.textContent = err; return; }
    try {
      var api = window.mukhbiriAPI;
      if (hasNativeSecureAuth(api)) {
        requireNativeAuthMethod(api, "authChangeOwnerRecovery");
        var secured = await api.authChangeOwnerRecovery(cur, nk);
        if (!secured || secured.ok !== true) throw new Error(secured && secured.error || "تعذّر حفظ كود الاسترجاع في التخزين الآمن.");
        await confirmNativeOwnerSession(api);
      } else {
        var res = await A.changeRecovery(getAuth(), cur, nk);
        setAuth(res.record);
      }
      $("ac-rk-cur").value = $("ac-rk-new").value = $("ac-rk-new2").value = "";
      msg.textContent = "تم تغيير كود الاسترجاع";
    } catch (e) { msg.textContent = e.message; }
  };
  $("ac-pw-save").onclick = async function () {
    var msg = $("ac-pw-msg");
    var err = A.validatePassword($("ac-new").value, $("ac-new2").value);
    if (err) { msg.textContent = err; return; }
    try {
      var api = window.mukhbiriAPI;
      if (hasNativeSecureAuth(api)) {
        requireNativeAuthMethod(api, "authChangeOwnerPassword");
        var secured = await api.authChangeOwnerPassword($("ac-cur").value, $("ac-new").value);
        if (!secured || secured.ok !== true) throw new Error(secured && secured.error || "تعذّر تحديث كلمة المرور في التخزين الآمن.");
        await confirmNativeOwnerSession(api);
      } else {
        var next = await A.changePassword(getAuth(), $("ac-cur").value, $("ac-new").value);
        setAuth(next);
      }
      $("ac-cur").value = $("ac-new").value = $("ac-new2").value = "";
      msg.textContent = "تم تغيير كلمة المرور";
    } catch (e) { msg.textContent = e.message; }
  };
  $("ac-lock").onclick = function () { lockApp("تم قفل البرنامج"); };
  $("ac-reload").onclick = function () { location.reload(); };
  if (window.MukhbiriBackupUI) window.MukhbiriBackupUI.renderCard($("panel-account"));
  renderDailyReportMigrationCard($("panel-account"));
}

function setupAccountNav() {
  var nav = $("navlist"); if (!nav) return;
  var b = document.createElement("button");
  b.className = "navbtn"; b.dataset.sec = "account";
  b.innerHTML = '<span class="ico">👤</span><span>الحساب</span>';
  b.addEventListener("click", openAccount);
  nav.appendChild(b);
}

// ---------- الساعة والتاريخ ----------
function localGreg(d) {
  return DAYS[d.getDay()] + " " + d.getDate() + " " + MONTHS[d.getMonth()] + " " + d.getFullYear();
}
var LAB_ICON = {
  flask: '<path d="M9 2h6M10 2v6l-5 9a2 2 0 0 0 2 3h10a2 2 0 0 0 2-3l-5-9V2"/><path d="M7.5 15h9"/>',
  beaker: '<path d="M6 3h12M7 3v16a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2V3"/><path d="M7 11h10"/>',
  tube: '<path d="M9 2h6v12a3 3 0 0 1-6 0z"/><path d="M9 2h6"/>',
  atom: '<circle cx="12" cy="12" r="2"/><ellipse cx="12" cy="12" rx="9" ry="4"/><ellipse cx="12" cy="12" rx="9" ry="4" transform="rotate(60 12 12)"/><ellipse cx="12" cy="12" rx="9" ry="4" transform="rotate(-60 12 12)"/>',
  micro: '<path d="M7 20h10M9 16h6M12 16v-5"/><path d="M9 6a3 3 0 0 1 6 0v5h-6z"/><path d="M15 9h2"/>',
  molecule: '<circle cx="6" cy="8" r="2.5"/><circle cx="18" cy="8" r="2.5"/><circle cx="12" cy="17" r="2.5"/><path d="M8 9.5l2.5 5.5M16 9.5l-2.5 5.5M8.5 8h7"/>'
};
function labIcon(name, size){
  return '<svg width="' + (size||20) + '" height="' + (size||20) + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (LAB_ICON[name]||LAB_ICON.flask) + '</svg>';
}
window.labIcon = labIcon;
function renderClock() {
  var box = $("mkClock"); if (!box) return;
  var d = new Date(), p = function (n) { return String(n).padStart(2, "0"); };
  var c = state.cal || { hijri: "", gregorian: localGreg(d), source: "" };
  var hj = c.hijri ? (c.hijri.indexOf("هـ") === -1 ? c.hijri + " هـ" : c.hijri) : "—";
  var dua = C.isRamadan(c.hijri) ? '<div class="mk-dua">🤲 ' + esc(C.duaForHijri(c.hijri)) + "</div>" : "";
  var seq = ["flask","beaker","tube","atom","micro","molecule","flask","beaker","tube","atom","micro","molecule"];
  var active = d.getSeconds() % 12, marks = "";
  for (var k = 0; k < 12; k++) {
    var ang = (k / 12) * 2 * Math.PI - Math.PI / 2, rr = 70;
    var x = 100 + rr * Math.cos(ang) - 11, y = 100 + rr * Math.sin(ang) - 11;
    marks += '<g transform="translate(' + x.toFixed(1) + ' ' + y.toFixed(1) + ')" class="mk-ic' + (k === active ? " mk-on" : "") + '" style="color:' + (k === active ? "var(--brand)" : "var(--ink-faint)") + '">' + labIcon(seq[k], 22).replace('<svg ', '<svg x="0" y="0" ') + '</g>';
  }
  var ticks = ""; for (var t = 0; t < 60; t++) { var a2 = (t / 60) * 2 * Math.PI - Math.PI / 2, r1 = t % 5 === 0 ? 92 : 96; ticks += '<line x1="' + (100 + r1 * Math.cos(a2)).toFixed(1) + '" y1="' + (100 + r1 * Math.sin(a2)).toFixed(1) + '" x2="' + (100 + 98 * Math.cos(a2)).toFixed(1) + '" y2="' + (100 + 98 * Math.sin(a2)).toFixed(1) + '" stroke="var(--ink-faint)" stroke-width="' + (t % 5 === 0 ? 1.6 : 0.8) + '"/>'; }
  var svg = '<svg viewBox="0 0 200 200" width="170" height="170" aria-label="ساعة">'
    + '<circle cx="100" cy="100" r="98" fill="var(--paper)" stroke="var(--brand)" stroke-width="2.5"/>' + ticks + marks
    + '<text x="100" y="106" text-anchor="middle" font-family="Courier New,Consolas,monospace" font-size="20" font-weight="700" fill="var(--ink)">' + p(d.getHours()) + ":" + p(d.getMinutes()) + '</text>'
    + '<text x="100" y="124" text-anchor="middle" font-family="Courier New,Consolas,monospace" font-size="13" fill="var(--brand)">' + p(d.getSeconds()) + '</text>'
    + '</svg>';
  box.innerHTML = '<div class="mk-dial">' + svg + '</div>' + esc(c.gregorian) + "<br>"
    + esc(hj) + " <small>(" + esc(c.source) + ")</small>" + dua;
}

function loadCalendar() {
  var now = new Date();
  var local = { hijri: C.localHijri(now), gregorian: localGreg(now), source: "تقريبي (محلي)" };
  var api = window.mukhbiriAPI;
  if (api && api.getCalendar) {
    return api.getCalendar().then(function (r) {
      state.cal = (r && r.ok && r.hijri)
        ? { hijri: r.hijri, gregorian: r.gregorian || local.gregorian, source: "وزارة الشؤون الدينية" }
        : local;
    }).catch(function () { state.cal = local; }).then(renderClock);
  }
  state.cal = local; renderClock();
  return Promise.resolve();
}

function navigateTo(sec) {
  var b = document.querySelector('.navbtn[data-sec="' + sec + '"]');
  if (b) b.click();
}
function setupSearch() {
  var bell = $("notifBell"); if (!bell || !window.MukhbiriSearch) return;
  var wrap = document.createElement("div");
  wrap.id = "mkSearchWrap"; wrap.style.position = "relative";
  wrap.innerHTML = '<input id="mkSearch" type="search" placeholder="🔎 بحث شامل…" style="width:220px;padding:6px 10px;border:1px solid var(--line-strong);border-radius:4px;font-family:inherit">'
    + '<div id="mkSearchRes" style="display:none;position:absolute;top:36px;left:0;width:360px;max-height:380px;overflow:auto;background:var(--paper);border:1px solid var(--line-strong);border-radius:6px;box-shadow:0 8px 24px rgba(0,0,0,.18);z-index:70;padding:6px"></div>';
  var topbar = bell.closest(".topbar") || bell.parentNode;
  topbar.appendChild(wrap);
  var inp = $("mkSearch"), box = $("mkSearchRes"), last = [];
  inp.addEventListener("input", function () {
    last = window.MukhbiriSearch.searchAll(window.mukhbiri.state, inp.value, 30);
    box.innerHTML = last.length
      ? last.map(function (r, i) {
        return '<div data-i="' + i + '" style="padding:6px;cursor:pointer;border-bottom:1px solid var(--line)"><span class="tag" style="font-size:11px">' + esc(r.kind)
          + '</span> <b>' + esc(r.label) + '</b> <span class="hint">' + esc(r.sub || "") + "</span></div>";
      }).join("")
      : '<p class="hint" style="padding:6px">لا توجد نتائج</p>';
    box.style.display = inp.value.trim() ? "block" : "none";
  });
  box.addEventListener("click", function (ev) {
    var el = ev.target;
    while (el && el !== box && (el.dataset == null || el.dataset.i === undefined)) el = el.parentNode;
    if (!el || el === box) return;
    var r = last[+el.dataset.i];
    if (!r) return;
    box.style.display = "none"; inp.value = "";
    navigateTo(r.go);
  });
  document.addEventListener("click", function (ev) {
    if (!wrap.contains(ev.target)) box.style.display = "none";
  });
}

function setupTopbar() {
  var bell = $("notifBell"); if (!bell) return;
  var ref = document.createElement("button");
  ref.id = "mkRefresh"; ref.className = "btn ghost sm";
  ref.title = "تحديث الشاشة الحالية"; ref.textContent = "🔄";
  bell.parentNode.insertBefore(ref, bell);
  var clock = document.createElement("div");
  clock.id = "mkClock"; clock.className = "mk-clock";
  bell.parentNode.insertBefore(clock, bell.nextSibling);
  ref.onclick = function () {
    var act = document.querySelector(".navbtn.active");
    if (!act) return;
    if (act.dataset.sec === "account") openAccount(); else act.click();
  };
  setInterval(renderClock, 1000);
}

// ---------- تنبيه الصلاحية في جرس التنبيهات ----------
function isoToday() {
  var d = new Date();
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
}
function expiringList() {
  var K = window.MukhbiriCalc, m = window.mukhbiri;
  if (!K || !m || !m.state) return [];
  var st = m.state, meta = st.matMeta || {}, today = isoToday();
  return (st.reference.chemicals || []).map(function (n) {
    var md = meta[n] || {};
    return { name: n, ex: K.expiryStatus(md.opened, md.shelf, today) };
  }).filter(function (x) { return x.ex.status === "soon" || x.ex.status === "expired"; });
}
var bellLast = null, bellLow = 0;
function refreshBell() {
  var b = $("notifBadge"); if (!b) return;
  // نعرف عدد النواقص من آخر قيمة كتبها البرنامج الأصلي، ثم نضيف المحاليل المنتهية أو القاربة
  if (b.textContent !== bellLast) bellLow = (b.style.display === "none") ? 0 : (parseInt(b.textContent, 10) || 0);
  var total = bellLow + expiringList().length + maintList().length; // طلبات الأساتذة لها جرسها الخاص، ولا تُحسب هنا
  b.style.display = total ? "inline-block" : "none";
  b.textContent = String(total);
  bellLast = b.textContent;
}
function maintList() {
  var MM = window.MukhbiriMaint, m = window.mukhbiri;
  if (!MM || !m || !m.state) return [];
  var o = m.state.maintenance || {}, today = isoToday();
  return Object.keys(o).map(function (k) {
    return { reg: k, ms: MM.maintenanceStatus(o[k].last, o[k].every, today) };
  }).filter(function (x) { return x.ms.status === "due" || x.ms.status === "soon"; });
}
function addMaintSection(panel) {
  var list = maintList(); if (!list.length) return;
  var box = document.createElement("div");
  box.id = "mk-maint-sec"; box.style.marginTop = "12px";
  box.innerHTML = '<div style="font-weight:800;color:#8C3A2B;margin-bottom:6px">🔧 صيانة مستحقة أو قريبة</div>'
    + list.map(function (x) {
      return '<div style="padding:4px 0;border-bottom:1px solid var(--line);font-size:13px">' + esc(x.reg)
        + " — " + (x.ms.status === "due" ? "🔴 متأخرة" : "🟡 تُستحق خلال " + x.ms.daysLeft + " يوم") + "</div>";
    }).join("");
  panel.appendChild(box);
}
function addExpirySection() {
  var panel = $("notifPanel");
  if (!panel || panel.style.display !== "block") return;
  var old = $("mk-exp-sec"); if (old) old.remove();
  var oldM = $("mk-maint-sec"); if (oldM) oldM.remove();
  var oldR = $("mk-req-sec"); if (oldR) oldR.remove();
  // طلبات الأساتذة لها جرسها الخاص (🛎️)؛ لا تُعرض في لوحة جرس المخزون
  addMaintSection(panel);
  var list = expiringList();
  if (!list.length) return;
  var box = document.createElement("div");
  box.id = "mk-exp-sec";
  box.style.marginTop = "12px";
  box.innerHTML = '<div style="font-weight:800;color:#9C6B2B;margin-bottom:6px">🧪 محاليل قاربت الانتهاء أو انتهت</div>'
    + list.map(function (x) {
      return '<div style="padding:4px 0;border-bottom:1px solid var(--line);font-size:13px">' + esc(x.name)
        + " — " + (x.ex.status === "expired" ? "🔴 منتهٍ" : "🟡 تنتهي بعد " + x.ex.daysLeft + " يوم") + "</div>";
    }).join("");
  panel.appendChild(box);
}

function init() {
  var s = document.createElement("style"); s.textContent = STYLE; document.head.appendChild(s);
  var ov = document.createElement("div"); ov.id = "mkAuth";
  ov.innerHTML = '<div class="mk-bless"><div class="mk-bless-1">اللهم صلِّ وسلِّم وبارك على نبينا محمد ﷺ</div>'
    + '<div class="mk-bless-2">اللهم اغفر لي ولوالديّ ولأهلي ولجميع المسلمين</div></div>'
    + '<div class="mk-card" id="mkCard"></div>';
  document.body.appendChild(ov);
  setupTopbar();
  setupSearch();
  setupAccountNav();
  ["mousemove", "keydown", "mousedown", "touchstart", "scroll"].forEach(function (ev) {
    document.addEventListener(ev, function () { state.lastAct = Date.now(); }, true);
  });
  setInterval(idleCheck, 15000);
  var bell = $("notifBell");
  if (bell) bell.addEventListener("click", function () { setTimeout(addExpirySection, 0); });
  setInterval(refreshBell, 3000);
  document.addEventListener("keydown", function (ev) {
    if (!ev.ctrlKey || ev.altKey) return;
    var k = ev.key.toLowerCase();
    if (k === "k") { ev.preventDefault(); var si = $("mkSearch"); if (si) si.focus(); }
    else if (k === "l") { ev.preventDefault(); lockApp("تم قفل البرنامج"); }
    else if (k === "p") { ev.preventDefault(); if (typeof window.runPrint === "function") window.runPrint(); else window.print(); }
  });
  loadCalendar();
  setInterval(loadCalendar, 6 * 60 * 60 * 1000);
  var authApi = window.mukhbiriAPI;
  if (authApi && typeof authApi.authProfile === "function") {
    authApi.authProfile().then(function (profile) {
      state.authProfile = profile || { configured: false };
      state.secureAuthConfigured = !!state.authProfile.configured;
      if (state.authProfile.error) screenLogin(state.authProfile.error);
      else if (state.secureAuthConfigured || getAuth()) screenLogin("");
      else screenSetup();
      ov.style.display = state.unlocked ? "none" : "flex";
    }).catch(function () {
      state.secureAuthConfigured = true;
      screenLogin("تعذّر التحقق من سجل الحماية الآمن. لن نعيد إعداد الحساب تلقائياً.");
      ov.style.display = "flex";
    });
  } else {
    if (!getAuth()) screenSetup();
    else screenLogin("");
    ov.style.display = state.unlocked ? "none" : "flex";
  }
}

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
else init();
})();
