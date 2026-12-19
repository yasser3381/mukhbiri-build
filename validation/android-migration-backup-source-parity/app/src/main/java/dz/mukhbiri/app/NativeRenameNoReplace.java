package dz.mukhbiri.app;

import java.io.File;
import java.io.IOException;

/**
 * Production-shaped JNI boundary for durable no-replace migration-backup publication.
 * This class has no fault-injection API and loads a separately named native library.
 */
final class NativeRenameNoReplace {
    static {
        System.loadLibrary("mukhbiri_migration_backup");
    }

    private NativeRenameNoReplace() {}

    static int openDirectory(File directory) {
        if (directory == null) throw new IllegalArgumentException("directory is required");
        return nativeOpenDirectory(directory.getAbsolutePath());
    }

    static int[] createAndSyncTracked(int directoryFd, String name, byte[] bytes) {
        return nativeCreateAndSyncTracked(directoryFd, name, bytes);
    }

    static int renameNoReplace(int directoryFd, String source, String target) {
        return nativeRenameNoReplace(directoryFd, source, target);
    }

    /** Atomically renames source over target within one pinned directory. */
    static int renameAtReplace(int directoryFd, String source, String target) {
        return nativeRenameAtReplace(directoryFd, source, target);
    }

    /** Caller must hold the pinned directory flock; refuses any existing target entry. */
    static int renameNoReplaceUnderDirectoryLock(int directoryFd, String source, String target) {
        return nativeRenameNoReplaceUnderDirectoryLock(directoryFd, source, target);
    }

    /** Creates a hard link without replacing an existing target; source must be a regular file. */
    static int linkAt(int directoryFd, String source, String target) {
        return nativeLinkAt(directoryFd, source, target);
    }

    static int syncDirectory(int directoryFd) {
        return nativeSyncDirectory(directoryFd);
    }

    static int mkdirAt(int directoryFd, String name, int mode) { return nativeMkdirAt(directoryFd, name, mode); }

    static int openDirectoryAt(int directoryFd, String name) { return nativeOpenDirectoryAt(directoryFd, name); }

    static int unlinkAt(int directoryFd, String name) {
        return nativeUnlinkAt(directoryFd, name);
    }

    static int closeDirectory(int directoryFd) {
        return nativeCloseDirectory(directoryFd);
    }

    static byte[] readFileAt(int directoryFd, String name, int maxBytes) throws IOException {
        return nativeReadFileAt(directoryFd, name, maxBytes);
    }

    static String[] listDirectory(int directoryFd) throws IOException {
        return nativeListDirectory(directoryFd);
    }

    private static native int nativeOpenDirectory(String absolutePath);
    private static native int[] nativeCreateAndSyncTracked(int directoryFd, String name, byte[] bytes);
    private static native int nativeRenameNoReplace(int directoryFd, String source, String target);
    private static native int nativeLinkAt(int directoryFd, String source, String target);
    private static native int nativeRenameAtReplace(int directoryFd, String source, String target);
    private static native int nativeRenameNoReplaceUnderDirectoryLock(int directoryFd, String source, String target);
    private static native int nativeSyncDirectory(int directoryFd);
    private static native int nativeMkdirAt(int directoryFd, String name, int mode);
    private static native int nativeOpenDirectoryAt(int directoryFd, String name);
    private static native int nativeUnlinkAt(int directoryFd, String name);
    private static native int nativeCloseDirectory(int directoryFd);
    private static native byte[] nativeReadFileAt(int directoryFd, String name, int maxBytes) throws IOException;
    private static native String[] nativeListDirectory(int directoryFd) throws IOException;
    static int acquireExclusiveLock(int directoryFd, String lockName) throws IOException {
        return nativeAcquireExclusiveLock(directoryFd, lockName);
    }

    static int releaseExclusiveLock(int lockFd) {
        return nativeReleaseExclusiveLock(lockFd);
    }
    private static native int nativeAcquireExclusiveLock(int directoryFd, String lockName) throws IOException;
    private static native int nativeReleaseExclusiveLock(int lockFd);
    static boolean isExclusiveLockCurrent(int directoryFd, int lockFd, String lockName) throws IOException {
        return nativeIsExclusiveLockCurrent(directoryFd, lockFd, lockName);
    }
    private static native boolean nativeIsExclusiveLockCurrent(int directoryFd, int lockFd, String lockName) throws IOException;
    static boolean isDirectoryPathCurrent(int directoryFd, String absolutePath) throws IOException {
        return nativeIsDirectoryPathCurrent(directoryFd, absolutePath);
    }
    private static native boolean nativeIsDirectoryPathCurrent(int directoryFd, String absolutePath) throws IOException;
    static boolean isDirectoryAtCurrent(int parentFd, int childFd, String name) throws IOException {
        return nativeIsDirectoryAtCurrent(parentFd, childFd, name);
    }
    private static native boolean nativeIsDirectoryAtCurrent(int parentFd, int childFd, String name) throws IOException;
    static int acquireDirectoryFlock(int directoryFd) { return nativeAcquireDirectoryFlock(directoryFd); }
    static int releaseDirectoryFlock(int directoryFd) { return nativeReleaseDirectoryFlock(directoryFd); }
    private static native int nativeAcquireDirectoryFlock(int directoryFd);
    private static native int nativeReleaseDirectoryFlock(int directoryFd);
}
