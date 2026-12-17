package dz.mukhbiri.app;

import static org.junit.Assert.*;

import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import org.json.JSONObject;
import org.junit.Test;
import org.junit.runner.RunWith;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.UUID;

import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

@RunWith(AndroidJUnit4.class)
public final class ExclusiveDirectoryBundleWriterCandidateTest {
    private static final SecretKeySpec KEY = new SecretKeySpec(new byte[32], "AES");
    private static final byte[] MAGIC =
        "MUKHBIRI-MIGRATION-BACKUP".getBytes(StandardCharsets.US_ASCII);

    private static String hex(byte[] bytes) {
        StringBuilder value = new StringBuilder(bytes.length * 2);
        for (byte item : bytes) value.append(String.format(java.util.Locale.ROOT, "%02x", item & 0xff));
        return value.toString();
    }

    private static byte[] envelope(String operationId, String sourceText) throws Exception {
        byte[] source = sourceText.getBytes(StandardCharsets.UTF_8);
        String sourceSha = hex(MessageDigest.getInstance("SHA-256").digest(source));
        JSONObject unsigned = new JSONObject();
        unsigned.put("app", "mukhbiri");
        unsigned.put("format", "mukhbiri-daily-report-migration-backup");
        unsigned.put("version", 1);
        unsigned.put("operationId", operationId);
        unsigned.put("createdAt", "2026-12-17T00:00:00.000Z");
        unsigned.put("sourceEncoding", "utf-8");
        unsigned.put("sourceBytes", source.length);
        unsigned.put("sourceSha256", sourceSha);
        unsigned.put("sourceText", sourceText);
        String envelopeSha = hex(MessageDigest.getInstance("SHA-256")
            .digest(unsigned.toString().getBytes(StandardCharsets.UTF_8)));
        JSONObject full = new JSONObject(unsigned.toString());
        full.put("envelopeSha256", envelopeSha);
        Arrays.fill(source, (byte) 0);
        return full.toString().getBytes(StandardCharsets.UTF_8);
    }

    private static byte[] encrypt(String operationId, byte[] plain) throws Exception {
        byte[] iv = new byte[12];
        Arrays.fill(iv, (byte) 0x37);
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, KEY, new GCMParameterSpec(128, iv));
        cipher.updateAAD(("dz.mukhbiri.app|migration-backup|v1|" + operationId)
            .getBytes(StandardCharsets.UTF_8));
        byte[] ciphertext = cipher.doFinal(plain);
        ByteArrayOutputStream output = new ByteArrayOutputStream();
        output.write(MAGIC);
        output.write(1);
        for (int i = 0; i < operationId.length(); i += 2) {
            output.write(Integer.parseInt(operationId.substring(i, i + 2), 16));
        }
        output.write(iv);
        output.write(ciphertext);
        Arrays.fill(iv, (byte) 0);
        Arrays.fill(ciphertext, (byte) 0);
        return output.toByteArray();
    }

    private static void removeTree(File file) {
        if (file == null || !file.exists()) return;
        File[] children = file.listFiles();
        if (children != null) for (File child : children) removeTree(child);
        file.delete();
    }

    @Test
    public void writesDurableBundleAndRestoresExactSourceWithoutReplacingCollision() throws Exception {
        String operationId = UUID.randomUUID().toString().replace("-", "");
        String sourceText = "{\"settings\":{\"label\":\"تقرير يومي\"},\"reference\":{},\"records\":[1,2,3]}";
        byte[] expectedSource = sourceText.getBytes(StandardCharsets.UTF_8);
        byte[] plain = envelope(operationId, sourceText);
        byte[] stored = encrypt(operationId, plain);
        File base = new File(InstrumentationRegistry.getInstrumentation().getTargetContext().getFilesDir(),
            "bundle-writer-" + UUID.randomUUID());
        File backupDirectory = new File(base, "mukhbiri-migration-backups");
        assertTrue(base.mkdir());
        assertTrue(backupDirectory.mkdir());

        try (DirectoryFlockLockCandidate lock = DirectoryFlockLockCandidate.acquire(backupDirectory)) {
            String name = ExclusiveDirectoryBundleWriterCandidate.writeVerified(
                lock, operationId, stored, expectedSource, KEY);
            assertEquals("daily-report-migration-" + operationId + ".bundle", name);
            byte[] restored = BackupArtifactBundleReader.readSourceSnapshot(lock, name, KEY);
            try {
                assertArrayEquals(expectedSource, restored);
            } finally {
                Arrays.fill(restored, (byte) 0);
            }

            try {
                ExclusiveDirectoryBundleWriterCandidate.writeVerified(
                    lock, operationId, stored, expectedSource, KEY);
                fail("existing bundle must never be replaced");
            } catch (java.io.IOException expected) {
                assertTrue(expected.getMessage().contains("already exists"));
            }

            byte[] afterCollision = BackupArtifactBundleReader.readSourceSnapshot(lock, name, KEY);
            try {
                assertArrayEquals(expectedSource, afterCollision);
            } finally {
                Arrays.fill(afterCollision, (byte) 0);
            }
        } finally {
            Arrays.fill(expectedSource, (byte) 0);
            Arrays.fill(plain, (byte) 0);
            Arrays.fill(stored, (byte) 0);
            removeTree(base);
        }
    }
}
