#!/usr/bin/env bash
set -euo pipefail

plugin="source-snapshots/MukhbiriMigrationBackupPlugin.java.snapshot"
session="app/src/main/java/dz/mukhbiri/app/MukhbiriOwnerSession.java"
auth="source-snapshots/MukhbiriOwnerAuthPlugin.java.snapshot"
identity="source-snapshots/MukhbiriOwnerIdentityPlugin.java.snapshot"

actual_plugin="$(git hash-object "$plugin")"
app_plugin="app/src/main/java/dz/mukhbiri/app/MukhbiriMigrationBackupPlugin.java"
actual_app_plugin="$(git hash-object "$app_plugin")"
actual_session="$(git hash-object "$session")"
actual_auth="$(git hash-object "$auth")"
actual_identity="$(git hash-object "$identity")"

expected_plugin="e9c218d1e59296a5fd8f44e15eb8373b7b8e72e3"
expected_candidate_plugin="3da7897033ee99d4ad20eb01a9a4bc9c04e29d53"
expected_session="07c4208d3ff5eb767c9bd3856d6a9dc597f6753a"
expected_auth="092720ef7e44dd749178d6ebbaca44baa543e04b"
expected_identity="27925c7b3c842d0369f3c8c3d3c18f256baf67c5"
expected_bootstrap="3da468185e6ca149844a6a40cb81f41ea1652a02"
expected_recovery="5a7753abbb8584491fa0eadca0b85f39d46ff75f"
recovery="source-snapshots/data-recovery-core.js.snapshot"
actual_recovery="$(git hash-object "$recovery")"
expected_bridge="2988b19f13ffb71cf501c056ccf96785d93864ee"
expected_candidate_bridge="3daa596a1583dc542b9557f562ec1f282e93f1c5"
candidate_bridge="../daily-report-ledger/android-bridge.js"
actual_candidate_bridge="$(git hash-object "$candidate_bridge")"
staged_bridge="app/src/main/assets/public/android-bridge.js"
actual_staged_bridge="$(git hash-object "$staged_bridge")"
bridge_snapshot="source-snapshots/android-bridge.js.snapshot"
actual_bridge="$(git hash-object "$bridge_snapshot")"
bootstrap="source-snapshots/lan-sync-v2-android-bootstrap.js.snapshot"
actual_bootstrap="$(git hash-object "$bootstrap")"

if [[ "$actual_plugin" != "$expected_plugin" ]]; then
  echo "Private plugin source snapshot mismatch: $actual_plugin" >&2
  exit 1
fi
if [[ "$actual_app_plugin" != "$expected_candidate_plugin" ]]; then
  echo "Compiled Android plugin differs from the pinned shared-lock integration candidate: $actual_app_plugin" >&2
  exit 1
fi

if grep -Fq 'backupDirectory()' "$app_plugin" \
  || grep -Fq 'readStoredFile(' "$app_plugin" \
  || grep -Fq 'containsBackupFiles(File dir)' "$app_plugin" \
  || grep -Fq 'FileInputStream' "$app_plugin" \
  || grep -Fq '.listFiles()' "$app_plugin"; then
  echo "Legacy path-based migration backup access remains in the live plugin candidate." >&2
  exit 1
fi
owner_data_candidate="app/src/main/java/dz/mukhbiri/app/MukhbiriOwnerDataLockCandidatePlugin.java"
directory_lock="app/src/main/java/dz/mukhbiri/app/DirectoryFlockLockCandidate.java"
activity="app/src/main/java/dz/mukhbiri/app/MigrationLockBridgeTestActivity.java"
if grep -Fq 'java.nio.file.Files.isSymbolicLink' "$app_plugin" \
  || ! grep -Fq 'PinnedMigrationBackupFiles.replaceAtomically(lock, FENCE_FILE' "$app_plugin" \
  || ! grep -Fq 'PinnedMigrationBackupFiles.read(lock, FENCE_FILE' "$app_plugin"; then
  echo "Android migration fencing is not using the pinned directory descriptor." >&2
  exit 1
fi

if ! grep -Fq 'acquireLock(PluginCall call)' "$app_plugin" \
  || ! grep -Fq 'assertLock(PluginCall call)' "$app_plugin" \
  || ! grep -Fq 'reserveFence(PluginCall call)' "$app_plugin" \
  || ! grep -Fq 'releaseLock(PluginCall call)' "$app_plugin" \
  || ! grep -Fq 'out.put("released", released)' "$app_plugin" \
  || ! grep -Fq 'heldLocks' "$app_plugin" \
  || ! grep -Fq 'DirectoryFlockLockCandidate.acquire(directory, generation)' "$app_plugin" \
  || ! grep -Fq 'MukhbiriOwnerSession.activeGeneration()' "$app_plugin" \
  || ! grep -Fq 'MukhbiriMigrationBackupPlugin.requireLock(lockToken)' "$owner_data_candidate" \
  || ! grep -Fq 'ownerSessionGeneration' "$directory_lock" \
  || ! grep -Fq 'owner session generation changed' "$directory_lock" \
  || ! grep -Fq 'generation++' "$session" \
  || ! grep -Fq 'registerPlugin(MukhbiriMigrationBackupPlugin.class)' "$activity" \
  || grep -Fq 'MukhbiriMigrationBackupLockPlugin' "$app_plugin" \
  || grep -Fq 'MukhbiriMigrationBackupLockPlugin' "$owner_data_candidate" \
  || grep -Fq 'MukhbiriMigrationBackupLockPlugin' "$activity"; then
  echo "Android backup and OwnerData do not share the single generation-bound lock authority." >&2
  exit 1
fi

if [[ "$actual_session" != "$expected_session" ]]; then
  echo "Private owner-session source snapshot mismatch: $actual_session" >&2
  exit 1
fi

if [[ "$actual_auth" != "$expected_auth" ]]; then
  echo "Private owner-auth source snapshot mismatch: $actual_auth" >&2
  exit 1
fi
if [[ "$actual_identity" != "$expected_identity" ]]; then
  echo "Private owner-identity source snapshot mismatch: $actual_identity" >&2
  exit 1
fi

if [[ "$actual_recovery" != "$expected_recovery" ]]; then
  echo "Private data recovery source snapshot mismatch: $actual_recovery" >&2
  exit 1
fi

if [[ "$actual_bridge" != "$expected_bridge" ]]; then
  echo "Private Android bridge source snapshot mismatch: $actual_bridge" >&2
  exit 1
fi

if [[ "$actual_candidate_bridge" != "$expected_candidate_bridge" ]]; then
  echo "Lock-aware Android bridge candidate changed unexpectedly: $actual_candidate_bridge" >&2
  exit 1
fi
if ! grep -Fq 'previewDailyReportLedgerMigration: previewDailyReportLedgerMigration' "$candidate_bridge"; then
  echo "Lock-aware Android bridge is missing the migration preview API." >&2
  exit 1
fi
if ! grep -Fq 'commitDailyReportLedgerMigration: commitDailyReportLedgerMigration' "$candidate_bridge"; then
  echo "Lock-aware Android bridge is missing the migration commit API." >&2
  exit 1
fi
if ! grep -Fq 'OwnerData.status({ lockToken: lockToken })' "$candidate_bridge"; then
  echo "Lock-aware Android bridge does not pass the native lock token to OwnerData.status." >&2
  exit 1
fi
if ! grep -Fq 'OwnerData.writeEncrypted({ fileType: fileType, fileId: fileId, data: data, lockToken: lockToken })' "$candidate_bridge"; then
  echo "Lock-aware Android bridge does not pass the native lock token to OwnerData.writeEncrypted." >&2
  exit 1
fi
if ! grep -Fq 'OwnerData.readEncrypted({ fileType: fileType, fileId: fileId, lockToken: lockToken })' "$candidate_bridge"; then
  echo "Lock-aware Android bridge does not pass the native lock token to OwnerData.readEncrypted." >&2
  exit 1
fi
if [[ "$actual_staged_bridge" != "$actual_candidate_bridge" ]]; then
  echo "WebView android-bridge.js differs from the lock-aware candidate: staged=$actual_staged_bridge candidate=$actual_candidate_bridge" >&2
  exit 1
fi

if [[ "$actual_bootstrap" != "$expected_bootstrap" ]]; then
  echo "Private Android bootstrap source snapshot mismatch: $actual_bootstrap" >&2
  exit 1
fi

echo "ANDROID_WEBVIEW_LOCK_AWARE_BRIDGE_PASS candidate=$actual_candidate_bridge staged=$actual_staged_bridge"
echo "SOURCE_SNAPSHOT_PASS plugin=$actual_plugin app_plugin=$actual_app_plugin owner_session=$actual_session" bootstrap=$actual_bootstrap bridge=$actual_bridge recovery=$actual_recovery owner_auth=$actual_auth owner_identity=$actual_identity
