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
    public void bridgeStartupAndSaveLoadUseEncryptedOwnerDataUnderNativeSharedLock() throws Exception {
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

            evaluate(instrumentation, webView,
                "(async()=>{try{"
                + "const state={damageReports:[{id:'bridge-candidate-record',label:'encrypted-roundtrip'}],"
                + "dailyReports:[{id:'migration-activity',date:'2026-12-10',no:'2027/2026-057',title:'migration test'}],"
                + "dailyReportNumbers:{'2026-12-10':'2027/2026-057'},"
                + "dailyReportSequences:{'2027/2026':58,'2028/2027':1},"
                + "dailyReportReservationLedgerVersion:1,dailyReportReservationLedgerComplete:true,"
                + "dailyReportReservations:[{date:'2026-12-10',academicYear:'2027/2026',number:'2027/2026-057',status:'active'},"
                + "{date:'2026-12-09',academicYear:'2027/2026',number:'2027/2026-056',status:'deleted'}],"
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
    public void bridgeStartupAndSaveLoadUseEncryptedOwnerDataUnderNativeSharedLock() throws Exception {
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

            evaluate(instrumentation, webView,
                "(async()=>{try{"
                + "const state={damageReports:[{id:'bridge-candidate-record',label:'encrypted-roundtrip'}],"
                + "materialRequests:[],emailContacts:[],supplyRequests:[],exitDocuments:[],"
                + "loanDocuments:[],triFolds:[],customExperiments:[],settings:{},reference:{}};"
                + "const saved=await window.mukhbiriAPI.saveData(JSON.stringify(state));"
                + "if(!saved||saved.ok!==true)throw new Error('bridge save failed: '+JSON.stringify(saved)+'; startup='+String(window.__bridgeStartupError||'not recorded'));"
                + "const loaded=await window.mukhbiriAPI.loadData();"
                + "const parsed=typeof loaded==='string'?JSON.parse(loaded):loaded;"
                + "if(!parsed||!parsed.damageReports||parsed.damageReports[0].label!=='encrypted-roundtrip')"
                + "throw new Error('bridge load did not return committed encrypted state');"
                + "const preview=await window.mukhbiriAPI.previewDailyReportLedgerMigration();"
                + "if(!preview||preview.ok!==true||preview.ready!==true||preview.readOnly!==true||preview.counts.activities!==1)"
                + "throw new Error('staged migration preview failed: '+JSON.stringify(preview));"
                + "const migration=await window.mukhbiriAPI.commitDailyReportLedgerMigration(preview,true);"
                + "if(!migration||migration.ok!==true||migration.migrated!==true||migration.backupVerified!==true)"
                + "throw new Error('staged migration commit failed: '+JSON.stringify(migration));"
                + "const migratedRaw=await window.mukhbiriAPI.loadData();"
                + "const migratedState=typeof migratedRaw==='string'?JSON.parse(migratedRaw):migratedRaw;"
                + "if(!migratedState||!migratedState.dailyReportLedger||migratedState.dailyReportLedger.schemaVersion!==2"
                + "||!migratedState.dailyReportLedger.activities||migratedState.dailyReportLedger.activities[0].id!=='migration-activity')"
                + "throw new Error('committed v2 ledger failed read-back');"
                + "const ownerStatus=await window.mukhbiriAPI.ownerDataStatus();"
                + "if(!ownerStatus||ownerStatus.state!=='STAGED_DATA_PRESENT'||ownerStatus.integrationEnabled!==false)"
                + "throw new Error('OwnerData status/gate mismatch: '+JSON.stringify(ownerStatus));"
                + "const backupStatus=await window.mukhbiriAPI.migrationBackupStatus();"
                + "if(!backupStatus||backupStatus.integrationEnabled!==false)"
                + "throw new Error('migration backup gate unexpectedly enabled');"
                + "window.__bridgePersistenceResult='ANDROID_BRIDGE_ENCRYPTED_OWNERDATA_ROUNDTRIP_PASS';"
                + "}catch(e){window.__bridgePersistenceResult='ERROR:'+(e&&e.stack||e);}})();'started';");

            assertEquals("ANDROID_BRIDGE_ENCRYPTED_OWNERDATA_ROUNDTRIP_PASS",
                awaitString(instrumentation, webView, "window.__bridgePersistenceResult || ''", 60));
            assertTrue("encrypted OwnerData journal/snapshot files were persisted",
                countFiles(new File(context.getFilesDir(), "mukhbiri-owner-secure-stage")) >= 2);

            java.lang.reflect.Field heldField =
                MukhbiriMigrationBackupLockPlugin.class.getDeclaredField("heldLocks");
            heldField.setAccessible(true);
            @SuppressWarnings("unchecked")
            java.util.Map<String, DirectoryFlockLockCandidate> held =
                (java.util.Map<String, DirectoryFlockLockCandidate>) heldField.get(null);
            assertTrue("bridge released every native flock handle", held.isEmpty());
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
