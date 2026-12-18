'use strict';
const { app, BrowserWindow, ipcMain, dialog, Notification, shell, safeStorage, session } = require('electron')
const https = require('https');
const os = require('node:os');
const crypto = require('crypto');
const path = require('path');
const { pathToFileURL } = require('url');
const fs = require('fs');
const { createStore } = require('./data-store');
const { parseHijriGregorian } = require('./calendar-core');
const { readSettings, writeSettings, writeBackup, newestBackup } = require('./backup-store');
const { createGoogleOAuth } = require('./google-oauth');
const { createSyncTokenStore } = require('./sync-token-store');
const { createGitHubSyncBroker, validateRepo, validatePath } = require('./sync-github-broker');
const { createDocumentShareServer } = require('./document-share-server');
const { createSecuritySessionAuthority } = require('./security-session');
const { createCredentialStore } = require('./credential-store');
const { createDeviceKeyStore } = require('./device-key-store');
const { createRootKeyStore } = require('./root-key-store');
const { writeOwnerOnlyFile } = require('./owner-file-acl');
const { createLanSyncServer } = require('./lan-sync-server');
const { createLanSyncPeerStore } = require('./lan-sync-peer-store');
const { isPrivateIPv4 } = require('./lan-sync-core');
const { parseState: parseLanSyncState } = require('./data-recovery-core');
const { createJournalStore } = require('./lan-sync-v2-journal');
const { createWindowsJournalStorage } = require('./lan-sync-v2-journal-storage');
const { createWindowsSnapshotStorage } = require('./lan-sync-v2-snapshot-storage');
const { createPersistence } = require('./lan-sync-v2-persistence');
const { createWindowsMigrationBackupAdapter } = require('./daily-report-migration-backup-adapter');
const { acquireWindowsExclusiveFileLock } = require('./migration-exclusive-file-lock');

let settingsFile = null;
const previewLayouts = new Map();
const previewTitles = new Map();
const previewWindowIds = new Set();
const previewOwnerIds = new Map();
function closeOwnerPreviewWindows() {
  for (const id of Array.from(previewWindowIds)) {
    const preview = BrowserWindow.fromId(id);
    if (preview && !preview.isDestroyed()) preview.close();
  }
}
// مجلد النسخ الاحتياطي (يقرأ الإعداد القديم driveFolder أيضًا لمن اختاره سابقًا)
function currentBackupFolder() { if (!settingsFile) return null; const c = readSettings(settingsFile); return c.backupFolder || c.driveFolder || null; }

function syncTargetFile() { return path.join(app.getPath('userData'), 'github-sync-target.json'); }
function readApprovedSyncTarget() {
  try {
    const value = JSON.parse(fs.readFileSync(syncTargetFile(), 'utf8'));
    return value && typeof value.repo === 'string' && typeof value.path === 'string' ? value : null;
  } catch (_) { return null; }
}
function isApprovedSyncTarget(repo, filePath) {
  const approved = readApprovedSyncTarget();
  return !!(approved && approved.repo === repo && approved.path === filePath);
}
async function authorizeSyncTarget(event, input) {
  const repo = validateRepo(input && input.repo);
  const filePath = validatePath(input && input.path);
  if (isApprovedSyncTarget(repo, filePath)) return { ok: true, alreadyApproved: true };
  const ownerWindow = BrowserWindow.fromWebContents(event.sender);
  if (!ownerWindow || ownerWindow.isDestroyed()) throw new Error('نافذة المالك غير متاحة لاعتماد وجهة المزامنة.');
  const result = await dialog.showMessageBox(ownerWindow, {
    type: 'warning',
    title: 'اعتماد وجهة مزامنة GitHub',
    message: 'هل تسمح لهذا الجهاز بمزامنة بيانات المخبري مع هذا المستودع؟',
    detail: 'المستودع: ' + repo + '\nالملف: ' + filePath + '\nسيبقى مفتاح GitHub داخل العملية الرئيسية ولن يُرسل إلى صفحة التطبيق. لن نرسل البيانات إلا إلى هذه الوجهة المعتمدة.',
    buttons: ['رفض', 'اعتماد هذه الوجهة'],
    defaultId: 0,
    cancelId: 0,
    noLink: true
  });
  if (result.response !== 1) throw new Error('لم يتم اعتماد وجهة المزامنة.');
  const target = { repo, path: filePath, approvedAt: new Date().toISOString() };
  const file = syncTargetFile(), temporary = file + '.tmp';
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(temporary, JSON.stringify(target), { mode: 0o600 });
  fs.renameSync(temporary, file);
  return { ok: true, alreadyApproved: false };
}

let store = null;
let desktopAutoUpdater = null;
let googleOAuth = null;
let syncTokenStore = null;
let syncGithubBroker = null;
let documentShareServer = null;
let credentialStore = null;
let deviceKeyStore = null;
let lanSyncJournalStore = null;
let lanSyncJournalOpening = null;
let lanSyncPersistence = null;
let rootKeyStore = null;
let securitySessions = null;
let lanSyncPeerStore = null;
let lanSyncServer = null;
const previewShareTokens = new Map();
const MAIL_WORKER_URL = 'https://mukhbiri-mail.doubaabdelbassit.workers.dev';

// رابط الوزارة للتقويم: يُتحقق منه عند أول تشغيل على جهازك (الشبكة مطلوبة)
const MARW_URL = 'https://marw.gov.dz/';
const CAL_TTL = 6 * 60 * 60 * 1000;
function hostAllowed(h) {
  return ALLOWED_HOSTS.has(h) || h.endsWith('.googleusercontent.com');
}
const ALLOWED_HOSTS = new Set([
  'marw.gov.dz', 'www.marw.gov.dz',          // التقويم الهجري
  'api.alquran.cloud',                       // نص القرآن وقائمة السور والقرّاء
  'docs.google.com',                         // جدول طلبات الأساتذة المنشور (CSV)
]);
const MAX_BODY = 5 * 1024 * 1024;
let calCache = null;

const PREVIEW_TOOLBAR = `
<style>
  html,body{margin:0!important;background:#454b52!important;color:#111}
  body{padding:140px 18px 28px!important;font-family:Tahoma,sans-serif!important;zoom:1;min-width:0!important;box-sizing:border-box}
  #printArea{box-sizing:border-box;width:100%!important;max-width:100%!important;margin:0 auto!important;background:#fff!important;min-height:0}
  .mk-toolbar{position:fixed;top:0;left:0;right:0;width:auto;max-height:48vh;box-sizing:border-box;overflow-y:auto;z-index:99999;display:flex;flex-direction:column;gap:8px;align-items:stretch;background:#FBF7E8;color:#29271F;padding:10px 16px;font-family:Tahoma,sans-serif;font-size:13px;box-shadow:0 4px 16px #0004;border-bottom:1px solid #e7ddbd}
  .mk-toolbar-main{display:flex;flex-direction:row;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
  .mk-toolbar-title{display:flex;align-items:center;gap:8px;min-width:150px}
  .mk-toolbar-title b{flex:none;overflow-wrap:anywhere;white-space:normal;padding:4px 2px}
  .mk-primary-controls,.mk-primary-actions{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
  .mk-control{display:flex;align-items:center;gap:6px;font-size:12px;white-space:nowrap;margin:0}
  .mk-toolbar select,.mk-toolbar input{box-sizing:border-box;min-height:34px;max-width:100%;border:1px solid #ded5bb;border-radius:8px;padding:5px 8px;font:inherit;background:#fff;color:#29271f}
  .mk-toolbar button{display:inline-flex;align-items:center;justify-content:center;box-sizing:border-box;text-align:center;border:0;border-radius:9px;min-height:36px;min-width:36px;width:auto;padding:6px 11px;font-size:13px;cursor:pointer;font-family:inherit;white-space:nowrap}
  .mk-toolbar .mk-print{background:#E9C46A;color:#1A2E28;font-weight:700}
  .mk-toolbar .mk-pdf{background:#fff;color:#1F4B41;border:1px solid #d8e1d9}
  .mk-toolbar .mk-word{background:#dce8f5;color:#173d62}
  .mk-toolbar .mk-close,.mk-toolbar .mk-zoom{background:#EDE4C9;color:#29271F;border:1px solid #D9CDAA}
  .mk-toolbar button:disabled{opacity:.55;cursor:wait}
  .mk-advanced{border-top:1px solid #e7ddbd;padding-top:6px}
  .mk-advanced summary{cursor:pointer;user-select:none;font-size:12px;font-weight:700;padding:3px 2px;list-style-position:inside}
  .mk-advanced-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(145px,1fr));gap:8px 12px;padding:10px 2px 4px;align-items:end}
  .mk-advanced-grid .mk-control{display:flex;flex-direction:column;align-items:stretch;gap:4px;white-space:normal}
  .mk-advanced small{display:block;line-height:1.45;opacity:.82;margin:3px 2px}
  @media(max-width:760px){.mk-toolbar-main{align-items:flex-start}.mk-toolbar-title{min-width:100%}.mk-primary-controls{flex:1}.mk-primary-actions{margin-inline-start:auto}}
  @media print{html,body{background:#fff!important;margin:0!important;padding:0!important;min-width:0!important;width:auto!important;zoom:1!important}.mk-toolbar{display:none!important}#printArea{display:block!important;width:100%!important;max-width:100%!important;box-sizing:border-box!important;margin:0 auto!important;min-height:0!important;zoom:1!important}#printArea tr.mk-empty-row td,#printArea tr:has(td:empty) td{font-style:italic!important}}
</style>
<div class="mk-toolbar">
  <div class="mk-toolbar-main">
    <div class="mk-toolbar-title">
      <b id="mk-title">معاينة الطباعة</b>
      <button class="mk-close" onclick="window.close()" title="إغلاق">إغلاق ✕</button>
    </div>
    <div class="mk-primary-controls">
      <label class="mk-control" for="mk-paper">الورق
        <select id="mk-paper"><option value="A4">A4</option><option value="A3">A3</option><option value="A2">A2</option></select>
      </label>
      <label class="mk-control" for="mk-orient">الاتجاه
        <select id="mk-orient"><option value="portrait">عمودي</option><option value="landscape">أفقي</option></select>
      </label>
      <label class="mk-control" for="mk-margin-preset">الهوامش
        <select id="mk-margin-preset">
          <option value="5">ضيقة جداً — 5 مم</option><option value="8">ضيقة — 8 مم</option><option value="12" selected>متوسطة — 12 مم</option><option value="15">واسعة — 15 مم</option><option value="20">واسعة جداً — 20 مم</option>
        </select>
      </label>
    </div>
    <div class="mk-primary-actions">
      <button class="mk-zoom" onclick="mkZoom(-.1)" title="تصغير">−</button>
      <button class="mk-zoom" onclick="mkZoom(.1)" title="تكبير">+</button>
      <button class="mk-print" onclick="mkAction(this,'print')">طباعة</button>
      <button class="mk-pdf" onclick="mkAction(this,'pdf')">PDF</button>
      <button class="mk-word" onclick="mkAction(this,'word')">Word</button>
    </div>
  </div>
  <details class="mk-advanced">
    <summary>خيارات متقدمة</summary>
    <div class="mk-advanced-grid">
      <label class="mk-control" for="mk-pages">صفحات في الورقة
        <select id="mk-pages"><option value="1">صفحة واحدة</option><option value="2">صفحتان</option><option value="4">4 صفحات</option><option value="6">6 صفحات</option><option value="9">9 صفحات</option><option value="16">16 صفحة</option></select>
      </label>
      <label class="mk-control" for="mk-ranges">نطاق الصفحات
        <input id="mk-ranges" type="text" placeholder="مثال: 1-3,5" style="direction:ltr">
      </label>
      <label class="mk-control" for="mk-copies">عدد النسخ
        <input id="mk-copies" type="number" min="1" max="99" value="1">
      </label>
      <label class="mk-control" for="mk-duplex">الطباعة على الوجهين
        <select id="mk-duplex"><option value="simplex">وجه واحد</option><option value="longEdge">الحافة الطويلة</option><option value="shortEdge">الحافة القصيرة</option></select>
      </label>
      <label class="mk-control" for="mk-font-choice">خط الوثيقة
        <select id="mk-font-choice"><option value="Amiri">Amiri</option><option value="Cairo">Cairo</option><option value="Tajawal">Tajawal</option><option value="Noto Naskh Arabic">Noto Naskh Arabic</option><option value="IBM Plex Sans Arabic">IBM Plex Sans Arabic</option><option value="Changa">Changa</option><option value="Almarai">Almarai</option><option value="Tahoma">Tahoma</option></select>
      </label>
    </div>
    <small>يمكنك تغيير الخط، نطاق الصفحات، عدد النسخ، وتخطيط الورق المتعدد. تعتمد الطباعة على الوجهين على دعم الطابعة.</small>
    <small id="mk-font-status">يمكنك تغيير خط الوثيقة ومشاهدة النتيجة قبل الطباعة.</small>
  </details>
</div>
<script>
  var mkPaper=document.getElementById('printArea')||document.body;
  var mkAdvanced=document.querySelector('.mk-advanced');
  var mkScale=Math.max(.25,Math.min(1,(window.innerWidth-36)/Math.max(1,mkPaper.offsetWidth),(window.innerHeight-165)/Math.max(1,mkPaper.offsetHeight)));
  mkPaper.style.zoom=String(mkScale);
  document.getElementById('mk-title').textContent=document.title||'معاينة الطباعة';
  function mkMarginPreset(value){
    var choices=[5,8,12,15,20], n=Number(value);
    if(choices.indexOf(n)>=0)return n;
    return choices.reduce(function(best,item){return Math.abs(item-n)<Math.abs(best-n)?item:best;},12);
  }
  function mkMargins(){
    var value=mkMarginPreset(document.getElementById('mk-margin-preset').value);
    return {top:value,right:value,bottom:value,left:value};
  }
  function mkLayout(){
    var selected=document.getElementById('mk-paper').value;
    var ps=selected==='A2'?'A2':selected==='A3'?'A3':'A4';
    var land=document.getElementById('mk-orient').value==='landscape';
    var a2=ps==='A2',a3=ps==='A3';
    var w=a2?(land?2245:1587):a3?(land?1587:1123):(land?1123:794);
    var h=a2?(land?1587:2245):a3?(land?1123:1587):(land?794:1123);
    var availableWidth=Math.max(320,window.innerWidth-36);
    var reservedTop=mkAdvanced&&mkAdvanced.open?270:165;
    var availableHeight=Math.max(320,window.innerHeight-reservedTop-24);
    mkScale=Math.max(.25,Math.min(1,availableWidth/w,availableHeight/h));
    mkPaper.style.zoom=String(mkScale);
  }
  function mkUpdateAdvancedLayout(){
    document.body.style.setProperty('padding-top',mkAdvanced&&mkAdvanced.open?'280px':'140px','important');
    mkLayout();
  }
  if(mkAdvanced){
    mkAdvanced.addEventListener('toggle',mkUpdateAdvancedLayout);
    var mkAdvancedSummary=mkAdvanced.querySelector('summary');
    if(mkAdvancedSummary)mkAdvancedSummary.addEventListener('click',function(){
      var willOpen=!mkAdvanced.open;
      document.body.style.setProperty('padding-top',willOpen?'280px':'140px','important');
      requestAnimationFrame(mkUpdateAdvancedLayout);
    });
  }
  function mkApplyMargins(){
    var m=mkMargins(),st=document.getElementById('mk-live-margin-style');
    if(!st){st=document.createElement('style');st.id='mk-live-margin-style';document.head.appendChild(st);}
    st.textContent='@media screen{html body #printArea{padding:'+Math.round(m.top*96/25.4)+'px '+Math.round(m.right*96/25.4)+'px '+Math.round(m.bottom*96/25.4)+'px '+Math.round(m.left*96/25.4)+'px!important}}@page{margin:'+m.top+'mm '+m.right+'mm '+m.bottom+'mm '+m.left+'mm}';
    mkLayout();
  }
  document.getElementById('mk-margin-preset').addEventListener('change',function(){mkApplyMargins();mkSavePreferences();});
  mkApplyMargins();

  function mkApplyFont(){
    var choice=document.getElementById('mk-font-choice').value;
    var old=document.getElementById('mk-font-style');if(old)old.remove();
    var style=document.createElement('style');style.id='mk-font-style';
    style.textContent='body,body *{font-family:"'+choice.replace(/["<>]/g,'')+'",Tahoma,sans-serif!important}';
    document.head.appendChild(style);
    if(choice!=='Tahoma'){
      var id='mk-preview-font-'+choice.replace(/[^a-z0-9]/gi,'-').toLowerCase();
      if(!document.getElementById(id)){var link=document.createElement('link');link.id=id;link.rel='stylesheet';link.href='https://fonts.googleapis.com/css2?family='+encodeURIComponent(choice).replace(/%20/g,'+')+':wght@400;500;700&display=swap';document.head.appendChild(link);}
    }
    var status=document.getElementById('mk-font-status');if(status)status.textContent='تم تطبيق '+choice+' على المعاينة.';
    mkLayout();
  }
  document.getElementById('mk-font-choice').addEventListener('change',function(){mkApplyFont();mkSavePreferences();});

  function mkPreferences(){return {pagesPerSheet:Number(document.getElementById('mk-pages').value)||1,pageRanges:document.getElementById('mk-ranges').value.trim(),marginsMm:mkMargins(),marginPresetMm:mkMarginPreset(document.getElementById('mk-margin-preset').value),copies:Number(document.getElementById('mk-copies').value)||1,duplexMode:document.getElementById('mk-duplex').value,documentFont:document.getElementById('mk-font-choice').value};}
  var mkSaveTimer=null;
  function mkSavePreferences(){clearTimeout(mkSaveTimer);mkSaveTimer=setTimeout(function(){if(window.mukhbiriAPI.savePrintSettings)window.mukhbiriAPI.savePrintSettings(mkPreferences()).catch(function(){});},180);}
  async function mkLoadPreferences(){
    try{
      if(!window.mukhbiriAPI.getPrintSettings)return;
      var p=await window.mukhbiriAPI.getPrintSettings();if(!p)return;
      document.getElementById('mk-pages').value=String(p.pagesPerSheet||1);
      document.getElementById('mk-ranges').value=p.pageRanges||'';
      var oldMargins=p.marginsMm||{};
      var oldValues=['top','right','bottom','left'].map(function(side){return Number(oldMargins[side]);}).filter(function(v){return isFinite(v);});
      var oldAverage=oldValues.length?oldValues.reduce(function(sum,v){return sum+v;},0)/oldValues.length:12;
      document.getElementById('mk-margin-preset').value=String(mkMarginPreset(p.marginPresetMm!=null?p.marginPresetMm:oldAverage));
      document.getElementById('mk-copies').value=p.copies||1;
      document.getElementById('mk-duplex').value=p.duplexMode||'simplex';
      document.getElementById('mk-font-choice').value=['Amiri','Cairo','Tajawal','Noto Naskh Arabic','IBM Plex Sans Arabic','Changa','Almarai','Tahoma'].includes(p.documentFont)?p.documentFont:'Amiri';
      mkApplyMargins();mkApplyPaper();mkApplyFont();
    }catch(e){}
  }
  ['mk-paper','mk-orient','mk-pages','mk-ranges','mk-margin-preset','mk-copies','mk-duplex'].forEach(function(id){document.getElementById(id).addEventListener('change',mkSavePreferences);});
  mkLoadPreferences();
  function mkApplyPaper(){
    var selected=document.getElementById('mk-paper').value;
    var ps=selected==='A2'?'A2':selected==='A3'?'A3':'A4';
    var land=document.getElementById('mk-orient').value==='landscape';
    var a2=ps==='A2',a3=ps==='A3';
    var w=a2?(land?2245:1587):a3?(land?1587:1123):(land?1123:794),h=a2?(land?1587:2245):a3?(land?1123:1587):(land?794:1123);
    var st=document.getElementById('mk-live-paper-style');
    if(!st){st=document.createElement('style');st.id='mk-live-paper-style';document.head.appendChild(st);}
    st.textContent='html body #printArea{width:'+w+'px!important;min-height:'+h+'px!important}@page{size:'+ps+' '+(land?'landscape':'portrait')+'}';
    mkLayout();
  }
  document.getElementById('mk-paper').addEventListener('change',mkApplyPaper);
  document.getElementById('mk-orient').addEventListener('change',mkApplyPaper);
  function mkZoom(delta){mkScale=Math.max(.35,Math.min(2.5,mkScale+delta));mkPaper.style.zoom=String(mkScale);}
  async function mkAction(btn,kind){
    btn.disabled=true;
    try{
      if(kind==='print') { var printed=await window.mukhbiriAPI.printNow({pageSize:document.getElementById('mk-paper').value,landscape:document.getElementById('mk-orient').value==='landscape',pagesPerSheet:Number(document.getElementById('mk-pages').value)||1,pageRanges:document.getElementById('mk-ranges').value.trim(),marginsMm:mkMargins(),copies:Number(document.getElementById('mk-copies').value)||1,duplexMode:document.getElementById('mk-duplex').value}); if(!printed||!printed.ok) throw new Error((printed&&(printed.error||printed.reason))||'تعذّرت الطباعة من طابعة Windows'); }
      else if(kind==='pdf') { var saved=await window.mukhbiriAPI.savePdf({pageSize:document.getElementById('mk-paper').value,landscape:document.getElementById('mk-orient').value==='landscape',pageRanges:document.getElementById('mk-ranges').value.trim(),marginsMm:mkMargins()}); if(!saved||(!saved.ok&&!saved.canceled)) throw new Error((saved&&saved.error)||'تعذّر حفظ PDF'); }
      else if(kind==='word'){
        if(!window.MukhbiriWord) throw new Error('وحدة Word غير محمّلة');
        await window.MukhbiriWord.exportToFile(document.getElementById('printArea')||document.body,document.title||'وثيقة');
      }
    }catch(e){alert('تعذّر تنفيذ العملية: '+(e&&e.message||e));}
    finally{btn.disabled=false;}
  }
</script>`;
function withToolbar(html, layout, title, hasShareSession) {
  let text = String(html || '');
  const pageSize = layout && layout.pageSize === 'A2' ? 'A2' : layout && layout.pageSize === 'A3' ? 'A3' : 'A4';
  const landscape = !!(layout && layout.landscape);
  const a2 = pageSize === 'A2', a3 = pageSize === 'A3';
  const width = a2 ? (landscape ? 2245 : 1587) : a3 ? (landscape ? 1587 : 1123) : (landscape ? 1123 : 794);
  const height = a2 ? (landscape ? 1587 : 2245) : a3 ? (landscape ? 1123 : 1587) : (landscape ? 794 : 1123);
  const marginMm = layout && [5, 8, 12, 15, 20].includes(Number(layout.marginMm)) ? Number(layout.marginMm) : 12;
  const bottomMarginMm = marginMm;
  const marginPx = marginMm * 96 / 25.4;
  const bottomMarginPx = bottomMarginMm * 96 / 25.4;
  const safeTitle = String(title || 'وثيقة').replace(/[&<>\"]/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;'}[ch]));
  text = text.replace(/<title>[\s\S]*?<\/title>/i, '<title>' + safeTitle + '</title>');
  const pageCss = '<base href="' + pathToFileURL(path.join(__dirname, path.sep)).href + '"><style>'
    + '@page{size:' + pageSize + ' ' + (landscape ? 'landscape' : 'portrait') + ';margin:' + marginMm + 'mm ' + marginMm + 'mm ' + bottomMarginMm + 'mm ' + marginMm + 'mm}'
    + 'html,body{width:auto!important;min-width:0!important;box-sizing:border-box}body{padding:0!important}'
    + 'html body #printArea{display:block!important;width:' + width + 'px!important;min-height:' + height + 'px!important;max-width:none!important;padding:' + marginPx + 'px ' + marginPx + 'px ' + bottomMarginPx + 'px ' + marginPx + 'px!important;box-sizing:border-box!important;margin:0 auto!important;background:#fff!important;box-shadow:0 5px 22px rgba(0,0,0,.28)!important}'
    + '@media print{html body #printArea{width:100%!important;min-height:0!important;max-width:100%!important;padding:0!important;margin:0 auto!important;box-shadow:none!important}}'
    + '</style><script>window.__mkQrFooterReserved=' + (hasShareSession ? 'true' : 'false') + ';</script><script src="docx-export.js"></' + 'script>';
  if (/<\/head>/i.test(text)) text = text.replace(/<\/head>/i, pageCss + '</head>');
  else text = '<head>' + pageCss + '</head>' + text;
  const toolbar = PREVIEW_TOOLBAR
    .replace(/(id="mk-margin-(?:top|right|bottom|left)" type="number" min="0" max="30" value=")\d+(")/g, function (_, before, after) { return before + marginMm + after; })
    .replace('value="A4">', 'value="A4"' + (pageSize === 'A4' ? ' selected' : '') + '>')
    .replace('value="A3">', 'value="A3"' + (pageSize === 'A3' ? ' selected' : '') + '>')
    .replace('value="A2">', 'value="A2"' + (pageSize === 'A2' ? ' selected' : '') + '>')
    .replace('value="portrait">', 'value="portrait"' + (!landscape ? ' selected' : '') + '>')
    .replace('value="landscape">', 'value="landscape"' + (landscape ? ' selected' : '') + '>');
  return text.includes('</body>') ? text.replace('</body>', toolbar + '</body>') : text + toolbar;
}
function preloadPath() {
  return path.join(__dirname, 'preload.js');
}

function fetchPage(url, redirectsLeft = 2) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: { 'User-Agent': 'Mozilla/5.0 (mukhbiri)' }, timeout: 6000 }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && redirectsLeft > 0) {
        res.resume();
        const next = new URL(res.headers.location, url).toString();
        if (!hostAllowed(new URL(next).hostname)) return reject(new Error('إعادة توجيه إلى عنوان غير مسموح'));
        return resolve(fetchPage(next, redirectsLeft - 1));
      }
      if (res.statusCode >= 400) {
        res.resume();
        return reject(new Error('HTTP ' + res.statusCode));
      }
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        data += chunk;
        if (data.length > MAX_BODY) { req.destroy(new Error('الرد أكبر من الحد المسموح')); }
      });
      res.on('end', () => resolve(data));
    });
    req.on('timeout', () => req.destroy(new Error('انتهت مهلة الاتصال')));
    req.on('error', reject);
  });
}

function getLanIPv4Interfaces() {
  const found = [];
  for (const [name, entries] of Object.entries(os.networkInterfaces())) {
    for (const entry of entries || []) {
      if (entry && entry.family === 'IPv4' && !entry.internal && isPrivateIPv4(entry.address)) {
        found.push({ name: String(name).slice(0, 64), address: entry.address, family: 'IPv4', internal: false });
      }
    }
  }
  return found;
}

function stopLanSyncServer() {
  if (lanSyncPeerStore) lanSyncPeerStore.clearPending();
  if (!lanSyncServer) return Promise.resolve();
  const active = lanSyncServer;
  lanSyncServer = null;
  return active.stop().catch(() => {});
}

function createMainWindow() {
  const win = new BrowserWindow({
    icon: require('path').join(__dirname, 'icon.ico'),
    width: 1280,
    height: 860,
    minWidth: 900,
    minHeight: 600,
    title: 'المخبري المتميز',
    backgroundColor: '#EFEBE0',
    webPreferences: {
      preload: preloadPath(),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  if (syncGithubBroker) win.webContents.once('destroyed', () => syncGithubBroker && syncGithubBroker.cancel(win.webContents.id));
  const trustedUrl = pathToFileURL(path.join(__dirname, 'index.html')).href;
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event, url) => {
    if (url !== trustedUrl) event.preventDefault();
  });
  win.webContents.on('will-redirect', (event, url) => {
    if (url !== trustedUrl) event.preventDefault();
  });
  win.webContents.on('will-attach-webview', (event) => event.preventDefault());
  win.webContents.on('destroyed', () => { if (securitySessions) securitySessions.revoke(win.webContents.id); stopLanSyncServer(); closeOwnerPreviewWindows(); });
  win.loadFile(path.join(__dirname, 'index.html'));
  // إتاحة رقم إصدار Windows للواجهة حتى لو لم تُحمّل واجهة preload لأي سبب.
  win.webContents.on('did-finish-load', () => {
    const version = JSON.stringify(app.getVersion());
    win.webContents.executeJavaScript('window.MUKHBIRI_DESKTOP_VERSION = ' + version + ';')
      .catch(err => console.error('تعذّر تمرير رقم إصدار Windows إلى الواجهة:', err));
  });
  return win;
}

function emptyLanSyncState() {
  return {
    damageReports: [],
    materialRequests: [],
    emailContacts: [],
    supplyRequests: [],
    exitDocuments: [],
    loanDocuments: [],
    triFolds: [],
    customExperiments: [],
    settings: {},
    reference: {}
  };
}

function createWindowsMigrationBackup() {
  return createWindowsMigrationBackupAdapter({
    folder: path.join(app.getPath('userData'), 'daily-report-migration-backups')
  });
}

function createWindowsMigrationLockProvider() {
  return Object.freeze({
    acquire: () => acquireWindowsExclusiveFileLock({
      lockPath: path.join(app.getPath('userData'), 'daily-report-migration.lock')
    })
  });
}

async function ensureLanSyncJournal() {
  if (lanSyncJournalStore) {
    if (!lanSyncPersistence) {
      lanSyncPersistence = createPersistence({
        journal: lanSyncJournalStore,
        snapshotStorage: createWindowsSnapshotStorage({ store }),
        emptyState: emptyLanSyncState(),
        migrationBackup: createWindowsMigrationBackup(),
        migrationLockProvider: createWindowsMigrationLockProvider()
      });
    }
    return lanSyncJournalStore.status();
  }
  if (lanSyncJournalOpening) return lanSyncJournalOpening;
  lanSyncJournalOpening = (async () => {
    if (!deviceKeyStore) throw new Error('مخزن هوية الجهاز غير مهيأ.');
    const identity = deviceKeyStore.getPublicIdentity();
    if (!identity || typeof identity.deviceId !== 'string') throw new Error('هوية الجهاز المحمية غير متاحة.');
    const storage = createWindowsJournalStorage({
      safeStorage,
      filePath: path.join(app.getPath('userData'), 'lan-sync', 'replica-v2.mke'),
      platform: process.platform
    });
    const journal = createJournalStore({ deviceId: identity.deviceId, storage });
    const status = await journal.open();
    const persistence = createPersistence({
      journal,
      snapshotStorage: createWindowsSnapshotStorage({ store }),
      emptyState: emptyLanSyncState(),
      migrationBackup: createWindowsMigrationBackup(),
      migrationLockProvider: createWindowsMigrationLockProvider()
    });
    lanSyncJournalStore = journal;
    lanSyncPersistence = persistence;
    return status;
  })();
  try { return await lanSyncJournalOpening; }
  finally { lanSyncJournalOpening = null; }
}

async function ensureLanSyncPersistence() {
  if (!deviceKeyStore) throw new Error('مخزن هوية الجهاز غير مهيأ.');
  // A device identity is created once in protected storage and is never silently replaced.
  deviceKeyStore.create();
  await ensureLanSyncJournal();
  if (!lanSyncPersistence) throw new Error('منسق حفظ البيانات غير مهيأ.');
  return lanSyncPersistence;
}

function registerIpc() {
  function assertTrustedAppFrame(event) {
    const frame = event && event.senderFrame;
    const expectedUrl = pathToFileURL(path.join(__dirname, 'index.html')).href;
    if (!frame || !event.sender || frame !== event.sender.mainFrame || frame.url !== expectedUrl) {
      throw new Error('طلب حساس غير صادر من صفحة التطبيق الرئيسية.');
    }
  }
  function assertOwnerSession(event) {
    assertTrustedAppFrame(event);
    const result = securitySessions && securitySessions.authorize(event.sender.id, 'OWNER');
    if (!result || result.ok !== true) throw new Error(result && result.error || 'يلزم تسجيل الدخول بحساب المالك.');
    return result;
  }
  // Local Root recovery export only. This does not enroll or assert Global OWNER.
  // Recovery secret and bundle contents remain inside Main Process and native save dialogs.
  ipcMain.handle('owner-root:create-recovery-backup', async (event) => {
    let bundlePath = null;
    let secretPath = null;
    let bundleWritten = false;
    let secretWritten = false;
    let prepared = null;
    try {
      assertOwnerSession(event);
      if (!rootKeyStore) throw new Error('مخزن Root Key غير مهيأ.');
      const ownerWindow = BrowserWindow.fromWebContents(event.sender);
      if (!ownerWindow || ownerWindow.isDestroyed()) throw new Error('نافذة المالك غير متاحة.');
      prepared = rootKeyStore.createRecoveryBackup();
      const bundleChoice = await dialog.showSaveDialog(ownerWindow, {
        title: 'حفظ حزمة استرداد المالك — ملف مستقل',
        defaultPath: path.join(app.getPath('documents'), 'mukhbiri-root-recovery.json'),
        filters: [{ name: 'Mukhbiri Recovery Bundle', extensions: ['json'] }]
      });
      if (bundleChoice.canceled || !bundleChoice.filePath) { prepared = null; return { ok: false, canceled: true }; }
      bundlePath = bundleChoice.filePath;
      const secretChoice = await dialog.showSaveDialog(ownerWindow, {
        title: 'حفظ سر الاسترداد — في مكان منفصل عن الحزمة',
        defaultPath: path.join(app.getPath('documents'), 'mukhbiri-root-recovery-secret.txt'),
        filters: [{ name: 'Recovery Secret', extensions: ['txt'] }]
      });
      if (secretChoice.canceled || !secretChoice.filePath) {
        if (bundleWritten && bundlePath) { try { fs.unlinkSync(bundlePath); } catch (_) {} }
        bundleWritten = false;
        prepared = null;
        return { ok: false, canceled: true };
      }
      secretPath = secretChoice.filePath;
      if (path.resolve(bundlePath).toLowerCase() === path.resolve(secretPath).toLowerCase()) {
        throw new Error('يجب حفظ الحزمة والسر في ملفين منفصلين.');
      }
      writeOwnerOnlyFile(bundlePath, Buffer.from(prepared.bundleJson, 'utf8'));
      bundleWritten = true;
      writeOwnerOnlyFile(secretPath, Buffer.from(prepared.recoverySecretBytes.toString('base64url') + '\n', 'utf8'));
      secretWritten = true;
      if (fs.readFileSync(bundlePath, 'utf8') !== prepared.bundleJson
        || fs.readFileSync(secretPath, 'utf8').trim() !== prepared.recoverySecretBytes.toString('base64url')) {
        throw new Error('تعذّر التحقق من ملفات الاسترداد بعد الحفظ.');
      }
      assertOwnerSession(event);
      prepared.commit();
      return {
        ok: true,
        state: 'LOCAL_ROOT_KEY_CREATED_NOT_ENROLLED',
        rootKeyId: prepared.rootKeyId,
        rootKeyFingerprint: prepared.rootKeyFingerprint
      };
    } catch (error) {
      if (bundleWritten && bundlePath) { try { fs.unlinkSync(bundlePath); } catch (_) {} }
      if (secretWritten && secretPath) { try { fs.unlinkSync(secretPath); } catch (_) {} }
      return { ok: false, error: error && error.message || 'تعذّر إنشاء نسخة استرداد Root Key.' };
    } finally {
      if (prepared && typeof prepared.dispose === 'function') prepared.dispose();
      prepared = null;
    }
  });
  // Global-owner device proof: private key remains protected by Electron safeStorage.
  // The renderer supplies only the one-time challenge fields; Main Process builds the signed payload.
  ipcMain.handle('owner-identity:get-or-create', async (event) => {
    try {
      assertOwnerSession(event);
      if (!deviceKeyStore) throw new Error('مخزن هوية الجهاز غير مهيأ.');
      const identity = deviceKeyStore.create();
      const journalStatus = await ensureLanSyncJournal();
      return { ok: true, deviceId: identity.deviceId, journal: journalStatus, platform: 'windows', algorithm: identity.algorithm,
        publicKey: identity.publicJwk, keyFingerprint: identity.keyFingerprint };
    } catch (error) { return { ok: false, error: error && error.message || 'تعذّر تجهيز هوية الجهاز.' }; }
  });
  ipcMain.handle('lan-sync:journal-status', async (event) => {
    try { assertOwnerSession(event); return { ok: true, journal: await ensureLanSyncJournal() }; }
    catch (error) { return { ok: false, error: error && error.message || 'تعذّر فتح سجل العمليات.' }; }
  });
  ipcMain.handle('owner-identity:sign-challenge', (event, input) => {
    try {
      assertOwnerSession(event);
      if (!deviceKeyStore) throw new Error('مخزن هوية الجهاز غير مهيأ.');
      const challengeId = String(input && input.challengeId || '');
      const nonce = String(input && input.nonce || '');
      const deviceId = String(input && input.deviceId || '');
      if (!/^[A-Za-z0-9_-]{1,96}$/.test(challengeId) || !/^[A-Za-z0-9_-]{1,96}$/.test(nonce)
        || !/^[0-9a-f]{32}$/i.test(deviceId)) throw new Error('بيانات تحدي هوية الجهاز غير صالحة.');
      const identity = deviceKeyStore.getPublicIdentity();
      if (!identity || identity.deviceId !== deviceId) throw new Error('معرّف الجهاز لا يطابق المفتاح المحمي.');
      const payload = Buffer.from(['MUKHBIRI-OWNER-BOOTSTRAP-V1', challengeId, nonce, deviceId, 'windows'].join('\n'), 'utf8');
      return { ok: true, deviceId, platform: 'windows', signature: deviceKeyStore.signBytes(payload) };
    } catch (error) { return { ok: false, error: error && error.message || 'تعذّر توقيع تحدي هوية الجهاز.' }; }
  });
  ipcMain.handle('auth:lockout-status', (event) => {
    try {
      assertTrustedAppFrame(event);
      if (!credentialStore) throw new Error('مخزن حساب المالك غير مهيأ.');
      const lockout = credentialStore.getLoginLockout();
      const now = Date.now();
      const remainingMs = Math.max(0, lockout.until - now);
      return {
        ok: true,
        locked: remainingMs > 0,
        remainingMs,
        attemptsRemaining: remainingMs > 0 ? 0 : Math.max(0, 5 - lockout.count)
      };
    } catch (error) {
      return { ok: false, error: error && error.message || 'تعذّر قراءة حالة قفل الدخول.' };
    }
  });
  ipcMain.handle('auth:profile', (event) => {
    assertTrustedAppFrame(event);
    try {
      const profile = credentialStore ? credentialStore.profile() : { configured: false };
      // Keep the auth UI contract explicit: this is a device-local credential,
      // never evidence of the single global-owner identity.
      return { ...profile, scope: 'DEVICE_LOCAL', globalOwner: 'NOT_ASSERTED' };
    } catch (error) {
      return {
        configured: true,
        scope: 'DEVICE_LOCAL',
        globalOwner: 'NOT_ASSERTED',
        error: error && error.message || 'تعذّر قراءة سجل الحساب الآمن.'
      };
    }
  });
  ipcMain.handle('auth:set-idle-timeout', (event, minutes) => {
    try {
      assertOwnerSession(event);
      if (!credentialStore) throw new Error('مخزن حساب المالك غير مهيأ.');
      return credentialStore.setIdleMinutes(minutes);
    } catch (error) {
      return { ok: false, error: error && error.message || 'تعذّر حفظ مهلة خمول المالك.' };
    }
  });
  ipcMain.handle('auth:owner-create', async (event, input) => {
    try {
      assertTrustedAppFrame(event);
      if (!credentialStore || !securitySessions) throw new Error('خدمة الحساب الآمن غير مهيأة.');
      const result = credentialStore.createAccountNative(
        String(input && input.user || ''),
        String(input && input.password || ''),
        String(input && input.recoveryKey || '')
      );
      const session = await securitySessions.authenticate(event.sender.id, { password: String(input && input.password || '') });
      return { ...result, session };
    } catch (error) { return { ok: false, error: error && error.message || 'تعذّر إنشاء حساب المالك الأصلي.' }; }
  });
  ipcMain.handle('auth:owner-change-password', async (event, input) => {
    try {
      assertOwnerSession(event);
      credentialStore.changePasswordNative(String(input && input.currentPassword || ''), String(input && input.newPassword || ''));
      if (syncGithubBroker) syncGithubBroker.cancelAll();
      stopLanSyncServer();
      securitySessions.revokeAll();
      closeOwnerPreviewWindows();
      const session = await securitySessions.authenticate(event.sender.id, { password: String(input && input.newPassword || '') });
      return { ok: true, session };
    } catch (error) { return { ok: false, error: error && error.message || 'تعذّر تغيير كلمة مرور المالك.' }; }
  });
  ipcMain.handle('auth:owner-change-recovery', async (event, input) => {
    try {
      assertOwnerSession(event);
      credentialStore.changeRecoveryNative(String(input && input.currentPassword || ''), String(input && input.newRecoveryKey || ''));
      if (syncGithubBroker) syncGithubBroker.cancelAll();
      stopLanSyncServer();
      securitySessions.revokeAll();
      closeOwnerPreviewWindows();
      const session = await securitySessions.authenticate(event.sender.id, { password: String(input && input.currentPassword || '') });
      return { ok: true, session };
    } catch (error) { return { ok: false, error: error && error.message || 'تعذّر تغيير كود استرجاع المالك.' }; }
  });
  ipcMain.handle('auth:owner-reset-recovery', async (event, input) => {
    try {
      assertTrustedAppFrame(event);
      credentialStore.resetWithRecoveryNative(String(input && input.recoveryKey || ''), String(input && input.newPassword || ''));
      if (syncGithubBroker) syncGithubBroker.cancelAll();
      stopLanSyncServer();
      securitySessions.revokeAll();
      closeOwnerPreviewWindows();
      const session = await securitySessions.authenticate(event.sender.id, { password: String(input && input.newPassword || '') });
      return { ok: true, session };
    } catch (error) { return { ok: false, error: error && error.message || 'تعذّر استرجاع حساب المالك.' }; }
  });
  ipcMain.handle('auth:bootstrap', async (event, input) => {
    try {
      assertTrustedAppFrame(event);
      if (!credentialStore || !securitySessions) throw new Error('خدمة الحساب الآمن غير مهيأة.');
      const result = credentialStore.bootstrap(input && input.record, String(input && input.password || ''));
      const session = await securitySessions.authenticate(event.sender.id, { password: String(input && input.password || '') });
      return { ...result, session };
    } catch (error) { return { ok: false, error: error && error.message || 'تعذّر تأسيس حساب المالك.' }; }
  });
  ipcMain.handle('auth:login', async (event, password) => {
    try {
      assertTrustedAppFrame(event);
      if (!securitySessions) throw new Error('خدمة الجلسات غير مهيأة.');
      return await securitySessions.authenticate(event.sender.id, { password: String(password || '') });
    } catch (error) { return { ok: false, error: error && error.message || 'تعذّر تسجيل الدخول.' }; }
  });
  ipcMain.handle('auth:session-status', (event) => {
    try { assertTrustedAppFrame(event); return securitySessions.isAuthenticated(event.sender.id, 'OWNER'); }
    catch (error) { return { ok: false, error: error && error.message || 'الجلسة غير صالحة.' }; }
  });
  ipcMain.handle('auth:logout', (event) => {
    try { assertTrustedAppFrame(event); if (syncGithubBroker) syncGithubBroker.cancel(event.sender.id); const result = securitySessions ? securitySessions.revoke(event.sender.id) : { ok: true }; stopLanSyncServer(); closeOwnerPreviewWindows(); return result; }
    catch (error) { return { ok: false, error: error && error.message || 'تعذّر إنهاء الجلسة.' }; }
  });
  ipcMain.handle('auth:change-password', async (event, input) => {
    try {
      assertOwnerSession(event);
      credentialStore.changePassword(String(input && input.currentPassword || ''), input && input.nextRecord, String(input && input.newPassword || ''));
      // Password rotation invalidates every window session before issuing a fresh session to this owner window.
      if (syncGithubBroker) syncGithubBroker.cancelAll();
      stopLanSyncServer();
      securitySessions.revokeAll();
      closeOwnerPreviewWindows();
      const session = await securitySessions.authenticate(event.sender.id, { password: String(input && input.newPassword || '') });
      return { ok: true, session };
    } catch (error) { return { ok: false, error: error && error.message || 'تعذّر تغيير كلمة المرور.' }; }
  });
  ipcMain.handle('auth:change-recovery', async (event, input) => {
    try {
      assertOwnerSession(event);
      credentialStore.changeRecovery(String(input && input.currentPassword || ''), input && input.nextRecord, String(input && input.newRecoveryKey || ''));
      // Recovery material rotation invalidates stale sessions; re-authenticate this owner window only.
      if (syncGithubBroker) syncGithubBroker.cancelAll();
      stopLanSyncServer();
      securitySessions.revokeAll();
      closeOwnerPreviewWindows();
      const session = await securitySessions.authenticate(event.sender.id, { password: String(input && input.currentPassword || '') });
      return { ok: true, session };
    } catch (error) { return { ok: false, error: error && error.message || 'تعذّر تغيير كود الاسترجاع.' }; }
  });
  ipcMain.handle('auth:reset-recovery', async (event, input) => {
    try {
      assertTrustedAppFrame(event);
      credentialStore.resetWithRecovery(String(input && input.recoveryKey || ''), input && input.nextRecord, String(input && input.newPassword || ''));
      // Account recovery invalidates every session that predates the recovered credential.
      if (syncGithubBroker) syncGithubBroker.cancelAll();
      stopLanSyncServer();
      securitySessions.revokeAll();
      closeOwnerPreviewWindows();
      const session = await securitySessions.authenticate(event.sender.id, { password: String(input && input.newPassword || '') });
      return { ok: true, session };
    } catch (error) { return { ok: false, error: error && error.message || 'تعذّر استرجاع الحساب.' }; }
  });

  ipcMain.handle('document-share:create', async (event, name) => {
    try {
      assertOwnerSession(event);
      if (!documentShareServer) documentShareServer = createDocumentShareServer();
      return await documentShareServer.createSession(name);
    } catch (error) {
      return { ok: false, error: error && error.message ? error.message : 'تعذّر إنشاء رابط المشاركة المحلي.' };
    }
  });
  ipcMain.handle('document-share:publish', async (event, token, name, base64) => {
    assertOwnerSession(event);
    const shareToken = String(token || '');
    const encoded = String(base64 || '');
    const maxPdfBase64Chars = Math.ceil((20 * 1024 * 1024) / 3) * 4;
    if (!/^[a-f0-9]{48}$/.test(shareToken) || !encoded || encoded.length > maxPdfBase64Chars || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded)) {
      return { ok: false, error: 'بيانات PDF أو رمز المشاركة غير صالحة.' };
    }
    if (!documentShareServer) return { ok: false, error: 'خدمة مشاركة الوثائق غير مهيأة.' };
    try {
      return documentShareServer.publish(shareToken, Buffer.from(encoded, 'base64'), path.basename(String(name || 'document.pdf')).slice(0, 180));
    } catch (error) {
      return { ok: false, error: error && error.message || 'تعذّر نشر ملف PDF.' };
    }
  });
  ipcMain.handle('sync-token:status', (event) => {
    try {
      assertOwnerSession(event);
      const stored = syncTokenStore.get();
      if (!stored || stored.ok !== true) return { ok: false, configured: false };
      return { ok: true, configured: typeof stored.value === 'string' && stored.value.length > 0 };
    } catch (_) { return { ok: false, configured: false, error: 'تعذّر التحقق من حالة مفتاح المزامنة الآمن.' }; }
  });
  ipcMain.handle('sync-github:authorize-target', async (event, input) => {
    try {
      assertOwnerSession(event);
      return await authorizeSyncTarget(event, input || {});
    } catch (error) {
      return { ok: false, error: error && error.message || 'لم يتم اعتماد وجهة المزامنة.' };
    }
  });
  ipcMain.handle('sync-github:read', async (event, input) => {
    try { assertOwnerSession(event); await authorizeSyncTarget(event, input || {}); }
    catch (error) { return { ok: false, error: error && error.message || 'لم يتم اعتماد وجهة المزامنة.' }; }

    try {
      assertOwnerSession(event);
      if (!syncGithubBroker) throw new Error('وسيط المزامنة غير مهيأ.');
      event.sender.once('destroyed', () => syncGithubBroker && syncGithubBroker.cancel(event.sender.id));
      return await syncGithubBroker.read(event.sender.id, input || {});
    } catch (error) {
      return { ok: false, error: error && error.message || 'تعذّرت قراءة بيانات المزامنة.' };
    }
  });
  ipcMain.handle('sync-github:write', async (event, input) => {
    try { assertOwnerSession(event); await authorizeSyncTarget(event, input || {}); }
    catch (error) { return { ok: false, error: error && error.message || 'لم يتم اعتماد وجهة المزامنة.' }; }

    try {
      assertOwnerSession(event);
      if (!syncGithubBroker) throw new Error('وسيط المزامنة غير مهيأ.');
      event.sender.once('destroyed', () => syncGithubBroker && syncGithubBroker.cancel(event.sender.id));
      return await syncGithubBroker.write(event.sender.id, input || {});
    } catch (error) {
      return { ok: false, error: error && error.message || 'تعذّر حفظ بيانات المزامنة.' };
    }
  });
  ipcMain.handle('sync-token:set', (event, token) => {
    try { assertOwnerSession(event); if (syncGithubBroker) syncGithubBroker.cancelAll(); return syncTokenStore.set(token); }
    catch (error) { return { ok: false, error: error && error.message || 'تعذّر حفظ مفتاح المزامنة الآمن.' }; }
  });
  ipcMain.handle('sync-token:remove', (event) => {
    try { assertOwnerSession(event); if (syncGithubBroker) syncGithubBroker.cancelAll(); const removed = syncTokenStore.remove(); try { fs.rmSync(syncTargetFile(), { force: true }); } catch (_) {} return removed; }
    catch (error) { return { ok: false, error: error && error.message || 'تعذّر حذف مفتاح المزامنة الآمن.' }; }
  });
  // Google OAuth: متصفح النظام + PKCE + مستمع loopback محلي، ولا يُحفظ أي رمز دخول على القرص.
  // لا نسمح لإطار فرعي أو صفحة غير محلية باستعمال جلسة Gmail الموجودة في العملية الرئيسية.
  ipcMain.handle('google-mail:status', async (event) => {
    try {
      assertOwnerSession(event);
      const status = googleOAuth ? googleOAuth.status() : { connected: false };
      let serviceReady = false, serviceError = '';
      try {
        const response = await fetch(MAIL_WORKER_URL + '/health', { headers: { Origin: 'https://localhost' }, cache: 'no-store' });
        const body = await response.json();
        serviceReady = !!(response.ok && body && body.configured === true && body.originAllowed === true);
        if (!serviceReady) serviceError = 'خدمة الإرسال غير مهيأة لهذا التطبيق أو أن مصدر الاتصال غير مصرح به.';
      } catch (error) {
        serviceError = 'تعذر الوصول إلى خدمة الإرسال: ' + (error && error.message || 'خطأ اتصال');
      }
      return { ...status, serviceReady, serviceError };
    } catch (_) { return { connected: false, serviceReady: false }; }
  });
  ipcMain.handle('google-mail:connect', async (event) => {
    try {
      assertOwnerSession(event);
      if (!googleOAuth) throw new Error('خدمة تسجيل الدخول غير مهيأة.');
      return await googleOAuth.login();
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : 'تعذر تسجيل الدخول إلى Google.' };
    }
  });
  ipcMain.handle('google-mail:disconnect', (event) => {
    try { assertOwnerSession(event); return googleOAuth ? googleOAuth.signOut() : { ok: true }; }
    catch (err) { return { ok: false, error: err && err.message ? err.message : 'طلب غير موثوق.' }; }
  });
  ipcMain.handle('google-mail:send', async (event, input) => {
    try {
      assertOwnerSession(event);
      const to = String(input && input.to || '').trim();
      const subject = String(input && input.subject || '').trim();
      const text = String(input && input.text || '').trim();
      if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(to) || !subject || !text) {
        throw new Error('تحقق من بريد المستلم وموضوع الرسالة ونصها.');
      }
      if (!googleOAuth) throw new Error('خدمة تسجيل الدخول غير مهيأة.');
      const token = await googleOAuth.getAccessToken();
      const attachment = input && input.attachment;
      const fileName = String(attachment && attachment.name || 'تقرير.pdf').replace(/[\/:*?"<>|]/g, '-').trim();
      const ext = path.extname(fileName).toLowerCase();
      const mimeTypes = { '.pdf': 'application/pdf' };
      if (ext !== '.pdf') throw new Error('يجب إرفاق تقرير PDF الذي أنشأه البرنامج.');
      if (!attachment || attachment.mimeType !== mimeTypes[ext] || typeof attachment.base64 !== 'string') throw new Error('تعذّر تجهيز ملف التقرير للإرسال.');
      const pdfBuffer = Buffer.from(attachment.base64, 'base64');
      if (pdfBuffer.length < 5 || pdfBuffer.subarray(0, 5).toString('ascii') !== '%PDF-') throw new Error('ملف التقرير الناتج ليس PDF صالحاً.');
      if (pdfBuffer.length > 8 * 1024 * 1024) throw new Error('حجم تقرير PDF يجب ألا يتجاوز 8 ميغابايت.');
      const payload = { to, subject, text, attachments: [{ name: fileName, mimeType: mimeTypes[ext], base64: pdfBuffer.toString('base64') }] };
      const response = await fetch(MAIL_WORKER_URL + '/send', {
        method: 'POST',
        headers: {
          'Origin': 'https://localhost',
          'Authorization': 'Bearer ' + token,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(payload)
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok || result.sent !== true || !result.messageId) {
        throw new Error(result.error || 'لم يؤكد Gmail إرسال الرسالة.');
      }
      return { ok: true, sent: true, messageId: String(result.messageId), to };
    } catch (err) {
      return { ok: false, error: err && err.message ? err.message : 'تعذر إرسال المراسلة.' };
    }
  });
  // قناة متزامنة آمنة لقراءة إصدار التطبيق من preload المعزول.
  ipcMain.on('app:version', (event) => {
    try { assertTrustedAppFrame(event); event.returnValue = app.getVersion(); }
    catch (_) { event.returnValue = null; }
  });
  ipcMain.handle('lan-sync:interfaces', (event) => {
    assertOwnerSession(event);
    return getLanIPv4Interfaces();
  });

  ipcMain.handle('lan-sync:start', async (event, input) => {
    assertOwnerSession(event);
    const host = String(input && input.host || '');
    if (!getLanIPv4Interfaces().some(item => item.address === host)) {
      return { ok: false, error: 'اختر عنوان IPv4 محلياً تابعاً لهذا الجهاز؛ لا يُسمح بالاستماع على واجهة عامة.' };
    }
    if (!lanSyncPeerStore) return { ok: false, error: 'مخزن إقران الأجهزة غير مهيأ.' };
    await stopLanSyncServer();
    const ownerSenderId = event.sender.id;
    const ownerSessionActive = () => !!(securitySessions && securitySessions.isAuthenticated(ownerSenderId, 'OWNER').ok);
    const hostIdentity = deviceKeyStore.create();
    const candidate = createLanSyncServer({
      host,
      getPairingKey: (pairingId) => lanSyncPeerStore.getPairingKey(pairingId),
      getPeerKey: (peerId) => lanSyncPeerStore.getPeerKey(peerId),
      handlePair: async (pairingId, payload) => {
        if (!ownerSessionActive()) { stopLanSyncServer(); return { ok: false }; }
        if (!payload || payload.protocolVersion !== 1 || !payload.identity || typeof payload.label !== 'string') {
          return { ok: false };
        }
        const paired = lanSyncPeerStore.completePairing(pairingId, payload.identity, payload.label);
        return { ok: true, payload: { protocolVersion: 1, hostIdentity, pairedDevice: paired } };
      },
      // Protocol v1 exchanges whole-state JSON snapshots and can overwrite concurrent edits.
      // Keep the route fail-closed until durable operation-log v2 is implemented end-to-end.
      handleSync: async () => ({ ok: false })
    });
    try {
      const address = await candidate.start();
      lanSyncServer = candidate;
      return { ok: true, address, port: address.port };
    } catch (error) {
      await candidate.stop().catch(() => {});
      return { ok: false, error: error && error.message || 'تعذّر تشغيل خادم المزامنة المحلية.' };
    }
  });

  ipcMain.handle('lan-sync:stop', async (event) => {
    assertOwnerSession(event);
    await stopLanSyncServer();
    return { ok: true, status: { running: false } };
  });

  ipcMain.handle('lan-sync:status', (event) => {
    assertOwnerSession(event);
    return { server: lanSyncServer ? lanSyncServer.status() : { running: false }, peers: lanSyncPeerStore ? lanSyncPeerStore.listPeers() : [] };
  });

  ipcMain.handle('lan-sync:pairing-create', (event) => {
    assertOwnerSession(event);
    if (!lanSyncServer || !lanSyncServer.status().running) return { ok: false, error: 'شغّل خادم الشبكة المحلية أولاً.' };
    const session = lanSyncPeerStore.createPairingSession();
    return { ok: true, ...session, host: lanSyncServer.status().host, port: lanSyncServer.status().port, hostIdentity: deviceKeyStore.create() };
  });

  ipcMain.handle('lan-sync:pairing-cancel', (event, pairingId) => {
    assertOwnerSession(event);
    return lanSyncPeerStore ? lanSyncPeerStore.cancelPairing(String(pairingId || '')) : { ok: false };
  });

  ipcMain.handle('lan-sync:peer-revoke', (event, deviceId) => {
    assertOwnerSession(event);
    return lanSyncPeerStore ? lanSyncPeerStore.revokePeer(String(deviceId || '')) : { ok: false, removed: false };
  });

  ipcMain.handle('migration:backup-status', (event) => {
    assertOwnerSession(event);
    // Keep the migration gate closed on Windows until platform acceptance is complete.
    return { state: 'INTEGRATION_DISABLED', integrationEnabled: false };
  });

  ipcMain.handle('migration:preview', async (event) => {
    assertOwnerSession(event);
    const gate = { state: 'INTEGRATION_DISABLED', integrationEnabled: false };
    if (gate.integrationEnabled !== true) {
      return { ok: false, ready: false, readOnly: true, code: 'MIGRATION_INTEGRATION_DISABLED' };
    }
    const persistence = await ensureLanSyncPersistence();
    return persistence.previewDailyReportLedgerMigration();
  });

  ipcMain.handle('migration:commit', async (event, input) => {
    assertOwnerSession(event);
    const gate = { state: 'INTEGRATION_DISABLED', integrationEnabled: false };
    if (gate.integrationEnabled !== true) {
      return { ok: false, committed: false, migrated: false, backupVerified: false, code: 'MIGRATION_INTEGRATION_DISABLED' };
    }
    if (!input || !input.preview || input.confirmed !== true) {
      return { ok: false, committed: false, code: 'MIGRATION_CONFIRMATION_REQUIRED' };
    }
    const persistence = await ensureLanSyncPersistence();
    return persistence.commitDailyReportLedgerMigration(input.preview, true);
  });

  ipcMain.handle('data:save', async (event, text) => {
    try {
      assertOwnerSession(event);
      if (typeof text !== 'string') throw new Error('صيغة بيانات الحفظ غير صالحة');
      const persistence = await ensureLanSyncPersistence();
      const committed = await persistence.save(text);
      return { ok: true, text: committed && committed.text };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('data:load', async (event) => {
    assertOwnerSession(event);
    const persistence = await ensureLanSyncPersistence();
    return persistence.load();
  });

  ipcMain.handle('data:preserve-conflict', (event, input) => {
    assertOwnerSession(event);
    if (!input || typeof input.local !== 'string' || typeof input.durable !== 'string') {
      throw new Error('بيانات نسختي التعارض غير صالحة.');
    }
    return store.preserveConflict(input.local, input.durable);
  });

  ipcMain.handle('data:list-conflicts', (event) => {
    assertOwnerSession(event);
    return store.listConflicts();
  });

  ipcMain.handle('data:restore-conflict', async (event, input) => {
    assertOwnerSession(event);
    if (!input || typeof input.id !== 'string' || typeof input.useDurable !== 'boolean') {
      throw new Error('بيانات اختيار نسخة الاسترداد غير صالحة.');
    }
    const pair = store.readConflictPair(input.id);
    const selected = input.useDurable ? pair.durableText : pair.localText;
    const persistence = await ensureLanSyncPersistence();
    await persistence.save(selected);
    return {
      ok: true,
      selected: input.useDurable ? 'durable' : 'local',
      preserved: { ok: true, local: pair.localFile, durable: pair.durableFile }
    };
  });

  ipcMain.handle('data:resolve-conflict', async (event, input) => {
    assertOwnerSession(event);
    if (!input || typeof input.local !== 'string' || typeof input.durable !== 'string'
        || typeof input.useDurable !== 'boolean') {
      throw new Error('بيانات أو اختيار نسختي التعارض غير صالح.');
    }
    const preserved = store.preserveConflict(input.local, input.durable);
    const selected = input.useDurable ? input.durable : input.local;
    const persistence = await ensureLanSyncPersistence();
    await persistence.save(selected);
    return { ok: true, selected: input.useDurable ? 'durable' : 'local', preserved };
  });

  ipcMain.handle('calendar:today', async (event) => {
    assertTrustedAppFrame(event);
    if (calCache && Date.now() - calCache.at < CAL_TTL) return calCache.data;
    try {
      const html = await fetchPage(MARW_URL);
      const parsed = parseHijriGregorian(html);
      if (!parsed) throw new Error('لم يُعثر على التاريخ في الصفحة');
      const data = { ok: true, hijri: parsed.hijri, gregorian: parsed.gregorian, source: 'marw' };
      calCache = { at: Date.now(), data };
      return data;
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  ipcMain.handle('net:get', async (event, url) => {
    try {
      assertTrustedAppFrame(event);
      const u = new URL(String(url).trim());
      if (u.protocol !== 'https:' || !hostAllowed(u.hostname)) {
        return { ok: false, error: 'عنوان غير مسموح' };
      }
      const body = await fetchPage(u.toString());
      return { ok: true, body };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  // طلبات API الخاصة بتطبيق الأستاذ: مضيف ثابت، مسارات API فقط، ومن صفحة التطبيق الموثوقة.
  ipcMain.handle('net:request', async (event, input) => {
    try {
      assertTrustedAppFrame(event);
      // Worker administration is a privileged owner workflow, not a generic
      // network proxy. Setup/login calls are also initiated only from the
      // authenticated owner area of the application.
      assertOwnerSession(event);
      if (!input || typeof input !== 'object') throw new Error('طلب غير صالح');
      const u = new URL(String(input.url || '').trim());
      if (u.protocol !== 'https:' || u.hostname !== 'talabat-alwasail-api.doubaabdelbassit.workers.dev'
          || u.port || u.username || u.password || !u.pathname.startsWith('/api/v1/')) {
        throw new Error('عنوان خدمة الطلبات غير مسموح');
      }
      const method = String(input.method || 'GET').toUpperCase();
      if (!['GET', 'POST', 'PATCH'].includes(method)) throw new Error('طريقة الطلب غير مسموحة');
      const route = u.pathname;
      const routeAllowed =
        (method === 'GET' && ['/api/v1/admin/setup-status', '/api/v1/admin/teachers', '/api/v1/admin/requests'].includes(route))
        || (method === 'POST' && ['/api/v1/admin/setup', '/api/v1/admin/login', '/api/v1/admin/teachers', '/api/v1/auth/logout'].includes(route))
        || (method === 'PATCH' && (/^\/api\/v1\/admin\/teachers\/[A-Za-z0-9_-]{1,128}$/.test(route)
          || /^\/api\/v1\/admin\/requests\/[A-Za-z0-9_-]{1,128}$/.test(route)));
      if (!routeAllowed) throw new Error('مسار API غير مدرج ضمن عمليات إدارة تطبيق الأستاذ المسموحة');
      const headers = { 'content-type': 'application/json' };
      if (input.headers && input.headers.authorization) {
        const auth = String(input.headers.authorization);
        if (auth.length > 2048 || !/^Bearer [A-Za-z0-9_-]{30,}$/.test(auth)) throw new Error('رمز جلسة غير صالح');
        headers.authorization = auth;
      }
      const body = method === 'GET' ? undefined : String(input.body || '');
      if (body && Buffer.byteLength(body, 'utf8') > 24 * 1024) throw new Error('حجم الطلب أكبر من المسموح');
      const response = await fetch(u.toString(), { method, headers, body, redirect: 'error' });
      const text = await response.text();
      if (Buffer.byteLength(text, 'utf8') > 512 * 1024) throw new Error('استجابة الخدمة أكبر من المسموح');
      return { ok: response.ok, status: response.status, body: text };
    } catch (err) {
      return { ok: false, status: 0, error: err && err.message ? err.message : 'تعذّر الاتصال بخدمة الطلبات' };
    }
  });

  ipcMain.handle('notify', (event, title, body) => {
    assertTrustedAppFrame(event);
    if (!Notification.isSupported()) return { ok: false };
    new Notification({ title: String(title).slice(0, 100), body: String(body).slice(0, 200) }).show();
    return { ok: true };
  });

  // ---- النسخ الاحتياطي اليدوي: ملفات مؤرخة؛ تُحفظ النسخ السابقة ولا تُحذف عند التصدير ----
  function backupInfo() {
    const folder = currentBackupFolder();
    return { folder, last: folder ? newestBackup(folder) : null };
  }
  async function chooseBackupFolder(win) {
    const res = await dialog.showOpenDialog(win, { title: 'اختر مجلد النسخ الاحتياطية (مثلًا مجلد Google Drive)', properties: ['openDirectory', 'createDirectory'] });
    if (res.canceled || !res.filePaths.length) return null;
    const cfg = readSettings(settingsFile);
    cfg.backupFolder = res.filePaths[0];
    writeSettings(settingsFile, cfg);
    return cfg.backupFolder;
  }
  ipcMain.handle('backup:info', (event) => {
    assertOwnerSession(event);
    return backupInfo();
  });
  ipcMain.handle('backup:choose', async (e) => {
    assertOwnerSession(e);
    await chooseBackupFolder(BrowserWindow.fromWebContents(e.sender));
    return backupInfo();
  });
  ipcMain.handle('backup:export', async (e, text, fileName) => {
    assertOwnerSession(e);
    if (typeof text !== 'string' || Buffer.byteLength(text, 'utf8') > 25 * 1024 * 1024) {
      throw new Error('حجم أو صيغة النسخة الاحتياطية غير صالح');
    }
    let folder = currentBackupFolder();
    if (!folder || !fs.existsSync(folder)) {
      folder = await chooseBackupFolder(BrowserWindow.fromWebContents(e.sender));
      if (!folder) return { ok: false, canceled: true };
    }
    const r = writeBackup(folder, String(fileName), String(text));
    return r.ok ? { ok: true, path: r.path, folder, removed: r.removed } : r;
  });

  function assertPreviewWindow(event) {
    const win = event && event.sender ? BrowserWindow.fromWebContents(event.sender) : null;
    if (!win || win.isDestroyed() || !previewWindowIds.has(win.id) || !event.senderFrame || event.senderFrame !== event.sender.mainFrame) {
      throw new Error('إعدادات الطباعة متاحة من نافذة المعاينة فقط.');
    }
    const ownerId = previewOwnerIds.get(win.id);
    const ownerSession = securitySessions && securitySessions.authorize(ownerId, 'OWNER');
    if (!ownerSession || ownerSession.ok !== true) throw new Error('انتهت جلسة المالك؛ أغلق المعاينة وسجّل الدخول مجدداً.');
    return win;
  }
  function assertTrustedOrPreviewFrame(event) {
    // A trusted origin is not an OWNER credential. Main-window file exports
    // must also require the Main Process session; preview windows are bound
    // separately to the owner session that created them.
    try {
      assertTrustedAppFrame(event);
    } catch (mainFrameError) {
      return assertPreviewWindow(event);
    }
    assertOwnerSession(event);
    return BrowserWindow.fromWebContents(event.sender);
  }
  function normalizePrintPreferences(raw) {
    const p = raw && typeof raw === 'object' ? raw : {};
    const m = p.marginsMm && typeof p.marginsMm === 'object' ? p.marginsMm : {};
    const margin = (v) => Math.max(0, Math.min(30, Number.isFinite(Number(v)) ? Number(v) : 12));
    const pages = [1, 2, 4, 6, 9, 16];
    return {
      pageSize: p.pageSize === 'A2' ? 'A2' : p.pageSize === 'A3' ? 'A3' : 'A4',
      orientation: p.orientation === 'landscape' ? 'landscape' : 'portrait',
      pagesPerSheet: pages.includes(Number(p.pagesPerSheet)) ? Number(p.pagesPerSheet) : 1,
      pageRanges: String(p.pageRanges || '').slice(0, 120),
      marginsMm: { top: margin(m.top), right: margin(m.right), bottom: margin(m.bottom), left: margin(m.left) },
      copies: Math.max(1, Math.min(99, Math.round(Number(p.copies) || 1))),
      duplexMode: ['simplex', 'longEdge', 'shortEdge'].includes(p.duplexMode) ? p.duplexMode : 'simplex',
      documentFont: ['Amiri','Cairo','Tajawal','Noto Naskh Arabic','IBM Plex Sans Arabic','Changa','Almarai','Tahoma'].includes(p.documentFont) ? p.documentFont : 'Amiri'
    };
  }
  ipcMain.handle('print:settings:get', (event) => {
    assertPreviewWindow(event);
    return normalizePrintPreferences(readSettings(settingsFile).printPreferences || {});
  });
  ipcMain.handle('print:settings:save', (event, raw) => {
    assertPreviewWindow(event);
    const cfg = readSettings(settingsFile);
    cfg.printPreferences = normalizePrintPreferences(raw);
    writeSettings(settingsFile, cfg);
    return { ok: true };
  });
  ipcMain.handle('print:preview', async (event, html, title, layout, shareToken) => {
    assertOwnerSession(event);
    const previewLayout = {
      landscape: !!(layout && layout.landscape),
      pageSize: layout && String(layout.pageSize).toUpperCase() === 'A2' ? 'A2' : layout && String(layout.pageSize).toUpperCase() === 'A3' ? 'A3' : 'A4',
      marginMm: layout && [5, 8, 12, 15, 20].includes(Number(layout.marginMm)) ? Number(layout.marginMm) : 12
    };
    const previewTitle = String(title || 'وثيقة').replace(/[\/:*?"<>|]/g, '-');
    const hasShareSession = /^[a-f0-9]{48}$/.test(String(shareToken || ''));
    const tmp = path.join(app.getPath('temp'), `mukhbiri-preview-${Date.now()}-${crypto.randomBytes(8).toString('hex')}.html`);
    let win = null;
    try {
      fs.writeFileSync(tmp, withToolbar(html, previewLayout, previewTitle, hasShareSession), { encoding: 'utf8', flag: 'wx' });
      win = new BrowserWindow({
        icon: path.join(__dirname, 'icon.ico'),
        width: 980,
        height: 1100,
        title: 'معاينة الطباعة - مخبري',
        autoHideMenuBar: true,
        show: false,
        backgroundColor: '#ffffff',
        webPreferences: {
          preload: path.join(__dirname, 'preview-preload.js'),
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: true,
        },
      });
      const previewUrl = pathToFileURL(tmp).href;
      win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      win.webContents.on('will-navigate', (event, url) => {
        if (url !== previewUrl) event.preventDefault();
      });
      win.webContents.on('will-redirect', (event, url) => {
        if (url !== previewUrl) event.preventDefault();
      });
      win.webContents.on('will-attach-webview', (event) => event.preventDefault());
      previewWindowIds.add(win.id);
      previewOwnerIds.set(win.id, event.sender.id);
      previewLayouts.set(win.id, previewLayout);
      previewTitles.set(win.id, previewTitle);
      if (/^[a-f0-9]{48}$/.test(String(shareToken || ''))) previewShareTokens.set(win.id, String(shareToken));
      win.once('ready-to-show', () => { if (!win.isDestroyed()) win.show(); });
      win.on('closed', () => {
        previewWindowIds.delete(win.id);
        previewOwnerIds.delete(win.id);
        previewLayouts.delete(win.id);
        previewTitles.delete(win.id);
        previewShareTokens.delete(win.id);
        try { fs.unlinkSync(tmp); } catch (_) { /* لا شيء */ }
      });
      await win.loadFile(tmp);
      // أظهر المعاينة فور تحميل HTML. تجهيز PDF ورابط QR يتم عند الطباعة أو حفظ PDF،
      // ولا ينبغي أن يحجب ظهور نافذة المعاينة.
      if (!win.isDestroyed()) win.show();
      return { ok: true };
    } catch (err) {
      if (win && !win.isDestroyed()) win.destroy();
      if (win) { previewWindowIds.delete(win.id); previewLayouts.delete(win.id); previewTitles.delete(win.id); previewShareTokens.delete(win.id); }
      try { fs.unlinkSync(tmp); } catch (_) { /* لا شيء */ }
      throw new Error('تعذّر تحميل معاينة الطباعة: ' + (err && err.message ? err.message : String(err)));
    }
  });

  // حفظ الوثيقة الظاهرة في المعاينة كملف PDF بالمكان الذي يختاره المستخدم
  ipcMain.handle('file:save', async (e, name, base64, ext) => {
    const win = assertTrustedOrPreviewFrame(e);
    const safeExt = String(ext || '').toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8);
    const safeName = path.basename(String(name || 'document')).slice(0, 180);
    const encoded = String(base64 || '');
    if (!safeExt || !/^[a-z0-9]{1,8}$/.test(safeExt) || encoded.length > 48 * 1024 * 1024
        || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(encoded)) {
      throw new Error('معلومات الملف المراد حفظه غير صالحة');
    }
    const res = await dialog.showSaveDialog(win, { title: 'حفظ الملف', defaultPath: safeName, filters: [{ name: safeExt.toUpperCase(), extensions: [safeExt] }] });
    if (res.canceled || !res.filePath) return { ok: false, canceled: true };
    fs.writeFileSync(res.filePath, Buffer.from(encoded, 'base64'));
    return { ok: true, path: res.filePath };
  });
  ipcMain.handle('print:savepdf', async (e, options) => {
    const win = assertPreviewWindow(e);
    const previewLayout = previewLayouts.get(win.id) || { landscape: false, pageSize: 'A4', marginMm: 12 };
    const previewTitle = previewTitles.get(win.id) || 'وثيقة';
    const arabicDate = new Intl.DateTimeFormat('ar-DZ', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date());
    const res = await dialog.showSaveDialog(win, {
      title: 'حفظ كملف PDF',
      defaultPath: previewTitle + ' ' + arabicDate + '.pdf',
      filters: [{ name: 'PDF', extensions: ['pdf'] }],
    });
    if (res.canceled || !res.filePath) return { ok: false, canceled: true };
    if (!win || win.isDestroyed()) return { ok: false, error: 'نافذة المعاينة غير متاحة' };
    try {
      const ranges = parsePageRanges(options && options.pageRanges);
      if (ranges === null) return { ok: false, error: 'نطاق الصفحات غير صحيح. مثال: 1-3,5' };
      const marginsMm = normalizePrintMargins(options && options.marginsMm, previewLayout.marginMm);
      
      const pageSize = options && options.pageSize === 'A2' ? 'A2' : options && options.pageSize === 'A3' ? 'A3' : options && options.pageSize === 'A4' ? 'A4' : previewLayout.pageSize;
      const landscape = options && typeof options.landscape === 'boolean' ? options.landscape : previewLayout.landscape;
      const pdfOptions = { printBackground: true, pageSize, landscape, margins: { top: marginsMm.top / 25.4, bottom: marginsMm.bottom / 25.4, left: marginsMm.left / 25.4, right: marginsMm.right / 25.4 }, preferCSSPageSize: false };
      if (options && String(options.pageRanges || '').trim()) pdfOptions.pageRanges = String(options.pageRanges).trim();
      const data = await win.webContents.printToPDF(pdfOptions);
      if (win.isDestroyed()) return { ok: false, error: 'أُغلقت نافذة المعاينة قبل حفظ PDF.' };
      fs.writeFileSync(res.filePath, data);
      const shareToken = previewShareTokens.get(win.id);
      const share = shareToken && documentShareServer
        ? documentShareServer.publish(shareToken, data, path.basename(res.filePath))
        : { ok: false, error: 'لا توجد جلسة QR لهذه الوثيقة.' };
      return { ok: true, path: res.filePath, share };
    } catch (err) { return { ok: false, error: err && err.message ? err.message : String(err) }; }
  });

  function normalizePrintMargins(raw, fallback) {
    const base = Math.max(0, Math.min(30, Number(fallback) || 12));
    const get = (key) => {
      const value = raw && typeof raw === 'object' ? Number(raw[key]) : base;
      return Math.max(0, Math.min(30, Number.isFinite(value) ? value : base));
    };
    return { top: get('top'), right: get('right'), bottom: get('bottom'), left: get('left') };
  }
  function parsePageRanges(raw) {
    if (raw == null || raw === '') return [];
    const out = [];
    for (const part of String(raw).split(',')) {
      const m = /^\s*(\d+)\s*(?:-\s*(\d+)\s*)?$/.exec(part);
      if (!m) return null;
      const from = Number(m[1]), to = Number(m[2] || m[1]);
      if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 1 || to < from) return null;
      out.push({ from: from - 1, to: to - 1 });
    }
    return out;
  }
  ipcMain.handle('print:now', async (e, options) => {
    const win = assertPreviewWindow(e);
    const previewLayout = previewLayouts.get(win.id) || { landscape: false, pageSize: 'A4', marginMm: 12 };
    const previewTitle = previewTitles.get(win.id) || 'وثيقة';
    const pagesPerSheet = [1, 2, 4, 6, 9, 16].includes(Number(options && options.pagesPerSheet)) ? Number(options.pagesPerSheet) : 1;
    const pageSize = options && options.pageSize === 'A2' ? 'A2' : options && options.pageSize === 'A3' ? 'A3' : options && options.pageSize === 'A4' ? 'A4' : previewLayout.pageSize;
    const landscape = options && typeof options.landscape === 'boolean' ? options.landscape : previewLayout.landscape;
    const pageRanges = parsePageRanges(options && options.pageRanges);
    const marginsMm = normalizePrintMargins(options && options.marginsMm, previewLayout.marginMm);
    
    const copies = Math.max(1, Math.min(99, Math.floor(Number(options && options.copies) || 1)));
    const duplexMode = ['simplex', 'longEdge', 'shortEdge'].includes(options && options.duplexMode) ? options.duplexMode : 'simplex';
    if (pageRanges === null) return { ok: false, error: 'نطاق الصفحات غير صحيح. مثال: 1-3,5' };
    try {
      win.show(); win.focus();
      const pdfOptions = {
        printBackground: true, pageSize, landscape,
        margins: { top: marginsMm.top / 25.4, bottom: marginsMm.bottom / 25.4, left: marginsMm.left / 25.4, right: marginsMm.right / 25.4 }
      };
      if (pageRanges.length) pdfOptions.pageRanges = pageRanges;
      const shareToken = previewShareTokens.get(win.id);
      if (shareToken && documentShareServer) {
        try {
          const pdf = await win.webContents.printToPDF(pdfOptions);
          if (win.isDestroyed()) return { ok: false, error: 'أُغلقت نافذة المعاينة قبل اكتمال تجهيز الطباعة.' };
          const arabicDate = new Intl.DateTimeFormat('ar-DZ', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date());
          documentShareServer.publish(shareToken, pdf, previewTitle + ' ' + arabicDate + '.pdf');
        } catch (shareError) {
          console.warn('تعذّر تجهيز PDF لرابط QR؛ ستستمر الطباعة:', shareError && shareError.message || shareError);
        }
      }
      const printOptions = { silent: true, printBackground: true, pageSize, landscape, pagesPerSheet, copies, duplexMode, margins: { marginType: 'custom', top: marginsMm.top * 96 / 25.4, bottom: marginsMm.bottom * 96 / 25.4, left: marginsMm.left * 96 / 25.4, right: marginsMm.right * 96 / 25.4 } };
      if (pageRanges.length) printOptions.pageRanges = pageRanges;
      if (win.isDestroyed()) return { ok: false, error: 'أُغلقت نافذة المعاينة قبل بدء الطباعة.' };
      // لا نحدد deviceName؛ تُستخدم الطابعة الافتراضية المضبوطة في Windows.
      return await new Promise((resolve) => {
        win.webContents.print(printOptions, (success, reason) => {
          resolve(success ? { ok: true, pagesPerSheet } : { ok: false, reason: reason || 'لم تتم الطباعة. تحقق من اتصال الطابعة.' });
        });
      });
    } catch (err) { return { ok: false, error: err && err.message ? err.message : String(err) }; }
  });

  ipcMain.handle('updates:check', async (event) => {
    assertOwnerSession(event);
    if (!app.isPackaged) return { ok: false, error: 'فحص التحديثات متاح بعد تثبيت نسخة Windows.' };
    if (!desktopAutoUpdater) return { ok: false, error: 'خدمة التحديث غير مهيأة.' };
    try {
      const result = await desktopAutoUpdater.checkForUpdates();
      return { ok: true, available: !!(result && result.isUpdateAvailable), currentVersion: app.getVersion(), latestVersion: result && result.updateInfo ? result.updateInfo.version : null, releaseNotes: result && result.updateInfo ? result.updateInfo.releaseNotes : null };
    } catch (_) { return { ok: false, error: 'تعذّر التحقق من التحديثات. حاول مرة أخرى لاحقاً.' }; }
  });

  ipcMain.handle('updates:download', async (event) => {
    assertOwnerSession(event);
    if (!app.isPackaged || !desktopAutoUpdater) return { ok: false, error: 'خدمة تنزيل التحديث غير متاحة.' };
    try { await desktopAutoUpdater.downloadUpdate(); return { ok: true }; }
    catch (_) { return { ok: false, error: 'تعذّر تنزيل التحديث. تحقق من الاتصال ثم أعد المحاولة.' }; }
  });

  ipcMain.handle('updates:install', (event) => {
    assertOwnerSession(event);
    if (!app.isPackaged || !desktopAutoUpdater) return { ok: false, error: 'خدمة تثبيت التحديث غير متاحة.' };
    try { desktopAutoUpdater.quitAndInstall(); return { ok: true }; }
    catch (_) { return { ok: false, error: 'تعذّر بدء تثبيت التحديث. أعد المحاولة.' }; }
  });
}

app.whenReady().then(() => {
  // لا تمنح صفحة التطبيق أو نافذة المعاينة أذونات Chromium تلقائياً؛ الإشعارات الأصلية تمر عبر Electron Notification.
  session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  store = createStore({ dir: path.join(app.getPath('userData'), 'data') });
  credentialStore = createCredentialStore({ safeStorage, filePath: path.join(app.getPath('userData'), 'owner-credential.enc') });
  deviceKeyStore = createDeviceKeyStore({ safeStorage, filePath: path.join(app.getPath('userData'), 'owner-device-identity.enc'), platform: process.platform });
  lanSyncPeerStore = createLanSyncPeerStore({ safeStorage, filePath: path.join(app.getPath('userData'), 'lan-sync-peers.enc') });
  rootKeyStore = createRootKeyStore({ safeStorage, filePath: path.join(app.getPath('userData'), 'owner-root-key.enc'), platform: process.platform });
  securitySessions = createSecuritySessionAuthority({ verifyCredentials: async (credentials) => credentialStore.authenticate(credentials && credentials.password), getLoginLockout: () => credentialStore.getLoginLockout(), setLoginLockout: (state) => credentialStore.setLoginLockout(state), getIdleTimeoutMs: () => { const profile = credentialStore.profile(); const minutes = profile && profile.configured && Number.isInteger(profile.idleMinutes) ? profile.idleMinutes : 10; return minutes * 60 * 1000; } });
  settingsFile = path.join(app.getPath('userData'), 'settings.json');
  syncTokenStore = createSyncTokenStore({
    safeStorage,
    filePath: path.join(app.getPath('userData'), 'github-sync-token.enc')
  });
  syncGithubBroker = createGitHubSyncBroker({
    tokenStore: syncTokenStore,
    isAuthorized: (senderId) => {
      const result = securitySessions && securitySessions.authorize(senderId, 'OWNER');
      return !!(result && result.ok === true);
    },
    isAllowedTarget: isApprovedSyncTarget
  });
  googleOAuth = createGoogleOAuth({ openExternal: (url) => shell.openExternal(url) });
  registerIpc();
  createMainWindow();

  // التحديث التلقائي يعمل في النسخة المثبتة فقط
  if (app.isPackaged) {
    desktopAutoUpdater = require('electron-updater').autoUpdater;
    const autoUpdater = desktopAutoUpdater;
    autoUpdater.autoDownload = false;

    // أزرار التنزيل والتثبيت موجودة داخل صفحة «حول التطبيق والتحديثات».
    autoUpdater.on('update-available', (info) => {
      console.log('يتوفر تحديث Windows:', info && info.version);
    });
    autoUpdater.on('download-progress', (progress) => {
      const payload = {
        percent: Math.max(0, Math.min(100, Number(progress && progress.percent) || 0)),
        transferred: Math.max(0, Number(progress && progress.transferred) || 0),
        total: Math.max(0, Number(progress && progress.total) || 0),
        bytesPerSecond: Math.max(0, Number(progress && progress.bytesPerSecond) || 0)
      };
      BrowserWindow.getAllWindows().forEach((window) => {
        if (!window.isDestroyed()) window.webContents.send('updates:download-progress', payload);
      });
    });
    autoUpdater.on('update-downloaded', () => {
      BrowserWindow.getAllWindows().forEach((window) => {
        if (!window.isDestroyed()) window.webContents.send('updates:download-progress', { percent: 100, transferred: 1, total: 1, completed: true });
      });
      console.log('اكتمل تنزيل تحديث Windows.');
    });

    autoUpdater.on('error', () => {
      console.error('تعذّر إكمال عملية تحديث Windows.');
    });

    setTimeout(() => {
      autoUpdater.checkForUpdates().catch(() => {
        console.error('تعذّر فحص تحديث Windows.');
      });
    }, 5000);
  }

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
  });
});

app.on('before-quit', () => {
  stopLanSyncServer();
  if (syncGithubBroker) syncGithubBroker.cancelAll();
  if (documentShareServer) documentShareServer.stop().catch(() => {});
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
