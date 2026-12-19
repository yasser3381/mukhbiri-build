# Android migration-backup source snapshot and shared-lock integration harness

This isolated Gradle project preserves a byte-for-byte snapshot of the Android backup plugin and owner-session source previously inspected in the private repository:

- Private repository: yasser3381/mukhbiri
- Branch: feature/daily-report-backup-gate-contract-2026-12-13
- Commit: 26f05499fe51442a06b8baf4178504dadbd80792

The immutable plugin snapshot is stored under `source-snapshots/` and its Git blob ID is verified by `verify-source-parity.sh`. The active `MukhbiriMigrationBackupPlugin.java` in this project is now an explicitly modified, isolated lock-integration candidate; it is not represented as byte-identical to the private source. The private repository and production app remain unchanged.

The integration candidate centralizes lock ownership in `MukhbiriMigrationBackupPlugin.heldLocks`. Its `acquireLock`, `assertLock`, `releaseLock`, and `reserveFence` API directly owns one registry of native directory-lock handles. Each handle is bound to the owner-session generation in which it was acquired; backup operations and OwnerData resolve the same handle, and stale-generation tokens are rejected while release remains available for cleanup. The original private backup-plugin snapshot remains immutable. Only the MukhbiriMigrationBackupPlugin is registered as the lock authority in the test BridgeActivity.

These tests validate a candidate inside this isolated Android harness. They do not prove that production Capacitor registration, Android persistence writers, Windows persistence, migration preview/confirmation, or final app entry points are wired. `integrationEnabled` remains false; no migration is enabled or performed.


CI environment note: Android SDK setup retries transient NDK archive download corruption (unknown ZIP archive) before treating SDK provisioning as a persistent failure. This is infrastructure recovery, not an application-code fallback.
