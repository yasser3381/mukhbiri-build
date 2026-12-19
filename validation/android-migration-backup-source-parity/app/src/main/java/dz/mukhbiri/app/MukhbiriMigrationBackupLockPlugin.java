package dz.mukhbiri.app;

import android.content.Context;
import android.util.Log;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.IOException;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;

/** Single process-wide owner for the Android migration and OwnerData directory flock. */
@CapacitorPlugin(name = "MukhbiriMigrationBackupLock")
public final class MukhbiriMigrationBackupLockPlugin extends Plugin {
    private static final String ROOT = "mukhbiri-migration-backups";
    private static final Map<String, DirectoryFlockLockCandidate> heldLocks = new HashMap<>();
    private boolean destroyed;

    static String acquireSharedLock(Context context) throws IOException {
        File directory = new File(context.getFilesDir(), ROOT);
        if (!directory.exists() && !directory.mkdirs()) {
            throw new IOException("unable to create private migration backup directory");
        }
        DirectoryFlockLockCandidate lock = DirectoryFlockLockCandidate.acquire(directory);
        String token = UUID.randomUUID().toString().replace("-", "");
        try {
            synchronized (heldLocks) { heldLocks.put(token, lock); }
            return token;
        } catch (RuntimeException error) {
            try { lock.close(); } catch (Exception closeError) { error.addSuppressed(closeError); }
            throw error;
        }
    }

    static DirectoryFlockLockCandidate requireLock(String token) {
        if (token == null || !token.matches("[a-f0-9]{32}")) return null;
        DirectoryFlockLockCandidate lock;
        synchronized (heldLocks) { lock = heldLocks.get(token); }
        if (lock == null) return null;
        try { lock.assertCurrent(); return lock; }
        catch (IOException error) { return null; }
    }

    static void assertSharedLock(String token) throws IOException {
        DirectoryFlockLockCandidate lock = requireLock(token);
        if (lock == null) throw new IOException("shared migration lock is absent or stale");
        synchronized (lock) { lock.assertCurrent(); }
    }

    static boolean releaseSharedLock(String token) throws IOException {
        DirectoryFlockLockCandidate lock;
        synchronized (heldLocks) { lock = heldLocks.remove(token); }
        if (lock == null) return false;
        synchronized (lock) { lock.close(); }
        return true;
    }

    @PluginMethod
    public void acquireLock(PluginCall call) {
        if (!requireOwner(call)) return;
        try {
            synchronized (heldLocks) {
                if (destroyed) throw new IOException("plugin is being destroyed");
            }
            String token = acquireSharedLock(getContext());
            JSObject result = new JSObject();
            result.put("token", token);
            result.put("locked", true);
            call.resolve(result);
        } catch (Exception error) {
            call.reject("تعذّر الحصول على قفل عمليات النسخ والترحيل.");
        }
    }

    @PluginMethod
    public void assertLock(PluginCall call) {
        if (!requireOwner(call)) return;
        try {
            assertSharedLock(call.getString("token"));
            JSObject result = new JSObject(); result.put("ok", true); call.resolve(result);
        } catch (Exception error) {
            call.reject("فُقدت هوية قفل عمليات النسخ والترحيل.");
        }
    }

    @PluginMethod
    public void reserveFence(PluginCall call) {
        if (!requireOwner(call)) return;
        try {
            call.resolve(MukhbiriMigrationBackupPlugin.reserveFenceShared(getContext(), call.getString("token")));
        } catch (Exception error) {
            call.reject("تعذّر حجز رقم fencing دائم؛ أُوقفت عملية الترحيل.");
        }
    }

    @PluginMethod
    public void releaseLock(PluginCall call) {
        try {
            boolean released = releaseSharedLock(call.getString("token"));
            JSObject result = new JSObject(); result.put("released", released); call.resolve(result);
        } catch (Exception error) {
            call.reject("تعذّر تحرير قفل عمليات النسخ والترحيل بصورة سليمة.");
        }
    }

    @Override
    protected void handleOnDestroy() {
        Map<String, DirectoryFlockLockCandidate> toClose;
        synchronized (heldLocks) {
            destroyed = true;
            toClose = new HashMap<>(heldLocks);
            heldLocks.clear();
        }
        for (Map.Entry<String, DirectoryFlockLockCandidate> entry : toClose.entrySet()) {
            try { entry.getValue().close(); }
            catch (IOException error) {
                Log.e("MigrationBackupLock", "Failed to release native lock during plugin destruction", error);
            }
        }
        super.handleOnDestroy();
    }

    private boolean requireOwner(PluginCall call) {
        if (!MukhbiriOwnerSession.touch()) {
            call.reject("يلزم تسجيل دخول المالك المحلي قبل استخدام قفل الترحيل.");
            return false;
        }
        return true;
    }
}
