package dz.mukhbiri.app;

import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

/** Test-only Capacitor host; never included in the production application. */
public final class MigrationLockBridgeTestActivity extends BridgeActivity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(MukhbiriOwnerAuthPlugin.class);
        registerPlugin(MukhbiriOwnerIdentityPlugin.class);
        registerPlugin(MukhbiriMigrationBackupLockPlugin.class);
        registerPlugin(MukhbiriOwnerDataLockCandidatePlugin.class);
        registerPlugin(MukhbiriMigrationBackupPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
