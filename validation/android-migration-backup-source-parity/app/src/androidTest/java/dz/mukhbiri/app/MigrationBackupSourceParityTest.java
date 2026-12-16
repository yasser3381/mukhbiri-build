package dz.mukhbiri.app;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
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
    private static final int FAULT_WRITE = 1;
    private static final int FAULT_FILE_FSYNC = 2;
    private static final int FAULT_CLOSE = 4;
    private static final int FAULT_UNLINK = 8;
    private static final int FAULT_DIRECTORY_FSYNC = 16;

    static {
        System.loadLibrary("migration_noreplace_parity");
    }

    private static native void setNativeFaults(int mask);
    private static native void setNativeRenameErrno(int errorNumber);

    private void assertPostCreateFault(File dir, String operationId, int faultMask) throws Exception {
        setNativeFaults(faultMask);
        try {
            Renameat2DurablePublisherCandidate.writeExclusiveDurable(dir, operationId, new byte[] { 1, 2, 3, 4 });
            fail("injected post-create failure must be reported");
        } catch (java.io.IOException expected) {
            assertTrue("primary error must report injected EIO: " + expected.getMessage(),
                expected.getMessage().contains("errno=5"));
            assertEquals("cleanup should succeed for this fault", 0, expected.getSuppressed().length);
        } finally {
            setNativeFaults(0);
        }
        File[] remaining = dir.listFiles();
        assertTrue("post-create failure must clean the temporary file",
            remaining != null && remaining.length == 0);
    }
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
    public void renameat2NoReplacePublishesDurablyAndPreservesExistingTarget() throws Exception {
        File dir = newDirectory();
        byte[] original = new byte[192];
        byte[] replacement = new byte[192];
        Arrays.fill(original, (byte) 0x31);
        Arrays.fill(replacement, (byte) 0x52);
        int dirFd = NoReplacePublicationProbe.openDirectory(dir.getAbsolutePath());
        assertTrue("open app-private directory failed errno=" + (-dirFd), dirFd >= 0);
        try {
            assertEquals("create+write+fsync temp", 0,
                NoReplacePublicationProbe.createAndSync(dirFd, "first.tmp", original));
            assertEquals("renameat2 publication", 0,
                NoReplacePublicationProbe.renameNoReplace(dirFd, "first.tmp", "final.bin"));
            assertEquals("directory fsync after publish", 0,
                NoReplacePublicationProbe.syncDirectory(dirFd));
            assertArrayEquals("published bytes must match", original, readBytes(new File(dir, "final.bin")));

            assertEquals("create competing temp", 0,
                NoReplacePublicationProbe.createAndSync(dirFd, "second.tmp", replacement));
            int collision = NoReplacePublicationProbe.renameNoReplace(dirFd, "second.tmp", "final.bin");
            Log.i("MigrationBackupParity", "RENAME_NOREPLACE_DIAG existing_target_errno=" + collision);
            assertEquals("existing target must return EEXIST without replacement", 17, collision);
            assertTrue("losing temp must remain available for explicit cleanup", new File(dir, "second.tmp").isFile());
            assertArrayEquals("existing target bytes must remain unchanged", original,
                readBytes(new File(dir, "final.bin")));
            assertEquals("cleanup losing temp", 0, NoReplacePublicationProbe.unlinkAt(dirFd, "second.tmp"));
            assertEquals("directory fsync after cleanup", 0, NoReplacePublicationProbe.syncDirectory(dirFd));
            Log.i("MigrationBackupParity", "RENAME_NOREPLACE_DIAG publish=PASS file_fsync=PASS dir_fsync=PASS readback=PASS no_replace=PASS");
        } finally {
            NoReplacePublicationProbe.closeDirectory(dirFd);
            removeTree(dir);
        }
    }

    @Test
    public void renameat2NoReplaceConcurrentPublicationHasExactlyOneWinner() throws Exception {
        File dir = newDirectory();
        byte[] a = new byte[256];
        byte[] b = new byte[256];
        Arrays.fill(a, (byte) 0x61);
        Arrays.fill(b, (byte) 0x62);
        int dirFdA = NoReplacePublicationProbe.openDirectory(dir.getAbsolutePath());
        int dirFdB = NoReplacePublicationProbe.openDirectory(dir.getAbsolutePath());
        assertTrue("open first directory descriptor", dirFdA >= 0);
        assertTrue("open second directory descriptor", dirFdB >= 0);
        try {
            assertEquals(0, NoReplacePublicationProbe.createAndSync(dirFdA, "race-a.tmp", a));
            assertEquals(0, NoReplacePublicationProbe.createAndSync(dirFdB, "race-b.tmp", b));
            final java.util.concurrent.CountDownLatch ready = new java.util.concurrent.CountDownLatch(2);
            final java.util.concurrent.CountDownLatch start = new java.util.concurrent.CountDownLatch(1);
            final java.util.concurrent.atomic.AtomicInteger successes = new java.util.concurrent.atomic.AtomicInteger();
            final java.util.concurrent.atomic.AtomicInteger collisions = new java.util.concurrent.atomic.AtomicInteger();
            final java.util.concurrent.atomic.AtomicReference<Throwable> unexpected = new java.util.concurrent.atomic.AtomicReference<>();
            Runnable first = () -> {
                ready.countDown();
                try {
                    if (!start.await(10, java.util.concurrent.TimeUnit.SECONDS)) throw new AssertionError("race start timeout");
                    int errno = NoReplacePublicationProbe.renameNoReplace(dirFdA, "race-a.tmp", "race-final.bin");
                    if (errno == 0) successes.incrementAndGet();
                    else if (errno == 17) collisions.incrementAndGet();
                    else throw new AssertionError("first renameat2 errno=" + errno);
                } catch (Throwable error) { unexpected.compareAndSet(null, error); }
            };
            Runnable second = () -> {
                ready.countDown();
                try {
                    if (!start.await(10, java.util.concurrent.TimeUnit.SECONDS)) throw new AssertionError("race start timeout");
                    int errno = NoReplacePublicationProbe.renameNoReplace(dirFdB, "race-b.tmp", "race-final.bin");
                    if (errno == 0) successes.incrementAndGet();
                    else if (errno == 17) collisions.incrementAndGet();
                    else throw new AssertionError("second renameat2 errno=" + errno);
                } catch (Throwable error) { unexpected.compareAndSet(null, error); }
            };
            Thread t1 = new Thread(first, "parity-renameat2-a");
            Thread t2 = new Thread(second, "parity-renameat2-b");
            t1.start(); t2.start();
            assertTrue("both contenders ready", ready.await(10, java.util.concurrent.TimeUnit.SECONDS));
            start.countDown();
            t1.join(10000); t2.join(10000);
            assertFalse("first contender must finish", t1.isAlive());
            assertFalse("second contender must finish", t2.isAlive());
            if (unexpected.get() != null) throw new AssertionError("unexpected concurrent publication error", unexpected.get());
            assertEquals("exactly one winner", 1, successes.get());
            assertEquals("exactly one EEXIST loser", 1, collisions.get());
            assertEquals("directory fsync after race", 0, NoReplacePublicationProbe.syncDirectory(dirFdA));
            byte[] finalBytes = readBytes(new File(dir, "race-final.bin"));
            assertTrue("winner bytes must be one complete contender payload",
                Arrays.equals(a, finalBytes) || Arrays.equals(b, finalBytes));
            Log.i("MigrationBackupParity", "RENAME_NOREPLACE_DIAG race=PASS one_success_one_EEXIST final_bytes=PASS");
        } finally {
            NoReplacePublicationProbe.closeDirectory(dirFdA);
            NoReplacePublicationProbe.closeDirectory(dirFdB);
            removeTree(dir);
        }
    }

    @Test
    public void descriptorRelativeReadbackRejectsSymlinkAndEnforcesBounds() throws Exception {
        File dir = newDirectory();
        int dirFd = NoReplacePublicationProbe.openDirectory(dir.getAbsolutePath());
        assertTrue("open directory for descriptor-relative read", dirFd >= 0);
        byte[] expected = new byte[] { 9, 8, 7, 6, 5 };
        try {
            assertEquals("create fixture", 0,
                NoReplacePublicationProbe.createAndSync(dirFd, "payload.bin", expected));
            assertArrayEquals("descriptor-relative read must return exact bytes", expected,
                NoReplacePublicationProbe.readFileAt(dirFd, "payload.bin", expected.length));
            try {
                NoReplacePublicationProbe.readFileAt(dirFd, "payload.bin", expected.length - 1);
                fail("read-back must reject files larger than the supplied bound");
            } catch (java.io.IOException expectedTooLarge) {
                assertTrue("size rejection must report EFBIG: " + expectedTooLarge.getMessage(),
                    expectedTooLarge.getMessage().contains("errno=27"));
            }
            Os.symlink("payload.bin", new File(dir, "payload-link.bin").getAbsolutePath());
            try {
                NoReplacePublicationProbe.readFileAt(dirFd, "payload-link.bin", 1024);
                fail("read-back must not follow a symbolic link");
            } catch (java.io.IOException expectedSymlink) {
                assertTrue("O_NOFOLLOW rejection must report ELOOP: " + expectedSymlink.getMessage(),
                    expectedSymlink.getMessage().contains("errno=40"));
            }
            Log.i("MigrationBackupParity",
                "RENAME_NOREPLACE_READBACK descriptor_relative=PASS bounded=PASS nofollow_symlink=PASS");
        } finally {
            NoReplacePublicationProbe.closeDirectory(dirFd);
            removeTree(dir);
        }
    }

    @Test
    public void renameat2CandidatePublishesCompleteProtocolAndRejectsCollision() throws Exception {
        File dir = newDirectory();
        String operationId = "fedcba9876543210fedcba9876543210";
        byte[] original = new byte[512];
        byte[] replacement = new byte[512];
        Arrays.fill(original, (byte) 0x35);
        Arrays.fill(replacement, (byte) 0x57);
        try {
            File target = Renameat2DurablePublisherCandidate.writeExclusiveDurable(dir, operationId, original);
            assertArrayEquals("candidate read-back bytes", original, readBytes(target));
            try {
                Renameat2DurablePublisherCandidate.writeExclusiveDurable(dir, operationId, replacement);
                fail("candidate must reject existing operation ID");
            } catch (java.io.IOException expected) {
                assertTrue("collision must be EEXIST", expected.getMessage().contains("errno=17"));
            }
            assertArrayEquals("collision must preserve original target", original, readBytes(target));
            File[] remaining = dir.listFiles();
            assertTrue("candidate must clean temporary files after collision",
                remaining != null && remaining.length == 1 && target.equals(remaining[0]));
            Log.i("MigrationBackupParity", "RENAME_NOREPLACE_CANDIDATE complete_protocol=PASS collision=EEXIST target_preserved=PASS temp_cleanup=PASS");
        } finally {
            removeTree(dir);
        }
    }

    @Test
    public void renameat2CandidateRejectsOversizedPayloadBeforeCreatingFiles() throws Exception {
        File dir = newDirectory();
        String operationId = "fedcba9876543210fedcba9876543211";
        byte[] oversized = new byte[Renameat2DurablePublisherCandidate.MAX_STORED_BYTES + 1];
        try {
            try {
                Renameat2DurablePublisherCandidate.writeExclusiveDurable(dir, operationId, oversized);
                fail("candidate must reject payload larger than stored-byte contract");
            } catch (IllegalArgumentException expected) {
                assertTrue(expected.getMessage().contains("invalid candidate publication input"));
            }
            File[] remaining = dir.listFiles();
            assertTrue("oversized payload must not create temp or target files",
                remaining != null && remaining.length == 0);
            Log.i("MigrationBackupParity", "RENAME_NOREPLACE_CANDIDATE size_limit=PASS no_files_created=PASS");
        } finally {
            Arrays.fill(oversized, (byte) 0);
            removeTree(dir);
        }
    }

    @Test
    public void renameat2CandidateConcurrentPublicationHasExactlyOneWinner() throws Exception {
        File dir = newDirectory();
        String operationId = "0123fedc4567ba980123fedc4567ba98";
        byte[] a = new byte[768];
        byte[] b = new byte[768];
        Arrays.fill(a, (byte) 0x21);
        Arrays.fill(b, (byte) 0x42);
        final java.util.concurrent.CountDownLatch ready = new java.util.concurrent.CountDownLatch(2);
        final java.util.concurrent.CountDownLatch start = new java.util.concurrent.CountDownLatch(1);
        final java.util.concurrent.atomic.AtomicInteger successes = new java.util.concurrent.atomic.AtomicInteger();
        final java.util.concurrent.atomic.AtomicInteger collisions = new java.util.concurrent.atomic.AtomicInteger();
        final java.util.concurrent.atomic.AtomicReference<Throwable> unexpected = new java.util.concurrent.atomic.AtomicReference<>();
        Runnable first = () -> {
            ready.countDown();
            try {
                if (!start.await(10, java.util.concurrent.TimeUnit.SECONDS)) throw new AssertionError("candidate race start timeout");
                Renameat2DurablePublisherCandidate.writeExclusiveDurable(dir, operationId, a);
                successes.incrementAndGet();
            } catch (java.io.IOException error) {
                if (error.getMessage() != null && error.getMessage().contains("errno=17")) collisions.incrementAndGet();
                else unexpected.compareAndSet(null, error);
            } catch (Throwable error) { unexpected.compareAndSet(null, error); }
        };
        Runnable second = () -> {
            ready.countDown();
            try {
                if (!start.await(10, java.util.concurrent.TimeUnit.SECONDS)) throw new AssertionError("candidate race start timeout");
                Renameat2DurablePublisherCandidate.writeExclusiveDurable(dir, operationId, b);
                successes.incrementAndGet();
            } catch (java.io.IOException error) {
                if (error.getMessage() != null && error.getMessage().contains("errno=17")) collisions.incrementAndGet();
                else unexpected.compareAndSet(null, error);
            } catch (Throwable error) { unexpected.compareAndSet(null, error); }
        };
        Thread t1 = new Thread(first, "candidate-publication-a");
        Thread t2 = new Thread(second, "candidate-publication-b");
        try {
            t1.start(); t2.start();
            assertTrue("both candidate publishers ready", ready.await(10, java.util.concurrent.TimeUnit.SECONDS));
            start.countDown();
            t1.join(15000); t2.join(15000);
            assertFalse("first candidate publisher must finish", t1.isAlive());
            assertFalse("second candidate publisher must finish", t2.isAlive());
            if (unexpected.get() != null) throw new AssertionError("unexpected candidate race error", unexpected.get());
            assertEquals("exactly one candidate publisher succeeds", 1, successes.get());
            assertEquals("exactly one candidate publisher receives EEXIST", 1, collisions.get());
            File target = new File(dir, "daily-report-migration-" + operationId + ".mgbak");
            byte[] finalBytes = readBytes(target);
            assertTrue("final file must match one complete contender payload",
                Arrays.equals(a, finalBytes) || Arrays.equals(b, finalBytes));
            File[] remaining = dir.listFiles();
            assertTrue("race must leave only final target and no temp files",
                remaining != null && remaining.length == 1 && target.equals(remaining[0]));
            Log.i("MigrationBackupParity", "RENAME_NOREPLACE_CANDIDATE race=PASS one_success_one_EEXIST final_bytes=PASS temp_cleanup=PASS");
        } finally {
            start.countDown();
            try { t1.join(1000); } catch (InterruptedException ignored) { Thread.currentThread().interrupt(); }
            try { t2.join(1000); } catch (InterruptedException ignored) { Thread.currentThread().interrupt(); }
            removeTree(dir);
        }
    }


    @Test
    public void candidateCleansTemporaryFileAfterWriteFsyncAndCloseFailures() throws Exception {
        File writeDir = newDirectory();
        File fsyncDir = newDirectory();
        File closeDir = newDirectory();
        try {
            assertPostCreateFault(writeDir, "10000000000000000000000000000001", FAULT_WRITE);
            assertPostCreateFault(fsyncDir, "10000000000000000000000000000002", FAULT_FILE_FSYNC);
            assertPostCreateFault(closeDir, "10000000000000000000000000000003", FAULT_CLOSE);
            Log.i("MigrationBackupParity", "RENAME_NOREPLACE_FAULTS post_open_write=PASS file_fsync=PASS close=PASS temp_cleanup=PASS");
        } finally {
            setNativeFaults(0);
            removeTree(writeDir);
            removeTree(fsyncDir);
            removeTree(closeDir);
        }
    }

    @Test
    public void candidatePreservesPrimaryErrorWhenTemporaryCleanupFails() throws Exception {
        File dir = newDirectory();
        try {
            setNativeFaults(FAULT_WRITE | FAULT_UNLINK);
            try {
                Renameat2DurablePublisherCandidate.writeExclusiveDurable(
                    dir, "20000000000000000000000000000001", new byte[] { 5, 6, 7 });
                fail("write and cleanup faults must be reported");
            } catch (java.io.IOException expected) {
                assertTrue("write error must remain primary", expected.getMessage().contains("errno=5"));
                assertEquals("unlink failure must be suppressed", 1, expected.getSuppressed().length);
                assertTrue("suppressed error must identify cleanup failure",
                    expected.getSuppressed()[0].getMessage().contains("temp cleanup errno=13"));
            } finally {
                setNativeFaults(0);
            }
            File[] remaining = dir.listFiles();
            assertTrue("failed unlink must leave the owned temp visible for diagnosis",
                remaining != null && remaining.length == 1 && remaining[0].getName().endsWith(".tmp"));
            assertTrue("test cleanup must remove retained temp", remaining[0].delete());
            Log.i("MigrationBackupParity", "RENAME_NOREPLACE_FAULTS primary_error_preserved=PASS unlink_failure_suppressed=PASS");
        } finally {
            setNativeFaults(0);
            removeTree(dir);
        }
    }

    @Test
    public void candidateReportsDirectoryFsyncFailureAfterTemporaryCleanup() throws Exception {
        File dir = newDirectory();
        try {
            setNativeFaults(FAULT_WRITE | FAULT_DIRECTORY_FSYNC);
            try {
                Renameat2DurablePublisherCandidate.writeExclusiveDurable(
                    dir, "30000000000000000000000000000001", new byte[] { 8, 9, 10 });
                fail("write and cleanup directory-fsync faults must be reported");
            } catch (java.io.IOException expected) {
                assertTrue("write error must remain primary", expected.getMessage().contains("errno=5"));
                assertEquals("directory fsync failure must be suppressed", 1, expected.getSuppressed().length);
                assertTrue("suppressed error must identify directory fsync failure",
                    expected.getSuppressed()[0].getMessage().contains("directory fsync after cleanup errno=5"));
            } finally {
                setNativeFaults(0);
            }
            File[] remaining = dir.listFiles();
            assertTrue("temp must be unlinked even when cleanup directory fsync fails",
                remaining != null && remaining.length == 0);
            Log.i("MigrationBackupParity", "RENAME_NOREPLACE_FAULTS cleanup_dir_fsync_failure=PASS temp_unlinked=PASS");
        } finally {
            setNativeFaults(0);
            removeTree(dir);
        }
    }

    @Test
    public void candidateRejectsUnsupportedRenameat2WithoutFallbackAndCleansTemp() throws Exception {
        int[] unsupported = new int[] { 38, 22, 95 }; // ENOSYS, EINVAL, EOPNOTSUPP
        for (int errorNumber : unsupported) {
            File dir = newDirectory();
            String operationId = String.format(java.util.Locale.ROOT, "%032x", errorNumber);
            try {
                setNativeRenameErrno(errorNumber);
                try {
                    Renameat2DurablePublisherCandidate.writeExclusiveDurable(dir, operationId, new byte[] { 11, 12, 13 });
                    fail("unsupported renameat2 must fail closed: errno=" + errorNumber);
                } catch (java.io.IOException expected) {
                    assertTrue("original renameat2 errno must be reported", expected.getMessage().contains("errno=" + errorNumber));
                } finally {
                    setNativeRenameErrno(0);
                }
                File[] remaining = dir.listFiles();
                assertTrue("no fallback publication or temp residue for errno=" + errorNumber,
                    remaining != null && remaining.length == 0);
            } finally {
                setNativeRenameErrno(0);
                removeTree(dir);
            }
        }
        Log.i("MigrationBackupParity", "RENAME_NOREPLACE_UNSUPPORTED fail_closed=PASS ENOSYS=PASS EINVAL=PASS EOPNOTSUPP=PASS no_fallback=PASS");
    }

    @Test
    public void trackedCreateDistinguishesOpenFailureBeforeNameCreation() throws Exception {
        File dir = newDirectory();
        String name = "must-not-be-created.tmp";
        int dirFd = NoReplacePublicationProbe.openDirectory(dir.getAbsolutePath());
        assertTrue(dirFd >= 0);
        try {
            assertEquals("close descriptor to force openat EBADF", 0,
                NoReplacePublicationProbe.closeDirectory(dirFd));
            int result = NoReplacePublicationProbe.createAndSyncTracked(dirFd, name, new byte[] { 1, 2, 3 });
            assertEquals("negative errno means openat failed before creating a name", -9, result);
            assertFalse("pre-create failure must not leave a temporary file", new File(dir, name).exists());
            Log.i("MigrationBackupParity", "RENAME_NOREPLACE_CANDIDATE tracked_create=PASS precreate_errno=EBADF no_file=PASS");
        } finally {
            removeTree(dir);
        }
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
    public void compareNoReplacePublicationMethodsUsingPluginStyleTempFile() throws Exception {
        File dir = newDirectory();
        File source = new File(dir, ".plugin-style-source.tmp");
        File hardLinkTarget = new File(dir, "hard-link-published.bin");
        byte[] payload = new byte[] { 0x41, 0x42, 0x43, 0x44, 0x45 };
        java.io.FileDescriptor sourceFd = null;
        try {
            sourceFd = Os.open(source.getAbsolutePath(),
                android.system.OsConstants.O_WRONLY
                    | android.system.OsConstants.O_CREAT
                    | android.system.OsConstants.O_EXCL, 0600);
            int offset = 0;
            while (offset < payload.length) {
                int written = Os.write(sourceFd, payload, offset, payload.length - offset);
                assertTrue("plugin-style temp write must make progress", written > 0);
                offset += written;
            }
            Os.fsync(sourceFd);
            Os.close(sourceFd);
            sourceFd = null;

            android.system.StructStat directoryStat = Os.stat(dir.getAbsolutePath());
            android.system.StructStat sourceStat = Os.stat(source.getAbsolutePath());
            Log.i("MigrationBackupParity", "NO_REPLACE_COMPARE source_creation=Os.open"
                + " dirUid=" + directoryStat.st_uid
                + " sourceUid=" + sourceStat.st_uid
                + " dirMode=" + Integer.toOctalString(directoryStat.st_mode)
                + " sourceMode=" + Integer.toOctalString(sourceStat.st_mode));
            try {
                Os.link(source.getAbsolutePath(), hardLinkTarget.getAbsolutePath());
                android.system.StructStat linkedStat = Os.stat(hardLinkTarget.getAbsolutePath());
                boolean sameInode = sourceStat.st_dev == linkedStat.st_dev
                    && sourceStat.st_ino == linkedStat.st_ino;
                Log.i("MigrationBackupParity", "NO_REPLACE_COMPARE hard_link=PASS same_inode=" + sameInode);
                assertTrue("hard-link target must reference the source inode", sameInode);
                assertArrayEquals(payload, readBytes(hardLinkTarget));
            } catch (ErrnoException error) {
                Log.i("MigrationBackupParity", "NO_REPLACE_COMPARE hard_link=FAIL errno="
                    + error.errno + " message=" + error.getMessage());
                assertTrue("hard-link diagnostic must retain errno", error.errno > 0);
            }

            String renameOperation = "51000000000000000000000000000001";
            File renameTarget = Renameat2DurablePublisherCandidate.writeExclusiveDurable(
                dir, renameOperation, payload);
            assertArrayEquals("renameat2 candidate must publish exact bytes", payload, readBytes(renameTarget));
            try {
                Renameat2DurablePublisherCandidate.writeExclusiveDurable(
                    dir, renameOperation, new byte[] { 9, 8, 7 });
                fail("renameat2 candidate must reject an existing target");
            } catch (Exception expected) {
                assertArrayEquals("renameat2 collision must preserve original bytes",
                    payload, readBytes(renameTarget));
            }
            Log.i("MigrationBackupParity", "NO_REPLACE_COMPARE renameat2=PASS collision_preserves_target=PASS");

            String exclusiveOperation = "52000000000000000000000000000002";
            File exclusiveTarget = ExclusiveCreatePublisherCandidate.publish(dir, exclusiveOperation, payload);
            assertArrayEquals("exclusive-create candidate must publish exact bytes", payload, readBytes(exclusiveTarget));
            try {
                ExclusiveCreatePublisherCandidate.publish(
                    dir, exclusiveOperation, new byte[] { 6, 5, 4 });
                fail("exclusive-create candidate must reject an existing target");
            } catch (Exception expected) {
                assertArrayEquals("exclusive-create collision must preserve original bytes",
                    payload, readBytes(exclusiveTarget));
            }
            Log.i("MigrationBackupParity", "NO_REPLACE_COMPARE exclusive_create=PASS collision_preserves_target=PASS");
        } finally {
            if (sourceFd != null) {
                try { Os.close(sourceFd); } catch (Exception ignored) {}
            }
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

    @Test
    public void candidateExposesPublishedButUnconfirmedStateAndCanReconcileIt() throws Exception {
        File dir = newDirectory();
        String operationId = "40000000000000000000000000000001";
        byte[] payload = new byte[] { 21, 22, 23, 24, 25 };
        try {
            setNativeFaults(FAULT_DIRECTORY_FSYNC);
            try {
                Renameat2DurablePublisherCandidate.writeExclusiveDurable(dir, operationId, payload);
                fail("post-publication directory fsync failure must be reported");
            } catch (Renameat2DurablePublisherCandidate.PublishedButUnconfirmedException state) {
                assertTrue("exception must identify the already-published target", state.target().isFile());
                assertArrayEquals("published target must contain the complete payload", payload, readBytes(state.target()));
                assertTrue("published state must retain the original durability error",
                    state.getCause() != null && state.getCause().getMessage().contains("directory fsync after publish errno=5"));
            } finally {
                setNativeFaults(0);
            }
            File confirmed = Renameat2DurablePublisherCandidate.confirmPublishedTarget(dir, operationId, payload);
            assertArrayEquals("reconciliation must verify the original bytes", payload, readBytes(confirmed));
            File[] remaining = dir.listFiles();
            assertTrue("reconciliation must neither replace nor duplicate the published target",
                remaining != null && remaining.length == 1 && confirmed.equals(remaining[0]));
            Log.i("MigrationBackupParity", "RENAME_NOREPLACE_CANDIDATE published_unconfirmed=EXPLICIT recovery_fsync=PASS readback=PASS no_replace=PASS");
        } finally {
            setNativeFaults(0);
            removeTree(dir);
        }
    }

    @Test
    public void candidateExposesPublishedButUnconfirmedStateAfterReadbackFailure() throws Exception {
        File dir = newDirectory();
        String operationId = "50000000000000000000000000000001";
        byte[] payload = new byte[] { 31, 32, 33, 34, 35, 36 };
        try {
            try {
                Renameat2DurablePublisherCandidate.writeExclusiveDurable(dir, operationId, payload, file -> {
                    throw new java.io.IOException("injected read-back EIO");
                });
                fail("post-publication read-back failure must be reported");
            } catch (Renameat2DurablePublisherCandidate.PublishedButUnconfirmedException state) {
                assertTrue("target must remain published after read-back failure", state.target().isFile());
                assertArrayEquals("target must retain the complete published bytes", payload, readBytes(state.target()));
                assertTrue("read-back failure must remain the primary cause",
                    state.getCause() != null && state.getCause().getMessage().contains("injected read-back EIO"));
            }
            File confirmed = Renameat2DurablePublisherCandidate.confirmPublishedTarget(dir, operationId, payload);
            assertArrayEquals("reconciliation must verify the published payload", payload, readBytes(confirmed));
            File[] remaining = dir.listFiles();
            assertTrue("no duplicate or temporary file may remain",
                remaining != null && remaining.length == 1 && confirmed.equals(remaining[0]));
            Log.i("MigrationBackupParity", "RENAME_NOREPLACE_CANDIDATE readback_failure=EXPLICIT recovery=PASS no_replace=PASS");
        } finally {
            removeTree(dir);
        }
    }

    @Test
    public void candidateDistinguishesVerifiedPublicationFromDirectoryCloseFailure() throws Exception {
        File dir = newDirectory();
        String operationId = "60000000000000000000000000000001";
        byte[] payload = new byte[] { 41, 42, 43, 44, 45 };
        try {
            try {
                Renameat2DurablePublisherCandidate.writeExclusiveDurable(
                    dir, operationId, payload,
                    file -> readBytes(file),
                    directoryFd -> {
                        int actualClose = NoReplacePublicationProbe.closeDirectory(directoryFd);
                        assertEquals("test closer must actually release the descriptor", 0, actualClose);
                        return 5;
                    });
                fail("injected directory close failure must be reported");
            } catch (Renameat2DurablePublisherCandidate.PublishedAndVerifiedCloseFailureException state) {
                assertTrue("exception must explicitly identify the published target", state.target().isFile());
                assertArrayEquals("target must contain the verified complete payload", payload, readBytes(state.target()));
                assertTrue("close failure must be retained as cause",
                    state.getCause() != null && state.getCause().getMessage().contains("errno=5"));
            }
            File target = new File(dir, "daily-report-migration-" + operationId + ".mgbak");
            File[] remaining = dir.listFiles();
            assertTrue("verified publication must remain singular with no temp artifacts",
                remaining != null && remaining.length == 1 && target.equals(remaining[0]));

            String secondId = "60000000000000000000000000000002";
            try {
                Renameat2DurablePublisherCandidate.writeExclusiveDurable(
                    dir, secondId, payload,
                    file -> { throw new java.io.IOException("injected read-back EIO"); },
                    directoryFd -> {
                        int actualClose = NoReplacePublicationProbe.closeDirectory(directoryFd);
                        assertEquals("secondary test closer must actually release the descriptor", 0, actualClose);
                        return 5;
                    });
                fail("primary read-back error must be retained");
            } catch (Renameat2DurablePublisherCandidate.PublishedButUnconfirmedException state) {
                assertTrue("read-back error remains the primary cause",
                    state.getCause() != null && state.getCause().getMessage().contains("injected read-back EIO"));
                assertEquals("close failure must be suppressed behind primary read-back failure", 1,
                    state.getSuppressed().length);
                assertTrue("suppressed failure must identify descriptor close",
                    state.getSuppressed()[0].getMessage().contains("close directory descriptor errno=5"));
                assertTrue("second target remains published", state.target().isFile());
            }
            Log.i("MigrationBackupParity", "RENAME_NOREPLACE_CANDIDATE close_failure=EXPLICIT published_verified=PASS primary_error_preserved=PASS");
        } finally {
            removeTree(dir);
        }
    }

    @Test
    public void productionShapedPublisherPublishesDurablyAndNeverReplaces() throws Exception {
        File dir = newDirectory();
        String operationId = "71000000000000000000000000000001";
        byte[] payload = new byte[] { 51, 52, 53, 54, 55, 56, 57 };
        byte[] collisionPayload = new byte[] { 91, 92, 93 };
        try {
            File target = NativeRenameNoReplacePublisher.publish(dir, operationId, payload);
            assertTrue("published target must exist", target.isFile());
            assertArrayEquals("published target must match original bytes", payload, readBytes(target));

            try {
                NativeRenameNoReplacePublisher.publish(dir, operationId, collisionPayload);
                fail("second publication must not replace an existing target");
            } catch (java.io.IOException expected) {
                assertTrue("collision must be EEXIST", expected.getMessage().contains("errno=17"));
            }
            assertArrayEquals("collision must preserve the first payload", payload, readBytes(target));
            File confirmed = NativeRenameNoReplacePublisher.confirmPublished(dir, operationId, payload);
            assertEquals("confirmation must return the same target", target, confirmed);
            File[] remaining = dir.listFiles();
            assertTrue("successful and colliding writes must leave no temp artifacts",
                remaining != null && remaining.length == 1 && target.equals(remaining[0]));
            Log.i("MigrationBackupParity", "PRODUCTION_SHAPED_PUBLISHER publish=PASS collision=EEXIST original_preserved=PASS reconciliation=PASS");
        } finally {
            removeTree(dir);
        }
    }

    @Test
    public void productionShapedNativeReadbackIsDescriptorRelativeBoundedAndNoFollow() throws Exception {
        File dir = newDirectory();
        String operationId = "72000000000000000000000000000001";
        byte[] payload = new byte[] { 61, 62, 63, 64 };
        int directoryFd = -1;
        try {
            File target = NativeRenameNoReplacePublisher.publish(dir, operationId, payload);
            directoryFd = NativeRenameNoReplace.openDirectory(dir);
            assertTrue("directory FD must open", directoryFd >= 0);
            assertArrayEquals("descriptor-relative read must return exact bytes",
                payload, NativeRenameNoReplace.readFileAt(directoryFd, target.getName(), payload.length));
            try {
                NativeRenameNoReplace.readFileAt(directoryFd, target.getName(), payload.length - 1);
                fail("read-back must enforce caller-provided upper bound");
            } catch (java.io.IOException expected) {
                assertTrue("oversize read must be rejected", expected.getMessage().contains("errno=27"));
            }
            File link = new File(dir, "readback-link");
            Os.symlink(target.getAbsolutePath(), link.getAbsolutePath());
            try {
                NativeRenameNoReplace.readFileAt(directoryFd, link.getName(), 1024);
                fail("read-back must reject symbolic links");
            } catch (java.io.IOException expected) {
                assertTrue("O_NOFOLLOW must reject symlink", expected.getMessage().contains("errno=40"));
            }
            Log.i("MigrationBackupParity", "PRODUCTION_SHAPED_READBACK descriptor_relative=PASS bounded=PASS nofollow_symlink=PASS");
        } finally {
            if (directoryFd >= 0) NativeRenameNoReplace.closeDirectory(directoryFd);
            removeTree(dir);
        }
    }

    @Test
    public void productionShapedCreateStatusPreservesPrimaryAndCloseFailures() {
        java.io.IOException combined = NativeRenameNoReplacePublisher.createFailureFromResult(
            new int[] { 5, 9, 1 });
        assertTrue("primary write/fsync error must be retained",
            combined != null && combined.getMessage().contains("errno=5"));
        assertEquals("close failure must be suppressed, not substituted", 1, combined.getSuppressed().length);
        assertTrue("suppressed error must identify close errno",
            combined.getSuppressed()[0].getMessage().contains("errno=9"));

        java.io.IOException closeOnly = NativeRenameNoReplacePublisher.createFailureFromResult(
            new int[] { 0, 9, 1 });
        assertTrue("close-only failure must be visible",
            closeOnly != null && closeOnly.getMessage().contains("errno=9"));

        java.io.IOException openOnly = NativeRenameNoReplacePublisher.createFailureFromResult(
            new int[] { 13, 0, 0 });
        assertTrue("open failure must report no created temporary file",
            openOnly != null && openOnly.getMessage().contains("errno=13"));
        assertEquals("open failure has no suppressed close failure", 0, openOnly.getSuppressed().length);

        assertEquals("clean create has no error", null,
            NativeRenameNoReplacePublisher.createFailureFromResult(new int[] { 0, 0, 1 }));
        Log.i("MigrationBackupParity", "PRODUCTION_SHAPED_CREATE_ERRORS primary=preserved close=suppressed open=distinguished PASS");
    }

    @Test
    public void productionShapedCreateReportsPrecreateFailureWithoutLeavingTemp() throws Exception {
        File dir = newDirectory();
        String name = "precreate-failure.tmp";
        try {
            int[] result = NativeRenameNoReplace.createAndSyncTracked(-1, name, new byte[] { 1, 2, 3 });
            assertTrue("native create must return a status tuple", result != null);
            assertEquals("invalid directory descriptor must report EBADF", 9, result[0]);
            assertEquals("open failure has no close error", 0, result[1]);
            assertEquals("open failure must report no created file", 0, result[2]);
            assertFalse("pre-create failure must leave no temporary file", new File(dir, name).exists());
            Log.i("MigrationBackupParity", "PRODUCTION_SHAPED_CREATE_PRECREATE errno=EBADF created=0 no_temp=PASS");
        } finally {
            removeTree(dir);
        }
    }

    @Test
    public void productionShapedFatalErrorRetainsPublishedButUnconfirmedState() {
        File target = new File("/tmp/daily-report-migration-fatal.mgbak");
        AssertionError fatal = new AssertionError("simulated fatal JVM failure after publish");
        Throwable propagated =
            NativeRenameNoReplacePublisher.publicationFailurePreservingFatalError(target, fatal);
        assertTrue("fatal JVM error must remain the primary throwable", fatal == propagated);
        assertEquals("fatal error must carry one publication-state marker", 1,
            fatal.getSuppressed().length);
        assertTrue("suppressed marker must identify published-but-unconfirmed state",
            fatal.getSuppressed()[0] instanceof
                NativeRenameNoReplacePublisher.PublishedButUnconfirmedException);
        NativeRenameNoReplacePublisher.PublishedButUnconfirmedException state =
            (NativeRenameNoReplacePublisher.PublishedButUnconfirmedException) fatal.getSuppressed()[0];
        assertEquals("state marker must retain the target path", target, state.target());
        assertTrue("state marker must not create a circular cause reference", state.getCause() == null);
        Log.i("MigrationBackupParity",
            "PRODUCTION_SHAPED_FATAL_ERROR primary=preserved published_state=visible PASS");
    }

    @Test
    public void productionShapedConfirmationCloseFailureReportsVerifiedTarget() {
        File target = new File("/tmp/daily-report-migration-confirmed.mgbak");
        NativeRenameNoReplacePublisher.PublishedAndVerifiedCloseFailureException failure =
            NativeRenameNoReplacePublisher.confirmationCloseFailure(target, 9);
        assertEquals("confirmation close failure must retain the published target", target, failure.target());
        assertTrue("failure must identify a verified publication",
            failure.getMessage().contains("published and verified"));
        assertTrue("close errno must remain the cause",
            failure.getCause() != null && failure.getCause().getMessage().contains("errno=9"));
        Log.i("MigrationBackupParity",
            "PRODUCTION_SHAPED_CONFIRM_CLOSE published_verified=EXPLICIT close_error=VISIBLE PASS");
    }

    @Test
    public void productionShapedReadbackPreservesPrimaryAndCloseErrors() {
        java.io.IOException combined = NativeRenameNoReplacePublisher.readFailureFromErrors(5, 9);
        assertTrue("read error must remain primary",
            combined != null && combined.getMessage().contains("errno=5"));
        assertEquals("close error must be suppressed", 1, combined.getSuppressed().length);
        assertTrue("suppressed close error must retain errno",
            combined.getSuppressed()[0].getMessage().contains("errno=9"));

        java.io.IOException closeOnly = NativeRenameNoReplacePublisher.readFailureFromErrors(0, 9);
        assertTrue("close-only error must be visible",
            closeOnly != null && closeOnly.getMessage().contains("errno=9"));
        assertEquals("close-only error has no suppressed failures", 0, closeOnly.getSuppressed().length);

        assertEquals("no errors must return null",
            null, NativeRenameNoReplacePublisher.readFailureFromErrors(0, 0));
        Log.i("MigrationBackupParity",
            "PRODUCTION_SHAPED_READBACK_ERRORS primary=preserved close=suppressed close_only=visible PASS");
    }

}
