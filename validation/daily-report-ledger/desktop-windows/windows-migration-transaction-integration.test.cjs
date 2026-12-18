'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { createMigrationTransaction } = require('../daily-report-migration-transaction');
const backupEnvelope = require('../daily-report-migration-backup');
const backupStore = require('./daily-report-migration-backup-store');
const { createWindowsAtomicTextStorage } = require('./windows-atomic-text-storage-candidate');
const { acquireWindowsExclusiveFileLock } = require('./windows-exclusive-file-lock-candidate');

const windowsOnly = { skip: process.platform !== 'win32' };

test('Windows migration transaction composes the OS lock, durable fence, verified backup and atomic snapshot replacement', windowsOnly, async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'mukhbiri-windows-migration-transaction-'));
  const snapshotPath = path.join(directory, 'application.snapshot');
  const lockPath = path.join(directory, 'migration.lock');
  const backupFolder = path.join(directory, 'migration-backups');
  const snapshotStorage = createWindowsAtomicTextStorage(snapshotPath);
  const sourceState = {
    settings: { year: '2027/2026' },
    reference: {},
    dailyReports: [{ id: 'migration-win-fixture', date: '2026-12-10', no: '2027/2026-001' }],
    dailyReportNumbers: { '2026-12-10': '2027/2026-001' },
    dailyReportSequences: { '2027/2026': 2 }
  };
  const sourceText = JSON.stringify(sourceState);
  let generation = 12;

  try {
    await snapshotStorage.writeAtomic(sourceText);

    const transaction = createMigrationTransaction({
      async readSnapshot() {
        return { text: await snapshotStorage.read(), generation };
      },
      adaptLegacyState(state) {
        return {
          ok: true,
          state: { schemaVersion: 1, activities: state.dailyReports.map(item => ({ id: item.id })) },
          counts: { activities: state.dailyReports.length }
        };
      },
      backup: {
        async ensureVerified(input) {
          await input.lockContext.assertCurrent();
          const text = await backupEnvelope.build(input.sourceText, {
            operationId: input.operationId,
            createdAt: '2026-12-18T00:00:00.000Z'
          });
          await backupStore.writeExclusive(backupFolder, text, { platform: 'win32' });
          const verified = await backupStore.readVerified(backupFolder, input.operationId);
          return {
            ok: true,
            operationId: verified.operationId,
            sourceText: verified.sourceText,
            sourceSha256: verified.sourceSha256,
            envelopeSha256: verified.envelopeSha256
          };
        }
      },
      lockProvider: {
        acquire() {
          return acquireWindowsExclusiveFileLock({ lockPath, waitTimeoutMs: 10000 });
        }
      },
      async commitAtomic(input) {
        const currentText = await snapshotStorage.read();
        if (generation !== input.expectedGeneration ||
            crypto.createHash('sha256').update(currentText, 'utf8').digest('hex') !== input.sourceSha256) {
          return { status: 'STALE_GENERATION' };
        }
        const fenceText = fs.readFileSync(lockPath + '.fence', 'utf8');
        if (fenceText !== String(input.fence)) return { status: 'STALE_FENCE' };
        await snapshotStorage.writeAtomic(input.nextText);
        generation += 1;
        return {
          status: 'COMMITTED',
          operationId: input.operationId,
          sourceSha256: input.sourceSha256,
          generation
        };
      }
    });

    const preview = await transaction.preview();
    assert.equal(preview.ready, true);
    assert.equal(preview.readOnly, true);
    assert.equal(await snapshotStorage.read(), sourceText);
    assert.equal(generation, 12);

    const committed = await transaction.commitPreview(preview, true);
    assert.equal(committed.ok, true);
    assert.equal(committed.code, 'DAILY_REPORT_LEDGER_MIGRATED');
    assert.equal(committed.sourceGeneration, 12);
    assert.equal(committed.generation, 13);
    assert.equal(committed.backupVerified, true);
    assert.equal(fs.readFileSync(lockPath + '.fence', 'utf8'), '1');

    const nextState = JSON.parse(await snapshotStorage.read());
    assert.deepEqual(nextState.dailyReportLedger, {
      schemaVersion: 1,
      activities: [{ id: 'migration-win-fixture' }]
    });
    const files = fs.readdirSync(backupFolder);
    assert.equal(files.length, 1);
    const backup = await backupStore.readVerified(backupFolder, committed.operationId);
    assert.equal(backup.sourceText, sourceText);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
