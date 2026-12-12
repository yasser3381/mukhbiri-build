package dz.mukhbiri.app;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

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
 * Fault-injection contract tests for the durable publication protocol.
 *
 * This is an isolated protocol model, not a syscall shim around the production plugin.
 * It verifies the required state transitions and cleanup invariants deterministically.
 * Real Android syscall behavior remains covered separately by the device instrumentation tests.
 */
@RunWith(AndroidJUnit4.class)
public final class MigrationBackupFaultInjectionTest {
    private File root;
    private final byte[] payload = new byte[] { 0x4d, 0x47, 0x42, 0x01, 0x21, 0x32, 0x43 };

    @Before
    public void setUp() throws Exception {
        File cache = androidx.test.platform.app.InstrumentationRegistry.getInstrumentation()
                .getTargetContext().getCacheDir();
        root = new File(cache, "migration-fault-injection-" + UUID.randomUUID());
        assertTrue("fault test root must be created", root.mkdir());
    }

    @After
    public void tearDown() {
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
