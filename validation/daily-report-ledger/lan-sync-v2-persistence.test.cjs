'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const core = require('./lan-sync-v2-core');
const { createJournalStore } = require('./lan-sync-v2-journal');
const { createPersistence } = require('./lan-sync-v2-persistence');
const { createTestTransactionLockProvider } = require('./test-transaction-lock-provider.cjs');
const { createAndroidMigrationLockProvider } = require('./android-migration-lock-provider');

const COLLECTIONS = [
  'damageReports', 'materialRequests', 'emailContacts', 'supplyRequests',
  'exitDocuments', 'loanDocuments', 'triFolds', 'customExperiments'
];

function state(overrides) {
  const value = Object.fromEntries(COLLECTIONS.map(key => [key, []]));
  value.dailyReports = [{ id: 'daily-local', no: '001' }];
  value.inventory = { materials: { water: { id: 'water', qty: 4 } } };
  return Object.assign(value, overrides || {});
}

function memoryStorage(initial) {
  let value = initial === undefined ? null : initial;
  let failWrite = false;
  return {
    async read() { return value; },
    async writeAtomic(next) {
      if (failWrite) throw new Error('simulated snapshot write failure');
      value = next;
    },
    raw() { return value; },
    failWrite(value) { failWrite = value; }
  };
}

function journalStorage() {
  let value = null;
  let mismatchReadback = false;
  let failWrite = false;
  return {
    async read() { return mismatchReadback && value !== null ? value + ' ' : value; },
    async writeAtomic(next) {
      if (failWrite) throw new Error('simulated journal write failure');
      value = next;
    },
    raw() { return value; },
    mismatchReadback(value) { mismatchReadback = value; },
    failWrite(value) { failWrite = value; }
  };
}

function fixture(deviceId, snapshot, journalBacking, suppliedLockProvider) {
  const snapshotStorage = snapshot || memoryStorage();
  const backing = journalBacking || journalStorage();
  const journal = createJournalStore({
    deviceId,
    storage: backing,
    now: () => new Date('2026-12-11T00:00:00.000Z')
  });
  const persistence = createPersistence({
    journal,
    snapshotStorage,
    emptyState: state(),
    lockProvider: suppliedLockProvider || createTestTransactionLockProvider(backing)
  });
  return { persistence, journal, snapshotStorage, journalBacking: backing };
}


test('persistence requires and holds one transaction lock across every public operation', async () => {
  const snapshotStorage = memoryStorage();
  const backing = journalStorage();
  const journal = createJournalStore({
    deviceId: 'device_LOCK01',
    storage: backing,
    now: () => new Date('2026-12-11T00:00:00.000Z')
  });
  let acquired = 0;
  let released = 0;
  const lockProvider = {
    async acquire() {
      acquired += 1;
      let closed = false;
      return {
        async assertCurrent() {
          if (closed) throw Object.assign(new Error('lock is closed'), { code: 'TEST_LOCK_CLOSED' });
        },
        async close() {
          if (!closed) { closed = true; released += 1; }
        }
      };
    }
  };

  assert.throws(() => createPersistence({ journal, snapshotStorage, emptyState: state() }),
    /cross-process transaction lock provider/);

  const persistence = createPersistence({ journal, snapshotStorage, emptyState: state(), lockProvider });
  await persistence.ensureReady();
  assert.equal(acquired, 1);
  assert.equal(released, 1);

  await persistence.load();
  await persistence.save(JSON.stringify(state()));
  await persistence.exportEnvelope();
  const migration = await persistence.migrateDailyReportLedger();
  assert.equal(typeof migration.code, 'string');
  await assert.rejects(persistence.importEnvelope({}));
  await assert.rejects(persistence.resolveConflict({}));
  await assert.rejects(persistence.resolveConflicts([]));

  assert.equal(acquired, 8);
  assert.equal(released, acquired);
});


test('separate persistence instances reload journal and snapshot under the shared lock before writing', async () => {
  const snapshot = memoryStorage();
  const backing = journalStorage();
  const first = fixture('device_SHARED01', snapshot, backing);
  const second = fixture('device_SHARED01', snapshot, backing);

  await first.persistence.ensureReady();
  await second.persistence.ensureReady();

  await first.persistence.save(JSON.stringify(state({
    damageReports: [{ id: 'from-first-process', title: 'first write' }]
  })));
  await second.persistence.save(JSON.stringify(state({
    damageReports: [
      { id: 'from-first-process', title: 'first write' },
      { id: 'from-second-process', title: 'second write' }
    ]
  })));

  const reopened = fixture('device_SHARED01', snapshot, backing);
  const loaded = JSON.parse(await reopened.persistence.load());
  assert.deepEqual(loaded.damageReports, [
    { id: 'from-first-process', title: 'first write' },
    { id: 'from-second-process', title: 'second write' }
  ]);
  assert.equal(reopened.persistence.status().operationCount, 2);
});

test('persistence facade imports and exports complete transaction envelopes with verified snapshot replay', async () => {
  const source = fixture('device_SOURCE');
  await source.persistence.ensureReady();
  await source.persistence.save(JSON.stringify(state({
    damageReports: [{ id: 'damage-remote', title: 'remote record' }]
  })));
  const envelope = await source.persistence.exportEnvelope();

  const target = fixture('device_TARGET');
  await target.persistence.ensureReady();
  const imported = await target.persistence.importEnvelope(envelope);
  assert.equal(imported.ok, true);
  assert.equal(imported.added, 1);
  assert.deepEqual(JSON.parse(await target.persistence.load()).damageReports, [
    { id: 'damage-remote', title: 'remote record' }
  ]);
  assert.deepEqual(JSON.parse(await target.persistence.load()).dailyReports, state().dailyReports);

  const generation = target.persistence.status().generation;
  const repeated = await target.persistence.importEnvelope(envelope);
  assert.equal(repeated.ok, true);
  assert.equal(repeated.added, 0);
  assert.equal(target.persistence.status().generation, generation);
});

test('persistence rejects incomplete transaction envelopes before changing durable journal or snapshot', async () => {
  const source = fixture('device_SOURCE');
  await source.persistence.ensureReady();
  await source.persistence.save(JSON.stringify(state({
    damageReports: [
      { id: 'damage-a', title: 'a' },
      { id: 'damage-b', title: 'b' }
    ]
  })));
  const complete = await source.persistence.exportEnvelope();
  assert.equal(complete.operations.length, 2);

  const unsigned = { ...complete, operations: [complete.operations[0]] };
  delete unsigned.integrity;
  const incomplete = core.sealEnvelope(unsigned);

  const target = fixture('device_TARGET');
  await target.persistence.ensureReady();
  const journalBefore = target.journalBacking.raw();
  const snapshotBefore = target.snapshotStorage.raw();
  await assert.rejects(
    target.persistence.importEnvelope(incomplete),
    { code: 'INCOMPLETE_TRANSACTION_GROUP' }
  );
  assert.equal(target.journalBacking.raw(), journalBefore);
  assert.equal(target.snapshotStorage.raw(), snapshotBefore);
  assert.equal(target.journal.status().operationCount, 0);
});

test('snapshot failure after durable journal import is recovered by replay on reopen', async () => {
  const source = fixture('device_SOURCE');
  await source.persistence.ensureReady();
  await source.persistence.save(JSON.stringify(state({
    damageReports: [{ id: 'damage-after-crash', title: 'recover me' }]
  })));
  const envelope = await source.persistence.exportEnvelope();

  const snapshot = memoryStorage();
  const backing = journalStorage();
  const target = fixture('device_TARGET', snapshot, backing);
  await target.persistence.ensureReady();
  // Establish the empty base snapshot before injecting the post-import snapshot failure.
  await target.persistence.save(JSON.stringify(state()));
  snapshot.failWrite(true);
  await assert.rejects(target.persistence.importEnvelope(envelope), /simulated snapshot write failure/);
  assert.equal(target.journal.status().operationCount, 1);
  snapshot.failWrite(false);

  const reopened = fixture('device_TARGET', snapshot, backing);
  assert.deepEqual(JSON.parse(await reopened.persistence.load()).damageReports, [
    { id: 'damage-after-crash', title: 'recover me' }
  ]);
  assert.equal(reopened.persistence.status().operationCount, 1);
});

test('conflicting imported entity heads are retained and never reported as synchronized', async () => {
  const left = fixture('device_LEFT01');
  const right = fixture('device_RIGHT1');
  await left.persistence.ensureReady();
  await right.persistence.ensureReady();
  await left.persistence.save(JSON.stringify(state({
    damageReports: [{ id: 'shared-damage', title: 'left version' }]
  })));
  await right.persistence.save(JSON.stringify(state({
    damageReports: [{ id: 'shared-damage', title: 'right version' }]
  })));

  const result = await left.persistence.importEnvelope(await right.persistence.exportEnvelope());
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'CONFLICTS_REQUIRE_RESOLUTION');
  assert.equal(result.conflicts.length, 1);
  assert.equal(left.journal.status().operationCount, 2);
  await assert.rejects(left.persistence.load(), { code: 'PROJECTION_CONFLICT' });
});

test('conflict resolution is journaled and only reopens after verified snapshot replay', async () => {
  const left = fixture('device_LEFT01');
  const right = fixture('device_RIGHT1');
  await left.persistence.ensureReady();
  await right.persistence.ensureReady();
  await left.persistence.save(JSON.stringify(state({
    damageReports: [{ id: 'shared-damage', title: 'left version' }]
  })));
  await right.persistence.save(JSON.stringify(state({
    damageReports: [{ id: 'shared-damage', title: 'right version' }]
  })));

  const imported = await left.persistence.importEnvelope(await right.persistence.exportEnvelope());
  assert.equal(imported.ok, false);
  assert.equal(imported.conflicts.length, 1);

  const conflict = imported.conflicts[0];
  const priorGeneration = JSON.parse(left.snapshotStorage.raw()).generation;
  const reopened = fixture('device_LEFT01', left.snapshotStorage, left.journalBacking);
  const resolved = await reopened.persistence.resolveConflict({
    entityType: conflict.entityType,
    entityId: conflict.entityId,
    action: 'upsert',
    record: { id: conflict.entityId, title: 'resolved version' },
    createdAt: '2026-12-11T00:00:01.000Z'
  });
  assert.equal(resolved.ok, true);
  assert.deepEqual(JSON.parse(await reopened.persistence.load()).damageReports, [
    { id: 'shared-damage', title: 'resolved version' }
  ]);
  assert.equal(reopened.persistence.status().opened, true);
  assert.equal(reopened.persistence.status().generation, priorGeneration + 1);
  assert.equal(reopened.journal.status().operationCount, 3);
  assert.equal(reopened.journal.status().conflictCount, 0);
});

test('uncertain journal read-back invalidates cached coordinator state and reopens through replay', async () => {
  const source = fixture('device_SOURCE');
  await source.persistence.ensureReady();
  await source.persistence.save(JSON.stringify(state({
    damageReports: [{ id: 'damage-readback', title: 'durable remote' }]
  })));
  const envelope = await source.persistence.exportEnvelope();

  const target = fixture('device_TARGET');
  await target.persistence.ensureReady();
  target.journalBacking.mismatchReadback(true);
  await assert.rejects(
    target.persistence.importEnvelope(envelope),
    { code: 'JOURNAL_READBACK' }
  );
  target.journalBacking.mismatchReadback(false);

  const recovered = JSON.parse(await target.persistence.load());
  assert.deepEqual(recovered.damageReports, [
    { id: 'damage-readback', title: 'durable remote' }
  ]);
  assert.equal(target.persistence.status().opened, true);
  assert.equal(target.journal.status().operationCount, 1);
});


test('multiple conflicts remain fail-closed until every entity head is resolved', async () => {
  const left = fixture('device_LEFT01');
  const right = fixture('device_RIGHT1');
  await left.persistence.ensureReady();
  await right.persistence.ensureReady();
  await left.persistence.save(JSON.stringify(state({
    damageReports: [
      { id: 'shared-a', title: 'left a' },
      { id: 'shared-b', title: 'left b' }
    ]
  })));
  await right.persistence.save(JSON.stringify(state({
    damageReports: [
      { id: 'shared-a', title: 'right a' },
      { id: 'shared-b', title: 'right b' }
    ]
  })));

  const imported = await left.persistence.importEnvelope(await right.persistence.exportEnvelope());
  assert.equal(imported.ok, false);
  assert.equal(imported.conflicts.length, 2);

  const first = imported.conflicts[0];
  const firstResolution = await left.persistence.resolveConflict({
    entityType: first.entityType,
    entityId: first.entityId,
    action: 'upsert',
    record: { id: first.entityId, title: 'resolved first' },
    createdAt: '2026-12-11T00:00:02.000Z'
  });
  assert.equal(firstResolution.ok, false);
  assert.equal(firstResolution.reason, 'CONFLICTS_REMAIN');
  assert.equal(firstResolution.conflicts.length, 1);
  assert.equal(left.persistence.status().opened, false);

  const remaining = firstResolution.conflicts[0];
  const finalResolution = await left.persistence.resolveConflict({
    entityType: remaining.entityType,
    entityId: remaining.entityId,
    action: 'upsert',
    record: { id: remaining.entityId, title: 'resolved second' },
    createdAt: '2026-12-11T00:00:03.000Z'
  });
  assert.equal(finalResolution.ok, true);
  assert.equal(finalResolution.conflicts.length, 0);
  assert.equal(left.persistence.status().opened, true);
  const loaded = JSON.parse(await left.persistence.load());
  assert.equal(loaded.damageReports.find(item => item.id === first.entityId).title, 'resolved first');
  assert.equal(loaded.damageReports.find(item => item.id === remaining.entityId).title, 'resolved second');
});

test('snapshot read-back failure after conflict resolution stays closed and recovers by replay', async () => {
  const left = fixture('device_LEFT01');
  const right = fixture('device_RIGHT1');
  await left.persistence.ensureReady();
  await right.persistence.ensureReady();
  await left.persistence.save(JSON.stringify(state({
    damageReports: [{ id: 'snapshot-conflict', title: 'left version' }]
  })));
  await right.persistence.save(JSON.stringify(state({
    damageReports: [{ id: 'snapshot-conflict', title: 'right version' }]
  })));
  const imported = await left.persistence.importEnvelope(await right.persistence.exportEnvelope());
  assert.equal(imported.ok, false);

  const snapshot = left.snapshotStorage;
  const priorGeneration = JSON.parse(snapshot.raw()).generation;
  const originalRead = snapshot.read.bind(snapshot);
  let mismatch = false;
  snapshot.read = async () => {
    const value = await originalRead();
    return mismatch && typeof value === 'string' ? value + ' ' : value;
  };
  mismatch = true;
  await assert.rejects(
    left.persistence.resolveConflict({
      entityType: imported.conflicts[0].entityType,
      entityId: imported.conflicts[0].entityId,
      action: 'upsert',
      record: { id: 'snapshot-conflict', title: 'resolved after replay' },
      createdAt: '2026-12-11T00:00:04.000Z'
    }),
    { code: 'SNAPSHOT_READBACK' }
  );
  assert.equal(left.persistence.status().opened, false);
  mismatch = false;

  const recovered = JSON.parse(await left.persistence.load());
  assert.deepEqual(recovered.damageReports, [
    { id: 'snapshot-conflict', title: 'resolved after replay' }
  ]);
  assert.equal(left.persistence.status().opened, true);
  assert.equal(left.persistence.status().generation, priorGeneration + 1);
});

test('conflict resolution survives a rejected atomic journal write without publishing a partial resolution', async () => {
  const left = fixture('device_LEFT01');
  const right = fixture('device_RIGHT1');
  await left.persistence.ensureReady();
  await right.persistence.ensureReady();
  await left.persistence.save(JSON.stringify(state({
    damageReports: [{ id: 'write-failure-conflict', title: 'left version' }]
  })));
  await right.persistence.save(JSON.stringify(state({
    damageReports: [{ id: 'write-failure-conflict', title: 'right version' }]
  })));
  const imported = await left.persistence.importEnvelope(await right.persistence.exportEnvelope());
  assert.equal(imported.ok, false);
  const journalBefore = left.journalBacking.raw();
  left.journalBacking.failWrite(true);

  await assert.rejects(
    left.persistence.resolveConflict({
      entityType: imported.conflicts[0].entityType,
      entityId: imported.conflicts[0].entityId,
      action: 'upsert',
      record: { id: 'write-failure-conflict', title: 'must not commit' },
      createdAt: '2026-12-11T00:00:05.000Z'
    }),
    /simulated journal write failure/
  );
  assert.equal(left.journalBacking.raw(), journalBefore);
  assert.equal(left.journal.status().operationCount, 2);
  assert.equal(left.journal.status().conflictCount, 1);
  assert.equal(left.persistence.status().opened, false);

  left.journalBacking.failWrite(false);
  const resolved = await left.persistence.resolveConflict({
    entityType: imported.conflicts[0].entityType,
    entityId: imported.conflicts[0].entityId,
    action: 'upsert',
    record: { id: 'write-failure-conflict', title: 'retry committed' },
    createdAt: '2026-12-11T00:00:06.000Z'
  });
  assert.equal(resolved.ok, true);
  assert.equal(JSON.parse(await left.persistence.load()).damageReports[0].title, 'retry committed');
});

test('uncertain journal read-back during conflict resolution reopens only after replaying the durable resolution', async () => {
  const left = fixture('device_LEFT01');
  const right = fixture('device_RIGHT1');
  await left.persistence.ensureReady();
  await right.persistence.ensureReady();
  await left.persistence.save(JSON.stringify(state({
    damageReports: [{ id: 'readback-conflict', title: 'left version' }]
  })));
  await right.persistence.save(JSON.stringify(state({
    damageReports: [{ id: 'readback-conflict', title: 'right version' }]
  })));
  const imported = await left.persistence.importEnvelope(await right.persistence.exportEnvelope());
  assert.equal(imported.ok, false);
  left.journalBacking.mismatchReadback(true);

  await assert.rejects(
    left.persistence.resolveConflict({
      entityType: imported.conflicts[0].entityType,
      entityId: imported.conflicts[0].entityId,
      action: 'upsert',
      record: { id: 'readback-conflict', title: 'durable resolution' },
      createdAt: '2026-12-11T00:00:07.000Z'
    }),
    { code: 'JOURNAL_READBACK' }
  );
  assert.equal(left.persistence.status().opened, false);
  left.journalBacking.mismatchReadback(false);

  const recovered = JSON.parse(await left.persistence.load());
  assert.deepEqual(recovered.damageReports, [
    { id: 'readback-conflict', title: 'durable resolution' }
  ]);
  assert.equal(left.persistence.status().opened, true);
  assert.equal(left.journal.status().conflictCount, 0);
  assert.equal(left.journal.status().operationCount, 3);
});

test('multi-record transaction replay after reopening is idempotent and does not advance the snapshot generation', async () => {
  const source = fixture('device_SOURCE');
  await source.persistence.ensureReady();
  await source.persistence.save(JSON.stringify(state({
    damageReports: [
      { id: 'group-replay-a', title: 'first member' },
      { id: 'group-replay-b', title: 'second member' },
      { id: 'group-replay-c', title: 'third member' }
    ]
  })));
  const envelope = await source.persistence.exportEnvelope();
  assert.equal(envelope.operations.length, 3);
  assert.equal(new Set(envelope.operations.map(row => row.transactionId)).size, 1);
  assert.deepEqual(
    envelope.operations.map(row => [row.transactionIndex, row.transactionSize]),
    [[0, 3], [1, 3], [2, 3]]
  );

  const snapshot = memoryStorage();
  const backing = journalStorage();
  const target = fixture('device_TARGET', snapshot, backing);
  await target.persistence.ensureReady();
  const first = await target.persistence.importEnvelope(envelope);
  assert.equal(first.ok, true);
  assert.equal(first.added, 3);
  const committedGeneration = target.persistence.status().generation;
  assert.equal(target.journal.status().operationCount, 3);

  const reopened = fixture('device_TARGET', snapshot, backing);
  await reopened.persistence.load();
  assert.equal(reopened.persistence.status().operationCount, 3);
  const replayed = await reopened.persistence.importEnvelope(envelope);
  assert.equal(replayed.ok, true);
  assert.equal(replayed.added, 0);
  assert.equal(reopened.persistence.status().generation, committedGeneration);
  assert.equal(reopened.journal.status().operationCount, 3);
  assert.deepEqual(
    JSON.parse(await reopened.persistence.load()).damageReports,
    [
      { id: 'group-replay-a', title: 'first member' },
      { id: 'group-replay-b', title: 'second member' },
      { id: 'group-replay-c', title: 'third member' }
    ]
  );
});

test('transaction-group import with one conflicting member stays fail-closed until conflict resolution commits the entire group projection', async () => {
  const left = fixture('device_LEFT01');
  const right = fixture('device_RIGHT1');
  await left.persistence.ensureReady();
  await right.persistence.ensureReady();

  await left.persistence.save(JSON.stringify(state({
    damageReports: [{ id: 'group-shared', title: 'local version' }]
  })));
  await right.persistence.save(JSON.stringify(state({
    damageReports: [
      { id: 'group-shared', title: 'remote conflicting version' },
      { id: 'group-remote-only', title: 'remote independent member' }
    ]
  })));

  const envelope = await right.persistence.exportEnvelope();
  assert.equal(envelope.operations.length, 2);
  assert.equal(new Set(envelope.operations.map(row => row.transactionId)).size, 1);
  assert.deepEqual(
    envelope.operations.map(row => [row.transactionIndex, row.transactionSize]),
    [[0, 2], [1, 2]]
  );

  const imported = await left.persistence.importEnvelope(envelope);
  assert.equal(imported.ok, false);
  assert.equal(imported.reason, 'CONFLICTS_REQUIRE_RESOLUTION');
  assert.equal(imported.added, 2);
  assert.equal(imported.conflicts.length, 1);
  assert.equal(left.persistence.status().opened, false);
  assert.equal(left.journal.status().operationCount, 3);
  await assert.rejects(left.persistence.load(), { code: 'PROJECTION_CONFLICT' });

  const conflict = imported.conflicts[0];
  const resolved = await left.persistence.resolveConflict({
    entityType: conflict.entityType,
    entityId: conflict.entityId,
    action: 'upsert',
    record: { id: conflict.entityId, title: 'explicitly resolved version' },
    createdAt: '2026-12-11T00:00:04.000Z'
  });
  assert.equal(resolved.ok, true);
  assert.deepEqual(resolved.conflicts, []);
  const loaded = JSON.parse(await left.persistence.load());
  assert.deepEqual(loaded.damageReports, [
    { id: 'group-remote-only', title: 'remote independent member' },
    { id: 'group-shared', title: 'explicitly resolved version' }
  ]);
  assert.equal(left.persistence.status().opened, true);
  assert.equal(left.journal.status().operationCount, 4);
  assert.equal(left.journal.status().conflictCount, 0);
});



test('persistence facade exposes the atomic multi-entity conflict resolution API', async () => {
  const f = fixture('device_API_TEST');
  assert.equal(typeof f.persistence.resolveConflicts, 'function');
  await f.persistence.ensureReady();
  await assert.rejects(f.persistence.resolveConflicts([]), { code: 'INVALID_RESOLUTION_BATCH' });
});


function provenLegacyDailyState() {
  return state({
    settings: {
      year: '2027/2026',
      academicPeriod: { academicYear: '2027/2026', startDate: '2026-07-01', endDate: '2027-06-30' }
    },
    dailyReports: [
      { id: 'legacy-activity-a', date: '2026-12-10', no: '2027/2026-057', title: 'أ' },
      { id: 'legacy-activity-b', date: '2026-12-10', no: '2027/2026-057', title: 'ب' }
    ],
    dailyReportNumbers: { '2026-12-10': '2027/2026-057' },
    dailyReportSequences: { '2027/2026': 58 },
    dailyReportReservationLedgerVersion: 1,
    dailyReportReservationLedgerComplete: true,
    dailyReportReservations: [
      { date: '2026-12-10', academicYear: '2027/2026', number: '2027/2026-057', status: 'active' },
      { date: '2026-12-09', academicYear: '2027/2026', number: '2027/2026-056', status: 'deleted' }
    ]
  });
}

test('explicit daily report migration commits one aggregate and is idempotent', async () => {
  const legacy = provenLegacyDailyState();
  const snapshot = memoryStorage(JSON.stringify(legacy));
  const f = fixture('device_DAILY_MIGRATE', snapshot);
  await f.persistence.ensureReady();
  const before = JSON.parse(await f.persistence.load());
  assert.equal(Object.prototype.hasOwnProperty.call(before, 'dailyReportLedger'), false);

  const migrated = await f.persistence.migrateDailyReportLedger();
  assert.equal(migrated.ok, true);
  assert.equal(migrated.migrated, true);
  assert.equal(migrated.ledger.highWaterMarks['2027/2026'], 57);
  assert.equal(f.journal.status().operationCount, 1);

  const after = JSON.parse(await f.persistence.load());
  assert.equal(after.dailyReportLedger.activities.length, 2);
  assert.equal(after.dailyReportLedger.activities[0].id, 'legacy-activity-a');
  assert.equal(after.dailyReportLedger.activities[1].id, 'legacy-activity-b');
  assert.equal(after.dailyReportLedger.activities[0].reservationId, after.dailyReportLedger.activities[1].reservationId);

  const repeated = await f.persistence.migrateDailyReportLedger();
  assert.equal(repeated.ok, true);
  assert.equal(repeated.code, 'ALREADY_MIGRATED');
  assert.equal(repeated.migrated, false);
  assert.equal(f.journal.status().operationCount, 1);
});

test('failed daily report migration leaves the legacy daily data and journal unchanged', async () => {
  const legacy = state({
    settings: { year: '2027/2026' },
    dailyReports: [{ id: 'unproven-activity', date: '2026-12-10', no: '2027/2026-057' }],
    dailyReportNumbers: { '2026-12-10': '2027/2026-057' },
    dailyReportSequences: { '2027/2026': 58 }
  });
  const snapshot = memoryStorage(JSON.stringify(legacy));
  const f = fixture('device_DAILY_REJECT', snapshot);
  await f.persistence.ensureReady();
  const before = JSON.parse(await f.persistence.load());
  const journalCount = f.journal.status().operationCount;

  const result = await f.persistence.migrateDailyReportLedger();
  assert.equal(result.ok, false);
  assert.equal(result.code, 'HISTORICAL_RESERVATIONS_UNPROVABLE');
  const after = JSON.parse(await f.persistence.load());
  assert.equal(Object.prototype.hasOwnProperty.call(after, 'dailyReportLedger'), false);
  assert.deepEqual(after.dailyReports, before.dailyReports);
  assert.deepEqual(after.dailyReportNumbers, before.dailyReportNumbers);
  assert.deepEqual(after.dailyReportSequences, before.dailyReportSequences);
  assert.equal(f.journal.status().operationCount, journalCount);
});

test('interrupted daily report migration recovers from the committed journal aggregate', async () => {
  const snapshot = memoryStorage(JSON.stringify(provenLegacyDailyState()));
  const backing = journalStorage();
  const first = fixture('device_DAILY_CRASH', snapshot, backing);
  await first.persistence.ensureReady();
  snapshot.failWrite(true);
  await assert.rejects(first.persistence.migrateDailyReportLedger(), /simulated snapshot write failure/);
  assert.equal(first.journal.status().operationCount, 1);

  snapshot.failWrite(false);
  const reopened = fixture('device_DAILY_CRASH', snapshot, backing);
  const recovered = JSON.parse(await reopened.persistence.load());
  assert.equal(recovered.dailyReportLedger.schemaVersion, 2);
  assert.equal(recovered.dailyReportLedger.highWaterMarks['2027/2026'], 57);
  assert.equal(recovered.dailyReportLedger.activities.length, 2);
});


test('browser runtime exposes the explicit migration method after ordered module loading', () => {
  const fs = require('node:fs');
  const vm = require('node:vm');
  const path = require('node:path');
  const sandbox = {};
  sandbox.window = sandbox;
  const files = [
    'document-numbering.js',
    'daily-report-ledger.js',
    'daily-report-migration.js',
    'daily-report-ledger-adapter.js',
    'lan-sync-sha256.js',
    'lan-sync-v2-core.js',
    'lan-sync-v2-state-adapter.js',
    'lan-sync-v2-transaction-coordinator.js',
    'lan-sync-v2-persistence.js'
  ];
  for (const file of files) {
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, file), 'utf8'), sandbox, { filename: file });
  }
  assert.equal(typeof sandbox.window.MukhbiriLanSyncV2Persistence.createPersistence, 'function');
});


test('Android native lock adapter encloses every persistence facade operation and releases on rejected operations', async () => {
  const events = [];
  let activeToken = null;
  let nextToken = 0;
  const nativePlugin = {
    async acquireLock() {
      assert.equal(activeToken, null, 'one native transaction lock at a time');
      activeToken = (++nextToken).toString(16).padStart(32, '0');
      events.push(['acquire', activeToken]);
      return { token: activeToken };
    },
    async assertLock({ token }) {
      assert.equal(token, activeToken, 'assert must address the currently held native lock');
      events.push(['assert', token]);
      return { ok: true };
    },
    async reserveFence({ token }) {
      assert.equal(token, activeToken, 'fence reservation must address the currently held native lock');
      events.push(['fence', token]);
      return { ok: true, fence: 1 };
    },
    async releaseLock({ token }) {
      assert.equal(token, activeToken, 'release must address the currently held native lock');
      events.push(['release', token]);
      activeToken = null;
      return { released: true };
    }
  };
  const snapshotStorage = memoryStorage();
  const backing = journalStorage();
  const journal = createJournalStore({
    deviceId: 'device_ANDROID_LOCK',
    storage: backing,
    now: () => new Date('2026-12-11T00:00:00.000Z')
  });
  const persistence = createPersistence({
    journal,
    snapshotStorage,
    emptyState: state(),
    lockProvider: createAndroidMigrationLockProvider(nativePlugin)
  });

  await persistence.ensureReady();
  await persistence.load();
  await persistence.save(JSON.stringify(state()));
  await persistence.exportEnvelope();
  await persistence.migrateDailyReportLedger();
  await assert.rejects(persistence.importEnvelope({}));
  await assert.rejects(persistence.resolveConflict({}));
  await assert.rejects(persistence.resolveConflicts([]));

  const acquisitions = events.filter(([kind]) => kind === 'acquire').length;
  const assertions = events.filter(([kind]) => kind === 'assert').length;
  const releases = events.filter(([kind]) => kind === 'release').length;
  assert.equal(acquisitions, 8);
  assert.equal(assertions, acquisitions * 2 - 3, 'successful operations assert before and after; each of the three rejected operations asserts before failing');
  assert.equal(releases, acquisitions, 'even rejected operations must release their native lock');
  assert.equal(activeToken, null, 'no native lock remains held after the facade operations');
});


test('Android native lock adapter serializes persistence initialization, writes, imports, and conflict resolution', async () => {
  const calls = [];
  let sequence = 0;
  const native = {
    async acquireLock() {
      const token = (++sequence).toString(16).padStart(32, '0');
      calls.push(['acquire', token]);
      return { token };
    },
    async assertLock(input) { calls.push(['assert', input.token]); return { ok: true }; },
    async reserveFence(input) { calls.push(['fence', input.token]); return { ok: true, fence: 1 }; },
    async releaseLock(input) { calls.push(['release', input.token]); return { released: true }; }
  };
  const provider = createAndroidMigrationLockProvider(native);
  const local = fixture('device_NATIVE_LOCK', undefined, undefined, provider);
  await local.persistence.ensureReady();
  await local.persistence.save(JSON.stringify(state({ damageReports: [{ id: 'native-lock-save' }] })));
  await local.persistence.exportEnvelope();
  await local.persistence.load();
  assert.equal(calls.filter(call => call[0] === 'acquire').length, 4);
  assert.equal(calls.filter(call => call[0] === 'release').length, 4);
  for (const [, token] of calls.filter(call => call[0] === 'acquire')) {
    assert.ok(calls.some(call => call[0] === 'assert' && call[1] === token));
    assert.ok(calls.some(call => call[0] === 'release' && call[1] === token));
  }
});
