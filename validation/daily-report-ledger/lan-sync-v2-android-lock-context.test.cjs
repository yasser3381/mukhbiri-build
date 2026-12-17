'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createAndroidJournalStorage } = require('./lan-sync-v2-android-storage');
const { createAndroidSnapshotStorage } = require('./lan-sync-v2-android-snapshot-storage');
const { createJournalStore } = require('./lan-sync-v2-journal');
const { createPersistence } = require('./lan-sync-v2-persistence');

function makeState() {
  return {
    damageReports: [], materialRequests: [], emailContacts: [], supplyRequests: [],
    exitDocuments: [], loanDocuments: [], triFolds: [], customExperiments: [],
    dailyReports: [{ id: 'daily-lock-context', no: '001' }],
    inventory: { materials: { water: { id: 'water', qty: 4 } } }
  };
}

function createLockedOwnerData() {
  const values = new Map();
  const calls = [];
  let activeToken = null;
  let serial = 0;
  const lockProvider = {
    async acquire() {
      const token = 'native-lock-' + (++serial);
      activeToken = token;
      let closed = false;
      return {
        async assertCurrent() {
          assert.equal(closed, false, 'IO must finish before the native lock closes');
          assert.equal(activeToken, token, 'the operation must retain its acquired lock');
        },
        getNativeToken() { return closed ? null : token; },
        async close() {
          assert.equal(activeToken, token);
          closed = true;
          activeToken = null;
        }
      };
    }
  };
  const ownerData = {
    async ownerDataExists(type, id, context) {
      assert.equal(context.getNativeToken(), activeToken);
      calls.push({ method: 'exists', type, id, token: context.getNativeToken() });
      return values.has(type + ':' + id);
    },
    async ownerDataRead(type, id, context) {
      assert.equal(context.getNativeToken(), activeToken);
      calls.push({ method: 'read', type, id, token: context.getNativeToken() });
      return { data: values.get(type + ':' + id) };
    },
    async ownerDataWrite(type, id, data, context) {
      assert.equal(context.getNativeToken(), activeToken);
      calls.push({ method: 'write', type, id, token: context.getNativeToken() });
      values.set(type + ':' + id, data);
      return { ok: true };
    }
  };
  return { ownerData, lockProvider, calls };
}

test('Android journal and snapshot adapters fail closed without a persistence lock context', async () => {
  const { ownerData } = createLockedOwnerData();
  const journal = createAndroidJournalStorage(ownerData);
  const snapshot = createAndroidSnapshotStorage(ownerData);
  await assert.rejects(journal.read(), { code: 'OWNER_DATA_LOCK_REQUIRED' });
  await assert.rejects(snapshot.read(), { code: 'OWNER_DATA_LOCK_REQUIRED' });
  await assert.rejects(journal.writeAtomic('journal'), { code: 'OWNER_DATA_LOCK_REQUIRED' });
  await assert.rejects(snapshot.writeAtomic('snapshot'), { code: 'OWNER_DATA_LOCK_REQUIRED' });
});

test('persistence propagates one live native lock context through journal and snapshot IO', async () => {
  const { ownerData, lockProvider, calls } = createLockedOwnerData();
  const journalStorage = createAndroidJournalStorage(ownerData);
  const snapshotStorage = createAndroidSnapshotStorage(ownerData);
  const journal = createJournalStore({
    deviceId: 'device_LOCKCTX1',
    storage: journalStorage,
    now: () => new Date('2026-12-17T00:00:00.000Z')
  });
  const persistence = createPersistence({
    journal,
    snapshotStorage,
    lockProvider,
    lockContextTargets: [journalStorage, snapshotStorage],
    emptyState: makeState()
  });

  await persistence.ensureReady();
  const changedState = makeState();
  changedState.damageReports = [{ id: 'lock-context-proof', title: 'journal write under native lock' }];
  await persistence.save(JSON.stringify(changedState));
  const loaded = JSON.parse(await persistence.load());
  assert.deepEqual(loaded.dailyReports, makeState().dailyReports);
  assert.deepEqual(loaded.damageReports, changedState.damageReports);
  assert.ok(calls.length > 0);
  assert.ok(calls.every(call => /^native-lock-\d+$/.test(call.token)));
  assert.ok(calls.some(call => call.type === 'journal' && call.method === 'write'));
  assert.ok(calls.some(call => call.type === 'snapshot' && call.method === 'write'));
  assert.ok(calls.some(call => call.type === 'snapshot' && call.method === 'read'));
});

test('separate adapter instances retain independent lock-context providers', async () => {
  const seen = [];
  const ownerData = {
    async ownerDataExists(type, id, context) { seen.push(context); return false; },
    async ownerDataRead(type, id, context) { seen.push(context); return { data: null }; },
    async ownerDataWrite(type, id, data, context) { seen.push(context); return { ok: true }; }
  };
  const first = createAndroidJournalStorage(ownerData);
  const second = createAndroidJournalStorage(ownerData);
  const firstLock = { async assertCurrent(){}, getNativeToken(){ return 'first-native-token'; } };
  const secondLock = { async assertCurrent(){}, getNativeToken(){ return 'second-native-token'; } };
  first.setLockContextProvider(() => firstLock);
  second.setLockContextProvider(() => secondLock);
  await first.read();
  await second.read();
  assert.equal(seen[0], firstLock);
  assert.equal(seen[1], secondLock);
});
