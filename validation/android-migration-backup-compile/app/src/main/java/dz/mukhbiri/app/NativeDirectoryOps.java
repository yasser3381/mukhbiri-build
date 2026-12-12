package dz.mukhbiri.app;

import java.io.IOException;

/**
 * Descriptor-relative filesystem primitives for the isolated Android validation harness.
 * Handles own their file descriptors and serialize native operations against close().
 */
final class NativeDirectoryOps {
    static {
        System.loadLibrary("migration_noreplace_probe");
    }

    private NativeDirectoryOps() {}

    /**
     * Opens an OS-provided trusted anchor directory. Ancestors of this path
     * must be trusted by the caller; the final component is opened O_NOFOLLOW.
     * Every child operation after this point is relative to the pinned fd.
     */
    static DirectoryHandle openTrustedDirectory(String absolutePath) throws IOException {
        int fd = nativeOpenTrustedDirectory(absolutePath);
        if (fd < 0) throw error("open trusted directory", -fd);
        return new DirectoryHandle(fd);
    }

    static final class DirectoryHandle implements AutoCloseable {
        private int fd;

        private DirectoryHandle(int fd) {
            this.fd = fd;
        }

        synchronized DirectoryHandle openChild(String name) throws IOException {
            ensureOpen();
            int child = nativeOpenChild(fd, name);
            if (child < 0) throw error("open child directory", -child);
            return new DirectoryHandle(child);
        }

        synchronized void mkdir(String name, int mode) throws IOException {
            ensureOpen();
            int errno = nativeMkdirAt(fd, name, mode);
            if (errno != 0) throw error("mkdirat", errno);
        }

        synchronized void renameNoReplace(String source, String target) throws IOException {
            ensureOpen();
            int errno = nativeRenameNoReplaceAt(fd, source, target);
            if (errno != 0) throw error("renameat2(RENAME_NOREPLACE)", errno);
        }

        synchronized boolean entryExists(String name) throws IOException {
            ensureOpen();
            int result = nativeEntryExistsAt(fd, name);
            if (result < 0) throw error("fstatat", -result);
            return result == 1;
        }

        synchronized void sync() throws IOException {
            ensureOpen();
            int errno = nativeFsyncDirectory(fd);
            if (errno != 0) throw error("fsync directory", errno);
        }

        private void ensureOpen() throws IOException {
            if (fd < 0) throw new IOException("directory handle is closed");
        }

        @Override
        public synchronized void close() throws IOException {
            if (fd < 0) return;
            int closing = fd;
            fd = -1;
            int errno = nativeCloseDirectory(closing);
            if (errno != 0) throw error("close directory", errno);
        }
    }

    private static IOException error(String operation, int errno) {
        return new IOException(operation + " failed; errno=" + errno);
    }

    private static native int nativeOpenTrustedDirectory(String absolutePath);
    private static native int nativeOpenChild(int parentFd, String name);
    private static native int nativeMkdirAt(int parentFd, String name, int mode);
    private static native int nativeRenameNoReplaceAt(int dirFd, String source, String target);
    private static native int nativeEntryExistsAt(int dirFd, String name);
    private static native int nativeFsyncDirectory(int dirFd);
    static int openHandleCountForTest() {
        return nativeOpenDirectoryHandleCount();
    }

    private static native int nativeOpenDirectoryHandleCount();
    private static native int nativeCloseDirectory(int dirFd);
}
