'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { diffSupportedState } = require('./lan-sync-v2-state-adapter');
const ledger = require('./daily-report-ledger');
const { createTestTransactionLockProvider } = require('./test-transaction-lock-provider.cjs');

function state(overrides) {
  return Object.assign({
    damageReports: [],
    materialRequests: [],
    emailContacts: [],
    supplyRequests: [],
    exitDocuments: [],
    loanDocuments: [],
    triFolds: [],
    customExperiments: []
  }, overrides || {});
}

test('initial state creates upserts only for explicitly supported records', () => {
  const next = state({
    damageReports: [{ id: 'damage-1', no: 'D-1' }],
    materialRequests: [{ id: 'request-1', name: 'مواد' }],
    assetRegister: [{ id: 'asset-ignored' }]
  });
  const changes = diffSupportedState(null, next);
  assert.deepEqual(changes.map(x => [x.entityType, x.entityId, x.action]), [
    ['damageReport', 'damage-1', 'upsert'],
    ['materialRequest', 'request-1', 'upsert']
  ]);
  assert.equal(changes.some(x => x.entityId === 'asset-ignored'), false);
});

test('updates compare canonical record content and ignore object key order', () => {
  const before = state({ damageReports: [{ id: 'damage-1', a: 1, nested: { x: 1, y: 2 } }] });
  const same = state({ damageReports: [{ nested: { y: 2, x: 1 }, a: 1, id: 'damage-1' }] });
  assert.deepEqual(diffSupportedState(before, same), []);

  const changed = state({ damageReports: [{ id: 'damage-1', a: 2, nested: { x: 1, y: 2 } }] });
  const changes = diffSupportedState(before, changed);
  assert.equal(changes.length, 1);
  assert.equal(changes[0].action, 'upsert');
  assert.equal(changes[0].record.a, 2);
});

test('deletions become tombstone changes and are not silently omitted', () => {
  const before = state({ emailContacts: [{ id: 'contact-1', email: 'a@example.test' }] });
  const after = state();
  assert.deepEqual(diffSupportedState(before, after), [
    { entityType: 'emailContact', entityId: 'contact-1', action: 'delete' }
  ]);
});

test('multi-record additions, edits and removals are deterministically ordered', () => {
  const before = state({ customExperiments: [{ id: 'exp-2', title: 'قديم' }, { id: 'exp-3', title: 'محذوف' }] });
  const after = state({ customExperiments: [{ id: 'exp-2', title: 'جديد' }, { id: 'exp-1', title: 'مضاف' }] });
  const changes = diffSupportedState(before, after);
  assert.deepEqual(changes.map(x => [x.entityId, x.action]), [
    ['exp-1', 'upsert'],
    ['exp-2', 'upsert'],
    ['exp-3', 'delete']
  ]);
});

test('missing collections, missing IDs and duplicate IDs fail closed', () => {
  assert.throws(() => diffSupportedState(null, { damageReports: [] }), { code: 'UNSUPPORTED_COLLECTION_SHAPE' });
  assert.throws(() => diffSupportedState(null, state({ damageReports: [{ no: 'missing-id' }] })), { code: 'MISSING_STABLE_ID' });
  assert.throws(() => diffSupportedState(null, state({ damageReports: [{ id: 'same' }, { id: 'same' }] })), { code: 'DUPLICATE_STABLE_ID' });
});

test('the adapter detaches emitted records from caller-owned state', () => {
  const input = state({ loanDocuments: [{ id: 'loan-1', history: [{ action: 'issued' }] }] });
  const changes = diffSupportedState(null, input);
  input.loanDocuments[0].history[0].action = 'mutated';
  assert.equal(changes[0].record.history[0].action, 'issued');
});

test('excluded coupled domains are never converted to independent operations', () => {
  const before = state({ dailyReports: [{ id: 'daily-1', no: '001' }], dailyReportNumbers: { '2026-12-01': '001' } });
  const after = state({ dailyReports: [{ id: 'daily-1', no: '002' }], dailyReportNumbers: { '2026-12-01': '002' } });
  assert.deepEqual(diffSupportedState(before, after), []);
});

test('adapter changes are accepted by the durable journal engine and produce tombstones', async () => {
  const { createJournalStore } = require('./lan-sync-v2-journal');
  let persisted = null;
  const journal = createJournalStore({
    deviceId: 'adapter_Device01',
    storage: {
      async read() { return persisted; },
      async writeAtomic(text) { persisted = text; }
    },
    now: () => new Date('2026-12-10T13:00:00.000Z')
  });
  await journal.open();

  const initial = state({
    damageReports: [{ id: 'damage-1', no: 'D-1', details: 'قديم' }],
    emailContacts: [{ id: 'contact-1', email: 'old@example.test' }]
  });
  const firstChanges = diffSupportedState(null, initial);
  const firstOps = await journal.appendBatch(firstChanges);
  assert.equal(firstOps.length, 2);

  const next = state({
    damageReports: [{ id: 'damage-1', no: 'D-1', details: 'معدل' }]
  });
  const nextChanges = diffSupportedState(initial, next);
  const nextOps = await journal.appendBatch(nextChanges);
  assert.equal(nextOps.length, 2);
  assert.deepEqual(nextOps.map(x => x.action).sort(), ['delete', 'upsert']);
  assert.equal(nextOps.find(x => x.entityId === 'damage-1').parents.length, 1);
  assert.equal(nextOps.find(x => x.entityId === 'contact-1').action, 'delete');

  const reopened = createJournalStore({
    deviceId: 'adapter_Device01',
    storage: {
      async read() { return persisted; },
      async writeAtomic(text) { persisted = text; }
    }
  });
  await reopened.open();
  const merged = require('./lan-sync-v2-core').mergeOperations(reopened.getOperations(), []);
  assert.equal(merged.entities.find(x => x.entityId === 'damage-1').record.details, 'معدل');
  assert.equal(merged.entities.find(x => x.entityId === 'contact-1').status, 'deleted');
});

test('unchanged supported collections emit no duplicate operations on repeated saves', () => {
  const snapshot = state({ supplyRequests: [{ id: 'supply-1', quantity: 3 }] });
  assert.deepEqual(diffSupportedState(snapshot, snapshot), []);
  assert.deepEqual(diffSupportedState(snapshot, JSON.parse(JSON.stringify(snapshot))), []);
});


test('browser bundle exposes the same adapter in Android and Windows WebViews', () => {
  const fs = require('node:fs');
  const vm = require('node:vm');
  const path = require('node:path');
  const source = fs.readFileSync(path.join(__dirname, 'lan-sync-v2-state-adapter.js'), 'utf8');
  const windowsSource = fs.readFileSync(path.join(__dirname, 'desktop-windows', 'lan-sync-v2-state-adapter.js'), 'utf8');
  assert.equal(windowsSource, source, 'Android and Windows adapter sources must remain byte-identical');
  const ledgerSource = fs.readFileSync(path.join(__dirname, 'daily-report-ledger.js'), 'utf8');
  for (const bundle of [source, windowsSource]) {
    const sandbox = { window: {} };
    vm.runInNewContext(ledgerSource, sandbox, { filename: 'daily-report-ledger.js' });
    vm.runInNewContext(bundle, sandbox, { filename: 'lan-sync-v2-state-adapter.js' });
    assert.equal(typeof sandbox.window.MukhbiriDailyReportLedger.validate, 'function');
    assert.equal(typeof sandbox.window.MukhbiriLanSyncStateAdapter.diffSupportedState, 'function');
  }
  for (const file of ['index.html', path.join('desktop-windows', 'index.html')]) {
    const html = fs.readFileSync(path.join(__dirname, file), 'utf8');
    assert.match(html, /<script src="daily-report-ledger\.js"><\/script>/);
    assert.match(html, /<script src="lan-sync-v2-state-adapter\.js"><\/script>/);
    assert.ok(html.indexOf('daily-report-ledger.js') < html.indexOf('lan-sync-v2-state-adapter.js'));
    assert.ok(html.indexOf('lan-sync-v2-state-adapter.js') < html.indexOf('lan-sync-ui.js'));
  }
});

test('Windows installer explicitly packages the shared state adapter', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const config = JSON.parse(fs.readFileSync(path.join(__dirname, 'desktop-windows', 'package.json'), 'utf8'));
  assert.ok(config.build.files.includes('daily-report-ledger.js'));
  assert.ok(config.build.files.includes('lan-sync-v2-state-adapter.js'));
  assert.ok(config.scripts.test.includes('../lan-sync-v2-state-adapter.test.cjs'));
});

test('Windows UI asset sync copies the shared state adapter before packaging', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const source = fs.readFileSync(path.join(__dirname, 'desktop-windows', 'sync-ui-assets.js'), 'utf8');
  assert.match(source, /'daily-report-ledger\.js'/);
  assert.match(source, /'lan-sync-v2-state-adapter\.js'/);
});


test('journal projection replays supported entities losslessly and idempotently', () => {
  const { applyJournalProjection } = require('./lan-sync-v2-state-adapter');
  const base = state({
    damageReports: [{ id: 'damage-old', details: 'قديم' }],
    materialRequests: [{ id: 'request-keep', quantity: 2 }],
    dailyReports: [{ id: 'daily-keep', no: '001' }],
    inventory: { materials: { 'ماء': { id: 'mat-1', opening: 4 } } },
    settings: { year: '2026/2027' }
  });
  const projection = {
    entities: [
      { entityType: 'damageReport', entityId: 'damage-old', status: 'deleted', record: null },
      { entityType: 'damageReport', entityId: 'damage-new', status: 'current', record: { id: 'damage-new', details: 'مستعاد' } },
      { entityType: 'materialRequest', entityId: 'request-keep', status: 'current', record: { id: 'request-keep', quantity: 9 } }
    ],
    conflicts: [], quarantined: []
  };
  const once = applyJournalProjection(base, projection);
  const twice = applyJournalProjection(once, projection);
  assert.deepEqual(once, twice);
  assert.deepEqual(once.damageReports, [{ id: 'damage-new', details: 'مستعاد' }]);
  assert.deepEqual(once.materialRequests, [{ id: 'request-keep', quantity: 9 }]);
  assert.deepEqual(once.dailyReports, base.dailyReports);
  assert.deepEqual(once.inventory, base.inventory);
  assert.deepEqual(once.settings, base.settings);
  assert.deepEqual(base.damageReports, [{ id: 'damage-old', details: 'قديم' }], 'replay must not mutate the caller snapshot');
});

test('journal projection refuses conflicts, quarantine, unknown domains, and mismatched record IDs', () => {
  const { applyJournalProjection } = require('./lan-sync-v2-state-adapter');
  const base = state();
  assert.throws(() => applyJournalProjection(base, { entities: [], conflicts: [{}], quarantined: [] }), { code: 'PROJECTION_CONFLICT' });
  assert.throws(() => applyJournalProjection(base, { entities: [], conflicts: [], quarantined: [{}] }), { code: 'PROJECTION_QUARANTINED' });
  assert.throws(() => applyJournalProjection(base, {
    entities: [{ entityType: 'asset', entityId: 'asset-1', status: 'current', record: { id: 'asset-1' } }],
    conflicts: [], quarantined: []
  }), { code: 'UNSUPPORTED_ENTITY_TYPE' });
  assert.throws(() => applyJournalProjection(base, {
    entities: [{ entityType: 'damageReport', entityId: 'damage-1', status: 'current', record: { id: 'different' } }],
    conflicts: [], quarantined: []
  }), { code: 'ENTITY_ID_MISMATCH' });
});


test('legacy snapshots without the ledger remain readable and do not synthesize a migration', () => {
  const legacy = state({ dailyReports: [{ id: 'legacy-report', no: '004' }] });
  assert.deepEqual(diffSupportedState(null, legacy), []);
  assert.equal(Object.prototype.hasOwnProperty.call(legacy, 'dailyReportLedger'), false);
});

test('all daily-report ledger mutations become exactly one fixed-identity aggregate upsert', () => {
  const ledger = require('./daily-report-ledger');
  const first = ledger.apply(ledger.createState(), {
    id: 'reserve-a', type: 'reserve', date: '2026-12-11',
    academicYear: '2027/2026', activity: { id: 'activity-a', title: 'نشاط أول' }
  });
  assert.equal(first.ok, true);
  const before = state({ dailyReportLedger: first.state });
  const second = ledger.apply(first.state, {
    id: 'reserve-b', type: 'reserve', date: '2026-12-11',
    academicYear: '2027/2026', activity: { id: 'activity-b', title: 'نشاط ثان' }
  });
  assert.equal(second.ok, true);
  const after = state({ dailyReportLedger: second.state });
  const changes = diffSupportedState(before, after);
  assert.equal(changes.length, 1);
  assert.deepEqual(
    [changes[0].entityType, changes[0].entityId, changes[0].action],
    ['dailyReportLedger', 'daily-report-ledger:v2', 'upsert']
  );
  assert.deepEqual(changes[0].record, second.state);
});

test('the aggregate ledger is validated, detached, and cannot be removed by a normal save', () => {
  const ledger = require('./daily-report-ledger');
  const valid = ledger.createState();
  const expected = JSON.parse(JSON.stringify(valid));
  const removalBaseline = JSON.parse(JSON.stringify(valid));
  const next = state({ dailyReportLedger: valid });
  const changes = diffSupportedState(null, next);
  next.dailyReportLedger.reservations.push({ id: 'mutated' });
  assert.deepEqual(changes[0].record, expected);
  assert.throws(() => diffSupportedState(null, state({ dailyReportLedger: { schemaVersion: 1, reservations: 'bad', activities: [], appliedOperationIds: [] } })), { code: 'INVALID_DAILY_REPORT_LEDGER' });
  assert.throws(() => diffSupportedState(state({ dailyReportLedger: removalBaseline }), state()), { code: 'LEDGER_REMOVAL_FORBIDDEN' });
});

test('journal projection restores one validated aggregate idempotently without mutating the legacy snapshot', () => {
  const { applyJournalProjection } = require('./lan-sync-v2-state-adapter');
  const ledger = require('./daily-report-ledger');
  const aggregate = ledger.apply(ledger.createState(), {
    id: 'reserve-projection', type: 'reserve', date: '2026-12-11',
    academicYear: '2027/2026', activity: { id: 'activity-projection' }
  }).state;
  const base = state({ dailyReports: [{ id: 'old-report', no: '003' }] });
  const projection = {
    entities: [{
      entityType: 'dailyReportLedger',
      entityId: 'daily-report-ledger:v2',
      status: 'current',
      record: aggregate
    }],
    conflicts: [],
    quarantined: []
  };
  const once = applyJournalProjection(base, projection);
  const twice = applyJournalProjection(once, projection);
  assert.deepEqual(once, twice);
  assert.deepEqual(once.dailyReportLedger, aggregate);
  assert.equal(Object.prototype.hasOwnProperty.call(base, 'dailyReportLedger'), false);
  assert.throws(() => applyJournalProjection(base, {
    entities: [{ entityType: 'dailyReportLedger', entityId: 'daily-report-ledger:v2', status: 'deleted', record: null }],
    conflicts: [], quarantined: []
  }), { code: 'LEDGER_TOMBSTONE_FORBIDDEN' });
  assert.throws(() => applyJournalProjection(base, {
    entities: [{ entityType: 'dailyReportLedger', entityId: 'wrong-id', status: 'current', record: aggregate }],
    conflicts: [], quarantined: []
  }), { code: 'LEDGER_ENTITY_ID_MISMATCH' });
});


test('one aggregate fits the journal 1 MiB record boundary and oversized aggregate writes nothing', async () => {
  const core = require('./lan-sync-v2-core');
  const { createJournalStore } = require('./lan-sync-v2-journal');
  const empty = require('./daily-report-ledger').createState();
  const record = { ...empty, payload: '' };
  const emptyBytes = Buffer.byteLength(core.canonicalize(record), 'utf8');
  record.payload = 'x'.repeat(core.MAX_RECORD_BYTES - emptyBytes);
  assert.equal(Buffer.byteLength(core.canonicalize(record), 'utf8'), core.MAX_RECORD_BYTES);

  let persisted = null;
  const journal = createJournalStore({
    deviceId: 'ledger_SizeCheck1',
    storage: {
      async read() { return persisted; },
      async writeAtomic(text) { persisted = text; }
    },
    now: () => new Date('2026-12-11T12:00:00.000Z')
  });
  await journal.open();
  const accepted = diffSupportedState(null, state({ dailyReportLedger: record }));
  assert.equal(accepted.length, 1);
  await journal.appendBatch(accepted);
  const committed = persisted;

  const oversized = { ...record, payload: record.payload + 'x' };
  const rejected = diffSupportedState(state({ dailyReportLedger: record }), state({ dailyReportLedger: oversized }));
  assert.equal(rejected.length, 1);
  await assert.rejects(journal.appendBatch(rejected), { code: 'INVALID_OPERATION' });
  assert.equal(persisted, committed, 'oversized aggregate must not change durable journal bytes');
});


test('persistence replays the single ledger aggregate after a crash between journal and snapshot commits', async () => {
  const { createJournalStore } = require('./lan-sync-v2-journal');
  const { createPersistence } = require('./lan-sync-v2-persistence');
  const ledger = require('./daily-report-ledger');
  let journalBytes = null;
  let snapshotBytes = null;
  let failSnapshotWrite = false;
  const journalStorage = {
    async read() { return journalBytes; },
    async writeAtomic(text) { journalBytes = text; }
  };
  const snapshotStorage = {
    async read() { return snapshotBytes; },
    async writeAtomic(text) {
      if (failSnapshotWrite) throw new Error('simulated aggregate snapshot interruption');
      snapshotBytes = text;
    }
  };
  function openPersistence() {
    const journal = createJournalStore({
      deviceId: 'ledger_CrashTest01',
      storage: journalStorage,
      now: () => new Date('2026-12-11T13:00:00.000Z')
    });
    return createPersistence({ journal, snapshotStorage, emptyState: state(), lockProvider: createTestTransactionLockProvider(journalStorage) });
  }

  const first = openPersistence();
  await first.save(JSON.stringify(state()));
  const originalSnapshot = snapshotBytes;
  const aggregate = ledger.apply(ledger.createState(), {
    id: 'crash-reserve', type: 'reserve', date: '2026-12-11',
    academicYear: '2027/2026', activity: { id: 'crash-activity', title: 'حفظ ذري' }
  }).state;

  failSnapshotWrite = true;
  await assert.rejects(
    first.save(JSON.stringify(state({ dailyReportLedger: aggregate }))),
    /simulated aggregate snapshot interruption/
  );
  assert.equal(first.status().operationCount, 1);
  assert.equal(snapshotBytes, originalSnapshot, 'failed snapshot write must leave prior snapshot intact');

  failSnapshotWrite = false;
  const reopened = openPersistence();
  const restored = JSON.parse(await reopened.load());
  assert.deepEqual(restored.dailyReportLedger, aggregate);
  assert.equal(reopened.status().operationCount, 1);
});


test('ledger v2 preserves explicit high-water marks after gaps, deletion, and reload', () => {
  let state = ledger.createState();
  state.highWaterMarks['2027/2026'] = 57;
  assert.equal(ledger.validate(state).ok, true);
  const reserved = ledger.apply(state, {
    id: 'after-gap', type: 'reserve', date: '2026-12-12',
    academicYear: '2027/2026', activity: { id: 'after-gap-activity' }
  });
  assert.equal(reserved.ok, true);
  assert.equal(reserved.number, 58);
  let deleted = ledger.apply(reserved.state, {
    id: 'delete-after-gap', type: 'delete-activity', activityId: 'after-gap-activity'
  });
  assert.equal(deleted.ok, true);
  const restored = JSON.parse(JSON.stringify(deleted.state));
  const next = ledger.apply(restored, {
    id: 'next-after-reload', type: 'reserve', date: '2026-12-13',
    academicYear: '2027/2026', activity: { id: 'next-after-reload-activity' }
  });
  assert.equal(next.ok, true);
  assert.equal(next.number, 59);
  assert.equal(next.state.highWaterMarks['2027/2026'], 59);
});

test('correction raises high-water and rejects unproven lower numbers', () => {
  let state = ledger.apply(ledger.createState(), {
    id: 'high-water-correction-reserve', type: 'reserve', date: '2026-12-12',
    academicYear: '2027/2026', activity: { id: 'high-water-correction-activity' }
  }).state;
  state = ledger.apply(state, {
    id: 'raise-number', type: 'correct', reservationId: 'reservation:high-water-correction-reserve', number: 25
  }).state;
  assert.equal(state.highWaterMarks['2027/2026'], 25);
  const lower = ledger.apply(state, {
    id: 'lower-number', type: 'correct', reservationId: 'reservation:high-water-correction-reserve', number: 12
  });
  assert.equal(lower.ok, false);
  assert.equal(lower.reason, 'number-below-high-water');
  assert.equal(state.highWaterMarks['2027/2026'], 25);
  const next = ledger.apply(state, {
    id: 'reserve-after-lower', type: 'reserve', date: '2026-12-13',
    academicYear: '2027/2026', activity: { id: 'after-lower-activity' }
  });
  assert.equal(next.number, 26);
});

test('ledger v2 validation rejects missing, malformed, or regressed high-water marks', () => {
  const valid = ledger.apply(ledger.createState(), {
    id: 'high-water-validation', type: 'reserve', date: '2026-12-12',
    academicYear: '2027/2026', activity: { id: 'high-water-validation-activity' }
  }).state;
  const missing = JSON.parse(JSON.stringify(valid));
  delete missing.highWaterMarks['2027/2026'];
  assert.equal(ledger.validate(missing).reason, 'high-water');
  const regressed = JSON.parse(JSON.stringify(valid));
  regressed.highWaterMarks['2027/2026'] = 0;
  assert.equal(ledger.validate(regressed).reason, 'high-water');
  const malformed = JSON.parse(JSON.stringify(valid));
  malformed.highWaterMarks['not-a-year'] = 8;
  assert.equal(ledger.validate(malformed).reason, 'high-water');
});

test('explicit v1 upgrade requires and preserves supplied high-water marks', () => {
  const v1 = {
    schemaVersion: 1,
    reservations: [{
      id: 'legacy-reservation', date: '2026-12-10', academicYear: '2027/2026',
      number: 4, retiredNumbers: [3], status: 'deleted'
    }],
    activities: [],
    appliedOperationIds: ['legacy-op']
  };
  const rejectedMissing = ledger.upgradeV1State(v1, {});
  assert.equal(rejectedMissing.ok, false);
  assert.equal(rejectedMissing.reason, 'high-water');
  const rejectedLow = ledger.upgradeV1State(v1, { '2027/2026': 3 });
  assert.equal(rejectedLow.ok, false);
  const upgraded = ledger.upgradeV1State(v1, { '2027/2026': 41, '2028/2027': 9 });
  assert.equal(upgraded.ok, true);
  assert.equal(upgraded.state.schemaVersion, 2);
  assert.deepEqual(upgraded.state.highWaterMarks, { '2027/2026': 41, '2028/2027': 9 });
  assert.equal(ledger.validate(upgraded.state).ok, true);
  const next = ledger.apply(upgraded.state, {
    id: 'reserve-after-v1-upgrade', type: 'reserve', date: '2026-12-11',
    academicYear: '2027/2026', activity: { id: 'after-upgrade-activity' }
  });
  assert.equal(next.number, 42);
});
