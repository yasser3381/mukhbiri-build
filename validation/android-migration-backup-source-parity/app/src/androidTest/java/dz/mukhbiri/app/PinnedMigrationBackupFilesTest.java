package dz.mukhbiri.app;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import org.junit.Test;
import org.junit.runner.RunWith;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.UUID;

@RunWith(AndroidJUnit4.class)
public final class PinnedMigrationBackupFilesTest {
    @Test
    public void fenceAndBackupReadbackUsePinnedDirectoryAndRejectPathReplacement() throws Exception {
        File parent = new File(InstrumentationRegistry.getInstrumentation().getTargetContext().getFilesDir(),
                "pinned-backup-files-" + UUID.randomUUID().toString().replace("-", ""));
        assertTrue(parent.mkdir());
        File backup = new File(parent, "backup");
        assertTrue(backup.mkdir());
        File moved = new File(parent, "backup-original");
        DirectoryFlockLockCandidate lock = DirectoryFlockLockCandidate.acquire(backup);
        byte[] fence = "41".getBytes(StandardCharsets.US_ASCII);
        byte[] backupBytes = "encrypted-backup-fixture".getBytes(StandardCharsets.UTF_8);
        String artifact = "daily-report-migration-0123456789abcdef0123456789abcdef.mgbak";
        try {
            PinnedMigrationBackupFiles.replaceAtomically(lock, "daily-report-migration.fence", fence, 32);
            assertArrayEquals(fence, PinnedMigrationBackupFiles.read(lock, "daily-report-migration.fence", 32));
            PinnedMigrationBackupFiles.publishNoReplace(lock, artifact, backupBytes, 1024);
            assertArrayEquals(backupBytes, PinnedMigrationBackupFiles.read(lock, artifact, 1024));
            assertTrue("backup directory moved away", backup.renameTo(moved));
            assertTrue("replacement backup directory created", backup.mkdir());

            assertRejected(() -> PinnedMigrationBackupFiles.read(lock, artifact, 1024));
            assertRejected(() -> PinnedMigrationBackupFiles.publishNoReplace(
                    lock, "daily-report-migration-fedcba9876543210fedcba9876543210.mgbak",
                    backupBytes, 1024));
            assertRejected(() -> PinnedMigrationBackupFiles.replaceAtomically(
                    lock, "daily-report-migration.fence", "42".getBytes(StandardCharsets.US_ASCII), 32));

            String[] replacementEntries = backup.list();
            assertTrue("replacement directory remains untouched",
                    replacementEntries != null && replacementEntries.length == 0);
            assertTrue("original artifact remains in the pinned original directory",
                    new File(moved, artifact).isFile());
        } finally {
            lock.close();
            Arrays.fill(fence, (byte) 0);
            Arrays.fill(backupBytes, (byte) 0);
            new File(backup, "daily-report-migration.fence").delete();
            new File(backup, artifact).delete();
            backup.delete();
            new File(moved, "daily-report-migration.fence").delete();
            new File(moved, artifact).delete();
            moved.delete();
            parent.delete();
        }
    }

    private static void assertRejected(ThrowingAction action) throws Exception {
        try {
            action.run();
            fail("stale pinned directory operation must be rejected");
        } catch (java.io.IOException expected) {
            // Expected: pathname no longer identifies the locked directory inode.
        }
    }

    private interface ThrowingAction { void run() throws Exception; }
}
