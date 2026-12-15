package dz.mukhbiri.app;

import java.io.File;
import java.io.IOException;

/**
 * Isolated AutoCloseable owner for a pinned directory descriptor and its
 * exclusive flock. It serializes independent opens of the same directory
 * inode and releases the lock when closed or when the process exits.
 *
 * This primitive is not a fencing token. Callers must still establish that
 * the pinned directory is the intended live directory and revalidate durable
 * operation generation before any protected commit.
 */
final class DirectoryFlockLockCandidate implements AutoCloseable {
    private int directoryFd;
    private boolean closed;

    private DirectoryFlockLockCandidate(int directoryFd) {
        this.directoryFd = directoryFd;
    }

    static DirectoryFlockLockCandidate acquire(File trustedPrivateDirectory) throws IOException {
        if (trustedPrivateDirectory == null || !trustedPrivateDirectory.isDirectory()) {
            throw new IllegalArgumentException("trusted app-private directory is required");
        }
        int fd = NativeRenameNoReplace.openDirectory(trustedPrivateDirectory);
        if (fd < 0) {
            throw new IOException("open directory failed with errno=" + (-fd));
        }
        int lockError = NativeRenameNoReplace.acquireDirectoryFlock(fd);
        if (lockError != 0) {
            int closeError = NativeRenameNoReplace.closeDirectory(fd);
            IOException failure = new IOException("acquire directory flock failed with errno=" + lockError);
            if (closeError != 0) {
                failure.addSuppressed(new IOException("close directory after lock failure errno=" + closeError));
            }
            throw failure;
        }
        return new DirectoryFlockLockCandidate(fd);
    }

    synchronized int directoryFd() {
        ensureOpen();
        return directoryFd;
    }

    synchronized void assertOpen() {
        ensureOpen();
    }

    private void ensureOpen() {
        if (closed) throw new IllegalStateException("directory flock candidate is closed");
    }

    @Override
    public synchronized void close() throws IOException {
        if (closed) return;
        closed = true;
        int fd = directoryFd;
        directoryFd = -1;

        int releaseError = NativeRenameNoReplace.releaseDirectoryFlock(fd);
        int closeError = NativeRenameNoReplace.closeDirectory(fd);
        if (releaseError != 0) {
            IOException failure = new IOException("release directory flock failed with errno=" + releaseError);
            if (closeError != 0) {
                failure.addSuppressed(new IOException("close directory failed with errno=" + closeError));
            }
            throw failure;
        }
        if (closeError != 0) {
            throw new IOException("close directory failed with errno=" + closeError);
        }
    }
}
