#!/usr/bin/env bash
set -uo pipefail

cd validation/android-migration-backup-compile

set +e
gradle --no-daemon :app:connectedDebugAndroidTest
test_status=$?
set -e

if [ "$test_status" -ne 0 ]; then
  echo "Instrumentation failed (exit $test_status); collecting emulator and runner diagnostics."
  diagnostics_file="$(mktemp)"
  {
    echo "### Android instrumentation crash diagnostics"
    echo ' ```text'
    echo "--- installed instrumentation runners ---"
    adb shell pm list instrumentation 2>&1 || true
    echo "--- active instrumentation state ---"
    adb shell dumpsys activity instrumentation 2>&1 | tail -n 160 || true
    echo "--- target and test package metadata ---"
    adb shell dumpsys package dz.mukhbiri.app 2>&1 | tail -n 180 || true
    echo "--- crash buffer ---"
    adb logcat -b crash -d -v threadtime 2>&1 | tail -n 240 || true
    echo "--- AndroidRuntime and instrumentation events ---"
    adb logcat -b all -d -v threadtime 2>&1 | grep -E -i 'AndroidRuntime|FATAL EXCEPTION|Process:|INSTRUMENTATION|am_crash|am_anr|dex2oat|ClassNotFound|NoClassDefFound|VerifyError|UnsatisfiedLinkError' | tail -n 240 || true
    echo "--- recent all-buffer logcat ---"
    adb logcat -b all -d -v threadtime 2>&1 | tail -n 700 || true
    echo ' ```'
  } > "$diagnostics_file"
  cat "$diagnostics_file"
  if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
    cat "$diagnostics_file" >> "$GITHUB_STEP_SUMMARY"
  fi
fi

exit "$test_status"
