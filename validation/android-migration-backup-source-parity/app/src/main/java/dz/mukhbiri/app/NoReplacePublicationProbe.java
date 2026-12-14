package dz.mukhbiri.app;

/** Minimal JNI probe for testing no-replace publication in the exact-source app sandbox. */
final class NoReplacePublicationProbe {
    static { System.loadLibrary("migration_noreplace_parity"); }
    private NoReplacePublicationProbe() {}
    static native int openDirectory(String absolutePath);
    static native int createAndSync(int directoryFd, String name, byte[] bytes);
    // Returns 0 on success, -errno if openat failed before creating the name,
    // or +errno if the name was created and a later write/fsync/close step failed.
    static native int createAndSyncTracked(int directoryFd, String name, byte[] bytes);
    static native int renameNoReplace(int directoryFd, String source, String target);
    static native int syncDirectory(int directoryFd);
    static native int unlinkAt(int directoryFd, String name);
    static native int closeDirectory(int directoryFd);
    static native byte[] readFileAt(int directoryFd, String name, int maxBytes) throws java.io.IOException;
}
