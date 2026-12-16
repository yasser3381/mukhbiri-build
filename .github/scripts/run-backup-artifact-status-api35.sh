#!/usr/bin/env bash
set -euo pipefail

cd "$GITHUB_WORKSPACE/validation/android-migration-backup-source-parity"
adb wait-for-device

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
  adb logcat -b all -d -v threadtime -t 5000 || true
  exit 1
fi

install_with_retry() {
  local apk="$1"
  for attempt in 1 2 3 4 5; do
    if adb install -r "$apk"; then return 0; fi
    echo "APK_INSTALL_RETRY=$attempt path=$apk"
    sleep 5
    adb wait-for-device
  done
  return 1
}

install_with_retry app/build/outputs/apk/debug/app-debug.apk
install_with_retry app/build/outputs/apk/androidTest/debug/app-debug-androidTest.apk

adb shell settings put global window_animation_scale 0 || true
adb shell settings put global transition_animation_scale 0 || true
adb shell settings put global animator_duration_scale 0 || true
echo "API35_CLASSIFIER_SYSTEM_SETTLE_BEGIN"
sleep 90
adb shell dumpsys cpuinfo 2>&1 | head -n 35 || true
echo "API35_CLASSIFIER_SYSTEM_SETTLE_END"

log_file="$RUNNER_TEMP/backup-artifact-status-api35.log"
instrumentation_status=0
adb shell am instrument -w -e class dz.mukhbiri.app.BackupArtifactStatusClassifierTest dz.mukhbiri.app.test/androidx.test.runner.AndroidJUnitRunner >"$log_file" 2>&1 || instrumentation_status=$?
cat "$log_file"
# The guarded-reader concurrency case is included in the 52-test contract.
if [[ "$instrumentation_status" -ne 0 ]] || ! grep -Fq "OK (52 tests)" "$log_file"; then
  echo "BACKUP_ARTIFACT_STATUS_DIAGNOSTICS_BEGIN"
  echo "INSTRUMENTATION_STATUS=$instrumentation_status"
  adb shell dumpsys activity lastanr 2>&1 || true
  adb shell dumpsys activity processes 2>&1 | tail -n 250 || true
  adb shell dumpsys cpuinfo 2>&1 | tail -n 120 || true
  adb shell dumpsys meminfo 2>&1 | tail -n 150 || true
  adb logcat -b all -d -v threadtime -t 16000 >"$RUNNER_TEMP/backup-artifact-status-api35-logcat.txt" || true
  grep -E -A 40 -B 10 "ANR in|am_anr|FATAL EXCEPTION|Fatal signal|am_crash|Process .* has died|lowmemorykiller|lmkd|OutOfMemoryError|SIG(SEGV|ABRT|BUS)|Input dispatching timed out" "$RUNNER_TEMP/backup-artifact-status-api35-logcat.txt" | tail -n 1000 || tail -n 700 "$RUNNER_TEMP/backup-artifact-status-api35-logcat.txt"
  echo "BACKUP_ARTIFACT_STATUS_DIAGNOSTICS_END"
  exit 1
fi
echo "BACKUP_ARTIFACT_STATUS_API35_TESTS=PASS"
# Validation trigger: re-run API35 after Java test literal correction.
# Re-run after replacing fragile escaped JSON test literals.
