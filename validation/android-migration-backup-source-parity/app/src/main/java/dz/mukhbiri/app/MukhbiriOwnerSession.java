package dz.mukhbiri.app;

import android.os.SystemClock;

/** Process-local session gate shared only by the native owner plugins. */
final class MukhbiriOwnerSession {
    private static long expiresAtElapsed = 0L;
    private static long idleWindowMs = 10L * 60L * 1000L;
    private static long generation = 0L;

    private MukhbiriOwnerSession() {}

    static synchronized void unlock(int idleMinutes) {
        generation++;
        int minutes = Math.max(1, Math.min(120, idleMinutes));
        idleWindowMs = minutes * 60L * 1000L;
        expiresAtElapsed = SystemClock.elapsedRealtime() + idleWindowMs;
    }

    static synchronized long activeGeneration() {
        expireIfNeeded();
        return expiresAtElapsed == 0L ? -1L : generation;
    }

    private static void expireIfNeeded() {
        if (expiresAtElapsed != 0L && SystemClock.elapsedRealtime() >= expiresAtElapsed) {
            expiresAtElapsed = 0L;
            generation++;
        }
    }

    static synchronized boolean isActive() {
        expireIfNeeded();
        return expiresAtElapsed != 0L;
    }

    static synchronized boolean touch() {
        expireIfNeeded();
        if (expiresAtElapsed == 0L) return false;
        expiresAtElapsed = SystemClock.elapsedRealtime() + idleWindowMs;
        return true;
    }

    static synchronized void lock() {
        expireIfNeeded();
        generation++;
        expiresAtElapsed = 0L;
        MukhbiriSecureStorePlugin.cancelActiveConnections();
    }
}
