package dz.mukhbiri.app;

/** Debug-only JNI fault injection bridge; it shares the production operations' native library and state. */
final class NativeDirectoryOpsTestHooks {
    static {
        NativeDirectoryOps.ensureNativeLibraryLoaded();
    }

    private NativeDirectoryOpsTestHooks() {}

    static int openFileHandleCountForTest() { return nativeOpenFileHandleCount(); }
    static void setWriteChunkLimitForTest(int limit) { nativeSetWriteChunkLimitForTest(limit); }
    static void setFileSyncEintrCountForTest(int count) { nativeSetFileSyncEintrCountForTest(count); }
    static void setFileFaultsForTest(int writeErrno, int writeErrorAfterBytes,
            int writeEintrCount, int syncErrno, int unlinkErrno) {
        nativeSetFileFaultsForTest(writeErrno, writeErrorAfterBytes, writeEintrCount,
                syncErrno, unlinkErrno);
    }
    static void setFileCloseErrnoForTest(int errno) { nativeSetFileCloseErrnoForTest(errno); }
    static void setReadCloseErrnoForTest(int errno) { nativeSetReadCloseErrnoForTest(errno); }
    static void setReadAllocationFaultsForTest(boolean failByteArray, boolean failMalloc) {
        nativeSetReadAllocationFaultsForTest(failByteArray, failMalloc);
    }
    static void setCreateFileFaultsForTest(int fstatErrno, int closeErrno,
            boolean forceNonRegular) {
        nativeSetCreateFileFaultsForTest(fstatErrno, closeErrno, forceNonRegular);
    }
    static void setDirectorySyncEintrCountForTest(int count) {
        nativeSetDirectorySyncEintrCountForTest(count);
    }
    static void setDirectoryFaultsForTest(int syncErrno, int closeErrno, int renameErrno) {
        nativeSetDirectoryFaultsForTest(syncErrno, closeErrno, renameErrno);
    }
    static int openHandleCountForTest() { return nativeOpenDirectoryHandleCount(); }

    private static native void nativeSetCreateFileFaultsForTest(
            int fstatErrno, int closeErrno, boolean forceNonRegular);
    private static native void nativeSetFileSyncEintrCountForTest(int count);
    private static native void nativeSetFileCloseErrnoForTest(int errno);
    private static native void nativeSetReadCloseErrnoForTest(int errno);
    private static native void nativeSetReadAllocationFaultsForTest(
            boolean failByteArray, boolean failMalloc);
    private static native void nativeSetWriteChunkLimitForTest(int limit);
    private static native void nativeSetFileFaultsForTest(int writeErrno, int writeErrorAfterBytes,
            int writeEintrCount, int syncErrno, int unlinkErrno);
    private static native int nativeOpenFileHandleCount();
    private static native void nativeSetDirectorySyncEintrCountForTest(int count);
    private static native void nativeSetDirectoryFaultsForTest(
            int syncErrno, int closeErrno, int renameErrno);
    private static native int nativeOpenDirectoryHandleCount();
}
