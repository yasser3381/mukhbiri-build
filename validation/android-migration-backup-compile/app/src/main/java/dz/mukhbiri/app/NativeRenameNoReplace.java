package dz.mukhbiri.app;

/**
 * Native syscall bridge used only by the isolated filesystem validation harness.
 * It deliberately has no fallback to rename(2): nonzero errno means publication failed.
 */
public final class NativeRenameNoReplace {
    static {
        System.loadLibrary("migration_noreplace_probe");
    }

    private NativeRenameNoReplace() {}

    /**
     * Atomically renames source to target with RENAME_NOREPLACE.
     *
     * @return 0 on success, otherwise the positive errno value.
     */
    public static native int renameNoReplace(String source, String target);

    /** Injects one errno at the JNI/syscall boundary; consumed by the next rename call only. */
    public static native void failNextRenameWithErrno(int errno);
}
