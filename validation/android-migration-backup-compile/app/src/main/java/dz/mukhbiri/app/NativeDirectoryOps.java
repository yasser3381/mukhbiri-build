package dz.mukhbiri.app;

import java.io.IOException;
import java.io.FileNotFoundException;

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

        synchronized FileHandle createFile(String name, int mode) throws IOException {
            ensureOpen();
            int fileFd = nativeCreateFileAt(fd, name, mode);
            if (fileFd < 0) throw error("openat exclusive create", -fileFd);
            return new FileHandle(fileFd);
        }

        synchronized byte[] readFile(String name) throws IOException {
            ensureOpen();
            return readFileAt(name, 1024 * 1024);
        }

        synchronized byte[] readFile(String name, int maxBytes) throws IOException {
            ensureOpen();
            if (maxBytes < 1 || maxBytes > 27 * 1024 * 1024 + 1024) {
                throw new IllegalArgumentException("invalid maximum read size");
            }
            return readFileAt(name, maxBytes);
        }

        private byte[] readFileAt(String name, int maxBytes) throws IOException {
            try {
                return nativeReadFileAt(fd, name, maxBytes);
            } catch (IOException error) {
                // Only openat(2)'s ENOENT means this named backup is absent.
                // Do not convert read/fstat/permission/symlink/other failures to "missing".
                if (error instanceof NativeErrnoException
                        && "openat read".equals(((NativeErrnoException) error).operation())
                        && ((NativeErrnoException) error).errno() == 2) {
                    FileNotFoundException missing = new FileNotFoundException("backup file not found");
                    missing.initCause(error);
                    throw missing;
                }
                throw error;
            }
        }

        synchronized void unlinkFile(String name) throws IOException {
            ensureOpen();
            int errno = nativeUnlinkAt(fd, name);
            if (errno != 0) throw error("unlinkat", errno);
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

    static final class FileHandle implements AutoCloseable {
        private int fd;
        private FileHandle(int fd) { this.fd = fd; }

        synchronized void writeFully(byte[] bytes) throws IOException {
            ensureOpen();
            int errno = nativeWriteFully(fd, bytes);
            if (errno != 0) throw error("write", errno);
        }

        synchronized void sync() throws IOException {
            ensureOpen();
            int errno = nativeSyncFile(fd);
            if (errno != 0) throw error("fsync file", errno);
        }

        private void ensureOpen() throws IOException {
            if (fd < 0) throw new IOException("file handle is closed");
        }

        @Override public synchronized void close() throws IOException {
            if (fd < 0) return;
            int closing = fd;
            fd = -1;
            int errno = nativeCloseFile(closing);
            if (errno != 0) throw error("close file", errno);
        }
    }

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

    private static IOException error(String operation, int errno) {
        return new IOException(operation + " failed; errno=" + errno);
    }

    private static native int nativeCreateFileAt(int parentFd, String name, int mode);
    private static native void nativeSetCreateFileFaultsForTest(
            int fstatErrno, int closeErrno, boolean forceNonRegular);
    private static native int nativeWriteFully(int fileFd, byte[] data);
    private static native int nativeSyncFile(int fileFd);
    private static native void nativeSetFileSyncEintrCountForTest(int count);
    private static native void nativeSetFileCloseErrnoForTest(int errno);
    private static native void nativeSetReadCloseErrnoForTest(int errno);
    private static native void nativeSetReadAllocationFaultsForTest(
            boolean failByteArray, boolean failMalloc);
    private static native int nativeCloseFile(int fileFd);
    private static native int nativeUnlinkAt(int dirFd, String name);
    private static native byte[] nativeReadFileAt(int dirFd, String name, int maxBytes) throws IOException;
    private static native void nativeSetWriteChunkLimitForTest(int limit);
    private static native void nativeSetFileFaultsForTest(int writeErrno, int writeErrorAfterBytes,
            int writeEintrCount, int syncErrno, int unlinkErrno);
    private static native int nativeOpenFileHandleCount();
    private static native int nativeOpenTrustedDirectory(String absolutePath);
    private static native int nativeOpenChild(int parentFd, String name);
    private static native int nativeMkdirAt(int parentFd, String name, int mode);
    private static native int nativeRenameNoReplaceAt(int dirFd, String source, String target);
    private static native int nativeEntryExistsAt(int dirFd, String name);
    private static native int nativeFsyncDirectory(int dirFd);
    private static native void nativeSetDirectorySyncEintrCountForTest(int count);
    private static native void nativeSetDirectoryFaultsForTest(int syncErrno, int closeErrno, int renameErrno);
    static void setDirectorySyncEintrCountForTest(int count) { nativeSetDirectorySyncEintrCountForTest(count); }
    static void setDirectoryFaultsForTest(int syncErrno, int closeErrno, int renameErrno) {
        nativeSetDirectoryFaultsForTest(syncErrno, closeErrno, renameErrno);
    }
    static int openHandleCountForTest() {
        return nativeOpenDirectoryHandleCount();
    }

    private static native int nativeOpenDirectoryHandleCount();
    private static native int nativeCloseDirectory(int dirFd);
}
