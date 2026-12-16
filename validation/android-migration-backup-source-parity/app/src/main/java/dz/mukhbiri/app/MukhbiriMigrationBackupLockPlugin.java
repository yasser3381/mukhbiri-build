package dz.mukhbiri.app;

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

/**
 * Isolated Capacitor bridge for the native migration/persistence lock.
 * The lock pins the app-private backup directory and flocks its parent inode.
 * This candidate is not registered in the production app and does not enable migration.
 */
@CapacitorPlugin(name = "MukhbiriMigrationBackupLock")
public final class MukhbiriMigrationBackupLockPlugin extends Plugin {
    private static final String ROOT = "mukhbiri-migration-backups";
    private static final Map<String, DirectoryFlockLockCandidate> heldLocks = new HashMap<>();
    private boolean destroyed;

    @PluginMethod
    public void acquireLock(PluginCall call) {
        if (!requireOwner(call)) return;
        DirectoryFlockLockCandidate lock = null;
        try {
            File directory = new File(getContext().getFilesDir(), ROOT);
            if (!directory.exists() && !directory.mkdirs()) {
                throw new IOException("unable to create private migration backup directory");
            }
            lock = DirectoryFlockLockCandidate.acquire(directory);
            String token = UUID.randomUUID().toString();
            synchronized (heldLocks) {
                if (destroyed) throw new IOException("plugin is being destroyed");
                heldLocks.put(token, lock);
            }
            JSObject result = new JSObject();
            result.put("token", token);
            result.put("locked", true);
            call.resolve(result);
        } catch (Exception error) {
            if (lock != null) {
                try { lock.close(); } catch (Exception closeError) { error.addSuppressed(closeError); }
            }
            call.reject("تعذّر الحصول على قفل عمليات النسخ والترحيل.");
        }
    }

    static DirectoryFlockLockCandidate requireLock(String token) {
        if (token == null || token.isEmpty()) return null;
        DirectoryFlockLockCandidate lock;
        synchronized (heldLocks) { lock = heldLocks.get(token); }
        if (lock == null) return null;
        try {
            lock.assertCurrent();
            return lock;
        } catch (IOException error) {
            return null;
        }
    }

    @PluginMethod
    public void assertLock(PluginCall call) {
        if (!requireOwner(call)) return;
        String token = call.getString("token");
        DirectoryFlockLockCandidate lock;
        synchronized (heldLocks) { lock = heldLocks.get(token); }
        if (lock == null) {
            call.reject("قفل عمليات النسخ والترحيل غير موجود أو أُغلق.");
            return;
        }
        try {
            lock.assertCurrent();
            JSObject result = new JSObject();
            result.put("ok", true);
            call.resolve(result);
        } catch (Exception error) {
            call.reject("فُقدت هوية قفل عمليات النسخ والترحيل.");
        }
    }

    @PluginMethod
    public void releaseLock(PluginCall call) {
        // Release is deliberately independent of session freshness: a lock must
        // always be releasable from a finally block after session expiry.
        String token = call.getString("token");
        DirectoryFlockLockCandidate lock;
        synchronized (heldLocks) { lock = heldLocks.remove(token); }
        if (lock == null) {
            JSObject alreadyReleased = new JSObject();
            alreadyReleased.put("released", false);
            call.resolve(alreadyReleased);
            return;
        }
        try {
            synchronized (lock) { lock.close(); }
            JSObject result = new JSObject();
            result.put("released", true);
            call.resolve(result);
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
            try {
                entry.getValue().close();
            } catch (IOException error) {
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
