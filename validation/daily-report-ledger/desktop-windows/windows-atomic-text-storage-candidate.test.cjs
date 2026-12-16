'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createJournalStore } = require('../lan-sync-v2-journal');
const { createPersistence } = require('../lan-sync-v2-persistence');
const { acquireWindowsExclusiveFileLock } = require('./windows-exclusive-file-lock-candidate');
const { createWindowsAtomicTextStorage } = require('./windows-atomic-text-storage-candidate');

const windowsOnly = { skip: process.platform !== 'win32' };

function state(overrides) {
  const value = {
    damageReports: [],
    materialRequests: [],
    emailContacts: [],
    supplyRequests: [],
    exitDocuments: [],
    loanDocuments: [],
    triFolds: [],
    customExperiments: [],
    dailyReports: [{ id: 'daily-local', no: '001' }],
    inventory: { materials: { water: { id: 'water', qty: 4 } } }
  };
  return Object.assign(value, overrides || {});
}

function createFacade(deviceId, journalPath, snapshotPath, lockPath) {
  const journalStorage = createWindowsAtomicTextStorage(journalPath);
  const snapshotStorage = createWindowsAtomicTextStorage(snapshotPath);
  const journal = createJournalStore({ deviceId, storage: journalStorage });
  const lockProvider = {
    acquire() {
      return acquireWindowsExclusiveFileLock({ lockPath });
    }
  };
  return createPersistence({
    journal,
    snapshotStorage,
    emptyState: state(),
    lockProvider
  });
}

test('Windows OS lock and write-through file stores preserve writes from independent persistence instances', windowsOnly, async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mukhbiri-windows-persistence-'));
  const journalPath = path.join(directory, 'operations.journal');
  const snapshotPath = path.join(directory, 'application.snapshot');
  const lockPath = path.join(directory, 'persistence.lock');

  try {
    const first = createFacade('device_WINLOCK01', journalPath, snapshotPath, lockPath);
    const second = createFacade('device_WINLOCK01', journalPath, snapshotPath, lockPath);

    await first.ensureReady();
    await second.ensureReady();

    await first.save(JSON.stringify(state({
      damageReports: [{ id: 'from-first-process', title: 'first durable write' }]
    })));
    await second.save(JSON.stringify(state({
      damageReports: [
        { id: 'from-first-process', title: 'first durable write' },
        { id: 'from-second-process', title: 'second durable write' }
      ]
    })));

    const reopened = createFacade('device_WINLOCK01', journalPath, snapshotPath, lockPath);
    const loaded = JSON.parse(await reopened.load());
    assert.deepEqual(loaded.damageReports, [
      { id: 'from-first-process', title: 'first durable write' },
      { id: 'from-second-process', title: 'second durable write' }
    ]);

    const snapshotText = await fs.promises.readFile(snapshotPath, 'utf8');
    const journalText = await fs.promises.readFile(journalPath, 'utf8');
    assert.ok(JSON.parse(snapshotText).generation >= 2);
    assert.ok(JSON.parse(journalText).operations.length >= 2);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
