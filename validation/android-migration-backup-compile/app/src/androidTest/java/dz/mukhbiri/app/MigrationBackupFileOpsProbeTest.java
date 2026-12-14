package dz.mukhbiri.app;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import android.content.Context;
import android.system.Os;
import android.util.Log;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.io.File;
import java.io.IOException;
import java.util.UUID;
import org.junit.Test;
import org.junit.runner.RunWith;

@RunWith(AndroidJUnit4.class)
public final class MigrationBackupFileOpsProbeTest {
    private static final String TAG = "MigrationFileOpsProbe";

    @Test
    public void missingEntryUsesTypedErrnoAndOnlyThenMapsToFileNotFound() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        File anchor = new File(context.getCacheDir(), "typed-errno-" + UUID.randomUUID());
        assertTrue(anchor.mkdir());
        try (NativeDirectoryOps.DirectoryHandle root =
                     NativeDirectoryOps.openTrustedDirectory(anchor.getAbsolutePath())) {
            try {
                root.readFile("absent.mgbak");
                throw new AssertionError("missing entry must be rejected");
            } catch (java.io.FileNotFoundException missing) {
                assertTrue("missing entry must retain its native errno cause",
                        missing.getCause() instanceof NativeErrnoException);
                NativeErrnoException nativeError = (NativeErrnoException) missing.getCause();
                assertEquals("openat read", nativeError.operation());
                assertEquals(2, nativeError.errno());
            }
        } finally {
            assertTrue(anchor.delete());
        }
    }

    @Test
    public void descriptorRelativeCreateWriteReadUnlinkAndHandleLifecycle() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        File anchor = new File(context.getCacheDir(), "file-ops-" + UUID.randomUUID());
        assertTrue(anchor.mkdir());
        int fdBaseline = fdCount();
        int ownedBaseline = NativeDirectoryOpsTestHooks.openFileHandleCountForTest();
        try (NativeDirectoryOps.DirectoryHandle root =
                     NativeDirectoryOps.openTrustedDirectory(anchor.getAbsolutePath())) {
            byte[] expected = new byte[8193];
            for (int i = 0; i < expected.length; i++) expected[i] = (byte) (i * 31 + 7);
            NativeDirectoryOpsTestHooks.setWriteChunkLimitForTest(7);
            try (NativeDirectoryOps.FileHandle file = root.createFile("payload.bin", 0600)) {
                assertEquals(ownedBaseline + 1, NativeDirectoryOpsTestHooks.openFileHandleCountForTest());
                file.writeFully(expected);
                file.sync();
            } finally {
                NativeDirectoryOpsTestHooks.setWriteChunkLimitForTest(0);
            }
            assertEquals("file handle count must return to baseline",
                    ownedBaseline, NativeDirectoryOpsTestHooks.openFileHandleCountForTest());
            assertArrayEquals("short-write loop must preserve every byte",
                    expected, root.readFile("payload.bin"));
            int fdWithRootOpen = fdCount();
            NativeDirectoryOpsTestHooks.setReadCloseErrnoForTest(5);
            try {
                root.readFile("payload.bin");
                throw new AssertionError("read descriptor close failure must be surfaced");
            } catch (IOException expectedReadCloseFailure) {
                assertTrue("read close errno must remain observable",
                        expectedReadCloseFailure.getMessage().contains("close read fd failed")
                                && expectedReadCloseFailure.getMessage().contains("errno=5"));
            } finally {
                NativeDirectoryOpsTestHooks.setReadCloseErrnoForTest(0);
            }
            assertEquals("read descriptor must be released even when close error is reported",
                    fdWithRootOpen, fdCount());
            assertArrayEquals("one-shot read-close fault must not affect the next read",
                    expected, root.readFile("payload.bin"));
            try (NativeDirectoryOps.FileHandle retried = root.createFile("eintr.bin", 0600)) {
                NativeDirectoryOpsTestHooks.setFileFaultsForTest(0, 0, 1, 0, 0);
                try {
                    retried.writeFully(new byte[] {4, 5, 6, 7});
                } finally {
                    NativeDirectoryOpsTestHooks.setFileFaultsForTest(0, 0, 0, 0, 0);
                }
                retried.sync();
            }
            assertArrayEquals("EINTR must retry and preserve the full payload",
                    new byte[] {4, 5, 6, 7}, root.readFile("eintr.bin"));
            root.unlinkFile("eintr.bin");
            try (NativeDirectoryOps.FileHandle syncRetried =
                         root.createFile("sync-eintr.bin", 0600)) {
                NativeDirectoryOpsTestHooks.setFileSyncEintrCountForTest(1);
                try {
                    syncRetried.sync();
                } finally {
                    NativeDirectoryOpsTestHooks.setFileSyncEintrCountForTest(0);
                }
            }
            assertEquals("fsync must retry after EINTR and complete the sync",
                    0, root.readFile("sync-eintr.bin").length);
            root.unlinkFile("sync-eintr.bin");
            try (NativeDirectoryOps.FileHandle partial = root.createFile("partial.bin", 0600)) {
                NativeDirectoryOpsTestHooks.setWriteChunkLimitForTest(2);
                NativeDirectoryOpsTestHooks.setFileFaultsForTest(5, 2, 0, 0, 0);
                try {
                    partial.writeFully(new byte[] {9, 8, 7, 6, 5, 4});
                    throw new AssertionError("EIO after a partial write must be reported");
                } catch (IOException expectedPartialFailure) {
                    assertTrue(expectedPartialFailure.getMessage().contains("errno=5"));
                } finally {
                    NativeDirectoryOpsTestHooks.setFileFaultsForTest(0, 0, 0, 0, 0);
                    NativeDirectoryOpsTestHooks.setWriteChunkLimitForTest(0);
                }
            }
            assertArrayEquals("partial failure must leave only the bytes already written",
                    new byte[] {9, 8}, root.readFile("partial.bin"));
            root.unlinkFile("partial.bin");
            try (NativeDirectoryOps.FileHandle faulted = root.createFile("faulted.bin", 0600)) {
                NativeDirectoryOpsTestHooks.setFileFaultsForTest(5, 0, 0, 0, 0);
                try {
                    faulted.writeFully(new byte[] {1, 2, 3});
                    throw new AssertionError("injected write EIO must be reported");
                } catch (IOException expectedWriteFailure) {
                    assertTrue(expectedWriteFailure.getMessage().contains("errno=5"));
                }
                NativeDirectoryOpsTestHooks.setFileFaultsForTest(0, 0, 0, 5, 0);
                try {
                    faulted.sync();
                    throw new AssertionError("injected fsync EIO must be reported");
                } catch (IOException expectedSyncFailure) {
                    assertTrue(expectedSyncFailure.getMessage().contains("errno=5"));
                }
            } finally {
                NativeDirectoryOpsTestHooks.setFileFaultsForTest(0, 0, 0, 0, 0);
            }
            NativeDirectoryOpsTestHooks.setFileFaultsForTest(0, 0, 0, 0, 5);
            try {
                root.unlinkFile("faulted.bin");
                throw new AssertionError("injected unlink EIO must be reported");
            } catch (IOException expectedUnlinkFailure) {
                assertTrue(expectedUnlinkFailure.getMessage().contains("errno=5"));
            } finally {
                NativeDirectoryOpsTestHooks.setFileFaultsForTest(0, 0, 0, 0, 0);
            }
            assertTrue("failed unlink must leave the entry available for retry",
                    root.entryExists("faulted.bin"));
            root.unlinkFile("faulted.bin");
            try (NativeDirectoryOps.FileHandle empty = root.createFile("empty.bin", 0600)) {
                empty.sync();
            }
            assertEquals("empty regular files must read as empty arrays", 0,
                    root.readFile("empty.bin").length);
            root.unlinkFile("empty.bin");
            try {
                root.createFile("payload.bin", 0600);
                throw new AssertionError("exclusive create must reject an existing entry");
            } catch (IOException expectedExists) {
                assertTrue(expectedExists.getMessage().contains("errno="));
            }
            File fifo = new File(anchor, "payload-fifo");
            Os.mkfifo(fifo.getAbsolutePath(), 0600);
            try {
                root.readFile("payload-fifo");
                throw new AssertionError("FIFO read must be rejected without blocking");
            } catch (IOException expectedFifo) {
                assertTrue(expectedFifo.getMessage().contains("errno="));
            }
            assertTrue("oversized files must be rejected", createOversizedAndCheck(root, anchor));
            File linkTarget = new File(anchor, "outside-target");
            Os.symlink(linkTarget.getAbsolutePath(), new File(anchor, "payload-link").getAbsolutePath());
            try {
                root.readFile("payload-link");
                throw new AssertionError("O_NOFOLLOW read must reject symlink");
            } catch (IOException expectedLink) {
                assertTrue(expectedLink.getMessage().contains("errno="));
            }
            root.unlinkFile("payload.bin");
            root.unlinkFile("payload-fifo");
            root.unlinkFile("oversized.bin");
            assertFalse(root.entryExists("payload.bin"));
            root.unlinkFile("payload-link");
            root.sync();
        }
        assertEquals("all native file handles must be released",
                ownedBaseline, NativeDirectoryOpsTestHooks.openFileHandleCountForTest());
        assertEquals("kernel descriptor count must return to baseline",
                fdBaseline, fdCount());
        assertTrue(anchor.delete());
        Log.i(TAG, "TEST_PASS descriptorRelativeCreateWriteReadUnlinkAndHandleLifecycle"
                + " short_write_loop=pass symlink_rejected=pass exclusive_create=pass"
                + " file_fd_baseline_restored=pass");
    }

    @Test
    public void createFilePreservesPrimaryAndCloseErrorsWithoutLeakingDescriptor() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        File anchor = new File(context.getCacheDir(), "create-close-" + UUID.randomUUID());
        assertTrue(anchor.mkdir());
        int fdBaseline = fdCount();
        int ownedBaseline = NativeDirectoryOpsTestHooks.openFileHandleCountForTest();
        try (NativeDirectoryOps.DirectoryHandle root =
                     NativeDirectoryOps.openTrustedDirectory(anchor.getAbsolutePath())) {
            int fdWithRootOpen = fdCount();
            NativeDirectoryOpsTestHooks.setCreateFileFaultsForTest(5, 5, false);
            try {
                root.createFile("fstat-close.bin", 0600);
                throw new AssertionError("injected fstat and close errors must be surfaced");
            } catch (IOException expected) {
                assertTrue(expected.getMessage().contains("fstat created file failed"));
                assertTrue(expected.getMessage().contains("errno=5"));
                assertTrue(expected.getMessage().contains("close_errno=5"));
            } finally {
                NativeDirectoryOpsTestHooks.setCreateFileFaultsForTest(0, 0, false);
            }
            assertEquals("failed create must not leak an owned file handle",
                    ownedBaseline, NativeDirectoryOpsTestHooks.openFileHandleCountForTest());
            assertEquals("failed create must release its kernel descriptor",
                    fdWithRootOpen, fdCount());
            assertTrue("failed fstat must remove the newly-created entry",
                    !root.entryExists("fstat-close.bin"));

            NativeDirectoryOpsTestHooks.setCreateFileFaultsForTest(0, 5, true);
            try {
                root.createFile("non-regular-close.bin", 0600);
                throw new AssertionError("non-regular rejection and close error must be surfaced");
            } catch (IOException expected) {
                assertTrue(expected.getMessage().contains("not a regular file"));
                assertTrue(expected.getMessage().contains("errno=22"));
                assertTrue(expected.getMessage().contains("close_errno=5"));
            } finally {
                NativeDirectoryOpsTestHooks.setCreateFileFaultsForTest(0, 0, false);
            }
            assertEquals("non-regular rejection must not leak an owned handle",
                    ownedBaseline, NativeDirectoryOpsTestHooks.openFileHandleCountForTest());
            assertEquals("non-regular rejection must release its kernel descriptor",
                    fdWithRootOpen, fdCount());
            assertTrue("rejected entry must be removed",
                    !root.entryExists("non-regular-close.bin"));
        }
        assertEquals("all native file handles must return to baseline",
                ownedBaseline, NativeDirectoryOpsTestHooks.openFileHandleCountForTest());
        assertEquals("all kernel descriptors must return to baseline",
                fdBaseline, fdCount());
        assertTrue(anchor.delete());
    }


    @Test
    public void byteArrayOomPreservesOriginalThrowableAndSuppressesCloseFailure() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        File anchor = new File(context.getCacheDir(), "read-byte-array-oom-" + UUID.randomUUID());
        assertTrue(anchor.mkdir());
        int fdBaseline = fdCount();
        int ownedBaseline = NativeDirectoryOpsTestHooks.openFileHandleCountForTest();
        try (NativeDirectoryOps.DirectoryHandle root =
                     NativeDirectoryOps.openTrustedDirectory(anchor.getAbsolutePath())) {
            try (NativeDirectoryOps.FileHandle file = root.createFile("payload.bin", 0600)) {
                file.writeFully(new byte[] {1, 2, 3, 4});
            }
            int fdWithRootOpen = fdCount();
            NativeDirectoryOpsTestHooks.setReadAllocationFaultsForTest(true, false);
            NativeDirectoryOpsTestHooks.setReadCloseErrnoForTest(5);
            try {
                root.readFile("payload.bin");
                throw new AssertionError("injected NewByteArray OOM must be thrown");
            } catch (OutOfMemoryError expected) {
                assertTrue(expected.getMessage().contains("injected byte array allocation failure"));
                assertEquals(1, expected.getSuppressed().length);
                assertTrue(expected.getSuppressed()[0] instanceof IOException);
                assertTrue(expected.getSuppressed()[0].getMessage().contains("close read fd failed"));
            } finally {
                NativeDirectoryOpsTestHooks.setReadAllocationFaultsForTest(false, false);
                NativeDirectoryOpsTestHooks.setReadCloseErrnoForTest(0);
            }
            assertEquals("byte-array OOM must release read descriptor", fdWithRootOpen, fdCount());
            assertEquals("byte-array OOM must not change owned file handles",
                    ownedBaseline, NativeDirectoryOpsTestHooks.openFileHandleCountForTest());
            root.unlinkFile("payload.bin");
        }
        assertEquals("all descriptors must return to baseline", fdBaseline, fdCount());
        assertTrue(anchor.delete());
    }

    @Test
    public void nativeBufferOomReportsCloseFailureWithoutReplacingOomType() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        File anchor = new File(context.getCacheDir(), "read-native-oom-" + UUID.randomUUID());
        assertTrue(anchor.mkdir());
        int fdBaseline = fdCount();
        int ownedBaseline = NativeDirectoryOpsTestHooks.openFileHandleCountForTest();
        try (NativeDirectoryOps.DirectoryHandle root =
                     NativeDirectoryOps.openTrustedDirectory(anchor.getAbsolutePath())) {
            try (NativeDirectoryOps.FileHandle file = root.createFile("payload.bin", 0600)) {
                file.writeFully(new byte[] {1, 2, 3, 4});
            }
            int fdWithRootOpen = fdCount();
            NativeDirectoryOpsTestHooks.setReadAllocationFaultsForTest(false, true);
            NativeDirectoryOpsTestHooks.setReadCloseErrnoForTest(5);
            try {
                root.readFile("payload.bin");
                throw new AssertionError("injected malloc OOM must be thrown");
            } catch (OutOfMemoryError expected) {
                assertTrue(expected.getMessage().contains("file read allocation failed"));
                assertTrue(expected.getMessage().contains("close_errno=5"));
            } finally {
                NativeDirectoryOpsTestHooks.setReadAllocationFaultsForTest(false, false);
                NativeDirectoryOpsTestHooks.setReadCloseErrnoForTest(0);
            }
            assertEquals("native-buffer OOM must release read descriptor", fdWithRootOpen, fdCount());
            assertEquals("native-buffer OOM must not change owned file handles",
                    ownedBaseline, NativeDirectoryOpsTestHooks.openFileHandleCountForTest());
            root.unlinkFile("payload.bin");
        }
        assertEquals("all descriptors must return to baseline", fdBaseline, fdCount());
        assertTrue(anchor.delete());
    }

    private static boolean createOversizedAndCheck(NativeDirectoryOps.DirectoryHandle root,
            File anchor) throws Exception {
        File oversized = new File(anchor, "oversized.bin");
        try (java.io.RandomAccessFile file = new java.io.RandomAccessFile(oversized, "rw")) {
            file.setLength(1048577L);
        }
        try {
            root.readFile("oversized.bin");
            return false;
        } catch (IOException expected) {
            if (!expected.getMessage().contains("errno=")) return false;
        }
        byte[] explicitlyAllowed = root.readFile("oversized.bin", 2 * 1024 * 1024);
        return explicitlyAllowed.length == 1048577;
    }

    private static int fdCount() throws IOException {
        String[] entries = new File("/proc/self/fd").list();
        if (entries == null) throw new IOException("cannot enumerate /proc/self/fd");
        return entries.length;
    }
}
