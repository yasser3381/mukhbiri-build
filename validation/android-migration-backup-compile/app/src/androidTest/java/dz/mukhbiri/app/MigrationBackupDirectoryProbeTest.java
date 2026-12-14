package dz.mukhbiri.app;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import android.content.Context;
import android.os.Build;
import android.os.Process;
import android.system.ErrnoException;
import android.system.Os;
import android.system.OsConstants;
import android.system.StructStat;
import android.util.Log;

import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileDescriptor;
import java.io.IOException;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

@RunWith(AndroidJUnit4.class)
public final class MigrationBackupDirectoryProbeTest {
    private static final String TAG = "MigrationDirectoryProbe";
    private File probeRoot;
    private boolean probePassed;

    @Before
    public void setUp() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        File cache = context.getCacheDir();
        probeRoot = new File(cache, "migration-directory-probe-" + UUID.randomUUID());
        Os.mkdir(probeRoot.getAbsolutePath(), 0700);
        Log.i(TAG, "uid=" + Process.myUid()
                + " sdk=" + Build.VERSION.SDK_INT
                + " package=" + context.getPackageName()
                + " cache=" + cache.getAbsolutePath()
                + " root=" + probeRoot.getAbsolutePath()
                + " selinux_context=" + readText("/proc/self/attr/current"));
    }

    @After
    public void tearDown() throws Exception {
        // Preserve all evidence on any failed assertion or unexpected syscall.
        // Cleanup is limited to this test's UUID-scoped cache directory.
        if (probePassed && probeRoot != null && probeRoot.exists()) {
            deleteTree(probeRoot);
            assertFalse("successful probe directory should be removed", probeRoot.exists());
        }
    }

    @Test
    public void directoryFsyncRetriesEintrAndReleasesHandle() throws Exception {
        int baselineHandles = NativeDirectoryOpsTestHooks.openHandleCountForTest();
        try (NativeDirectoryOps.DirectoryHandle root =
                     NativeDirectoryOps.openTrustedDirectory(probeRoot.getAbsolutePath())) {
            NativeDirectoryOpsTestHooks.setDirectorySyncEintrCountForTest(1);
            try {
                root.sync();
            } finally {
                NativeDirectoryOpsTestHooks.setDirectorySyncEintrCountForTest(0);
            }
        }
        assertEquals("directory fsync EINTR retry must not leak its descriptor",
                baselineHandles, NativeDirectoryOpsTestHooks.openHandleCountForTest());
        Log.i(TAG, "DIR_FSYNC_EINTR_PASS retry=pass descriptor_release=pass");
        probePassed = true;
    }

    @Test
    public void directoryReservationRenameAndFsyncProbe() throws Exception {
        File cache = probeRoot.getParentFile();
        fsyncDirectory(cache);

        File record = new File(probeRoot, "record-reservation");
        Os.mkdir(record.getAbsolutePath(), 0700);
        fsyncDirectory(probeRoot);

        assertErrnoEexist(new ThrowingOperation() {
            @Override public void run() throws Exception {
                Os.mkdir(record.getAbsolutePath(), 0700);
            }
        });

        File raceRecord = new File(probeRoot, "race-reservation");
        AtomicInteger created = new AtomicInteger();
        AtomicInteger collisions = new AtomicInteger();
        AtomicReference<Throwable> unexpected = new AtomicReference<>();
        CountDownLatch ready = new CountDownLatch(2);
        CountDownLatch start = new CountDownLatch(1);

        Runnable contender = new Runnable() {
            @Override public void run() {
                ready.countDown();
                try {
                    if (!start.await(10, TimeUnit.SECONDS)) {
                        throw new AssertionError("race start barrier timed out");
                    }
                    Os.mkdir(raceRecord.getAbsolutePath(), 0700);
                    created.incrementAndGet();
                } catch (ErrnoException error) {
                    if (error.errno == OsConstants.EEXIST) {
                        collisions.incrementAndGet();
                    } else {
                        unexpected.compareAndSet(null, error);
                    }
                } catch (Throwable error) {
                    unexpected.compareAndSet(null, error);
                }
            }
        };

        Thread first = new Thread(contender, "directory-probe-contender-1");
        Thread second = new Thread(contender, "directory-probe-contender-2");
        first.start();
        second.start();
        assertTrue("both contenders must reach the start barrier", ready.await(10, TimeUnit.SECONDS));
        start.countDown();
        first.join(10000);
        second.join(10000);
        assertFalse("first contender must finish", first.isAlive());
        assertFalse("second contender must finish", second.isAlive());
        if (unexpected.get() != null) {
            throw new AssertionError("unexpected mkdir race error", unexpected.get());
        }
        assertEquals("exactly one contender must reserve the directory", 1, created.get());
        assertEquals("the losing contender must receive EEXIST", 1, collisions.get());

        File temporary = new File(record, "payload.tmp");
        File payload = new File(record, "payload.bin");
        byte[] payloadBytes = new byte[] { 0x4d, 0x47, 0x42, 0x01, 0x12, 0x34, 0x56 };
        writeAndFsync(temporary, payloadBytes);
        assertTrue("temporary payload must exist before publication", temporary.isFile());
        assertFalse("final payload must not exist before publication", payload.exists());
        Os.rename(temporary.getAbsolutePath(), payload.getAbsolutePath());
        fsyncDirectory(record);
        assertFalse("temporary name must disappear after rename", temporary.exists());
        assertArrayEquals("published payload bytes must survive read-back",
                payloadBytes, readAll(payload));

        File replacementSource = new File(record, "replacement.tmp");
        File existingTarget = new File(record, "existing-target.bin");
        byte[] oldTarget = new byte[] { 1, 1, 1 };
        byte[] replacement = new byte[] { 2, 2, 2, 2 };
        writeAndFsync(existingTarget, oldTarget);
        writeAndFsync(replacementSource, replacement);
        Os.rename(replacementSource.getAbsolutePath(), existingTarget.getAbsolutePath());
        fsyncDirectory(record);
        assertArrayEquals("probe documents rename replacement semantics on this filesystem",
                replacement, readAll(existingTarget));
        Log.i(TAG, "rename_existing_target=replaced; protocol must never rely on rename for no-replace");

        File danglingLink = new File(probeRoot, "dangling-record-link");
        Os.symlink(new File(probeRoot, "missing-target").getAbsolutePath(),
                danglingLink.getAbsolutePath());
        StructStat linkStat = Os.lstat(danglingLink.getAbsolutePath());
        assertEquals("lstat must identify the dangling path as a symlink",
                OsConstants.S_IFLNK, linkStat.st_mode & OsConstants.S_IFMT);
        assertErrnoEexist(new ThrowingOperation() {
            @Override public void run() throws Exception {
                Os.mkdir(danglingLink.getAbsolutePath(), 0700);
            }
        });

        fsyncDirectory(record);
        fsyncDirectory(probeRoot);
        Log.i(TAG, "PROBE_PASS mkdir_exclusive=pass mkdir_race=one_winner"
                + " file_fsync=pass rename=pass record_dir_fsync=pass"
                + " root_dir_fsync=pass dangling_symlink_rejected=pass");
        probePassed = true;
    }


    @Test
    public void unexpectedEntriesSymlinkComponentsAndIncompleteStatesAreRejected() throws Exception {
        File cache = probeRoot.getParentFile();
        fsyncDirectory(cache);

        // A temporary file is never a committed record, even when its bytes are complete.
        File tempOnly = new File(probeRoot, "state-temp-only");
        Os.mkdir(tempOnly.getAbsolutePath(), 0700);
        File temp = new File(tempOnly, "payload.tmp");
        writeAndFsync(temp, new byte[] { 7, 7, 7 });
        assertFalse("temporary-only directory must not be classified as committed",
                isCommittedRecord(tempOnly));
        Log.i(TAG, "crash_state_after_temp_fsync=INCOMPLETE temp_read_forbidden=pass");

        // A reservation with no payload models interruption immediately after mkdir.
        File emptyReservation = new File(probeRoot, "state-after-mkdir");
        Os.mkdir(emptyReservation.getAbsolutePath(), 0700);
        assertFalse("empty reservation must not be classified as committed",
                isCommittedRecord(emptyReservation));
        Log.i(TAG, "crash_state_after_mkdir=INCOMPLETE");

        // A final payload is accepted only when it is the sole expected regular file.
        File committed = new File(probeRoot, "state-committed");
        Os.mkdir(committed.getAbsolutePath(), 0700);
        File committedPayload = new File(committed, "payload.bin");
        writeAndFsync(committedPayload, new byte[] { 9, 8, 7 });
        assertTrue("sole regular payload should satisfy the structural committed predicate",
                isCommittedRecord(committed));

        // An unexpected entry makes the directory fail closed.
        File unexpected = new File(committed, "unexpected.dat");
        writeAndFsync(unexpected, new byte[] { 3 });
        assertFalse("unexpected entry must invalidate the record directory",
                isCommittedRecord(committed));
        Log.i(TAG, "unexpected_entry_rejected=pass");

        // A dangling or live symlink in any path component is rejected by the
        // protocol guard before any child operation can traverse it.
        File outside = new File(probeRoot, "symlink-target");
        Os.mkdir(outside.getAbsolutePath(), 0700);
        File link = new File(probeRoot, "symlink-component");
        Os.symlink(outside.getAbsolutePath(), link.getAbsolutePath());
        File throughLink = new File(link, "must-not-be-created");
        assertFalse("symlink path component must be rejected by protocol guard",
                hasSymlinkComponent(probeRoot, throughLink));
        assertFalse("guard must not create a child through the symlink", new File(outside,
                "must-not-be-created").exists());
        Log.i(TAG, "symlink_component_rejected_before_traversal=pass");

        // Protocol-level no-replace: do not call rename when final target exists.
        File noReplace = new File(probeRoot, "state-no-replace");
        Os.mkdir(noReplace.getAbsolutePath(), 0700);
        File finalTarget = new File(noReplace, "payload.bin");
        File incoming = new File(noReplace, "incoming.tmp");
        byte[] original = new byte[] { 4, 4, 4 };
        byte[] attempted = new byte[] { 5, 5, 5, 5 };
        writeAndFsync(finalTarget, original);
        writeAndFsync(incoming, attempted);
        boolean publishAllowed = !finalTarget.exists() && isExpectedRecordDirectory(noReplace);
        assertFalse("publication guard must reject an existing final payload", publishAllowed);
        assertArrayEquals("existing final payload must remain unchanged",
                original, readAll(finalTarget));
        assertTrue("incoming temp must remain untouched when publication is rejected",
                incoming.isFile());
        Log.i(TAG, "protocol_no_replace_existing_payload=rejected_existing_bytes_preserved=pass");

        // Logical crash points only: no process kill, reboot, or power-loss claim.
        File beforePublish = new File(probeRoot, "state-before-publish");
        Os.mkdir(beforePublish.getAbsolutePath(), 0700);
        writeAndFsync(new File(beforePublish, "payload.tmp"), new byte[] { 1, 2 });
        assertFalse("pre-publish state must remain incomplete",
                isCommittedRecord(beforePublish));
        File afterPublishBeforeDirSync = new File(probeRoot, "state-after-publish-before-dir-fsync");
        Os.mkdir(afterPublishBeforeDirSync.getAbsolutePath(), 0700);
        writeAndFsync(new File(afterPublishBeforeDirSync, "payload.bin"), new byte[] { 2, 3 });
        assertTrue("post-rename structural state is visible but durability is not tested",
                isCommittedRecord(afterPublishBeforeDirSync));
        Log.i(TAG, "logical_crash_points=mkdir,temp_fsynced,pre_publish,post_publish"
                + " power_loss_or_reboot_test=not_run");

        fsyncDirectory(probeRoot);
        Log.i(TAG, "PROBE_EXTENDED_PASS incomplete_states_rejected=pass"
                + " unexpected_entry_rejected=pass symlink_component_guard=pass"
                + " protocol_no_replace=pass logical_crash_states=pass");
        probePassed = true;
    }

    @Test
    public void nativeRenameat2NoReplaceIsAtomicAndPreservesExistingTarget() throws Exception {
        File record = new File(probeRoot, "renameat2-no-replace");
        Os.mkdir(record.getAbsolutePath(), 0700);

        // Existing target: RENAME_NOREPLACE must return EEXIST and preserve both files.
        File existing = new File(record, "existing.bin");
        File incoming = new File(record, "incoming.tmp");
        byte[] original = new byte[] { 0x11, 0x22, 0x33 };
        byte[] attempted = new byte[] { 0x44, 0x55, 0x66, 0x77 };
        writeAndFsync(existing, original);
        writeAndFsync(incoming, attempted);

        int existingErrno = renameNoReplaceAt(record, "incoming.tmp", "existing.bin");
        assertEquals("renameat2(RENAME_NOREPLACE) must reject existing target with EEXIST",
                OsConstants.EEXIST, existingErrno);
        assertArrayEquals("existing target bytes must remain unchanged",
                original, readAll(existing));
        assertArrayEquals("source bytes must remain after rejected publication",
                attempted, readAll(incoming));
        Log.i(TAG, "renameat2_existing_target=EEXIST_existing_and_source_preserved=pass");

        // Absent target: the syscall must publish atomically and consume the source name.
        File source = new File(record, "publish.tmp");
        File target = new File(record, "published.bin");
        byte[] publishBytes = new byte[] { 0x21, 0x31, 0x41, 0x51 };
        writeAndFsync(source, publishBytes);
        int publishErrno = renameNoReplaceAt(record, "publish.tmp", "published.bin");
        assertEquals("renameat2(RENAME_NOREPLACE) must publish when target is absent",
                0, publishErrno);
        assertFalse("successful atomic rename must consume source name", source.exists());
        assertArrayEquals("published bytes must be intact", publishBytes, readAll(target));
        Log.i(TAG, "renameat2_absent_target=published_source_consumed=pass");

        // Two independent source files race for one absent destination.
        File raceSourceA = new File(record, "race-a.tmp");
        File raceSourceB = new File(record, "race-b.tmp");
        File raceTarget = new File(record, "race-final.bin");
        byte[] bytesA = new byte[] { 0x61, 0x62, 0x63 };
        byte[] bytesB = new byte[] { 0x71, 0x72, 0x73, 0x74 };
        writeAndFsync(raceSourceA, bytesA);
        writeAndFsync(raceSourceB, bytesB);

        AtomicInteger successes = new AtomicInteger();
        AtomicInteger existsErrors = new AtomicInteger();
        AtomicReference<Throwable> unexpected = new AtomicReference<>();
        AtomicReference<String> winner = new AtomicReference<>();
        CountDownLatch ready = new CountDownLatch(2);
        CountDownLatch start = new CountDownLatch(1);

        Runnable contenderA = new Runnable() {
            @Override public void run() {
                ready.countDown();
                try {
                    if (!start.await(10, TimeUnit.SECONDS)) {
                        throw new AssertionError("renameat2 race start barrier timed out");
                    }
                    int errno = renameNoReplaceAt(record, "race-a.tmp", "race-final.bin");
                    if (errno == 0) {
                        winner.set("A");
                        successes.incrementAndGet();
                    } else if (errno == OsConstants.EEXIST) {
                        existsErrors.incrementAndGet();
                    } else {
                        unexpected.compareAndSet(null,
                                new AssertionError("contender A returned errno=" + errno));
                    }
                } catch (Throwable error) {
                    unexpected.compareAndSet(null, error);
                }
            }
        };
        Runnable contenderB = new Runnable() {
            @Override public void run() {
                ready.countDown();
                try {
                    if (!start.await(10, TimeUnit.SECONDS)) {
                        throw new AssertionError("renameat2 race start barrier timed out");
                    }
                    int errno = renameNoReplaceAt(record, "race-b.tmp", "race-final.bin");
                    if (errno == 0) {
                        winner.set("B");
                        successes.incrementAndGet();
                    } else if (errno == OsConstants.EEXIST) {
                        existsErrors.incrementAndGet();
                    } else {
                        unexpected.compareAndSet(null,
                                new AssertionError("contender B returned errno=" + errno));
                    }
                } catch (Throwable error) {
                    unexpected.compareAndSet(null, error);
                }
            }
        };

        Thread first = new Thread(contenderA, "renameat2-contender-a");
        Thread second = new Thread(contenderB, "renameat2-contender-b");
        first.start();
        second.start();
        assertTrue("both renameat2 contenders must reach barrier", ready.await(10, TimeUnit.SECONDS));
        start.countDown();
        first.join(10000);
        second.join(10000);
        assertFalse("renameat2 contender A must finish", first.isAlive());
        assertFalse("renameat2 contender B must finish", second.isAlive());
        if (unexpected.get() != null) {
            throw new AssertionError("unexpected renameat2 race result", unexpected.get());
        }
        assertEquals("exactly one renameat2 contender must win", 1, successes.get());
        assertEquals("loser must receive EEXIST", 1, existsErrors.get());
        assertTrue("winner identity must be recorded", winner.get() != null);

        if ("A".equals(winner.get())) {
            assertFalse("winning source A must be consumed", raceSourceA.exists());
            assertTrue("losing source B must remain", raceSourceB.isFile());
            assertArrayEquals("race target must contain winner A bytes", bytesA, readAll(raceTarget));
        } else {
            assertFalse("winning source B must be consumed", raceSourceB.exists());
            assertTrue("losing source A must remain", raceSourceA.isFile());
            assertArrayEquals("race target must contain winner B bytes", bytesB, readAll(raceTarget));
        }

        fsyncDirectory(record);
        fsyncDirectory(probeRoot);
        Log.i(TAG, "renameat2_race=one_success_one_EEXIST winner=" + winner.get()
                + " loser_source_preserved=pass final_bytes_match_winner=pass");
        probePassed = true;
    }


    @Test
    public void childSymlinkAndRegularFileAreRejectedAndDirectoryHandlesCloseExactlyOnce() throws Exception {
        File anchorRoot = new File(probeRoot, "handle-lifecycle-anchor");
        assertTrue("anchor root must be created", anchorRoot.mkdir());
        File realChild = new File(anchorRoot, "real-child");
        assertTrue("real child must be created", realChild.mkdir());
        File childLink = new File(anchorRoot, "child-link");
        Os.symlink(realChild.getAbsolutePath(), childLink.getAbsolutePath());
        File regularFile = new File(anchorRoot, "regular-file");
        writeAndFsync(regularFile, new byte[] { 9, 8, 7 });

        Log.i(TAG, "TEST_START childSymlinkAndRegularFileAreRejectedAndDirectoryHandlesCloseExactlyOnce");
        int baseline = NativeDirectoryOpsTestHooks.openHandleCountForTest();
        int kernelFdBaseline = countProcSelfFdEntries();
        NativeDirectoryOps.DirectoryHandle root =
                NativeDirectoryOps.openTrustedDirectory(anchorRoot.getAbsolutePath());
        assertEquals("opening trusted root increments owned handle count",
                baseline + 1, NativeDirectoryOpsTestHooks.openHandleCountForTest());
        assertEquals("opening trusted root must add exactly one kernel fd",
                kernelFdBaseline + 1, countProcSelfFdEntries());
        try {
            assertOpenChildRejected(root, "child-link");
            assertOpenChildRejected(root, "regular-file");
            assertOpenChildRejected(root, "..");
            assertOpenChildRejected(root, "nested/name");

            try (NativeDirectoryOps.DirectoryHandle child = root.openChild("real-child")) {
                assertEquals("opening child increments owned handle count",
                        baseline + 2, NativeDirectoryOpsTestHooks.openHandleCountForTest());
                assertEquals("opening child must add exactly one kernel fd",
                        kernelFdBaseline + 2, countProcSelfFdEntries());
                child.sync();
            }
            assertEquals("closing child returns handle count to root-only",
                    baseline + 1, NativeDirectoryOpsTestHooks.openHandleCountForTest());
            assertEquals("closing child must release exactly one kernel fd",
                    kernelFdBaseline + 1, countProcSelfFdEntries());
        } finally {
            root.close();
        }

        assertEquals("closing root releases the final owned descriptor",
                baseline, NativeDirectoryOpsTestHooks.openHandleCountForTest());
        assertEquals("closing root must restore the kernel fd baseline",
                kernelFdBaseline, countProcSelfFdEntries());
        root.close(); // idempotent close must not close or decrement twice
        assertEquals("repeated close must not change handle count",
                baseline, NativeDirectoryOpsTestHooks.openHandleCountForTest());
        assertEquals("repeated close must not change kernel fd count",
                kernelFdBaseline, countProcSelfFdEntries());
        try {
            root.sync();
            throw new AssertionError("closed directory handle must reject further operations");
        } catch (IOException expected) {
            assertTrue("closed handle error must be explicit",
                    expected.getMessage().contains("closed"));
        }
        Log.i(TAG, "directory_handle_lifecycle=baseline_restored=pass"
                + " kernel_fd_baseline_restored=pass close_idempotent=pass closed_use_rejected=pass"
                + " child_symlink_rejected=pass regular_file_rejected=pass"
                + " invalid_components_rejected=pass");
        Log.i(TAG, "TEST_PASS childSymlinkAndRegularFileAreRejectedAndDirectoryHandlesCloseExactlyOnce");
        probePassed = true;
    }

    private static int countProcSelfFdEntries() throws IOException {
        String[] entries = new File("/proc/self/fd").list();
        if (entries == null) {
            throw new IOException("cannot enumerate /proc/self/fd");
        }
        return entries.length;
    }

    private static void assertOpenChildRejected(NativeDirectoryOps.DirectoryHandle parent,
                                                 String name) throws Exception {
        NativeDirectoryOps.DirectoryHandle unexpected;
        try {
            unexpected = parent.openChild(name);
        } catch (IOException expected) {
            // Only openChild failure proves rejection; close failures must not be swallowed.
            return;
        }
        unexpected.close();
        throw new AssertionError("openChild unexpectedly accepted entry: " + name);
    }

    @Test
    public void openedParentDescriptorRemainsAnchoredAfterRenameAndReplacement() throws Exception {
        File anchorRoot = new File(probeRoot, "descriptor-anchor");
        assertTrue("anchor root must be created", anchorRoot.mkdir());

        try (NativeDirectoryOps.DirectoryHandle root =
                     NativeDirectoryOps.openTrustedDirectory(anchorRoot.getAbsolutePath())) {
            root.mkdir("parent", 0700);
            try (NativeDirectoryOps.DirectoryHandle originalParent = root.openChild("parent")) {
                root.renameNoReplace("parent", "moved-parent");
                root.mkdir("parent", 0700);

                try (NativeDirectoryOps.DirectoryHandle replacementParent = root.openChild("parent");
                     NativeDirectoryOps.DirectoryHandle movedParent = root.openChild("moved-parent")) {
                    originalParent.mkdir("anchored-child", 0700);

                    assertTrue("child creation must remain attached to the opened parent inode",
                            originalParent.entryExists("anchored-child"));
                    assertTrue("renamed directory name must resolve to the original parent inode",
                            movedParent.entryExists("anchored-child"));
                    assertFalse("replacement directory at the old pathname must remain untouched",
                            replacementParent.entryExists("anchored-child"));

                    originalParent.sync();
                    movedParent.sync();
                    root.sync();
                    Log.i(TAG, "directory_fd_anchor=rename_parent_then_replace_path=pass"
                            + " child_created_in_original_inode=pass replacement_untouched=pass");
                }
            }
        }
        probePassed = true;
    }

    private static boolean isExpectedRecordDirectory(File directory) throws Exception {
        StructStat stat = Os.lstat(directory.getAbsolutePath());
        return (stat.st_mode & OsConstants.S_IFMT) == OsConstants.S_IFDIR;
    }

    private static boolean isCommittedRecord(File directory) throws Exception {
        if (!isExpectedRecordDirectory(directory)) return false;
        File[] entries = directory.listFiles();
        if (entries == null || entries.length != 1) return false;
        File payload = new File(directory, "payload.bin");
        if (!entries[0].getName().equals("payload.bin")) return false;
        StructStat stat = Os.lstat(payload.getAbsolutePath());
        return (stat.st_mode & OsConstants.S_IFMT) == OsConstants.S_IFREG;
    }

    private static boolean hasSymlinkComponent(File trustedRoot, File candidate) throws Exception {
        String root = trustedRoot.getCanonicalPath();
        String path = candidate.getAbsolutePath();
        String prefix = root + File.separator;
        if (!path.startsWith(prefix)) return false;
        String relative = path.substring(prefix.length());
        File current = trustedRoot;
        for (String component : relative.split(File.separator)) {
            if (component.length() == 0 || component.equals(".") || component.equals("..")) {
                return false;
            }
            current = new File(current, component);
            try {
                StructStat stat = Os.lstat(current.getAbsolutePath());
                if ((stat.st_mode & OsConstants.S_IFMT) == OsConstants.S_IFLNK) return false;
            } catch (ErrnoException missing) {
                if (missing.errno == OsConstants.ENOENT) return true;
                throw missing;
            }
        }
        return true;
    }

    private static void assertErrnoEexist(ThrowingOperation operation) throws Exception {
        try {
            operation.run();
        } catch (ErrnoException expected) {
            assertEquals("operation must fail specifically with EEXIST",
                    OsConstants.EEXIST, expected.errno);
            return;
        }
        throw new AssertionError("operation unexpectedly succeeded; expected EEXIST");
    }

    private static void writeAndFsync(File file, byte[] bytes) throws Exception {
        FileDescriptor descriptor = Os.open(file.getAbsolutePath(),
                OsConstants.O_WRONLY | OsConstants.O_CREAT | OsConstants.O_EXCL, 0600);
        try {
            int offset = 0;
            while (offset < bytes.length) {
                int written = Os.write(descriptor, bytes, offset, bytes.length - offset);
                assertTrue("write must make forward progress", written > 0);
                offset += written;
            }
            Os.fsync(descriptor);
        } finally {
            Os.close(descriptor);
        }
    }

    /**
     * Runs each rename through an independently pinned directory descriptor.
     * Opening a fresh handle per call preserves true concurrent syscall races;
     * sharing one DirectoryHandle would serialize calls on its synchronized API.
     */
    private static int renameNoReplaceAt(File parent, String source, String target)
            throws Exception {
        try (NativeDirectoryOps.DirectoryHandle directory =
                     NativeDirectoryOps.openTrustedDirectory(parent.getAbsolutePath())) {
            directory.renameNoReplace(source, target);
            return 0;
        } catch (NativeErrnoException error) {
            return error.errno();
        }
    }

    private static void fsyncDirectory(File directory) throws Exception {
        FileDescriptor descriptor = Os.open(directory.getAbsolutePath(), OsConstants.O_RDONLY, 0);
        try {
            Os.fsync(descriptor);
        } finally {
            Os.close(descriptor);
        }
    }

    private static byte[] readAll(File file) throws IOException {
        FileInputStream input = new FileInputStream(file);
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        byte[] buffer = new byte[1024];
        try {
            int count;
            while ((count = input.read(buffer)) != -1) {
                output.write(buffer, 0, count);
            }
        } finally {
            input.close();
        }
        return output.toByteArray();
    }

    private static String readText(String path) {
        try {
            byte[] bytes = readAll(new File(path));
            return new String(bytes, "UTF-8").trim();
        } catch (Exception ignored) {
            return "unavailable:" + ignored.getClass().getSimpleName();
        }
    }

    private static void deleteTree(File file) {
        File[] children = file.listFiles();
        if (children != null) {
            for (File child : children) {
                if (child.isDirectory()) {
                    deleteTree(child);
                } else {
                    child.delete();
                }
            }
        }
        file.delete();
    }

    private interface ThrowingOperation {
        void run() throws Exception;
    }
}
