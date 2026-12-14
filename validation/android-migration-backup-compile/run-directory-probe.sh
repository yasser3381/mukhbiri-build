#!/usr/bin/env bash
set -uo pipefail

cd validation/android-migration-backup-compile

echo "--- emulator SELinux mode ---"
adb shell getenforce 2>&1 || true
echo "--- instrumentation package identity ---"
adb shell dumpsys package dz.mukhbiri.app 2>&1 | grep -E 'userId=|pkgFlags=|DEBUGGABLE|codePath=' | head -n 30 || true

set +e
gradle --no-daemon :app:connectedDebugAndroidTest \
  -Pandroid.testInstrumentationRunnerArguments.class=dz.mukhbiri.app.MigrationBackupDirectoryProbeTest
test_status=$?
set -e

echo "--- probe logcat and SELinux audit evidence ---"
adb logcat -d -b all -v threadtime 2>&1 \
  | grep -E -i 'MigrationDirectoryProbe|avc: *denied|audit\(' \
  | tail -n 240 || true

exit "$test_status"
