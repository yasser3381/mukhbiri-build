package dz.mukhbiri.app;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import android.system.Os;
import android.system.ErrnoException;
import android.util.Log;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import org.junit.Test;
import org.junit.runner.RunWith;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.util.Arrays;
import java.util.UUID;

@RunWith(AndroidJUnit4.class)
public final class MigrationBackupSourceParityTest {
    private File newDirectory() throws Exception {
        File dir = new File(
            InstrumentationRegistry.getInstrumentation().getTargetContext().getFilesDir(),
            "migration-backup-source-parity-" + UUID.randomUUID()
        );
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
    public void exactSourcePluginPublishesExclusivelyAndNeverReplaces() throws Exception {
        File dir = newDirectory();
        String operationId = "0123456789abcdef0123456789abcdef";
        byte[] original = new byte[128];
        byte[] replacement = new byte[128];
        Arrays.fill(original, (byte) 0x41);
        Arrays.fill(replacement, (byte) 0x42);
        try {
            File target = MukhbiriMigrationBackupPlugin.writeExclusiveDurable(dir, operationId, original);
            assertArrayEquals(original, readBytes(target));
            try {
                MukhbiriMigrationBackupPlugin.writeExclusiveDurable(dir, operationId, replacement);
                fail("exclusive publication must reject an existing operation ID");
            } catch (Exception expected) {
                // The original target must remain unchanged.
            }
            assertArrayEquals(original, readBytes(target));
            File[] remaining = dir.listFiles();
            assertTrue("only the original published file should remain",
                remaining != null && remaining.length == 1 && target.equals(remaining[0]));
        } finally {
            removeTree(dir);
        }
    }


    @Test
    public void diagnoseAppPrivateHardLinkCapability() throws Exception {
        File dir = newDirectory();
        File source = new File(dir, "hard-link-source");
        File target = new File(dir, "hard-link-target");
        try {
            try (java.io.FileOutputStream output = new java.io.FileOutputStream(source)) {
                output.write(new byte[] { 0x41, 0x42, 0x43 });
                output.getFD().sync();
            }
            android.system.StructStat directoryStat = Os.stat(dir.getAbsolutePath());
            android.system.StructStat sourceStat = Os.stat(source.getAbsolutePath());
            Log.i("MigrationBackupParity", "HARDLINK_DIAG dirUid=" + directoryStat.st_uid
                + " dirMode=" + Integer.toOctalString(directoryStat.st_mode)
                + " sourceUid=" + sourceStat.st_uid
                + " sourceMode=" + Integer.toOctalString(sourceStat.st_mode)
                + " sourceDev=" + sourceStat.st_dev);
            try {
                Os.link(source.getAbsolutePath(), target.getAbsolutePath());
                android.system.StructStat targetStat = Os.stat(target.getAbsolutePath());
                Log.i("MigrationBackupParity", "HARDLINK_DIAG result=PASS sameInode="
                    + (sourceStat.st_dev == targetStat.st_dev && sourceStat.st_ino == targetStat.st_ino));
                assertTrue("hard link must reference the same inode",
                    sourceStat.st_dev == targetStat.st_dev && sourceStat.st_ino == targetStat.st_ino);
            } catch (ErrnoException error) {
                Log.i("MigrationBackupParity", "HARDLINK_DIAG result=FAIL errno=" + error.errno
                    + " message=" + error.getMessage());
                assertTrue("diagnostic must report a real errno", error.errno > 0);
            }
        } finally {
            target.delete();
            removeTree(dir);
        }
    }

    @Test
    public void exactSourcePluginDetectsDanglingSymbolicLink() throws Exception {
        File dir = newDirectory();
        String operationId = "abcdef0123456789abcdef0123456789";
        File target = new File(dir, "daily-report-migration-" + operationId + ".mgbak");
        try {
            Os.symlink(new File(dir, "missing-target").getAbsolutePath(), target.getAbsolutePath());
            assertFalse("dangling symlink must not appear to exist through File.exists()", target.exists());
            assertTrue("lstat must still identify the dangling symlink",
                MukhbiriMigrationBackupPlugin.isSymbolicLink(target));
        } finally {
            try { target.delete(); } catch (Exception ignored) {}
            removeTree(dir);
        }
    }
}
