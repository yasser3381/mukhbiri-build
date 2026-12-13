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
import java.util.UUID;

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

        TestPlugin(Context context) {
            this.context = context;
        }

        @Override
        public Context getContext() {
            return context;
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
            if (backupEntry.exists() || android.system.OsConstants.S_ISLNK(
                    android.system.Os.lstat(backupEntry.getAbsolutePath()).st_mode)) {
                // Delete the link itself; never follow it during test cleanup.
                Os.remove(backupEntry.getAbsolutePath());
            }
            if (symlinkTarget.exists()) assertTrue(symlinkTarget.delete());
            if (backupDirectory.exists()) assertTrue(backupDirectory.delete());
            assertTrue(isolatedFiles.delete());
        }
    }

    private static JSObject options(String operationId) throws Exception {
        JSObject options = new JSObject();
        options.put("operationId", operationId);
        return options;
    }
}
