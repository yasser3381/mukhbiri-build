package dz.mukhbiri.app;

import static org.junit.Assert.*;

import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import android.system.Os;

import org.junit.Test;
import org.junit.runner.RunWith;

import java.io.File;
import java.io.FileOutputStream;
import java.util.UUID;

@RunWith(AndroidJUnit4.class)
public final class BackupArtifactStatusClassifierTest {
    private File newDirectory() {
        File dir = new File(InstrumentationRegistry.getInstrumentation().getTargetContext().getFilesDir(),
            "backup-status-classifier-" + UUID.randomUUID());
        assertTrue(dir.mkdir());
        return dir;
    }

    private File write(File dir, String name, byte[] bytes) throws Exception {
        File file = new File(dir, name);
        try (FileOutputStream output = new FileOutputStream(file)) {
            output.write(bytes);
            output.getFD().sync();
        }
        return file;
    }

    private void removeTree(File file) {
        if (file == null || !file.exists()) return;
        File[] children = file.listFiles();
        if (children != null) for (File child : children) removeTree(child);
        file.delete();
    }

    private BackupArtifactStatusClassifier.ArtifactVerifier acceptsNonEmptyFiles() {
        return file -> file.isFile() && file.length() >= 8;
    }

    @Test
    public void emptyDirectoryIsEmpty() {
        File dir = newDirectory();
        try {
            assertEquals(BackupArtifactStatusClassifier.State.EMPTY,
                BackupArtifactStatusClassifier.classify(dir, true, acceptsNonEmptyFiles()));
        } finally {
            removeTree(dir);
        }
    }

    @Test
    public void verifierAcceptedArtifactCanBeReportedPresent() throws Exception {
        File dir = newDirectory();
        try {
            write(dir, "daily-report-migration-0123456789abcdef0123456789abcdef.mgbak",
                new byte[] {1,2,3,4,5,6,7,8});
            assertEquals(BackupArtifactStatusClassifier.State.BACKUPS_PRESENT,
                BackupArtifactStatusClassifier.classify(dir, true, acceptsNonEmptyFiles()));
        } finally {
            removeTree(dir);
        }
    }

    @Test
    public void truncatedArtifactRequiresRecovery() throws Exception {
        File dir = newDirectory();
        try {
            write(dir, "daily-report-migration-0123456789abcdef0123456789abcdef.mgbak",
                new byte[] {1,2,3});
            assertEquals(BackupArtifactStatusClassifier.State.RECOVERY_REQUIRED,
                BackupArtifactStatusClassifier.classify(dir, true, acceptsNonEmptyFiles()));
        } finally {
            removeTree(dir);
        }
    }

    @Test
    public void orphanTemporaryFileRequiresRecoveryEvenBesideValidBackup() throws Exception {
        File dir = newDirectory();
        try {
            write(dir, "daily-report-migration-0123456789abcdef0123456789abcdef.mgbak",
                new byte[] {1,2,3,4,5,6,7,8});
            write(dir, ".daily-report-migration-0123456789abcdef0123456789abcdef.tmp",
                new byte[] {1,2,3,4});
            assertEquals(BackupArtifactStatusClassifier.State.RECOVERY_REQUIRED,
                BackupArtifactStatusClassifier.classify(dir, true, acceptsNonEmptyFiles()));
        } finally {
            removeTree(dir);
        }
    }

    @Test
    public void missingOrUnusableKeyRequiresRecoveryWhenArtifactExists() throws Exception {
        File dir = newDirectory();
        try {
            write(dir, "daily-report-migration-0123456789abcdef0123456789abcdef.mgbak",
                new byte[] {1,2,3,4,5,6,7,8});
            assertEquals(BackupArtifactStatusClassifier.State.RECOVERY_REQUIRED,
                BackupArtifactStatusClassifier.classify(dir, false, acceptsNonEmptyFiles()));
        } finally {
            removeTree(dir);
        }
    }

    @Test
    public void verifierFailureRequiresRecovery() throws Exception {
        File dir = newDirectory();
        try {
            write(dir, "daily-report-migration-0123456789abcdef0123456789abcdef.mgbak",
                new byte[] {1,2,3,4,5,6,7,8});
            BackupArtifactStatusClassifier.ArtifactVerifier verifier = file -> {
                throw new java.io.IOException("simulated authentication failure");
            };
            assertEquals(BackupArtifactStatusClassifier.State.RECOVERY_REQUIRED,
                BackupArtifactStatusClassifier.classify(dir, true, verifier));
        } finally {
            removeTree(dir);
        }
    }

    @Test
    public void symbolicLinkArtifactRequiresRecovery() throws Exception {
        File dir = newDirectory();
        File outside = new File(dir.getParentFile(), "outside-" + UUID.randomUUID());
        try {
            write(outside.getParentFile(), outside.getName(), new byte[] {1,2,3,4,5,6,7,8});
            File link = new File(dir, "daily-report-migration-0123456789abcdef0123456789abcdef.mgbak");
            Os.symlink(outside.getAbsolutePath(), link.getAbsolutePath());
            assertEquals(BackupArtifactStatusClassifier.State.RECOVERY_REQUIRED,
                BackupArtifactStatusClassifier.classify(dir, true, acceptsNonEmptyFiles()));
        } finally {
            removeTree(dir);
            outside.delete();
        }
    }
}
