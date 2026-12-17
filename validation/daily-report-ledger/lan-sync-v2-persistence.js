(function (root, factory) {
  var coordinatorApi = typeof module === 'object' && module.exports
    ? require('./lan-sync-v2-transaction-coordinator')
    : (root && root.MukhbiriLanSyncTransactionCoordinator);
  if (!coordinatorApi) throw new Error('Load the transaction coordinator before the persistence facade.');
  var migrationAdapter = typeof module === 'object' && module.exports
    ? require('./daily-report-ledger-adapter')
    : (root && root.MukhbiriDailyReportLedgerAdapter);
  var api = factory(coordinatorApi, migrationAdapter);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.MukhbiriLanSyncV2Persistence = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function (coordinatorApi, migrationAdapter) {
  'use strict';

  function createPersistence(options) {
    var opts = options || {};
    var journal = opts.journal;
    var snapshotStorage = opts.snapshotStorage;
    var lockProvider = opts.lockProvider;
    var lockContextTargets = Array.isArray(opts.lockContextTargets) ? opts.lockContextTargets.slice() : [];
    var activeLockContext = null;
    if (!journal || typeof journal.open !== 'function' || typeof journal.status !== 'function'
        || !snapshotStorage || typeof snapshotStorage.read !== 'function'
        || typeof snapshotStorage.writeAtomic !== 'function'
        || !lockProvider || typeof lockProvider.acquire !== 'function') {
      throw new TypeError('A durable journal, snapshot storage, and cross-process transaction lock provider are required.');
    }
    lockContextTargets.forEach(function (target) {
      if (!target || typeof target.setLockContextProvider !== 'function') {
        throw new TypeError('Every lock-context target must support setLockContextProvider.');
      }
      // Instance-local context exists only while this facade owns its exclusive lock.
      target.setLockContextProvider(function () { return activeLockContext; });
    });
    var coordinator = coordinatorApi.createTransactionCoordinator({
      journal: journal,
      snapshotStorage: snapshotStorage,
      emptyState: opts.emptyState
    });
    var opening = null;
    var hasData = false;
    var tail = Promise.resolve();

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

    async function withExclusiveLock(task) {
      var lock = await lockProvider.acquire();
      if (!lock || typeof lock.assertCurrent !== 'function' || typeof lock.close !== 'function') {
        if (lock && typeof lock.close === 'function') {
          try { await lock.close(); } catch (_) {}
        }
        var invalid = new Error('The transaction lock provider returned an invalid lock handle.');
        invalid.code = 'PERSISTENCE_LOCK_INVALID';
        throw invalid;
      }
      var primary = null;
      if (activeLockContext !== null) {
        try { await lock.close(); } catch (_) {}
        var nested = new Error('A persistence facade cannot nest transaction lock scopes.');
        nested.code = 'PERSISTENCE_LOCK_NESTED';
        throw nested;
      }
      activeLockContext = lock;
      try {
        await lock.assertCurrent();
        if (task.refreshJournalOnly === true) {
          await coordinator.refreshJournal();
        } else {
          var durableSnapshot = await snapshotStorage.read();
          if (hasData || coordinator.status().opened || journal.status().operationCount > 0
              || (durableSnapshot !== null && durableSnapshot !== undefined)) {
            opening = null;
            await coordinator.refresh();
            hasData = true;
          }
        }
        var result = await task(lock);
        try { await lock.assertCurrent(); }
        catch (lostError) {
          lostError.code = 'PERSISTENCE_LOCK_LOST_AFTER_OPERATION';
          lostError.outcomeMayBeCommitted = true;
          throw lostError;
        }
        return result;
      } catch (error) {
        primary = error;
        throw error;
      } finally {
        // Revoke the context before releasing the native handle; late IO fails closed.
        activeLockContext = null;
        try { await lock.close(); }
        catch (closeError) {
          if (primary) primary.suppressed = (primary.suppressed || []).concat(closeError);
          else {
            var releaseError = new Error('The persistence operation finished, but its cross-process lock could not be released cleanly.');
            releaseError.code = 'PERSISTENCE_LOCK_CLOSE_FAILED';
            releaseError.outcomeMayBeCommitted = true;
            releaseError.cause = closeError;
            throw releaseError;
          }
        }
      }
    }

    function ensureReady() {
      return enqueue(function () { return withExclusiveLock(ensureReadyInternal); });
    }

    function load() {
      return enqueue(function () { return withExclusiveLock(async function () {
        if (!await ensureReadyInternal()) return null;
        return coordinator.load();
      }); });
    }

    function save(text) {
      return enqueue(function () { return withExclusiveLock(async function () {
        await ensureReadyInternal();
        var result = await coordinator.save(text);
        hasData = true;
        return result;
      }); });
    }

    function exportEnvelope() {
      return enqueue(function () { return withExclusiveLock(async function () {
        await ensureReadyInternal();
        return coordinator.exportEnvelope();
      }); });
    }

    function migrateDailyReportLedger() {
      return enqueue(function () { return withExclusiveLock(async function () {
        if (!await ensureReadyInternal()) {
          return { ok: false, code: 'NO_STATE', migrated: false };
        }
        var currentText = await coordinator.load();
        var current = JSON.parse(currentText);
        if (Object.prototype.hasOwnProperty.call(current, 'dailyReportLedger')) {
          return { ok: true, code: 'ALREADY_MIGRATED', migrated: false, ledger: current.dailyReportLedger };
        }
        if (!migrationAdapter || typeof migrationAdapter.adaptLegacyDailyReportState !== 'function') {
          return { ok: false, code: 'MIGRATION_ADAPTER_UNAVAILABLE', migrated: false };
        }
        var adapted = migrationAdapter.adaptLegacyDailyReportState(current);
        if (!adapted || adapted.ok !== true) {
          return Object.assign({ migrated: false }, adapted || { ok: false, code: 'MIGRATION_REJECTED' });
        }
        var next = Object.assign({}, current, { dailyReportLedger: adapted.state });
        var saved = await coordinator.save(JSON.stringify(next));
        hasData = true;
        return {
          ok: true,
          code: 'DAILY_REPORT_LEDGER_MIGRATED',
          migrated: true,
          generation: saved.generation,
          ledger: adapted.state
        };
      }); });
    }

    function resolveConflict(change) {
      var task = async function () {
        var result = await coordinator.resolveConflict(change);
        if (result.ok) hasData = true;
        return result;
      };
      task.refreshJournalOnly = true;
      return enqueue(function () { return withExclusiveLock(task); });
    }

    function importEnvelope(envelope) {
      return enqueue(function () { return withExclusiveLock(async function () {
        await ensureReadyInternal();
        var result = await coordinator.importEnvelope(envelope);
        hasData = true;
        return result;
      }); });
    }

    function resolveConflicts(changes) {
      var task = async function () {
        var result = await coordinator.resolveConflicts(changes);
        if (result.ok) hasData = true;
        return result;
      };
      task.refreshJournalOnly = true;
      return enqueue(function () { return withExclusiveLock(task); });
    }

    function status() {
      return Object.assign({ hasData: hasData, opening: !!opening }, coordinator.status());
    }

    return Object.freeze({ load: load, save: save, exportEnvelope: exportEnvelope, importEnvelope: importEnvelope, migrateDailyReportLedger: migrateDailyReportLedger, resolveConflict: resolveConflict, resolveConflicts: resolveConflicts, status: status, ensureReady: ensureReady });
  }

  return Object.freeze({ createPersistence: createPersistence });
});
