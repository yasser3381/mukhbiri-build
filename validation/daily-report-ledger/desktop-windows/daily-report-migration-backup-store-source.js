'use strict';

// Windows publishes a flushed temporary file through MoveFileExW with
// MOVEFILE_WRITE_THROUGH and without MOVEFILE_REPLACE_EXISTING.
// Other platforms use exclusive hard-link publication plus directory fsync.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');
const envelope = require('./daily-report-migration-backup-source');

const FILE_PREFIX = 'daily-report-migration-';
const FILE_SUFFIX = '.mgbak';
const MOVEFILE_WRITE_THROUGH = 0x00000008;

function fail(code, message, extra) {
  const error = new Error(message);
  error.code = code;
  if (extra) Object.assign(error, extra);
  throw error;
}

function fileNameFor(operationId) {
  if (typeof operationId !== 'string' || !/^[a-f0-9]{32}$/.test(operationId)) {
    fail('INVALID_OPERATION_ID', 'operationId must be 128-bit lowercase hexadecimal.');
  }
  return FILE_PREFIX + operationId + FILE_SUFFIX;
}

function syncDirectoryPortable(folder, platform) {
  if ((platform || process.platform) === 'win32') {
    fail('WINDOWS_NATIVE_PUBLISH_REQUIRED',
      'Windows requires the native MoveFileExW write-through publication path.');
  }
  let fd;
  try {
    fd = fs.openSync(folder, 'r');
    fs.fsyncSync(fd);
    return true;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

function toExtendedWindowsPath(value) {
  const resolved = path.resolve(value);
  if (resolved.startsWith('\\\\?\\')) return resolved;
  if (resolved.startsWith('\\\\')) return '\\\\?\\UNC\\' + resolved.slice(2);
  return '\\\\?\\' + resolved;
}

function nativeMoveFileWriteThrough(sourcePath, targetPath, options) {
  if (process.platform !== 'win32') {
    fail('WINDOWS_NATIVE_BRIDGE_UNAVAILABLE',
      'MoveFileExW can only run on Windows; inject a publisher only in isolated tests.');
  }
  const opts = options || {};
  const powershell = path.join(process.env.SystemRoot || 'C:\\Windows',
    'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const source = Buffer.from(toExtendedWindowsPath(sourcePath), 'utf8').toString('base64');
  const target = Buffer.from(toExtendedWindowsPath(targetPath), 'utf8').toString('base64');
  const script = [
    "$ErrorActionPreference = 'Stop'",
    "$source = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('" + source + "'))",
    "$target = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('" + target + "'))",
    "Add-Type -TypeDefinition @'",
    "using System;",
    "using System.Runtime.InteropServices;",
    "public static class MukhbiriMoveFileNative {",
    "  [DllImport(\"kernel32.dll\", CharSet = CharSet.Unicode, SetLastError = true, EntryPoint = \"MoveFileExW\")]",
    "  public static extern bool MoveFileEx(string existingName, string newName, uint flags);",
    "}",
    "'@",
    "if (-not [MukhbiriMoveFileNative]::MoveFileEx($source, $target, 8)) {",
    "  $code = [Runtime.InteropServices.Marshal]::GetLastWin32Error()",
    "  [Console]::Error.WriteLine('MUKHBIRI_WIN32_ERROR=' + $code)",
    "  exit 23",
    "}",
    "exit 0"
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
    fail('WINDOWS_NATIVE_BRIDGE_UNAVAILABLE',
      'Could not execute the built-in Windows native publication bridge: ' + result.error.message);
  }
  if (result.status !== 0) {
    const match = String(result.stderr || '').match(/MUKHBIRI_WIN32_ERROR=(\d+)/);
    const win32Code = match ? Number(match[1]) : null;
    if (win32Code === 80 || win32Code === 183) {
      fail('EEXIST', 'A migration backup with this operationId already exists.', { win32Code });
    }
    fail('WINDOWS_MOVEFILEEX_FAILED',
      'MoveFileExW write-through publication failed' + (win32Code ? ' (Win32 ' + win32Code + ')' : '') + '.',
      { win32Code, exitCode: result.status, stderr: String(result.stderr || '').slice(-4000) });
  }
  return Object.freeze({ method: 'MoveFileExW', flags: MOVEFILE_WRITE_THROUGH, replaceExisting: false });
}

async function writeExclusive(folder, backupText, options) {
  const opts = options || {};
  if (typeof folder !== 'string' || !folder) {
    fail('INVALID_BACKUP_FOLDER', 'A dedicated migration-backup folder is required.');
  }
  if (typeof backupText !== 'string') {
    fail('INVALID_BACKUP_TEXT', 'Migration backup content must be text.');
  }

  const verified = await envelope.parse(backupText);
  const bytes = Buffer.from(backupText, 'utf8');
  if (bytes.length > envelope.MAX_ENVELOPE_BYTES) {
    fail('ENVELOPE_TOO_LARGE', 'Migration backup exceeds the envelope size limit.');
  }

  fs.mkdirSync(folder, { recursive: true });
  const folderStat = fs.lstatSync(folder);
  if (!folderStat.isDirectory() || folderStat.isSymbolicLink()) {
    fail('UNSAFE_BACKUP_FOLDER', 'Migration-backup folder must be a real directory, not a symbolic link.');
  }

  const target = path.join(folder, fileNameFor(verified.operationId));
  const temporary = path.join(folder, '.' + path.basename(target) + '.' + crypto.randomUUID() + '.tmp');
  let fd;
  let targetPublished = false;
  let publication = null;
  try {
    fd = fs.openSync(temporary, 'wx', 0o600);
    fs.writeFileSync(fd, bytes);
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = undefined;

    const platform = opts.platform || process.platform;
    if (platform === 'win32') {
      const publish = opts.publishWindows || nativeMoveFileWriteThrough;
      publication = publish(temporary, target, opts);
      targetPublished = true;
    } else {
      fs.linkSync(temporary, target);
      targetPublished = true;
      const syncDirectory = opts.syncDirectory || syncDirectoryPortable;
      if (syncDirectory(folder, platform) !== true) {
        fail('DIRECTORY_SYNC_UNCONFIRMED',
          'Directory sync adapter did not explicitly confirm durable directory metadata.',
          { targetPath: target, targetPublished: true });
      }
      publication = Object.freeze({ method: 'exclusive-hard-link-plus-directory-fsync' });
    }

    const readBack = fs.readFileSync(target);
    if (!readBack.equals(bytes)) {
      fail('READ_BACK_MISMATCH', 'The published migration backup differs from the bytes written.', {
        targetPath: target, targetPublished: true
      });
    }
    const parsedReadBack = await envelope.parseBytes(new Uint8Array(readBack));
    if (parsedReadBack.operationId !== verified.operationId ||
        parsedReadBack.sourceSha256 !== verified.sourceSha256 ||
        parsedReadBack.envelopeSha256 !== verified.envelopeSha256) {
      fail('READ_BACK_DIGEST_MISMATCH', 'The published migration backup failed digest verification.', {
        targetPath: target, targetPublished: true
      });
    }

    return Object.freeze({
      ok: true,
      verified: true,
      operationId: verified.operationId,
      path: target,
      bytes: readBack.length,
      sourceSha256: parsedReadBack.sourceSha256,
      envelopeSha256: parsedReadBack.envelopeSha256,
      durability: Object.freeze({
        fileSynced: true,
        publicationMethod: publication.method,
        writeThrough: publication.flags === MOVEFILE_WRITE_THROUGH,
        directoryFsync: publication.method === 'exclusive-hard-link-plus-directory-fsync'
      })
    });
  } catch (error) {
    if (targetPublished) {
      error.targetPath = target;
      error.targetPublished = true;
    }
    throw error;
  } finally {
    if (fd !== undefined) {
      try { fs.closeSync(fd); } catch (_) {}
    }
    try { fs.unlinkSync(temporary); } catch (_) {}
  }
}

async function readVerified(folder, operationId) {
  const target = path.join(folder, fileNameFor(operationId));
  const stat = fs.lstatSync(target);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > envelope.MAX_ENVELOPE_BYTES) {
    fail('INVALID_BACKUP_FILE', 'Migration backup file type or size is invalid.');
  }
  const bytes = fs.readFileSync(target);
  const parsed = await envelope.parseBytes(new Uint8Array(bytes));
  if (parsed.operationId !== operationId) {
    fail('OPERATION_ID_MISMATCH', 'Migration backup operationId does not match its file name.');
  }
  return Object.freeze({
    ok: true,
    operationId: parsed.operationId,
    path: target,
    sourceText: parsed.sourceText,
    sourceSha256: parsed.sourceSha256,
    envelopeSha256: parsed.envelopeSha256,
    bytes: bytes.length
  });
}

module.exports = Object.freeze({
  FILE_PREFIX,
  FILE_SUFFIX,
  MOVEFILE_WRITE_THROUGH,
  fileNameFor,
  syncDirectoryPortable,
  nativeMoveFileWriteThrough,
  writeExclusive,
  readVerified
});
