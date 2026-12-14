#!/usr/bin/env bash
set -euo pipefail

APK="app/build/outputs/apk/debug/app-debug.apk"
LIBRARY="libmigration_noreplace_probe.so"

test -s "$APK"
command -v unzip >/dev/null
command -v readelf >/dev/null

expected_abis=$'arm64-v8a\narmeabi-v7a\nx86\nx86_64'
actual_abis="$(unzip -Z1 "$APK" | grep -E "^lib/[^/]+/${LIBRARY}$" | sed -E 's#^lib/([^/]+)/.*#\1#' | sort || true)"
if [[ "$actual_abis" != "$expected_abis" ]]; then
  echo "::error::Unexpected packaged ABI set."
  echo "Expected:"
  printf '%s\n' "$expected_abis"
  echo "Actual:"
  printf '%s\n' "${actual_abis:-<none>}"
  exit 1
fi

tmp="$(mktemp)"
trap 'rm -f "$tmp"' EXIT

for abi in arm64-v8a armeabi-v7a x86 x86_64; do
  entry="lib/$abi/$LIBRARY"
  unzip -p "$APK" "$entry" > "$tmp"
  test -s "$tmp"

  header="$(readelf -h "$tmp")"
  elf_class="$(printf '%s\n' "$header" | sed -n 's/^[[:space:]]*Class:[[:space:]]*//p')"
  machine="$(printf '%s\n' "$header" | sed -n 's/^[[:space:]]*Machine:[[:space:]]*//p')"

  case "$abi" in
    arm64-v8a)
      [[ "$elf_class" == "ELF64" && "$machine" == "AArch64" ]]
      ;;
    armeabi-v7a)
      [[ "$elf_class" == "ELF32" && "$machine" == "ARM" ]]
      ;;
    x86)
      [[ "$elf_class" == "ELF32" && "$machine" == "Intel 80386" ]]
      ;;
    x86_64)
      [[ "$elf_class" == "ELF64" && "$machine" == "Advanced Micro Devices X86-64" ]]
      ;;
  esac

  symbols="$(readelf -Ws "$tmp")"
  for symbol in \
    Java_dz_mukhbiri_app_NativeDirectoryOps_nativeReadFileAt \
    Java_dz_mukhbiri_app_NativeDirectoryOps_nativeOpenTrustedDirectory \
    Java_dz_mukhbiri_app_NativeDirectoryOps_nativeRenameNoReplaceAt; do
    if ! grep -Fq "$symbol" <<<"$symbols"; then
      echo "::error::Missing JNI export $symbol in $entry"
      exit 1
    fi
  done

  echo "Verified $entry: $elf_class / $machine; required JNI exports present."
done

echo "APK packaging and native ELF verification passed for all four ABIs."
