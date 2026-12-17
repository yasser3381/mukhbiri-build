package dz.mukhbiri.app;

import android.system.ErrnoException;
import android.system.Os;
import android.system.OsConstants;
import android.system.StructStat;

import java.io.File;

/**
 * Conservative status classifier for migration-backup artifacts.
 *
 * A filename is never proof that a backup is restorable. Callers must supply
 * a verifier that performs the same bounded read, decryption/authentication,
 * strict decoding, and envelope validation required by the read path.
 */
final class BackupArtifactStatusClassifier {
    enum State {
        EMPTY,
        BACKUPS_PRESENT,
        RECOVERY_REQUIRED
    }

    interface ArtifactVerifier {
        boolean isRestorable(File artifact) throws Exception;
    }

    private BackupArtifactStatusClassifier() {}

    static State classifyPinned(File directory, boolean keyUsable,
                                javax.crypto.SecretKey key) {
        if (directory == null) return State.RECOVERY_REQUIRED;
        int directoryFd = NativeRenameNoReplace.openDirectory(directory);
        if (directoryFd < 0) return State.RECOVERY_REQUIRED;
        State state;
        try {
            state = classifyPinnedDirectoryFd(directoryFd, keyUsable, key);
        } finally {
            int closeError = NativeRenameNoReplace.closeDirectory(directoryFd);
            if (closeError != 0) state = State.RECOVERY_REQUIRED;
        }
        return state;
    }

    static State classifyPinnedDirectoryFd(int directoryFd, boolean keyUsable,
                                           javax.crypto.SecretKey key) {
        if (directoryFd < 0) return State.RECOVERY_REQUIRED;
        try {
            String[] names = NativeRenameNoReplace.listDirectory(directoryFd);
            boolean foundArtifact = false;
            boolean foundRestorableBackup = false;
            for (String name : names) {
                boolean backup = name.endsWith(".mgbak");
                boolean temporary = name.endsWith(".tmp");
                boolean bundle = name.endsWith(".bundle");
                if (!backup && !temporary && !bundle) continue;
                foundArtifact = true;
                if (temporary || !keyUsable || key == null) return State.RECOVERY_REQUIRED;
                if (bundle) {
                    if (!isRestorableBundle(directoryFd, name, key)) {
                        return State.RECOVERY_REQUIRED;
                    }
                    foundRestorableBackup = true;
                    continue;
                }
                byte[] stored = NativeRenameNoReplace.readFileAt(
                    directoryFd, name, BackupArtifactVerifier.MAX_STORED_BYTES);
                try {
                    if (!BackupArtifactVerifier.isRestorable(stored, name, key)) {
                        return State.RECOVERY_REQUIRED;
                    }
                } finally {
                    java.util.Arrays.fill(stored, (byte) 0);
                }
                foundRestorableBackup = true;
            }
            if (!foundArtifact) return State.EMPTY;
            return foundRestorableBackup ? State.BACKUPS_PRESENT : State.RECOVERY_REQUIRED;
        } catch (Exception error) {
            return State.RECOVERY_REQUIRED;
        }
    }

    private static boolean isRestorableBundle(int parentFd, String bundleName,
                                              javax.crypto.SecretKey key) {
        final String prefix = "daily-report-migration-";
        final String suffix = ".bundle";
        if (!bundleName.startsWith(prefix) || !bundleName.endsWith(suffix)) return false;
        String operationId = bundleName.substring(prefix.length(),
            bundleName.length() - suffix.length());
        if (!operationId.matches("[a-f0-9]{32}")) return false;

        int bundleFd = NativeRenameNoReplace.openDirectoryAt(parentFd, bundleName);
        if (bundleFd < 0) return false;
        byte[] payload = null;
        byte[] marker = null;
        boolean valid = false;
        try {
            if (!NativeRenameNoReplace.isDirectoryAtCurrent(parentFd, bundleFd, bundleName)) {
                return false;
            }
            String[] entries = NativeRenameNoReplace.listDirectory(bundleFd);
            if (entries.length != 2
                    || !contains(entries, "payload.bin")
                    || !contains(entries, "COMPLETE")) return false;
            payload = NativeRenameNoReplace.readFileAt(
                bundleFd, "payload.bin", BackupArtifactVerifier.MAX_STORED_BYTES);
            marker = NativeRenameNoReplace.readFileAt(bundleFd, "COMPLETE", 1024);
            if (!ExclusiveDirectoryBundleProtocolCandidate.validates(marker, operationId, payload)) {
                return false;
            }
            String artifactName = prefix + operationId + ".mgbak";
            valid = BackupArtifactVerifier.isRestorable(payload, artifactName, key);
            String[] afterRead = NativeRenameNoReplace.listDirectory(bundleFd);
            valid = valid && afterRead.length == 2
                && contains(afterRead, "payload.bin") && contains(afterRead, "COMPLETE")
                && NativeRenameNoReplace.isDirectoryAtCurrent(parentFd, bundleFd, bundleName);
        } catch (Exception error) {
            valid = false;
        } finally {
            if (payload != null) java.util.Arrays.fill(payload, (byte) 0);
            if (marker != null) java.util.Arrays.fill(marker, (byte) 0);
            if (NativeRenameNoReplace.closeDirectory(bundleFd) != 0) valid = false;
        }
        return valid;
    }

    private static boolean contains(String[] values, String expected) {
        for (String value : values) if (expected.equals(value)) return true;
        return false;
    }

    static State classify(File directory, boolean keyUsable, ArtifactVerifier verifier) {
        if (directory == null || verifier == null) return State.RECOVERY_REQUIRED;
        try {
            if (isSymbolicLink(directory) || !directory.isDirectory()) {
                return State.RECOVERY_REQUIRED;
            }
            File[] entries = directory.listFiles();
            if (entries == null) return State.RECOVERY_REQUIRED;

            boolean foundArtifact = false;
            boolean foundRestorableBackup = false;
            for (File entry : entries) {
                String name = entry.getName();
                boolean backup = name.endsWith(".mgbak");
                boolean temporary = name.endsWith(".tmp");
                if (!backup && !temporary) continue;

                foundArtifact = true;
                // A temporary file is never a completed backup. Preserve it for recovery.
                if (temporary || isSymbolicLink(entry) || !entry.isFile() || !keyUsable) {
                    return State.RECOVERY_REQUIRED;
                }
                if (!verifier.isRestorable(entry)) {
                    return State.RECOVERY_REQUIRED;
                }
                foundRestorableBackup = true;
            }

            if (!foundArtifact) return State.EMPTY;
            return foundRestorableBackup ? State.BACKUPS_PRESENT : State.RECOVERY_REQUIRED;
        } catch (Exception error) {
            // Failure to inspect or verify must never be represented as EMPTY or healthy.
            return State.RECOVERY_REQUIRED;
        }
    }

    private static boolean isSymbolicLink(File file) throws ErrnoException {
        StructStat stat = Os.lstat(file.getAbsolutePath());
        return (stat.st_mode & OsConstants.S_IFMT) == OsConstants.S_IFLNK;
    }
}
