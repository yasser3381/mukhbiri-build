package dz.mukhbiri.app;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import org.junit.Test;
import org.junit.runner.RunWith;

import java.io.File;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

@RunWith(AndroidJUnit4.class)
public final class MigrationBackupDirectoryFlockTest {
    @Test
    public void independentDirectoryHandlesSerializeAndRelease() throws Exception {
        File root = new File(InstrumentationRegistry.getInstrumentation().getTargetContext().getFilesDir(),
                "directory-flock-" + UUID.randomUUID().toString().replace("-", ""));
        assertTrue(root.mkdir());
        DirectoryFlockLockCandidate first = DirectoryFlockLockCandidate.acquire(root);
        CountDownLatch attempting = new CountDownLatch(1);
        CountDownLatch acquired = new CountDownLatch(1);
        AtomicReference<Throwable> failure = new AtomicReference<>();
        Thread contender = new Thread(() -> {
            attempting.countDown();
            try (DirectoryFlockLockCandidate ignored = DirectoryFlockLockCandidate.acquire(root)) {
                acquired.countDown();
            } catch (Throwable error) {
                failure.set(error);
            }
        }, "migration-backup-lock-contender");
        try {
            first.assertCurrent();
            contender.start();
            assertTrue("contender started", attempting.await(5, TimeUnit.SECONDS));
            assertFalse("second independent open-file description must wait for flock",
                    acquired.await(200, TimeUnit.MILLISECONDS));
            first.close();
            assertTrue("contender acquires after release", acquired.await(5, TimeUnit.SECONDS));
            contender.join(5000);
            assertFalse("contender terminated", contender.isAlive());
            assertTrue("no contender failure: " + failure.get(), failure.get() == null);
        } finally {
            try { first.close(); } catch (Exception ignored) {}
            if (contender.isAlive()) contender.interrupt();
            root.delete();
        }
    }

    @Test
    public void pinnedChildIdentityRejectsReplacement() throws Exception {
        File parent = new File(InstrumentationRegistry.getInstrumentation().getTargetContext().getFilesDir(),
                "directory-flock-replace-" + UUID.randomUUID().toString().replace("-", ""));
        assertTrue(parent.mkdir());
        File child = new File(parent, "backup-root");
        assertTrue(child.mkdir());
        DirectoryFlockLockCandidate lock = DirectoryFlockLockCandidate.acquire(child);
        File moved = new File(parent, "backup-root-old");
        try {
            lock.assertCurrent();
            assertTrue("move original child", child.renameTo(moved));
            assertTrue("install replacement child", child.mkdir());
            boolean rejected = false;
            try { lock.assertCurrent(); } catch (java.io.IOException expected) { rejected = true; }
            assertTrue("replacement pathname must not pass pinned inode validation", rejected);
        } finally {
            lock.close();
            child.delete();
            moved.delete();
            parent.delete();
        }
    }
    @Test
    public void pinnedParentIdentityRejectsParentPathReplacement() throws Exception {
        File files = InstrumentationRegistry.getInstrumentation().getTargetContext().getFilesDir();
        File parent = new File(files, "directory-flock-parent-" + UUID.randomUUID().toString().replace("-", ""));
        assertTrue(parent.mkdir());
        File child = new File(parent, "backup-root");
        assertTrue(child.mkdir());
        DirectoryFlockLockCandidate lock = DirectoryFlockLockCandidate.acquire(child);
        File movedParent = new File(files, parent.getName() + "-old");
        try {
            lock.assertCurrent();
            assertTrue("move original parent", parent.renameTo(movedParent));
            assertTrue("install replacement parent", parent.mkdir());
            assertTrue("install replacement child", new File(parent, "backup-root").mkdir());
            boolean rejected = false;
            try { lock.assertCurrent(); } catch (java.io.IOException expected) { rejected = true; }
            assertTrue("replacement parent pathname must not pass pinned inode validation", rejected);
        } finally {
            lock.close();
            new File(parent, "backup-root").delete();
            parent.delete();
            new File(movedParent, "backup-root").delete();
            movedParent.delete();
        }
    }

    @Test
    public void pluginDestructionReleasesEveryHeldDirectoryLock() throws Exception {
        File root = new File(InstrumentationRegistry.getInstrumentation().getTargetContext().getFilesDir(),
                "directory-flock-destroy-" + UUID.randomUUID().toString().replace("-", ""));
        assertTrue(root.mkdir());
        DirectoryFlockLockCandidate held = DirectoryFlockLockCandidate.acquire(root);
        MukhbiriMigrationBackupLockPlugin plugin = new MukhbiriMigrationBackupLockPlugin();
        java.lang.reflect.Field field = MukhbiriMigrationBackupLockPlugin.class.getDeclaredField("heldLocks");
        field.setAccessible(true);
        @SuppressWarnings("unchecked")
        java.util.Map<String, DirectoryFlockLockCandidate> heldLocks =
                (java.util.Map<String, DirectoryFlockLockCandidate>) field.get(plugin);
        heldLocks.put("lifecycle-test-token", held);
        try {
            plugin.handleOnDestroy();
            try (DirectoryFlockLockCandidate contender = DirectoryFlockLockCandidate.acquire(root)) {
                contender.assertCurrent();
            }
            boolean closed = false;
            try { held.assertOpen(); } catch (IllegalStateException expected) { closed = true; }
            assertTrue("plugin destruction closes the held native lock", closed);
        } finally {
            try { held.close(); } catch (Exception ignored) {}
            root.delete();
        }
    }

}
