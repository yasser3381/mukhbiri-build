'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createJournalStore, validateDocument } = require('./lan-sync-v2-journal');
const core = require('./lan-sync-v2-core');

function memoryStorage(initial) {
  let value = initial == null ? null : initial;
  let failWrite = false;
  let mismatchReadback = false;
  return {
    async read() { return mismatchReadback ? 'stale-read-back' : value; },
    async writeAtomic(text) {
      if (failWrite) throw new Error('simulated durable write failure');
      value = text;
    },
    setFailure(value) { failWrite = value; },
    setMismatchReadback(value) { mismatchReadback = value; },
    raw() { return value; }
  };
}

const at = '2026-12-10T12:00:00.000Z';

function remoteEnvelope(deviceId, operations) {
  return core.createEnvelope({
    schemaVersion: 1,
    deviceId,
    updatedAt: '2026-12-10T12:30:00.000Z',
    operations
  });
}

function remoteOperation(deviceId, counter, entityType, entityId, record, parents) {
  return {
    opId: deviceId + ':' + counter,
    deviceId,
    counter,
    entityType,
    entityId,
    parents: parents || [],
    action: 'upsert',
    record: record || { id: entityId, value: counter },
    createdAt: '2026-12-10T12:20:00.000Z'
  };
}

test('journal persists a monotonic local counter and reopens without reusing operation IDs', async () => {
  const storage = memoryStorage();
  const first = createJournalStore({ deviceId: 'device_AAA', storage, now: () => new Date(at) });
  assert.equal((await first.open()).counter, 0);
  const created = await first.appendBatch([
    { entityType: 'dailyReport', entityId: 'report-1', action: 'upsert', record: { id: 'report-1', no: '01' } },
    { entityType: 'dailyReport', entityId: 'report-2', action: 'upsert', record: { id: 'report-2', no: '02' } }
  ]);
  assert.deepEqual(created.map(x => x.opId), ['device_AAA:1', 'device_AAA:2']);
  assert.equal(first.status().counter, 2);

  const reopened = createJournalStore({ deviceId: 'device_AAA', storage, now: () => new Date(at) });
  assert.equal((await reopened.open()).counter, 2);
  const next = (await reopened.appendBatch([
    { entityType: 'dailyReport', entityId: 'report-1', action: 'upsert', record: { id: 'report-1', no: '03' } }
  ]))[0];
  assert.equal(next.opId, 'device_AAA:3');
  assert.deepEqual(next.parents, ['device_AAA:1']);
});

test('journal records deletes as tombstones and preserves independent entity heads', async () => {
  const storage = memoryStorage();
  const journal = createJournalStore({ deviceId: 'device_AAA', storage, now: () => new Date(at) });
  await journal.open();
  await journal.appendBatch([
    { entityType: 'material', entityId: 'mat-1', action: 'upsert', record: { id: 'mat-1', qty: 4 } },
    { entityType: 'material', entityId: 'mat-2', action: 'upsert', record: { id: 'mat-2', qty: 8 } }
  ]);
  const removed = (await journal.appendBatch([{ entityType: 'material', entityId: 'mat-1', action: 'delete' }]))[0];
  assert.equal(removed.action, 'delete');
  assert.equal(Object.hasOwn(removed, 'record'), false);
  assert.deepEqual(removed.parents, ['device_AAA:1']);
  assert.deepEqual(journal.getHeads().map(x => x.headIds), [['device_AAA:3'], ['device_AAA:2']]);
  const merged = core.mergeOperations(journal.getOperations(), []);
  assert.equal(merged.entities.find(x => x.entityId === 'mat-1').status, 'deleted');
});

test('failed durable writes do not advance memory counters or publish uncommitted operations', async () => {
  const storage = memoryStorage();
  const journal = createJournalStore({ deviceId: 'device_AAA', storage, now: () => new Date(at) });
  await journal.open();
  storage.setFailure(true);
  await assert.rejects(journal.appendBatch([
    { entityType: 'asset', entityId: 'asset-1', action: 'upsert', record: { id: 'asset-1' } }
  ]), /simulated durable write failure/);
  assert.equal(journal.status().counter, 0);
  assert.equal(journal.getOperations().length, 0);
  storage.setFailure(false);
  assert.equal((await journal.appendBatch([
    { entityType: 'asset', entityId: 'asset-1', action: 'upsert', record: { id: 'asset-1' } }
  ]))[0].opId, 'device_AAA:1');
});

test('corrupt, tampered, foreign-device, and counter-gap journals fail closed', async () => {
  const storage = memoryStorage();
  const journal = createJournalStore({ deviceId: 'device_AAA', storage, now: () => new Date(at) });
  await journal.open();
  await journal.appendBatch([{ entityType: 'asset', entityId: 'asset-1', action: 'upsert', record: { id: 'asset-1' } }]);
  const good = storage.raw();

  const tampered = JSON.parse(good);
  tampered.operations[0].record.id = 'asset-other';
  assert.throws(() => validateDocument(JSON.stringify(tampered), 'device_AAA'), { code: 'JOURNAL_INTEGRITY' });
  assert.throws(() => validateDocument(good, 'device_BBB'), { code: 'DEVICE_ID_MISMATCH' });

  const gap = JSON.parse(good);
  gap.counter = 2;
  const unsigned = { ...gap };
  delete unsigned.digest;
  gap.digest = core.digest(unsigned);
  assert.throws(() => validateDocument(JSON.stringify(gap), 'device_AAA'), { code: 'JOURNAL_COUNTER_GAP' });

  const corruptStorage = memoryStorage('{broken');
  const corrupt = createJournalStore({ deviceId: 'device_AAA', storage: corruptStorage });
  await assert.rejects(corrupt.open(), { code: 'JOURNAL_CORRUPT' });
  assert.equal(corruptStorage.raw(), '{broken', 'corrupt bytes must not be silently replaced');
});

test('operation payloads are detached from caller mutation after append', async () => {
  const storage = memoryStorage();
  const journal = createJournalStore({ deviceId: 'device_AAA', storage, now: () => new Date(at) });
  await journal.open();
  const record = { id: 'asset-1', nested: { qty: 2 } };
  await journal.appendBatch([{ entityType: 'asset', entityId: 'asset-1', action: 'upsert', record }]);
  record.nested.qty = 99;
  const read = journal.getOperations()[0];
  assert.equal(read.record.nested.qty, 2);
  read.record.nested.qty = 77;
  assert.equal(journal.getOperations()[0].record.nested.qty, 2);
});

test('journal rejects invalid changes before persistence', async () => {
  const storage = memoryStorage();
  const journal = createJournalStore({ deviceId: 'device_AAA', storage });
  await journal.open();
  await assert.rejects(journal.appendBatch([{ entityType: 'asset', entityId: '', action: 'delete' }]), { code: 'INVALID_CHANGE' });
  await assert.rejects(journal.appendBatch([{ entityType: 'asset', entityId: 'asset-1', action: 'upsert' }]), { code: 'INVALID_CHANGE' });
  assert.equal(storage.raw(), null);
});

test('replica journal imports remote operations idempotently and exports the merged operation set', async () => {
  const storage = memoryStorage();
  const journal = createJournalStore({ deviceId: 'device_AAA', storage, now: () => new Date(at) });
  await journal.open();
  await journal.appendBatch([{ entityType: 'asset', entityId: 'asset-local', action: 'upsert', record: { id: 'asset-local' } }]);

  const remote = remoteOperation('device_BBB', 1, 'asset', 'asset-remote', { id: 'asset-remote', label: 'remote' });
  const envelope = remoteEnvelope('device_BBB', [remote]);
  const first = await journal.importEnvelope(envelope);
  const second = await journal.importEnvelope(envelope);
  assert.equal(first.added, 1);
  assert.equal(second.added, 0);
  assert.equal(journal.status().counter, 1, 'remote counters must not advance the local device counter');
  assert.equal(journal.getOperations().length, 2);
  assert.equal(validateDocument(storage.raw(), 'device_AAA').operations.length, 2);

  const exported = journal.exportEnvelope();
  assert.equal(exported.operations.length, 2);
  assert.equal(exported.integrity.algorithm, 'SHA-256');
  assert.equal(core.validateEnvelope(exported), true);

  const reopened = createJournalStore({ deviceId: 'device_AAA', storage, now: () => new Date(at) });
  assert.equal((await reopened.open()).counter, 1);
  const next = (await reopened.appendBatch([
    { entityType: 'asset', entityId: 'asset-next', action: 'upsert', record: { id: 'asset-next' } }
  ]))[0];
  assert.equal(next.opId, 'device_AAA:2');
});

test('remote concurrent entity heads require explicit conflict resolution', async () => {
  const storage = memoryStorage();
  const journal = createJournalStore({ deviceId: 'device_AAA', storage, now: () => new Date(at) });
  await journal.open();
  await journal.appendBatch([{ entityType: 'asset', entityId: 'asset-shared', action: 'upsert', record: { id: 'asset-shared', label: 'local' } }]);
  const remote = remoteOperation('device_BBB', 1, 'asset', 'asset-shared', { id: 'asset-shared', label: 'remote' });
  const imported = await journal.importEnvelope(remoteEnvelope('device_BBB', [remote]));
  assert.equal(imported.projection.conflicts.length, 1);
  assert.equal(journal.status().conflictCount, 1);
  await assert.rejects(journal.appendBatch([
    { entityType: 'asset', entityId: 'asset-shared', action: 'upsert', record: { id: 'asset-shared', label: 'silent overwrite' } }
  ]), { code: 'ENTITY_CONFLICT_PENDING' });

  const resolved = await journal.resolveConflict({
    entityType: 'asset', entityId: 'asset-shared', action: 'upsert',
    record: { id: 'asset-shared', label: 'resolved' }
  });
  assert.equal(resolved.parents.length, 2);
  assert.equal(journal.status().conflictCount, 0);
  assert.equal(journal.getProjection().entities.find(x => x.entityId === 'asset-shared').record.label, 'resolved');
});

test('remote missing-parent operations are rejected without partial journal writes', async () => {
  const storage = memoryStorage();
  const journal = createJournalStore({ deviceId: 'device_AAA', storage, now: () => new Date(at) });
  await journal.open();
  await journal.appendBatch([{ entityType: 'asset', entityId: 'asset-local', action: 'upsert', record: { id: 'asset-local' } }]);
  const before = storage.raw();
  const orphan = remoteOperation('device_BBB', 2, 'asset', 'asset-orphan', { id: 'asset-orphan' }, ['device_BBB:1']);
  await assert.rejects(journal.importEnvelope(remoteEnvelope('device_BBB', [orphan])), { code: 'REMOTE_OPERATION_QUARANTINED' });
  assert.equal(storage.raw(), before);
  assert.equal(journal.getOperations().length, 1);
});

test('replica journal rejects snapshot envelopes and envelopes without integrity metadata', async () => {
  const journal = createJournalStore({ deviceId: 'device_AAA', storage: memoryStorage(), now: () => new Date(at) });
  await journal.open();
  const snapshot = core.createEnvelope({
    schemaVersion: 1, deviceId: 'device_BBB', updatedAt: at, operations: [], snapshot: { dailyReports: [] }
  });
  await assert.rejects(journal.importEnvelope(snapshot), { code: 'SNAPSHOT_IMPORT_UNSUPPORTED' });

  const noIntegrity = core.createEnvelope({ schemaVersion: 1, deviceId: 'device_BBB', updatedAt: at, operations: [] });
  delete noIntegrity.integrity;
  await assert.rejects(journal.importEnvelope(noIntegrity), { code: 'ENVELOPE_INTEGRITY_REQUIRED' });
});

test('a batch that updates one entity twice chains the second operation to the first', async () => {
  const journal = createJournalStore({ deviceId: 'device_AAA', storage: memoryStorage(), now: () => new Date(at) });
  await journal.open();
  const created = await journal.appendBatch([
    { entityType: 'asset', entityId: 'asset-batch', action: 'upsert', record: { id: 'asset-batch', value: 1 } },
    { entityType: 'asset', entityId: 'asset-batch', action: 'upsert', record: { id: 'asset-batch', value: 2 } }
  ]);
  assert.deepEqual(created[0].parents, []);
  assert.deepEqual(created[1].parents, [created[0].opId]);
  assert.equal(journal.getProjection().entities.find(x => x.entityId === 'asset-batch').record.value, 2);
});

test('uncertain durable read-back poisons the current instance and recovery reopens persisted bytes', async () => {
  const storage = memoryStorage();
  const journal = createJournalStore({ deviceId: 'device_AAA', storage, now: () => new Date(at) });
  await journal.open();
  storage.setMismatchReadback(true);
  await assert.rejects(journal.appendBatch([
    { entityType: 'asset', entityId: 'asset-readback', action: 'upsert', record: { id: 'asset-readback' } }
  ]), { code: 'JOURNAL_READBACK' });
  assert.equal(journal.status().poisoned, true);
  await assert.rejects(journal.appendBatch([
    { entityType: 'asset', entityId: 'asset-2', action: 'upsert', record: { id: 'asset-2' } }
  ]), { code: 'JOURNAL_POISONED' });
  storage.setMismatchReadback(false);
  const reopened = createJournalStore({ deviceId: 'device_AAA', storage, now: () => new Date(at) });
  assert.equal((await reopened.open()).counter, 1);
  assert.equal(reopened.getOperations()[0].entityId, 'asset-readback');
});

test('transaction groups export and import only as complete atomic units', async () => {
  const source = createJournalStore({ deviceId: 'device_SRC', storage: memoryStorage(), now: () => new Date(at) });
  await source.open();
  const created = await source.appendBatch([
    { entityType: 'asset', entityId: 'asset-a', action: 'upsert', record: { id: 'asset-a', value: 1 } },
    { entityType: 'asset', entityId: 'asset-b', action: 'upsert', record: { id: 'asset-b', value: 2 } },
    { entityType: 'asset', entityId: 'asset-c', action: 'upsert', record: { id: 'asset-c', value: 3 } }
  ]);
  assert.deepEqual(created.map(row => [row.transactionIndex, row.transactionSize]), [[0, 3], [1, 3], [2, 3]]);
  assert.equal(new Set(created.map(row => row.transactionId)).size, 1);
  const envelope = source.exportEnvelope();
  assert.equal(core.validateEnvelope(envelope), true);

  const targetStorage = memoryStorage();
  const target = createJournalStore({ deviceId: 'device_DST', storage: targetStorage, now: () => new Date(at) });
  await target.open();
  const partial = core.sealEnvelope({
    v: 2, app: 'mukhbiri', schemaVersion: 1, deviceId: 'device_SRC',
    updatedAt: at, operations: [created[0], created[2]]
  });
  await assert.rejects(target.importEnvelope(partial), { code: 'INCOMPLETE_TRANSACTION_GROUP' });
  assert.equal(target.getOperations().length, 0);
  assert.equal(targetStorage.raw(), null);

  const imported = await target.importEnvelope(envelope);
  assert.equal(imported.added, 3);
  assert.equal((await target.importEnvelope(envelope)).added, 0);
  assert.equal(target.getOperations().length, 3);
});

test('transaction groups reject duplicate, out-of-range, and reordered members', async () => {
  const source = createJournalStore({ deviceId: 'device_SRC', storage: memoryStorage(), now: () => new Date(at) });
  await source.open();
  const rows = await source.appendBatch([
    { entityType: 'asset', entityId: 'asset-a', action: 'upsert', record: { id: 'asset-a' } },
    { entityType: 'asset', entityId: 'asset-b', action: 'upsert', record: { id: 'asset-b' } }
  ]);
  const duplicate = { ...rows[1], transactionIndex: 0 };
  assert.throws(() => core.createEnvelope({
    schemaVersion: 1, deviceId: 'device_SRC', updatedAt: at, operations: [rows[0], duplicate]
  }), { code: 'INVALID_TRANSACTION_GROUP' });
  const reordered = [
    { ...rows[0], counter: 2, opId: 'device_SRC:2', transactionIndex: 0 },
    { ...rows[1], counter: 1, opId: 'device_SRC:1', transactionIndex: 1 }
  ];
  assert.throws(() => core.createEnvelope({
    schemaVersion: 1, deviceId: 'device_SRC', updatedAt: at, operations: reordered
  }), { code: 'INVALID_TRANSACTION_GROUP' });
});

test('transaction metadata cannot be partially removed, forged, or made inconsistent across members', async () => {
  const source = createJournalStore({ deviceId: 'device_SRC', storage: memoryStorage(), now: () => new Date(at) });
  await source.open();
  const rows = await source.appendBatch([
    { entityType: 'asset', entityId: 'metadata-a', action: 'upsert', record: { id: 'metadata-a' } },
    { entityType: 'asset', entityId: 'metadata-b', action: 'upsert', record: { id: 'metadata-b' } }
  ]);

  const partialMetadata = rows.map(row => ({ ...row }));
  delete partialMetadata[0].transactionSize;
  assert.throws(() => core.createEnvelope({
    schemaVersion: 1, deviceId: 'device_SRC', updatedAt: at, operations: partialMetadata
  }), { code: 'INVALID_TRANSACTION_GROUP' });

  const forgedId = rows.map(row => ({ ...row, transactionId: 'tx_' + '0'.repeat(32) }));
  assert.throws(() => core.createEnvelope({
    schemaVersion: 1, deviceId: 'device_SRC', updatedAt: at, operations: forgedId
  }), { code: 'INVALID_TRANSACTION_GROUP' });

  const inconsistentSize = rows.map(row => ({ ...row }));
  inconsistentSize[1].transactionSize = 3;
  assert.throws(() => core.createEnvelope({
    schemaVersion: 1, deviceId: 'device_SRC', updatedAt: at, operations: inconsistentSize
  }), { code: 'INVALID_TRANSACTION_GROUP' });
});

test('failed durable transaction-group writes publish no partial in-memory batch', async () => {
  const storage = memoryStorage();
  const journal = createJournalStore({ deviceId: 'device_AAA', storage, now: () => new Date(at) });
  await journal.open();
  storage.setFailure(true);
  await assert.rejects(journal.appendBatch([
    { entityType: 'asset', entityId: 'asset-a', action: 'upsert', record: { id: 'asset-a' } },
    { entityType: 'asset', entityId: 'asset-b', action: 'upsert', record: { id: 'asset-b' } }
  ]), /simulated durable write failure/);
  assert.equal(journal.status().counter, 0);
  assert.equal(journal.getOperations().length, 0);
  storage.setFailure(false);
  const committed = await journal.appendBatch([
    { entityType: 'asset', entityId: 'asset-a', action: 'upsert', record: { id: 'asset-a' } },
    { entityType: 'asset', entityId: 'asset-b', action: 'upsert', record: { id: 'asset-b' } }
  ]);
  assert.equal(committed.length, 2);
  assert.equal(core.validateTransactionGroups(committed), true);
});


test('a transaction group is imported as one unit even when one member creates an entity conflict', async () => {
  const left = createJournalStore({ deviceId: 'device_LEFT', storage: memoryStorage(), now: () => new Date(at) });
  const right = createJournalStore({ deviceId: 'device_RGHT', storage: memoryStorage(), now: () => new Date(at) });
  await left.open();
  await right.open();
  await left.appendBatch([
    { entityType: 'asset', entityId: 'shared-asset', action: 'upsert', record: { id: 'shared-asset', side: 'left' } }
  ]);
  const rightBatch = await right.appendBatch([
    { entityType: 'asset', entityId: 'shared-asset', action: 'upsert', record: { id: 'shared-asset', side: 'right' } },
    { entityType: 'asset', entityId: 'right-only', action: 'upsert', record: { id: 'right-only' } }
  ]);
  const result = await left.importEnvelope(remoteEnvelope('device_RGHT', rightBatch));
  assert.equal(result.added, 2);
  assert.equal(result.projection.conflicts.length, 1);
  assert.equal(left.getOperations().length, 3);
  assert.equal(left.getProjection().entities.find(row => row.entityId === 'right-only').status, 'current');
  assert.equal(left.status().conflictCount, 1);
});


test('multiple entity conflicts resolve in one complete journal transaction group', async () => {
  const storage = memoryStorage();
  const journal = createJournalStore({ deviceId: 'device_AAA', storage, now: () => new Date(at) });
  await journal.open();
  await journal.appendBatch([
    { entityType: 'asset', entityId: 'asset-a', action: 'upsert', record: { id: 'asset-a', value: 'local-a' } },
    { entityType: 'asset', entityId: 'asset-b', action: 'upsert', record: { id: 'asset-b', value: 'local-b' } }
  ]);
  const remoteA = remoteOperation('device_BBB', 1, 'asset', 'asset-a', { id: 'asset-a', value: 'remote-a' });
  const remoteB = remoteOperation('device_BBB', 2, 'asset', 'asset-b', { id: 'asset-b', value: 'remote-b' });
  await journal.importEnvelope(remoteEnvelope('device_BBB', [remoteA, remoteB]));
  const conflicts = journal.getProjection().conflicts;
  assert.equal(conflicts.length, 2);

  const before = journal.getOperations().length;
  const resolved = await journal.resolveConflicts(conflicts.map(conflict => ({
    entityType: conflict.entityType,
    entityId: conflict.entityId,
    action: 'upsert',
    record: { id: conflict.entityId, value: 'resolved-' + conflict.entityId }
  })));
  assert.equal(resolved.length, 2);
  assert.equal(journal.getOperations().length, before + 2);
  assert.equal(journal.getProjection().conflicts.length, 0);
  assert.equal(resolved[0].transactionId, resolved[1].transactionId);
  assert.equal(resolved[0].transactionSize, 2);
  assert.equal(resolved[0].transactionIndex, 0);
  assert.equal(resolved[1].transactionIndex, 1);
});

test('invalid multi-conflict resolution batch writes no partial journal operations', async () => {
  const storage = memoryStorage();
  const journal = createJournalStore({ deviceId: 'device_AAA', storage, now: () => new Date(at) });
  await journal.open();
  await journal.appendBatch([{ entityType: 'asset', entityId: 'asset-a', action: 'upsert', record: { id: 'asset-a' } }]);
  await journal.importEnvelope(remoteEnvelope('device_BBB', [
    remoteOperation('device_BBB', 1, 'asset', 'asset-a', { id: 'asset-a', value: 'remote' })
  ]));
  const before = storage.raw();
  const conflicts = journal.getProjection().conflicts;
  await assert.rejects(journal.resolveConflicts([
    { entityType: 'asset', entityId: 'asset-a', action: 'upsert', record: { id: 'asset-a', value: 'resolved' } },
    { entityType: 'asset', entityId: 'asset-missing', action: 'upsert', record: { id: 'asset-missing' } }
  ]), { code: 'NO_ENTITY_CONFLICT' });
  assert.equal(storage.raw(), before);
  assert.deepEqual(journal.getProjection().conflicts, conflicts);
});
