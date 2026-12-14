#!/usr/bin/env bash
set -euo pipefail

APK="app/build/outputs/apk/release/app-release-unsigned.apk"
LIBRARY="libmigration_noreplace_probe.so"

test -s "$APK"
command -v unzip >/dev/null
command -v readelf >/dev/null
command -v strings >/dev/null

expected_abis=$'arm64-v8a\narmeabi-v7a\nx86\nx86_64'
actual_abis="$(unzip -Z1 "$APK" | grep -E "^lib/[^/]+/${LIBRARY}$" | sed -E 's#^lib/([^/]+)/.*#\1#' | sort || true)"
if [[ "$actual_abis" != "$expected_abis" ]]; then
  echo "::error::Unexpected Release APK ABI set."
  printf 'Expected:\n%s\nActual:\n%s\n' "$expected_abis" "${actual_abis:-<none>}"
  exit 1
fi

tmp="$(mktemp)"
dex_tmp="$(mktemp)"
trap 'rm -f "$tmp" "$dex_tmp"' EXIT

for abi in arm64-v8a armeabi-v7a x86 x86_64; do
  entry="lib/$abi/$LIBRARY"
  unzip -p "$APK" "$entry" > "$tmp"
  test -s "$tmp"

  symbols="$(readelf -Ws "$tmp")"
  binary_strings="$(strings "$tmp")"
  forbidden_native=(
    Java_dz_mukhbiri_app_NativeDirectoryOpsTestHooks_
    open_directory_handles
    open_file_handles
    write_chunk_limit
    next_directory_sync_eintr_count
    next_directory_sync_errno
    next_directory_close_errno
    next_file_close_errno
    next_create_fstat_errno
    next_create_close_errno
    next_create_non_regular
    next_renameat_errno
    next_write_errno
    next_write_error_after_bytes
    next_write_eintr_count
    next_file_sync_errno
    next_file_sync_eintr_count
    next_unlink_errno
    next_read_close_errno
    next_read_newbytearray_oom
    next_read_malloc_oom
  )
  for marker in "${forbidden_native[@]}"; do
    if grep -Fq "$marker" <<<"$symbols"$'\n'"$binary_strings"; then
      echo "::error::Release native library contains test-only marker $marker ($entry)"
      exit 1
    fi
  done
done

dex_entries="$(unzip -Z1 "$APK" | grep -E '^classes([0-9]+)?\.dex$' || true)"
if [[ -z "$dex_entries" ]]; then
  echo "::error::Release APK has no DEX files."
  exit 1
fi

while IFS= read -r entry; do
  unzip -p "$APK" "$entry" > "$dex_tmp"
  dex_strings="$(strings "$dex_tmp")"
  for marker in \
    NativeDirectoryOpsTestHooks \
    setHookForTest \
    setFileFaultsForTest \
    setDirectoryFaultsForTest \
    setDirectorySyncEintrCountForTest \
    setFileSyncEintrCountForTest \
    setReadAllocationFaultsForTest \
    setCreateFileFaultsForTest \
    openHandleCountForTest \
    openFileHandleCountForTest; do
    if grep -Fq "$marker" <<<"$dex_strings"; then
      echo "::error::Release DEX contains test-only marker $marker ($entry)"
      exit 1
    fi
  done
done <<<"$dex_entries"

echo "Release APK contains no test-only Java bridge, JNI setters, or native fault state."
