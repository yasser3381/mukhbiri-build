#!/usr/bin/env bash
set -uo pipefail

cd validation/android-migration-backup-compile

diagnostics_dir="$(mktemp -d)"
live_log="$diagnostics_dir/live-logcat.txt"
live_state="$diagnostics_dir/live-state.txt"
logcat_pid=""
watcher_pid=""

cleanup_diagnostics() {
  if [ -n "$watcher_pid" ]; then
    kill "$watcher_pid" 2>/dev/null || true
    wait "$watcher_pid" 2>/dev/null || true
  fi
  if [ -n "$logcat_pid" ]; then
    kill "$logcat_pid" 2>/dev/null || true
    wait "$logcat_pid" 2>/dev/null || true
  fi
}
trap cleanup_diagnostics EXIT

# Capture SELinux/audit events while the instrumentation process is alive.
adb logcat -b all -v threadtime > "$live_log" 2>&1 &
logcat_pid=$!

# Poll app-private cache/files directories during the test. The temporary file
# may exist only briefly; repeated snapshots are best-effort, not proof of absence.
(
  i=0
  package_ready=0
  while [ "$i" -lt 1200 ]; do
    package_path="$(adb shell pm path dz.mukhbiri.app 2>&1 || true)"
    if printf '%s' "$package_path" | grep -q '^package:'; then
      package_ready=1
      break
    fi
    sleep 0.25
    i=$((i + 1))
  done

  echo "--- package install wait ---"
  echo "package_ready=$package_ready"
  printf '%s\\n' "$package_path"

  echo "--- emulator SELinux mode ---"
  adb shell getenforce 2>&1 || true
  echo "--- installed package list ---"
  adb shell "pm list packages -3 -U -f | grep -F 'dz.mukhbiri.app' || true" 2>&1
  echo "--- app package identity ---"
  adb shell dumpsys package dz.mukhbiri.app 2>&1 | grep -E 'userId=|pkgFlags=|DEBUGGABLE|codePath=' | head -n 30 || true
  echo "--- app process labels and UIDs ---"
  adb shell "ps -AZ | grep -E 'dz.mukhbiri.app|roidJUnitRunner' || true" 2>&1
  echo "--- run-as identity and storage roots ---"
  adb shell "run-as dz.mukhbiri.app sh -c 'id; cat /proc/self/attr/current; ls -ldZ /data/user/0/dz.mukhbiri.app /data/user/0/dz.mukhbiri.app/cache /data/user/0/dz.mukhbiri.app/files'" 2>&1 || true

  i=0
  while [ "$i" -lt 600 ]; do
    snapshot="$(adb shell "run-as dz.mukhbiri.app sh -c 'for d in /data/user/0/dz.mukhbiri.app/cache/migration-backup-test-*; do [ -d \"\$d\" ] || continue; echo \"DIR=\$d\"; ls -ldZ \"\$d\"; ls -laZ \"\$d\"; done'" 2>&1 || true)"
    if printf '%s' "$snapshot" | grep -Fq 'run-as: unknown package:'; then
      echo "Package disappeared during snapshot collection; stopping watcher."
      break
    fi
    if [ -n "$snapshot" ] && ! printf '%s' "$snapshot" | grep -q 'No such file'; then
      printf '%s\\n' "--- cache snapshot $i ---" "$snapshot"
    fi
    if printf '%s' "$snapshot" | grep -q '\\.tmp'; then
      echo "--- temporary entry observed; capture process contexts ---"
      adb shell "ps -AZ | grep -E 'dz.mukhbiri.app|roidJUnitRunner' || true" 2>&1
      break
    fi
    sleep 0.1
    i=$((i + 1))
  done
) > "$live_state" 2>&1 &
watcher_pid=$!

set +e
gradle --no-daemon :app:connectedDebugAndroidTest
test_status=$?
set -e

# Allow the package-aware watcher to finish its bounded observation window.
if [ -n "$watcher_pid" ]; then
  wait "$watcher_pid" 2>/dev/null || true
fi
cleanup_diagnostics
watcher_pid=""
logcat_pid=""

if [ "$test_status" -ne 0 ]; then
  echo "Instrumentation failed (exit $test_status); printing live emulator diagnostics."
  {
    echo "### Android filesystem live diagnostics"
    echo "--- SELinux, UID, process and storage snapshots ---"
    cat "$live_state" 2>&1 || true
    echo "--- SELinux AVC denials and hard-link errors ---"
    grep -E -i 'avc: *denied|link failed|EACCES|MigrationBackupFilesystemInstrumentedTest|TestRunner' "$live_log" | tail -n 240 || true
    echo "--- recent SELinux audit records ---"
    grep -E -i 'avc:|audit\(' "$live_log" | tail -n 160 || true
  } | tee "$diagnostics_dir/summary.txt"
  if [ -n "${GITHUB_STEP_SUMMARY:-}" ]; then
    cat "$diagnostics_dir/summary.txt" >> "$GITHUB_STEP_SUMMARY"
  fi
fi

exit "$test_status"
