'use strict';

// Dedicated, exclusive migration-backup storage for Windows desktop.
// This module intentionally fails closed when directory-entry durability cannot
// be confirmed by a native Windows implementation.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const envelope = require('../daily-report-migration-backup');

const FILE_PREFIX = 'daily-report-migration-';
const FILE_SUFFIX = '.mgbak';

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
    fail(
      'WINDOWS_DIRECTORY_SYNC_UNAVAILABLE',
      'A native Windows directory FlushFileBuffers adapter is required; migration is blocked.'
    );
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
  try {
    fd = fs.openSync(temporary, 'wx', 0o600);
    fs.writeFileSync(fd, bytes);
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = undefined;

    // link() publishes a new name atomically and refuses to replace an existing target.
    fs.linkSync(temporary, target);
    targetPublished = true;

    const syncDirectory = opts.syncDirectory || syncDirectoryPortable;
    const directorySynced = syncDirectory(folder, opts.platform || process.platform);
    if (directorySynced !== true) {
      fail('DIRECTORY_SYNC_UNCONFIRMED', 'Directory sync adapter did not explicitly confirm durable directory metadata.', {
        targetPath: target,
        targetPublished: true
      });
    }

    const readBack = fs.readFileSync(target);
    if (!readBack.equals(bytes)) {
      fail('READ_BACK_MISMATCH', 'The published migration backup differs from the bytes written.', {
        targetPath: target,
        targetPublished: true
      });
    }
    const parsedReadBack = await envelope.parseBytes(new Uint8Array(readBack));
    if (parsedReadBack.operationId !== verified.operationId ||
        parsedReadBack.sourceSha256 !== verified.sourceSha256 ||
        parsedReadBack.envelopeSha256 !== verified.envelopeSha256) {
      fail('READ_BACK_DIGEST_MISMATCH', 'The published migration backup failed digest verification.', {
        targetPath: target,
        targetPublished: true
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
      durability: Object.freeze({ fileSynced: true, directoryEntrySynced: true })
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
  fileNameFor,
  syncDirectoryPortable,
  writeExclusive,
  readVerified
});
