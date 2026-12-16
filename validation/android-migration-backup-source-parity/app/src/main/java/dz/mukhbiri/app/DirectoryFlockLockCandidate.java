package dz.mukhbiri.app;

import java.io.File;
import java.io.IOException;

/**
 * Parent-directory flock plus a pinned child directory descriptor.
 * All cooperating backup operations below the same trusted parent serialize
 * on one stable inode, so replacing the child pathname cannot create a second
 * independent child-inode lock domain.
 */
final class DirectoryFlockLockCandidate implements AutoCloseable {
    private int parentFd;
    private int directoryFd;
    private final String directoryName;
    private boolean closed;

    private DirectoryFlockLockCandidate(int parentFd, int directoryFd, String directoryName) {
        this.parentFd = parentFd;
        this.directoryFd = directoryFd;
        this.directoryName = directoryName;
    }

    static DirectoryFlockLockCandidate acquire(File trustedPrivateDirectory) throws IOException {
        if (trustedPrivateDirectory == null || !trustedPrivateDirectory.isDirectory()) {
            throw new IllegalArgumentException("trusted app-private directory is required");
        }
        File parentPath = trustedPrivateDirectory.getAbsoluteFile().getParentFile();
        String name = trustedPrivateDirectory.getName();
        if (parentPath == null || name.isEmpty() || name.equals(".") || name.equals("..")) {
            throw new IllegalArgumentException("trusted directory must have a named parent entry");
        }
        int parentFd = NativeRenameNoReplace.openDirectory(parentPath);
        if (parentFd < 0) throw new IOException("open trusted parent failed with errno=" + (-parentFd));
        int lockError = NativeRenameNoReplace.acquireDirectoryFlock(parentFd);
        if (lockError != 0) {
            int closeError = NativeRenameNoReplace.closeDirectory(parent);
            IOException failure = new IOException("acquire parent directory flock failed with errno=" + lockError);
            if (closeError != 0) failure.addSuppressed(new IOException("close parent after lock failure errno=" + closeError));
            throw failure;
        }
        int child = NativeRenameNoReplace.openDirectoryAt(parent, name);
        if (child < 0) {
            NativeRenameNoReplace.releaseDirectoryFlock(parent);
            NativeRenameNoReplace.closeDirectory(parent);
            throw new IOException("open trusted child relative to locked parent failed with errno=" + (-child));
        }
        try {
            if (!NativeRenameNoReplace.isDirectoryAtCurrent(parent, child, name)) {
                throw new IOException("trusted child directory identity changed during acquisition");
            }
            return new DirectoryFlockLockCandidate(parentFd, child, name);
        } catch (Throwable error) {
            NativeRenameNoReplace.closeDirectory(child);
            NativeRenameNoReplace.releaseDirectoryFlock(parent);
            NativeRenameNoReplace.closeDirectory(parent);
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

    synchronized void assertOpen() {
        ensureOpen();
    }

    synchronized void assertCurrent() throws IOException {
        ensureOpen();
        if (!NativeRenameNoReplace.isDirectoryAtCurrent(parentFd, directoryFd, directoryName)) {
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
