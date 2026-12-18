package dz.mukhbiri.app;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import android.system.Os;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import org.junit.Test;
import org.junit.runner.RunWith;
import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.io.ByteArrayOutputStream;
import java.io.FileInputStream;
import java.util.UUID;

@RunWith(AndroidJUnit4.class)
public final class MigrationBackupStorageTest {
    private File newDirectory() throws Exception {
        File dir = new File(InstrumentationRegistry.getInstrumentation().getTargetContext().getCacheDir(),
            "migration-backup-test-" + UUID.randomUUID());
        assertTrue("test directory must be created", dir.mkdir());
        return dir;
    }

    private byte[] readBytes(File file) throws Exception {
        try (FileInputStream input = new FileInputStream(file);
             ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[1024];
            int count;
            while ((count = input.read(buffer)) != -1) output.write(buffer, 0, count);
            return output.toByteArray();
        }
    }

    private void removeTree(File file) {
        if (file == null || !file.exists()) return;
        File[] children = file.listFiles();
        if (children != null) for (File child : children) removeTree(child);
        file.delete();
    }

    @Test
    public void exclusivePublicationNeverReplacesExistingBackup() throws Exception {
        File dir = newDirectory();
        String operationId = "0123456789abcdef0123456789abcdef";
        byte[] original = "first-verified-backup".getBytes(StandardCharsets.UTF_8);
        byte[] replacement = "must-not-replace".getBytes(StandardCharsets.UTF_8);
        try {
            File target = MukhbiriMigrationBackupPlugin.writeExclusiveDurable(dir, operationId, original);
            assertArrayEquals(original, readBytes(target));
            try {
                MukhbiriMigrationBackupPlugin.writeExclusiveDurable(dir, operationId, replacement);
                fail("exclusive publication must reject an existing operation ID");
            } catch (Exception expected) {
                // Existing backup is retained; no replace operation is permitted.
            }
            assertArrayEquals(original, Files.readAllBytes(target.toPath()));
            File[] remaining = dir.listFiles();
            assertTrue("temporary publication files must be cleaned after a rejected duplicate",
                remaining != null && remaining.length == 1 && target.equals(remaining[0]));
        } finally {
            removeTree(dir);
        }
    }

    @Test
    public void detectsDanglingSymbolicLinkAsUnsafe() throws Exception {
        File dir = newDirectory();
        String operationId = "abcdef0123456789abcdef0123456789";
        File target = new File(dir, "daily-report-migration-" + operationId + ".mgbak");
        try {
            Os.symlink(new File(dir, "missing-target").getAbsolutePath(), target.getAbsolutePath());
            assertFalse("dangling symlink must not appear to exist through File.exists()", target.exists());
            assertTrue("lstat must still identify the dangling symlink",
                MukhbiriMigrationBackupPlugin.isSymbolicLink(target));
        } finally {
            Os.unlink(target.getAbsolutePath());
            removeTree(dir);
        }
    }
}
