package dz.mukhbiri.app;

import java.io.IOException;

/**
 * Pins the OwnerData sibling directory relative to the same trusted parent
 * descriptor whose flock is held by DirectoryFlockLockCandidate.
 *
 * This class only establishes and validates directory identity. It does not
 * perform OwnerData file I/O and must not be treated as closing AtomicFile's
 * pathname-based TOCTOU gap.
 */
final class PinnedOwnerDataDirectoryCandidate implements AutoCloseable {
    static final String DIRECTORY_NAME = "mukhbiri-owner-secure-stage";
    private static final int ENOENT = 2;
    private static final int EEXIST = 17;

    private final DirectoryFlockLockCandidate lock;
    private final int parentFd;
    private int directoryFd;
    private boolean closed;

    private PinnedOwnerDataDirectoryCandidate(
            DirectoryFlockLockCandidate lock, int parentFd, int directoryFd) {
        this.lock = lock;
        this.parentFd = parentFd;
        this.directoryFd = directoryFd;
    }

    /**
     * Opens the sibling directory without following symlinks. When
     * createIfMissing is true, creates it under the held parent flock and
     * fsyncs the parent before pinning it.
     */
    static PinnedOwnerDataDirectoryCandidate acquire(
            DirectoryFlockLockCandidate lock, boolean createIfMissing) throws IOException {
        if (lock == null) throw new IllegalArgumentException("directory lock is required");
        lock.assertCurrent();
        int parentFd = lock.parentFd();

        int fd = NativeRenameNoReplace.openDirectoryAt(parentFd, DIRECTORY_NAME);
        if (fd == -ENOENT && createIfMissing) {
            int mkdirError = NativeRenameNoReplace.mkdirAt(parentFd, DIRECTORY_NAME, 0700);
            if (mkdirError != 0 && mkdirError != EEXIST) {
                throw errno("create OwnerData directory", mkdirError);
            }
            if (mkdirError == 0) {
                int syncError = NativeRenameNoReplace.syncDirectory(parentFd);
                if (syncError != 0) {
                    throw errno("fsync parent after OwnerData directory creation", syncError);
                }
            }
            fd = NativeRenameNoReplace.openDirectoryAt(parentFd, DIRECTORY_NAME);
        }

        if (fd < 0) throw errno("open pinned OwnerData directory", -fd);
        PinnedOwnerDataDirectoryCandidate candidate =
                new PinnedOwnerDataDirectoryCandidate(lock, parentFd, fd);
        try {
            candidate.assertCurrent();
            return candidate;
        } catch (Throwable failure) {
            try {
                candidate.close();
            } catch (Throwable closeFailure) {
                failure.addSuppressed(closeFailure);
            }
            if (failure instanceof IOException) throw (IOException) failure;
            if (failure instanceof RuntimeException) throw (RuntimeException) failure;
            if (failure instanceof Error) throw (Error) failure;
            throw new IOException("pin OwnerData directory failed", failure);
        }
    }

    synchronized int directoryFd() {
        ensureOpen();
        return directoryFd;
    }

    synchronized void assertCurrent() throws IOException {
        ensureOpen();
        lock.assertCurrent();
        if (!NativeRenameNoReplace.isDirectoryAtCurrent(
                parentFd, directoryFd, DIRECTORY_NAME)) {
            throw new IOException("OwnerData directory name no longer identifies the pinned inode");
        }
    }

    private void ensureOpen() {
        if (closed) throw new IllegalStateException("pinned OwnerData directory is closed");
    }

    private static IOException errno(String operation, int error) {
        return new IOException(operation + " failed with errno=" + error);
    }

    @Override
    public synchronized void close() throws IOException {
        if (closed) return;
        closed = true;
        int fd = directoryFd;
        directoryFd = -1;
        int closeError = NativeRenameNoReplace.closeDirectory(fd);
        if (closeError != 0) throw errno("close pinned OwnerData directory", closeError);
    }
}
