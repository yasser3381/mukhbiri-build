package dz.mukhbiri.app;

import java.io.File;
import java.io.IOException;

/**
 * Isolated lock-lifecycle candidate for migration-backup validation.
 *
 * The lock file is intentionally persistent: close() releases the flock and
 * closes descriptors but never unlinks or replaces the lock inode. Every
 * critical-section caller must call assertCurrent() before acting. This is
 * not a fencing token and does not yet make the whole migration transactional.
 */
final class MigrationBackupLockCandidate implements AutoCloseable {
    static final String LOCK_FILE_NAME = ".migration-backup.lock";

    static final class LockLostException extends IOException {
        LockLostException() {
            super("migration backup lock inode was replaced or is no longer current");
        }
    }

    private int directoryFd;
    private int lockFd;
    private boolean closed;

    private MigrationBackupLockCandidate(int directoryFd, int lockFd) {
        this.directoryFd = directoryFd;
        this.lockFd = lockFd;
    }

    static MigrationBackupLockCandidate acquire(File trustedPrivateDirectory) throws IOException {
        if (trustedPrivateDirectory == null || !trustedPrivateDirectory.isDirectory()) {
            throw new IllegalArgumentException("trusted app-private backup directory is required");
        }
        int directoryFd = NativeRenameNoReplace.openDirectory(trustedPrivateDirectory);
        if (directoryFd < 0) {
            throw new IOException("open backup directory failed with errno=" + (-directoryFd));
        }

        int lockFd = -1;
        Throwable primary = null;
        try {
            lockFd = NativeRenameNoReplace.acquireExclusiveLock(directoryFd, LOCK_FILE_NAME);
            if (lockFd < 0) throw new IOException("native exclusive lock returned an invalid descriptor");
            if (!NativeRenameNoReplace.isExclusiveLockCurrent(
                    directoryFd, lockFd, LOCK_FILE_NAME)) {
                throw new LockLostException();
            }
            return new MigrationBackupLockCandidate(directoryFd, lockFd);
        } catch (Throwable error) {
            primary = error;
            if (lockFd >= 0) {
                int releaseError = NativeRenameNoReplace.releaseExclusiveLock(lockFd);
                if (releaseError != 0) error.addSuppressed(
                        new IOException("release failed lock descriptor errno=" + releaseError));
            }
            int closeError = NativeRenameNoReplace.closeDirectory(directoryFd);
            if (closeError != 0) error.addSuppressed(
                    new IOException("close backup directory errno=" + closeError));
            if (error instanceof IOException) throw (IOException) error;
            if (error instanceof RuntimeException) throw (RuntimeException) error;
            if (error instanceof Error) throw (Error) error;
            throw new IOException("unable to acquire migration backup lock", error);
        }
    }

    synchronized int directoryFd() {
        ensureOpen();
        return directoryFd;
    }

    synchronized void assertCurrent() throws IOException {
        ensureOpen();
        if (!NativeRenameNoReplace.isExclusiveLockCurrent(
                directoryFd, lockFd, LOCK_FILE_NAME)) {
            throw new LockLostException();
        }
    }

    private void ensureOpen() {
        if (closed) throw new IllegalStateException("migration backup lock is closed");
    }

    @Override
    public synchronized void close() throws IOException {
        if (closed) return;
        closed = true;
        int heldLock = lockFd;
        int heldDirectory = directoryFd;
        lockFd = -1;
        directoryFd = -1;

        int releaseError = NativeRenameNoReplace.releaseExclusiveLock(heldLock);
        int closeError = NativeRenameNoReplace.closeDirectory(heldDirectory);
        if (releaseError != 0) {
            IOException failure = new IOException("release migration backup lock errno=" + releaseError);
            if (closeError != 0) failure.addSuppressed(
                    new IOException("close backup directory errno=" + closeError));
            throw failure;
        }
        if (closeError != 0) {
            throw new IOException("close backup directory errno=" + closeError);
        }
    }
}
