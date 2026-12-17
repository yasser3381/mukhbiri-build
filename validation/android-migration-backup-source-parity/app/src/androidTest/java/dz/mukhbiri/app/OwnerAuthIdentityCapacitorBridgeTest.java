package dz.mukhbiri.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.webkit.WebView;

import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import com.getcapacitor.BridgeActivity;

import org.json.JSONTokener;
import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;

import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

@RunWith(AndroidJUnit4.class)
public final class OwnerAuthIdentityCapacitorBridgeTest {
    @Test
    public void exactOwnerAuthAndIdentityPluginsOperateThroughRegisteredCapacitorBridge() throws Exception {
        android.app.Instrumentation instrumentation = InstrumentationRegistry.getInstrumentation();
        Context context = instrumentation.getTargetContext();
        // The applicationId belongs only to this isolated validation APK.
        context.getSharedPreferences("mukhbiri_owner_auth_v1", Context.MODE_PRIVATE).edit().clear().commit();
        MukhbiriOwnerSession.lock();

        Intent intent = new Intent(context, MigrationLockBridgeTestActivity.class);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        Activity launched = instrumentation.startActivitySync(intent);
        assertTrue(launched instanceof BridgeActivity);
        BridgeActivity activity = (BridgeActivity) launched;
        try {
            WebView webView = activity.getBridge().getWebView();
            long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(20);
            boolean ready = false;
            while (System.nanoTime() < deadline) {
                Object value = evaluate(instrumentation, webView,
                    "Boolean(window.Capacitor && window.Capacitor.Plugins && "
                    + "window.Capacitor.Plugins.MukhbiriOwnerAuth && "
                    + "window.Capacitor.Plugins.MukhbiriOwnerIdentity)");
                if (Boolean.TRUE.equals(value)) { ready = true; break; }
                Thread.sleep(100);
            }
            assertTrue("real owner auth and identity plugins registered in Capacitor", ready);

            evaluate(instrumentation, webView,
                "(async()=>{try{const a=window.Capacitor.Plugins.MukhbiriOwnerAuth;"
                + "const i=window.Capacitor.Plugins.MukhbiriOwnerIdentity;"
                + "const before=await a.status();"
                + "if(before.configured!==false || before.globalOwner!=='NOT_ASSERTED')"
                + "throw new Error('fresh isolated auth state was not reported safely');"
                + "const created=await a.createOwner({user:'Validation Owner',"
                + "password:'Validation-Only-Password-2026',"
                + "recoveryKey:'Validation-Only-Recovery-2026'});"
                + "if(created.state!=='UNLOCKED'||created.role!=='OWNER'||created.globalOwner!=='NOT_ASSERTED')"
                + "throw new Error('native local owner creation contract mismatch');"
                + "const touched=await a.touchSession();"
                + "if(touched.state!=='UNLOCKED')throw new Error('native owner session touch failed');"
                + "const identity=await i.getOrCreate();"
                + "if(identity.platform!=='android'||identity.algorithm!=='ES256'||"
                + "typeof identity.deviceId!=='string'||typeof identity.keyThumbprint!=='string')"
                + "throw new Error('Android Keystore identity contract mismatch');"
                + "const signed=await i.signChallenge({challengeId:'validation-challenge',"
                + "nonce:'validation-nonce',deviceId:identity.deviceId});"
                + "if(signed.deviceId!==identity.deviceId||typeof signed.signature!=='string'||"
                + "signed.signature.length<80)throw new Error('device proof signature invalid');"
                + "const after=await a.status();"
                + "if(after.state!=='UNLOCKED'||after.globalOwner!=='NOT_ASSERTED')"
                + "throw new Error('auth status changed unexpectedly');"
                + "window.__ownerAuthIdentityResult='EXACT_OWNER_AUTH_IDENTITY_CAPACITOR_PASS';"
                + "}catch(e){window.__ownerAuthIdentityResult='ERROR:'+(e&&e.stack||e);}})();'started';");
            assertEquals("EXACT_OWNER_AUTH_IDENTITY_CAPACITOR_PASS",
                awaitResult(instrumentation, webView, 45));
        } finally {
            MukhbiriOwnerSession.lock();
            context.getSharedPreferences("mukhbiri_owner_auth_v1", Context.MODE_PRIVATE).edit().clear().commit();
            instrumentation.runOnMainSync(launched::finish);
        }
    }

    private static Object awaitResult(android.app.Instrumentation instrumentation, WebView webView,
                                      int timeoutSeconds) throws Exception {
        long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(timeoutSeconds);
        while (System.nanoTime() < deadline) {
            Object value = evaluate(instrumentation, webView, "window.__ownerAuthIdentityResult || ''");
            if (value instanceof String && !((String) value).isEmpty()) {
                String result = (String) value;
                if (result.startsWith("ERROR:")) throw new AssertionError(result);
                return result;
            }
            Thread.sleep(100);
        }
        throw new AssertionError("timed out waiting for owner auth/identity bridge result");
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
