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
    public void descriptorRelativeCreateWriteReadUnlinkAndHandleLifecycle() throws Exception {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        File anchor = new File(context.getCacheDir(), "file-ops-" + UUID.randomUUID());
        assertTrue(anchor.mkdir());
        int fdBaseline = fdCount();
        int ownedBaseline = NativeDirectoryOps.openFileHandleCountForTest();
        try (NativeDirectoryOps.DirectoryHandle root =
                     NativeDirectoryOps.openTrustedDirectory(anchor.getAbsolutePath())) {
            byte[] expected = new byte[8193];
            for (int i = 0; i < expected.length; i++) expected[i] = (byte) (i * 31 + 7);
            NativeDirectoryOps.setWriteChunkLimitForTest(7);
            try (NativeDirectoryOps.FileHandle file = root.createFile("payload.bin", 0600)) {
                assertEquals(ownedBaseline + 1, NativeDirectoryOps.openFileHandleCountForTest());
                file.writeFully(expected);
                file.sync();
            } finally {
                NativeDirectoryOps.setWriteChunkLimitForTest(0);
            }
            assertEquals("file handle count must return to baseline",
                    ownedBaseline, NativeDirectoryOps.openFileHandleCountForTest());
            assertArrayEquals("short-write loop must preserve every byte",
                    expected, root.readFile("payload.bin"));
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
                ownedBaseline, NativeDirectoryOps.openFileHandleCountForTest());
        assertEquals("kernel descriptor count must return to baseline",
                fdBaseline, fdCount());
        assertTrue(anchor.delete());
        Log.i(TAG, "TEST_PASS descriptorRelativeCreateWriteReadUnlinkAndHandleLifecycle"
                + " short_write_loop=pass symlink_rejected=pass exclusive_create=pass"
                + " file_fd_baseline_restored=pass");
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
            return expected.getMessage().contains("errno=");
        }
    }

    private static int fdCount() throws IOException {
        String[] entries = new File("/proc/self/fd").list();
        if (entries == null) throw new IOException("cannot enumerate /proc/self/fd");
        return entries.length;
    }
}
