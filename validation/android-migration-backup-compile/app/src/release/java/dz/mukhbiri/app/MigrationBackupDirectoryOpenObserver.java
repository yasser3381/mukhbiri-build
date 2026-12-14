package dz.mukhbiri.app;

/** Release implementation has no test callback or mutable test state. */
final class MigrationBackupDirectoryOpenObserver {
    private MigrationBackupDirectoryOpenObserver() {}

    static void onDirectoryOpened() {
        // Intentionally empty in Release.
    }
}
