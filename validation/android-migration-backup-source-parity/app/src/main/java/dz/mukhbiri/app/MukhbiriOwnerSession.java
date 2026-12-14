package dz.mukhbiri.app;

import android.os.SystemClock;

/** Process-local session gate shared only by the native owner plugins. */
final class MukhbiriOwnerSession {
    private static long expiresAtElapsed = 0L;
    private static long idleWindowMs = 10L * 60L * 1000L;

    private MukhbiriOwnerSession() {}

    static synchronized void unlock(int idleMinutes) {
        int minutes = Math.max(1, Math.min(120, idleMinutes));
        idleWindowMs = minutes * 60L * 1000L;
        expiresAtElapsed = SystemClock.elapsedRealtime() + idleWindowMs;
    }

    static synchronized boolean isActive() {
        if (expiresAtElapsed == 0L || SystemClock.elapsedRealtime() >= expiresAtElapsed) {
            expiresAtElapsed = 0L;
            return false;
        }
        return true;
    }

    static synchronized boolean touch() {
        if (!isActive()) return false;
        expiresAtElapsed = SystemClock.elapsedRealtime() + idleWindowMs;
        return true;
    }

    static synchronized void lock() {
        expiresAtElapsed = 0L;
        MukhbiriSecureStorePlugin.cancelActiveConnections();
    }
}
