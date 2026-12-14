#!/usr/bin/env bash
set -euo pipefail

plugin="app/src/main/java/dz/mukhbiri/app/MukhbiriMigrationBackupPlugin.java"
session="app/src/main/java/dz/mukhbiri/app/MukhbiriOwnerSession.java"

actual_plugin="$(git hash-object "$plugin")"
actual_session="$(git hash-object "$session")"

expected_plugin="bec2ff14de2f1e9b45d3ba1e60b174f94743c683"
expected_session="ee2fc26f20be36db3e8ae9cc9d2514ed741c2fb2"

if [[ "$actual_plugin" != "$expected_plugin" ]]; then
  echo "Private plugin source snapshot mismatch: $actual_plugin" >&2
  exit 1
fi
if [[ "$actual_session" != "$expected_session" ]]; then
  echo "Private owner-session source snapshot mismatch: $actual_session" >&2
  exit 1
fi

echo "SOURCE_PARITY_PASS plugin=$actual_plugin owner_session=$actual_session"
