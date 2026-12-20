(function (root, factory) {
  var nodeCrypto = typeof module === 'object' && module.exports ? require('node:crypto') : null;
  var api = factory(nodeCrypto, root && root.crypto);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.MukhbiriDailyReportMigrationTransaction = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function (nodeCrypto, webCrypto) {
'use strict';

function fail(code, message, extra) {
  const error = new Error(message);
  error.code = code;
  if (extra) Object.assign(error, extra);
  throw error;
}

async function sha256(text) {
  if (nodeCrypto) return nodeCrypto.createHash('sha256').update(text, 'utf8').digest('hex');
  if (!webCrypto || !webCrypto.subtle || typeof TextEncoder !== 'function') {
    fail('MIGRATION_CRYPTO_UNAVAILABLE', 'Secure SHA-256 is unavailable in this runtime.');
  }
  const digest = await webCrypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

function randomHex(byteLength) {
  if (nodeCrypto) return nodeCrypto.randomBytes(byteLength).toString('hex');
  if (!webCrypto || typeof webCrypto.getRandomValues !== 'function') {
    fail('MIGRATION_CRYPTO_UNAVAILABLE', 'Secure random generation is unavailable in this runtime.');
  }
  const bytes = new Uint8Array(byteLength);
  webCrypto.getRandomValues(bytes);
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

function createOperationId() {
  return randomHex(16);
}

function cloneJson(value) {
  return JSON.parse(JSON.stringify(value));
}

function createMigrationTransaction(options) {
  const opts = options || {};
  const readSnapshot = opts.readSnapshot;
  const adaptLegacyState = opts.adaptLegacyState;
  const backup = opts.backup;
  const lockProvider = opts.lockProvider;
  const commitAtomic = opts.commitAtomic;
  const makeOperationId = opts.createOperationId || createOperationId;
  const digest = opts.sha256 || sha256;
  const pending = new Map();
  const MAX_PENDING_PREVIEWS = 16;
  const PREVIEW_TTL_MS = 10 * 60 * 1000;

  if (typeof readSnapshot !== 'function' || typeof adaptLegacyState !== 'function'
      || !backup || typeof backup.ensureVerified !== 'function'
      || !lockProvider || typeof lockProvider.acquire !== 'function'
      || typeof commitAtomic !== 'function') {
    throw new TypeError('Snapshot, migration, backup, lock, and atomic commit adapters are required.');
  }

  async function readValidSnapshot(lockContext) {
    const snapshot = await readSnapshot(lockContext);
    if (!snapshot || typeof snapshot.text !== 'string'
        || !Number.isSafeInteger(snapshot.generation) || snapshot.generation < 0) {
      fail('MIGRATION_SNAPSHOT_INVALID', 'The authoritative snapshot and generation are unavailable.');
    }
    return { text: snapshot.text, generation: snapshot.generation, digest: await digest(snapshot.text) };
  }

  async function preview() {
    const source = await readValidSnapshot();
    let state;
    try { state = JSON.parse(source.text); }
    catch (_) { fail('MIGRATION_SOURCE_INVALID', 'The current application state is not valid JSON.'); }
    if (!state || typeof state !== 'object' || Array.isArray(state)) {
      fail('MIGRATION_SOURCE_INVALID', 'The current application state root must be an object.');
    }
    if (Object.prototype.hasOwnProperty.call(state, 'dailyReportLedger')) {
      return Object.freeze({ ok: true, ready: false, code: 'ALREADY_MIGRATED', sourceGeneration: source.generation });
    }
    const adapted = adaptLegacyState(cloneJson(state));
    if (!adapted || adapted.ok !== true || !adapted.state || typeof adapted.state !== 'object' || Array.isArray(adapted.state)) {
      return Object.freeze({
        ok: false,
        ready: false,
        code: adapted && adapted.code || 'MIGRATION_REJECTED',
        blockers: cloneJson(adapted && adapted.blockers || adapted && adapted.details || [])
      });
    }
    const operationId = makeOperationId(source.text);
    if (typeof operationId !== 'string' || !/^[a-f0-9]{32}$/.test(operationId)) {
      fail('MIGRATION_OPERATION_ID_INVALID', 'The operation ID generator returned an invalid identifier.');
    }
    const token = Object.freeze({
      ok: true,
      ready: true,
      readOnly: true,
      previewId: randomHex(16),
      operationId,
      sourceGeneration: source.generation,
      sourceSha256: source.digest,
      expiresAt: Date.now() + PREVIEW_TTL_MS,
      counts: cloneJson(adapted.counts || {})
    });
    if (pending.size >= MAX_PENDING_PREVIEWS) {
      const oldest = pending.keys().next();
      if (!oldest.done) pending.delete(oldest.value);
    }
    pending.set(token.previewId, {
      sourceText: source.text,
      sourceGeneration: source.generation,
      sourceSha256: source.digest,
      operationId,
      expiresAt: token.expiresAt,
      nextText: JSON.stringify(Object.assign({}, state, { dailyReportLedger: cloneJson(adapted.state) }))
    });
    return token;
  }

  async function commitPreview(token, explicitlyConfirmed) {
    if (explicitlyConfirmed !== true) {
      fail('MIGRATION_CONFIRMATION_REQUIRED', 'Explicit user confirmation is required before migration commit.');
    }
    const proposal = token && typeof token.previewId === 'string' ? pending.get(token.previewId) : null;
    if (!proposal || token.operationId !== proposal.operationId
        || token.sourceGeneration !== proposal.sourceGeneration
        || token.sourceSha256 !== proposal.sourceSha256
        || token.expiresAt !== proposal.expiresAt
        || Date.now() > proposal.expiresAt) {
      fail('MIGRATION_PREVIEW_INVALID', 'The preview is unknown, expired, or already consumed.');
    }

    const lock = await lockProvider.acquire();
    if (!lock || typeof lock.assertCurrent !== 'function'
        || typeof lock.reserveFence !== 'function' || typeof lock.close !== 'function') {
      fail('MIGRATION_LOCK_INVALID', 'The platform lock adapter did not return a valid lock handle.');
    }

    // Consume the preview before any operation that could have an uncertain durable outcome.
    pending.delete(token.previewId);
    let primary = null;
    let committed = false;
    try {
      await lock.assertCurrent();
      const beforeBackup = await readValidSnapshot(lock);
      if (beforeBackup.generation !== proposal.sourceGeneration || beforeBackup.digest !== proposal.sourceSha256
          || beforeBackup.text !== proposal.sourceText) {
        return { ok: false, code: 'STALE_PREVIEW', committed: false };
      }

      const fence = await lock.reserveFence();
      if (!Number.isSafeInteger(fence) || fence < 1) {
        fail('MIGRATION_FENCE_INVALID', 'The platform lock returned an invalid fencing token.');
      }

      // Pass the already-held lock context into backup publication. A backup adapter
      // must reuse this native token rather than acquire a second flock recursively.
      const verified = await backup.ensureVerified({
        operationId: proposal.operationId,
        sourceText: proposal.sourceText,
        lockContext: lock
      });
      if (!verified || verified.ok !== true || verified.operationId !== proposal.operationId
          || verified.sourceText !== proposal.sourceText || verified.sourceSha256 !== proposal.sourceSha256
          || typeof verified.envelopeSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(verified.envelopeSha256)) {
        fail('MIGRATION_BACKUP_NOT_VERIFIED', 'The exact source snapshot backup was not durably verified.');
      }

      await lock.assertCurrent();
      const afterBackup = await readValidSnapshot(lock);
      if (afterBackup.generation !== proposal.sourceGeneration || afterBackup.digest !== proposal.sourceSha256
          || afterBackup.text !== proposal.sourceText) {
        return { ok: false, code: 'STALE_PREVIEW_AFTER_BACKUP', committed: false, backupVerified: true };
      }

      await lock.assertCurrent();
      const result = await commitAtomic({
        expectedGeneration: proposal.sourceGeneration,
        fence,
        operationId: proposal.operationId,
        sourceSha256: proposal.sourceSha256,
        sourceText: proposal.sourceText,
        backupSha256: verified.envelopeSha256,
        lockContext: lock,
        nextText: proposal.nextText
      });
      if (result && ['STALE_GENERATION', 'STALE_FENCE'].includes(result.status)) {
        return { ok: false, code: result.status, committed: false, backupVerified: true };
      }
      const expectedCommittedGeneration = proposal.sourceGeneration + 1;
      if (!result || !['COMMITTED', 'ALREADY_COMMITTED'].includes(result.status)
          || result.operationId !== proposal.operationId || result.sourceSha256 !== proposal.sourceSha256
          || !Number.isSafeInteger(result.generation)
          || (result.status === 'COMMITTED' && result.generation !== expectedCommittedGeneration)
          || (result.status === 'ALREADY_COMMITTED' && result.generation < expectedCommittedGeneration)) {
        fail('MIGRATION_COMMIT_UNCONFIRMED', 'The durable migration commit did not return matching generation and operation confirmation.');
      }
      committed = true;
      return {
        ok: true,
        code: result.status === 'COMMITTED' ? 'DAILY_REPORT_LEDGER_MIGRATED' : 'ALREADY_COMMITTED',
        migrated: result.status === 'COMMITTED',
        operationId: proposal.operationId,
        sourceGeneration: proposal.sourceGeneration,
        generation: result.generation,
        backupVerified: true
      };
    } catch (error) {
      primary = error;
      if (error && error.migrationCommitted === true) committed = true;
      if (committed) error.migrationCommitted = true;
      throw error;
    } finally {
      try { await lock.close(); }
      catch (closeError) {
        if (primary) primary.suppressed = (primary.suppressed || []).concat(closeError);
        else fail(committed ? 'MIGRATION_COMMITTED_LOCK_CLOSE_FAILED' : 'MIGRATION_LOCK_CLOSE_FAILED',
          committed ? 'Migration committed, but releasing the platform lock reported an error.'
            : 'Migration did not report a commit, and releasing the platform lock reported an error.',
          { committed, cause: closeError });
      }
    }
  }

  return Object.freeze({ preview, commitPreview });
}

return Object.freeze({ createMigrationTransaction });
});
