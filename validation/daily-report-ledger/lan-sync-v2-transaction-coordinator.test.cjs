'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createJournalStore } = require('./lan-sync-v2-journal');
const { createTransactionCoordinator } = require('./lan-sync-v2-transaction-coordinator');

const COLLECTIONS = [
  'damageReports', 'materialRequests', 'emailContacts', 'supplyRequests',
  'exitDocuments', 'loanDocuments', 'triFolds', 'customExperiments'
];

function state(overrides) {
  const value = Object.fromEntries(COLLECTIONS.map(key => [key, []]));
  value.dailyReports = [{ id: 'daily-keep', no: '004' }];
  value.inventory = { materials: { water: { id: 'water', qty: 3 } } };
  return Object.assign(value, overrides || {});
}

function memoryStorage(initial) {
  let value = initial === undefined ? null : initial;
  let failWrite = false;
  let mismatchReadback = false;
  return {
    async read() { return value; },
    async writeAtomic(next) {
      if (failWrite) throw new Error('simulated snapshot write failure');
      value = mismatchReadback ? next + ' ' : next;
    },
    raw() { return value; },
    failWrite(value) { failWrite = value; },
    mismatchReadback(value) { mismatchReadback = value; }
  };
}

function journalStorage() {
  let value = null;
  return {
    async read() { return value; },
    async writeAtomic(next) { value = next; },
    raw() { return value; }
  };
}

function fixture(snapshot, journalBacking, deviceId = 'coordinator_Device01') {
  const snapshotStorage = snapshot || memoryStorage();
  const backing = journalBacking || journalStorage();
  const journal = createJournalStore({
    deviceId,
    storage: backing,
    now: () => new Date('2026-12-10T15:00:00.000Z')
  });
  const coordinator = createTransactionCoordinator({
    journal,
    snapshotStorage,
    emptyState: state()
  });
  return { coordinator, snapshotStorage, journal, journalBacking: backing };
}

test('initializes an empty durable state and writes an integrity-protected snapshot envelope', async () => {
  const f = fixture();
  await f.coordinator.open();
  const loaded = JSON.parse(await f.coordinator.load());
  assert.deepEqual(loaded, state());
  const envelope = JSON.parse(f.snapshotStorage.raw());
  assert.equal(envelope.format, 'mukhbiri-lan-sync-state-snapshot');
  assert.equal(envelope.version, 1);
  assert.equal(envelope.generation, 1);
  assert.equal(typeof envelope.projectionDigest, 'string');
  assert.equal(typeof envelope.stateDigest, 'string');
  assert.equal(typeof envelope.digest, 'string');
});

test('migrates a legacy snapshot into the journal and preserves unsupported state', async () => {
  const legacy = state({ damageReports: [{ id: 'damage-1', title: 'قديم' }] });
  const f = fixture(memoryStorage(JSON.stringify(legacy)));
  await f.coordinator.open();
  const loaded = JSON.parse(await f.coordinator.load());
  assert.deepEqual(loaded.damageReports, legacy.damageReports);
  assert.deepEqual(loaded.dailyReports, legacy.dailyReports);
  assert.deepEqual(loaded.inventory, legacy.inventory);
  assert.ok(f.journal.status().operationCount > 0);
});

test('replays a committed journal after snapshot failure and retry does not duplicate operations', async () => {
  const f = fixture();
  await f.coordinator.open();
  const next = state({ damageReports: [{ id: 'damage-after-crash', title: 'محفوظ' }] });
  f.snapshotStorage.failWrite(true);
  await assert.rejects(f.coordinator.save(JSON.stringify(next)), /simulated snapshot write failure/);
  const committedCount = f.journal.status().operationCount;
  assert.ok(committedCount > 0);

  f.snapshotStorage.failWrite(false);
  const reopened = fixture(f.snapshotStorage, f.journalBacking);
  await reopened.coordinator.open();
  assert.deepEqual(JSON.parse(await reopened.coordinator.load()).damageReports, next.damageReports);
  const beforeRetry = reopened.journal.status().operationCount;
  await reopened.coordinator.save(JSON.stringify(next));
  assert.equal(reopened.journal.status().operationCount, beforeRetry);
});

test('serializes concurrent saves and leaves the last accepted state durable', async () => {
  const f = fixture();
  await f.coordinator.open();
  const first = state({ damageReports: [{ id: 'damage-1', title: 'الأول' }] });
  const second = state({ damageReports: [{ id: 'damage-2', title: 'الثاني' }] });
  await Promise.all([
    f.coordinator.save(JSON.stringify(first)),
    f.coordinator.save(JSON.stringify(second))
  ]);
  assert.deepEqual(JSON.parse(await f.coordinator.load()).damageReports, second.damageReports);
});

test('rejects snapshot read-back mismatch without reporting save success', async () => {
  const f = fixture();
  await f.coordinator.open();
  f.snapshotStorage.mismatchReadback(true);
  await assert.rejects(f.coordinator.save(JSON.stringify(state({
    damageReports: [{ id: 'damage-readback', title: 'x' }]
  }))), { code: 'SNAPSHOT_READBACK' });
});

test('fails closed on malformed snapshot instead of replacing it with empty state', async () => {
  const snapshot = memoryStorage('{malformed');
  const f = fixture(snapshot);
  await assert.rejects(f.coordinator.open(), { code: 'SNAPSHOT_CORRUPT' });
  assert.equal(snapshot.raw(), '{malformed');
});


test('coordinator exposes the same API in an Android/Windows-style browser runtime without Node globals', () => {
  const fs = require('node:fs');
  const vm = require('node:vm');
  const source = fs.readFileSync(require('node:path').join(__dirname, 'lan-sync-v2-transaction-coordinator.js'), 'utf8');
  for (const runtime of ['android-webview', 'windows-webview']) {
    const sandbox = {
      window: {
        MukhbiriLanSyncV2Core: require('./lan-sync-v2-core'),
        MukhbiriLanSyncStateAdapter: require('./lan-sync-v2-state-adapter')
      }
    };
    vm.runInNewContext(source, sandbox, { filename: runtime + ':lan-sync-v2-transaction-coordinator.js' });
    assert.equal(typeof sandbox.window.MukhbiriLanSyncTransactionCoordinator.createTransactionCoordinator, 'function');
    assert.equal(typeof sandbox.window.MukhbiriLanSyncTransactionCoordinator.validateEnvelope, 'function');
  }
});

test('Android and Windows HTML load transaction coordinator after dependencies and before application sync UI', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  for (const file of ['index.html', path.join('desktop-windows', 'index.html')]) {
    const html = fs.readFileSync(path.join(__dirname, file), 'utf8');
    const ordered = [
      'lan-sync-sha256.js',
      'lan-sync-v2-core.js',
      'lan-sync-v2-journal.js',
      'lan-sync-v2-state-adapter.js',
      'lan-sync-v2-transaction-coordinator.js',
      'lan-sync-ui.js'
    ];
    const positions = ordered.map(name => html.indexOf('<script src="' + name + '"></script>'));
    assert.ok(positions.every(position => position >= 0), file + ' must load every transaction dependency');
    assert.deepEqual(positions, positions.slice().sort((a, b) => a - b), file + ' script dependency order is invalid');
  }
});

test('Windows installer and UI asset synchronization include the transaction coordinator', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const packageJson = JSON.parse(fs.readFileSync(path.join(__dirname, 'desktop-windows', 'package.json'), 'utf8'));
  assert.ok(packageJson.build.files.includes('lan-sync-v2-transaction-coordinator.js'));
  assert.ok(packageJson.scripts.test.includes('../lan-sync-v2-transaction-coordinator.test.cjs'));
  const sync = fs.readFileSync(path.join(__dirname, 'desktop-windows', 'sync-ui-assets.js'), 'utf8');
  assert.match(sync, /lan-sync-v2-transaction-coordinator\.js/);
});


test('fails closed when a valid journal projection contains an entity ID mismatch', async () => {
  const backing = journalStorage();
  const journal = createJournalStore({
    deviceId: 'coordinator_Device01',
    storage: backing,
    now: () => new Date('2026-12-10T15:00:00.000Z')
  });
  await journal.open();
  await journal.appendBatch([{
    entityType: 'damageReport',
    entityId: 'expected-id',
    action: 'upsert',
    record: { id: 'different-id', title: 'invalid mapping' }
  }]);
  const f = fixture(memoryStorage(JSON.stringify(state())), backing);
  await assert.rejects(f.coordinator.open(), { code: 'ENTITY_ID_MISMATCH' });
});

test('fails closed when journal projection contains unresolved concurrent heads', async () => {
  const backing = journalStorage();
  const journal = createJournalStore({
    deviceId: 'coordinator_Device01',
    storage: backing,
    now: () => new Date('2026-12-10T15:00:00.000Z')
  });
  await journal.open();
  await journal.appendBatch([{
    entityType: 'damageReport',
    entityId: 'conflicted-id',
    action: 'upsert',
    record: { id: 'conflicted-id', title: 'local' }
  }]);
  const remoteOperation = {
    opId: 'remote_Device01:1',
    deviceId: 'remote_Device01',
    counter: 1,
    entityType: 'damageReport',
    entityId: 'conflicted-id',
    parents: [],
    action: 'upsert',
    record: { id: 'conflicted-id', title: 'remote' },
    createdAt: '2026-12-10T15:00:00.000Z'
  };
  const core = require('./lan-sync-v2-core');
  await journal.importEnvelope(core.createEnvelope({
    schemaVersion: 1,
    deviceId: 'remote_Device01',
    updatedAt: '2026-12-10T15:00:00.000Z',
    operations: [remoteOperation]
  }));
  const f = fixture(memoryStorage(JSON.stringify(state())), backing);
  await assert.rejects(f.coordinator.open(), { code: 'PROJECTION_CONFLICT' });
});

test('rejects coordinated snapshot schema versions it does not understand', async () => {
  const f = fixture();
  await f.coordinator.open();
  const envelope = JSON.parse(f.snapshotStorage.raw());
  envelope.version = 99;
  const snapshot = memoryStorage(JSON.stringify(envelope));
  const reopened = fixture(snapshot, f.journalBacking);
  await assert.rejects(reopened.coordinator.open(), { code: 'SNAPSHOT_SCHEMA' });
});


test('recovers a snapshot committed just before an interrupted save response without duplicating journal operations', async () => {
  let value = null;
  let interruptAfterWrite = false;
  const snapshotStorage = {
    async read() { return value; },
    async writeAtomic(next) {
      value = next;
      if (interruptAfterWrite) {
        interruptAfterWrite = false;
        throw new Error('simulated interruption after AtomicFile snapshot commit');
      }
    },
    raw() { return value; }
  };
  const f = fixture(snapshotStorage);
  await f.coordinator.open();
  const next = state({ damageReports: [{ id: 'snapshot-committed-before-response', title: 'recoverable' }] });
  interruptAfterWrite = true;
  await assert.rejects(
    f.coordinator.save(JSON.stringify(next)),
    /simulated interruption after AtomicFile snapshot commit/
  );
  const committedEnvelope = JSON.parse(snapshotStorage.raw());
  assert.deepEqual(committedEnvelope.state.damageReports, next.damageReports);
  const committedCount = f.journal.status().operationCount;

  const reopened = fixture(snapshotStorage, f.journalBacking);
  await reopened.coordinator.open();
  assert.deepEqual(JSON.parse(await reopened.coordinator.load()).damageReports, next.damageReports);
  assert.equal(reopened.journal.status().operationCount, committedCount);
  await reopened.coordinator.save(JSON.stringify(next));
  assert.equal(reopened.journal.status().operationCount, committedCount);
});


test('multiple entity conflicts resolve in one transaction and snapshot only after the full batch', async () => {
  const left = fixture(undefined, undefined, 'coordinator_LEFT01');
  const right = fixture(undefined, undefined, 'coordinator_RIGHT1');
  await left.coordinator.open();
  await right.coordinator.open();

  await left.coordinator.save(JSON.stringify(state({
    damageReports: [{ id: 'group-damage', title: 'left damage' }],
    materialRequests: [{ id: 'group-request', quantity: 1 }]
  })));
  await right.coordinator.save(JSON.stringify(state({
    damageReports: [{ id: 'group-damage', title: 'right damage' }],
    materialRequests: [{ id: 'group-request', quantity: 2 }]
  })));

  const imported = await left.coordinator.importEnvelope(await right.coordinator.exportEnvelope());
  assert.equal(imported.ok, false);
  assert.equal(imported.conflicts.length, 2);

  const resolved = await left.coordinator.resolveConflicts(imported.conflicts.map(conflict => ({
    entityType: conflict.entityType,
    entityId: conflict.entityId,
    action: 'upsert',
    record: conflict.entityType === 'damageReport'
      ? { id: conflict.entityId, title: 'resolved damage' }
      : { id: conflict.entityId, quantity: 3 }
  })));
  assert.equal(resolved.ok, true);
  assert.equal(resolved.operations.length, 2);
  assert.equal(resolved.operations[0].transactionId, resolved.operations[1].transactionId);
  assert.equal(resolved.operations[0].transactionSize, 2);
  assert.equal(resolved.operations[0].transactionIndex, 0);
  assert.equal(resolved.operations[1].transactionIndex, 1);
  assert.equal(resolved.conflicts.length, 0);

  const loaded = JSON.parse(await left.coordinator.load());
  assert.deepEqual(loaded.damageReports, [{ id: 'group-damage', title: 'resolved damage' }]);
  assert.deepEqual(loaded.materialRequests, [{ id: 'group-request', quantity: 3 }]);
  assert.equal(left.coordinator.status().opened, true);
});


test('migration commit checks source generation and exact source under coordinator serialization', async () => {
  const f = fixture();
  await f.coordinator.open();
  const sourceText = await f.coordinator.load();
  const generation = f.coordinator.status().generation;
  const lockContext = { async assertCurrent() {} };
  const ledger = require('./daily-report-ledger');
  const migrated = ledger.apply(ledger.createState(), {
    id: 'migration-commit', type: 'reserve', date: '2026-12-18',
    academicYear: '2027/2026',
    activity: { id: 'migration-activity', title: 'Migration commit' }
  });
  assert.equal(migrated.ok, true);
  const next = Object.assign({}, JSON.parse(sourceText), {
    dailyReportLedger: migrated.state
  });
  const result = await f.coordinator.commitMigration({
    expectedGeneration: generation,
    fence: 1,
    operationId: 'a'.repeat(32),
    sourceSha256: require('node:crypto').createHash('sha256').update(sourceText).digest('hex'),
    sourceText,
    backupSha256: 'b'.repeat(64),
    lockContext,
    nextText: JSON.stringify(next)
  });
  assert.equal(result.status, 'COMMITTED');
  assert.equal(result.generation, generation + 1);
  assert.deepEqual(JSON.parse(await f.coordinator.load()).dailyReportLedger, next.dailyReportLedger);
});

test('migration commit rejects stale generation without appending journal operations', async () => {
  const f = fixture();
  await f.coordinator.open();
  const sourceText = await f.coordinator.load();
  const generation = f.coordinator.status().generation;
  await f.coordinator.save(JSON.stringify(state({ damageReports: [{ id: 'newer', title: 'newer state' }] })));
  const before = f.journal.status().operationCount;
  const result = await f.coordinator.commitMigration({
    expectedGeneration: generation,
    fence: 1,
    operationId: 'c'.repeat(32),
    sourceSha256: require('node:crypto').createHash('sha256').update(sourceText).digest('hex'),
    sourceText,
    backupSha256: 'd'.repeat(64),
    lockContext: { async assertCurrent() {} },
    nextText: JSON.stringify(Object.assign({}, JSON.parse(sourceText), { dailyReportLedger: { schemaVersion: 2 } }))
  });
  assert.equal(result.status, 'STALE_GENERATION');
  assert.equal(f.journal.status().operationCount, before);
});

test('migration commit fails closed when the held platform lock is no longer current', async () => {
  const f = fixture();
  await f.coordinator.open();
  const sourceText = await f.coordinator.load();
  const generation = f.coordinator.status().generation;
  await assert.rejects(f.coordinator.commitMigration({
    expectedGeneration: generation,
    fence: 1,
    operationId: 'e'.repeat(32),
    sourceSha256: require('node:crypto').createHash('sha256').update(sourceText).digest('hex'),
    sourceText,
    backupSha256: 'f'.repeat(64),
    lockContext: { async assertCurrent() { throw Object.assign(new Error('lost lock'), { code: 'LOCK_STALE' }); } },
    nextText: JSON.stringify(Object.assign({}, JSON.parse(sourceText), { dailyReportLedger: { schemaVersion: 2 } }))
  }), { code: 'LOCK_STALE' });
  assert.equal(f.coordinator.status().generation, generation);
});
