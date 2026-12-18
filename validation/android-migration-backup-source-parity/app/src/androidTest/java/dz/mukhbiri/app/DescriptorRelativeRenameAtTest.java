package dz.mukhbiri.app;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import org.junit.Test;
import org.junit.runner.RunWith;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.util.UUID;

@RunWith(AndroidJUnit4.class)
public final class DescriptorRelativeRenameAtTest {
    @Test
    public void renameAtAtomicallyReplacesExistingTargetAndConsumesSource() throws Exception {
        File parent = new File(
                InstrumentationRegistry.getInstrumentation().getTargetContext().getFilesDir(),
                "renameat-test-" + UUID.randomUUID().toString().replace("-", ""));
        assertTrue(parent.mkdir());
        File lockDirectory = new File(parent, "backup-lock");
        assertTrue(lockDirectory.mkdir());
        File ownerDirectory = new File(parent, PinnedOwnerDataDirectoryCandidate.DIRECTORY_NAME);
        DirectoryFlockLockCandidate lock = DirectoryFlockLockCandidate.acquire(lockDirectory);
        try (PinnedOwnerDataDirectoryCandidate pinned =
                     PinnedOwnerDataDirectoryCandidate.acquire(lock, true)) {
            int fd = pinned.directoryFd();
            byte[] oldBytes = "old-generation".getBytes(StandardCharsets.UTF_8);
            byte[] newBytes = "new-generation-مخبر".getBytes(StandardCharsets.UTF_8);
            int[] oldStatus = NativeRenameNoReplace.createAndSyncTracked(fd, "target", oldBytes);
            int[] newStatus = NativeRenameNoReplace.createAndSyncTracked(fd, "replacement.tmp", newBytes);
            assertTrue(oldStatus != null && oldStatus.length == 3 && oldStatus[0] == 0
                    && oldStatus[1] == 0 && oldStatus[2] == 1);
            assertTrue(newStatus != null && newStatus.length == 3 && newStatus[0] == 0
                    && newStatus[1] == 0 && newStatus[2] == 1);

            assertTrue("renameat replacement must succeed",
                    NativeRenameNoReplace.renameAtReplace(fd, "replacement.tmp", "target") == 0);
            assertArrayEquals(newBytes, NativeRenameNoReplace.readFileAt(fd, "target", 1024));
            String[] names = NativeRenameNoReplace.listDirectory(fd);
            assertFalse("source name consumed by rename", contains(names, "replacement.tmp"));
            assertTrue("target remains published", contains(names, "target"));
            assertTrue("pinned directory remains current", NativeRenameNoReplace.isDirectoryAtCurrent(
                    lock.parentFd(), fd, PinnedOwnerDataDirectoryCandidate.DIRECTORY_NAME));
        } finally {
            lock.close();
            deleteTree(ownerDirectory);
            deleteTree(lockDirectory);
            parent.delete();
        }
    }

    @Test
    public void renameAtPublishesWhenTargetDoesNotYetExist() throws Exception {
        File parent = new File(
                InstrumentationRegistry.getInstrumentation().getTargetContext().getFilesDir(),
                "renameat-first-" + UUID.randomUUID().toString().replace("-", ""));
        assertTrue(parent.mkdir());
        File lockDirectory = new File(parent, "backup-lock");
        assertTrue(lockDirectory.mkdir());
        File ownerDirectory = new File(parent, PinnedOwnerDataDirectoryCandidate.DIRECTORY_NAME);
        DirectoryFlockLockCandidate lock = DirectoryFlockLockCandidate.acquire(lockDirectory);
        try (PinnedOwnerDataDirectoryCandidate pinned =
                     PinnedOwnerDataDirectoryCandidate.acquire(lock, true)) {
            int fd = pinned.directoryFd();
            byte[] bytes = "first-generation".getBytes(StandardCharsets.UTF_8);
            int[] status = NativeRenameNoReplace.createAndSyncTracked(fd, "first.tmp", bytes);
            assertTrue(status != null && status.length == 3 && status[0] == 0
                    && status[1] == 0 && status[2] == 1);
            assertTrue(NativeRenameNoReplace.renameAtReplace(fd, "first.tmp", "target") == 0);
            assertArrayEquals(bytes, NativeRenameNoReplace.readFileAt(fd, "target", 1024));
        } finally {
            lock.close();
            deleteTree(ownerDirectory);
            deleteTree(lockDirectory);
            parent.delete();
        }
    }

    private static boolean contains(String[] values, String target) {
        if (values == null) return false;
        for (String value : values) if (target.equals(value)) return true;
        return false;
    }

    private static void deleteTree(File file) {
        if (file == null || !file.exists()) return;
        File[] children = file.listFiles();
        if (children != null) for (File child : children) deleteTree(child);
        file.delete();
    }
}