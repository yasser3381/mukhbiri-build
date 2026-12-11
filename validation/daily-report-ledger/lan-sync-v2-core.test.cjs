'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  canonicalize, digest, validateOperation, validateEnvelope, sealEnvelope,
  createEnvelope, createResolutionOperation, mergeOperations
} = require('./lan-sync-v2-core');

const at = '2026-12-10T00:00:00.000Z';
function op(deviceId, counter, entityType, entityId, parents, action, record, createdAt = at) {
  const value = { opId: deviceId + ':' + counter, deviceId, counter, entityType, entityId, parents, action, createdAt };
  if (action === 'upsert') value.record = record;
  return value;
}
const A = op('device_AAA', 1, 'asset', 'asset-1', [], 'upsert', { name: 'Microscope', legacyField: { keep: true } });
const B = op('device_BBB', 1, 'asset', 'asset-1', [], 'upsert', { name: 'Microscope A' });
const C = op('device_AAA', 2, 'asset', 'asset-1', [A.opId], 'upsert', { name: 'Microscope B', legacyField: { keep: true } });

test('canonical JSON sorts object keys without changing array order', () => {
  assert.equal(canonicalize({ z: 1, a: { y: 2, x: 3 }, list: [2, 1] }), '{"a":{"x":3,"y":2},"list":[2,1],"z":1}');
  assert.equal(digest({ a: 1, b: 2 }), digest({ b: 2, a: 1 }));
});

test('operation contract binds opId to immutable device counter', () => {
  assert.equal(validateOperation(A), true);
  assert.throws(() => validateOperation({ ...A, opId: 'device_AAA:9' }), { code: 'INVALID_OPERATION' });
  assert.throws(() => validateOperation({ ...A, counter: 0 }), { code: 'INVALID_OPERATION' });
  assert.throws(() => validateOperation({ ...A, extra: true }), { code: 'INVALID_OPERATION' });
});

test('envelope integrity detects content alteration', () => {
  const envelope = createEnvelope({ schemaVersion: 1, deviceId: 'device_AAA', updatedAt: at, operations: [A] });
  assert.equal(validateEnvelope(envelope), true);
  assert.throws(() => validateEnvelope({ ...envelope, operations: [B] }), { code: 'INTEGRITY_MISMATCH' });
  assert.deepEqual(sealEnvelope({ ...envelope, integrity: undefined }).integrity.algorithm, 'SHA-256');
});

test('union is commutative, deterministic, and idempotent', () => {
  const ab = mergeOperations([A], [B]);
  const ba = mergeOperations([B], [A]);
  const repeat = mergeOperations([A, B], [A, B]);
  assert.deepEqual(ab.operations, ba.operations);
  assert.deepEqual(ab.entities, ba.entities);
  assert.deepEqual(ab.operations, repeat.operations);
  assert.deepEqual(ab.conflicts[0].headIds, [A.opId, B.opId].sort());
});

test('independent entities merge without conflict', () => {
  const x = op('device_AAA', 3, 'dailyReport', 'report-1', [], 'upsert', { date: '2026-12-10' });
  const y = op('device_BBB', 2, 'asset', 'asset-2', [], 'upsert', { name: 'Balance' });
  const result = mergeOperations([x], [y]);
  assert.equal(result.conflicts.length, 0);
  assert.equal(result.entities.length, 2);
});

test('causally later upsert supersedes its known parent', () => {
  const result = mergeOperations([A], [C]);
  assert.equal(result.conflicts.length, 0);
  assert.deepEqual(result.entities[0].headIds, [C.opId]);
  assert.equal(result.entities[0].record.name, 'Microscope B');
  assert.equal(result.entities[0].record.legacyField.keep, true);
});

test('concurrent upserts preserve both heads as a conflict', () => {
  const result = mergeOperations([A], [B]);
  assert.equal(result.conflicts.length, 1);
  assert.equal(result.conflicts[0].versions.length, 2);
});

test('delete remains a tombstone and concurrent delete/upsert is a conflict', () => {
  const deleted = op('device_AAA', 2, 'asset', 'asset-1', [A.opId], 'delete');
  const onlyDelete = mergeOperations([A], [deleted]);
  assert.equal(onlyDelete.entities[0].status, 'deleted');
  assert.equal(onlyDelete.entities[0].record, null);
  const concurrent = mergeOperations([A, deleted], [B]);
  assert.equal(concurrent.conflicts.length, 1);
  assert.deepEqual(concurrent.conflicts[0].versions.map(v => v.action).sort(), ['delete', 'upsert']);
});

test('resolution must name all heads and creates a single successor head', () => {
  const conflict = mergeOperations([A], [B]).conflicts[0];
  const resolved = createResolutionOperation({
    deviceId: 'device_CCC', counter: 1, entityType: 'asset', entityId: 'asset-1',
    headIds: conflict.headIds, action: 'upsert', record: { name: 'Resolved' }, createdAt: at
  });
  const result = mergeOperations([A, B], [resolved]);
  assert.equal(result.conflicts.length, 0);
  assert.deepEqual(result.entities[0].headIds, [resolved.opId]);
  assert.equal(result.entities[0].record.name, 'Resolved');
});

test('missing parents and cyclic ancestry are quarantined, not applied', () => {
  const child = op('device_AAA', 2, 'asset', 'asset-1', ['device_ZZZ:7'], 'upsert', { name: 'orphan' });
  const missing = mergeOperations([], [child]);
  assert.equal(missing.operations.length, 0);
  assert.equal(missing.quarantined[0].reason, 'missing-parent');

  const left = op('device_AAA', 4, 'asset', 'cycle-1', ['device_BBB:4'], 'upsert', { name: 'left' });
  const right = op('device_BBB', 4, 'asset', 'cycle-1', ['device_AAA:4'], 'upsert', { name: 'right' });
  const cycle = mergeOperations([left], [right]);
  assert.equal(cycle.operations.length, 0);
  assert.equal(cycle.quarantined.length, 2);
  assert.ok(cycle.quarantined.every(item => item.reason === 'unresolved-parent-or-cycle'));
});

test('reused opId with different content is rejected', () => {
  assert.throws(() => mergeOperations([A], [{ ...A, record: { name: 'tampered' } }]), { code: 'OP_ID_COLLISION' });
  const envelope = { v: 2, app: 'mukhbiri', schemaVersion: 1, deviceId: 'device_AAA', updatedAt: at, operations: [A, A] };
  assert.throws(() => validateEnvelope(envelope), { code: 'DUPLICATE_OPERATION' });
});

test('parent from another entity is quarantined', () => {
  const wrong = op('device_AAA', 2, 'dailyReport', 'report-1', [A.opId], 'upsert', { title: 'wrong parent' });
  const result = mergeOperations([A], [wrong]);
  assert.equal(result.operations.length, 1);
  assert.equal(result.quarantined[0].reason, 'parent-entity-mismatch');
});

test('legacy v2 operations without transaction metadata remain standalone and compatible', () => {
  const envelope = createEnvelope({
    schemaVersion: 1, deviceId: 'device_AAA', updatedAt: at, operations: [A, C]
  });
  assert.equal(validateEnvelope(envelope), true);
  const merged = mergeOperations([A], [C]);
  assert.deepEqual(merged.operations.map(item => item.opId), [A.opId, C.opId]);
  assert.equal(merged.conflicts.length, 0);
  assert.equal(merged.quarantined.length, 0);
});

test('a complete transaction group can be assembled across operation sets but a partial union is rejected', () => {
  const transactionId = 'tx_' + digest({ deviceId: 'device_CCC', counter: 1 }).slice(0, 32);
  const first = {
    ...op('device_CCC', 1, 'asset', 'group-asset-a', [], 'upsert', { id: 'group-asset-a' }),
    transactionId, transactionIndex: 0, transactionSize: 2
  };
  const second = {
    ...op('device_CCC', 2, 'asset', 'group-asset-b', [], 'upsert', { id: 'group-asset-b' }),
    transactionId, transactionIndex: 1, transactionSize: 2
  };

  assert.throws(() => mergeOperations([first], []), { code: 'INCOMPLETE_TRANSACTION_GROUP' });
  const merged = mergeOperations([first], [second]);
  assert.deepEqual(merged.operations.map(item => item.opId), [first.opId, second.opId]);
  assert.equal(merged.quarantined.length, 0);
  assert.equal(merged.conflicts.length, 0);
});
test('legacy record properties survive projection unchanged', () => {
  const result = mergeOperations([A], []);
  assert.deepEqual(result.entities[0].record, { name: 'Microscope', legacyField: { keep: true } });
});
