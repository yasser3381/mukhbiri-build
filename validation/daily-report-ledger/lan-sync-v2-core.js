var lanSyncGlobalRoot = typeof globalThis !== 'undefined' ? globalThis
  : (typeof window !== 'undefined' ? window : this);

const sha256 = typeof module === 'object' && module.exports
  ? require('./lan-sync-sha256')
  : (lanSyncGlobalRoot && lanSyncGlobalRoot.MukhbiriSha256);
if (!sha256 || typeof sha256.digest !== 'function') {
  throw new Error('Load lan-sync-sha256.js before the LAN sync v2 core.');
}

const VERSION = 2;
const APP_ID = 'mukhbiri';
const MAX_OPERATIONS = 100000;
const MAX_PARENTS = 64;
const MAX_RECORD_BYTES = 1024 * 1024;

function isPlainObject(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function canonicalize(value) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError('non-finite number in sync data');
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return '[' + value.map(canonicalize).join(',') + ']';
  if (!isPlainObject(value)) throw new TypeError('sync data must contain only JSON values');
  return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonicalize(value[key])).join(',') + '}';
}

function digest(value) {
  return sha256.digest(typeof value === 'string' ? value : canonicalize(value));
}

function fail(code, message) {
  const error = new Error(message);
  error.code = code;
  throw error;
}

function validId(value, min, max) {
  return typeof value === 'string' && value.length >= min && value.length <= max
    && /^[A-Za-z0-9_-]+$/.test(value);
}

function validDate(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value)
    && Number.isFinite(Date.parse(value));
}

function validateOperation(operation) {
  if (!isPlainObject(operation)) fail('INVALID_OPERATION', 'operation must be an object');
  const allowed = ['opId', 'deviceId', 'counter', 'entityType', 'entityId', 'parents', 'action', 'record', 'createdAt', 'transactionId', 'transactionIndex', 'transactionSize'];
  if (Object.keys(operation).some(key => !allowed.includes(key))) fail('INVALID_OPERATION', 'operation has unknown top-level fields');
  if (!validId(operation.deviceId, 8, 120)) fail('INVALID_OPERATION', 'invalid deviceId');
  if (!Number.isSafeInteger(operation.counter) || operation.counter < 1) fail('INVALID_OPERATION', 'counter must be a positive safe integer');
  if (operation.opId !== operation.deviceId + ':' + operation.counter || operation.opId.length > 180) {
    fail('INVALID_OPERATION', 'opId must equal deviceId:counter');
  }
  if (typeof operation.entityType !== 'string' || !/^[A-Za-z][A-Za-z0-9._-]{0,79}$/.test(operation.entityType)) {
    fail('INVALID_OPERATION', 'invalid entityType');
  }
  if (typeof operation.entityId !== 'string' || operation.entityId.length < 1 || operation.entityId.length > 240) {
    fail('INVALID_OPERATION', 'invalid entityId');
  }
  if (!Array.isArray(operation.parents) || operation.parents.length > MAX_PARENTS
      || operation.parents.some(parent => typeof parent !== 'string' || parent.length < 3 || parent.length > 180)
      || new Set(operation.parents).size !== operation.parents.length) {
    fail('INVALID_OPERATION', 'parents must be a unique bounded array');
  }
  if (operation.parents.includes(operation.opId)) fail('INVALID_OPERATION', 'an operation cannot be its own parent');
  for (const parent of operation.parents) {
    const split = parent.lastIndexOf(':');
    if (split <= 0 || !/^[A-Za-z0-9_-]{8,120}$/.test(parent.slice(0, split)) || !/^[1-9]\d*$/.test(parent.slice(split + 1))) {
      fail('INVALID_OPERATION', 'invalid parent operation ID');
    }
    if (parent.slice(0, split) === operation.deviceId && Number(parent.slice(split + 1)) >= operation.counter) {
      fail('INVALID_OPERATION', 'same-device parent counter must be lower than child counter');
    }
  }
  if (operation.action !== 'upsert' && operation.action !== 'delete') fail('INVALID_OPERATION', 'action must be upsert or delete');
  if (operation.action === 'upsert') {
    if (!isPlainObject(operation.record)) fail('INVALID_OPERATION', 'upsert requires a record object');
    const bytes = sha256.byteLength(canonicalize(operation.record));
    if (bytes > MAX_RECORD_BYTES) fail('INVALID_OPERATION', 'record exceeds size limit');
  } else if (Object.prototype.hasOwnProperty.call(operation, 'record')) {
    fail('INVALID_OPERATION', 'delete operation must not contain a record');
  }
  if (!validDate(operation.createdAt)) fail('INVALID_OPERATION', 'createdAt must be an ISO UTC timestamp');
  return true;
}

function validateTransactionGroups(operations) {
  const groups = new Map();
  for (const operation of operations) {
    const hasId = Object.prototype.hasOwnProperty.call(operation, 'transactionId');
    const hasIndex = Object.prototype.hasOwnProperty.call(operation, 'transactionIndex');
    const hasSize = Object.prototype.hasOwnProperty.call(operation, 'transactionSize');
    if (!hasId && !hasIndex && !hasSize) continue; // Legacy v2 operation: standalone transaction.
    if (!(hasId && hasIndex && hasSize)
        || !validId(operation.transactionId, 8, 120)
        || !Number.isSafeInteger(operation.transactionIndex)
        || !Number.isSafeInteger(operation.transactionSize)
        || operation.transactionSize < 1 || operation.transactionSize > 1000
        || operation.transactionIndex < 0 || operation.transactionIndex >= operation.transactionSize
        || !Number.isSafeInteger(operation.counter) || operation.counter <= operation.transactionIndex
        || operation.transactionId !== 'tx_' + digest({
          deviceId: operation.deviceId,
          counter: operation.counter - operation.transactionIndex
        }).slice(0, 32)) {
      fail('INVALID_TRANSACTION_GROUP', 'transaction metadata is incomplete or invalid');
    }
    if (!groups.has(operation.transactionId)) groups.set(operation.transactionId, []);
    groups.get(operation.transactionId).push(operation);
  }
  for (const [transactionId, members] of groups) {
    const size = members[0].transactionSize;
    if (members.length !== size) fail('INCOMPLETE_TRANSACTION_GROUP', 'transaction group is incomplete: ' + transactionId);
    const byIndex = new Array(size);
    for (const member of members) {
      if (member.transactionId !== transactionId || member.transactionSize !== size
          || member.deviceId !== members[0].deviceId || byIndex[member.transactionIndex]) {
        fail('INVALID_TRANSACTION_GROUP', 'transaction group has duplicate or inconsistent members');
      }
      byIndex[member.transactionIndex] = member;
    }
    for (let index = 0; index < size; index++) {
      if (!byIndex[index]) fail('INCOMPLETE_TRANSACTION_GROUP', 'transaction group has a missing member');
      if (index > 0 && byIndex[index].counter !== byIndex[index - 1].counter + 1) {
        fail('INVALID_TRANSACTION_GROUP', 'transaction group counters must be contiguous and ordered');
      }
    }
  }
  return true;
}

function validateEnvelope(envelope) {
  if (!isPlainObject(envelope)) fail('INVALID_ENVELOPE', 'envelope must be an object');
  const allowed = ['v', 'app', 'schemaVersion', 'deviceId', 'updatedAt', 'operations', 'snapshot', 'checkpoint', 'integrity'];
  if (Object.keys(envelope).some(key => !allowed.includes(key))) fail('INVALID_ENVELOPE', 'envelope has unknown fields');
  if (envelope.v !== VERSION || envelope.app !== APP_ID) fail('INVALID_ENVELOPE', 'unsupported sync envelope version or app');
  if (!Number.isSafeInteger(envelope.schemaVersion) || envelope.schemaVersion < 1) fail('INVALID_ENVELOPE', 'invalid schemaVersion');
  if (!validId(envelope.deviceId, 8, 120) || !validDate(envelope.updatedAt)) fail('INVALID_ENVELOPE', 'invalid envelope identity or timestamp');
  if (!Array.isArray(envelope.operations) || envelope.operations.length > MAX_OPERATIONS) fail('INVALID_ENVELOPE', 'invalid operation collection');
  const seen = new Set();
  envelope.operations.forEach(operation => {
    validateOperation(operation);
    if (seen.has(operation.opId)) fail('DUPLICATE_OPERATION', 'an envelope cannot repeat an opId');
    seen.add(operation.opId);
  });
  validateTransactionGroups(envelope.operations);
  if (Object.prototype.hasOwnProperty.call(envelope, 'snapshot') && !isPlainObject(envelope.snapshot)) fail('INVALID_ENVELOPE', 'snapshot must be an object');
  if (Object.prototype.hasOwnProperty.call(envelope, 'checkpoint')) fail('CHECKPOINT_UNSUPPORTED', 'checkpoint compaction is not enabled in this runtime');
  if (Object.prototype.hasOwnProperty.call(envelope, 'integrity')) {
    const integrity = envelope.integrity;
    if (!isPlainObject(integrity) || Object.keys(integrity).sort().join(',') !== 'algorithm,digest'
        || integrity.algorithm !== 'SHA-256' || !/^[a-f0-9]{64}$/.test(integrity.digest)) {
      fail('INVALID_ENVELOPE', 'invalid integrity metadata');
    }
    const copy = { ...envelope };
    delete copy.integrity;
    if (digest(copy) !== integrity.digest) fail('INTEGRITY_MISMATCH', 'envelope integrity check failed');
  }
  return true;
}

function sealEnvelope(envelope) {
  const copy = { ...envelope };
  delete copy.integrity;
  copy.integrity = { algorithm: 'SHA-256', digest: digest(copy) };
  return copy;
}

function entityKey(operation) {
  return operation.entityType + '\u0000' + operation.entityId;
}

function mergeOperations(localOperations, remoteOperations) {
  if (!Array.isArray(localOperations) || !Array.isArray(remoteOperations)) {
    fail('INVALID_OPERATION_SET', 'local and remote operations must be arrays');
  }
  if (localOperations.length + remoteOperations.length > MAX_OPERATIONS * 2) {
    fail('OPERATION_LIMIT', 'combined operation count exceeds limit');
  }

  const all = new Map();
  const combined = localOperations.concat(remoteOperations);
  for (const operation of combined) {
    validateOperation(operation);
    const encoded = canonicalize(operation);
    const previous = all.get(operation.opId);
    if (previous && previous.encoded !== encoded) {
      fail('OP_ID_COLLISION', 'same opId was received with different content: ' + operation.opId);
    }
    if (!previous) all.set(operation.opId, { operation: JSON.parse(encoded), encoded });
    if (all.size > MAX_OPERATIONS) fail('OPERATION_LIMIT', 'merged unique operation count exceeds limit');
  }

  validateTransactionGroups(Array.from(all.values(), item => item.operation));

  const accepted = new Map();
  const quarantined = new Map();
  let progress = true;
  while (progress) {
    progress = false;
    for (const [id, item] of all) {
      if (accepted.has(id) || quarantined.has(id)) continue;
      const op = item.operation;
      let waiting = false;
      let invalid = null;
      for (const parentId of op.parents) {
        const parent = all.get(parentId);
        if (!parent) { waiting = true; continue; }
        const parentOp = parent.operation;
        if (entityKey(parentOp) !== entityKey(op)) {
          invalid = 'parent-entity-mismatch';
          break;
        }
        if (!accepted.has(parentId)) waiting = true;
      }
      if (invalid) {
        quarantined.set(id, { operation: op, reason: invalid });
        progress = true;
      } else if (!waiting) {
        accepted.set(id, op);
        progress = true;
      }
    }
  }

  for (const [id, item] of all) {
    if (accepted.has(id) || quarantined.has(id)) continue;
    const hasAbsentParent = item.operation.parents.some(parentId => !all.has(parentId));
    quarantined.set(id, { operation: item.operation, reason: hasAbsentParent ? 'missing-parent' : 'unresolved-parent-or-cycle' });
  }

  const referenced = new Set();
  const byEntity = new Map();
  for (const [id, operation] of accepted) {
    for (const parent of operation.parents) referenced.add(parent);
    const key = entityKey(operation);
    if (!byEntity.has(key)) byEntity.set(key, []);
    byEntity.get(key).push(operation);
  }

  const entities = [];
  const conflicts = [];
  for (const [key, operations] of byEntity) {
    const heads = operations.filter(operation => !referenced.has(operation.opId))
      .sort((a, b) => a.opId.localeCompare(b.opId));
    if (heads.length === 1) {
      const head = heads[0];
      entities.push({
        entityType: head.entityType,
        entityId: head.entityId,
        status: head.action === 'delete' ? 'deleted' : 'current',
        headIds: [head.opId],
        record: head.action === 'upsert' ? JSON.parse(canonicalize(head.record)) : null
      });
    } else if (heads.length > 1) {
      const conflict = {
        entityType: operations[0].entityType,
        entityId: operations[0].entityId,
        status: 'conflict',
        headIds: heads.map(head => head.opId),
        versions: heads.map(head => ({
          opId: head.opId,
          action: head.action,
          record: head.action === 'upsert' ? JSON.parse(canonicalize(head.record)) : null,
          createdAt: head.createdAt
        }))
      };
      conflicts.push(conflict);
      entities.push(conflict);
    }
  }

  const operations = Array.from(accepted.values())
    .sort((a, b) => a.deviceId.localeCompare(b.deviceId) || a.counter - b.counter || a.opId.localeCompare(b.opId));
  const quarantine = Array.from(quarantined.values())
    .sort((a, b) => a.operation.opId.localeCompare(b.operation.opId));

  return {
    operations,
    entities: entities.sort((a, b) => entityKey(a).localeCompare(entityKey(b))),
    conflicts: conflicts.sort((a, b) => entityKey(a).localeCompare(entityKey(b))),
    quarantined: quarantine,
    digest: digest(operations)
  };
}

function createResolutionOperation(input) {
  if (!isPlainObject(input)) fail('INVALID_RESOLUTION', 'resolution input must be an object');
  if (!Array.isArray(input.headIds) || input.headIds.length < 2 || input.headIds.length > MAX_PARENTS) {
    fail('INVALID_RESOLUTION', 'resolution must reference every conflicting head');
  }
  const operation = {
    opId: String(input.deviceId || '') + ':' + String(input.counter || ''),
    deviceId: input.deviceId,
    counter: input.counter,
    entityType: input.entityType,
    entityId: input.entityId,
    parents: Array.from(new Set(input.headIds)).sort(),
    action: input.action,
    createdAt: input.createdAt
  };
  if (input.action === 'upsert') operation.record = input.record;
  validateOperation(operation);
  return operation;
}

function createEnvelope(input) {
  if (!isPlainObject(input)) fail('INVALID_ENVELOPE', 'envelope input must be an object');
  const envelope = {
    v: VERSION,
    app: APP_ID,
    schemaVersion: input.schemaVersion,
    deviceId: input.deviceId,
    updatedAt: input.updatedAt,
    operations: input.operations
  };
  if (input.snapshot !== undefined) envelope.snapshot = input.snapshot;
  validateEnvelope(envelope);
  return sealEnvelope(envelope);
}

const api = {
  VERSION, APP_ID, MAX_OPERATIONS, MAX_PARENTS, MAX_RECORD_BYTES,
  canonicalize, digest, validateOperation, validateTransactionGroups, validateEnvelope, sealEnvelope,
  createEnvelope, createResolutionOperation, mergeOperations
};

if (typeof module === 'object' && module.exports) module.exports = api;
if (lanSyncGlobalRoot) lanSyncGlobalRoot.MukhbiriLanSyncV2Core = api;
