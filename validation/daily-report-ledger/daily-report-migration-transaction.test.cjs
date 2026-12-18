'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createMigrationTransaction } = require('./daily-report-migration-transaction');

function fixture(overrides) {
  const state = {
    settings: { year: '2027/2026' },
    reference: {},
    dailyReports: [{ id: 'a', date: '2026-12-10', no: '2027/2026-057' }],
    dailyReportNumbers: { '2026-12-10': '2027/2026-057' },
    dailyReportSequences: { '2027/2026': 58 }
  };
  let snapshot = { text: JSON.stringify(state), generation: 7 };
  let fence = 0;
  let backupCalls = 0;
  let commitCalls = 0;
  let lockCloses = 0;
  let current = true;
  let onBackup = null;
  let backupResult = null;
  let backupLockContext = null;
  let failBackup = false;
  let failCommit = false;
  const options = overrides || {};
  const protocol = createMigrationTransaction({
    readSnapshot: async () => snapshot,
    adaptLegacyState: options.adaptLegacyState || (() => ({ ok: true, state: { schemaVersion: 2, activities: [{ id: 'a' }] }, counts: { activities: 1 } })),
    backup: { async ensureVerified(input) {
      backupCalls++;
      backupLockContext = input.lockContext;
      if (onBackup) await onBackup(input);
      if (failBackup) throw new Error('backup failed');
      return backupResult || { ok: true, operationId: input.operationId, sourceText: input.sourceText,
        sourceSha256: require('node:crypto').createHash('sha256').update(input.sourceText).digest('hex'),
        envelopeSha256: 'a'.repeat(64) };
    } },
    lockProvider: { async acquire() { return {
      async assertCurrent() { if (!current) throw Object.assign(new Error('lock stale'), { code: 'LOCK_STALE' }); },
      async reserveFence() { return ++fence; },
      async close() { lockCloses++; }
    }; } },
    async commitAtomic(input) {
      commitCalls++;
      if (failCommit) throw new Error('commit uncertain');
      if (snapshot.generation !== input.expectedGeneration) return { status: 'STALE_GENERATION' };
      snapshot = { text: input.nextText, generation: snapshot.generation + 1 };
      return { status: 'COMMITTED', operationId: input.operationId,
        sourceSha256: input.sourceSha256, generation: snapshot.generation };
    },
    createOperationId: () => 'a'.repeat(32)
  });
  return {
    protocol,
    snapshot: () => snapshot,
    setSnapshot(value) { snapshot = value; },
    setCurrent(value) { current = value; },
    setOnBackup(fn) { onBackup = fn; },
    setBackupResult(value) { backupResult = value; },
    failBackup(value) { failBackup = value; },
    failCommit(value) { failCommit = value; },
    calls: () => ({ backupCalls, commitCalls, lockCloses, fence }),
    backupLockContext: () => backupLockContext
  };
}

test('preview is read-only and commit requires explicit confirmation', async () => {
  const f = fixture();
  const before = f.snapshot();
  const preview = await f.protocol.preview();
  assert.equal(preview.ready, true);
  assert.equal(preview.readOnly, true);
  assert.deepEqual(f.snapshot(), before);
  await assert.rejects(f.protocol.commitPreview(preview, false), { code: 'MIGRATION_CONFIRMATION_REQUIRED' });
  assert.deepEqual(f.calls(), { backupCalls: 0, commitCalls: 0, lockCloses: 0, fence: 0 });
});

test('commit verifies backup, revalidates source under lock, then commits exactly once', async () => {
  const f = fixture();
  const preview = await f.protocol.preview();
  const result = await f.protocol.commitPreview(preview, true);
  assert.equal(result.ok, true);
  assert.equal(result.backupVerified, true);
  assert.equal(result.generation, 8);
  assert.ok(f.backupLockContext(), 'backup must receive the exact lock handle held by the migration transaction');
  await f.backupLockContext().assertCurrent();
  assert.deepEqual(f.calls(), { backupCalls: 1, commitCalls: 1, lockCloses: 1, fence: 1 });
  assert.equal(JSON.parse(f.snapshot().text).dailyReportLedger.schemaVersion, 2);
  await assert.rejects(f.protocol.commitPreview(preview, true), { code: 'MIGRATION_PREVIEW_INVALID' });
});

test('stale preview is rejected before backup creation', async () => {
  const f = fixture();
  const preview = await f.protocol.preview();
  f.setSnapshot({ text: JSON.stringify({ settings: {}, reference: {}, changed: true }), generation: 8 });
  const result = await f.protocol.commitPreview(preview, true);
  assert.equal(result.code, 'STALE_PREVIEW');
  assert.equal(f.calls().backupCalls, 0);
  assert.equal(f.calls().commitCalls, 0);
});

test('source mutation during backup leaves only an orphaned verified backup and never commits', async () => {
  const f = fixture();
  const preview = await f.protocol.preview();
  f.setOnBackup(async () => f.setSnapshot({ text: JSON.stringify({ settings: {}, reference: {}, changed: true }), generation: 8 }));
  const result = await f.protocol.commitPreview(preview, true);
  assert.equal(result.code, 'STALE_PREVIEW_AFTER_BACKUP');
  assert.equal(result.backupVerified, true);
  assert.equal(f.calls().commitCalls, 0);
  assert.equal(f.calls().lockCloses, 1);
});

test('backup verification mismatch blocks all migration writes', async () => {
  const f = fixture();
  const preview = await f.protocol.preview();
  f.setBackupResult({ ok: true, operationId: 'b'.repeat(32), sourceText: 'wrong',
    sourceSha256: 'c'.repeat(64), envelopeSha256: 'd'.repeat(64) });
  await assert.rejects(f.protocol.commitPreview(preview, true), { code: 'MIGRATION_BACKUP_NOT_VERIFIED' });
  assert.equal(f.calls().commitCalls, 0);
  assert.equal(f.calls().lockCloses, 1);
});

test('backup write failure blocks commit and releases lock', async () => {
  const f = fixture();
  const preview = await f.protocol.preview();
  f.failBackup(true);
  await assert.rejects(f.protocol.commitPreview(preview, true), /backup failed/);
  assert.equal(f.calls().commitCalls, 0);
  assert.equal(f.calls().lockCloses, 1);
});

test('invalid adaptation returns blockers without creating a commit token', async () => {
  const f = fixture({ adaptLegacyState: () => ({ ok: false, code: 'HISTORY_INCOMPLETE', blockers: [{ code: 'HISTORY_INCOMPLETE' }] }) });
  const preview = await f.protocol.preview();
  assert.equal(preview.ready, false);
  assert.equal(preview.code, 'HISTORY_INCOMPLETE');
  await assert.rejects(f.protocol.commitPreview(preview, true), { code: 'MIGRATION_PREVIEW_INVALID' });
  assert.equal(f.calls().backupCalls, 0);
});

test('lock identity loss after backup prevents commit', async () => {
  const f = fixture();
  const preview = await f.protocol.preview();
  f.setOnBackup(async () => f.setCurrent(false));
  await assert.rejects(f.protocol.commitPreview(preview, true), { code: 'LOCK_STALE' });
  assert.equal(f.calls().commitCalls, 0);
  assert.equal(f.calls().lockCloses, 1);
});

test('uncertain commit consumes preview and requires reconciliation instead of blind retry', async () => {
  const f = fixture();
  const preview = await f.protocol.preview();
  f.failCommit(true);
  await assert.rejects(f.protocol.commitPreview(preview, true), /commit uncertain/);
  f.failCommit(false);
  await assert.rejects(f.protocol.commitPreview(preview, true), { code: 'MIGRATION_PREVIEW_INVALID' });
  assert.equal(f.calls().commitCalls, 1);
});

test('atomic commit must return matching operation and source identity', async () => {
  const f = fixture();
  const bad = createMigrationTransaction({
    readSnapshot: async () => f.snapshot(),
    adaptLegacyState: () => ({ ok: true, state: { schemaVersion: 2 } }),
    backup: { ensureVerified: async input => ({ ok: true, operationId: input.operationId, sourceText: input.sourceText,
      sourceSha256: require('node:crypto').createHash('sha256').update(input.sourceText).digest('hex'), envelopeSha256: 'e'.repeat(64) }) },
    lockProvider: { acquire: async () => ({ assertCurrent: async () => {}, reserveFence: async () => 1, close: async () => {} }) },
    commitAtomic: async input => ({ status: 'COMMITTED', operationId: 'f'.repeat(32), sourceSha256: input.sourceSha256, generation: 8 }),
    createOperationId: () => 'a'.repeat(32)
  });
  const badPreview = await bad.preview();
  await assert.rejects(bad.commitPreview(badPreview, true), { code: 'MIGRATION_COMMIT_UNCONFIRMED' });
});

test('two previews from one generation cannot both commit', async () => {
  const f = fixture();
  const first = await f.protocol.preview();
  const second = await f.protocol.preview();
  const committed = await f.protocol.commitPreview(first, true);
  assert.equal(committed.ok, true);
  const stale = await f.protocol.commitPreview(second, true);
  assert.equal(stale.code, 'STALE_PREVIEW');
  assert.equal(f.calls().commitCalls, 1);
});

test('rejects a commit response that advances more than one generation', async () => {
  const f = fixture();
  const bad = createMigrationTransaction({
    readSnapshot: async () => f.snapshot(),
    adaptLegacyState: () => ({ ok: true, state: { schemaVersion: 2 } }),
    backup: { ensureVerified: async input => ({ ok: true, operationId: input.operationId, sourceText: input.sourceText,
      sourceSha256: require('node:crypto').createHash('sha256').update(input.sourceText).digest('hex'), envelopeSha256: 'e'.repeat(64) }) },
    lockProvider: { acquire: async () => ({ assertCurrent: async () => {}, reserveFence: async () => 1, close: async () => {} }) },
    commitAtomic: async input => ({ status: 'COMMITTED', operationId: input.operationId, sourceSha256: input.sourceSha256, generation: 99 }),
    createOperationId: () => 'b'.repeat(32)
  });
  const badPreview = await bad.preview();
  await assert.rejects(bad.commitPreview(badPreview, true), { code: 'MIGRATION_COMMIT_UNCONFIRMED' });
});


test('atomic commit stale-generation and stale-fence responses fail closed without reporting migration', async () => {
  for (const status of ['STALE_GENERATION', 'STALE_FENCE']) {
    const f = fixture();
    const protocol = createMigrationTransaction({
      readSnapshot: async () => f.snapshot(),
      adaptLegacyState: () => ({ ok: true, state: { schemaVersion: 2 } }),
      backup: { ensureVerified: async input => ({ ok: true, operationId: input.operationId, sourceText: input.sourceText,
        sourceSha256: require('node:crypto').createHash('sha256').update(input.sourceText).digest('hex'), envelopeSha256: 'e'.repeat(64) }) },
      lockProvider: { acquire: async () => ({ assertCurrent: async () => {}, reserveFence: async () => 1, close: async () => {} }) },
      commitAtomic: async () => ({ status }),
      createOperationId: () => 'c'.repeat(32)
    });
    const preview = await protocol.preview();
    const result = await protocol.commitPreview(preview, true);
    assert.equal(result.ok, false);
    assert.equal(result.code, status);
    assert.equal(result.committed, false);
  }
});


test('preview token survives Electron structured-clone serialization before explicit confirmation', async () => {
  const f = fixture();
  const preview = await f.protocol.preview();
  const ipcRoundTrip = JSON.parse(JSON.stringify(preview));
  assert.notEqual(ipcRoundTrip, preview);
  assert.equal(ipcRoundTrip.previewId, preview.previewId);
  const result = await f.protocol.commitPreview(ipcRoundTrip, true);
  assert.equal(result.ok, true);
  assert.equal(result.generation, 8);
  await assert.rejects(f.protocol.commitPreview(ipcRoundTrip, true), { code: 'MIGRATION_PREVIEW_INVALID' });
});


test('reports durable commit ambiguity when the lock is lost after the snapshot commit', async () => {
  const f = fixture();
  const protocol = createMigrationTransaction({
    readSnapshot: async () => f.snapshot(),
    adaptLegacyState: () => ({ ok: true, state: { schemaVersion: 2 } }),
    backup: { ensureVerified: async input => ({
      ok: true, operationId: input.operationId, sourceText: input.sourceText,
      sourceSha256: require('node:crypto').createHash('sha256').update(input.sourceText).digest('hex'),
      envelopeSha256: '9'.repeat(64)
    }) },
    lockProvider: { acquire: async () => ({
      async assertCurrent() {},
      async reserveFence() { return 1; },
      async close() {}
    }) },
    async commitAtomic() {
      const error = Object.assign(new Error('lock lost after durable snapshot read-back'), {
        migrationCommitted: true, generation: 8
      });
      throw error;
    },
    createOperationId: () => 'd'.repeat(32)
  });
  const preview = await protocol.preview();
  await assert.rejects(protocol.commitPreview(preview, true), error => {
    assert.equal(error.migrationCommitted, true);
    assert.equal(error.code, undefined);
    return true;
  });
});


test('transaction module exposes a browser global and uses WebCrypto without Node require', async () => {
  const vm = require('node:vm');
  const source = require('node:fs').readFileSync(require('node:path').join(__dirname, 'daily-report-migration-transaction.js'), 'utf8');
  let randomCounter = 0;
  const webCrypto = {
    getRandomValues(bytes) {
      for (let i = 0; i < bytes.length; i++) bytes[i] = (++randomCounter) & 255;
      return bytes;
    },
    subtle: {
      async digest(algorithm, data) {
        assert.equal(algorithm, 'SHA-256');
        return require('node:crypto').createHash('sha256').update(Buffer.from(data)).digest();
      }
    }
  };
  const context = { crypto: webCrypto, TextEncoder };
  context.globalThis = context;
  vm.runInNewContext(source, context, { filename: 'daily-report-migration-transaction.js' });
  const api = context.MukhbiriDailyReportMigrationTransaction;
  assert.equal(typeof api.createMigrationTransaction, 'function');
  const sourceText = JSON.stringify({ dailyReports: [{ id: 'webview-source' }] });
  const protocol = api.createMigrationTransaction({
    readSnapshot: async () => ({ text: sourceText, generation: 1 }),
    adaptLegacyState: () => ({ ok: true, state: { schemaVersion: 2, reservations: [], activities: [], appliedOperationIds: [] } }),
    backup: { async ensureVerified(input) {
      return {
        ok: true, operationId: input.operationId, sourceText: input.sourceText,
        sourceSha256: require('node:crypto').createHash('sha256').update(input.sourceText).digest('hex'),
        envelopeSha256: 'a'.repeat(64)
      };
    } },
    lockProvider: { async acquire() { return {
      async assertCurrent() {}, async reserveFence() { return 1; }, async close() {}
    }; } },
    async commitAtomic(input) {
      return { status: 'COMMITTED', operationId: input.operationId, sourceSha256: input.sourceSha256, generation: 2 };
    }
  });
  const preview = await protocol.preview();
  assert.equal(preview.ready, true);
  const result = await protocol.commitPreview(preview, true);
  assert.equal(result.ok, true);
  assert.equal(result.generation, 2);
});
