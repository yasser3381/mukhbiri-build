package dz.mukhbiri.app;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

import android.content.Context;
import android.content.ContextWrapper;
import android.system.Os;

import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;

import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;

import org.junit.Test;
import org.junit.runner.RunWith;

import java.io.File;
import java.nio.file.Files;
import java.util.UUID;
import java.security.KeyStore;
import java.lang.reflect.Method;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import javax.crypto.Cipher;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/** Exercises the actual plugin read() method and captures its PluginCall result. */
@RunWith(AndroidJUnit4.class)
public final class MigrationBackupPluginReadClassificationTest {
    private static final class CapturingPluginCall extends PluginCall {
        String resolvedCode;
        JSObject resolvedData;
        JSObject resolvedValue;

        CapturingPluginCall(JSObject options) {
            super(null, "MukhbiriMigrationBackup", "test-callback", "read", options);
        }

        @Override
        public void resolve(JSObject data) {
            resolvedValue = data;
        }

        @Override
        public void reject(String message, String code, JSObject data) {
            resolvedCode = code;
            resolvedData = data;
        }
    }

    private static final class TestPlugin extends MukhbiriMigrationBackupPlugin {
        private final Context context;
        private final SecretKey testKey;
        private final String aliasOverride;

        TestPlugin(Context context) {
            this(context, null, null);
        }

        TestPlugin(Context context, SecretKey testKey, String aliasOverride) {
            this.context = context;
            this.testKey = testKey;
            this.aliasOverride = aliasOverride;
        }

        @Override
        public Context getContext() {
            return context;
        }

        @Override
        String keyAlias() {
            return aliasOverride == null ? super.keyAlias() : aliasOverride;
        }

        @Override
        SecretKey getExistingKey() throws Exception {
            return testKey == null ? super.getExistingKey() : testKey;
        }
    }

    @Test
    public void readClassifiesOnlyMissingEntryAsBackupNotFound() throws Exception {
        Context target = InstrumentationRegistry.getInstrumentation().getTargetContext();
        File isolatedFiles = new File(target.getCacheDir(), "plugin-read-classification-" + UUID.randomUUID());
        assertTrue("isolated files root must be created", isolatedFiles.mkdirs());
        Context isolatedContext = new ContextWrapper(target) {
            @Override
            public File getFilesDir() {
                return isolatedFiles;
            }
        };
        File backupDirectory = new File(isolatedFiles, "mukhbiri-migration-backups");
        String operationId = UUID.randomUUID().toString().replace("-", "");
        File backupEntry = new File(backupDirectory,
                "daily-report-migration-" + operationId + ".mgbak");
        File symlinkTarget = new File(isolatedFiles, "existing-target.bin");
        TestPlugin plugin = new TestPlugin(isolatedContext);

        try {
            CapturingPluginCall missingCall = new CapturingPluginCall(options(operationId));
            plugin.read(missingCall);

            assertEquals("BACKUP_NOT_FOUND", missingCall.resolvedCode);
            assertNotNull(missingCall.resolvedData);
            assertEquals("BACKUP_NOT_FOUND", missingCall.resolvedData.getString("state"));
            assertEquals("BACKUP_NOT_FOUND", missingCall.resolvedData.getString("errorCode"));

            assertTrue("test target must be created", symlinkTarget.createNewFile());
            Os.symlink(symlinkTarget.getAbsolutePath(), backupEntry.getAbsolutePath());

            CapturingPluginCall symlinkCall = new CapturingPluginCall(options(operationId));
            plugin.read(symlinkCall);

            assertEquals("RECOVERY_REQUIRED", symlinkCall.resolvedCode);
            assertNotNull(symlinkCall.resolvedData);
            assertEquals("RECOVERY_REQUIRED", symlinkCall.resolvedData.getString("state"));
            assertEquals("BACKUP_READ_OR_KEY_FAILURE",
                    symlinkCall.resolvedData.getString("errorCode"));
        } finally {
            if (backupEntry.exists() || Files.isSymbolicLink(backupEntry.toPath())) {
                // Delete the link itself; never follow it during test cleanup.
                Files.deleteIfExists(backupEntry.toPath());
            }
            if (symlinkTarget.exists()) assertTrue(symlinkTarget.delete());
            if (backupDirectory.exists()) assertTrue(backupDirectory.delete());
            assertTrue(isolatedFiles.delete());
        }
    }


    @Test
    public void readClassifiesExistingBackupWithMissingKeystoreKeyAsRecoveryRequired() throws Exception {
        Context target = InstrumentationRegistry.getInstrumentation().getTargetContext();
        File isolatedFiles = new File(target.getCacheDir(), "plugin-missing-key-" + UUID.randomUUID());
        assertTrue("isolated files root must be created", isolatedFiles.mkdirs());
        Context isolatedContext = new ContextWrapper(target) {
            @Override public File getFilesDir() { return isolatedFiles; }
        };
        String operationId = UUID.randomUUID().toString().replace("-", "");
        File backupDirectory = new File(isolatedFiles, "mukhbiri-migration-backups");
        assertTrue(backupDirectory.mkdirs());
        File backupEntry = new File(backupDirectory,
                "daily-report-migration-" + operationId + ".mgbak");
        byte[] existingBytes = new byte[] { 0x4d, 0x47, 0x42, 0x4b, 0x01, 0x22, 0x33 };
        Files.write(backupEntry.toPath(), existingBytes);
        String isolatedAlias = "mukhbiri.test.missing." + UUID.randomUUID().toString().replace("-", "");
        KeyStore keyStore = KeyStore.getInstance("AndroidKeyStore");
        keyStore.load(null);
        assertTrue("test alias must be absent before the read", !keyStore.containsAlias(isolatedAlias));
        TestPlugin plugin = new TestPlugin(isolatedContext, null, isolatedAlias);
        try {
            CapturingPluginCall call = new CapturingPluginCall(options(operationId));
            plugin.read(call);
            assertEquals("RECOVERY_REQUIRED", call.resolvedCode);
            assertNotNull(call.resolvedData);
            assertEquals("RECOVERY_REQUIRED", call.resolvedData.getString("state"));
            assertEquals("BACKUP_READ_OR_KEY_FAILURE", call.resolvedData.getString("errorCode"));
            assertTrue("existing backup must be retained", Arrays.equals(existingBytes,
                    Files.readAllBytes(backupEntry.toPath())));
        } finally {
            Files.deleteIfExists(backupEntry.toPath());
            assertTrue(backupDirectory.delete());
            assertTrue(isolatedFiles.delete());
        }
    }

    @Test
    public void readClassifiesAuthenticatedCiphertextTamperingAsRecoveryRequired() throws Exception {
        Context target = InstrumentationRegistry.getInstrumentation().getTargetContext();
        File isolatedFiles = new File(target.getCacheDir(), "plugin-corrupt-backup-" + UUID.randomUUID());
        assertTrue("isolated files root must be created", isolatedFiles.mkdirs());
        Context isolatedContext = new ContextWrapper(target) {
            @Override public File getFilesDir() { return isolatedFiles; }
        };
        String operationId = UUID.randomUUID().toString().replace("-", "");
        File backupDirectory = new File(isolatedFiles, "mukhbiri-migration-backups");
        assertTrue(backupDirectory.mkdirs());
        File backupEntry = new File(backupDirectory,
                "daily-report-migration-" + operationId + ".mgbak");

        byte[] encryptionKeyBytes = new byte[32];
        Arrays.fill(encryptionKeyBytes, (byte) 0x31);
        SecretKey encryptionKey = new SecretKeySpec(encryptionKeyBytes, "AES");
        byte[] iv = new byte[12];
        Arrays.fill(iv, (byte) 0x19);
        byte[] associatedData = MukhbiriMigrationBackupPlugin.aad(operationId);
        byte[] ciphertext = null;
        byte[] stored = null;
        try {
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.ENCRYPT_MODE, encryptionKey, new GCMParameterSpec(128, iv));
            cipher.updateAAD(associatedData);
            ciphertext = cipher.doFinal("authenticated test payload".getBytes(StandardCharsets.UTF_8));
            ciphertext[ciphertext.length - 1] ^= 0x01;

            Method encoder = MukhbiriMigrationBackupPlugin.class.getDeclaredMethod(
                    "encodeStored", String.class, byte[].class, byte[].class);
            encoder.setAccessible(true);
            stored = (byte[]) encoder.invoke(null, operationId, iv, ciphertext);
            Files.write(backupEntry.toPath(), stored);

            TestPlugin plugin = new TestPlugin(isolatedContext, encryptionKey, null);
            CapturingPluginCall call = new CapturingPluginCall(options(operationId));
            plugin.read(call);

            assertEquals("RECOVERY_REQUIRED", call.resolvedCode);
            assertNotNull(call.resolvedData);
            assertEquals("RECOVERY_REQUIRED", call.resolvedData.getString("state"));
            assertEquals("BACKUP_READ_OR_KEY_FAILURE", call.resolvedData.getString("errorCode"));
            assertTrue("corrupt encrypted backup must be retained byte-for-byte",
                    Arrays.equals(stored, Files.readAllBytes(backupEntry.toPath())));
        } finally {
            Files.deleteIfExists(backupEntry.toPath());
            assertTrue(backupDirectory.delete());
            assertTrue(isolatedFiles.delete());
            Arrays.fill(encryptionKeyBytes, (byte) 0);
            Arrays.fill(iv, (byte) 0);
            Arrays.fill(associatedData, (byte) 0);
            if (ciphertext != null) Arrays.fill(ciphertext, (byte) 0);
            if (stored != null) Arrays.fill(stored, (byte) 0);
        }
    }

    private static JSObject options(String operationId) throws Exception {
        JSObject options = new JSObject();
        options.put("operationId", operationId);
        return options;
    }
}
