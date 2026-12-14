package dz.mukhbiri.app;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import android.system.ErrnoException;
import android.system.Os;
import android.system.OsConstants;

import androidx.test.ext.junit.runners.AndroidJUnit4;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;

import java.io.File;
import java.io.FileOutputStream;
import java.io.FileInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.util.UUID;

/**
 * Fault-injection tests for the isolated validation copy of the durable publication protocol.
 * Some tests exercise a deterministic filesystem model; the actual-publication tests call
 * the copied plugin method and use validation-only JNI/I/O seams. This is not production code.
 */
@RunWith(AndroidJUnit4.class)
public final class MigrationBackupFaultInjectionTest {
    private File root;
    // Stored-file read-back enforces the production container's minimum encoded size.
    // Keep the test payload above that boundary while retaining deterministic byte checks.
    private final byte[] payload = createPayload();

    private static byte[] createPayload() {
        byte[] bytes = new byte[96];
        for (int i = 0; i < bytes.length; i++) bytes[i] = (byte) (i * 31 + 7);
        return bytes;
    }

    @Before
    public void setUp() throws Exception {
        MukhbiriMigrationBackupPlugin.TestFaults.clear();
        NativeDirectoryOps.setFileFaultsForTest(0, 0, 0, 0, 0);
        NativeDirectoryOps.setWriteChunkLimitForTest(0);
        NativeDirectoryOps.setDirectorySyncEintrCountForTest(0);
        NativeDirectoryOps.setDirectoryFaultsForTest(0, 0, 0);
        NativeDirectoryOps.setFileCloseErrnoForTest(0);
        NativeDirectoryOps.setReadCloseErrnoForTest(0);
        NativeDirectoryOps.setReadAllocationFaultsForTest(false, false);
        File cache = androidx.test.platform.app.InstrumentationRegistry.getInstrumentation()
                .getTargetContext().getCacheDir();
        root = new File(cache, "migration-fault-injection-" + UUID.randomUUID());
        assertTrue("fault test root must be created", root.mkdir());
    }

    @After
    public void tearDown() {
        MukhbiriMigrationBackupPlugin.TestFaults.clear();
        NativeDirectoryOps.setFileFaultsForTest(0, 0, 0, 0, 0);
        NativeDirectoryOps.setWriteChunkLimitForTest(0);
        NativeDirectoryOps.setDirectorySyncEintrCountForTest(0);
        NativeDirectoryOps.setDirectoryFaultsForTest(0, 0, 0);
        NativeDirectoryOps.setFileCloseErrnoForTest(0);
        NativeDirectoryOps.setReadCloseErrnoForTest(0);
        NativeDirectoryOps.setReadAllocationFaultsForTest(false, false);
        if (root != null && root.exists()) deleteTree(root);
    }

    @Test
    public void fileFsyncFailureDoesNotPublishAndCleansTemporaryFile() throws Exception {
        FaultOps ops = new FaultOps(Failure.FILE_FSYNC);
        expectFailure(ops);
        assertFalse("target must not exist before successful rename", ops.target.exists());
        assertFalse("temporary file must be cleaned after pre-publication failure", ops.temporary.exists());
        assertEquals("rename must not be attempted after file fsync failure", 0, ops.renameCalls);
        assertEquals("fallback rename must never be attempted", 0, ops.fallbackCalls);
    }

    @Test
    public void closeFailureDoesNotPublishAndCleansTemporaryFile() throws Exception {
        FaultOps ops = new FaultOps(Failure.CLOSE);
        expectFailure(ops);
        assertFalse("target must not exist after close failure", ops.target.exists());
        assertFalse("temporary file must be cleaned after close failure", ops.temporary.exists());
        assertEquals("rename must not run after close failure", 0, ops.renameCalls);
        assertEquals("no fallback is permitted", 0, ops.fallbackCalls);
    }

    @Test
    public void renameat2FailureDoesNotPublishOrFallbackAndCleansTemporaryFile() throws Exception {
        FaultOps ops = new FaultOps(Failure.RENAME);
        expectFailure(ops);
        assertFalse("target must not exist when atomic no-replace rename fails", ops.target.exists());
        assertFalse("temporary file must be cleaned when rename fails", ops.temporary.exists());
        assertEquals("exactly one no-replace publication attempt is expected", 1, ops.renameCalls);
        assertEquals("ordinary rename fallback is forbidden", 0, ops.fallbackCalls);
    }

    @Test
    public void directoryFsyncFailureAfterRenameRetainsPublishedTarget() throws Exception {
        FaultOps ops = new FaultOps(Failure.DIRECTORY_FSYNC);
        expectFailure(ops);
        assertTrue("target must remain after rename even if directory fsync fails", ops.target.isFile());
        assertArrayEquals("published bytes must remain intact", payload, readAll(ops.target));
        assertFalse("source temporary name is consumed by successful rename", ops.temporary.exists());
        assertEquals("publication must not be retried through fallback", 0, ops.fallbackCalls);
    }

    @Test
    public void readBackFailureAfterRenameRetainsPublishedTarget() throws Exception {
        FaultOps ops = new FaultOps(Failure.READ_BACK);
        expectFailure(ops);
        assertTrue("target must remain after read-back failure", ops.target.isFile());
        assertArrayEquals("read-back failure must not mutate published bytes", payload, readAll(ops.target));
        assertFalse("temporary name must remain consumed", ops.temporary.exists());
        assertEquals("fallback rename must never run", 0, ops.fallbackCalls);
    }

    @Test
    public void integratedFileFsyncFailureCleansTempAndClosesDescriptors() throws Exception {
        assertIntegratedPrePublicationFailure(false);
    }

    @Test
    public void integratedFileCloseFailureCleansTempAndClosesDescriptors() throws Exception {
        assertIntegratedPrePublicationFailure(true);
    }

    private void assertIntegratedPrePublicationFailure(boolean failClose) throws Exception {
        String operationId = UUID.randomUUID().toString().replace("-", "");
        File target = new File(root, "daily-report-migration-" + operationId + ".mgbak");
        int directoriesBefore = NativeDirectoryOps.openHandleCountForTest();
        int filesBefore = NativeDirectoryOps.openFileHandleCountForTest();
        if (failClose) {
            NativeDirectoryOps.setFileCloseErrnoForTest(OsConstants.EIO);
        } else {
            NativeDirectoryOps.setFileFaultsForTest(0, 0, 0, OsConstants.EIO, 0);
        }
        try {
            MukhbiriMigrationBackupPlugin.writeExclusiveDurableAndReadBack(
                    root, operationId, payload);
            fail("injected descriptor-relative pre-publication failure must be surfaced");
        } catch (IOException expected) {
            // Expected: the target must remain unpublished.
        }
        assertFalse("pre-publication failure must not create target", target.exists());
        assertNoTemporaryFiles();
        assertEquals("directory descriptor must close after pre-publication failure",
                directoriesBefore, NativeDirectoryOps.openHandleCountForTest());
        assertEquals("file descriptor must close after pre-publication failure",
                filesBefore, NativeDirectoryOps.openFileHandleCountForTest());
    }

    @Test
    public void integratedDirectoryFsyncFailureRetainsTargetAndClosesDescriptors() throws Exception {
        String operationId = UUID.randomUUID().toString().replace("-", "");
        File target = new File(root, "daily-report-migration-" + operationId + ".mgbak");
        int directoriesBefore = NativeDirectoryOps.openHandleCountForTest();
        int filesBefore = NativeDirectoryOps.openFileHandleCountForTest();
        NativeDirectoryOps.setDirectoryFaultsForTest(OsConstants.EIO, 0, 0);
        try {
            MukhbiriMigrationBackupPlugin.writeExclusiveDurableAndReadBack(
                    root, operationId, payload);
            fail("injected descriptor-relative directory fsync failure must be surfaced");
        } catch (IOException expected) {
            // Rename already happened; preserve the published target.
        }
        assertTrue("directory fsync failure must retain the published target", target.isFile());
        assertArrayEquals("published bytes must remain intact", payload, readAll(target));
        assertNoTemporaryFiles();
        assertEquals("directory descriptor must close after fsync failure",
                directoriesBefore, NativeDirectoryOps.openHandleCountForTest());
        assertEquals("file descriptor must already be closed before directory fsync",
                filesBefore, NativeDirectoryOps.openFileHandleCountForTest());
    }

    private void assertNoTemporaryFiles() {
        File[] entries = root.listFiles();
        assertTrue("test directory listing must be available", entries != null);
        for (File entry : entries) {
            assertFalse("temporary file must not remain: " + entry.getName(),
                    entry.getName().endsWith(".tmp"));
        }
    }

    @Test
    public void integratedPublicationHandlesRepeatedShortWritesAndPreservesExactBytes() throws Exception {
        String operationId = UUID.randomUUID().toString().replace("-", "");
        File target = new File(root, "daily-report-migration-" + operationId + ".mgbak");
        int directoriesBefore = NativeDirectoryOps.openHandleCountForTest();
        int filesBefore = NativeDirectoryOps.openFileHandleCountForTest();
        NativeDirectoryOps.setWriteChunkLimitForTest(2);
        MukhbiriMigrationBackupPlugin.PublicationResult result =
                MukhbiriMigrationBackupPlugin.writeExclusiveDurableAndReadBack(
                        root, operationId, payload);
        try {
            assertTrue("short-write publication must create the final target", target.isFile());
            assertArrayEquals("short-write loop must preserve exact bytes", payload, result.readBack);
            assertArrayEquals("stored bytes must match the original payload", payload, readAll(target));
            assertEquals("directory descriptor must close after short writes",
                    directoriesBefore, NativeDirectoryOps.openHandleCountForTest());
            assertEquals("file descriptor must close after short writes",
                    filesBefore, NativeDirectoryOps.openFileHandleCountForTest());
            assertNoTemporaryFiles();
        } finally {
            java.util.Arrays.fill(result.readBack, (byte) 0);
        }
    }

    @Test
    public void integratedWriteFailureCleansTempAndClosesDescriptors() throws Exception {
        String operationId = UUID.randomUUID().toString().replace("-", "");
        File target = new File(root, "daily-report-migration-" + operationId + ".mgbak");
        int directoriesBefore = NativeDirectoryOps.openHandleCountForTest();
        int filesBefore = NativeDirectoryOps.openFileHandleCountForTest();
        NativeDirectoryOps.setFileFaultsForTest(OsConstants.EIO, 0, 0, 0, 0);
        try {
            MukhbiriMigrationBackupPlugin.writeExclusiveDurableAndReadBack(
                    root, operationId, payload);
            fail("injected native write error must stop publication");
        } catch (IOException expected) {
            assertTrue("native write error must identify the write operation",
                    expected.getMessage().contains("write failed"));
        }
        assertFalse("write error must not publish the target", target.exists());
        assertNoTemporaryFiles();
        assertEquals("directory descriptor must close after write failure",
                directoriesBefore, NativeDirectoryOps.openHandleCountForTest());
        assertEquals("file descriptor must close after write failure",
                filesBefore, NativeDirectoryOps.openFileHandleCountForTest());
    }

    @Test
    public void integratedPublicationNeverReplacesExistingTarget() throws Exception {
        String operationId = UUID.randomUUID().toString().replace("-", "");
        File target = new File(root, "daily-report-migration-" + operationId + ".mgbak");
        byte[] original = new byte[] { 0x11, 0x22, 0x33, 0x44 };
        try (FileOutputStream output = new FileOutputStream(target)) {
            output.write(original);
            output.flush();
        }
        int directoriesBefore = NativeDirectoryOps.openHandleCountForTest();
        int filesBefore = NativeDirectoryOps.openFileHandleCountForTest();
        try {
            MukhbiriMigrationBackupPlugin.writeExclusiveDurableAndReadBack(
                    root, operationId, payload);
            fail("RENAME_NOREPLACE must reject an existing target");
        } catch (NativeErrnoException expected) {
            assertEquals("existing target must be rejected with EEXIST",
                    OsConstants.EEXIST, expected.errno());
        }
        assertArrayEquals("existing target bytes must never be replaced", original, readAll(target));
        assertNoTemporaryFiles();
        assertEquals("directory descriptor must close after collision",
                directoriesBefore, NativeDirectoryOps.openHandleCountForTest());
        assertEquals("file descriptor must close after collision",
                filesBefore, NativeDirectoryOps.openFileHandleCountForTest());
    }

    @Test
    public void injectedNativeRenameErrnoExercisesActualPublicationMethod() throws Exception {
        String operationId = "0123456789abcdef0123456789abcdef";
        File expectedTarget = new File(root,
                "daily-report-migration-" + operationId + ".mgbak");

        NativeDirectoryOps.setDirectoryFaultsForTest(0, 0, OsConstants.EIO);
        try {
            MukhbiriMigrationBackupPlugin.writeExclusiveDurableAndReadBack(
                    root, operationId, payload);
            fail("injected dirfd rename errno must be surfaced by the publication method");
        } catch (NativeErrnoException expected) {
            assertEquals("publication method must preserve the native errno",
                    OsConstants.EIO, expected.errno());
        }

        assertFalse("failed native publication must not create the final target",
                expectedTarget.exists());
        File[] leftovers = root.listFiles();
        assertTrue("test directory listing must be available", leftovers != null);
        for (File entry : leftovers) {
            assertFalse("pre-publication temporary file must be cleaned: " + entry.getName(),
                    entry.getName().endsWith(".tmp"));
        }

        // The injected errno is one-shot. The next integrated publication must reach renameat2.
        String nextOperationId = "1123456789abcdef0123456789abcdef";
        File nextTarget = new File(root,
                "daily-report-migration-" + nextOperationId + ".mgbak");
        MukhbiriMigrationBackupPlugin.PublicationResult result =
                MukhbiriMigrationBackupPlugin.writeExclusiveDurableAndReadBack(
                        root, nextOperationId, payload);
        try {
            assertTrue("one-shot injection must not poison the next syscall", nextTarget.isFile());
            assertArrayEquals("real dirfd syscall must publish exact bytes",
                    payload, result.readBack);
            assertArrayEquals("published file must contain exact bytes", payload, readAll(nextTarget));
        } finally {
            java.util.Arrays.fill(result.readBack, (byte) 0);
        }
    }

    @Test
    public void integratedPublicationStaysOnPinnedDirectoryAfterParentPathSwap() throws Exception {
        String operationId = UUID.randomUUID().toString().replace("-", "");
        String targetName = "daily-report-migration-" + operationId + ".mgbak";
        File movedRoot = new File(root.getParentFile(), root.getName() + "-pinned");
        int directoriesBefore = NativeDirectoryOps.openHandleCountForTest();
        int filesBefore = NativeDirectoryOps.openFileHandleCountForTest();

        MukhbiriMigrationBackupPlugin.setDirectoryOpenedHookForTest(() -> {
            try {
                Os.rename(root.getAbsolutePath(), movedRoot.getAbsolutePath());
                Os.mkdir(root.getAbsolutePath(), 0700);
            } catch (Exception error) {
                throw new IllegalStateException("unable to swap test directory path", error);
            }
        });

        MukhbiriMigrationBackupPlugin.PublicationResult result;
        try {
            result = MukhbiriMigrationBackupPlugin.writeExclusiveDurableAndReadBack(
                    root, operationId, payload);
        } finally {
            MukhbiriMigrationBackupPlugin.setDirectoryOpenedHookForTest(null);
        }

        try {
            assertTrue("published file must be in the originally opened directory",
                    new File(movedRoot, targetName).isFile());
            assertFalse("replacement directory at the old path must not receive the file",
                    new File(root, targetName).exists());
            assertArrayEquals("read-back must use the pinned directory descriptor",
                    payload, result.readBack);
            assertEquals("directory descriptor must be released",
                    directoriesBefore, NativeDirectoryOps.openHandleCountForTest());
            assertEquals("file descriptor must be released",
                    filesBefore, NativeDirectoryOps.openFileHandleCountForTest());
        } finally {
            java.util.Arrays.fill(result.readBack, (byte) 0);
            deleteTree(movedRoot);
        }
    }

    @Test
    public void integratedPublicationRetriesShortWritesAndEintrAndPreservesBytes() throws Exception {
        String operationId = UUID.randomUUID().toString().replace("-", "");
        File target = new File(root, "daily-report-migration-" + operationId + ".mgbak");
        int directoriesBefore = NativeDirectoryOps.openHandleCountForTest();
        int filesBefore = NativeDirectoryOps.openFileHandleCountForTest();

        NativeDirectoryOps.setWriteChunkLimitForTest(7);
        NativeDirectoryOps.setFileFaultsForTest(0, 0, 3, 0, 0);
        MukhbiriMigrationBackupPlugin.PublicationResult result =
                MukhbiriMigrationBackupPlugin.writeExclusiveDurableAndReadBack(
                        root, operationId, payload);
        try {
            assertArrayEquals("integrated read-back must preserve exact bytes", payload, result.readBack);
            assertTrue("integrated publication must create the final target", target.isFile());
            assertArrayEquals("published target must preserve exact bytes", payload, readAll(target));
            assertEquals("directory descriptor must be released", directoriesBefore,
                    NativeDirectoryOps.openHandleCountForTest());
            assertEquals("file descriptor must be released", filesBefore,
                    NativeDirectoryOps.openFileHandleCountForTest());
            assertNoTemporaryFiles();
        } finally {
            java.util.Arrays.fill(result.readBack, (byte) 0);
        }
    }

    @Test
    public void integratedFileFsyncFailureCleansTempAndClosesDescriptors() throws Exception {
        String operationId = UUID.randomUUID().toString().replace("-", "");
        File target = new File(root, "daily-report-migration-" + operationId + ".mgbak");
        int directoriesBefore = NativeDirectoryOps.openHandleCountForTest();
        int filesBefore = NativeDirectoryOps.openFileHandleCountForTest();
        NativeDirectoryOps.setFileFaultsForTest(0, 0, 0, OsConstants.EIO, 0);

        try {
            MukhbiriMigrationBackupPlugin.writeExclusiveDurableAndReadBack(root, operationId, payload);
            fail("injected descriptor-relative file fsync failure must be surfaced");
        } catch (IOException expected) {
            // Expected: publication must stop before rename.
        }
        assertFalse("file fsync failure must not publish the target", target.exists());
        assertNoTemporaryFiles();
        assertEquals("directory descriptor must close after file fsync failure",
                directoriesBefore, NativeDirectoryOps.openHandleCountForTest());
        assertEquals("file descriptor must close after file fsync failure",
                filesBefore, NativeDirectoryOps.openFileHandleCountForTest());
    }

    @Test
    public void integratedReadBackFailureRetainsPublishedTargetAndClosesDirectory() throws Exception {
        String operationId = UUID.randomUUID().toString().replace("-", "");
        File target = new File(root, "daily-report-migration-" + operationId + ".mgbak");
        int directoriesBefore = NativeDirectoryOps.openHandleCountForTest();
        int filesBefore = NativeDirectoryOps.openFileHandleCountForTest();
        NativeDirectoryOps.setReadCloseErrnoForTest(OsConstants.EIO);

        try {
            MukhbiriMigrationBackupPlugin.writeExclusiveDurableAndReadBack(root, operationId, payload);
            fail("injected integrated read-back failure must be surfaced");
        } catch (IOException expected) {
            // Expected: rename already happened, so the final file must remain.
        }
        assertTrue("read-back failure must retain the published target", target.isFile());
        assertArrayEquals("read-back failure must not mutate published bytes", payload, readAll(target));
        assertNoTemporaryFiles();
        assertEquals("directory descriptor must close after read-back failure",
                directoriesBefore, NativeDirectoryOps.openHandleCountForTest());
        assertEquals("file descriptor must already be closed before read-back",
                filesBefore, NativeDirectoryOps.openFileHandleCountForTest());
    }

    @Test
    public void integratedReadBackFailureRemainsPrimaryWhenDirectoryCloseAlsoFails() throws Exception {
        String operationId = UUID.randomUUID().toString().replace("-", "");
        File target = new File(root, "daily-report-migration-" + operationId + ".mgbak");
        int directoriesBefore = NativeDirectoryOps.openHandleCountForTest();
        int filesBefore = NativeDirectoryOps.openFileHandleCountForTest();
        NativeDirectoryOps.setReadCloseErrnoForTest(OsConstants.EIO);
        NativeDirectoryOps.setDirectoryFaultsForTest(0, OsConstants.EIO, 0);

        try {
            MukhbiriMigrationBackupPlugin.writeExclusiveDurableAndReadBack(root, operationId, payload);
            fail("combined read-back and directory-close failures must be surfaced");
        } catch (IOException expected) {
            assertTrue("read descriptor close failure must remain the primary error",
                    expected.getMessage().contains("close read fd failed"));
            assertEquals("directory close failure must be retained as suppressed", 1,
                    expected.getSuppressed().length);
            assertTrue("suppressed failure must identify directory close",
                    expected.getSuppressed()[0].getMessage().contains("close directory"));
        }

        assertTrue("published target must remain after post-publication failures", target.isFile());
        assertArrayEquals("published target bytes must remain unchanged", payload, readAll(target));
        assertNoTemporaryFiles();
        assertEquals("directory descriptor must close despite reported close errno",
                directoriesBefore, NativeDirectoryOps.openHandleCountForTest());
        assertEquals("file descriptor must be closed before read-back",
                filesBefore, NativeDirectoryOps.openFileHandleCountForTest());
    }

    @Test
    public void integratedPublicationNeverReplacesExistingTarget() throws Exception {
        String operationId = UUID.randomUUID().toString().replace("-", "");
        File target = new File(root, "daily-report-migration-" + operationId + ".mgbak");
        byte[] original = new byte[] { 0x21, 0x32, 0x43, 0x54 };
        try (FileOutputStream output = new FileOutputStream(target)) {
            output.write(original);
            output.flush();
        }
        int directoriesBefore = NativeDirectoryOps.openHandleCountForTest();
        int filesBefore = NativeDirectoryOps.openFileHandleCountForTest();

        try {
            MukhbiriMigrationBackupPlugin.writeExclusiveDurableAndReadBack(root, operationId, payload);
            fail("descriptor-relative RENAME_NOREPLACE must reject an existing target");
        } catch (IOException expected) {
            // NativeDirectoryOps surfaces the errno as an IOException.
        }
        assertArrayEquals("existing target bytes must never be replaced", original, readAll(target));
        assertNoTemporaryFiles();
        assertEquals("directory descriptor must close after rename rejection",
                directoriesBefore, NativeDirectoryOps.openHandleCountForTest());
        assertEquals("file descriptor must close after rename rejection",
                filesBefore, NativeDirectoryOps.openFileHandleCountForTest());
    }

    @Test
    public void integratedDirectorySyncRetriesEintrAndCompletesPublication() throws Exception {
        String operationId = UUID.randomUUID().toString().replace("-", "");
        File target = new File(root, "daily-report-migration-" + operationId + ".mgbak");
        int directoriesBefore = NativeDirectoryOps.openHandleCountForTest();
        int filesBefore = NativeDirectoryOps.openFileHandleCountForTest();
        NativeDirectoryOps.setDirectorySyncEintrCountForTest(2);

        MukhbiriMigrationBackupPlugin.PublicationResult result =
                MukhbiriMigrationBackupPlugin.writeExclusiveDurableAndReadBack(
                        root, operationId, payload);
        try {
            assertTrue("publication must complete after retryable directory fsync EINTR", target.isFile());
            assertArrayEquals("read-back must match after directory fsync retry", payload, result.readBack);
            assertEquals("directory descriptor must close after successful publication",
                    directoriesBefore, NativeDirectoryOps.openHandleCountForTest());
            assertEquals("file descriptor must close after successful publication",
                    filesBefore, NativeDirectoryOps.openFileHandleCountForTest());
        } finally {
            java.util.Arrays.fill(result.readBack, (byte) 0);
        }
    }

    @Test
    public void integratedRenameErrnoCleansTemporaryAndPreservesExistingTarget() throws Exception {
        String operationId = UUID.randomUUID().toString().replace("-", "");
        File target = new File(root, "daily-report-migration-" + operationId + ".mgbak");
        byte[] original = new byte[] { 0x31, 0x42, 0x53 };
        try (FileOutputStream output = new FileOutputStream(target)) { output.write(original); }
        int directoriesBefore = NativeDirectoryOps.openHandleCountForTest();
        int filesBefore = NativeDirectoryOps.openFileHandleCountForTest();
        NativeDirectoryOps.setDirectoryFaultsForTest(0, 0, OsConstants.EIO);
        try {
            MukhbiriMigrationBackupPlugin.writeExclusiveDurableAndReadBack(root, operationId, payload);
            fail("injected renameat2 errno must be surfaced");
        } catch (IOException expected) {
            // Expected: the no-replace publication failed before consuming the temp.
        }
        assertArrayEquals("existing final target must remain byte-for-byte intact", original, readAll(target));
        assertNoTemporaryFiles();
        assertEquals(directoriesBefore, NativeDirectoryOps.openHandleCountForTest());
        assertEquals(filesBefore, NativeDirectoryOps.openFileHandleCountForTest());
    }

    @Test
    public void integratedDirectorySyncFailureRetainsPublishedTargetAndClosesDirectory() throws Exception {
        String operationId = UUID.randomUUID().toString().replace("-", "");
        File target = new File(root, "daily-report-migration-" + operationId + ".mgbak");
        int directoriesBefore = NativeDirectoryOps.openHandleCountForTest();
        int filesBefore = NativeDirectoryOps.openFileHandleCountForTest();
        NativeDirectoryOps.setDirectoryFaultsForTest(OsConstants.EIO, 0, 0);
        try {
            MukhbiriMigrationBackupPlugin.writeExclusiveDurableAndReadBack(root, operationId, payload);
            fail("injected directory fsync errno must be surfaced");
        } catch (IOException expected) {
            // Rename has completed; durability failure must not remove the final entry.
        }
        assertTrue("directory fsync failure must retain the published target", target.isFile());
        assertArrayEquals(payload, readAll(target));
        assertNoTemporaryFiles();
        assertEquals(directoriesBefore, NativeDirectoryOps.openHandleCountForTest());
        assertEquals(filesBefore, NativeDirectoryOps.openFileHandleCountForTest());
    }

    @Test
    public void integratedDirectorySyncFailureRemainsPrimaryWhenDirectoryCloseAlsoFails() throws Exception {
        String operationId = UUID.randomUUID().toString().replace("-", "");
        File target = new File(root, "daily-report-migration-" + operationId + ".mgbak");
        int directoriesBefore = NativeDirectoryOps.openHandleCountForTest();
        int filesBefore = NativeDirectoryOps.openFileHandleCountForTest();
        NativeDirectoryOps.setDirectoryFaultsForTest(OsConstants.EIO, OsConstants.EIO, 0);
        try {
            MukhbiriMigrationBackupPlugin.writeExclusiveDurableAndReadBack(root, operationId, payload);
            fail("combined directory fsync and close failures must be surfaced");
        } catch (IOException expected) {
            assertTrue("directory fsync must remain the primary failure",
                    expected.getMessage().contains("fsync directory"));
            assertEquals("directory close failure must be retained as suppressed", 1,
                    expected.getSuppressed().length);
            assertTrue("suppressed failure must identify directory close",
                    expected.getSuppressed()[0].getMessage().contains("close directory"));
        }
        assertTrue("published target must remain after directory fsync/close failures", target.isFile());
        assertArrayEquals("published target bytes must remain intact", payload, readAll(target));
        assertNoTemporaryFiles();
        assertEquals(directoriesBefore, NativeDirectoryOps.openHandleCountForTest());
        assertEquals(filesBefore, NativeDirectoryOps.openFileHandleCountForTest());
    }

    @Test
    public void integratedFileCloseFailureStopsBeforeRenameAndClosesHandles() throws Exception {
        String operationId = UUID.randomUUID().toString().replace("-", "");
        File target = new File(root, "daily-report-migration-" + operationId + ".mgbak");
        int directoriesBefore = NativeDirectoryOps.openHandleCountForTest();
        int filesBefore = NativeDirectoryOps.openFileHandleCountForTest();
        NativeDirectoryOps.setFileCloseErrnoForTest(OsConstants.EIO);
        try {
            MukhbiriMigrationBackupPlugin.writeExclusiveDurableAndReadBack(root, operationId, payload);
            fail("injected file close failure must be surfaced before publication");
        } catch (IOException expected) {
            // close actually releases the fd, then reports the injected close error.
        }
        assertFalse("file close failure must prevent publication", target.exists());
        assertNoTemporaryFiles();
        assertEquals(directoriesBefore, NativeDirectoryOps.openHandleCountForTest());
        assertEquals(filesBefore, NativeDirectoryOps.openFileHandleCountForTest());
    }

    @Test
    public void integratedDirectoryCloseFailureSurfacesButRetainsPublishedTarget() throws Exception {
        String operationId = UUID.randomUUID().toString().replace("-", "");
        File target = new File(root, "daily-report-migration-" + operationId + ".mgbak");
        int directoriesBefore = NativeDirectoryOps.openHandleCountForTest();
        int filesBefore = NativeDirectoryOps.openFileHandleCountForTest();
        NativeDirectoryOps.setDirectoryFaultsForTest(0, OsConstants.EIO, 0);
        try {
            MukhbiriMigrationBackupPlugin.writeExclusiveDurableAndReadBack(root, operationId, payload);
            fail("injected directory close failure must be surfaced");
        } catch (IOException expected) {
            // The descriptor is closed; publication and read-back already completed.
        }
        assertTrue("directory close failure must not delete the published target", target.isFile());
        assertArrayEquals(payload, readAll(target));
        assertEquals(directoriesBefore, NativeDirectoryOps.openHandleCountForTest());
        assertEquals(filesBefore, NativeDirectoryOps.openFileHandleCountForTest());
    }

    @Test
    public void integratedPartialWriteFailureCleansTemporaryAndClosesDescriptors() throws Exception {
        String operationId = UUID.randomUUID().toString().replace("-", "");
        File target = new File(root, "daily-report-migration-" + operationId + ".mgbak");
        int directoriesBefore = NativeDirectoryOps.openHandleCountForTest();
        int filesBefore = NativeDirectoryOps.openFileHandleCountForTest();
        NativeDirectoryOps.setWriteChunkLimitForTest(7);
        NativeDirectoryOps.setFileFaultsForTest(OsConstants.EIO, 13, 0, 0, 0);

        try {
            MukhbiriMigrationBackupPlugin.writeExclusiveDurableAndReadBack(root, operationId, payload);
            fail("write failure after partial bytes must be surfaced");
        } catch (IOException expected) {
            assertTrue("primary error must identify the failed write",
                    expected.getMessage().contains("write failed"));
        }
        assertFalse("partial write must never publish the final target", target.exists());
        assertNoTemporaryFiles();
        assertEquals("directory descriptor must close after partial write failure",
                directoriesBefore, NativeDirectoryOps.openHandleCountForTest());
        assertEquals("file descriptor must close after partial write failure",
                filesBefore, NativeDirectoryOps.openFileHandleCountForTest());
    }

    @Test
    public void integratedPartialWriteAndUnlinkFailureLeavesTempVisibleAndReportsCleanupError() throws Exception {
        String operationId = UUID.randomUUID().toString().replace("-", "");
        File target = new File(root, "daily-report-migration-" + operationId + ".mgbak");
        int directoriesBefore = NativeDirectoryOps.openHandleCountForTest();
        int filesBefore = NativeDirectoryOps.openFileHandleCountForTest();
        NativeDirectoryOps.setWriteChunkLimitForTest(7);
        NativeDirectoryOps.setFileFaultsForTest(OsConstants.EIO, 13, 0, 0, OsConstants.EACCES);

        try {
            MukhbiriMigrationBackupPlugin.writeExclusiveDurableAndReadBack(root, operationId, payload);
            fail("partial write and cleanup failures must be surfaced");
        } catch (IOException expected) {
            assertTrue("primary write failure must remain the thrown exception",
                    expected.getMessage().contains("write failed"));
            assertEquals("cleanup failure must be attached as a suppressed exception",
                    1, expected.getSuppressed().length);
            assertTrue("suppressed exception must identify unlink failure",
                    expected.getSuppressed()[0].getMessage().contains("unlinkat failed"));
        }

        assertFalse("failed publication must not create the final target", target.exists());
        File[] leftovers = root.listFiles((directory, name) -> name.endsWith(".tmp"));
        assertTrue("failed unlink must leave the temporary entry visible for recovery/cleanup",
                leftovers != null && leftovers.length == 1);
        // The 7-byte write cap advances to 14 bytes before the injected
        // threshold (13) is observed on the next syscall.
        assertEquals("the failed write must leave the expected partial byte count",
                14L, leftovers[0].length());
        byte[] expectedPartial = new byte[14];
        System.arraycopy(payload, 0, expectedPartial, 0, expectedPartial.length);
        assertArrayEquals("the temporary entry must contain the exact written payload prefix",
                expectedPartial, readAll(leftovers[0]));
        assertEquals("directory descriptor must close after unlink failure",
                directoriesBefore, NativeDirectoryOps.openHandleCountForTest());
        assertEquals("file descriptor must close after unlink failure",
                filesBefore, NativeDirectoryOps.openFileHandleCountForTest());
    }

    @Test
    public void successfulPublicationHasOneFinalNameAndExactBytes() throws Exception {
        FaultOps ops = new FaultOps(Failure.NONE);
        ops.publish(payload);
        assertTrue(ops.target.isFile());
        assertArrayEquals(payload, readAll(ops.target));
        assertFalse(ops.temporary.exists());
        assertEquals(1, ops.renameCalls);
        assertEquals(0, ops.fallbackCalls);
    }

    private void expectFailure(FaultOps ops) throws Exception {
        try {
            ops.publish(payload);
            fail("injected failure must be surfaced");
        } catch (IOException expected) {
            // Expected injected failure.
        }
    }

    private enum Failure { NONE, FILE_FSYNC, CLOSE, RENAME, DIRECTORY_FSYNC, READ_BACK }

    /**
     * Deterministic filesystem-operation seam. Its order mirrors the production protocol:
     * exclusive temp create -> write -> file fsync -> close -> atomic no-replace rename
     * -> parent directory fsync -> read-back verification.
     */
    private final class FaultOps {
        final Failure failure;
        final File temporary = new File(root, ".backup-" + UUID.randomUUID() + ".tmp");
        final File target = new File(root, "backup-final.mgbak");
        int renameCalls;
        int fallbackCalls;

        FaultOps(Failure failure) { this.failure = failure; }

        void publish(byte[] bytes) throws IOException {
            boolean published = false;
            FileOutputStream output = null;
            try {
                output = new FileOutputStream(temporary, false);
                output.write(bytes);
                output.flush();
                if (failure == Failure.FILE_FSYNC) throw new IOException("injected file fsync failure");
                output.close();
                output = null;
                if (failure == Failure.CLOSE) throw new IOException("injected close failure");

                renameCalls++;
                if (failure == Failure.RENAME || target.exists()) {
                    throw new IOException("injected renameat2(RENAME_NOREPLACE) failure");
                }
                if (!temporary.renameTo(target)) throw new IOException("atomic publication model failed");
                published = true;

                if (failure == Failure.DIRECTORY_FSYNC) {
                    throw new IOException("injected parent directory fsync failure");
                }
                byte[] readBack = readAll(target);
                if (failure == Failure.READ_BACK) throw new IOException("injected read-back failure");
                if (!java.util.Arrays.equals(bytes, readBack)) {
                    throw new IOException("read-back bytes mismatch");
                }
            } finally {
                if (output != null) {
                    try { output.close(); } catch (IOException ignored) {}
                }
                // Critical invariant: once rename succeeded, later failures must never
                // delete the final target. Cleanup is limited to the pre-publication temp.
                if (!published && temporary.exists()) temporary.delete();
            }
        }
    }

    private static void deleteTree(File file) {
        File[] children = file.listFiles();
        if (children != null) {
            for (File child : children) deleteTree(child);
        }
        file.delete();
    }

    private static byte[] readAll(File file) throws IOException {
        FileInputStream input = new FileInputStream(file);
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        byte[] buffer = new byte[1024];
        try {
            int count;
            while ((count = input.read(buffer)) != -1) output.write(buffer, 0, count);
        } finally {
            input.close();
        }
        return output.toByteArray();
    }
}