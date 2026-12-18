'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const MOVEFILE_REPLACE_EXISTING = 0x00000001;
const MOVEFILE_WRITE_THROUGH = 0x00000008;

function fail(code, message, extra) {
  const error = new Error(message);
  error.code = code;
  if (extra) Object.assign(error, extra);
  throw error;
}

function toExtendedPath(value) {
  const resolved = path.resolve(value);
  if (resolved.startsWith('\\\\?\\')) return resolved;
  if (resolved.startsWith('\\\\')) return '\\\\?\\UNC\\' + resolved.slice(2);
  return '\\\\?\\' + resolved;
}

function nativeReplaceWriteThrough(sourcePath, targetPath, options) {
  if (process.platform !== 'win32') {
    fail('WINDOWS_NATIVE_BRIDGE_UNAVAILABLE', 'MoveFileExW replacement is available only on Windows.');
  }
  const opts = options || {};
  const powershell = opts.powerShellPath || path.join(
    process.env.SystemRoot || process.env.WINDIR || 'C:\\Windows',
    'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'
  );
  const source = Buffer.from(toExtendedPath(sourcePath), 'utf8').toString('base64');
  const target = Buffer.from(toExtendedPath(targetPath), 'utf8').toString('base64');
  const script = [
    "$ErrorActionPreference = 'Stop'",
    "$source = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('" + source + "'))",
    "$target = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('" + target + "'))",
    "Add-Type -TypeDefinition @'",
    'using System;',
    'using System.Runtime.InteropServices;',
    'public static class MukhbiriWindowsAtomicTextReplace {',
    '  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true, EntryPoint = "MoveFileExW")]',
    '  public static extern bool MoveFileEx(string existingName, string newName, uint flags);',
    '}',
    "'@",
    '$flags = 9',
    'if (-not [MukhbiriWindowsAtomicTextReplace]::MoveFileEx($source, $target, $flags)) {',
    '  $code = [Runtime.InteropServices.Marshal]::GetLastWin32Error()',
    "  [Console]::Error.WriteLine('MUKHBIRI_WIN32_ERROR=' + $code)",
    '  exit 23',
    '}',
    'exit 0'
  ].join('\n');
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  const result = spawnSync(powershell, [
    '-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
    '-EncodedCommand', encoded
  ], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: opts.timeoutMs || 30000,
    maxBuffer: 1024 * 1024
  });
  if (result.error) {
    fail('WINDOWS_NATIVE_BRIDGE_UNAVAILABLE', 'Could not execute MoveFileExW: ' + result.error.message);
  }
  if (result.status !== 0) {
    const match = String(result.stderr || '').match(/MUKHBIRI_WIN32_ERROR=(\d+)/);
    fail('WINDOWS_MOVEFILEEX_FAILED', 'MoveFileExW replace/write-through failed.',
      { win32Code: match ? Number(match[1]) : null, exitCode: result.status, stderr: String(result.stderr || '').slice(-4000) });
  }
  return Object.freeze({
    method: 'MoveFileExW',
    flags: MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH
  });
}

function assertRegularFileOrMissing(filePath) {
  try {
    const stat = fs.lstatSync(filePath);
    if (!stat.isFile() || stat.isSymbolicLink()) {
      fail('UNSAFE_TEXT_STORAGE_TARGET', 'The text storage target must be a regular non-reparse file.');
    }
  } catch (error) {
    if (error && error.code === 'ENOENT') return false;
    throw error;
  }
  return true;
}

function createWindowsAtomicTextStorage(filePath, options) {
  if (typeof filePath !== 'string' || !path.isAbsolute(filePath)) {
    throw new TypeError('An absolute Windows text-storage path is required.');
  }
  if (process.platform !== 'win32' && !(options && options.platform === 'win32')) {
    fail('WINDOWS_STORAGE_UNSUPPORTED', 'This storage adapter is Windows-only.');
  }
  const targetPath = path.resolve(filePath);
  const parentPath = path.dirname(targetPath);
  const parentStat = fs.lstatSync(parentPath);
  if (!parentStat.isDirectory() || parentStat.isSymbolicLink()) {
    fail('UNSAFE_TEXT_STORAGE_PARENT', 'The text storage parent must be an existing real directory.');
  }
  const opts = options || {};

  async function read() {
    if (!assertRegularFileOrMissing(targetPath)) return null;
    return fs.readFileSync(targetPath, 'utf8');
  }

  async function writeAtomic(text) {
    if (typeof text !== 'string') throw new TypeError('Atomic text storage accepts strings only.');
    assertRegularFileOrMissing(targetPath);
    const temporaryPath = targetPath + '.' + crypto.randomUUID() + '.tmp';
    let fd;
    let published = false;
    try {
      fd = fs.openSync(temporaryPath, 'wx', 0o600);
      fs.writeFileSync(fd, text, 'utf8');
      fs.fsyncSync(fd);
      fs.closeSync(fd);
      fd = undefined;

      const publish = opts.publish || nativeReplaceWriteThrough;
      const publication = publish(temporaryPath, targetPath, opts);
      published = true;

      const readBack = fs.readFileSync(targetPath, 'utf8');
      if (readBack !== text) {
        fail('WINDOWS_TEXT_READBACK_MISMATCH', 'The atomically replaced text file did not match the requested bytes.',
          { targetPath, targetPublished: true });
      }
      return Object.freeze({
        ok: true,
        path: targetPath,
        bytes: Buffer.byteLength(readBack, 'utf8'),
        publicationMethod: publication.method,
        writeThrough: publication.flags === (MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH)
      });
    } catch (error) {
      if (published) {
        error.targetPath = targetPath;
        error.targetPublished = true;
      }
      throw error;
    } finally {
      if (fd !== undefined) {
        try { fs.closeSync(fd); } catch (_) {}
      }
      try { fs.unlinkSync(temporaryPath); } catch (_) {}
    }
  }

  return Object.freeze({ read, writeAtomic, path: targetPath });
}

module.exports = Object.freeze({
  MOVEFILE_REPLACE_EXISTING,
  MOVEFILE_WRITE_THROUGH,
  nativeReplaceWriteThrough,
  createWindowsAtomicTextStorage
});
