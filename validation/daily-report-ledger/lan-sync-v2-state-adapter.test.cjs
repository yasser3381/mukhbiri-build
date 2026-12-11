'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { diffSupportedState } = require('./lan-sync-v2-state-adapter');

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
  for (const bundle of [source, windowsSource]) {
    const sandbox = { window: {} };
    vm.runInNewContext(bundle, sandbox, { filename: 'lan-sync-v2-state-adapter.js' });
    assert.equal(typeof sandbox.window.MukhbiriLanSyncStateAdapter.diffSupportedState, 'function');
  }
  for (const file of ['index.html', path.join('desktop-windows', 'index.html')]) {
    const html = fs.readFileSync(path.join(__dirname, file), 'utf8');
    assert.match(html, /<script src="lan-sync-v2-state-adapter\.js"><\/script>/);
    assert.ok(html.indexOf('lan-sync-v2-state-adapter.js') < html.indexOf('lan-sync-ui.js'));
  }
});

test('Windows installer explicitly packages the shared state adapter', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const config = JSON.parse(fs.readFileSync(path.join(__dirname, 'desktop-windows', 'package.json'), 'utf8'));
  assert.ok(config.build.files.includes('lan-sync-v2-state-adapter.js'));
  assert.ok(config.scripts.test.includes('../lan-sync-v2-state-adapter.test.cjs'));
});

test('Windows UI asset sync copies the shared state adapter before packaging', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const source = fs.readFileSync(path.join(__dirname, 'desktop-windows', 'sync-ui-assets.js'), 'utf8');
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
