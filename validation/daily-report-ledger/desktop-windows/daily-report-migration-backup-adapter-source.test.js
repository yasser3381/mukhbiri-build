'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const envelope = require('../daily-report-migration-backup-source');
const store = require('./daily-report-migration-backup-store-source');
const { createWindowsMigrationBackupAdapter } = require('./daily-report-migration-backup-adapter-source');

const source = JSON.stringify({
  settings: { year: '2026/2027' },
  reference: { teachers: [] },
  dailyReports: [{ id: 'windows-adapter-source', date: '2026-12-11' }]
});
const operationId = '0123456789abcdef0123456789abcdef';
const lockContext = { async assertCurrent() {} };

async function withFolder(fn) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'mukhbiri-migration-adapter-'));
  try { await fn(folder); }
  finally { fs.rmSync(folder, { recursive: true, force: true }); }
}

test('Windows adapter creates an exclusive backup and verifies exact source read-back', async () => {
  await withFolder(async folder => {
    const adapter = createWindowsMigrationBackupAdapter({ folder });
    const result = await adapter.ensureVerified({ operationId, sourceText: source, lockContext });
    assert.equal(result.ok, true);
    assert.equal(result.operationId, operationId);
    assert.equal(result.sourceText, source);
    assert.equal(result.sourceSha256.length, 64);
    assert.equal(result.envelopeSha256.length, 64);
    const persisted = await store.readVerified(folder, operationId);
    assert.equal(persisted.sourceText, source);
  });
});

test('Windows adapter reuses an existing verified backup after restart', async () => {
  await withFolder(async folder => {
    const first = createWindowsMigrationBackupAdapter({ folder });
    const initial = await first.ensureVerified({ operationId, sourceText: source, lockContext });
    const reopened = createWindowsMigrationBackupAdapter({ folder });
    const recovered = await reopened.ensureVerified({ operationId, sourceText: source, lockContext });
    assert.deepEqual(recovered, initial);
    assert.equal(fs.readdirSync(folder).filter(name => name.endsWith('.mgbak')).length, 1);
  });
});

test('Windows adapter refuses to overwrite an existing backup for different source data', async () => {
  await withFolder(async folder => {
    const adapter = createWindowsMigrationBackupAdapter({ folder });
    await adapter.ensureVerified({ operationId, sourceText: source, lockContext });
    const changed = source.replace('windows-adapter-source', 'changed-source');
    await assert.rejects(
      adapter.ensureVerified({ operationId, sourceText: changed, lockContext }),
      error => error.code === 'MIGRATION_BACKUP_SOURCE_MISMATCH'
    );
    const persisted = await store.readVerified(folder, operationId);
    assert.equal(persisted.sourceText, source);
  });
});

test('Windows adapter refuses a corrupt existing backup instead of replacing it', async () => {
  await withFolder(async folder => {
    const adapter = createWindowsMigrationBackupAdapter({ folder });
    const text = await envelope.build(source, { operationId });
    const target = path.join(folder, store.fileNameFor(operationId));
    await fs.promises.writeFile(target, text + 'tampered');
    await assert.rejects(
      adapter.ensureVerified({ operationId, sourceText: source, lockContext }),
      error => error.code === 'ENVELOPE_NOT_CANONICAL' || error.code === 'ENVELOPE_JSON_INVALID'
    );
    assert.equal(fs.readFileSync(target, 'utf8'), text + 'tampered');
  });
});


test('Windows backup adapter and store candidates match the latest private source snapshots', () => {
  const snapshots = path.join(__dirname, 'source-snapshots');
  const adapterSnapshot = fs.readFileSync(
    path.join(snapshots, 'daily-report-migration-backup-adapter.js.snapshot'), 'utf8'
  );
  const storeSnapshot = fs.readFileSync(
    path.join(snapshots, 'daily-report-migration-backup-store.js.snapshot'), 'utf8'
  );
  const adapterCandidate = fs.readFileSync(
    path.join(__dirname, 'daily-report-migration-backup-adapter-source.js'), 'utf8'
  );
  const storeCandidate = fs.readFileSync(
    path.join(__dirname, 'daily-report-migration-backup-store-source.js'), 'utf8'
  );

  assert.equal(
    adapterSnapshot
      .replace("require('../daily-report-migration-backup')", "require('../daily-report-migration-backup-source')")
      .replace("require('./daily-report-migration-backup-store')", "require('./daily-report-migration-backup-store-source')"),
    adapterCandidate,
    'Windows adapter candidate must differ from the pinned source only in isolated dependency names'
  );
  assert.equal(
    storeSnapshot.replace("require('./daily-report-migration-backup')", "require('./daily-report-migration-backup-source')"),
    storeCandidate,
    'Windows store candidate must differ from the pinned source only in isolated envelope dependency name'
  );
});
