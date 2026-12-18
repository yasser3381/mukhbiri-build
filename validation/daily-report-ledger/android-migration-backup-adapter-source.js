(function (root, factory) {
  var envelope = typeof module === 'object' && module.exports
    ? require('./daily-report-migration-backup')
    : (root && root.MukhbiriDailyReportMigrationBackup);
  var sha256 = typeof module === 'object' && module.exports
    ? require('./lan-sync-sha256')
    : (root && root.MukhbiriSha256);
  var api = factory(envelope, sha256);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.MukhbiriAndroidMigrationBackupAdapter = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (envelope, sha256) {
  'use strict';
  function fail(code, message) { var error = new Error(message); error.code = code; throw error; }

  function createAndroidMigrationBackupAdapter(plugin) {
    if (!plugin || typeof plugin.read !== 'function' || typeof plugin.write !== 'function') {
      throw new TypeError('The registered MukhbiriMigrationBackup Capacitor plugin is required.');
    }
    if (!envelope || typeof envelope.build !== 'function' || typeof envelope.parse !== 'function' ||
        !sha256 || typeof sha256.digest !== 'function') {
      throw new TypeError('Migration-backup envelope and SHA-256 implementations are required.');
    }

    async function verifyRead(input) {
      if (!input.lockContext || typeof input.lockContext.getNativeToken !== 'function') fail('ANDROID_BACKUP_LOCK_REQUIRED', 'A live Android migration lock is required for backup access.');
      await input.lockContext.assertCurrent();
      var lockToken = input.lockContext.getNativeToken();
      var response = await plugin.read({ operationId: input.operationId, lockToken: lockToken });
      if (!response || response.ok !== true || response.operationId !== input.operationId ||
          typeof response.data !== 'string') {
        fail('ANDROID_BACKUP_READ_INVALID', 'Android returned an invalid migration-backup read result.');
      }
      var parsed = await envelope.parse(response.data);
      if (parsed.operationId !== input.operationId || parsed.sourceText !== input.sourceText ||
          parsed.sourceSha256 !== sha256.digest(input.sourceText)) {
        fail('MIGRATION_BACKUP_SOURCE_MISMATCH',
          'The existing Android migration backup does not match the exact source snapshot.');
      }
      return Object.freeze({
        ok: true, operationId: parsed.operationId, sourceText: parsed.sourceText,
        sourceSha256: parsed.sourceSha256, envelopeSha256: parsed.envelopeSha256
      });
    }

    async function ensureVerified(input) {
      if (!input || typeof input.sourceText !== 'string' ||
          typeof input.operationId !== 'string' || !/^[a-f0-9]{32}$/.test(input.operationId)) {
        fail('INVALID_MIGRATION_BACKUP_REQUEST', 'A valid operation ID and exact source text are required.');
      }
      try { return await verifyRead(input); }
      catch (error) { if (!error || error.code !== 'BACKUP_NOT_FOUND') throw error; }

      var backupText = await envelope.build(input.sourceText, { operationId: input.operationId });
      await input.lockContext.assertCurrent();
      var lockToken = input.lockContext.getNativeToken();
      if (typeof lockToken !== 'string' || !/^[a-f0-9]{32}$/.test(lockToken)) {
        fail('ANDROID_BACKUP_LOCK_REQUIRED', 'A valid native Android migration lock token is required for backup publication.');
      }
      var written = await plugin.write({ data: backupText, lockToken: lockToken });
      await input.lockContext.assertCurrent();
      if (!written || written.ok !== true || written.verified !== true ||
          written.operationId !== input.operationId) {
        fail('ANDROID_BACKUP_WRITE_UNVERIFIED',
          'Android did not confirm exclusive publication and encrypted read-back verification.');
      }
      return verifyRead(input);
    }

    return Object.freeze({ ensureVerified: ensureVerified });
  }
  return Object.freeze({ createAndroidMigrationBackupAdapter: createAndroidMigrationBackupAdapter });
});
