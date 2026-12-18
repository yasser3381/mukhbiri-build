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
expected_session="ee2fc26f20be36db3e8ae9cc9d2514ed741c2fb2"
expected_auth="092720ef7e44dd749178d6ebbaca44baa543e04b"
expected_identity="27925c7b3c842d0369f3c8c3d3c18f256baf67c5"
expected_bootstrap="3da468185e6ca149844a6a40cb81f41ea1652a02"
expected_recovery="5a7753abbb8584491fa0eadca0b85f39d46ff75f"
recovery="source-snapshots/data-recovery-core.js.snapshot"
actual_recovery="$(git hash-object "$recovery")"
expected_bridge="2988b19f13ffb71cf501c056ccf96785d93864ee"
bridge_snapshot="source-snapshots/android-bridge.js.snapshot"
actual_bridge="$(git hash-object "$bridge_snapshot")"
bootstrap="source-snapshots/lan-sync-v2-android-bootstrap.js.snapshot"
actual_bootstrap="$(git hash-object "$bootstrap")"

if [[ "$actual_plugin" != "$expected_plugin" ]]; then
  echo "Private plugin source snapshot mismatch: $actual_plugin" >&2
  exit 1
fi
if [[ "$actual_app_plugin" != "$expected_plugin" ]]; then
  echo "Compiled Android plugin source differs from the pinned private source snapshot: $actual_app_plugin" >&2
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

if [[ "$actual_bootstrap" != "$expected_bootstrap" ]]; then
  echo "Private Android bootstrap source snapshot mismatch: $actual_bootstrap" >&2
  exit 1
fi

echo "SOURCE_SNAPSHOT_PASS plugin=$actual_plugin app_plugin=$actual_app_plugin owner_session=$actual_session" bootstrap=$actual_bootstrap bridge=$actual_bridge recovery=$actual_recovery owner_auth=$actual_auth owner_identity=$actual_identity
