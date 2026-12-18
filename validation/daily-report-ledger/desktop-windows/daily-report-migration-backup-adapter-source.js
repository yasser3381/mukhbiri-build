'use strict';

const envelope = require('../daily-report-migration-backup-source');
const store = require('./daily-report-migration-backup-store-source');
const sha256 = require('../lan-sync-sha256');

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  throw error;
}

function createWindowsMigrationBackupAdapter(options) {
  const opts = options || {};
  const folder = opts.folder;
  if (typeof folder !== 'string' || !folder) {
    throw new TypeError('A dedicated Windows migration-backup folder is required.');
  }

  async function verifyExisting(input) {
    if (!input.lockContext || typeof input.lockContext.assertCurrent !== 'function') {
      fail('MIGRATION_BACKUP_LOCK_REQUIRED', 'A live Windows migration lock is required for backup access.');
    }
    await input.lockContext.assertCurrent();
    const existing = await store.readVerified(folder, input.operationId);
    await input.lockContext.assertCurrent();
    const expectedSourceSha256 = sha256.digest(input.sourceText);
    if (existing.sourceText !== input.sourceText ||
        existing.sourceSha256 !== expectedSourceSha256) {
      fail('MIGRATION_BACKUP_SOURCE_MISMATCH',
        'An existing migration backup for this operation ID does not match the exact source snapshot.');
    }
    return Object.freeze({
      ok: true,
      operationId: existing.operationId,
      sourceText: existing.sourceText,
      sourceSha256: existing.sourceSha256,
      envelopeSha256: existing.envelopeSha256
    });
  }

  async function ensureVerified(input) {
    if (!input || typeof input.sourceText !== 'string' ||
        typeof input.operationId !== 'string' || !/^[a-f0-9]{32}$/.test(input.operationId)) {
      fail('INVALID_MIGRATION_BACKUP_REQUEST', 'A valid operation ID and exact source text are required.');
    }

    if (!input.lockContext || typeof input.lockContext.assertCurrent !== 'function') {
      fail('MIGRATION_BACKUP_LOCK_REQUIRED', 'A live Windows migration lock is required for backup access.');
    }
    await input.lockContext.assertCurrent();
    try {
      return await verifyExisting(input);
    } catch (error) {
      if (!error || error.code !== 'ENOENT') throw error;
    }

    const backupText = await envelope.build(input.sourceText, {
      operationId: input.operationId
    });
    try {
      await input.lockContext.assertCurrent();
      const written = await store.writeExclusive(folder, backupText);
      await input.lockContext.assertCurrent();
      if (!written || written.ok !== true || written.verified !== true) {
        fail('MIGRATION_BACKUP_WRITE_UNVERIFIED',
          'Windows migration backup publication did not confirm read-back verification.');
      }
      return await verifyExisting(input);
    } catch (error) {
      // Another process may have published the same deterministic operation ID.
      // Never replace it: read and validate the existing exclusive file instead.
      if (error && error.code === 'EEXIST') return verifyExisting(input);
      throw error;
    }
  }

  return Object.freeze({ ensureVerified });
}

module.exports = Object.freeze({ createWindowsMigrationBackupAdapter });
