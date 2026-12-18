package dz.mukhbiri.app;

import static org.junit.Assert.assertArrayEquals;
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


    @Test
    public void separateAndroidProcessWaitsForDirectoryFlockRelease() throws Exception {
        android.content.Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        File root = new File(context.getFilesDir(),
                "directory-flock-cross-process-" + UUID.randomUUID().toString().replace("-", ""));
        assertTrue(root.mkdir());
        DirectoryFlockLockCandidate first = DirectoryFlockLockCandidate.acquire(root);
        CountDownLatch acquired = new CountDownLatch(1);
        CountDownLatch released = new CountDownLatch(1);
        AtomicReference<Integer> contenderPid = new AtomicReference<>();
        AtomicReference<String> remoteError = new AtomicReference<>();
        android.os.Handler callbackHandler = new android.os.Handler(android.os.Looper.getMainLooper());
        android.os.Messenger reply = new android.os.Messenger(new android.os.Handler(callbackHandler.getLooper(), message -> {
            if (message.getData().containsKey(MigrationBackupLockContenderService.ERROR)) {
                remoteError.set(message.getData().getString(MigrationBackupLockContenderService.ERROR));
            }
            contenderPid.set(message.getData().getInt(MigrationBackupLockContenderService.PID));
            if (message.what == MigrationBackupLockContenderService.ACQUIRED) acquired.countDown();
            if (message.what == MigrationBackupLockContenderService.RELEASED) released.countDown();
            return true;
        }));
        java.util.concurrent.CountDownLatch connected = new java.util.concurrent.CountDownLatch(1);
        AtomicReference<android.os.Messenger> remote = new AtomicReference<>();
        android.content.ServiceConnection connection = new android.content.ServiceConnection() {
            @Override public void onServiceConnected(android.content.ComponentName name, android.os.IBinder binder) {
                remote.set(new android.os.Messenger(binder));
                connected.countDown();
            }
            @Override public void onServiceDisconnected(android.content.ComponentName name) {
                remote.set(null);
            }
        };
        boolean bound = false;
        try {
            android.content.Intent intent = new android.content.Intent(context, MigrationBackupLockContenderService.class);
            bound = context.bindService(intent, connection, android.content.Context.BIND_AUTO_CREATE);
            assertTrue("contender service bind accepted", bound);
            assertTrue("contender service connected", connected.await(5, TimeUnit.SECONDS));
            android.os.Message acquire = android.os.Message.obtain(null, MigrationBackupLockContenderService.ACQUIRE);
            android.os.Bundle args = new android.os.Bundle();
            args.putString(MigrationBackupLockContenderService.DIRECTORY, root.getAbsolutePath());
            acquire.setData(args);
            acquire.replyTo = reply;
            remote.get().send(acquire);

            assertFalse("separate process must block while first process owns flock",
                    acquired.await(300, TimeUnit.MILLISECONDS));
            first.close();
            assertTrue("separate process acquires after first process releases",
                    acquired.await(5, TimeUnit.SECONDS));
            assertTrue("contender must run in a distinct process",
                    contenderPid.get() != null && contenderPid.get() != android.os.Process.myPid());
            assertTrue("remote acquire must not report an error: " + remoteError.get(), remoteError.get() == null);

            android.os.Message release = android.os.Message.obtain(null, MigrationBackupLockContenderService.RELEASE);
            release.replyTo = reply;
            remote.get().send(release);
            assertTrue("remote process releases its native lock", released.await(5, TimeUnit.SECONDS));
            assertTrue("remote release must not report an error: " + remoteError.get(), remoteError.get() == null);
        } finally {
            try { first.close(); } catch (Exception ignored) { }
            if (bound) context.unbindService(connection);
            root.delete();
        }
    }


    @Test
    public void operatingSystemReleasesDirectoryFlockWhenOwnerProcessDies() throws Exception {
        android.content.Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        File root = new File(context.getFilesDir(),
                "directory-flock-process-death-" + UUID.randomUUID().toString().replace("-", ""));
        assertTrue(root.mkdir());
        CountDownLatch connected = new CountDownLatch(1);
        CountDownLatch acquiredBeforeDeath = new CountDownLatch(1);
        CountDownLatch processDisconnected = new CountDownLatch(1);
        AtomicReference<Integer> ownerPid = new AtomicReference<>();
        AtomicReference<String> remoteError = new AtomicReference<>();
        AtomicReference<android.os.Messenger> remote = new AtomicReference<>();
        android.os.Handler mainHandler = new android.os.Handler(android.os.Looper.getMainLooper());
        android.os.Messenger reply = new android.os.Messenger(new android.os.Handler(mainHandler.getLooper(), message -> {
            if (message.getData().containsKey(MigrationBackupLockContenderService.ERROR)) {
                remoteError.set(message.getData().getString(MigrationBackupLockContenderService.ERROR));
            }
            ownerPid.set(message.getData().getInt(MigrationBackupLockContenderService.PID));
            if (message.what == MigrationBackupLockContenderService.ACQUIRED_BEFORE_PROCESS_DEATH) {
                acquiredBeforeDeath.countDown();
            }
            return true;
        }));
        android.content.ServiceConnection connection = new android.content.ServiceConnection() {
            @Override public void onServiceConnected(android.content.ComponentName name, android.os.IBinder binder) {
                remote.set(new android.os.Messenger(binder));
                connected.countDown();
            }
            @Override public void onServiceDisconnected(android.content.ComponentName name) {
                remote.set(null);
                processDisconnected.countDown();
            }
        };
        boolean bound = false;
        try {
            android.content.Intent intent = new android.content.Intent(context, MigrationBackupLockContenderService.class);
            bound = context.bindService(intent, connection, android.content.Context.BIND_AUTO_CREATE);
            assertTrue("death-test service bind accepted", bound);
            assertTrue("death-test service connected", connected.await(5, TimeUnit.SECONDS));
            android.os.Message acquireAndDie = android.os.Message.obtain(
                    null, MigrationBackupLockContenderService.ACQUIRE_AND_DIE);
            android.os.Bundle args = new android.os.Bundle();
            args.putString(MigrationBackupLockContenderService.DIRECTORY, root.getAbsolutePath());
            acquireAndDie.setData(args);
            acquireAndDie.replyTo = reply;
            remote.get().send(acquireAndDie);

            assertTrue("separate process acquired lock before forced death",
                    acquiredBeforeDeath.await(5, TimeUnit.SECONDS));
            assertTrue("lock owner is a distinct process",
                    ownerPid.get() != null && ownerPid.get() != android.os.Process.myPid());
            assertTrue("process death disconnects its bound service",
                    processDisconnected.await(10, TimeUnit.SECONDS));
            assertTrue("remote acquire reported no error: " + remoteError.get(), remoteError.get() == null);

            try (DirectoryFlockLockCandidate afterDeath = DirectoryFlockLockCandidate.acquire(root)) {
                afterDeath.assertCurrent();
            }
        } finally {
            if (bound) {
                try { context.unbindService(connection); } catch (IllegalArgumentException ignored) { }
            }
            root.delete();
        }
    }


    @Test
    public void separateProcessWritesOwnerDataOnlyAfterSharedParentFlockIsReleased() throws Exception {
        android.content.Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        File sandbox = new File(context.getFilesDir(),
                "owner-data-cross-process-" + UUID.randomUUID().toString().replace("-", ""));
        assertTrue(sandbox.mkdir());
        File lockDirectory = new File(sandbox, "backup-lock");
        assertTrue(lockDirectory.mkdir());
        byte[] initial = "generation-from-process-one".getBytes(java.nio.charset.StandardCharsets.UTF_8);
        byte[] contenderBytes = "generation-from-process-two".getBytes(java.nio.charset.StandardCharsets.UTF_8);
        DirectoryFlockLockCandidate first = DirectoryFlockLockCandidate.acquire(lockDirectory);
        PinnedOwnerDataDirectoryCandidate firstPinned =
                PinnedOwnerDataDirectoryCandidate.acquire(first, true);
        new DescriptorRelativeRenameAtomicFileCandidate(firstPinned).write("ledger.bin", initial);

        CountDownLatch writeComplete = new CountDownLatch(1);
        CountDownLatch released = new CountDownLatch(1);
        AtomicReference<Integer> contenderPid = new AtomicReference<>();
        AtomicReference<String> remoteError = new AtomicReference<>();
        android.os.Handler mainHandler = new android.os.Handler(android.os.Looper.getMainLooper());
        android.os.Messenger reply = new android.os.Messenger(new android.os.Handler(mainHandler.getLooper(), message -> {
            if (message.getData().containsKey(MigrationBackupLockContenderService.ERROR)) {
                remoteError.set(message.getData().getString(MigrationBackupLockContenderService.ERROR));
            }
            contenderPid.set(message.getData().getInt(MigrationBackupLockContenderService.PID));
            if (message.what == MigrationBackupLockContenderService.WRITE_COMPLETE) writeComplete.countDown();
            if (message.what == MigrationBackupLockContenderService.RELEASED) released.countDown();
            return true;
        }));
        CountDownLatch connected = new CountDownLatch(1);
        AtomicReference<android.os.Messenger> remote = new AtomicReference<>();
        android.content.ServiceConnection connection = new android.content.ServiceConnection() {
            @Override public void onServiceConnected(android.content.ComponentName name, android.os.IBinder binder) {
                remote.set(new android.os.Messenger(binder));
                connected.countDown();
            }
            @Override public void onServiceDisconnected(android.content.ComponentName name) {
                remote.set(null);
            }
        };
        boolean bound = false;
        try {
            bound = context.bindService(new android.content.Intent(context,
                    MigrationBackupLockContenderService.class), connection, android.content.Context.BIND_AUTO_CREATE);
            assertTrue("candidate writer service bind accepted", bound);
            assertTrue("candidate writer service connected", connected.await(5, TimeUnit.SECONDS));
            android.os.Message write = android.os.Message.obtain(
                    null, MigrationBackupLockContenderService.ACQUIRE_AND_WRITE);
            android.os.Bundle args = new android.os.Bundle();
            args.putString(MigrationBackupLockContenderService.DIRECTORY, lockDirectory.getAbsolutePath());
            args.putByteArray(MigrationBackupLockContenderService.PAYLOAD, contenderBytes);
            write.setData(args);
            write.replyTo = reply;
            remote.get().send(write);

            assertFalse("second process must not enter OwnerData protocol while first holds flock",
                    writeComplete.await(300, TimeUnit.MILLISECONDS));
            firstPinned.close();
            first.close();
            assertTrue("second process completes candidate write after flock release",
                    writeComplete.await(10, TimeUnit.SECONDS));
            assertTrue("candidate writer is a distinct process",
                    contenderPid.get() != null && contenderPid.get() != android.os.Process.myPid());
            assertTrue("remote candidate write reports no error: " + remoteError.get(), remoteError.get() == null);

            android.os.Message release = android.os.Message.obtain(null, MigrationBackupLockContenderService.RELEASE);
            release.replyTo = reply;
            remote.get().send(release);
            assertTrue("second process releases flock", released.await(5, TimeUnit.SECONDS));

            try (DirectoryFlockLockCandidate verifyLock = DirectoryFlockLockCandidate.acquire(lockDirectory);
                 PinnedOwnerDataDirectoryCandidate verifyPinned =
                         PinnedOwnerDataDirectoryCandidate.acquire(verifyLock, false)) {
                assertArrayEquals(contenderBytes,
                        new DescriptorRelativeRenameAtomicFileCandidate(verifyPinned).read("ledger.bin"));
            }
        } finally {
            try { firstPinned.close(); } catch (Exception ignored) {}
            try { first.close(); } catch (Exception ignored) {}
            if (bound) {
                try { context.unbindService(connection); } catch (IllegalArgumentException ignored) {}
            }
            File ownerData = new File(sandbox, PinnedOwnerDataDirectoryCandidate.DIRECTORY_NAME);
            new File(ownerData, "ledger.bin").delete();
            ownerData.delete();
            lockDirectory.delete();
            sandbox.delete();
        }
    }



}
