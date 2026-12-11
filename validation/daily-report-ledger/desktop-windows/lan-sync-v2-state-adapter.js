(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.MukhbiriLanSyncStateAdapter = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function () {
  'use strict';

const COLLECTIONS = Object.freeze([
  Object.freeze({ field: 'damageReports', entityType: 'damageReport' }),
  Object.freeze({ field: 'materialRequests', entityType: 'materialRequest' }),
  Object.freeze({ field: 'emailContacts', entityType: 'emailContact' }),
  Object.freeze({ field: 'supplyRequests', entityType: 'supplyRequest' }),
  Object.freeze({ field: 'exitDocuments', entityType: 'exitDocument' }),
  Object.freeze({ field: 'loanDocuments', entityType: 'loanDocument' }),
  Object.freeze({ field: 'triFolds', entityType: 'triFold' }),
  Object.freeze({ field: 'customExperiments', entityType: 'customExperiment' })
]);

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

function canonicalJson(value) {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) fail('INVALID_STATE_VALUE', 'State contains a non-finite number.');
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  if (!isPlainObject(value)) fail('INVALID_STATE_VALUE', 'State must contain only plain JSON objects.');
  return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonicalJson(value[key])).join(',') + '}';
}

function cloneRecord(record, field, index) {
  if (!isPlainObject(record)) fail('INVALID_RECORD', field + '[' + index + '] must be a plain object.');
  const id = record.id;
  if ((typeof id !== 'string' && typeof id !== 'number') || !String(id).trim() || String(id).length > 240) {
    fail('MISSING_STABLE_ID', field + '[' + index + '] has no valid stable ID.');
  }
  let clone;
  try { clone = JSON.parse(JSON.stringify(record)); }
  catch (_) { fail('INVALID_RECORD', field + '[' + index + '] is not JSON serializable.'); }
  if (!isPlainObject(clone)) fail('INVALID_RECORD', field + '[' + index + '] is not a JSON object.');
  return { id: String(id), record: clone };
}

function indexCollection(state, descriptor, label) {
  if (!isPlainObject(state) || !Object.prototype.hasOwnProperty.call(state, descriptor.field)
      || !Array.isArray(state[descriptor.field])) {
    fail('UNSUPPORTED_COLLECTION_SHAPE', label + '.' + descriptor.field + ' must be an explicit array.');
  }
  const indexed = new Map();
  state[descriptor.field].forEach((row, index) => {
    const item = cloneRecord(row, descriptor.field, index);
    if (indexed.has(item.id)) fail('DUPLICATE_STABLE_ID', descriptor.field + ' contains duplicate ID ' + item.id + '.');
    indexed.set(item.id, item.record);
  });
  return indexed;
}

/**
 * Converts only explicitly approved, single-entity collections into journal changes.
 * Coupled domains (daily numbering, assets/equipment cards, inventory, teacher schedules,
 * and financial closures) are intentionally excluded until transaction groups are supported.
 */
function applyJournalProjection(state, projection) {
  if (!isPlainObject(state)) fail('INVALID_STATE', 'The base application state must be an object.');
  if (!isPlainObject(projection) || !Array.isArray(projection.entities)
      || !Array.isArray(projection.conflicts) || !Array.isArray(projection.quarantined)) {
    fail('INVALID_PROJECTION', 'A complete journal projection is required.');
  }
  if (projection.conflicts.length) fail('PROJECTION_CONFLICT', 'Conflicted entities must be resolved before replay.');
  if (projection.quarantined.length) fail('PROJECTION_QUARANTINED', 'Quarantined operations prevent safe replay.');

  const byType = new Map(COLLECTIONS.map(item => [item.entityType, item]));
  const next = JSON.parse(JSON.stringify(state));
  const indexed = new Map();
  for (const descriptor of COLLECTIONS) {
    const rows = indexCollection(state, descriptor, 'state');
    indexed.set(descriptor.entityType, rows);
  }

  for (const entity of projection.entities) {
    if (!isPlainObject(entity) || typeof entity.entityType !== 'string'
        || typeof entity.entityId !== 'string' || !entity.entityId.length
        || (entity.status !== 'current' && entity.status !== 'deleted')) {
      fail('INVALID_PROJECTION_ENTITY', 'The journal projection contains an invalid entity.');
    }
    const descriptor = byType.get(entity.entityType);
    if (!descriptor) fail('UNSUPPORTED_ENTITY_TYPE', 'The journal contains an entity type that has no lossless state mapping: ' + entity.entityType);
    const collection = indexed.get(entity.entityType);
    if (entity.status === 'deleted') {
      if (entity.record !== null) fail('INVALID_PROJECTION_ENTITY', 'A deleted entity must not contain a record.');
      collection.delete(entity.entityId);
    } else {
      const item = cloneRecord(entity.record, descriptor.field, 0);
      if (item.id !== entity.entityId) fail('ENTITY_ID_MISMATCH', 'The journal record ID does not match its entity ID.');
      collection.set(entity.entityId, item.record);
    }
  }

  for (const descriptor of COLLECTIONS) {
    next[descriptor.field] = Array.from(indexed.get(descriptor.entityType).values())
      .sort((left, right) => String(left.id).localeCompare(String(right.id)));
  }
  return next;
}

function diffSupportedState(previousState, nextState) {
  if (!isPlainObject(nextState)) fail('INVALID_STATE', 'The next application state must be an object.');
  if (previousState != null && !isPlainObject(previousState)) fail('INVALID_STATE', 'The previous application state must be an object or null.');
  const changes = [];

  for (const descriptor of COLLECTIONS) {
    const before = previousState === null ? new Map() : indexCollection(previousState, descriptor, 'previousState');
    const after = indexCollection(nextState, descriptor, 'nextState');
    const ids = new Set([...before.keys(), ...after.keys()]);
    for (const id of ids) {
      const had = before.has(id), has = after.has(id);
      if (had && !has) {
        changes.push({ entityType: descriptor.entityType, entityId: id, action: 'delete' });
      } else if (has && (!had || canonicalJson(before.get(id)) !== canonicalJson(after.get(id)))) {
        changes.push({ entityType: descriptor.entityType, entityId: id, action: 'upsert', record: after.get(id) });
      }
    }
  }

  changes.sort((a, b) => (a.entityType < b.entityType ? -1 : a.entityType > b.entityType ? 1 : 0)
    || (a.entityId < b.entityId ? -1 : a.entityId > b.entityId ? 1 : 0));
  return changes;
}

  return Object.freeze({ COLLECTIONS, canonicalJson, diffSupportedState, applyJournalProjection });
});
