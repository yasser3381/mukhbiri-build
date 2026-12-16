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

    private BackupArtifactBundleReader() {}

    static byte[] readSourceSnapshot(int parentDirectoryFd, String bundleName,
                                     SecretKey key) throws IOException {
        validateName(bundleName);
        int bundleFd = NativeRenameNoReplace.openDirectoryAt(parentDirectoryFd, bundleName);
        if (bundleFd < 0) throw new IOException("cannot open backup bundle directory");
        byte[] result = null;
        IOException failure = null;
        try {
            result = readSourceSnapshotFromOpenedBundle(parentDirectoryFd, bundleFd, bundleName, key);
        } catch (IOException error) {
            failure = error;
        } catch (Exception error) {
            failure = new IOException("backup bundle verification failed", error);
        } finally {
            int closeResult = NativeRenameNoReplace.closeDirectory(bundleFd);
            if (closeResult != 0) {
                IOException closeError = new IOException("cannot close backup bundle directory descriptor");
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
                                                       String bundleName, SecretKey key) throws Exception {
        validateName(bundleName);
        if (parentDirectoryFd < 0 || bundleFd < 0 || key == null) {
            throw new IllegalArgumentException("pinned directory descriptors and key are required");
        }
        if (!NativeRenameNoReplace.isDirectoryAtCurrent(parentDirectoryFd, bundleFd, bundleName)) {
            throw new IOException("bundle path no longer identifies the opened directory");
        }

        String[] entries = NativeRenameNoReplace.listDirectory(bundleFd);
        if (entries.length != 2 || !contains(entries, "payload.bin") || !contains(entries, "COMPLETE")) {
            throw new IOException("bundle is incomplete or contains unexpected entries");
        }

        String operationId = bundleName.substring(PREFIX.length(), bundleName.length() - SUFFIX.length());
        byte[] payload = null;
        byte[] marker = null;
        byte[] snapshot = null;
        boolean accepted = false;
        try {
            payload = NativeRenameNoReplace.readFileAt(
                bundleFd, "payload.bin", BackupArtifactVerifier.MAX_STORED_BYTES);
            marker = NativeRenameNoReplace.readFileAt(bundleFd, "COMPLETE", 1024);
            if (!ExclusiveDirectoryBundleProtocolCandidate.validates(marker, operationId, payload)) {
                throw new IOException("bundle completion marker does not match payload");
            }

            String artifactName = PREFIX + operationId + ".mgbak";
            snapshot = BackupArtifactVerifier.restoreSourceSnapshot(payload, artifactName, key);

            String[] afterRead = NativeRenameNoReplace.listDirectory(bundleFd);
            if (afterRead.length != 2 || !contains(afterRead, "payload.bin")
                    || !contains(afterRead, "COMPLETE")
                    || !NativeRenameNoReplace.isDirectoryAtCurrent(
                        parentDirectoryFd, bundleFd, bundleName)) {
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
