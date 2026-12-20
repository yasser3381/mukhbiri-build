'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { createJournalStore } = require('./lan-sync-v2-journal');
const { createPersistence } = require('./lan-sync-v2-persistence');

function emptyState() {
  return {
    damageReports: [], materialRequests: [], emailContacts: [], supplyRequests: [],
    exitDocuments: [], loanDocuments: [], triFolds: [], customExperiments: [],
    dailyReports: [], inventory: { materials: {} }, settings: {}, reference: {}
  };
}

function legacyState() {
  return Object.assign(emptyState(), {
    settings: {
      year: '2027/2026',
      academicPeriod: {
        academicYear: '2027/2026',
        startDate: '2026-07-01',
        endDate: '2027-06-30'
      }
    },
    reference: { teachers: [] },
    dailyReports: [
      { id: 'activity-57-a', date: '2026-12-10', no: '2027/2026-057', title: 'legacy activity' }
    ],
    dailyReportNumbers: { '2026-12-10': '2027/2026-057' },
    dailyReportSequences: { '2027/2026': 58, '2028/2027': 1 },
    dailyReportReservationLedgerVersion: 1,
    dailyReportReservationLedgerComplete: true,
    dailyReportReservations: [
      { date: '2026-12-10', academicYear: '2027/2026', number: '2027/2026-057', status: 'active' },
      { date: '2026-12-09', academicYear: '2027/2026', number: '2027/2026-056', status: 'deleted' }
    ]
  });
}

function lockAwareStorage(initial, label, ioTokens) {
  let value = initial;
  let provider = null;
  function currentContext() {
    const context = provider && provider();
    if (!context || typeof context.assertCurrent !== 'function'
        || typeof context.getNativeToken !== 'function') {
      const error = new Error(label + ' IO requires the active migration/persistence lock');
      error.code = 'OWNER_DATA_LOCK_REQUIRED';
      throw error;
    }
    return context;
  }
  return {
    async read() {
      const context = currentContext();
      await context.assertCurrent();
      ioTokens.push(context.getNativeToken());
      return value;
    },
    async writeAtomic(next) {
      const context = currentContext();
      await context.assertCurrent();
      ioTokens.push(context.getNativeToken());
      value = next;
    },
    setLockContextProvider(next) {
      if (typeof next !== 'function') throw new TypeError('lock context provider is required');
      provider = next;
    },
    raw() { return value; }
  };
}

function fixture() {
  const ioTokens = [];
  const snapshotStorage = lockAwareStorage(JSON.stringify(legacyState()), 'snapshot', ioTokens);
  const journalBacking = lockAwareStorage(null, 'journal', ioTokens);
  const journal = createJournalStore({
    deviceId: 'device_MIGRATION1',
    storage: journalBacking,
    now: () => new Date('2026-12-20T00:00:00.000Z')
  });

  let serial = 0;
  let fence = 0;
  let activeToken = null;
  let acquired = 0;
  let released = 0;
  const lockProvider = {
    async acquire() {
      const token = (++serial).toString(16).padStart(32, '0');
      activeToken = token;
      acquired++;
      let closed = false;
      return {
        getNativeToken() {
          if (closed) throw Object.assign(new Error('lock is closed'), { code: 'PERSISTENCE_LOCK_CLOSED' });
          return token;
        },
        async assertCurrent() {
          if (closed || activeToken !== token) {
            throw Object.assign(new Error('lock is stale'), { code: 'LOCK_STALE' });
          }
        },
        async reserveFence() {
          await this.assertCurrent();
          return ++fence;
        },
        async close() {
          if (closed) return;
          await this.assertCurrent();
          closed = true;
          activeToken = null;
          released++;
        }
      };
    }
  };

  let backupCalls = 0;
  let backupToken = null;
  const migrationBackup = {
    async ensureVerified(input) {
      backupCalls++;
      await input.lockContext.assertCurrent();
      backupToken = input.lockContext.getNativeToken();
      const sourceSha256 = crypto.createHash('sha256').update(input.sourceText, 'utf8').digest('hex');
      return {
        ok: true,
        operationId: input.operationId,
        sourceText: input.sourceText,
        sourceSha256,
        envelopeSha256: 'b'.repeat(64)
      };
    }
  };

  const persistence = createPersistence({
    journal,
    snapshotStorage,
    emptyState: emptyState(),
    lockProvider,
    lockContextTargets: [journalBacking, snapshotStorage],
    migrationBackup
  });

  return {
    persistence, ioTokens, snapshotStorage, journalBacking,
    backupCalls: () => backupCalls,
    backupToken: () => backupToken,
    locks: () => ({ acquired, released, fence })
  };
}

test('staged migration uses one shared lock for source recheck, verified backup, journal and snapshot commit', async () => {
  const f = fixture();
  await f.persistence.ensureReady();

  const preview = await f.persistence.previewDailyReportLedgerMigration();
  assert.equal(preview.ok, true);
  assert.equal(preview.ready, true);
  assert.equal(preview.readOnly, true);
  assert.equal(f.backupCalls(), 0);

  await assert.rejects(
    f.persistence.commitDailyReportLedgerMigration(preview, false),
    { code: 'MIGRATION_CONFIRMATION_REQUIRED' }
  );
  assert.equal(f.backupCalls(), 0);

  const ioStart = f.ioTokens.length;
  const result = await f.persistence.commitDailyReportLedgerMigration(preview, true);
  assert.equal(result.ok, true);
  assert.equal(result.code, 'DAILY_REPORT_LEDGER_MIGRATED');
  assert.equal(result.backupVerified, true);
  assert.equal(result.generation, preview.sourceGeneration + 1);
  assert.equal(f.backupCalls(), 1);
  assert.match(f.backupToken(), /^[a-f0-9]{32}$/);

  const migrationIoTokens = f.ioTokens.slice(ioStart);
  assert.ok(migrationIoTokens.length > 0, 'migration must perform journal/snapshot IO');
  assert.ok(migrationIoTokens.every(token => token === f.backupToken()),
    'source reads and durable journal/snapshot writes must reuse the exact backup lock token');

  const migrated = JSON.parse(await f.persistence.load());
  assert.equal(migrated.dailyReportLedger.schemaVersion, 2);
  assert.equal(migrated.dailyReports[0].id, 'activity-57-a');
  assert.deepEqual(f.locks().acquired, f.locks().released);
  assert.equal(f.locks().fence, 1);
});

test('a save after preview makes the staged migration stale before any backup is created', async () => {
  const f = fixture();
  await f.persistence.ensureReady();
  const preview = await f.persistence.previewDailyReportLedgerMigration();
  assert.equal(preview.ready, true);

  const changed = JSON.parse(await f.persistence.load());
  changed.damageReports = [{ id: 'concurrent-save', title: 'newer state' }];
  await f.persistence.save(JSON.stringify(changed));

  const result = await f.persistence.commitDailyReportLedgerMigration(preview, true);
  assert.equal(result.ok, false);
  assert.equal(result.code, 'STALE_PREVIEW');
  assert.equal(result.committed, false);
  assert.equal(f.backupCalls(), 0);
  assert.equal(f.locks().acquired, f.locks().released);
});
