(function (root, factory) {
  var coordinatorApi = typeof module === 'object' && module.exports
    ? require('./lan-sync-v2-transaction-coordinator')
    : (root && root.MukhbiriLanSyncTransactionCoordinator);
  if (!coordinatorApi) throw new Error('Load the transaction coordinator before the persistence facade.');
  var migrationAdapter = typeof module === 'object' && module.exports
    ? require('./daily-report-ledger-adapter')
    : (root && root.MukhbiriDailyReportLedgerAdapter);
  var sha256Api = typeof module === 'object' && module.exports
    ? require('./lan-sync-sha256')
    : (root && root.MukhbiriSha256);
  var androidBackupAdapter = typeof module === 'object' && module.exports
    ? require('./lan-sync-v2-android-migration-backup-adapter')
    : (root && root.MukhbiriAndroidMigrationBackupAdapter);
  var migrationTransactionApi = typeof module === 'object' && module.exports
    ? require('./daily-report-migration-transaction')
    : (root && root.MukhbiriDailyReportMigrationTransaction);
  var api = factory(coordinatorApi, migrationAdapter, sha256Api, androidBackupAdapter, migrationTransactionApi, root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.MukhbiriLanSyncV2Persistence = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function (coordinatorApi, migrationAdapter, sha256Api, androidBackupAdapter, migrationTransactionApi, root) {
  'use strict';

  function createOperationId(sourceText) {
    if (!sha256Api || typeof sha256Api.digest !== 'function' || typeof sourceText !== 'string') {
      throw new Error('A SHA-256 implementation and exact source text are required for migration operation IDs.');
    }
    // Stable across process restarts: a retry for the same exact legacy snapshot
    // addresses the same exclusive backup file on Windows and Android.
    return sha256Api.digest('mukhbiri-daily-report-migration-operation-v1\\0' + sourceText).slice(0, 32);
  }

  function createPersistence(options) {
    var opts = options || {};
    var journal = opts.journal;
    var snapshotStorage = opts.snapshotStorage;
    var migrationBackup = opts.migrationBackup || null;
    if (!migrationBackup && androidBackupAdapter &&
        typeof androidBackupAdapter.createAndroidMigrationBackupAdapter === 'function') {
      var capacitorPlugins = root && root.Capacitor && root.Capacitor.Plugins;
      var nativeBackupPlugin = capacitorPlugins && capacitorPlugins.MukhbiriMigrationBackup;
      if (nativeBackupPlugin) {
        migrationBackup = androidBackupAdapter.createAndroidMigrationBackupAdapter(nativeBackupPlugin);
      }
    }
    if (!journal || typeof journal.open !== 'function' || typeof journal.status !== 'function'
        || !snapshotStorage || typeof snapshotStorage.read !== 'function'
        || typeof snapshotStorage.writeAtomic !== 'function') {
      throw new TypeError('A durable journal and snapshot storage are required.');
    }
    var coordinator = coordinatorApi.createTransactionCoordinator({
      journal: journal,
      snapshotStorage: snapshotStorage,
      emptyState: opts.emptyState
    });
    var opening = null;
    var hasData = false;
    var tail = Promise.resolve();
    var stagedMigration = null;
    if (opts.migrationLockProvider && migrationBackup && migrationTransactionApi
        && typeof migrationTransactionApi.createMigrationTransaction === 'function'
        && migrationAdapter && typeof migrationAdapter.adaptLegacyDailyReportState === 'function') {
      stagedMigration = migrationTransactionApi.createMigrationTransaction({
        readSnapshot: function () { return readMigrationSnapshot(); },
        adaptLegacyState: migrationAdapter.adaptLegacyDailyReportState,
        backup: migrationBackup,
        lockProvider: opts.migrationLockProvider,
        commitAtomic: function (input) { return commitMigration(input); },
        createOperationId: opts.createMigrationOperationId
      });
    }

    function enqueue(task) {
      var result = tail.then(task);
      tail = result.catch(function () {});
      return result;
    }

    async function ensureReadyInternal() {
      if (opening) return opening;
      opening = (async function () {
        await journal.open();
        var raw = await snapshotStorage.read();
        var journalStatus = journal.status();
        if (raw === null || raw === undefined) {
          if (journalStatus.operationCount === 0) {
            hasData = false;
            return false;
          }
          // A committed journal without its full-state base cannot safely reconstruct unsupported fields.
          await coordinator.open();
          hasData = true;
          return true;
        }
        await coordinator.open();
        hasData = true;
        return true;
      })();
      try {
        var result = await opening;
        if (!result) opening = null;
        return result;
      } catch (error) { opening = null; throw error; }
    }

    function ensureReady() {
      return enqueue(ensureReadyInternal);
    }

    function load() {
      return enqueue(async function () {
        if (!await ensureReadyInternal()) return null;
        return coordinator.load();
      });
    }

    function save(text) {
      return enqueue(async function () {
        await ensureReadyInternal();
        var result = await coordinator.save(text);
        hasData = true;
        return result;
      });
    }

    function exportEnvelope() {
      return enqueue(async function () {
        await ensureReadyInternal();
        return coordinator.exportEnvelope();
      });
    }

    function previewDailyReportLedgerMigration() {
      if (!stagedMigration) {
        return Promise.resolve({ ok: false, ready: false, code: 'MIGRATION_TRANSACTION_UNAVAILABLE' });
      }
      return stagedMigration.preview();
    }

    function commitDailyReportLedgerMigration(token, explicitlyConfirmed) {
      if (!stagedMigration) {
        return Promise.resolve({ ok: false, committed: false, code: 'MIGRATION_TRANSACTION_UNAVAILABLE' });
      }
      return stagedMigration.commitPreview(token, explicitlyConfirmed);
    }

    function readMigrationSnapshot() {
      return enqueue(async function () {
        if (!await ensureReadyInternal()) return null;
        const text = await coordinator.load();
        const snapshotStatus = coordinator.status();
        if (typeof text !== 'string' || !Number.isSafeInteger(snapshotStatus.generation)) {
          throw new Error('The authoritative migration snapshot generation is unavailable.');
        }
        return { text: text, generation: snapshotStatus.generation };
      });
    }

    function commitMigration(input) {
      return enqueue(async function () {
        if (!await ensureReadyInternal()) {
          return { status: 'STALE_GENERATION', generation: 0 };
        }
        if (!input || !input.lockContext || typeof input.lockContext.assertCurrent !== 'function') {
          throw new TypeError('A live platform migration lock is required for commit.');
        }
        const result = await coordinator.commitMigration(input);
        if (result && result.status === 'COMMITTED') hasData = true;
        return result;
      });
    }

    function migrateDailyReportLedger() {
      // The former one-phase path is intentionally disabled. Only the staged
      // preview + explicit confirmation + OS lock + generation revalidation path
      // may perform a migration commit.
      return Promise.resolve({ ok: false, code: 'STAGED_MIGRATION_REQUIRED', migrated: false });
    }

    function resolveConflict(change) {
      return enqueue(async function () {
        var result = await coordinator.resolveConflict(change);
        if (result.ok) hasData = true;
        return result;
      });
    }

    function importEnvelope(envelope) {
      return enqueue(async function () {
        await ensureReadyInternal();
        var result = await coordinator.importEnvelope(envelope);
        hasData = true;
        return result;
      });
    }

    function resolveConflicts(changes) {
      return enqueue(async function () {
        var result = await coordinator.resolveConflicts(changes);
        if (result.ok) hasData = true;
        return result;
      });
    }

    function status() {
      return Object.assign({ hasData: hasData, opening: !!opening }, coordinator.status());
    }

    return Object.freeze({ load: load, save: save, exportEnvelope: exportEnvelope, importEnvelope: importEnvelope, readMigrationSnapshot: readMigrationSnapshot, commitMigration: commitMigration, previewDailyReportLedgerMigration: previewDailyReportLedgerMigration, commitDailyReportLedgerMigration: commitDailyReportLedgerMigration, migrateDailyReportLedger: migrateDailyReportLedger, resolveConflict: resolveConflict, resolveConflicts: resolveConflicts, status: status, ensureReady: ensureReady });
  }

  return Object.freeze({ createPersistence: createPersistence });
});
