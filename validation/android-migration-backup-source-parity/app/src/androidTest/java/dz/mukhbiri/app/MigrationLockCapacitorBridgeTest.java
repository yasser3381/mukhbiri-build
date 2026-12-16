package dz.mukhbiri.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

import android.app.Activity;
import android.content.Intent;
import android.webkit.WebView;

import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import com.getcapacitor.BridgeActivity;

import org.json.JSONTokener;
import org.junit.Test;
import org.junit.runner.RunWith;

import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

@RunWith(AndroidJUnit4.class)
public final class MigrationLockCapacitorBridgeTest {
    @Test
    public void registeredCapacitorPluginAcquiresAssertsAndReleasesAfterSessionExpiry() throws Exception {
        android.app.Instrumentation instrumentation = InstrumentationRegistry.getInstrumentation();
        android.content.Context context = instrumentation.getTargetContext();
        MukhbiriOwnerSession.unlock(1);

        Intent intent = new Intent(context, MigrationLockBridgeTestActivity.class);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        Activity launched = instrumentation.startActivitySync(intent);
        assertTrue("test host must be a Capacitor BridgeActivity", launched instanceof BridgeActivity);
        BridgeActivity activity = (BridgeActivity) launched;
        try {
            WebView webView = activity.getBridge().getWebView();
            assertNotNull("Capacitor WebView is available", webView);
            boolean bridgeReady = false;
            long readyDeadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(20);
            while (System.nanoTime() < readyDeadline) {
                Object value = evaluate(instrumentation, webView,
                        "Boolean(window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.MukhbiriMigrationBackupLock)");
                if (Boolean.TRUE.equals(value)) {
                    bridgeReady = true;
                    break;
                }
                Thread.sleep(100);
            }
            assertTrue("Capacitor JS bridge and registered native plugin become available", bridgeReady);

            evaluate(instrumentation, webView,
                    "(async()=>{try{const p=window.Capacitor.Plugins.MukhbiriMigrationBackupLock;"
                    + "const a=await p.acquireLock();if(!a||typeof a.token!=='string')throw new Error('missing token');"
                    + "await p.assertLock({token:a.token});window.__migrationLockToken=a.token;"
                    + "window.__migrationLockResult='ACQUIRED_AND_ASSERTED';"
                    + "}catch(e){window.__migrationLockResult='ERROR:'+String(e);}})();'started';");

            Object acquireResult = awaitResult(instrumentation, webView, 15);
            assertEquals("ACQUIRED_AND_ASSERTED", acquireResult);

            // The backup plugin must reject an unlocked status call and accept the
            // exact native lock token held by the lock plugin in this same bridge host.
            evaluate(instrumentation, webView, "window.__migrationLockResult='';");
            evaluate(instrumentation, webView,
                    "(async()=>{try{const b=window.Capacitor.Plugins.MukhbiriMigrationBackup;"
                    + "if(!b)throw new Error('backup plugin missing from shared host');"
                    + "for(const [name,invoke] of ["
                    + "['status',()=>b.status()],"
                    + "['write',()=>b.write({data:'{}'})],"
                    + "['read',()=>b.read({operationId:'0123456789abcdef0123456789abcdef'})]"
                    + "]){let rejected=false;try{await invoke();}catch(e){rejected=e.code==='LOCK_REQUIRED';}"
                    + "if(!rejected)throw new Error(name+' did not reject missing lock token');}"
                    + "const s=await b.status({lockToken:window.__migrationLockToken});"
                    + "if(s.integrationEnabled!==false)throw new Error('integration gate unexpectedly enabled');"
                    + "window.__migrationLockResult='BACKUP_ALL_APIS_REQUIRE_SHARED_LOCK:'+s.state;"
                    + "}catch(e){window.__migrationLockResult='ERROR:'+String(e);}})();'started';");
            Object backupResult = awaitResult(instrumentation, webView, 15);
            assertTrue(String.valueOf(backupResult).startsWith("BACKUP_ALL_APIS_REQUIRE_SHARED_LOCK:"));

            // A release from the separate lock plugin must wait while a backup critical
            // section owns the same monitor; it must not close the pinned directory early.
            java.lang.reflect.Field heldField =
                    MukhbiriMigrationBackupLockPlugin.class.getDeclaredField("heldLocks");
            heldField.setAccessible(true);
            @SuppressWarnings("unchecked")
            java.util.Map<String, DirectoryFlockLockCandidate> held =
                    (java.util.Map<String, DirectoryFlockLockCandidate>) heldField.get(null);
            DirectoryFlockLockCandidate lock = held.get(
                    (String) evaluate(instrumentation, webView, "window.__migrationLockToken"));
            assertNotNull("native lock handle remains registered", lock);
            MukhbiriOwnerSession.lock();
            synchronized (lock) {
                evaluate(instrumentation, webView, "window.__migrationLockResult='';");
                evaluate(instrumentation, webView,
                        "(async()=>{try{const p=window.Capacitor.Plugins.MukhbiriMigrationBackupLock;"
                        + "const r=await p.releaseLock({token:window.__migrationLockToken});"
                        + "window.__migrationLockResult=JSON.stringify(r);"
                        + "}catch(e){window.__migrationLockResult='ERROR:'+String(e);}})();'started';");
                Thread.sleep(400);
                Object pending = evaluate(instrumentation, webView, "window.__migrationLockResult || ''");
                assertEquals("release remains blocked while operation owns lock monitor", "", pending);
            }
            // Do not clear the result here: releaseLock may complete immediately after
            // the monitor is released. Clearing now could erase a successful callback
            // before awaitResult observes it.
            Object releaseResult = awaitResult(instrumentation, webView, 15);
            assertEquals("{\"released\":true}", releaseResult);
        } finally {
            MukhbiriOwnerSession.lock();
            instrumentation.runOnMainSync(launched::finish);
        }
    }

    private static Object awaitResult(android.app.Instrumentation instrumentation, WebView webView,
                                      int timeoutSeconds) throws Exception {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(timeoutSeconds);
        while (System.nanoTime() < deadline) {
            Object value = evaluate(instrumentation, webView, "window.__migrationLockResult || ''");
            if (value instanceof String && !((String) value).isEmpty()) {
                String result = (String) value;
                if (result.startsWith("ERROR:")) throw new AssertionError(result);
                return result;
            }
            Thread.sleep(100);
        }
        throw new AssertionError("timed out waiting for Capacitor lock bridge result");
    }

    private static Object evaluate(android.app.Instrumentation instrumentation, WebView webView,
                                   String script) throws Exception {
        AtomicReference<String> result = new AtomicReference<>();
        CountDownLatch completed = new CountDownLatch(1);
        instrumentation.runOnMainSync(() -> webView.evaluateJavascript(script, value -> {
            result.set(value);
            completed.countDown();
        }));
        assertTrue("WebView JavaScript evaluation completed", completed.await(5, TimeUnit.SECONDS));
        String raw = result.get();
        return raw == null ? null : new JSONTokener(raw).nextValue();
    }
}
