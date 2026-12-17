package dz.mukhbiri.app;

import java.io.IOException;
import java.security.MessageDigest;
import java.util.Arrays;

import javax.crypto.SecretKey;

/**
 * Validation-only end-to-end writer for the exclusive-directory bundle format.
 *
 * A bundle is considered published only after payload and COMPLETE are durable,
 * the containing directories are synced, and the guarded reader authenticates
 * and returns the exact expected source snapshot. Failures intentionally leave
 * an incomplete bundle for fail-closed recovery classification; this class
 * never silently deletes or replaces an existing bundle.
 */
final class ExclusiveDirectoryBundleWriterCandidate {
    private static final String PREFIX = "daily-report-migration-";
    private static final String SUFFIX = ".bundle";

    interface BundleWriterIo {
        int mkdirAt(int fd, String name, int mode);
        int syncDirectory(int fd);
        int openDirectoryAt(int fd, String name);
        int[] createAndSyncTracked(int fd, String name, byte[] bytes);
        int closeDirectory(int fd);
        byte[] readSourceSnapshot(DirectoryFlockLockCandidate lock, String name, SecretKey key) throws IOException;
    }
    private static final BundleWriterIo NATIVE_IO = new BundleWriterIo() {
        public int mkdirAt(int fd, String name, int mode) { return NativeRenameNoReplace.mkdirAt(fd, name, mode); }
        public int syncDirectory(int fd) { return NativeRenameNoReplace.syncDirectory(fd); }
        public int openDirectoryAt(int fd, String name) { return NativeRenameNoReplace.openDirectoryAt(fd, name); }
        public int[] createAndSyncTracked(int fd, String name, byte[] bytes) { return NativeRenameNoReplace.createAndSyncTracked(fd, name, bytes); }
        public int closeDirectory(int fd) { return NativeRenameNoReplace.closeDirectory(fd); }
        public byte[] readSourceSnapshot(DirectoryFlockLockCandidate lock, String name, SecretKey key) throws IOException {
            return BackupArtifactBundleReader.readSourceSnapshot(lock, name, key);
        }
    };
    private ExclusiveDirectoryBundleWriterCandidate() {}

    static String writeVerified(DirectoryFlockLockCandidate lock,
                                String operationId,
                                byte[] encryptedArtifact,
                                byte[] expectedSourceSnapshot,
                                SecretKey key) throws Exception {
        return writeVerified(lock, operationId, encryptedArtifact, expectedSourceSnapshot, key, NATIVE_IO);
    }

    static String writeVerified(DirectoryFlockLockCandidate lock,
                                String operationId,
                                byte[] encryptedArtifact,
                                byte[] expectedSourceSnapshot,
                                SecretKey key, BundleWriterIo io) throws Exception {
        if (io == null) throw new IllegalArgumentException("bundle writer IO adapter is required");
        if (lock == null || operationId == null
                || !operationId.matches("[a-f0-9]{32}")
                || encryptedArtifact == null || encryptedArtifact.length == 0
                || expectedSourceSnapshot == null || expectedSourceSnapshot.length == 0
                || key == null) {
            throw new IllegalArgumentException("lock, operation ID, encrypted artifact, source snapshot and key are required");
        }

        final String bundleName = PREFIX + operationId + SUFFIX;
        final String artifactName = PREFIX + operationId + ".mgbak";
        if (encryptedArtifact.length > BackupArtifactVerifier.MAX_STORED_BYTES
                || expectedSourceSnapshot.length > 25 * 1024 * 1024) {
            throw new IOException("backup bundle exceeds configured size bound");
        }

        // Authenticate the exact encrypted input before creating any filesystem object.
        if (!BackupArtifactVerifier.isRestorable(encryptedArtifact, artifactName, key)) {
            throw new IOException("encrypted backup artifact is not restorable");
        }

        synchronized (lock) {
            lock.assertCurrent();
            int parentFd = lock.directoryFd();

            int mkdirError = io.mkdirAt(parentFd, bundleName, 0700);
            if (mkdirError != 0) {
                if (mkdirError == 17) throw new IOException("backup bundle already exists; refusing replacement");
                throw new IOException("create exclusive backup bundle failed with errno=" + mkdirError);
            }

            // Persist the new directory entry before writing its contents.
            int parentSyncError = io.syncDirectory(parentFd);
            if (parentSyncError != 0) {
                throw new IOException("sync backup parent after bundle creation failed with errno=" + parentSyncError);
            }

            int bundleFd = io.openDirectoryAt(parentFd, bundleName);
            if (bundleFd < 0) {
                throw new IOException("open newly created backup bundle failed with errno=" + (-bundleFd));
            }

            Exception primary = null;
            byte[] marker = null;
            byte[] restored = null;
            try {
                lock.assertCurrent();

                int[] payloadStatus = io.createAndSyncTracked(
                    bundleFd, "payload.bin", encryptedArtifact);
                checkCreateStatus("payload.bin", payloadStatus);

                marker = ExclusiveDirectoryBundleProtocolCandidate.createMarker(
                    operationId, encryptedArtifact);
                int[] markerStatus = io.createAndSyncTracked(
                    bundleFd, "COMPLETE", marker);
                checkCreateStatus("COMPLETE", markerStatus);

                int bundleSyncError = io.syncDirectory(bundleFd);
                if (bundleSyncError != 0) {
                    throw new IOException("sync backup bundle directory failed with errno=" + bundleSyncError);
                }
                parentSyncError = io.syncDirectory(parentFd);
                if (parentSyncError != 0) {
                    throw new IOException("sync backup parent after bundle completion failed with errno=" + parentSyncError);
                }

                restored = io.readSourceSnapshot(lock, bundleName, key);
                if (!MessageDigest.isEqual(expectedSourceSnapshot, restored)) {
                    throw new IOException("restored source snapshot differs from expected source");
                }
                lock.assertCurrent();
            } catch (Exception error) {
                primary = error;
            } finally {
                if (marker != null) Arrays.fill(marker, (byte) 0);
                if (restored != null) Arrays.fill(restored, (byte) 0);
                int closeError = io.closeDirectory(bundleFd);
                if (closeError != 0) {
                    IOException closeFailure = new IOException(
                        "close completed backup bundle directory failed with errno=" + closeError);
                    if (primary != null) primary.addSuppressed(closeFailure);
                    else primary = closeFailure;
                }
            }

            if (primary != null) throw primary;
            lock.assertCurrent();
            return bundleName;
        }
    }

    private static void checkCreateStatus(String name, int[] status) throws IOException {
        if (status == null || status.length != 3) {
            throw new IOException("native create status unavailable for " + name);
        }
        int primaryError = status[0];
        int closeError = status[1];
        int created = status[2];
        if (primaryError != 0 || closeError != 0 || created != 1) {
            IOException failure = new IOException(
                "durable create failed for " + name
                    + " primary_errno=" + primaryError
                    + " close_errno=" + closeError
                    + " created=" + created);
            throw failure;
        }
    }
}
