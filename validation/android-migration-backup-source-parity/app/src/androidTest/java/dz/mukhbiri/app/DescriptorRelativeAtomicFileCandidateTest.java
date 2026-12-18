package dz.mukhbiri.app;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import android.system.Os;

import org.junit.Ignore;
import org.junit.Test;
import org.junit.runner.RunWith;

import java.io.File;
import java.util.UUID;

@RunWith(AndroidJUnit4.class)
@Ignore("Rejected experimental hard-link protocol: Android API 24 returns EACCES for linkat in app-private storage; use the renameat-based candidate instead.")
public final class DescriptorRelativeAtomicFileCandidateTest {
    private static final int MAX_BYTES = 28 * 1024 * 1024;

    private File newParent() {
        File parent = new File(
                InstrumentationRegistry.getInstrumentation().getTargetContext().getFilesDir(),
                "owner-data-atomic-" + UUID.randomUUID().toString().replace("-", ""));
        assertTrue("create test parent", parent.mkdir());
        return parent;
    }

    private DirectoryFlockLockCandidate acquireLock(File parent) throws Exception {
        File lockDirectory = new File(parent, "backup-lock");
        assertTrue("create lock directory", lockDirectory.mkdir());
        return DirectoryFlockLockCandidate.acquire(lockDirectory);
    }

    @Test
    public void createsAndReplacesFileWithVerifiedBytes() throws Exception {
        File parent = newParent();
        DirectoryFlockLockCandidate lock = acquireLock(parent);
        File ownerData = new File(parent, PinnedOwnerDataDirectoryCandidate.DIRECTORY_NAME);
        try (PinnedOwnerDataDirectoryCandidate pinned =
                     PinnedOwnerDataDirectoryCandidate.acquire(lock, true)) {
            DescriptorRelativeAtomicFileCandidate store =
                    new DescriptorRelativeAtomicFileCandidate(pinned);
            byte[] first = "generation-one-مخبر".getBytes(java.nio.charset.StandardCharsets.UTF_8);
            byte[] second = "generation-two-مخبر".getBytes(java.nio.charset.StandardCharsets.UTF_8);
            store.write("journal.mke", first);
            assertArrayEquals(first, store.read("journal.mke"));
            store.write("journal.mke", second);
            assertArrayEquals(second, store.read("journal.mke"));
            assertFalse("backup removed after verified commit",
                    contains(NativeRenameNoReplace.listDirectory(pinned.directoryFd()), "journal.mke.bak"));
        } finally {
            lock.close();
            deleteTree(ownerData);
            deleteTree(new File(parent, "backup-lock"));
            parent.delete();
        }
    }

    @Test
    public void readRollsBackInterruptedReplacementWhenBackupRemains() throws Exception {
        File parent = newParent();
        DirectoryFlockLockCandidate lock = acquireLock(parent);
        File ownerData = new File(parent, PinnedOwnerDataDirectoryCandidate.DIRECTORY_NAME);
        try (PinnedOwnerDataDirectoryCandidate pinned =
                     PinnedOwnerDataDirectoryCandidate.acquire(lock, true)) {
            DescriptorRelativeAtomicFileCandidate store =
                    new DescriptorRelativeAtomicFileCandidate(pinned);
            byte[] oldBytes = "durable-old-generation".getBytes(java.nio.charset.StandardCharsets.UTF_8);
            byte[] newBytes = "uncommitted-new-generation".getBytes(java.nio.charset.StandardCharsets.UTF_8);
            store.write("journal.mke", oldBytes);

            int fd = pinned.directoryFd();
            assertEqualsZero(NativeRenameNoReplace.linkAt(fd, "journal.mke", "journal.mke.bak"));
            assertEqualsZero(NativeRenameNoReplace.syncDirectory(fd));
            assertEqualsZero(NativeRenameNoReplace.unlinkAt(fd, "journal.mke"));
            assertEqualsZero(NativeRenameNoReplace.syncDirectory(fd));
            int[] created = NativeRenameNoReplace.createAndSyncTracked(fd, "interrupted.tmp", newBytes);
            assertTrue(created != null && created.length == 3 && created[0] == 0
                    && created[1] == 0 && created[2] == 1);
            assertEqualsZero(NativeRenameNoReplace.linkAt(fd, "interrupted.tmp", "journal.mke"));
            assertEqualsZero(NativeRenameNoReplace.syncDirectory(fd));

            assertArrayEquals("backup generation wins after interrupted commit",
                    oldBytes, store.read("journal.mke"));
            assertFalse(contains(NativeRenameNoReplace.listDirectory(fd), "journal.mke.bak"));
            assertEqualsZero(NativeRenameNoReplace.unlinkAt(fd, "interrupted.tmp"));
            assertEqualsZero(NativeRenameNoReplace.syncDirectory(fd));
        } finally {
            lock.close();
            deleteTree(ownerData);
            deleteTree(new File(parent, "backup-lock"));
            parent.delete();
        }
    }

    @Test
    public void hardLinkPrimitiveRejectsSymbolicLinkSource() throws Exception {
        File parent = newParent();
        DirectoryFlockLockCandidate lock = acquireLock(parent);
        File ownerData = new File(parent, PinnedOwnerDataDirectoryCandidate.DIRECTORY_NAME);
        try (PinnedOwnerDataDirectoryCandidate pinned =
                     PinnedOwnerDataDirectoryCandidate.acquire(lock, true)) {
            int fd = pinned.directoryFd();
            int[] created = NativeRenameNoReplace.createAndSyncTracked(
                    fd, "real-file", new byte[] {1, 2, 3});
            assertTrue(created != null && created.length == 3 && created[0] == 0
                    && created[1] == 0 && created[2] == 1);
            Os.symlink("real-file", new File(ownerData, "symbolic-file").getAbsolutePath());
            int error = NativeRenameNoReplace.linkAt(fd, "symbolic-file", "copied-link");
            assertTrue("symlink source must fail closed", error == 22);
            assertFalse(contains(NativeRenameNoReplace.listDirectory(fd), "copied-link"));
        } finally {
            lock.close();
            deleteTree(ownerData);
            deleteTree(new File(parent, "backup-lock"));
            parent.delete();
        }
    }

    private static boolean contains(String[] values, String target) {
        if (values == null) return false;
        for (String value : values) if (target.equals(value)) return true;
        return false;
    }

    private static void assertEqualsZero(int value) {
        assertTrue("native operation error=" + value, value == 0);
    }

    private static void deleteTree(File file) {
        if (file == null || !file.exists()) return;
        File[] children = file.listFiles();
        if (children != null) for (File child : children) deleteTree(child);
        file.delete();
    }
}
