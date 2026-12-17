package dz.mukhbiri.app;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import android.system.Os;

import org.junit.Test;
import org.junit.runner.RunWith;

import java.io.File;
import java.io.IOException;
import java.util.UUID;

@RunWith(AndroidJUnit4.class)
public final class PinnedOwnerDataDirectoryCandidateTest {
    private File newParent() {
        File parent = new File(
                InstrumentationRegistry.getInstrumentation().getTargetContext().getFilesDir(),
                "owner-data-pin-" + UUID.randomUUID().toString().replace("-", ""));
        assertTrue("create test parent", parent.mkdir());
        return parent;
    }

    private DirectoryFlockLockCandidate acquireLock(File parent) throws Exception {
        File lockDirectory = new File(parent, "backup-lock");
        assertTrue("create lock directory", lockDirectory.mkdir());
        return DirectoryFlockLockCandidate.acquire(lockDirectory);
    }

    @Test
    public void createsFirstOwnerDataDirectoryUnderHeldParentLock() throws Exception {
        File parent = newParent();
        DirectoryFlockLockCandidate lock = acquireLock(parent);
        File ownerData = new File(parent, PinnedOwnerDataDirectoryCandidate.DIRECTORY_NAME);
        try {
            assertFalse(ownerData.exists());
            try (PinnedOwnerDataDirectoryCandidate pinned =
                         PinnedOwnerDataDirectoryCandidate.acquire(lock, true)) {
                pinned.assertCurrent();
                assertTrue(ownerData.isDirectory());
                assertTrue(pinned.directoryFd() >= 0);
            }
        } finally {
            lock.close();
            ownerData.delete();
            new File(parent, "backup-lock").delete();
            parent.delete();
        }
    }

    @Test
    public void refusesMissingOwnerDataDirectoryWhenCreationIsNotAllowed() throws Exception {
        File parent = newParent();
        DirectoryFlockLockCandidate lock = acquireLock(parent);
        try {
            boolean rejected = false;
            try {
                PinnedOwnerDataDirectoryCandidate.acquire(lock, false);
            } catch (IOException expected) {
                rejected = true;
            }
            assertTrue("missing directory must fail closed", rejected);
        } finally {
            lock.close();
            new File(parent, "backup-lock").delete();
            parent.delete();
        }
    }

    @Test
    public void rejectsOwnerDataDirectoryInodeReplacement() throws Exception {
        File parent = newParent();
        File ownerData = new File(parent, PinnedOwnerDataDirectoryCandidate.DIRECTORY_NAME);
        assertTrue(ownerData.mkdir());
        DirectoryFlockLockCandidate lock = acquireLock(parent);
        File moved = new File(parent, "owner-data-original");
        try (PinnedOwnerDataDirectoryCandidate pinned =
                     PinnedOwnerDataDirectoryCandidate.acquire(lock, false)) {
            pinned.assertCurrent();
            assertTrue("move original OwnerData directory", ownerData.renameTo(moved));
            assertTrue("install replacement OwnerData directory", ownerData.mkdir());
            boolean rejected = false;
            try {
                pinned.assertCurrent();
            } catch (IOException expected) {
                rejected = true;
            }
            assertTrue("replacement inode must be rejected", rejected);
        } finally {
            lock.close();
            ownerData.delete();
            moved.delete();
            new File(parent, "backup-lock").delete();
            parent.delete();
        }
    }

    @Test
    public void refusesSymbolicLinkAsOwnerDataDirectory() throws Exception {
        File parent = newParent();
        File target = new File(parent, "symlink-target");
        assertTrue(target.mkdir());
        Os.symlink(target.getAbsolutePath(),
                new File(parent, PinnedOwnerDataDirectoryCandidate.DIRECTORY_NAME).getAbsolutePath());
        DirectoryFlockLockCandidate lock = acquireLock(parent);
        try {
            boolean rejected = false;
            try {
                PinnedOwnerDataDirectoryCandidate.acquire(lock, false);
            } catch (IOException expected) {
                rejected = true;
            }
            assertTrue("symlink directory must fail closed", rejected);
        } finally {
            lock.close();
            new File(parent, PinnedOwnerDataDirectoryCandidate.DIRECTORY_NAME).delete();
            target.delete();
            new File(parent, "backup-lock").delete();
            parent.delete();
        }
    }
}
