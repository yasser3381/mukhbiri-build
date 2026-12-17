package dz.mukhbiri.app;

import java.io.IOException;
import java.util.Arrays;

import javax.crypto.SecretKey;

/**
 * Validation-only reader for completed exclusive-directory backup bundles.
 *
 * The caller must hold the same exclusive backup-directory lock used by all
 * bundle writers and pass a still-open descriptor for the pinned parent.
 * Returned bytes are the authenticated source snapshot; callers own and must
 * clear them after use. This class never writes to application persistence.
 */
final class BackupArtifactBundleReader {
    private static final String PREFIX = "daily-report-migration-";
    private static final String SUFFIX = ".bundle";

    interface BundleIo {
        int openDirectoryAt(int parentFd, String name);
        int closeDirectory(int fd);
        boolean isDirectoryAtCurrent(int parentFd, int childFd, String name) throws IOException;
        String[] listDirectory(int directoryFd) throws IOException;
        byte[] readFileAt(int directoryFd, String name, int maxBytes) throws IOException;
    }

    private static final BundleIo NATIVE_IO = new BundleIo() {
        @Override public int openDirectoryAt(int parentFd, String name) {
            return NativeRenameNoReplace.openDirectoryAt(parentFd, name);
        }
        @Override public int closeDirectory(int fd) {
            return NativeRenameNoReplace.closeDirectory(fd);
        }
        @Override public boolean isDirectoryAtCurrent(int parentFd, int childFd, String name)
                throws IOException {
            return NativeRenameNoReplace.isDirectoryAtCurrent(parentFd, childFd, name);
        }
        @Override public String[] listDirectory(int directoryFd) throws IOException {
            return NativeRenameNoReplace.listDirectory(directoryFd);
        }
        @Override public byte[] readFileAt(int directoryFd, String name, int maxBytes)
                throws IOException {
            return NativeRenameNoReplace.readFileAt(directoryFd, name, maxBytes);
        }
    };

    private BackupArtifactBundleReader() {}

    /**
     * Preferred guarded entry point. The directory flock candidate pins the
     * trusted backup directory and serializes cooperating writers. Revalidate
     * its pathname identity both before and after reading; discard plaintext
     * if the directory was replaced during the operation.
     */
    /**
     * Read and authenticate the encrypted artifact bytes from a completed bundle.
     * This preserves the Capacitor read() contract (the caller decrypts and returns
     * the validated envelope), while keeping all filesystem access descriptor-relative.
     */
    static byte[] readStoredArtifact(DirectoryFlockLockCandidate lock,
                                     String bundleName, SecretKey key) throws IOException {
        validateName(bundleName);
        if (lock == null || key == null) {
            throw new IllegalArgumentException("backup directory lock and key are required");
        }
        synchronized (lock) {
            lock.assertCurrent();
            int parentFd = lock.directoryFd();
            int bundleFd = NATIVE_IO.openDirectoryAt(parentFd, bundleName);
            if (bundleFd < 0) throw new IOException("cannot open backup bundle directory");
            byte[] payload = null;
            byte[] marker = null;
            IOException failure = null;
            try {
                if (!NATIVE_IO.isDirectoryAtCurrent(parentFd, bundleFd, bundleName)) {
                    throw new IOException("bundle path no longer identifies the opened directory");
                }
                String[] entries = NATIVE_IO.listDirectory(bundleFd);
                if (entries.length != 2 || !contains(entries, "payload.bin")
                        || !contains(entries, "COMPLETE")) {
                    throw new IOException("bundle is incomplete or contains unexpected entries");
                }
                payload = NATIVE_IO.readFileAt(
                    bundleFd, "payload.bin", BackupArtifactVerifier.MAX_STORED_BYTES);
                marker = NATIVE_IO.readFileAt(bundleFd, "COMPLETE", 1024);
                String operationId = bundleName.substring(PREFIX.length(),
                    bundleName.length() - SUFFIX.length());
                if (!ExclusiveDirectoryBundleProtocolCandidate.validates(marker, operationId, payload)) {
                    throw new IOException("bundle completion marker does not match payload");
                }
                if (!BackupArtifactVerifier.isRestorable(
                        payload, PREFIX + operationId + ".mgbak", key)) {
                    throw new IOException("encrypted backup artifact is not restorable");
                }
                String[] afterRead = NATIVE_IO.listDirectory(bundleFd);
                if (afterRead.length != 2 || !contains(afterRead, "payload.bin")
                        || !contains(afterRead, "COMPLETE")
                        || !NATIVE_IO.isDirectoryAtCurrent(parentFd, bundleFd, bundleName)) {
                    throw new IOException("bundle identity or entries changed during read");
                }
            } catch (Exception error) {
                failure = error instanceof IOException
                    ? (IOException) error : new IOException("backup bundle read failed", error);
            } finally {
                if (marker != null) Arrays.fill(marker, (byte) 0);
                int closeError = NATIVE_IO.closeDirectory(bundleFd);
                if (closeError != 0) {
                    IOException closeFailure = new IOException(
                        "cannot close backup bundle directory descriptor");
                    if (failure != null) failure.addSuppressed(closeFailure);
                    else failure = closeFailure;
                }
            }
            if (failure != null) {
                if (payload != null) Arrays.fill(payload, (byte) 0);
                throw failure;
            }
            try {
                lock.assertCurrent();
                return payload;
            } catch (IOException stale) {
                Arrays.fill(payload, (byte) 0);
                throw new IOException("backup directory lock became stale during artifact read", stale);
            }
        }
    }

    static byte[] readSourceSnapshot(DirectoryFlockLockCandidate lock,
                                     String bundleName, SecretKey key) throws IOException {
        return readSourceSnapshot(lock, bundleName, key, NATIVE_IO);
    }

    static byte[] readSourceSnapshot(DirectoryFlockLockCandidate lock,
                                     String bundleName, SecretKey key, BundleIo io)
            throws IOException {
        if (lock == null) throw new IllegalArgumentException("backup directory lock is required");
        // Keep the lock object's monitor for the complete descriptor lifetime.
        // close() is synchronized on the same object, so another thread cannot
        // release/recycle either descriptor while native relative reads run.
        synchronized (lock) {
            lock.assertCurrent();
            int pinnedDirectoryFd = lock.directoryFd();
            byte[] snapshot = readSourceSnapshot(pinnedDirectoryFd, bundleName, key, io);
            try {
                lock.assertCurrent();
                return snapshot;
            } catch (IOException stale) {
                Arrays.fill(snapshot, (byte) 0);
                throw new IOException("backup directory lock became stale during restore read", stale);
            }
        }
    }

    static byte[] readSourceSnapshot(int parentDirectoryFd, String bundleName,
                                     SecretKey key) throws IOException {
        return readSourceSnapshot(parentDirectoryFd, bundleName, key, NATIVE_IO);
    }

    static byte[] readSourceSnapshot(int parentDirectoryFd, String bundleName,
                                     SecretKey key, BundleIo io) throws IOException {
        validateName(bundleName);
        if (io == null) throw new IllegalArgumentException("bundle IO adapter is required");
        int bundleFd = io.openDirectoryAt(parentDirectoryFd, bundleName);
        if (bundleFd < 0) throw new IOException("cannot open backup bundle directory");
        byte[] result = null;
        IOException failure = null;
        try {
            result = readSourceSnapshotFromOpenedBundle(
                parentDirectoryFd, bundleFd, bundleName, key, io);
        } catch (IOException error) {
            failure = error;
        } catch (Exception error) {
            failure = new IOException("backup bundle verification failed", error);
        } finally {
            int closeResult = io.closeDirectory(bundleFd);
            if (closeResult != 0) {
                IOException closeError = new IOException(
                    "cannot close backup bundle directory descriptor");
                if (failure != null) failure.addSuppressed(closeError);
                else failure = closeError;
            }
        }
        if (failure != null) {
            if (result != null) Arrays.fill(result, (byte) 0);
            throw failure;
        }
        return result;
    }

    static byte[] readSourceSnapshotFromOpenedBundle(int parentDirectoryFd, int bundleFd,
                                                       String bundleName, SecretKey key)
            throws Exception {
        return readSourceSnapshotFromOpenedBundle(
            parentDirectoryFd, bundleFd, bundleName, key, NATIVE_IO);
    }

    static byte[] readSourceSnapshotFromOpenedBundle(int parentDirectoryFd, int bundleFd,
                                                       String bundleName, SecretKey key,
                                                       BundleIo io) throws Exception {
        validateName(bundleName);
        if (parentDirectoryFd < 0 || bundleFd < 0 || key == null || io == null) {
            throw new IllegalArgumentException(
                "pinned directory descriptors, key and bundle IO adapter are required");
        }
        if (!io.isDirectoryAtCurrent(parentDirectoryFd, bundleFd, bundleName)) {
            throw new IOException("bundle path no longer identifies the opened directory");
        }

        String[] entries = io.listDirectory(bundleFd);
        if (entries.length != 2 || !contains(entries, "payload.bin")
                || !contains(entries, "COMPLETE")) {
            throw new IOException("bundle is incomplete or contains unexpected entries");
        }

        String operationId = bundleName.substring(PREFIX.length(), bundleName.length() - SUFFIX.length());
        byte[] payload = null;
        byte[] marker = null;
        byte[] snapshot = null;
        boolean accepted = false;
        try {
            payload = io.readFileAt(
                bundleFd, "payload.bin", BackupArtifactVerifier.MAX_STORED_BYTES);
            marker = io.readFileAt(bundleFd, "COMPLETE", 1024);
            if (!ExclusiveDirectoryBundleProtocolCandidate.validates(marker, operationId, payload)) {
                throw new IOException("bundle completion marker does not match payload");
            }

            String artifactName = PREFIX + operationId + ".mgbak";
            snapshot = BackupArtifactVerifier.restoreSourceSnapshot(payload, artifactName, key);

            String[] afterRead = io.listDirectory(bundleFd);
            if (afterRead.length != 2 || !contains(afterRead, "payload.bin")
                    || !contains(afterRead, "COMPLETE")
                    || !io.isDirectoryAtCurrent(parentDirectoryFd, bundleFd, bundleName)) {
                throw new IOException("bundle identity or entries changed during restore read");
            }
            accepted = true;
            byte[] result = snapshot;
            snapshot = null;
            return result;
        } finally {
            if (payload != null) Arrays.fill(payload, (byte) 0);
            if (marker != null) Arrays.fill(marker, (byte) 0);
            if (!accepted && snapshot != null) Arrays.fill(snapshot, (byte) 0);
        }
    }

    private static void validateName(String bundleName) {
        if (bundleName == null || !bundleName.matches(
                "daily-report-migration-[a-f0-9]{32}\\.bundle")) {
            throw new IllegalArgumentException("invalid backup bundle name");
        }
    }

    private static boolean contains(String[] values, String expected) {
        for (String value : values) if (expected.equals(value)) return true;
        return false;
    }
}
