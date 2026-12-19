package dz.mukhbiri.app;

import java.io.File;
import java.io.IOException;

/**
 * Parent-directory flock plus a pinned child directory descriptor.
 * Cooperating operations below the same trusted parent serialize on one
 * stable inode, while the child descriptor remains pinned for relative I/O.
 */
final class DirectoryFlockLockCandidate implements AutoCloseable {
    private int parentFd;
    private int directoryFd;
    private final String parentPath;
    private final String directoryName;
    private final long ownerSessionGeneration;
    private boolean closed;

    private DirectoryFlockLockCandidate(int parentFd, int directoryFd, String parentPath, String directoryName, long ownerSessionGeneration) {
        this.parentFd = parentFd;
        this.directoryFd = directoryFd;
        this.parentPath = parentPath;
        this.directoryName = directoryName;
        this.ownerSessionGeneration = ownerSessionGeneration;
    }

    static DirectoryFlockLockCandidate acquire(File trustedPrivateDirectory) throws IOException {
        return acquire(trustedPrivateDirectory, -1L);
    }

    static DirectoryFlockLockCandidate acquire(File trustedPrivateDirectory, long ownerSessionGeneration) throws IOException {
        if (trustedPrivateDirectory == null || !trustedPrivateDirectory.isDirectory()) {
            throw new IllegalArgumentException("trusted app-private directory is required");
        }
        File parentDirectoryPath = trustedPrivateDirectory.getAbsoluteFile().getParentFile();
        String name = trustedPrivateDirectory.getName();
        if (parentDirectoryPath == null || name.isEmpty() || name.equals(".") || name.equals("..")) {
            throw new IllegalArgumentException("trusted directory must have a named parent entry");
        }

        String absoluteParentPath = parentDirectoryPath.getAbsolutePath();
        int parentFd = NativeRenameNoReplace.openDirectory(parentDirectoryPath);
        if (parentFd < 0) throw new IOException("open trusted parent failed with errno=" + (-parentFd));

        int lockError = NativeRenameNoReplace.acquireDirectoryFlock(parentFd);
        if (lockError != 0) {
            int closeError = NativeRenameNoReplace.closeDirectory(parentFd);
            IOException failure = new IOException("acquire parent directory flock failed with errno=" + lockError);
            if (closeError != 0) {
                failure.addSuppressed(new IOException("close parent after lock failure errno=" + closeError));
            }
            throw failure;
        }

        int childFd = NativeRenameNoReplace.openDirectoryAt(parentFd, name);
        if (childFd < 0) {
            int releaseError = NativeRenameNoReplace.releaseDirectoryFlock(parentFd);
            int closeError = NativeRenameNoReplace.closeDirectory(parentFd);
            IOException failure = new IOException("open trusted child relative to locked parent failed with errno=" + (-childFd));
            if (releaseError != 0) failure.addSuppressed(new IOException("release parent lock failed with errno=" + releaseError));
            if (closeError != 0) failure.addSuppressed(new IOException("close parent failed with errno=" + closeError));
            throw failure;
        }

        try {
            if (!NativeRenameNoReplace.isDirectoryAtCurrent(parentFd, childFd, name)) {
                throw new IOException("trusted child directory identity changed during acquisition");
            }
            return new DirectoryFlockLockCandidate(parentFd, childFd, absoluteParentPath, name, ownerSessionGeneration);
        } catch (Throwable error) {
            int childCloseError = NativeRenameNoReplace.closeDirectory(childFd);
            int releaseError = NativeRenameNoReplace.releaseDirectoryFlock(parentFd);
            int parentCloseError = NativeRenameNoReplace.closeDirectory(parentFd);
            if (childCloseError != 0) error.addSuppressed(new IOException("close child after acquisition failure errno=" + childCloseError));
            if (releaseError != 0) error.addSuppressed(new IOException("release parent after acquisition failure errno=" + releaseError));
            if (parentCloseError != 0) error.addSuppressed(new IOException("close parent after acquisition failure errno=" + parentCloseError));
            if (error instanceof IOException) throw (IOException) error;
            if (error instanceof RuntimeException) throw (RuntimeException) error;
            if (error instanceof Error) throw (Error) error;
            throw new IOException("directory lock acquisition failed", error);
        }
    }

    synchronized int directoryFd() {
        ensureOpen();
        return directoryFd;
    }

    /** Returns the trusted parent descriptor while this candidate still owns its flock. */
    synchronized int parentFd() {
        ensureOpen();
        return parentFd;
    }

    synchronized void assertOpen() {
        ensureOpen();
    }

    synchronized void assertCurrent() throws IOException {
        ensureOpen();
        if (ownerSessionGeneration >= 0L
                && MukhbiriOwnerSession.activeGeneration() != ownerSessionGeneration) {
            throw new IOException("owner session generation changed while migration lock was held");
        }
        if (!NativeRenameNoReplace.isDirectoryPathCurrent(parentFd, parentPath)
                || !NativeRenameNoReplace.isDirectoryAtCurrent(parentFd, directoryFd, directoryName)) {
            throw new IOException("trusted backup directory pathname no longer identifies the locked directory inode");
        }
    }

    private void ensureOpen() {
        if (closed) throw new IllegalStateException("directory parent flock candidate is closed");
    }

    @Override
    public synchronized void close() throws IOException {
        if (closed) return;
        closed = true;
        int child = directoryFd;
        int parent = parentFd;
        directoryFd = -1;
        parentFd = -1;

        int childCloseError = NativeRenameNoReplace.closeDirectory(child);
        int releaseError = NativeRenameNoReplace.releaseDirectoryFlock(parent);
        int parentCloseError = NativeRenameNoReplace.closeDirectory(parent);
        IOException failure = null;
        if (childCloseError != 0) failure = new IOException("close pinned child directory failed with errno=" + childCloseError);
        if (releaseError != 0) {
            IOException e = new IOException("release parent directory flock failed with errno=" + releaseError);
            if (failure == null) failure = e; else failure.addSuppressed(e);
        }
        if (parentCloseError != 0) {
            IOException e = new IOException("close locked parent directory failed with errno=" + parentCloseError);
            if (failure == null) failure = e; else failure.addSuppressed(e);
        }
        if (failure != null) throw failure;
    }
}
