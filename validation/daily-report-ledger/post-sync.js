'use strict';
// يعمل تلقائيًا بعد `cap sync`: يولّد أيقونة التطبيق من صورتك ويلوّن شريط الحالة
const fs = require('fs');
const path = require('path');
const cp = require('child_process');
const root = __dirname;
try {
  fs.mkdirSync(path.join(root, 'assets'), { recursive: true });
  for (const f of ['icon-only.png', 'icon-foreground.png', 'icon-background.png']) {
    if (fs.existsSync(path.join(root, f))) fs.copyFileSync(path.join(root, f), path.join(root, 'assets', f));
  }
  cp.execSync('npx capacitor-assets generate --android', { stdio: 'inherit', cwd: root });
} catch (e) { console.warn('تعذّر توليد الأيقونة (غير حرج):', e.message); }
try {
  const f = path.join(root, 'android/app/src/main/res/values/styles.xml');
  let x = fs.readFileSync(f, 'utf8');
  if (!x.includes('statusBarColor')) {
    x = x.replace(/(<style name="AppTheme\.NoActionBar"[^>]*>)/,
      '$1\n        <item name="android:statusBarColor">#1F4B41</item>\n        <item name="android:navigationBarColor">#183A32</item>');
    fs.writeFileSync(f, x);
  }
} catch (e) { console.warn('تعذّر تلوين شريط الحالة (غير حرج):', e.message); }

// مكوّن الطباعة الأصلي: ننسخ PrintPlugin.java ونسجّله في MainActivity
try {
  let mainFile = null;
  (function walk(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p); else if (e.name === 'MainActivity.java') mainFile = p;
    }
  })(path.join(root, 'android/app/src/main/java'));
  if (!mainFile) {
    throw new Error('لم يُعثر على MainActivity.java بعد مزامنة Android؛ أوقفنا التجهيز حتى لا يُبنى تطبيق بلا الإضافات الأصلية.');
  }
  {
    const packageMatch = /package\s+([\w.]+);/.exec(fs.readFileSync(mainFile, 'utf8'));
    if (!packageMatch) throw new Error('تعذّر تحديد package في MainActivity.java.');
    const pkg = packageMatch[1];
    const plugin = fs.readFileSync(path.join(root, 'PrintPlugin.java'), 'utf8').replace(/package [\w.]+;/, 'package ' + pkg + ';');
    const updaterPlugin = fs.readFileSync(path.join(root, 'UpdatePlugin.java'), 'utf8').replace(/package [\w.]+;/, 'package ' + pkg + ';');
    const gmailPlugin = fs.readFileSync(path.join(root, 'GmailAuthPlugin.java'), 'utf8').replace(/package [\w.]+;/, 'package ' + pkg + ';');
    const secureStorePlugin = fs.readFileSync(path.join(root, 'MukhbiriSecureStorePlugin.java'), 'utf8').replace(/package [\w.]+;/, 'package ' + pkg + ';');
    const documentSharePlugin = fs.readFileSync(path.join(root, 'DocumentSharePlugin.java'), 'utf8').replace(/package [\w.]+;/, 'package ' + pkg + ';');
    const ownerSession = fs.readFileSync(path.join(root, 'MukhbiriOwnerSession.java'), 'utf8').replace(/package [\w.]+;/, 'package ' + pkg + ';');
    const ownerAuthPlugin = fs.readFileSync(path.join(root, 'MukhbiriOwnerAuthPlugin.java'), 'utf8').replace(/package [\w.]+;/, 'package ' + pkg + ';');
    const ownerIdentityPlugin = fs.readFileSync(path.join(root, 'MukhbiriOwnerIdentityPlugin.java'), 'utf8').replace(/package [\w.]+;/, 'package ' + pkg + ';');
    const ownerDataPlugin = fs.readFileSync(path.join(root, 'MukhbiriOwnerDataPlugin.java'), 'utf8').replace(/package [\w.]+;/, 'package ' + pkg + ';');
    const migrationBackupPlugin = fs.readFileSync(path.join(root, 'MukhbiriMigrationBackupPlugin.java'), 'utf8').replace(/package [\w.]+;/, 'package ' + pkg + ';');
    const noReplaceProbe = fs.readFileSync(path.join(root, 'NoReplacePublicationProbe.java'), 'utf8').replace(/package [\w.]+;/, 'package ' + pkg + ';');
    const rootRecoveryCrypto = fs.readFileSync(path.join(root, 'MukhbiriRootRecoveryCrypto.java'), 'utf8').replace(/package [\w.]+;/, 'package ' + pkg + ';');
    const rootRecoveryPlugin = fs.readFileSync(path.join(root, 'MukhbiriRootRecoveryPlugin.java'), 'utf8').replace(/package [\w.]+;/, 'package ' + pkg + ';');
    const lanSyncPlugin = fs.readFileSync(path.join(root, 'MukhbiriLanSyncPlugin.java'), 'utf8').replace(/package [\w.]+;/, 'package ' + pkg + ';');
    function writeGeneratedFile(file, content, label) {
      if (fs.existsSync(file)) {
        if (fs.readFileSync(file, 'utf8') !== content) {
          throw new Error('توقف التجهيز: الملف ' + label + ' يحتوي تعديلات غير متوقعة؛ لم نستبدله حفاظاً على التخصيصات.');
        }
        return;
      }
      fs.writeFileSync(file, content);
    }
    writeGeneratedFile(path.join(path.dirname(mainFile), 'PrintPlugin.java'), plugin, 'PrintPlugin.java');
    writeGeneratedFile(path.join(path.dirname(mainFile), 'UpdatePlugin.java'), updaterPlugin, 'UpdatePlugin.java');
    writeGeneratedFile(path.join(path.dirname(mainFile), 'GmailAuthPlugin.java'), gmailPlugin, 'GmailAuthPlugin.java');
    writeGeneratedFile(path.join(path.dirname(mainFile), 'MukhbiriSecureStorePlugin.java'), secureStorePlugin, 'MukhbiriSecureStorePlugin.java');
    writeGeneratedFile(path.join(path.dirname(mainFile), 'DocumentSharePlugin.java'), documentSharePlugin, 'DocumentSharePlugin.java');
    writeGeneratedFile(path.join(path.dirname(mainFile), 'MukhbiriOwnerSession.java'), ownerSession, 'MukhbiriOwnerSession.java');
    writeGeneratedFile(path.join(path.dirname(mainFile), 'MukhbiriOwnerAuthPlugin.java'), ownerAuthPlugin, 'MukhbiriOwnerAuthPlugin.java');
    writeGeneratedFile(path.join(path.dirname(mainFile), 'MukhbiriOwnerIdentityPlugin.java'), ownerIdentityPlugin, 'MukhbiriOwnerIdentityPlugin.java');
    writeGeneratedFile(path.join(path.dirname(mainFile), 'MukhbiriOwnerDataPlugin.java'), ownerDataPlugin, 'MukhbiriOwnerDataPlugin.java');
    writeGeneratedFile(path.join(path.dirname(mainFile), 'MukhbiriMigrationBackupPlugin.java'), migrationBackupPlugin, 'MukhbiriMigrationBackupPlugin.java');
    writeGeneratedFile(path.join(path.dirname(mainFile), 'NoReplacePublicationProbe.java'), noReplaceProbe, 'NoReplacePublicationProbe.java');
    const nativeSourceDir = path.join(root, 'android-native');
    const nativeTargetDir = path.join(root, 'android/app/src/main/cpp');
    fs.mkdirSync(nativeTargetDir, { recursive: true });
    writeGeneratedFile(path.join(nativeTargetDir, 'CMakeLists.txt'), fs.readFileSync(path.join(nativeSourceDir, 'CMakeLists.txt'), 'utf8'), 'CMakeLists.txt');
    writeGeneratedFile(path.join(nativeTargetDir, 'renameat2_parity.c'), fs.readFileSync(path.join(nativeSourceDir, 'renameat2_parity.c'), 'utf8'), 'renameat2_parity.c');
    writeGeneratedFile(path.join(path.dirname(mainFile), 'MukhbiriRootRecoveryCrypto.java'), rootRecoveryCrypto, 'MukhbiriRootRecoveryCrypto.java');
    writeGeneratedFile(path.join(path.dirname(mainFile), 'MukhbiriRootRecoveryPlugin.java'), rootRecoveryPlugin, 'MukhbiriRootRecoveryPlugin.java');
    writeGeneratedFile(path.join(path.dirname(mainFile), 'MukhbiriLanSyncPlugin.java'), lanSyncPlugin, 'MukhbiriLanSyncPlugin.java');
    const rootRecoveryVectorTest = fs.readFileSync(path.join(root, 'android-root-recovery-test-vectors', 'RootRecoveryCryptoVectorTest.java'), 'utf8').replace(/package [\w.]+;/, 'package ' + pkg + ';');
    const testPackageDir = path.join(root, 'android/app/src/androidTest/java', ...pkg.split('.'));
    fs.mkdirSync(testPackageDir, { recursive: true });
    writeGeneratedFile(path.join(testPackageDir, 'RootRecoveryCryptoVectorTest.java'), rootRecoveryVectorTest, 'RootRecoveryCryptoVectorTest.java');
    const migrationBackupStorageTest = fs.readFileSync(path.join(root, 'android-migration-backup-test-vectors', 'MigrationBackupStorageTest.java'), 'utf8').replace(/package [\\w.]+;/, 'package ' + pkg + ';');
    writeGeneratedFile(path.join(testPackageDir, 'MigrationBackupStorageTest.java'), migrationBackupStorageTest, 'MigrationBackupStorageTest.java');
    const vectorAssetsDir = path.join(root, 'android/app/src/androidTest/assets');
    fs.mkdirSync(vectorAssetsDir, { recursive: true });
    const recoveryVector = fs.readFileSync(path.join(root, 'android-root-recovery-test-vectors', 'root-recovery-v1.json'), 'utf8');
    writeGeneratedFile(path.join(vectorAssetsDir, 'root-recovery-v1.json'), recoveryVector, 'root-recovery-v1.json');
    const lanSyncVectorTest = fs.readFileSync(path.join(root, 'lan-sync-test-vectors', 'LanSyncCryptoVectorTest.java'), 'utf8').replace(/package [\w.]+;/, 'package ' + pkg + ';');
    writeGeneratedFile(path.join(testPackageDir, 'LanSyncCryptoVectorTest.java'), lanSyncVectorTest, 'LanSyncCryptoVectorTest.java');
    const lanSyncVector = fs.readFileSync(path.join(root, 'lan-sync-test-vectors', 'lan-sync-v1.json'), 'utf8');
    writeGeneratedFile(path.join(vectorAssetsDir, 'lan-sync-v1.json'), lanSyncVector, 'lan-sync-v1.json');
    const appGradleFile = path.join(root, 'android/app/build.gradle');
    let appGradle = fs.readFileSync(appGradleFile, 'utf8');
    if (!appGradle.includes('testInstrumentationRunner')) {
      const updated = appGradle.replace(/defaultConfig\s*\{/, match => match + '\n        testInstrumentationRunner "androidx.test.runner.AndroidJUnitRunner"');
      if (updated === appGradle) throw new Error('تعذّر إعداد Android instrumentation runner؛ لم نغيّر ملف Gradle.');
      appGradle = updated;
    }
    if (!appGradle.includes('androidx.test.ext:junit')) {
      const updated = appGradle.replace(/dependencies\s*\{/, match => match + '\n    androidTestImplementation "androidx.test:runner:1.5.2"\n    androidTestImplementation "androidx.test.ext:junit:1.1.5"');
      if (updated === appGradle) throw new Error('تعذّر إضافة Android test dependencies؛ لم نغيّر ملف Gradle.');
      appGradle = updated;
    }
    if (!appGradle.includes('src/main/cpp/CMakeLists.txt')) {
      const androidMatch = /\bandroid\s*\{/.exec(appGradle);
      const androidStart = androidMatch ? androidMatch.index : -1;
      if (androidStart < 0) throw new Error('تعذّر تحديد كتلة android في Gradle لإعداد JNI.');
      const androidOpen = appGradle.indexOf('{', androidStart);
      let depth = 0;
      let close = -1;
      for (let i = androidOpen; i < appGradle.length; i++) {
        if (appGradle[i] === '{') depth++;
        else if (appGradle[i] === '}' && --depth === 0) { close = i; break; }
      }
      if (close < 0) throw new Error('كتلة android في Gradle غير مكتملة؛ لم نضف إعداد JNI.');
      appGradle = appGradle.slice(0, close)
        + '\n    externalNativeBuild {\n        cmake {\n            path file("src/main/cpp/CMakeLists.txt")\n            version "3.22.1"\n        }\n    }\n'
        + appGradle.slice(close);
    }
    fs.writeFileSync(appGradleFile, appGradle);
    const generatedMainActivity =
      'package ' + pkg + ';\n\n'
      + 'import android.os.Build;\nimport android.os.Bundle;\nimport android.app.NotificationChannel;\nimport android.app.NotificationManager;\nimport android.content.Context;\nimport android.media.AudioAttributes;\nimport android.media.RingtoneManager;\nimport com.getcapacitor.BridgeActivity;\n\n'
      + 'public class MainActivity extends BridgeActivity {\n'
      + '    private void createMukhbiriNotificationChannel() {\n'
      + '        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {\n'
      + '            NotificationManager manager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);\n'
      + '            if (manager != null) {\n'
      + '                NotificationChannel channel = new NotificationChannel("mukhbiri_requests_sound_v1", "طلبات الأساتذة", NotificationManager.IMPORTANCE_HIGH);\n'
      + '                channel.setDescription("تنبيهات الطلبات الجديدة من الأساتذة");\n'
      + '                channel.enableVibration(true);\n'
      + '                channel.setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION), new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build());\n'
      + '                manager.createNotificationChannel(channel);\n'
      + '            }\n'
      + '        }\n'
      + '    }\n'
      + '    @Override\n    public void onCreate(Bundle savedInstanceState) {\n'
      + '        registerPlugin(PrintPlugin.class);\n        registerPlugin(UpdatePlugin.class);\n        registerPlugin(GmailAuthPlugin.class);\n        registerPlugin(MukhbiriSecureStorePlugin.class);\n        registerPlugin(DocumentSharePlugin.class);\n        registerPlugin(MukhbiriOwnerAuthPlugin.class);\n        registerPlugin(MukhbiriOwnerIdentityPlugin.class);\n        registerPlugin(MukhbiriOwnerDataPlugin.class);\n        registerPlugin(MukhbiriMigrationBackupPlugin.class);\n'
      + '        registerPlugin(MukhbiriRootRecoveryPlugin.class);\n        registerPlugin(MukhbiriLanSyncPlugin.class);\n'
      + '        super.onCreate(savedInstanceState);\n        createMukhbiriNotificationChannel();\n    }\n'
      + '    private void defaultBackPressed() { super.onBackPressed(); }\n'
      + '    @Override\n    @SuppressWarnings("deprecation")\n    public void onBackPressed() {\n'
      + '        if (getBridge() != null && getBridge().getWebView() != null) {\n'
      + '            getBridge().getWebView().evaluateJavascript("(function(){try{return !!(window.__mukhbiriHandleNativeBack && window.__mukhbiriHandleNativeBack());}catch(e){return false;}})()", value -> {\n'
      + '                if (!"true".equals(value)) defaultBackPressed();\n'
      + '            });\n'
      + '            return;\n'
      + '        }\n'
      + '        super.onBackPressed();\n'
      + '    }\n}\n';
    const currentMainActivity = fs.readFileSync(mainFile, 'utf8');
    const vanillaMainActivity = currentMainActivity
      .replace(/^\s*package\s+[\w.]+;\s*/, '')
      .replace(/^\s*import\s+[^;]+;\s*/gm, '')
      .trim();
    const isVanillaMainActivity = /^public class MainActivity extends BridgeActivity\s*\{\s*\}$/.test(vanillaMainActivity);
    if (!isVanillaMainActivity && currentMainActivity !== generatedMainActivity) {
      throw new Error('توقف التجهيز: MainActivity.java يحتوي تخصيصات غير مطابقة للقالب المعروف؛ لم نستبدله.');
    }
    if (currentMainActivity !== generatedMainActivity) fs.writeFileSync(mainFile, generatedMainActivity);
        console.log('تم تسجيل إضافات Android الأصلية في', pkg);
  }
} catch (e) {
  console.error('فشل تسجيل الإضافات الأصلية المطلوبة (Print/Update/Gmail/SecureStore/DocumentShare/OwnerAuth/OwnerIdentity/OwnerData/MigrationBackup/RootRecovery/LANSync):', e.message);
  process.exitCode = 1;
}

// توقيع الإنتاج: لا يُسمح ببناء Release عند غياب المفتاح أو كلمة المرور أو اختلاف الشهادة.
try {
  const ks = path.join(root, 'mukhbiri.keystore');
  const gf = path.join(root, 'android/app/build.gradle');
  const signingRequired = process.env.MUKHBIRI_REQUIRE_RELEASE_SIGNING === '1';
  const signingPassword = process.env.MUKHBIRI_KS_PASSWORD || '';
  const expectedSha256 = '0D:F7:82:A1:62:32:63:A9:E1:73:FD:CD:6A:20:DC:F5:AA:50:01:EA:93:B3:F9:EB:08:65:BD:62:9B:12:30:A9';
  if (signingRequired) {
    if (!signingPassword.trim()) throw new Error('سر MUKHBIRI_KS_PASSWORD مفقود أو فارغ.');
    if (!fs.existsSync(ks) || fs.statSync(ks).size === 0) throw new Error('ملف مفتاح Android غير موجود أو فارغ.');
    // نصدّر الشهادة بصيغة DER ونحسب بصمتها مباشرة؛ لا نعتمد على نص keytool
    // الذي قد يختلف تنسيقه أو لغة عرضه بين إصدارات Java وأنظمة التشغيل.
    const certDer = cp.execFileSync('keytool', [
      '-exportcert', '-keystore', ks, '-alias', 'mukhbiri',
      '-storepass:env', 'MUKHBIRI_KS_PASSWORD'
    ], { cwd: root, env: process.env, maxBuffer: 1024 * 1024 });
    const actualSha256 = new (require('crypto').X509Certificate)(certDer).fingerprint256;
    const normalize = value => String(value || '').replace(/:/g, '').toUpperCase();
    if (!actualSha256 || normalize(actualSha256) !== normalize(expectedSha256)) {
      throw new Error('بصمة شهادة ملف المفتاح غير مطابقة. البصمة الفعلية: ' + (actualSha256 || 'غير متاحة') + '؛ البصمة المعتمدة: ' + expectedSha256 + '؛ أُوقف إعداد Release حفاظًا على إمكانية تحديث 2.0.15.');
    }
  }
  if (!fs.existsSync(gf)) {
    if (signingRequired) throw new Error('ملف android/app/build.gradle غير موجود.');
  } else {
    if (fs.existsSync(ks)) {
      fs.copyFileSync(ks, path.join(root, 'android/app/mukhbiri.keystore'));
    } else if (signingRequired) {
      throw new Error('تعذّر تجهيز ملف المفتاح داخل android/app.');
    }
    let gradle = fs.readFileSync(gf, 'utf8');
    if (!gradle.includes('com.google.android.gms:play-services-auth')) {
      if (/dependencies\s*\{/g.test(gradle)) {
        gradle = gradle.replace(/dependencies\s*\{/g, function (m) { return m + '\n    implementation "com.google.android.gms:play-services-auth:22.0.0"'; });
      } else {
        throw new Error('لم يُعثر على كتلة dependencies لإضافة Google Identity Services');
      }
      fs.writeFileSync(gf, gradle);
    }
    const r = require('./gradle-patch').patchGradle(fs.readFileSync(gf, 'utf8'));
    if (r.changed.length) fs.writeFileSync(gf, r.text);
    console.log('تم إعداد Gradle لتوقيع Release مع إبقاء Debug على توقيع Android الافتراضي.');
  }
} catch (e) {
  console.error('فشل إعداد توقيع Android:', e.message);
  if (process.env.MUKHBIRI_REQUIRE_RELEASE_SIGNING === '1') process.exitCode = 1;
  else console.warn('لم يُطلب توقيع Release في هذا التشغيل؛ لن يُسمح ببناء Release دون استيفاء حارس Gradle.');
}

// رقم بناء زمني متزايد؛ لا تستخدم GITHUB_RUN_NUMBER لأنه يختلف بين مسارات Actions وقد يخفض رقم النسخة المثبتة.
try {
  const gf = path.join(root, 'android/app/build.gradle');
  if (fs.existsSync(gf)) {
    const generatedHtml = path.join(root, 'www/index.html');
    if (!fs.existsSync(generatedHtml)) throw new Error('ملف www/index.html غير موجود؛ لا يمكن توحيد رقم البناء بين الواجهة وAndroid.');
    const html = fs.readFileSync(generatedHtml, 'utf8');
    const codeMatch = /window\.MUKHBIRI_VERSION_CODE\s*=\s*(\d+)/.exec(html);
    if (!codeMatch) throw new Error('رقم بناء الواجهة غير موجود؛ أوقفنا البناء لمنع عرض تحديثات خاطئة.');
    const n = Number(codeMatch[1]);
    if (!Number.isSafeInteger(n) || n < 1) throw new Error('رقم بناء الواجهة غير صالح.');
    const appVersion = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
    if (!/^\d+\.\d+\.\d+$/.test(String(appVersion || ''))) {
      throw new Error('رقم إصدار التطبيق في package.json غير صالح');
    }
    let g = fs.readFileSync(gf, 'utf8');
    g = g.replace(/versionCode\s+\d+/, 'versionCode ' + n).replace(/versionName\s+"[^"]*"/, 'versionName "' + appVersion + '"');
    fs.writeFileSync(gf, g);
    console.log('رقم بناء Android:', n, '— إصدار التطبيق:', appVersion);
  }
} catch (e) { console.error('فشل ضبط رقم الإصدار؛ أوقفنا البناء لمنع عدم تطابق رقم التحديث:', e.message); process.exitCode = 1; }

// السماح بعرض شاشة تثبيت APK بعد موافقة المستخدم (Android 8+)
try {
  const mf = path.join(root, 'android/app/src/main/AndroidManifest.xml');
  if (fs.existsSync(mf)) {
    let m = fs.readFileSync(mf, 'utf8');
    if (!m.includes('android.permission.INTERNET')) {
      m = m.replace('<application', '<uses-permission android:name="android.permission.INTERNET" />\n    <application');
    }
    if (!m.includes('android.permission.REQUEST_INSTALL_PACKAGES')) {
      m = m.replace('<application', '<uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES" />\n    <application');
    }
    fs.writeFileSync(mf, m);
  }
} catch (e) { console.warn('تعذّر ضبط إذن تثبيت التحديث:', e.message); }

// أيقونة الإشعار (قارورة أحادية اللون) وإذن الإشعارات على أندرويد 13+
try {
  const dd = path.join(root, 'android/app/src/main/res/drawable');
  if (fs.existsSync(path.join(root, 'android/app/src/main/res'))) {
    fs.mkdirSync(dd, { recursive: true });
    fs.writeFileSync(path.join(dd, 'ic_stat_mukhbiri.xml'),
      '<?xml version="1.0" encoding="utf-8"?>\n<vector xmlns:android="http://schemas.android.com/apk/res/android" android:width="24dp" android:height="24dp" android:viewportWidth="24" android:viewportHeight="24">\n'
      + '    <path android:fillColor="#FFFFFF" android:pathData="M9,2 L9,7.5 L4.4,17.2 C3.7,18.8 4.9,20.5 6.6,20.5 L17.4,20.5 C19.1,20.5 20.3,18.8 19.6,17.2 L15,7.5 L15,2 Z M11,4 L13,4 L13,8 L15.6,13.5 L8.4,13.5 L11,8 Z"/>\n</vector>\n');
    const mf = path.join(root, 'android/app/src/main/AndroidManifest.xml');
    let m = fs.readFileSync(mf, 'utf8');

    // منع النسخ الاحتياطي التلقائي للتطبيق واستثناء ملف رمز المزامنة المشفّر صراحةً.
    // Preserve app-data backup, but require encrypted cloud backups where supported.
    if (m.includes('android:allowBackup="false"')) m = m.replace('android:allowBackup="false"', 'android:allowBackup="true"');
    else if (!m.includes('android:allowBackup')) m = m.replace(/<application/, '<application android:allowBackup="true"');

    if (!m.includes('android:fullBackupContent=')) {
      m = m.replace(/<application/, '<application android:fullBackupContent="@xml/backup_rules"');
    }
    if (!m.includes('android:dataExtractionRules=')) {
      m = m.replace(/<application/, '<application android:dataExtractionRules="@xml/data_extraction_rules"');
    }
    fs.writeFileSync(mf, m);

    const xmlDir = path.join(root, 'android/app/src/main/res/xml');
    fs.mkdirSync(xmlDir, { recursive: true });
    fs.writeFileSync(path.join(xmlDir, 'backup_rules.xml'),
      '<?xml version="1.0" encoding="utf-8"?>\n'
      + '<full-backup-content>\n'
      + '    <include domain="root" path="." requireFlags="clientSideEncryption" />\n'
      + '    <include domain="file" path="." requireFlags="clientSideEncryption" />\n'
      + '    <include domain="database" path="." requireFlags="clientSideEncryption" />\n'
      + '    <include domain="sharedpref" path="." requireFlags="clientSideEncryption" />\n'
      + '    <include domain="external" path="." requireFlags="clientSideEncryption" />\n'
      + '    <exclude domain="sharedpref" path="mukhbiri_secure_storage_v1.xml" />\n'
      + '    <exclude domain="sharedpref" path="mukhbiri_owner_auth_v1.xml" />\n'
      + '    <exclude domain="sharedpref" path="mukhbiri_global_owner_root_recovery_v1.xml" />\n'
      + '    <exclude domain="file" path="mukhbiri-owner-secure-stage/" />\n'
      + '    <exclude domain="file" path="mukhbiri-migration-backups/" />\n'
      + '</full-backup-content>\n');
    fs.writeFileSync(path.join(xmlDir, 'data_extraction_rules.xml'),
      '<?xml version="1.0" encoding="utf-8"?>\n'
      + '<data-extraction-rules>\n'
      + '    <cloud-backup disableIfNoEncryptionCapabilities="true">\n'
      + '        <exclude domain="sharedpref" path="mukhbiri_secure_storage_v1.xml" />\n'
      + '        <exclude domain="sharedpref" path="mukhbiri_owner_auth_v1.xml" />\n'
      + '        <exclude domain="sharedpref" path="mukhbiri_global_owner_root_recovery_v1.xml" />\n'
      + '        <exclude domain="file" path="mukhbiri-owner-secure-stage/" />\n'
      + '        <exclude domain="file" path="mukhbiri-migration-backups/" />\n'
      + '    </cloud-backup>\n'
      + '    <device-transfer>\n'
      + '        <exclude domain="sharedpref" path="mukhbiri_secure_storage_v1.xml" />\n'
      + '        <exclude domain="sharedpref" path="mukhbiri_owner_auth_v1.xml" />\n'
      + '        <exclude domain="file" path="mukhbiri-owner-secure-stage/" />\n'
      + '        <exclude domain="file" path="mukhbiri-migration-backups/" />\n'
      + '    </device-transfer>\n'
      + '</data-extraction-rules>\n');
    if (!m.includes('POST_NOTIFICATIONS')) {
      m = m.replace('<application', '<uses-permission android:name="android.permission.POST_NOTIFICATIONS" />\n    <application');
      fs.writeFileSync(mf, m);
    }
    console.log('تم ضبط أيقونة الإشعار وإذنه');
  }
} catch (e) { console.warn('تعذّر ضبط أيقونة الإشعار (غير حرج):', e.message); }

// الفحص الخلفي (Background Runner): مجلد مكتباته الأصلية في Gradle + الحد الأدنى لأندرويد 6
try {
  const gf = path.join(root, 'android/app/build.gradle');
  if (fs.existsSync(gf)) {
    let g = fs.readFileSync(gf, 'utf8');
    if (!g.includes('background-runner')) {
      const dir = "'../../node_modules/@capacitor/background-runner/android/src/main/libs'";
      if (/flatDir\s*\{\s*dirs\s+/.test(g)) g = g.replace(/(flatDir\s*\{\s*dirs\s+)/, '$1' + dir + ', ');
      else g = g.replace(/repositories\s*\{/, 'repositories {\n    flatDir { dirs ' + dir + ' }');
      fs.writeFileSync(gf, g);
      console.log('تم ربط مكتبات الفحص الخلفي');
    }
  }
  const vf = path.join(root, 'android/variables.gradle');
  if (fs.existsSync(vf)) {
    let v = fs.readFileSync(vf, 'utf8');
    if (/minSdkVersion\s*=\s*(\d+)/.test(v) && +/minSdkVersion\s*=\s*(\d+)/.exec(v)[1] < 24) {
      fs.writeFileSync(vf, v.replace(/minSdkVersion\s*=\s*\d+/, 'minSdkVersion = 24'));
      console.log('تم ضبط الحد الأدنى لأندرويد إلى 24 لدعم Google Identity Services');
    }
  }
} catch (e) { console.warn('تعذّر ضبط الفحص الخلفي (غير حرج):', e.message); }
