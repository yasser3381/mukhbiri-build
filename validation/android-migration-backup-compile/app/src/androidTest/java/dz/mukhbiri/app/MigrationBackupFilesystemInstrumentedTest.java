package dz.mukhbiri.app;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import android.content.Context;

import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import org.junit.After;
import org.junit.Before;
import org.junit.Test;
import org.junit.runner.RunWith;

import java.io.File;
import java.io.FileInputStream;
import java.io.ByteArrayOutputStream;
import java.util.UUID;

@RunWith(AndroidJUnit4.class)
public final class MigrationBackupFilesystemInstrumentedTest {
    private File directory;

    @Before
    public void setUp() {
        Context context = InstrumentationRegistry.getInstrumentation().getTargetContext();
        directory = new File(context.getCacheDir(), "migration-backup-test-" + UUID.randomUUID());
        assertTrue("test directory must be created", directory.mkdirs());
    }

    @After
    public void tearDown() {
        if (directory != null && directory.exists()) {
            File[] children = directory.listFiles();
            if (children != null) {
                for (File child : children) {
                    // Test-only cleanup; production plugin intentionally exposes no delete API.
                    child.delete();
                }
            }
            directory.delete();
        }
    }

    @Test
    public void publishesBytesDurablyAndLeavesNoTemporaryFile() throws Exception {
        String operationId = "0123456789abcdef0123456789abcdef";
        byte[] expected = new byte[] { 0x4d, 0x47, 0x42, 0x01, 0x02, 0x03 };

        File published = MukhbiriMigrationBackupPlugin.writeExclusiveDurable(directory, operationId, expected);

        assertTrue(published.isFile());
        assertArrayEquals(expected, readAll(published));
        File[] children = directory.listFiles();
        assertEquals("only the published backup should remain", 1, children == null ? 0 : children.length);
        assertEquals("daily-report-migration-" + operationId + ".mgbak", published.getName());
    }

    @Test
    public void existingOperationIdIsNeverReplaced() throws Exception {
        String operationId = "abcdef0123456789abcdef0123456789";
        byte[] original = new byte[] { 1, 3, 3, 7 };
        byte[] attemptedReplacement = new byte[] { 9, 9, 9, 9 };

        File published = MukhbiriMigrationBackupPlugin.writeExclusiveDurable(directory, operationId, original);
        try {
            MukhbiriMigrationBackupPlugin.writeExclusiveDurable(directory, operationId, attemptedReplacement);
            fail("duplicate operationId must not replace an existing backup");
        } catch (Exception expectedCollision) {
            // Expected: hard-link publication must fail when the final name already exists.
        }

        assertArrayEquals("the original backup must remain byte-for-byte unchanged", original, readAll(published));
        File[] children = directory.listFiles();
        assertEquals("failed duplicate publication must clean its temporary file", 1, children == null ? 0 : children.length);
    }

    private static byte[] readAll(File file) throws Exception {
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
