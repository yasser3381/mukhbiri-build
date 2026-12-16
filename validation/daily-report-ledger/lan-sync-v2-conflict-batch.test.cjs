'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createJournalStore } = require('./lan-sync-v2-journal');
const { createPersistence } = require('./lan-sync-v2-persistence');
const { createTestTransactionLockProvider } = require('./test-transaction-lock-provider.cjs');

const fields = ['damageReports','materialRequests','emailContacts','supplyRequests','exitDocuments','loanDocuments','triFolds','customExperiments'];
function emptyState(overrides) {
  const value = Object.fromEntries(fields.map(key => [key, []]));
  value.dailyReports = [];
  value.dailyReportNumbers = {};
  value.dailyReportSequences = {};
  return Object.assign(value, overrides || {});
}
function memoryStorage() {
  let value = null;
  return {
    async read() { return value; },
    async writeAtomic(next) { value = next; },
    raw() { return value; }
  };
}
function fixture(deviceId) {
  const snapshotStorage = memoryStorage();
  const journalBacking = memoryStorage();
  const journal = createJournalStore({
    deviceId,
    storage: journalBacking,
    now: () => new Date('2026-12-11T00:00:00.000Z')
  });
  const persistence = createPersistence({ journal, snapshotStorage, emptyState: emptyState(), lockProvider: createTestTransactionLockProvider(journalBacking) });
  return { persistence, journal, snapshotStorage, journalBacking };
}

test('persistence resolves multiple related entity conflicts as one durable transaction', async () => {
  const left = fixture('device_LEFT01');
  const right = fixture('device_RIGHT1');
  await left.persistence.ensureReady();
  await right.persistence.ensureReady();

  await left.persistence.save(JSON.stringify(emptyState({
    damageReports: [{ id: 'shared-damage', title: 'left' }],
    materialRequests: [{ id: 'shared-request', quantity: 1 }]
  })));
  await right.persistence.save(JSON.stringify(emptyState({
    damageReports: [{ id: 'shared-damage', title: 'right' }],
    materialRequests: [{ id: 'shared-request', quantity: 2 }]
  })));

  const imported = await left.persistence.importEnvelope(await right.persistence.exportEnvelope());
  assert.equal(imported.ok, false);
  assert.equal(imported.conflicts.length, 2);

  const resolved = await left.persistence.resolveConflicts(imported.conflicts.map(conflict => ({
    entityType: conflict.entityType,
    entityId: conflict.entityId,
    action: 'upsert',
    record: conflict.entityType === 'damageReport'
      ? { id: conflict.entityId, title: 'resolved' }
      : { id: conflict.entityId, quantity: 3 }
  })));
  assert.equal(resolved.ok, true);
  assert.equal(resolved.operations.length, 2);
  assert.equal(resolved.operations[0].transactionId, resolved.operations[1].transactionId);
  assert.equal(resolved.operations[0].transactionSize, 2);
  assert.deepEqual(resolved.operations.map(item => item.transactionIndex), [0, 1]);

  const reopened = createPersistence({
    journal: createJournalStore({ deviceId: 'device_LEFT01', storage: left.journalBacking }),
    snapshotStorage: left.snapshotStorage,
    emptyState: emptyState(),
    lockProvider: createTestTransactionLockProvider(left.journalBacking)
  });
  const loaded = JSON.parse(await reopened.load());
  assert.deepEqual(loaded.damageReports, [{ id: 'shared-damage', title: 'resolved' }]);
  assert.deepEqual(loaded.materialRequests, [{ id: 'shared-request', quantity: 3 }]);
  assert.equal(reopened.status().opened, true);
});
