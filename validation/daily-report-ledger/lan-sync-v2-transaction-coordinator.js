(function (root, factory) {
  var core = typeof module === 'object' && module.exports
    ? require('./lan-sync-v2-core')
    : (root && root.MukhbiriLanSyncV2Core);
  var adapter = typeof module === 'object' && module.exports
    ? require('./lan-sync-v2-state-adapter')
    : (root && root.MukhbiriLanSyncStateAdapter);
  if (!core || !adapter) throw new Error('Load LAN sync v2 core and state adapter before the transaction coordinator.');
  var api = factory(core, adapter);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.MukhbiriLanSyncTransactionCoordinator = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function (core, adapter) {
'use strict';

const FORMAT = 'mukhbiri-lan-sync-state-snapshot';
const VERSION = 1;
const ENVELOPE_KEYS = 'digest,format,generation,journalCounter,operationCount,projectionDigest,state,stateDigest,version';

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  throw error;
}

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function parseJson(raw, code, message) {
  try { return JSON.parse(raw); }
  catch (_) { fail(code, message); }
}

function validateEnvelope(value) {
  if (!isPlainObject(value) || Object.keys(value).sort().join(',') !== ENVELOPE_KEYS
      || value.format !== FORMAT || value.version !== VERSION) {
    fail('SNAPSHOT_SCHEMA', 'The coordinated snapshot schema is unsupported.');
  }
  if (!Number.isSafeInteger(value.generation) || value.generation < 1
      || !Number.isSafeInteger(value.operationCount) || value.operationCount < 0
      || !Number.isSafeInteger(value.journalCounter) || value.journalCounter < 0
      || typeof value.projectionDigest !== 'string' || !/^[a-f0-9]{64}$/.test(value.projectionDigest)
      || typeof value.stateDigest !== 'string' || !/^[a-f0-9]{64}$/.test(value.stateDigest)
      || typeof value.digest !== 'string' || !/^[a-f0-9]{64}$/.test(value.digest)
      || !isPlainObject(value.state)) {
    fail('SNAPSHOT_CORRUPT', 'The coordinated snapshot metadata is invalid.');
  }
  if (core.digest(value.state) !== value.stateDigest) {
    fail('SNAPSHOT_INTEGRITY', 'The snapshot state digest does not match its contents.');
  }
  const unsigned = Object.assign({}, value);
  delete unsigned.digest;
  if (core.digest(unsigned) !== value.digest) {
    fail('SNAPSHOT_INTEGRITY', 'The snapshot envelope digest does not match its contents.');
  }
  // Validate the complete supported-state shape before allowing replay or migration.
  adapter.diffSupportedState(null, value.state);
  return value;
}

function createTransactionCoordinator(options) {
  const opts = options || {};
  if (!opts.journal || typeof opts.journal.open !== 'function'
      || typeof opts.journal.appendBatch !== 'function'
      || typeof opts.journal.getProjection !== 'function'
      || typeof opts.journal.status !== 'function') {
    throw new TypeError('A durable journal store is required.');
  }
  if (!opts.snapshotStorage || typeof opts.snapshotStorage.read !== 'function'
      || typeof opts.snapshotStorage.writeAtomic !== 'function') {
    throw new TypeError('A durable snapshot read/writeAtomic adapter is required.');
  }
  if (!isPlainObject(opts.emptyState)) throw new TypeError('A complete emptyState object is required.');
  adapter.diffSupportedState(null, opts.emptyState);

  const journal = opts.journal;
  const storage = opts.snapshotStorage;
  const emptyState = clone(opts.emptyState);
  let opened = false;
  let state = null;
  let generation = 0;
  let projectionDigest = null;
  let operationCount = 0;
  let tail = Promise.resolve();

  function enqueue(task) {
    const result = tail.then(task);
    tail = result.catch(function () {});
    return result;
  }

  function currentProjection() {
    const projection = journal.getProjection();
    if (projection.conflicts.length) fail('PROJECTION_CONFLICT', 'Journal conflicts must be resolved before application state can be opened.');
    if (projection.quarantined.length) fail('PROJECTION_QUARANTINED', 'Quarantined journal operations prevent safe recovery.');
    return projection;
  }

  function makeEnvelope(nextState, nextGeneration, projection) {
    const status = journal.status();
    const unsigned = {
      format: FORMAT,
      version: VERSION,
      generation: nextGeneration,
      operationCount: projection.operations.length,
      journalCounter: status.counter,
      projectionDigest: projection.digest,
      stateDigest: core.digest(nextState),
      state: clone(nextState)
    };
    return Object.assign({}, unsigned, { digest: core.digest(unsigned) });
  }

  async function persistSnapshot(nextState, nextGeneration, projection) {
    const envelope = makeEnvelope(nextState, nextGeneration, projection);
    const serialized = JSON.stringify(envelope);
    await storage.writeAtomic(serialized);
    let readBack;
    try { readBack = await storage.read(); }
    catch (_) { fail('SNAPSHOT_READBACK', 'The snapshot was written but its durable read-back could not be verified. Reopen before retrying.'); }
    if (readBack !== serialized) fail('SNAPSHOT_READBACK', 'The durable snapshot did not match the committed bytes.');
    const verified = validateEnvelope(parseJson(readBack, 'SNAPSHOT_CORRUPT', 'The durable snapshot is not valid JSON.'));
    if (verified.generation !== nextGeneration
        || verified.operationCount !== projection.operations.length
        || verified.projectionDigest !== projection.digest
        || verified.stateDigest !== core.digest(nextState)) {
      fail('SNAPSHOT_READBACK', 'The durable snapshot metadata differs from the committed transaction.');
    }
    generation = nextGeneration;
    projectionDigest = projection.digest;
    operationCount = projection.operations.length;
    state = clone(nextState);
    return envelope;
  }

  async function openInternal() {
    if (opened) return status();
    await journal.open();
    const journalStatus = journal.status();
    let baseState;
    let priorGeneration = 0;
    let priorEnvelope = null;
    let raw;
    try { raw = await storage.read(); }
    catch (_) { fail('SNAPSHOT_READ', 'The durable application snapshot could not be read.'); }

    if (raw === null || raw === undefined) {
      if (journalStatus.operationCount > 0) {
        fail('SNAPSHOT_MISSING_WITH_JOURNAL', 'The journal contains committed operations but the full snapshot is missing; unsupported application data cannot be reconstructed safely.');
      }
      baseState = clone(emptyState);
    } else {
      if (typeof raw !== 'string') fail('SNAPSHOT_CORRUPT', 'The snapshot storage returned a non-text value.');
      const parsed = parseJson(raw, 'SNAPSHOT_CORRUPT', 'The application snapshot is not valid JSON.');
      if (!isPlainObject(parsed)) fail('SNAPSHOT_CORRUPT', 'The application snapshot root must be an object.');
      if (Object.prototype.hasOwnProperty.call(parsed, 'format')) {
        priorEnvelope = validateEnvelope(parsed);
        priorGeneration = priorEnvelope.generation;
        baseState = clone(priorEnvelope.state);
        if (priorEnvelope.operationCount > journalStatus.operationCount
            || priorEnvelope.journalCounter > journalStatus.counter) {
          fail('SNAPSHOT_AHEAD_OF_JOURNAL', 'The snapshot claims journal commits that are missing from the durable journal.');
        }
      } else {
        baseState = clone(parsed);
        // Legacy snapshots are migration inputs only, never trusted as coordinated commits.
        adapter.diffSupportedState(null, baseState);
      }
    }

    let projection = currentProjection();
    if (!priorEnvelope && journalStatus.operationCount === 0 && raw !== null && raw !== undefined) {
      const initialChanges = adapter.diffSupportedState(null, baseState);
      if (initialChanges.length) await journal.appendBatch(initialChanges);
      projection = currentProjection();
    } else if (priorEnvelope && journalStatus.operationCount === 0
        && adapter.diffSupportedState(null, baseState).length > 0) {
      fail('SNAPSHOT_JOURNAL_MISMATCH', 'The snapshot contains supported records but the journal has no corresponding committed operations.');
    }

    const recovered = adapter.applyJournalProjection(baseState, projection);
    const needsWrite = !priorEnvelope
      || priorEnvelope.operationCount !== projection.operations.length
      || priorEnvelope.journalCounter !== journal.status().counter
      || priorEnvelope.projectionDigest !== projection.digest
      || core.digest(priorEnvelope.state) !== core.digest(recovered);
    state = clone(recovered);
    generation = priorGeneration;
    projectionDigest = projection.digest;
    operationCount = projection.operations.length;
    if (needsWrite) await persistSnapshot(recovered, priorGeneration + 1, projection);
    opened = true;
    return status();
  }

  
  async function refreshJournalInternal() {
    if (typeof journal.reload !== 'function') {
      fail('JOURNAL_RELOAD_UNSUPPORTED', 'The journal adapter cannot reload durable state under the transaction lock.');
    }
    opened = false;
    state = null;
    generation = 0;
    projectionDigest = null;
    operationCount = 0;
    return journal.reload();
  }

  async function refreshInternal() {
    await refreshJournalInternal();
    return openInternal();
  }

  async function loadInternal() {
    await openInternal();
    return JSON.stringify(state);
  }

  async function saveInternal(text) {
    await openInternal();
    if (typeof text !== 'string') fail('INVALID_STATE_TEXT', 'Application state must be supplied as JSON text.');
    const requested = parseJson(text, 'INVALID_STATE_TEXT', 'Application state is not valid JSON.');
    if (!isPlainObject(requested)) fail('INVALID_STATE', 'Application state root must be an object.');
    adapter.diffSupportedState(null, requested);

    const changes = adapter.diffSupportedState(state, requested);
    if (changes.length) await journal.appendBatch(changes);
    const projection = currentProjection();
    const effectiveState = adapter.applyJournalProjection(requested, projection);

    // Journal append is already committed here. Keep memory aligned with it even if
    // snapshot replacement fails, so an in-process retry cannot append the same changes.
    state = clone(effectiveState);
    projectionDigest = projection.digest;
    operationCount = projection.operations.length;
    await persistSnapshot(effectiveState, generation + 1, projection);
    return {
      ok: true,
      text: JSON.stringify(state),
      generation,
      projectionDigest
    };
  }

  async function resolveConflictsInternal(changes) {
    if (!Array.isArray(changes) || changes.length < 1 || changes.length > 1000) {
      fail('INVALID_RESOLUTION_BATCH', 'A conflict-resolution batch must contain between 1 and 1000 changes.');
    }
    await journal.open();
    if (journal.status().poisoned) fail('JOURNAL_POISONED', 'The journal must be recovered before resolving conflicts.');
    let resolved;
    try {
      resolved = await journal.resolveConflicts(changes);
    } catch (error) {
      if (error && (error.code === 'JOURNAL_READBACK' || error.code === 'JOURNAL_POISONED')) {
        opened = false;
        state = null;
      }
      throw error;
    }

    const projection = journal.getProjection();
    if (projection.conflicts.length || projection.quarantined.length) {
      opened = false;
      state = null;
      return {
        ok: false,
        operations: clone(resolved),
        conflicts: clone(projection.conflicts),
        quarantined: clone(projection.quarantined),
        reason: projection.conflicts.length ? 'CONFLICTS_REMAIN' : 'QUARANTINED_OPERATIONS'
      };
    }

    let raw;
    try { raw = await storage.read(); }
    catch (_) { opened = false; state = null; fail('SNAPSHOT_READ', 'The base snapshot could not be read while resolving conflicts.'); }
    if (typeof raw !== 'string') {
      opened = false;
      state = null;
      fail('SNAPSHOT_MISSING', 'A verified base snapshot is required to apply conflict resolutions.');
    }
    const parsed = parseJson(raw, 'SNAPSHOT_CORRUPT', 'The base snapshot is not valid JSON.');
    if (!isPlainObject(parsed)) {
      opened = false;
      state = null;
      fail('SNAPSHOT_CORRUPT', 'The base snapshot root must be an object.');
    }
    let baseState;
    if (Object.prototype.hasOwnProperty.call(parsed, 'format')) {
      const prior = validateEnvelope(parsed);
      const journalStatus = journal.status();
      if (prior.operationCount > journalStatus.operationCount || prior.journalCounter > journalStatus.counter) {
        opened = false;
        state = null;
        fail('SNAPSHOT_AHEAD_OF_JOURNAL', 'The base snapshot claims commits that are missing from the durable journal.');
      }
      generation = prior.generation;
      baseState = clone(prior.state);
    } else {
      baseState = clone(parsed);
    }
    adapter.diffSupportedState(null, baseState);
    const nextState = adapter.applyJournalProjection(baseState, projection);
    try {
      await persistSnapshot(nextState, generation + 1, projection);
    } catch (error) {
      opened = false;
      state = null;
      throw error;
    }
    opened = true;
    return {
      ok: true,
      operations: clone(resolved),
      generation,
      operationCount,
      projectionDigest,
      conflicts: [],
      quarantined: []
    };
  }

  async function resolveConflictInternal(change) {
    const result = await resolveConflictsInternal([change]);
    if (!result.ok) return Object.assign({}, result, { operation: result.operations[0] });
    return {
      ok: true,
      operation: result.operations[0],
      generation: result.generation,
      operationCount: result.operationCount,
      projectionDigest: result.projectionDigest,
      conflicts: [],
      quarantined: []
    };
  }

  async function exportEnvelopeInternal() {
    await openInternal();
    return journal.exportEnvelope();
  }

  function validateIncomingEnvelope(envelope) {
    // Reject malformed or unsupported remote input before opening a fresh replica.
    // openInternal may persist the initial empty snapshot; invalid input must not
    // cause that durable write as a side effect.
    core.validateEnvelope(envelope);
    if (!envelope.integrity || envelope.integrity.algorithm !== 'SHA-256') {
      fail('ENVELOPE_INTEGRITY_REQUIRED', 'Incoming envelopes must include SHA-256 integrity metadata.');
    }
    if (Object.prototype.hasOwnProperty.call(envelope, 'snapshot')) {
      fail('SNAPSHOT_IMPORT_UNSUPPORTED', 'Snapshot import is disabled until a lossless migration path exists.');
    }
    if (Object.prototype.hasOwnProperty.call(envelope, 'checkpoint')) {
      fail('CHECKPOINT_UNSUPPORTED', 'Checkpoint compaction is not enabled.');
    }
  }

  async function importEnvelopeInternal(envelope) {
    validateIncomingEnvelope(envelope);
    await openInternal();
    let imported;
    try {
      imported = await journal.importEnvelope(envelope);
    } catch (error) {
      if (error && (error.code === 'JOURNAL_READBACK' || error.code === 'JOURNAL_POISONED')) {
        // The journal commit may have happened; never keep serving the pre-import state.
        opened = false;
        state = null;
      }
      throw error;
    }
    if (imported.projection.conflicts.length || imported.projection.quarantined.length) {
      opened = false;
      state = null;
      operationCount = imported.projection.operations.length;
      projectionDigest = imported.digest;
      return {
        ok: false,
        added: imported.added,
        conflicts: clone(imported.projection.conflicts),
        quarantined: clone(imported.projection.quarantined),
        projectionDigest: imported.digest,
        reason: imported.projection.conflicts.length ? 'CONFLICTS_REQUIRE_RESOLUTION' : 'QUARANTINED_OPERATIONS'
      };
    }
    if (imported.added === 0) {
      return {
        ok: true,
        added: 0,
        generation,
        operationCount,
        projectionDigest,
        conflicts: [],
        quarantined: []
      };
    }
    const projection = currentProjection();
    const nextState = adapter.applyJournalProjection(state, projection);
    try {
      await persistSnapshot(nextState, generation + 1, projection);
    } catch (error) {
      // The journal commit is durable. Force a replay/read-back on the next call.
      opened = false;
      state = null;
      throw error;
    }
    return {
      ok: true,
      added: imported.added,
      generation,
      operationCount,
      projectionDigest,
      conflicts: [],
      quarantined: []
    };
  }

  async function commitMigrationInternal(input) {
    if (!input || !Number.isSafeInteger(input.expectedGeneration) || input.expectedGeneration < 0
        || !Number.isSafeInteger(input.fence) || input.fence < 1
        || typeof input.operationId !== 'string' || !/^[a-f0-9]{32}$/.test(input.operationId)
        || typeof input.sourceText !== 'string' || typeof input.nextText !== 'string'
        || typeof input.sourceSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(input.sourceSha256)
        || !input.lockContext || typeof input.lockContext.assertCurrent !== 'function') {
      fail('MIGRATION_COMMIT_INPUT_INVALID', 'A fenced migration commit requires the exact source, generation, operation, and held lock.');
    }
    await openInternal();
    await input.lockContext.assertCurrent();
    if (generation !== input.expectedGeneration) return { status: 'STALE_GENERATION', generation };
    if (JSON.stringify(state) !== input.sourceText) return { status: 'STALE_GENERATION', generation };
    if (core.digest(input.sourceText) !== input.sourceSha256) {
      fail('MIGRATION_SOURCE_DIGEST_MISMATCH', 'The migration source digest does not match the exact current snapshot.');
    }
    const saved = await saveInternal(input.nextText);
    try {
      await input.lockContext.assertCurrent();
    } catch (error) {
      error.migrationCommitted = true;
      error.generation = saved.generation;
      throw error;
    }
    return {
      status: 'COMMITTED', operationId: input.operationId,
      sourceSha256: input.sourceSha256, backupSha256: input.backupSha256,
      fence: input.fence, generation: saved.generation
    };
  }

  function commitMigration(input) {
    return enqueue(function () { return commitMigrationInternal(input); });
  }

  function status() {
    return {
      opened,
      generation,
      operationCount,
      projectionDigest,
      journal: journal.status()
    };
  }

  return Object.freeze({
    open: function () { return enqueue(openInternal); },
    refresh: function () { return enqueue(refreshInternal); },
    refreshJournal: function () { return enqueue(refreshJournalInternal); },
    load: function () { return enqueue(loadInternal); },
    save: function (text) { return enqueue(function () { return saveInternal(text); }); },
    exportEnvelope: function () { return enqueue(exportEnvelopeInternal); },
    resolveConflict: function (change) { return enqueue(function () { return resolveConflictInternal(change); }); },
    resolveConflicts: function (changes) { return enqueue(function () { return resolveConflictsInternal(changes); }); },
    importEnvelope: function (envelope) { return enqueue(function () { return importEnvelopeInternal(envelope); }); },
    commitMigration: commitMigration,
    status
  });
}

return Object.freeze({ FORMAT, VERSION, createTransactionCoordinator, validateEnvelope });
});
