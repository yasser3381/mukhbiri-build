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
            try {
                root.createFile("payload.bin", 0600);
                throw new AssertionError("exclusive create must reject an existing entry");
            } catch (IOException expectedExists) {
                assertTrue(expectedExists.getMessage().contains("errno="));
            }
            File linkTarget = new File(anchor, "outside-target");
            Os.symlink(linkTarget.getAbsolutePath(), new File(anchor, "payload-link").getAbsolutePath());
            try {
                root.readFile("payload-link");
                throw new AssertionError("O_NOFOLLOW read must reject symlink");
            } catch (IOException expectedLink) {
                assertTrue(expectedLink.getMessage().contains("errno="));
            }
            root.unlinkFile("payload.bin");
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

    private static int fdCount() throws IOException {
        String[] entries = new File("/proc/self/fd").list();
        if (entries == null) throw new IOException("cannot enumerate /proc/self/fd");
        return entries.length;
    }
}
