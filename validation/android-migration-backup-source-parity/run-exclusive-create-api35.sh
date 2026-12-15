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

log_file="$RUNNER_TEMP/exclusive-create-api35.log"
instrumentation_status=0
adb shell am instrument -w -e class dz.mukhbiri.app.ExclusiveCreatePublisherCandidateTest dz.mukhbiri.app.test/androidx.test.runner.AndroidJUnitRunner >"$log_file" 2>&1 || instrumentation_status=$?
cat "$log_file"
if [[ "$instrumentation_status" -ne 0 ]] || ! grep -Fq "OK (3 tests)" "$log_file"; then
  echo "INSTRUMENTATION_FAILED_LOGCAT_BEGIN"
  adb logcat -d -v threadtime -t 12000 >"$RUNNER_TEMP/exclusive-create-api35-logcat.txt" || true
  grep -E -A 35 -B 8 "FATAL EXCEPTION|Fatal signal|am_crash|Process .* has died|lowmemorykiller|lmkd|OutOfMemoryError|SIG(SEGV|ABRT|BUS)" "$RUNNER_TEMP/exclusive-create-api35-logcat.txt" || tail -n 500 "$RUNNER_TEMP/exclusive-create-api35-logcat.txt"
  echo "INSTRUMENTATION_FAILED_LOGCAT_END"
  exit 1
fi
echo "EXCLUSIVE_CREATE_API35_TESTS=PASS"
