package dz.mukhbiri.app;

/** Debug-only observer used by instrumentation to coordinate a directory-path swap. */
final class MigrationBackupDirectoryOpenObserver {
    private static volatile Runnable hook;

    private MigrationBackupDirectoryOpenObserver() {}

    static void setHookForTest(Runnable nextHook) {
        hook = nextHook;
    }

    static void onDirectoryOpened() {
        Runnable current = hook;
        if (current != null) current.run();
    }
}
