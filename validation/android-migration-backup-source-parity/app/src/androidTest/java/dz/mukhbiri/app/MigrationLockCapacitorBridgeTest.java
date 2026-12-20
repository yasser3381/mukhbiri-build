package dz.mukhbiri.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import android.app.Activity;
import android.content.Intent;
import android.webkit.WebView;

import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import com.getcapacitor.BridgeActivity;

import org.json.JSONTokener;
import org.json.JSONObject;

import javax.crypto.Cipher;
import javax.crypto.SecretKey;
import org.junit.Test;
import org.junit.runner.RunWith;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.KeyStore;
import java.io.ByteArrayOutputStream;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

@RunWith(AndroidJUnit4.class)
public final class MigrationLockCapacitorBridgeTest {

    @Test
    public void oldOwnerSessionTokenIsRejectedAfterRelockButCanStillBeReleased() throws Exception {
        android.content.Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        MukhbiriOwnerSession.unlock(1);
        String oldToken = MukhbiriMigrationBackupPlugin.acquireSharedLock(context);
        assertNotNull("shared lock token acquired in first owner session", oldToken);
        DirectoryFlockLockCandidate oldLock = MukhbiriMigrationBackupPlugin.requireLock(oldToken);
        assertNotNull("active native lock handle resolves before relock", oldLock);

        MukhbiriOwnerSession.lock();
        MukhbiriOwnerSession.unlock(1);

        assertNull("token from the previous owner-session generation is stale",
            MukhbiriMigrationBackupPlugin.requireLock(oldToken));
        try {
            oldLock.assertCurrent();
            throw new AssertionError("native lock handle remained current after owner relock");
        } catch (java.io.IOException expected) {
            assertTrue(expected.getMessage().contains("owner session generation changed"));
        }
        assertTrue("stale token can still release only its own native handle",
            MukhbiriMigrationBackupPlugin.releaseSharedLock(oldToken));
        MukhbiriOwnerSession.lock();
    }

    @Test
    public void ownerDataEncryptedReadWriteAndExistsRequireTheSharedNativeFlock() throws Exception {
        android.app.Instrumentation instrumentation = InstrumentationRegistry.getInstrumentation();
        android.content.Context context = instrumentation.getTargetContext();
        MukhbiriOwnerSession.unlock(1);
        Intent intent = new Intent(context, MigrationLockBridgeTestActivity.class);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        Activity launched = instrumentation.startActivitySync(intent);
        BridgeActivity activity = (BridgeActivity) launched;
        try {
            WebView webView = activity.getBridge().getWebView();
            long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(20);
            boolean ready = false;
            while (System.nanoTime() < deadline) {
                Object value = evaluate(instrumentation, webView,
                    "Boolean(window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.MukhbiriOwnerData)");
                if (Boolean.TRUE.equals(value)) { ready = true; break; }
                Thread.sleep(100);
            }
            assertTrue("OwnerData candidate plugin is registered in the isolated Capacitor host", ready);
            String fileId = "shared-lock-" + UUID.randomUUID().toString().replace("-", "");
            String payload = "{\"lockTest\":\"encrypted-owner-data\",\"value\":17}";
            evaluate(instrumentation, webView,
                "(async()=>{try{const p=window.Capacitor.Plugins.MukhbiriOwnerData;"
                + "let rejected=0;for(const fn of ["
                + "()=>p.status(),"
                + "()=>p.writeEncrypted({fileType:'journal',fileId:'" + fileId + "',data:" + JSONObject.quote(payload) + "}),"
                + "()=>p.readEncrypted({fileType:'journal',fileId:'" + fileId + "'}),"
                + "()=>p.existsEncrypted({fileType:'journal',fileId:'" + fileId + "'})]){"
                + "try{await fn();}catch(e){if(e.code==='LOCK_REQUIRED')rejected++;else throw e;}}"
                + "if(rejected!==4)throw new Error('OwnerData status/read/write/exists did not all reject missing lock token');"
                + "const lock=window.Capacitor.Plugins.MukhbiriMigrationBackup;"
                + "const held=await lock.acquireLock();window.__ownerDataLockToken=held.token;"
                + "const status=await p.status({lockToken:held.token});"
                + "if(status.integrationEnabled!==false)throw new Error('OwnerData status unexpectedly enabled integration');"
                + "const w=await p.writeEncrypted({lockToken:held.token,fileType:'journal',fileId:'" + fileId + "',data:" + JSONObject.quote(payload) + "});"
                + "if(!w.ok)throw new Error('encrypted OwnerData write failed');"
                + "const e=await p.existsEncrypted({lockToken:held.token,fileType:'journal',fileId:'" + fileId + "'});"
                + "if(!e.exists)throw new Error('encrypted OwnerData file not found');"
                + "window.__migrationLockResult='OWNER_DATA_WRITTEN_LOCK_RETAINED';"
                + "}catch(e){window.__migrationLockResult='ERROR:'+(e&&e.stack||e);}})();'started';");
            assertEquals("OWNER_DATA_WRITTEN_LOCK_RETAINED",
                awaitResult(instrumentation, webView, 45));

            String token = (String) evaluate(instrumentation, webView, "window.__ownerDataLockToken");
            java.lang.reflect.Field heldField =
                MukhbiriMigrationBackupPlugin.class.getDeclaredField("heldLocks");
            heldField.setAccessible(true);
            @SuppressWarnings("unchecked")
            java.util.Map<String, DirectoryFlockLockCandidate> held =
                (java.util.Map<String, DirectoryFlockLockCandidate>) heldField.get(null);
            DirectoryFlockLockCandidate lock = held.get(token);
            assertNotNull("native shared lock remains held during simulated interruption", lock);

            String storageName = "journal--" + fileId + ".mke";
            String backupName = storageName + ".bak";
            synchronized (lock) {
                try (PinnedOwnerDataDirectoryCandidate directory =
                        PinnedOwnerDataDirectoryCandidate.acquire(lock, false)) {
                    byte[] original = NativeRenameNoReplace.readFileAt(
                        directory.directoryFd(), storageName, 28 * 1024 * 1024);
                    String corruptTemp = storageName + ".interrupted-" + UUID.randomUUID().toString().replace("-", "");
                    try {
                        int[] backupStatus = NativeRenameNoReplace.createAndSyncTracked(
                            directory.directoryFd(), backupName, original);
                        assertNotNull("durable backup creation returned status", backupStatus);
                        assertEquals("backup file fsync succeeded", 0, backupStatus[0]);
                        assertEquals("backup file close succeeded", 0, backupStatus[1]);
                        assertEquals("backup file was created", 1, backupStatus[2]);
                        assertEquals("backup directory fsync succeeded", 0,
                            NativeRenameNoReplace.syncDirectory(directory.directoryFd()));

                        byte[] corrupt = "{\"interrupted\":true}".getBytes(StandardCharsets.UTF_8);
                        int[] corruptStatus = NativeRenameNoReplace.createAndSyncTracked(
                            directory.directoryFd(), corruptTemp, corrupt);
                        assertNotNull("interrupted replacement temp returned status", corruptStatus);
                        assertEquals("replacement temp fsync succeeded", 0, corruptStatus[0]);
                        assertEquals("replacement temp close succeeded", 0, corruptStatus[1]);
                        assertEquals("replacement temp was created", 1, corruptStatus[2]);
                        assertEquals("simulated interrupted replacement rename succeeded", 0,
                            NativeRenameNoReplace.renameAtReplace(directory.directoryFd(), corruptTemp, storageName));
                        assertEquals("interrupted replacement directory fsync succeeded", 0,
                            NativeRenameNoReplace.syncDirectory(directory.directoryFd()));
                        java.util.Arrays.fill(corrupt, (byte) 0);
                    } finally {
                        java.util.Arrays.fill(original, (byte) 0);
                    }
                }
            }

            evaluate(instrumentation, webView, "window.__migrationLockResult='';");
            evaluate(instrumentation, webView,
                "(async()=>{try{const p=window.Capacitor.Plugins.MukhbiriOwnerData;"
                + "const token=window.__ownerDataLockToken;"
                + "const r=await p.readEncrypted({lockToken:token,fileType:'journal',fileId:'" + fileId + "'});"
                + "if(r.data!==" + JSONObject.quote(payload) + ")throw new Error('Capacitor read did not recover and decrypt the previous generation');"
                + "const e=await p.existsEncrypted({lockToken:token,fileType:'journal',fileId:'" + fileId + "'});"
                + "if(!e.exists)throw new Error('recovered OwnerData file is not present');"
                + "window.__migrationLockResult='OWNER_DATA_CAPACITOR_BAK_RECOVERY_PASS';"
                + "}catch(e){window.__migrationLockResult='ERROR:'+(e&&e.stack||e);}})();'started';");
            assertEquals("OWNER_DATA_CAPACITOR_BAK_RECOVERY_PASS",
                awaitResult(instrumentation, webView, 45));

            synchronized (lock) {
                try (PinnedOwnerDataDirectoryCandidate directory =
                        PinnedOwnerDataDirectoryCandidate.acquire(lock, false)) {
                    String[] names = NativeRenameNoReplace.listDirectory(directory.directoryFd());
                    assertNotNull("OwnerData directory listing is available after recovery", names);
                    assertTrue("recovery removed the consumed .bak file",
                        !java.util.Arrays.asList(names).contains(backupName));
                    byte[] recovered = NativeRenameNoReplace.readFileAt(
                        directory.directoryFd(), storageName, 28 * 1024 * 1024);
                    try {
                        // The plugin's successful decrypt/read above proves the recovered envelope
                        // is authentic; this check confirms the stored file is non-empty.
                        assertTrue("recovered encrypted envelope is non-empty", recovered.length > 0);
                    } finally {
                        java.util.Arrays.fill(recovered, (byte) 0);
                    }
                }
            }

            evaluate(instrumentation, webView, "window.__migrationLockResult='';");
            evaluate(instrumentation, webView,
                "(async()=>{try{const token=window.__ownerDataLockToken;"
                + "await window.Capacitor.Plugins.MukhbiriMigrationBackup.releaseLock({token});"
                + "let staleRejected=false;try{await window.Capacitor.Plugins.MukhbiriOwnerData.readEncrypted({lockToken:token,fileType:'journal',fileId:'" + fileId + "'});}"
                + "catch(e){staleRejected=e.code==='LOCK_REQUIRED';}"
                + "if(!staleRejected)throw new Error('stale lock token was accepted after release');"
                + "window.__migrationLockResult='OWNER_DATA_CAPACITOR_BAK_RECOVERY_AND_STALE_TOKEN_PASS';"
                + "}catch(e){window.__migrationLockResult='ERROR:'+(e&&e.stack||e);}})();'started';");
            assertEquals("OWNER_DATA_CAPACITOR_BAK_RECOVERY_AND_STALE_TOKEN_PASS",
                awaitResult(instrumentation, webView, 30));
        } finally {
            MukhbiriOwnerSession.lock();
            instrumentation.runOnMainSync(launched::finish);
        }
    }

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
            activity.getBridge().addWebViewListener(new com.getcapacitor.WebViewListener() {
                @Override public void onPageStarted(WebView view) {
                    android.util.Log.i("MigrationLockBridgeTest", "WEBVIEW_PAGE_STARTED url=" + view.getUrl());
                }
                @Override public void onPageLoaded(WebView view) {
                    android.util.Log.i("MigrationLockBridgeTest", "WEBVIEW_PAGE_LOADED url=" + view.getUrl()
                        + " progress=" + view.getProgress() + " title=" + view.getTitle());
                }
                @Override public void onReceivedError(WebView view) {
                    android.util.Log.e("MigrationLockBridgeTest", "WEBVIEW_RESOURCE_ERROR url=" + view.getUrl());
                }
                @Override public void onReceivedHttpError(WebView view) {
                    android.util.Log.e("MigrationLockBridgeTest", "WEBVIEW_HTTP_ERROR url=" + view.getUrl());
                }
                @Override public boolean onRenderProcessGone(WebView view, android.webkit.RenderProcessGoneDetail detail) {
                    android.util.Log.e("MigrationLockBridgeTest", "WEBVIEW_RENDER_PROCESS_GONE crashed=" + detail.didCrash()
                        + " url=" + view.getUrl());
                    return false;
                }
            });
            assertNotNull("Native Capacitor plugin is registered in Bridge",
                activity.getBridge().getPlugin("MukhbiriMigrationBackup"));
            WebView webView = activity.getBridge().getWebView();
            assertNotNull("Capacitor WebView is available", webView);
            boolean bridgeReady = false;
            long readyDeadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(20);
            while (System.nanoTime() < readyDeadline) {
                Object value = evaluate(instrumentation, webView,
                        "Boolean(window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.MukhbiriMigrationBackup)");
                if (Boolean.TRUE.equals(value)) {
                    bridgeReady = true;
                    break;
                }
                Thread.sleep(100);
            }
            assertTrue("Capacitor JS bridge and registered native plugin become available", bridgeReady);

            evaluate(instrumentation, webView,
                    "(async()=>{try{const p=window.Capacitor.Plugins.MukhbiriMigrationBackup;"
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

            // Exercise the registered Capacitor backup plugin end-to-end: it must
            // publish a completed bundle, restore the original envelope, and classify
            // the artifact as restorable while using the exact same native lock token.
            String operationId = UUID.randomUUID().toString().replace("-", "");
            String envelope = createValidEnvelope(operationId);
            evaluate(instrumentation, webView, "window.__migrationLockResult='';");
            evaluate(instrumentation, webView,
                    "(async()=>{try{const b=window.Capacitor.Plugins.MukhbiriMigrationBackup;"
                    + "const token=window.__migrationLockToken;"
                    + "const w=await b.write({lockToken:token,data:" + JSONObject.quote(envelope) + "});"
                    + "if(!w.ok||!w.verified||w.publication!=='renameat2-noreplace+file-fsync+directory-fsync+read-back')throw new Error('write did not publish and verify durable backup: '+JSON.stringify(w));"
                    + "const r=await b.read({lockToken:token,operationId:'" + operationId + "'});"
                    + "if(r.data!==" + JSONObject.quote(envelope) + ")throw new Error('read did not return the exact validated envelope');"
                    + "const s=await b.status({lockToken:token});"
                    + "if(s.state!=='BACKUPS_PRESENT'||s.integrationEnabled!==false)throw new Error('status did not classify the bundle safely');"
                    + "window.__migrationLockResult='BUNDLE_CAPACITOR_WRITE_READ_STATUS_PASS:'+s.state;"
                    + "}catch(e){window.__migrationLockResult='ERROR:'+String(e);}})();'started';");
            Object bundleResult = awaitResult(instrumentation, webView, 30);
            assertEquals("BUNDLE_CAPACITOR_WRITE_READ_STATUS_PASS:BACKUPS_PRESENT", bundleResult);

            java.lang.reflect.Field heldField =
                    MukhbiriMigrationBackupPlugin.class.getDeclaredField("heldLocks");
            heldField.setAccessible(true);
            @SuppressWarnings("unchecked")
            java.util.Map<String, DirectoryFlockLockCandidate> held =
                    (java.util.Map<String, DirectoryFlockLockCandidate>) heldField.get(null);
            DirectoryFlockLockCandidate lock = held.get(
                    (String) evaluate(instrumentation, webView, "window.__migrationLockToken"));
            assertNotNull("native lock handle remains registered", lock);

            // A pre-bundle .mgbak artifact remains readable through descriptor-relative
            // no-follow IO, while a valid .bundle remains the preferred format.
            String legacyOperationId = UUID.randomUUID().toString().replace("-", "");
            String legacyEnvelope = createValidEnvelope(legacyOperationId);
            byte[] legacyStored = encryptLegacyEnvelope(legacyEnvelope, legacyOperationId);
            try {
                int[] created = NativeRenameNoReplace.createAndSyncTracked(
                    lock.directoryFd(),
                    "daily-report-migration-" + legacyOperationId + ".mgbak",
                    legacyStored);
                assertNotNull("legacy artifact create status", created);
                assertEquals(3, created.length);
                assertEquals("legacy artifact file fsync succeeded", 0, created[0]);
                assertEquals("legacy artifact descriptor close succeeded", 0, created[1]);
                assertEquals("legacy artifact was created", 1, created[2]);
            } finally {
                java.util.Arrays.fill(legacyStored, (byte) 0);
            }
            evaluate(instrumentation, webView, "window.__migrationLockResult='';");
            evaluate(instrumentation, webView,
                    "(async()=>{try{const b=window.Capacitor.Plugins.MukhbiriMigrationBackup;"
                    + "const r=await b.read({lockToken:window.__migrationLockToken,operationId:'"
                    + legacyOperationId + "'});"
                    + "if(r.data!==" + JSONObject.quote(legacyEnvelope) + ")throw new Error('legacy .mgbak read changed the envelope');"
                    + "window.__migrationLockResult='LEGACY_MGBAK_READ_PASS';"
                    + "}catch(e){window.__migrationLockResult='ERROR:'+String(e);}})();'started';");
            assertEquals("LEGACY_MGBAK_READ_PASS", awaitResult(instrumentation, webView, 20));

            // A release from the separate lock plugin must wait while a backup critical
            // section owns the same monitor; it must not close the pinned directory early.
            MukhbiriOwnerSession.lock();
            synchronized (lock) {
                evaluate(instrumentation, webView, "window.__migrationLockResult='';");
                evaluate(instrumentation, webView,
                        "(async()=>{try{const p=window.Capacitor.Plugins.MukhbiriMigrationBackup;"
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


    @Test
    public void persistenceFacadeUsesRegisteredNativeFlockForSaveLoadImportAndConflictResolution() throws Exception {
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
            boolean ready = false;
            long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(20);
            while (System.nanoTime() < deadline) {
                Object value = evaluate(instrumentation, webView,
                    "Boolean(window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.MukhbiriMigrationBackup"
                    + " && window.MukhbiriLanSyncV2Persistence && window.MukhbiriLanSyncV2Journal"
                    + " && window.MukhbiriAndroidMigrationLockProvider && window.MukhbiriLanSyncAndroidBootstrap)");
                if (Boolean.TRUE.equals(value)) { ready = true; break; }
                Thread.sleep(100);
            }
            Object diagnostics = evaluate(instrumentation, webView,
                "JSON.stringify({url:location.href,capacitor:!!window.Capacitor,plugin:!!(window.Capacitor&&window.Capacitor.Plugins&&window.Capacitor.Plugins.MukhbiriMigrationBackup),sha:typeof window.MukhbiriSha256,core:typeof window.MukhbiriLanSyncV2Core,journal:typeof window.MukhbiriLanSyncV2Journal,persistence:typeof window.MukhbiriLanSyncV2Persistence,lockProvider:typeof window.MukhbiriAndroidMigrationLockProvider,bootstrap:typeof window.MukhbiriLanSyncAndroidBootstrap,errors:window.__assetErrors||[],scripts:Array.from(document.scripts).map(s=>s.src)})");
            assertTrue("WebView loads the real persistence facade and registered native lock plugin; diagnostics=" + diagnostics, ready);

            evaluate(instrumentation, webView, "window.__migrationLockResult='';");
            evaluate(instrumentation, webView,
                "                (async()=>{\n" +
                "                  try {\n" +
                "                    const nativeLock = window.Capacitor.Plugins.MukhbiriMigrationBackup;\n" +
                "                    const nativeOwnerData = window.Capacitor.Plugins.MukhbiriOwnerData;\n" +
                "                    const baseLockProvider = window.MukhbiriAndroidMigrationLockProvider.createAndroidMigrationLockProvider(nativeLock);\n" +
                "                    let activeNativeToken = null;\n" +
                "                    const lockProvider = { async acquire() {\n" +
                "                      const handle = await baseLockProvider.acquire();\n" +
                "                      activeNativeToken = handle.getNativeToken();\n" +
                "                      return { getNativeToken(){ return handle.getNativeToken(); },\n" +
                "                        async assertCurrent(){ await handle.assertCurrent(); },\n" +
                "                        async close(){ await handle.close(); activeNativeToken = null; } };\n" +
                "                    }};\n" +
                "                    const ioTokens = [];\n" +
                "                    const ownerData = {\n" +
                "                      async ownerDataExists(fileType,fileId,context) {\n" +
                "                        await context.assertCurrent(); const token=context.getNativeToken();\n" +
                "                        if(token!==activeNativeToken) throw new Error('OwnerData exists lock mismatch');\n" +
                "                        ioTokens.push(token); const result=await nativeOwnerData.existsEncrypted({lockToken:token,fileType,fileId});\n" +
                "                        await context.assertCurrent(); return result.exists===true;\n" +
                "                      },\n" +
                "                      async ownerDataRead(fileType,fileId,context) {\n" +
                "                        await context.assertCurrent(); const token=context.getNativeToken();\n" +
                "                        if(token!==activeNativeToken) throw new Error('OwnerData read lock mismatch');\n" +
                "                        ioTokens.push(token); const result=await nativeOwnerData.readEncrypted({lockToken:token,fileType,fileId});\n" +
                "                        await context.assertCurrent(); return result;\n" +
                "                      },\n" +
                "                      async ownerDataWrite(fileType,fileId,data,context) {\n" +
                "                        await context.assertCurrent(); const token=context.getNativeToken();\n" +
                "                        if(token!==activeNativeToken) throw new Error('OwnerData write lock mismatch');\n" +
                "                        ioTokens.push(token); const result=await nativeOwnerData.writeEncrypted({lockToken:token,fileType,fileId,data});\n" +
                "                        await context.assertCurrent(); return result;\n" +
                "                      }\n" +
                "                    };\n" +
                "                    const journalStorage = window.MukhbiriLanSyncAndroidStorage.createAndroidJournalStorage(ownerData);\n" +
                "                    const journal = window.MukhbiriLanSyncV2Journal.createJournalStore({\n" +
                "                      deviceId:'device_WEBVIEW01', storage:journalStorage,\n" +
                "                      now:()=>new Date('2026-12-17T00:00:00.000Z')\n" +
                "                    });\n" +
                "                    const snapshotStorage = window.MukhbiriLanSyncAndroidSnapshotStorage.createAndroidSnapshotStorage(ownerData);\n" +
                "                    let unlockedIoRejected=false;\n" +
                "                    let unlockedIoFailure='resolved';\n" +
                "                    try { await journalStorage.read(); } catch(error) { unlockedIoFailure=String(error && error.code)+':'+String(error && error.message); unlockedIoRejected=error.code==='OWNER_DATA_LOCK_REQUIRED'; }\n" +
                "                    if(!unlockedIoRejected) throw new Error('journal adapter unlocked-IO guard mismatch: '+unlockedIoFailure+'; read='+String(journalStorage.read).slice(0,700)+'; adapter='+typeof window.MukhbiriLanSyncAndroidStorage);\n" +
                "                    const emptyState = {\n" +
                "                      damageReports:[], materialRequests:[], emailContacts:[], supplyRequests:[],\n" +
                "                      exitDocuments:[], loanDocuments:[], triFolds:[], customExperiments:[],\n" +
                "                      dailyReports:[], inventory:{materials:{}}, settings:{}, reference:{}\n" +
                "                    };\n" +
                "                    const persistence = window.MukhbiriLanSyncV2Persistence.createPersistence({\n" +
                "                      journal, snapshotStorage, emptyState, lockProvider,\n" +
                "                      lockContextTargets:[journalStorage,snapshotStorage]\n" +
                "                    });\n" +
                "                    const initialState = Object.assign({}, emptyState, {\n" +
                "                      damageReports:[{id:'conflict-webview-1',label:'local'}]\n" +
                "                    });\n" +
                "                    const bootstrapRecovery = window.MukhbiriDataRecovery;\n" +
                "                    if(!bootstrapRecovery || typeof bootstrapRecovery.classify!=='function' || typeof bootstrapRecovery.parseState!=='function') throw new Error('actual Android data recovery module is unavailable');\n" +
                "                    let bootstrapLocalState=null;\n" +
                "                    const bootstrapped = await window.MukhbiriLanSyncAndroidBootstrap.bootstrap({\n" +
                "                      persistence, recovery:bootstrapRecovery, localText:JSON.stringify(initialState), legacyText:null,\n" +
                "                      writeLocalState(text){ bootstrapLocalState=text; }\n" +
                "                    });\n" +
                "                    if(!bootstrapped.seeded || bootstrapped.source!=='coordinator' || typeof bootstrapped.reload!=='boolean') throw new Error('Android bootstrap did not seed through the persistence facade');\n" +
                "                    if(bootstrapLocalState!==null && JSON.parse(bootstrapLocalState).damageReports[0].label!=='local') throw new Error('bootstrap local reconciliation mismatch');\n" +
                "                    const loaded = JSON.parse(await persistence.load());\n" +
                "                    if (loaded.damageReports[0].label !== 'local') throw new Error('persistence load mismatch');\n" +
                "                    const exported = await persistence.exportEnvelope();\n" +
                "                    if (!exported || !Array.isArray(exported.operations) || exported.operations.length !== 1) {\n" +
                "                      throw new Error('persistence export did not contain the committed operation');\n" +
                "                    }\n" +
                "\n" +
                "                    let remoteJournalValue = null;\n" +
                "                    const remoteBacking = { async read(){ return remoteJournalValue; }, async writeAtomic(next){ remoteJournalValue = next; } };\n" +
                "                    const remoteJournal = window.MukhbiriLanSyncV2Journal.createJournalStore({\n" +
                "                      deviceId:'device_REMOTE01', storage:remoteBacking,\n" +
                "                      now:()=>new Date('2026-12-17T00:00:01.000Z')\n" +
                "                    });\n" +
                "                    await remoteJournal.open();\n" +
                "                    await remoteJournal.appendBatch([{\n" +
                "                      entityType:'damageReport', entityId:'conflict-webview-1',\n" +
                "                      action:'upsert', record:{id:'conflict-webview-1',label:'remote'}\n" +
                "                    }]);\n" +
                "                    const remoteEnvelope = remoteJournal.exportEnvelope();\n" +
                "                    const imported = await persistence.importEnvelope(remoteEnvelope);\n" +
                "                    if (!imported || imported.ok !== false || imported.reason !== 'CONFLICTS_REQUIRE_RESOLUTION') {\n" +
                "                      throw new Error('persistence import did not report the expected concurrent conflict');\n" +
                "                    }\n" +
                "                    const resolved = await persistence.resolveConflict({\n" +
                "                      entityType:'damageReport', entityId:'conflict-webview-1',\n" +
                "                      action:'upsert', record:{id:'conflict-webview-1',label:'resolved'}\n" +
                "                    });\n" +
                "                    if (!resolved || resolved.ok !== true) throw new Error('persistence conflict resolution failed');\n" +
                "                    const finalState = JSON.parse(await persistence.load());\n" +
                "                    if (finalState.damageReports[0].label !== 'resolved') {\n" +
                "                      throw new Error('resolved state was not durably replayed');\n" +
                "                    }\n" +
                "                    if(ioTokens.length<10 || !ioTokens.every(token=>typeof token==='string' && token.length>=16)) throw new Error('OwnerData encrypted IO did not use native lock tokens');\n" +
                "\n" +
                "                    // Reuse one live native handle for a backup status call, exactly as\n" +
                "                    // the migration transaction's lockContext adapter must do.\n" +
                "                    const sharedLock = await lockProvider.acquire();\n" +
                "                    try {\n" +
                "                      await sharedLock.assertCurrent();\n" +
                "                      const status = await window.Capacitor.Plugins.MukhbiriMigrationBackup.status({\n" +
                "                        lockToken:sharedLock.getNativeToken()\n" +
                "                      });\n" +
                "                      if (status.integrationEnabled !== false) throw new Error('migration gate was unexpectedly enabled');\n" +
                "                      await sharedLock.assertCurrent();\n" +
                "                    } finally {\n" +
                "                      await sharedLock.close();\n" +
                "                    }\n" +
                "                    window.__migrationLockResult = 'PERSISTENCE_NATIVE_FLOCK_SAVE_LOAD_EXPORT_IMPORT_CONFLICT_RESOLVE_PASS';\n" +
                "                  } catch (error) {\n" +
                "                    window.__migrationLockResult = 'ERROR:' + (error && error.stack || error);\n" +
                "                  }\n" +
                "                })();\n" +
                "                'started';\n");
            Object result = awaitResult(instrumentation, webView, 45);
            assertEquals("PERSISTENCE_NATIVE_FLOCK_SAVE_LOAD_EXPORT_IMPORT_CONFLICT_RESOLVE_PASS", result);

            java.lang.reflect.Field heldField =
                MukhbiriMigrationBackupPlugin.class.getDeclaredField("heldLocks");
            heldField.setAccessible(true);
            @SuppressWarnings("unchecked")
            java.util.Map<String, DirectoryFlockLockCandidate> held =
                (java.util.Map<String, DirectoryFlockLockCandidate>) heldField.get(null);
            assertTrue("all WebView persistence and backup lock handles were released", held.isEmpty());
        } finally {
            MukhbiriOwnerSession.lock();
            instrumentation.runOnMainSync(launched::finish);
        }
    }

    private static String createValidEnvelope(String operationId) throws Exception {
        String sourceText = new JSONObject()
            .put("settings", new JSONObject())
            .put("reference", new JSONObject())
            .toString();
        byte[] sourceBytes = sourceText.getBytes(StandardCharsets.UTF_8);
        String sourceSha = hex(MessageDigest.getInstance("SHA-256").digest(sourceBytes));
        String createdAt = "2026-12-17T00:00:00.000Z";
        JSONObject unsigned = new JSONObject();
        unsigned.put("app", "mukhbiri");
        unsigned.put("format", "mukhbiri-daily-report-migration-backup");
        unsigned.put("version", 1);
        unsigned.put("operationId", operationId);
        unsigned.put("createdAt", createdAt);
        unsigned.put("sourceEncoding", "utf-8");
        unsigned.put("sourceBytes", sourceBytes.length);
        unsigned.put("sourceSha256", sourceSha);
        unsigned.put("sourceText", sourceText);
        String envelopeSha = hex(MessageDigest.getInstance("SHA-256")
            .digest(unsigned.toString().getBytes(StandardCharsets.UTF_8)));
        unsigned.put("envelopeSha256", envelopeSha);
        java.util.Arrays.fill(sourceBytes, (byte) 0);
        return unsigned.toString();
    }

    private static byte[] encryptLegacyEnvelope(String envelope, String operationId) throws Exception {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        SecretKey key = (SecretKey) store.getKey(
            "mukhbiri.daily-report.migration-backup.v1", null);
        if (key == null) throw new AssertionError("backup Keystore key was not created");
        byte[] plain = envelope.getBytes(StandardCharsets.UTF_8);
        byte[] iv = null;
        byte[] ciphertext = null;
        try {
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, key);
            iv = cipher.getIV();
            cipher.updateAAD(("dz.mukhbiri.app|migration-backup|v1|" + operationId)
                .getBytes(StandardCharsets.UTF_8));
            ciphertext = cipher.doFinal(plain);
            ByteArrayOutputStream output = new ByteArrayOutputStream();
            output.write("MUKHBIRI-MIGRATION-BACKUP".getBytes(StandardCharsets.US_ASCII));
            output.write(1);
            output.write(hexToBytes(operationId));
            output.write(iv);
            output.write(ciphertext);
            return output.toByteArray();
        } finally {
            java.util.Arrays.fill(plain, (byte) 0);
            if (iv != null) java.util.Arrays.fill(iv, (byte) 0);
            if (ciphertext != null) java.util.Arrays.fill(ciphertext, (byte) 0);
        }
    }

    private static byte[] hexToBytes(String value) {
        byte[] out = new byte[value.length() / 2];
        for (int i = 0; i < out.length; i++) {
            out[i] = (byte) Integer.parseInt(value.substring(i * 2, i * 2 + 2), 16);
        }
        return out;
    }

    private static String hex(byte[] bytes) {
        StringBuilder value = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) value.append(String.format(java.util.Locale.ROOT, "%02x", b & 0xff));
        return value.toString();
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
        if (!completed.await(5, TimeUnit.SECONDS)) {
            throw new AssertionError("WebView JavaScript evaluation timed out"
                + " url=" + webView.getUrl()
                + " progress=" + webView.getProgress()
                + " title=" + webView.getTitle()
                + " callbackCompleted=" + completed.getCount());
        }
        String raw = result.get();
        return raw == null ? null : new JSONTokener(raw).nextValue();
    }

    // Exercises cross-runtime envelope digest escaping with Arabic, quotes, backslash and newline.
    @Test
    public void stagedMigrationUsesOneNativeLockForBackupAndOwnerDataCommit() throws Exception {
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
            boolean ready = false;
            long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(25);
            while (System.nanoTime() < deadline) {
                Object value = evaluate(instrumentation, webView,
                    "Boolean(window.Capacitor && window.Capacitor.Plugins"
                    + " && window.Capacitor.Plugins.MukhbiriMigrationBackup"
                    + " && window.Capacitor.Plugins.MukhbiriOwnerData"
                    + " && window.MukhbiriLanSyncV2Persistence"
                    + " && window.MukhbiriLanSyncV2Journal"
                    + " && window.MukhbiriAndroidMigrationLockProvider"
                    + " && window.MukhbiriAndroidMigrationBackupAdapter"
                    + " && window.MukhbiriBackup"
                    + " && window.MukhbiriDailyReportMigrationBackup"
                    + " && window.MukhbiriDailyReportMigrationTransaction"
                    + " && window.MukhbiriDailyReportLedgerAdapter)");
                if (Boolean.TRUE.equals(value)) { ready = true; break; }
                Thread.sleep(100);
            }
            Object diagnostics = evaluate(instrumentation, webView,
                "JSON.stringify({url:location.href,ownerData:!!(window.Capacitor&&window.Capacitor.Plugins&&window.Capacitor.Plugins.MukhbiriOwnerData),backup:!!(window.Capacitor&&window.Capacitor.Plugins&&window.Capacitor.Plugins.MukhbiriMigrationBackup),persistence:typeof window.MukhbiriLanSyncV2Persistence,transaction:typeof window.MukhbiriDailyReportMigrationTransaction,backupAdapter:typeof window.MukhbiriAndroidMigrationBackupAdapter,backupCore:typeof window.MukhbiriBackup,backupEnvelope:typeof window.MukhbiriDailyReportMigrationBackup,errors:window.__assetErrors||[],scripts:Array.from(document.scripts).map(s=>s.src)})");
            assertTrue("WebView loads the staged migration facade and both registered native plugins; diagnostics=" + diagnostics, ready);

            evaluate(instrumentation, webView, "window.__migrationLockResult='';");
            String script = String.join("\n",
                "(async()=>{",
                " try {",
                "  const nativeOwnerData=window.Capacitor.Plugins.MukhbiriOwnerData;",
                "  const nativeBackup=window.Capacitor.Plugins.MukhbiriMigrationBackup;",
                "  const nonce=Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');",
                "  const backupTokens=[];",
                "  const ownerDataTokens=[];",
                "  let activeNativeToken=null;",
                "  const backupPlugin={",
                "   async acquireLock(){return nativeBackup.acquireLock();},",
                "   async assertLock(input){return nativeBackup.assertLock(input);},",
                "   async reserveFence(input){return nativeBackup.reserveFence(input);},",
                "   async releaseLock(input){return nativeBackup.releaseLock(input);},",
                "   async write(input){backupTokens.push(input.lockToken);if(input.lockToken!==activeNativeToken)throw new Error('backup write did not reuse the active native lock');return nativeBackup.write(input);},",
                "   async read(input){backupTokens.push(input.lockToken);if(input.lockToken!==activeNativeToken)throw new Error('backup read did not reuse the active native lock');return nativeBackup.read(input);}",
                "  };",
                "  const baseLockProvider=window.MukhbiriAndroidMigrationLockProvider.createAndroidMigrationLockProvider(backupPlugin);",
                "  const lockProvider={async acquire(){",
                "   if(activeNativeToken!==null)throw new Error('nested native migration lock acquisition');",
                "   const handle=await baseLockProvider.acquire();",
                "   const token=handle.getNativeToken();",
                "   activeNativeToken=token;",
                "   return {getNativeToken(){return handle.getNativeToken();},async assertCurrent(){await handle.assertCurrent();},async reserveFence(){return handle.reserveFence();},async close(){await handle.close();if(activeNativeToken===token)activeNativeToken=null;}};",
                "  }};",
                "  function mappedFileId(fileType,fileId){if(fileType==='journal')return 'migration-journal-'+nonce;if(fileType==='snapshot')return 'migration-snapshot-'+nonce;return fileId;}",
                "  async function checkedToken(lockContext){",
                "   if(!lockContext||typeof lockContext.assertCurrent!=='function'||typeof lockContext.getNativeToken!=='function')throw new Error('OwnerData IO did not receive the active lock context');",
                "   await lockContext.assertCurrent();",
                "   const token=lockContext.getNativeToken();",
                "   if(token!==activeNativeToken)throw new Error('OwnerData IO used a different native lock token');",
                "   ownerDataTokens.push(token);",
                "   return token;",
                "  }",
                "  const ownerData={",
                "   async ownerDataExists(fileType,fileId,lockContext){const token=await checkedToken(lockContext);const result=await nativeOwnerData.existsEncrypted({lockToken:token,fileType,fileId:mappedFileId(fileType,fileId)});await lockContext.assertCurrent();return result.exists===true;},",
                "   async ownerDataRead(fileType,fileId,lockContext){const token=await checkedToken(lockContext);const result=await nativeOwnerData.readEncrypted({lockToken:token,fileType,fileId:mappedFileId(fileType,fileId)});await lockContext.assertCurrent();return result;},",
                "   async ownerDataWrite(fileType,fileId,data,lockContext){const token=await checkedToken(lockContext);const result=await nativeOwnerData.writeEncrypted({lockToken:token,fileType,fileId:mappedFileId(fileType,fileId),data});await lockContext.assertCurrent();return result;}",
                "  };",
                "  const journalStorage=window.MukhbiriLanSyncAndroidStorage.createAndroidJournalStorage(ownerData);",
                "  const journal=window.MukhbiriLanSyncV2Journal.createJournalStore({deviceId:'device_MIGRATE01',storage:journalStorage,now:()=>new Date('2026-12-20T00:00:00.000Z')});",
                "  const snapshotStorage=window.MukhbiriLanSyncAndroidSnapshotStorage.createAndroidSnapshotStorage(ownerData);",
                "  const migrationBackup=window.MukhbiriAndroidMigrationBackupAdapter.createAndroidMigrationBackupAdapter(backupPlugin);",
                "  const emptyState={damageReports:[],materialRequests:[],emailContacts:[],supplyRequests:[],exitDocuments:[],loanDocuments:[],triFolds:[],customExperiments:[],dailyReports:[],inventory:{materials:{}},settings:{},reference:{}};",
                "  const persistence=window.MukhbiriLanSyncV2Persistence.createPersistence({journal,snapshotStorage,emptyState,lockProvider,lockContextTargets:[journalStorage,snapshotStorage],migrationBackup});",
                "  const initialState=Object.assign({},emptyState,{",
                "   settings:{year:'2027/2026',academicPeriod:{academicYear:'2027/2026',startDate:'2026-07-01',endDate:'2027-06-30'}},",
                "   reference:{teachers:[]},",
                "   dailyReports:[{id:'migration-activity-a',date:'2026-12-10',no:'2027/2026-057',title:'تقرير \"أ\"\\\\مراجعة\\n'},{id:'migration-activity-b',date:'2026-12-10',no:'2027/2026-057',title:'second'}],",
                "   dailyReportNumbers:{'2026-12-10':'2027/2026-057'},",
                "   dailyReportSequences:{'2027/2026':58,'2028/2027':1},",
                "   dailyReportReservationLedgerVersion:1,",
                "   dailyReportReservationLedgerComplete:true,",
                "   dailyReportReservations:[{date:'2026-12-10',academicYear:'2027/2026',number:'2027/2026-057',status:'active'},{date:'2026-12-09',academicYear:'2027/2026',number:'2027/2026-056',status:'deleted'}],",
                "   migrationTestNonce:nonce",
                "  });",
                "  await persistence.ensureReady();",
                "  await persistence.save(JSON.stringify(initialState));",
                "  const before=JSON.parse(await persistence.load());",
                "  if(Object.prototype.hasOwnProperty.call(before,'dailyReportLedger'))throw new Error('test fixture was already migrated');",
                "  const preview=await persistence.previewDailyReportLedgerMigration();",
                "  if(!preview||preview.ready!==true||preview.readOnly!==true||typeof preview.previewId!=='string')throw new Error('staged migration preview was not read-only and ready: '+JSON.stringify(preview));",
                "  if(backupTokens.length!==0)throw new Error('preview performed backup IO before explicit confirmation');",
                "  let confirmationCode='';",
                "  try{await persistence.commitDailyReportLedgerMigration(preview,false);}catch(error){confirmationCode=error&&error.code;}",
                "  if(confirmationCode!=='MIGRATION_CONFIRMATION_REQUIRED')throw new Error('explicit confirmation was not enforced: '+confirmationCode);",
                "  const ownerStart=ownerDataTokens.length;",
                "  const backupStart=backupTokens.length;",
                "  const committed=await persistence.commitDailyReportLedgerMigration(preview,true);",
                "  const migrationOwnerTokens=ownerDataTokens.slice(ownerStart);",
                "  const migrationBackupTokens=backupTokens.slice(backupStart);",
                "  const commitToken=migrationBackupTokens[0];",
                "  const sameLock=!!commitToken&&migrationBackupTokens.every(token=>token===commitToken)&&migrationOwnerTokens.length>0&&migrationOwnerTokens.every(token=>token===commitToken);",
                "  if(!committed||committed.ok!==true||committed.code!=='DAILY_REPORT_LEDGER_MIGRATED'||committed.backupVerified!==true)throw new Error('staged migration commit did not confirm a verified backup: '+JSON.stringify(committed));",
                "  if(!sameLock)throw new Error('backup and OwnerData journal/snapshot IO did not use one identical native lock token');",
                "  if(activeNativeToken!==null)throw new Error('migration left a native lock handle active after commit');",
                "  const migrated=JSON.parse(await persistence.load());",
                "  const activities=migrated.dailyReportLedger&&migrated.dailyReportLedger.activities;",
                "  if(!migrated.dailyReportLedger||migrated.dailyReportLedger.schemaVersion!==2||!Array.isArray(activities)||activities.length!==2)throw new Error('migrated ledger aggregate is incomplete');",
                "  const first=activities.find(item=>item.id==='migration-activity-a');",
                "  const second=activities.find(item=>item.id==='migration-activity-b');",
                "  if(!first||!second||first.reservationId!==second.reservationId)throw new Error('same-date activities did not preserve their shared reservation');",
                "  const gateLock=await lockProvider.acquire();",
                "  let gate;",
                "  try{gate=await nativeBackup.status({lockToken:gateLock.getNativeToken()});}finally{await gateLock.close();}",
                "  if(!gate||gate.integrationEnabled!==false)throw new Error('test migration unexpectedly opened the native integration gate');",
                "  window.__migrationLockResult=JSON.stringify({ok:true,sameLock:true,gateClosed:true,backupCalls:migrationBackupTokens.length,ownerDataCalls:migrationOwnerTokens.length,activityCount:activities.length,generation:committed.generation});",
                " }catch(error){window.__migrationLockResult='ERROR:'+String(error&&(error.stack||error.message)||error);}",
                "})();"
            );
            evaluate(instrumentation, webView, script);
            Object value = awaitResult(instrumentation, webView, 60);
            JSONObject result = new JSONObject((String) value);
            assertTrue("staged migration committed only after verified backup", result.optBoolean("ok"));
            assertTrue("backup and OwnerData IO reused one native lock token", result.optBoolean("sameLock"));
            assertTrue("native integration gate remains closed", result.optBoolean("gateClosed"));
            assertTrue("native backup read/write path executed", result.optInt("backupCalls") >= 2);
            assertTrue("native OwnerData journal/snapshot IO executed", result.optInt("ownerDataCalls") > 0);
            assertEquals("both legacy activities are preserved in the aggregate", 2, result.optInt("activityCount"));
        } finally {
            MukhbiriOwnerSession.lock();
            instrumentation.runOnMainSync(launched::finish);
        }
    }


}
