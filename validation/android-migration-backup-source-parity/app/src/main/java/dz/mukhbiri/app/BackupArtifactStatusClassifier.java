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
