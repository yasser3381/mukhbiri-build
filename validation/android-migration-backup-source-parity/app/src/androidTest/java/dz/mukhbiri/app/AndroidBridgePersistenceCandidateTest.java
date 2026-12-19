package dz.mukhbiri.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.webkit.WebView;

import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import com.getcapacitor.BridgeActivity;

import org.json.JSONTokener;
import org.junit.Test;
import org.junit.runner.RunWith;

import java.io.File;
import java.security.KeyStore;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

/** Section 287 validation pass two: the test opts into loading the candidate bridge only after local auth setup.
 * Exercises the isolated Android bridge candidate against the real registered auth, identity,
 * OwnerData and native flock plugins. The legacy DATA namespace is intentionally read-only/empty. */
@RunWith(AndroidJUnit4.class)
public final class AndroidBridgePersistenceCandidateTest {
    @Test
    public void bridgeMigrationGateRejectsDirectRequestsWithoutChangingEncryptedOwnerData() throws Exception {
        android.app.Instrumentation instrumentation = InstrumentationRegistry.getInstrumentation();
        Context context = instrumentation.getTargetContext();
        resetValidationState(context);
        Intent intent = new Intent(context, MigrationLockBridgeTestActivity.class);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        Activity launched = instrumentation.startActivitySync(intent);
        assertTrue(launched instanceof BridgeActivity);
        BridgeActivity activity = (BridgeActivity) launched;
        try {
            WebView webView = activity.getBridge().getWebView();
            awaitWebViewPageReady(instrumentation, webView, 30);
            awaitBoolean(instrumentation, webView,
                "Boolean(window.Capacitor && window.Capacitor.Plugins && "
                + "window.Capacitor.Plugins.MukhbiriOwnerAuth && "
                + "window.Capacitor.Plugins.MukhbiriOwnerIdentity && "
                + "window.Capacitor.Plugins.MukhbiriOwnerData && "
                + "window.Capacitor.Plugins.MukhbiriMigrationBackupLock && "
                + "window.Capacitor.Plugins.MukhbiriMigrationBackup)", 20);

            Object injected = evaluate(instrumentation, webView,
                "(function(){try{"
                + "const fs={"
                + "async stat(){return {size:0}},"
                + "async readFile(){return {data:''}},"
                + "async readdir(){return {files:[]}},"
                + "async writeFile(){throw Object.assign(new Error('legacy DATA is read-only in this test'),{code:'READ_ONLY_TEST_HOST'});}"
                + "};"
                + "window.Capacitor.Plugins.Filesystem=fs;"
                + "if(window.Capacitor.Plugins.Filesystem!==fs)throw new Error('could not install read-only empty legacy filesystem boundary');"
                + "const ownerDataPlugin=window.Capacitor.Plugins.MukhbiriOwnerData;const nativeStatus=ownerDataPlugin.status;window.__statusProxyDiagnostics=[];ownerDataPlugin.status=function(){const a=arguments[0];window.__statusProxyDiagnostics.push({count:arguments.length,type:typeof a,keys:a&&Object.keys(a),tokenType:a&&typeof a.lockToken,tokenPresent:!!(a&&a.lockToken),stack:(new Error('OwnerData.status proxy invocation')).stack});return nativeStatus.apply(ownerDataPlugin,arguments);};if(ownerDataPlugin.status===nativeStatus)throw new Error('could not install OwnerData status proxy diagnostic');"
                + "const s=document.createElement('script');s.src='android-bridge.js';"
                + "s.onload=()=>window.__bridgeScriptLoaded='PASS';"
                + "s.onerror=()=>window.__bridgeScriptLoaded='ERROR:script load failed';"
                + "document.head.appendChild(s);return 'started';"
                + "}catch(e){return 'ERROR:'+(e&&e.stack||e);}})()");
            assertEquals("started", injected);
            assertEquals("PASS", awaitString(instrumentation, webView, "window.__bridgeScriptLoaded || ''", 20));
            awaitBoolean(instrumentation, webView,
                "Boolean(window.mukhbiriAPI && typeof window.mukhbiriAPI.saveData==='function' "
                + "&& typeof window.mukhbiriAPI.loadData==='function' "
                + "&& typeof window.mukhbiriAPI.migrationBackupStatus==='function')", 20);

            Object created = evaluate(instrumentation, webView,
                "(async()=>{try{const a=window.Capacitor.Plugins.MukhbiriOwnerAuth;"
                + "const r=await a.createOwner({user:'Bridge Validation Owner',"
                + "password:'Bridge-Validation-Only-2026',recoveryKey:'Bridge-Recovery-Only-2026'});"
                + "if(!r||r.state!=='UNLOCKED'||r.role!=='OWNER'||r.globalOwner!=='NOT_ASSERTED')"
                + "throw new Error('validation owner session did not unlock locally');"
                + "window.__bridgeOwnerSeed='PASS';"
                + "}catch(e){window.__bridgeOwnerSeed='ERROR:'+(e&&e.stack||e);}})();'started';");
            assertEquals("started", created);
            assertEquals("PASS", awaitString(instrumentation, webView, "window.__bridgeOwnerSeed || ''", 30));

            evaluate(instrumentation, webView,
                "(async()=>{let stage='create-state';try{"
                + "const state={damageReports:[{id:'bridge-candidate-record',label:'encrypted-roundtrip'}],"
                + "dailyReports:[{id:'migration-activity',date:'2026-12-10',no:'2027/2026-057',title:'migration test'}],"
                + "dailyReportNumbers:{'2026-12-10':'2027/2026-057'},"
                + "dailyReportSequences:{'2027/2026':58,'2028/2027':1},"
                + "dailyReportReservationLedgerVersion:1,dailyReportReservationLedgerComplete:true,"
                + "dailyReportReservations:[{date:'2026-12-10',academicYear:'2027/2026',number:'2027/2026-057',status:'active'},"
                + "{date:'2026-12-09',academicYear:'2027/2026',number:'2027/2026-056',status:'deleted'}],"
                + "materialRequests:[],emailContacts:[],supplyRequests:[],exitDocuments:[],"
                + "loanDocuments:[],triFolds:[],customExperiments:[],"
                + "settings:{year:'2027/2026',academicPeriod:{academicYear:'2027/2026',startDate:'2026-07-01',endDate:'2027-06-30'}},reference:{}};"
                + "stage='acquire-shared-lock';const sharedLock=await window.Capacitor.Plugins.MukhbiriMigrationBackupLock.acquireLock();"
                + "if(!sharedLock||!sharedLock.token)throw new Error('could not acquire shared persistence lock for OwnerData seed');"
                + "const lockToken=sharedLock.token;stage='assert-shared-lock';const lockAssert=await window.Capacitor.Plugins.MukhbiriMigrationBackupLock.assertLock({token:lockToken});if(!lockAssert||lockAssert.ok!==true)throw new Error('shared lock assertion failed');"
                + "stage='lock-plugin-reserve-fence';const firstFence=await window.Capacitor.Plugins.MukhbiriMigrationBackupLock.reserveFence({token:lockToken});if(!firstFence||firstFence.ok!==true||typeof firstFence.fence!=='number')throw new Error('lock plugin reserveFence failed under shared token: '+JSON.stringify(firstFence));"
                + "stage='backup-plugin-reserve-fence';const secondFence=await window.Capacitor.Plugins.MukhbiriMigrationBackup.reserveFence({token:lockToken});if(!secondFence||secondFence.ok!==true||secondFence.fence<=firstFence.fence)throw new Error('backup plugin did not reserve a larger fence using the same shared token: '+JSON.stringify(secondFence));"
                + "stage='serialize-owner-data';const original=JSON.stringify(state);"
                + "stage='owner-data-write';await window.Capacitor.Plugins.MukhbiriOwnerData.writeEncrypted({fileType:'snapshot',fileId:'app-state-v2',data:original,lockToken});"
                + "stage='assert-lock-after-write';const postWriteLockAssert=await window.Capacitor.Plugins.MukhbiriMigrationBackupLock.assertLock({token:lockToken});if(!postWriteLockAssert||postWriteLockAssert.ok!==true)throw new Error('shared lock was lost after OwnerData write');"
                + "stage='owner-data-read';const readArgs={fileType:'snapshot',fileId:'app-state-v2',lockToken};window.__readArgsDiagnostic='keys:'+Object.keys(readArgs).join(',')+' tokenType:'+typeof readArgs.lockToken+' tokenPresent:'+Boolean(readArgs.lockToken);const initial=await window.Capacitor.Plugins.MukhbiriOwnerData.readEncrypted(readArgs);"
                + "if(!initial||initial.data!==original)throw new Error('encrypted OwnerData seed/read-back failed');"
                + "await window.Capacitor.Plugins.MukhbiriMigrationBackupLock.releaseLock({token:lockToken});"
                + "stage='released-token-fence-rejection';let staleFenceAccepted=false;try{await window.Capacitor.Plugins.MukhbiriMigrationBackupLock.reserveFence({token:lockToken});staleFenceAccepted=true;}catch(e){}if(staleFenceAccepted)throw new Error('reserveFence accepted a released shared-lock token');"
                + "const preview=await window.mukhbiriAPI.previewDailyReportLedgerMigration();"
                + "if(!preview||preview.ok!==false||preview.readOnly!==true||preview.code!=='MIGRATION_INTEGRATION_DISABLED')"
                + "throw new Error('closed migration gate did not reject preview: '+JSON.stringify(preview));"
                + "const blocked=await window.mukhbiriAPI.commitDailyReportLedgerMigration({previewId:'00000000000000000000000000000000'},true);"
                + "if(!blocked||blocked.ok!==false||blocked.migrated!==false||blocked.code!=='MIGRATION_INTEGRATION_DISABLED')"
                + "throw new Error('closed migration gate did not reject direct commit: '+JSON.stringify(blocked));"
                + "const verifyLock=await window.Capacitor.Plugins.MukhbiriMigrationBackupLock.acquireLock();"
                + "if(!verifyLock||!verifyLock.token)throw new Error('could not acquire shared lock for post-rejection OwnerData verification');"
                + "stage='owner-data-read-after-gate';const after=await window.Capacitor.Plugins.MukhbiriOwnerData.readEncrypted({fileType:'snapshot',fileId:'app-state-v2',lockToken:verifyLock.token});"
                + "await window.Capacitor.Plugins.MukhbiriMigrationBackupLock.releaseLock({token:verifyLock.token});"
                + "if(!after||after.data!==original)throw new Error('direct migration requests changed encrypted OwnerData');"
                + "stage='owner-data-status-direct';const statusLock=await window.Capacitor.Plugins.MukhbiriMigrationBackupLock.acquireLock();"
                + "if(!statusLock||!statusLock.token)throw new Error('could not acquire lock for direct OwnerData status diagnostic');"
                + "const directStatus=await window.Capacitor.Plugins.MukhbiriOwnerData.status({lockToken:statusLock.token});"
                + "await window.Capacitor.Plugins.MukhbiriMigrationBackupLock.releaseLock({token:statusLock.token});"
                + "if(!directStatus||directStatus.state!=='STAGED_DATA_PRESENT'||directStatus.integrationEnabled!==false)"
                + "throw new Error('direct OwnerData status/gate mismatch: '+JSON.stringify(directStatus));"
                + "stage='owner-data-status-wrapper-context';const wrapperLock=await window.Capacitor.Plugins.MukhbiriMigrationBackupLock.acquireLock();"
                + "if(!wrapperLock||!wrapperLock.token)throw new Error('could not acquire lock for wrapped OwnerData status diagnostic');"
                + "window.__wrapperContextDiagnostics={assertCalls:0,tokenCalls:0,tokenValue:null};const wrapperContext={getNativeToken:()=>{window.__wrapperContextDiagnostics.tokenCalls++;window.__wrapperContextDiagnostics.tokenValue=wrapperLock.token;return wrapperLock.token;},assertCurrent:async()=>{window.__wrapperContextDiagnostics.assertCalls++;const r=await window.Capacitor.Plugins.MukhbiriMigrationBackupLock.assertLock({token:wrapperLock.token});if(!r||r.ok!==true)throw new Error('wrapped status lock assertion failed');}};"
                + "const ownerStatusApi=window.mukhbiriAPI.ownerDataStatus;window.__ownerStatusEntryDiagnostics={calls:0,argCount:null,contextPresent:false,assertType:null,tokenType:null};window.mukhbiriAPI.ownerDataStatus=function(){const c=arguments[0];window.__ownerStatusEntryDiagnostics.calls++;window.__ownerStatusEntryDiagnostics.argCount=arguments.length;window.__ownerStatusEntryDiagnostics.contextPresent=c===wrapperContext;window.__ownerStatusEntryDiagnostics.assertType=typeof(c&&c.assertCurrent);window.__ownerStatusEntryDiagnostics.tokenType=typeof(c&&c.getNativeToken);return ownerStatusApi.apply(this,arguments);};const ownerStatusWithContext=await window.mukhbiriAPI.ownerDataStatus(wrapperContext);"
                + "await window.Capacitor.Plugins.MukhbiriMigrationBackupLock.releaseLock({token:wrapperLock.token});"
                + "if(!ownerStatusWithContext||ownerStatusWithContext.state!=='STAGED_DATA_PRESENT'||ownerStatusWithContext.integrationEnabled!==false)"
                + "throw new Error('OwnerData status/context gate mismatch: '+JSON.stringify(ownerStatusWithContext));"
                + "stage='owner-data-status-wrapper-auto';const ownerStatus=await window.mukhbiriAPI.ownerDataStatus();"
                + "if(!ownerStatus||ownerStatus.state!=='STAGED_DATA_PRESENT'||ownerStatus.integrationEnabled!==false)"
                + "throw new Error('OwnerData status/auto gate mismatch: '+JSON.stringify(ownerStatus));"
                + "stage='migration-backup-status';const backupStatus=await window.mukhbiriAPI.migrationBackupStatus();"
                + "if(!backupStatus||backupStatus.integrationEnabled!==false)"
                + "throw new Error('migration backup gate unexpectedly enabled');"
                + "stage='migration-lock-post-gate-probe';const lockProbe=await window.Capacitor.Plugins.MukhbiriMigrationBackup.acquireLock();"
                + "if(!lockProbe||lockProbe.ok!==true||typeof lockProbe.token!=='string')"
                + "throw new Error('migration lock remained held after fail-closed requests');"
                + "stage='migration-lock-post-gate-release';await window.Capacitor.Plugins.MukhbiriMigrationBackup.releaseLock({token:lockProbe.token});"
                + "window.__bridgePersistenceResult='ANDROID_BRIDGE_ENCRYPTED_OWNERDATA_ROUNDTRIP_PASS';"
                + "}catch(e){window.__bridgePersistenceResult='ERROR_STAGE:'+stage+' CODE:'+(e&&e.code||e&&e.errorCode||'none')+' JS_ARGS:'+(window.__readArgsDiagnostic||'not-set')+' API_ENTRY:'+JSON.stringify(window.__ownerStatusEntryDiagnostics||{})+' WRAPPER_CONTEXT:'+JSON.stringify(window.__wrapperContextDiagnostics||{})+' STATUS_PROXY_ARGS:'+JSON.stringify(window.__statusProxyDiagnostics||[])+' ERROR:'+(e&&e.stack||e);}})();'started';");

            assertEquals("ANDROID_BRIDGE_ENCRYPTED_OWNERDATA_ROUNDTRIP_PASS",
                awaitString(instrumentation, webView, "window.__bridgePersistenceResult || ''", 60));
            assertTrue("encrypted OwnerData snapshot was persisted",
                countFiles(new File(context.getFilesDir(), "mukhbiri-owner-secure-stage")) >= 1);

        } finally {
            MukhbiriOwnerSession.lock();
            instrumentation.runOnMainSync(launched::finish);
            resetValidationState(context);
        }
    }

    private static void resetValidationState(Context context) throws Exception {
        MukhbiriOwnerSession.lock();
        context.getSharedPreferences("mukhbiri_owner_auth_v1", Context.MODE_PRIVATE).edit().clear().commit();
        deleteRecursively(new File(context.getFilesDir(), "mukhbiri-owner-secure-stage"));
        KeyStore keys = KeyStore.getInstance("AndroidKeyStore");
        keys.load(null);
        if (keys.containsAlias("mukhbiri.owner.data.wrap.v1")) keys.deleteEntry("mukhbiri.owner.data.wrap.v1");
    }

    private static void deleteRecursively(File file) {
        if (!file.exists()) return;
        File[] children = file.listFiles();
        if (children != null) for (File child : children) deleteRecursively(child);
        if (!file.delete()) throw new AssertionError("could not clean isolated validation file: " + file);
    }

    private static int countFiles(File file) {
        if (!file.exists()) return 0;
        if (file.isFile()) return 1;
        int count = 0;
        File[] children = file.listFiles();
        if (children != null) for (File child : children) count += countFiles(child);
        return count;
    }

    private static void awaitWebViewPageReady(android.app.Instrumentation instrumentation,
                                               WebView webView, int timeoutSeconds) throws Exception {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(timeoutSeconds);
        AtomicReference<String> state = new AtomicReference<>("not sampled");
        while (System.nanoTime() < deadline) {
            instrumentation.runOnMainSync(() -> state.set(
                "url=" + webView.getUrl()
                + ", progress=" + webView.getProgress()
                + ", attached=" + webView.isAttachedToWindow()
                + ", visibility=" + webView.getVisibility()
                + ", windowVisibility=" + webView.getWindowVisibility()));
            String current = state.get();
            if (current.contains("url=http") && current.contains("progress=100")
                    && current.contains("attached=true")) return;
            Thread.sleep(100);
        }
        throw new AssertionError("Capacitor WebView did not finish loading before JavaScript evaluation: "
            + state.get());
    }

    private static void awaitBoolean(android.app.Instrumentation instrumentation, WebView webView,
                                     String expression, int timeoutSeconds) throws Exception {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(timeoutSeconds);
        while (System.nanoTime() < deadline) {
            Object value = evaluate(instrumentation, webView, expression);
            if (Boolean.TRUE.equals(value)) return;
            Thread.sleep(100);
        }
        throw new AssertionError("timed out waiting for WebView condition: " + expression);
    }

    private static String awaitString(android.app.Instrumentation instrumentation, WebView webView,
                                      String expression, int timeoutSeconds) throws Exception {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(timeoutSeconds);
        while (System.nanoTime() < deadline) {
            Object value = evaluate(instrumentation, webView, expression);
            if (value instanceof String && !((String) value).isEmpty()) {
                String result = (String) value;
                if (result.startsWith("ERROR:")) throw new AssertionError(result);
                return result;
            }
            Thread.sleep(100);
        }
        throw new AssertionError("timed out waiting for WebView result: " + expression);
    }

    private static Object evaluate(android.app.Instrumentation instrumentation, WebView webView,
                                   String script) throws Exception {
        AtomicReference<String> result = new AtomicReference<>();
        CountDownLatch completed = new CountDownLatch(1);
        instrumentation.runOnMainSync(() -> webView.evaluateJavascript(script, value -> {
            result.set(value);
            completed.countDown();
        }));
        boolean finished = completed.await(15, TimeUnit.SECONDS);
        AtomicReference<String> diagnostics = new AtomicReference<>("");
        instrumentation.runOnMainSync(() -> diagnostics.set(
            "url=" + webView.getUrl()
            + ", progress=" + webView.getProgress()
            + ", attached=" + webView.isAttachedToWindow()));
        assertTrue("WebView JavaScript evaluation completed within 15 seconds; "
            + diagnostics.get() + ", script="
            + script.substring(0, Math.min(script.length(), 180)), finished);
        String raw = result.get();
        return raw == null ? null : new JSONTokener(raw).nextValue();
    }
}
