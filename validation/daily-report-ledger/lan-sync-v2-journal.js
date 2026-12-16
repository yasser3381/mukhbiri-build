(function (root, factory) {
  var core = typeof module === 'object' && module.exports
    ? require('./lan-sync-v2-core')
    : (root && root.MukhbiriLanSyncV2Core);
  if (!core) throw new Error('Load lan-sync-v2-core.js before the LAN sync v2 journal.');
  var api = factory(core);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.MukhbiriLanSyncV2Journal = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (core) {
'use strict';

const { validateOperation, validateEnvelope, MAX_OPERATIONS, MAX_PARENTS } = core;

const FORMAT = 'mukhbiri-lan-operation-journal';
const FORMAT_VERSION = 1;
const DEVICE_RE = /^[A-Za-z0-9_-]{8,120}$/;
const ENTITY_RE = /^[A-Za-z][A-Za-z0-9._-]{0,79}$/;

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  throw error;
}

function own(value, key) {
  return Object.prototype.hasOwnProperty.call(value, key);
}

function validateDeviceId(value) {
  if (typeof value !== 'string' || !DEVICE_RE.test(value)) fail('INVALID_DEVICE_ID', 'A stable device ID is required.');
  return value;
}

function validateDocument(raw, expectedDeviceId) {
  let doc;
  try { doc = JSON.parse(raw); }
  catch (_) { fail('JOURNAL_CORRUPT', 'The operation journal is not valid JSON; it was not replaced.'); }
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) fail('JOURNAL_CORRUPT', 'The journal root must be an object.');
  const keys = Object.keys(doc).sort().join(',');
  if (keys !== 'app,counter,deviceId,digest,format,operations,version'
      || doc.format !== FORMAT || doc.version !== FORMAT_VERSION || doc.app !== 'mukhbiri') {
    fail('JOURNAL_SCHEMA', 'The operation journal schema is unsupported; it was not migrated or replaced.');
  }
  validateDeviceId(doc.deviceId);
  if (doc.deviceId !== expectedDeviceId) fail('DEVICE_ID_MISMATCH', 'The journal belongs to another device; it was not opened.');
  if (!Number.isSafeInteger(doc.counter) || doc.counter < 0
      || !Array.isArray(doc.operations) || doc.operations.length > MAX_OPERATIONS
      || typeof doc.digest !== 'string' || !/^[a-f0-9]{64}$/.test(doc.digest)) {
    fail('JOURNAL_CORRUPT', 'The journal metadata is invalid.');
  }
  const unsigned = { ...doc };
  delete unsigned.digest;
  if (core.digest(unsigned) !== doc.digest) {
    fail('JOURNAL_INTEGRITY', 'The journal integrity check failed; it was not replaced.');
  }
  const ids = new Set();
  const localCounters = new Set();
  let highestLocal = 0;
  for (const operation of doc.operations) {
    validateOperation(operation);
    if (ids.has(operation.opId)) fail('JOURNAL_DUPLICATE', 'The journal contains duplicate operation IDs.');
    ids.add(operation.opId);
    if (operation.deviceId === doc.deviceId) {
      if (localCounters.has(operation.counter)) fail('JOURNAL_DUPLICATE', 'The journal contains duplicate local counters.');
      localCounters.add(operation.counter);
      highestLocal = Math.max(highestLocal, operation.counter);
    }
  }
  if (highestLocal !== doc.counter || localCounters.size !== doc.counter) {
    fail('JOURNAL_COUNTER_GAP', 'The persisted local counter does not match the complete local operation sequence.');
  }
  for (let n = 1; n <= doc.counter; n++) {
    if (!localCounters.has(n)) fail('JOURNAL_COUNTER_GAP', 'A locally-issued operation is missing from the journal.');
  }
  const projection = core.mergeOperations(doc.operations, []);
  if (projection.quarantined.length) {
    fail('JOURNAL_CAUSAL_GRAPH', 'The journal contains missing-parent, cyclic, or cross-entity causal operations.');
  }
  return doc;
}

function makeDocument(deviceId, counter, operations) {
    const unsigned = { format: FORMAT, version: FORMAT_VERSION, app: 'mukhbiri', deviceId, counter, operations };
  return { ...unsigned, digest: core.digest(unsigned) };
}

function entityKey(type, id) {
  return type + '\u0000' + id;
}

function currentHeads(operations) {
  const referenced = new Set();
  const byEntity = new Map();
  for (const operation of operations) {
    const key = entityKey(operation.entityType, operation.entityId);
    if (!byEntity.has(key)) byEntity.set(key, []);
    byEntity.get(key).push(operation);
    for (const parent of operation.parents) referenced.add(parent);
  }
  const heads = new Map();
  for (const [key, rows] of byEntity) {
    heads.set(key, rows.filter(row => !referenced.has(row.opId)).map(row => row.opId).sort());
  }
  return heads;
}

/**
 * storage.read() must return null for a genuinely absent replica journal or its exact UTF-8
 * contents. storage.writeAtomic(text) must durably replace the journal atomically
 * (including fsync/read-back) or throw without claiming success.
 *
 * The journal stores local and accepted remote operations together; its counter tracks
 * only locally-issued operations. Each platform must supply its own protected durable
 * adapter and serialize writers before the journal can be integrated.
 */
function createJournalStore(options) {
  const opts = options || {};
  const deviceId = validateDeviceId(opts.deviceId);
  if (!opts.storage || typeof opts.storage.read !== 'function' || typeof opts.storage.writeAtomic !== 'function') {
    throw new TypeError('A durable read/writeAtomic storage adapter is required.');
  }
  const now = typeof opts.now === 'function' ? opts.now : () => new Date();
  let opened = false;
  let poisoned = false;
  let counter = 0;
  let operations = [];
  let heads = new Map();
  let busy = false;

  function requireOpen() {
    if (poisoned) fail('JOURNAL_POISONED', 'The last durable read-back was uncertain; reopen the journal before writing again.');
    if (!opened) fail('JOURNAL_NOT_OPEN', 'Open the journal before using it.');
  }

  async function open() {
    if (opened) return status();
    if (busy) fail('JOURNAL_BUSY', 'A journal operation is already in progress.');
    busy = true;
    try {
      const raw = await opts.storage.read();
      if (raw !== null && raw !== undefined) {
        if (typeof raw !== 'string') fail('JOURNAL_CORRUPT', 'The storage adapter returned a non-text journal.');
        const doc = validateDocument(raw, deviceId);
        counter = doc.counter;
        operations = doc.operations.map(operation => JSON.parse(JSON.stringify(operation)));
        heads = currentHeads(operations);
      }
      poisoned = false;
      opened = true;
      return status();
    } finally { busy = false; }
  }

  
  async function reload() {
    if (busy) fail('JOURNAL_BUSY', 'A journal operation is already in progress.');
    opened = false;
    poisoned = false;
    counter = 0;
    operations = [];
    heads = new Map();
    return open();
  }

  async function appendBatch(changes) {
    requireOpen();
    if (busy) fail('JOURNAL_BUSY', 'A journal write is already in progress.');
    if (!Array.isArray(changes) || changes.length < 1 || changes.length > 1000) {
      fail('INVALID_BATCH', 'A batch must contain between 1 and 1000 record changes.');
    }
    if (operations.length + changes.length > MAX_OPERATIONS) fail('OPERATION_LIMIT', 'The operation journal reached its configured limit.');
    busy = true;
    try {
      let nextCounter = counter;
      const nextOperations = operations.slice();
      const nextHeads = new Map(Array.from(heads.entries()).map(([key, value]) => [key, value.slice()]));
      const created = [];
      for (const change of changes) {
        if (!change || typeof change !== 'object' || Array.isArray(change)
            || !ENTITY_RE.test(String(change.entityType || ''))
            || typeof change.entityId !== 'string' || !change.entityId.length || change.entityId.length > 240
            || (change.action !== 'upsert' && change.action !== 'delete')) {
          fail('INVALID_CHANGE', 'Each change requires a valid entity type, entity ID, and upsert/delete action.');
        }
        if (change.action === 'upsert' && (!change.record || typeof change.record !== 'object' || Array.isArray(change.record))) {
          fail('INVALID_CHANGE', 'An upsert must include a record object.');
        }
        if (change.action === 'delete' && own(change, 'record')) fail('INVALID_CHANGE', 'A delete must be represented by a tombstone without a record.');
        const key = entityKey(change.entityType, change.entityId);
        const current = (nextHeads.get(key) || []).slice().sort();
        if (current.length > 1 && change.resolveConflict !== true) {
          fail('ENTITY_CONFLICT_PENDING', 'An explicit resolution is required for concurrent entity heads.');
        }
        if (current.length <= 1 && change.resolveConflict === true) {
          fail('NO_ENTITY_CONFLICT', 'A resolution flag requires an entity with multiple current heads.');
        }
        if (change.parents !== undefined && !Array.isArray(change.parents)) {
          fail('INVALID_CHANGE', 'Explicit parents must be an array.');
        }
        const parents = change.parents === undefined ? current : change.parents.slice().sort();
        if (parents.length > MAX_PARENTS || new Set(parents).size !== parents.length
            || parents.join('\\u0000') !== current.join('\\u0000')) {
          fail('STALE_PARENTS', 'Operation parents must reference every current head of this entity.');
        }
        nextCounter += 1;
        if (!Number.isSafeInteger(nextCounter)) fail('COUNTER_EXHAUSTED', 'The device operation counter is exhausted.');
        const timestamp = now();
        const createdAt = timestamp instanceof Date ? timestamp.toISOString() : new Date(timestamp).toISOString();
        const operation = {
          transactionId: 'tx_' + core.digest({ deviceId, counter: counter + 1 }).slice(0, 32),
          transactionIndex: created.length,
          transactionSize: changes.length,
          opId: deviceId + ':' + nextCounter,
          deviceId,
          counter: nextCounter,
          entityType: change.entityType,
          entityId: change.entityId,
          parents,
          action: change.action,
          createdAt
        };
        if (change.action === 'upsert') operation.record = JSON.parse(JSON.stringify(change.record));
        validateOperation(operation);
        nextOperations.push(operation);
        nextHeads.set(key, [operation.opId]);
        created.push(operation);
      }
      const merged = core.mergeOperations(nextOperations, []);
      if (merged.quarantined.length) fail('JOURNAL_CAUSAL_GRAPH', 'The proposed batch does not form a complete causal operation graph.');
      const serialized = JSON.stringify(makeDocument(deviceId, nextCounter, merged.operations));
      // Persist before publishing the new counter or operations in memory.
      await opts.storage.writeAtomic(serialized);
      let persisted;
      try { persisted = await opts.storage.read(); }
      catch (_) { poisoned = true; opened = false; fail('JOURNAL_READBACK', 'The durable journal was written but its read-back could not be verified; reopen before retrying.'); }
      if (persisted !== serialized) { poisoned = true; opened = false; fail('JOURNAL_READBACK', 'The durable journal did not match the committed bytes; reopen before retrying.'); }
      counter = nextCounter;
      operations = merged.operations;
      heads = currentHeads(operations);
      return created.map(operation => JSON.parse(JSON.stringify(operation)));
    } finally {
      busy = false;
    }
  }

  function getOperations() {
    requireOpen();
    return operations.map(operation => JSON.parse(JSON.stringify(operation)));
  }

  function getHeads() {
    requireOpen();
    return Array.from(heads.entries()).map(([key, ids]) => {
      const split = key.indexOf('\u0000');
      return { entityType: key.slice(0, split), entityId: key.slice(split + 1), headIds: ids.slice() };
    });
  }

  async function importEnvelope(envelope) {
    requireOpen();
    if (busy) fail('JOURNAL_BUSY', 'A journal write is already in progress.');
    validateEnvelope(envelope);
    if (!envelope.integrity || envelope.integrity.algorithm !== 'SHA-256') {
      fail('ENVELOPE_INTEGRITY_REQUIRED', 'Incoming envelopes must include SHA-256 integrity metadata.');
    }
    if (own(envelope, 'snapshot')) fail('SNAPSHOT_IMPORT_UNSUPPORTED', 'Snapshot import is disabled until a lossless migration path exists.');
    if (own(envelope, 'checkpoint')) fail('CHECKPOINT_UNSUPPORTED', 'Checkpoint compaction is not enabled.');
    busy = true;
    try {
      const merged = core.mergeOperations(operations, envelope.operations);
      if (merged.quarantined.length) fail('REMOTE_OPERATION_QUARANTINED', 'Incoming operations have missing parents or invalid causal links.');
      const nextOperations = merged.operations;
      const nextCounter = nextOperations.reduce((max, operation) =>
        operation.deviceId === deviceId ? Math.max(max, operation.counter) : max, counter);
      const serialized = JSON.stringify(makeDocument(deviceId, nextCounter, nextOperations));
      validateDocument(serialized, deviceId);
      const added = nextOperations.length - operations.length;
      if (added > 0) {
        await opts.storage.writeAtomic(serialized);
        let persisted;
        try { persisted = await opts.storage.read(); }
        catch (_) { poisoned = true; opened = false; fail('JOURNAL_READBACK', 'The imported journal was written but its read-back could not be verified; reopen before retrying.'); }
        if (persisted !== serialized) { poisoned = true; opened = false; fail('JOURNAL_READBACK', 'The imported journal did not match the committed bytes; reopen before retrying.'); }
        counter = nextCounter;
        operations = nextOperations;
        heads = currentHeads(operations);
      }
      return { added, projection: merged, digest: merged.digest };
    } finally {
      busy = false;
    }
  }

  function exportEnvelope() {
    requireOpen();
    const timestamp = now();
    const updatedAt = (timestamp instanceof Date ? timestamp : new Date(timestamp)).toISOString();
    return core.createEnvelope({
      schemaVersion: 1,
      deviceId,
      updatedAt,
      operations
    });
  }

  function getProjection() {
    requireOpen();
    return core.mergeOperations(operations, []);
  }

  async function resolveConflict(change) {
    if (!change || typeof change !== 'object' || Array.isArray(change)) fail('INVALID_CHANGE', 'Resolution change must be an object.');
    return (await appendBatch([Object.assign({}, change, { resolveConflict: true })]))[0];
  }

  async function resolveConflicts(changes) {
    if (!Array.isArray(changes) || changes.length < 1 || changes.length > 1000) {
      fail('INVALID_BATCH', 'A conflict-resolution batch must contain between 1 and 1000 changes.');
    }
    const seen = new Set();
    for (const change of changes) {
      if (!change || typeof change !== 'object' || Array.isArray(change)
          || !ENTITY_RE.test(String(change.entityType || ''))
          || typeof change.entityId !== 'string' || !change.entityId.length) {
        fail('INVALID_CHANGE', 'Each conflict resolution requires a valid entity type and entity ID.');
      }
      const key = entityKey(change.entityType, change.entityId);
      if (seen.has(key)) fail('DUPLICATE_RESOLUTION_ENTITY', 'A conflict-resolution batch may resolve each entity only once.');
      seen.add(key);
      if ((heads.get(key) || []).length < 2) {
        fail('NO_ENTITY_CONFLICT', 'Every entity in a conflict-resolution batch must have multiple current heads.');
      }
    }
    return appendBatch(changes.map(change => Object.assign({}, change, { resolveConflict: true })));
  }

  function status() {
    const projection = opened ? core.mergeOperations(operations, []) : null;
    return { opened, poisoned, deviceId, counter, operationCount: operations.length, conflictCount: projection ? projection.conflicts.length : 0 };
  }

  return Object.freeze({ open, reload, appendBatch, importEnvelope, exportEnvelope, resolveConflict, resolveConflicts, getOperations, getHeads, getProjection, status });
}

return Object.freeze({ FORMAT, FORMAT_VERSION, createJournalStore, validateDocument });
});
