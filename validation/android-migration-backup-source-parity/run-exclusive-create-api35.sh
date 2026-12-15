#!/usr/bin/env bash
set -euo pipefail

cd "$GITHUB_WORKSPACE/validation/android-migration-backup-source-parity"
adb wait-for-device

# Boot completion can precede Package Manager readiness on hosted emulators.
package_manager_ready=false
for attempt in $(seq 1 24); do
  if adb shell pm list packages >/dev/null 2>&1; then
    package_manager_ready=true
    break
  fi
  sleep 5
done
if [[ "$package_manager_ready" != true ]]; then
  echo "API35_PACKAGE_MANAGER_NOT_READY=FAIL"
  adb logcat -d -t 2000 || true
  exit 1
fi

install_with_retry() {
  local apk="$1"
  for attempt in 1 2 3 4 5; do
    if adb install -r "$apk"; then
      return 0
    fi
    echo "APK_INSTALL_RETRY=$attempt path=$apk"
    sleep 5
    adb wait-for-device
  done
  return 1
}

install_with_retry app/build/outputs/apk/debug/app-debug.apk
install_with_retry app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk

# The API 35 hosted image can report boot completion while framework services
# are still overloaded. Let system services settle before starting instrumentation.
adb shell settings put global window_animation_scale 0 || true
adb shell settings put global transition_animation_scale 0 || true
adb shell settings put global animator_duration_scale 0 || true
echo "API35_SYSTEM_SETTLE_BEGIN"
sleep 90
adb shell dumpsys window 2>&1 | grep -E "mCurrentFocus|mFocusedApp" | tail -n 10 || true
adb shell dumpsys cpuinfo 2>&1 | head -n 35 || true
echo "API35_SYSTEM_SETTLE_END"

log_file="$RUNNER_TEMP/exclusive-create-api35.log"
instrumentation_status=0
adb shell am instrument -w -e class dz.mukhbiri.app.ExclusiveCreatePublisherCandidateTest dz.mukhbiri.app.test/androidx.test.runner.AndroidJUnitRunner >"$log_file" 2>&1 || instrumentation_status=$?
cat "$log_file"
if [[ "$instrumentation_status" -ne 0 ]] || ! grep -Fq "OK (3 tests)" "$log_file"; then
  echo "INSTRUMENTATION_FAILED_DIAGNOSTICS_BEGIN"
  echo "INSTRUMENTATION_STATUS=$instrumentation_status"
  echo "=== LAST ANR ==="
  adb shell dumpsys activity lastanr 2>&1 || true
  echo "=== ACTIVITY PROCESSES ==="
  adb shell dumpsys activity processes 2>&1 | tail -n 300 || true
  echo "=== CPUINFO ==="
  adb shell dumpsys cpuinfo 2>&1 | tail -n 160 || true
  echo "=== MEMINFO ==="
  adb shell dumpsys meminfo 2>&1 | tail -n 180 || true
  echo "=== PROCESS LIST ==="
  adb shell ps -A 2>&1 | tail -n 180 || true
  echo "=== ANR DIRECTORY METADATA ==="
  adb shell ls -la /data/anr 2>&1 || true
  echo "=== ALL-BUFFER LOGCAT ==="
  adb logcat -b all -d -v threadtime -t 20000 >"$RUNNER_TEMP/exclusive-create-api35-logcat.txt" || true
  grep -E -A 45 -B 12 "ANR in|am_anr|FATAL EXCEPTION|Fatal signal|am_crash|Process .* has died|lowmemorykiller|lmkd|OutOfMemoryError|SIG(SEGV|ABRT|BUS)|Input dispatching timed out" "$RUNNER_TEMP/exclusive-create-api35-logcat.txt" | tail -n 1200 || tail -n 800 "$RUNNER_TEMP/exclusive-create-api35-logcat.txt"
  echo "INSTRUMENTATION_FAILED_DIAGNOSTICS_END"
  exit 1
fi
echo "EXCLUSIVE_CREATE_API35_TESTS=PASS"

# Exercise the conservative artifact-state classifier separately from the publisher.
status_log_file="$RUNNER_TEMP/backup-artifact-status-api35.log"
status_instrumentation_status=0
adb shell am instrument -w -e class dz.mukhbiri.app.BackupArtifactStatusClassifierTest dz.mukhbiri.app.test/androidx.test.runner.AndroidJUnitRunner >"$status_log_file" 2>&1 || status_instrumentation_status=$?
cat "$status_log_file"
if [[ "$status_instrumentation_status" -ne 0 ]] || ! grep -Fq "OK (7 tests)" "$status_log_file"; then
  echo "BACKUP_ARTIFACT_STATUS_DIAGNOSTICS_BEGIN"
  echo "INSTRUMENTATION_STATUS=$status_instrumentation_status"
  adb shell dumpsys activity lastanr 2>&1 || true
  adb logcat -b all -d -v threadtime -t 12000 | tail -n 900 || true
  echo "BACKUP_ARTIFACT_STATUS_DIAGNOSTICS_END"
  exit 1
fi
echo "BACKUP_ARTIFACT_STATUS_TESTS=PASS"
