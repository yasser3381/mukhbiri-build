'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const envelope = require('./daily-report-migration-backup');
const sha256 = require('./lan-sync-sha256');
const { createAndroidMigrationBackupAdapter } = require('./android-migration-backup-adapter-source');

const sourceText = JSON.stringify({
  settings: { year: '2026/2027' },
  reference: { teachers: [] },
  dailyReports: [{ id: 'android-backup-adapter', date: '2026-12-11' }]
});
const operationId = '0123456789abcdef0123456789abcdef';
const lockContext = { getNativeToken: () => 'a'.repeat(32), async assertCurrent() {} };

function mockPlugin(initial) {
  const files = new Map(initial || []);
  return {
    files,
    async read(input) {
      assert.equal(input.lockToken, 'a'.repeat(32));
      if (!files.has(input.operationId)) {
        const error = new Error('not found');
        error.code = 'BACKUP_NOT_FOUND';
        throw error;
      }
      return { ok: true, operationId: input.operationId, data: files.get(input.operationId) };
    },
    async write(input) {
      assert.equal(input.lockToken, 'a'.repeat(32));
      const parsed = await envelope.parse(input.data);
      if (files.has(parsed.operationId)) {
        const error = new Error('exclusive file already exists');
        error.code = 'EEXIST';
        throw error;
      }
      files.set(parsed.operationId, input.data);
      return { ok: true, verified: true, operationId: parsed.operationId };
    }
  };
}

test('Android adapter creates encrypted-plugin backup and verifies exact read-back', async () => {
  const plugin = mockPlugin();
  const adapter = createAndroidMigrationBackupAdapter(plugin);
  const result = await adapter.ensureVerified({ operationId, sourceText, lockContext });
  assert.equal(result.ok, true);
  assert.equal(result.operationId, operationId);
  assert.equal(result.sourceText, sourceText);
  assert.equal(result.sourceSha256, sha256.digest(sourceText));
  assert.match(result.envelopeSha256, /^[a-f0-9]{64}$/);
  assert.equal((await envelope.parse(plugin.files.get(operationId))).sourceText, sourceText);
});

test('Android adapter recovers the same backup through a new adapter instance', async () => {
  const plugin = mockPlugin();
  const first = createAndroidMigrationBackupAdapter(plugin);
  const initial = await first.ensureVerified({ operationId, sourceText, lockContext });
  const reopened = createAndroidMigrationBackupAdapter(plugin);
  const recovered = await reopened.ensureVerified({ operationId, sourceText, lockContext });
  assert.deepEqual(recovered, initial);
  assert.equal(plugin.files.size, 1);
});

test('Android adapter refuses an existing backup for a different source', async () => {
  const plugin = mockPlugin();
  const adapter = createAndroidMigrationBackupAdapter(plugin);
  await adapter.ensureVerified({ operationId, sourceText, lockContext });
  const changed = sourceText.replace('android-backup-adapter', 'changed-source');
  await assert.rejects(adapter.ensureVerified({ operationId, sourceText: changed, lockContext }),
    error => error.code === 'MIGRATION_BACKUP_SOURCE_MISMATCH');
  assert.equal((await envelope.parse(plugin.files.get(operationId))).sourceText, sourceText);
});

test('Android adapter propagates recovery-required errors and never overwrites', async () => {
  const recoveryPlugin = {
    async read() { const error = new Error('key unavailable'); error.code = 'RECOVERY_REQUIRED'; throw error; },
    async write() { throw new Error('must not write'); }
  };
  const recoveryAdapter = createAndroidMigrationBackupAdapter(recoveryPlugin);
  await assert.rejects(recoveryAdapter.ensureVerified({ operationId, sourceText, lockContext }),
    error => error.code === 'RECOVERY_REQUIRED');
});
