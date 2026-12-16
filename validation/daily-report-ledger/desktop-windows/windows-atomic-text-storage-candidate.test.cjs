'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

const { createJournalStore } = require('../lan-sync-v2-journal');
const { createPersistence } = require('../lan-sync-v2-persistence');
const { createTestTransactionLockProvider } = require('../test-transaction-lock-provider.cjs');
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
      return acquireWindowsExclusiveFileLock({ lockPath, waitTimeoutMs: 30000 });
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


test('separate Windows Node processes retain both writes through the OS lock and durable files', windowsOnly, async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mukhbiri-windows-process-persistence-'));
  const journalPath = path.join(directory, 'operations.journal');
  const snapshotPath = path.join(directory, 'application.snapshot');
  const lockPath = path.join(directory, 'persistence.lock');
  const root = path.resolve(__dirname, '..');
  const childScript = [
    "const path = require('node:path');",
    "const root = process.argv[1];",
    "const journalPath = process.argv[2];",
    "const snapshotPath = process.argv[3];",
    "const lockPath = process.argv[4];",
    "const operation = process.argv[5];",
    "const payload = process.argv[6];",
    "const { createJournalStore } = require(path.join(root, 'lan-sync-v2-journal.js'));",
    "const { createPersistence } = require(path.join(root, 'lan-sync-v2-persistence.js'));",
    "const { acquireWindowsExclusiveFileLock } = require(path.join(root, 'desktop-windows', 'windows-exclusive-file-lock-candidate.js'));",
    "const { createWindowsAtomicTextStorage } = require(path.join(root, 'desktop-windows', 'windows-atomic-text-storage-candidate.js'));",
    "const journal = createJournalStore({ deviceId: 'device_WINLOCK01', storage: createWindowsAtomicTextStorage(journalPath) });",
    "const persistence = createPersistence({",
    "  journal,",
    "  snapshotStorage: createWindowsAtomicTextStorage(snapshotPath),",
    "  emptyState: { damageReports: [], materialRequests: [], emailContacts: [], supplyRequests: [], exitDocuments: [], loanDocuments: [], triFolds: [], customExperiments: [], dailyReports: [], inventory: { materials: {} } },",
    "  lockProvider: { acquire: () => acquireWindowsExclusiveFileLock({ lockPath, waitTimeoutMs: 30000 }) }",
    "});",
    "(async () => {",
    "  if (operation === 'save') { await persistence.ensureReady(); await persistence.save(payload); }",
    "  else if (operation === 'import') { await persistence.ensureReady(); await persistence.importEnvelope(JSON.parse(payload)); }",
    "  else { const value = await persistence.load(); process.stdout.write(value === null ? 'null' : value); }",
    "})().catch(error => { process.stderr.write(error && error.stack ? error.stack : String(error)); process.exitCode = 1; });"
  ].join('\n');

  function run(operation, value) {
    const result = spawnSync(process.execPath, [
      '-e', childScript, root, journalPath, snapshotPath, lockPath, operation, JSON.stringify(value)
    ], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 60000,
      maxBuffer: 4 * 1024 * 1024
    });
    assert.equal(result.error, undefined, result.error && result.error.message);
    assert.equal(result.status, 0, String(result.stderr || result.stdout));
    return result.stdout;
  }

  try {
    run('save', state({
      damageReports: [{ id: 'child-one', title: 'first process' }]
    }));
    run('save', state({
      damageReports: [
        { id: 'child-one', title: 'first process' },
        { id: 'child-two', title: 'second process' }
      ]
    }));

    const loaded = JSON.parse(run('load', state()));
    assert.deepEqual(loaded.damageReports, [
      { id: 'child-one', title: 'first process' },
      { id: 'child-two', title: 'second process' }
    ]);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});


test('concurrent separate Windows processes import disjoint records without losing either journal update', windowsOnly, async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mukhbiri-windows-concurrent-import-'));
  const journalPath = path.join(directory, 'operations.journal');
  const snapshotPath = path.join(directory, 'application.snapshot');
  const lockPath = path.join(directory, 'persistence.lock');
  const root = path.resolve(__dirname, '..');
  const childScript = [
    "const path = require('node:path');",
    "const root = process.argv[1];",
    "const journalPath = process.argv[2];",
    "const snapshotPath = process.argv[3];",
    "const lockPath = process.argv[4];",
    "const operation = process.argv[5];",
    "const payload = process.argv[6];",
    "const { createJournalStore } = require(path.join(root, 'lan-sync-v2-journal.js'));",
    "const { createPersistence } = require(path.join(root, 'lan-sync-v2-persistence.js'));",
    "const { acquireWindowsExclusiveFileLock } = require(path.join(root, 'desktop-windows', 'windows-exclusive-file-lock-candidate.js'));",
    "const { createWindowsAtomicTextStorage } = require(path.join(root, 'desktop-windows', 'windows-atomic-text-storage-candidate.js'));",
    "const journal = createJournalStore({ deviceId: 'device_WINLOCK01', storage: createWindowsAtomicTextStorage(journalPath) });",
    "const persistence = createPersistence({ journal, snapshotStorage: createWindowsAtomicTextStorage(snapshotPath),",
    "  emptyState: { damageReports: [], materialRequests: [], emailContacts: [], supplyRequests: [], exitDocuments: [], loanDocuments: [], triFolds: [], customExperiments: [], dailyReports: [], inventory: { materials: {} } },",
    "  lockProvider: { acquire: () => acquireWindowsExclusiveFileLock({ lockPath, waitTimeoutMs: 30000 }) } });",
    "(async () => {",
    "  if (operation === 'import') { await persistence.ensureReady(); await persistence.importEnvelope(JSON.parse(payload)); }",
    "  else { const value = await persistence.load(); process.stdout.write(value === null ? 'null' : value); }",
    "})().catch(error => { process.stderr.write(error && error.stack ? error.stack : String(error)); process.exitCode = 1; });"
  ].join('\n');

  function runAsync(operation, payload) {
    return new Promise((resolve, reject) => {
      const child = spawn(process.execPath, [
        '-e', childScript, root, journalPath, snapshotPath, lockPath, operation, JSON.stringify(payload)
      ], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      let stdout = '';
      let stderr = '';
      const timer = setTimeout(() => {
        try { child.kill(); } catch (_) {}
        reject(new Error('Windows child process timed out.'));
      }, 60000);
      child.stdout.on('data', chunk => { stdout += chunk.toString('utf8'); });
      child.stderr.on('data', chunk => { stderr += chunk.toString('utf8'); });
      child.once('error', error => { clearTimeout(timer); reject(error); });
      child.once('exit', (code, signal) => {
        clearTimeout(timer);
        if (code === 0) resolve(stdout);
        else reject(new Error('Windows child exited with ' + code + '/' + signal + ': ' + stderr + stdout));
      });
    });
  }

  function memoryStorage() {
    let value = null;
    return {
      async read() { return value; },
      async writeAtomic(next) { value = next; }
    };
  }

  async function makeEnvelope(deviceId, record) {
    const journalBacking = memoryStorage();
    const journal = createJournalStore({ deviceId, storage: journalBacking });
    const source = createPersistence({
      journal,
      snapshotStorage: memoryStorage(),
      emptyState: state(),
      lockProvider: createTestTransactionLockProvider(journalBacking)
    });
    await source.ensureReady();
    await source.save(JSON.stringify(state({ damageReports: [record] })));
    return source.exportEnvelope();
  }

  try {
    const firstEnvelope = await makeEnvelope('device_SOURCE01', { id: 'parallel-one', title: 'from process one' });
    const secondEnvelope = await makeEnvelope('device_SOURCE02', { id: 'parallel-two', title: 'from process two' });

    await Promise.all([
      runAsync('import', firstEnvelope),
      runAsync('import', secondEnvelope)
    ]);

    const loaded = JSON.parse(await runAsync('load', {}));
    assert.deepEqual(loaded.damageReports, [
      { id: 'parallel-one', title: 'from process one' },
      { id: 'parallel-two', title: 'from process two' }
    ]);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
