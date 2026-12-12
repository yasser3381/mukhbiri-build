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
        byte[] expected = validStoredBackup(operationId, (byte) 0x2a);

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
        byte[] original = validStoredBackup(operationId, (byte) 0x31);
        byte[] attemptedReplacement = validStoredBackup(operationId, (byte) 0x72);

        File published = MukhbiriMigrationBackupPlugin.writeExclusiveDurable(directory, operationId, original);
        try {
            MukhbiriMigrationBackupPlugin.writeExclusiveDurable(directory, operationId, attemptedReplacement);
            fail("duplicate operationId must not replace an existing backup");
        } catch (Exception expectedCollision) {
            // Expected: renameat2(RENAME_NOREPLACE) must fail without replacing the final name.
        }

        assertArrayEquals("the original backup must remain byte-for-byte unchanged", original, readAll(published));
        File[] children = directory.listFiles();
        assertEquals("failed duplicate publication must clean its temporary file", 1, children == null ? 0 : children.length);
    }


    private static byte[] validStoredBackup(String operationId, byte seed) {
        byte[] magic = "MUKHBIRI-MIGRATION-BACKUP".getBytes(java.nio.charset.StandardCharsets.US_ASCII);
        byte[] encoded = new byte[magic.length + 1 + 16 + 12 + 16];
        int offset = 0;
        System.arraycopy(magic, 0, encoded, offset, magic.length);
        offset += magic.length;
        encoded[offset++] = 1; // Stored backup format version.
        for (int i = 0; i < 16; i++) {
            int high = Character.digit(operationId.charAt(i * 2), 16);
            int low = Character.digit(operationId.charAt(i * 2 + 1), 16);
            if (high < 0 || low < 0) throw new IllegalArgumentException("invalid operation ID fixture");
            encoded[offset++] = (byte) ((high << 4) | low);
        }
        for (int i = 0; i < 12; i++) encoded[offset++] = (byte) (seed + i);
        for (int i = 0; i < 16; i++) encoded[offset++] = (byte) (seed ^ (i * 7));
        return encoded;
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
