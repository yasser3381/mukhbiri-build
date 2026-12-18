(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.MukhbiriAndroidMigrationLockProvider = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function () {
  'use strict';

/**
 * Adapts the Capacitor MukhbiriMigrationBackupLock plugin to the
 * lan-sync-v2-persistence lockProvider contract. This is an opt-in adapter:
 * callers must explicitly supply a registered native plugin instance.
 */
function createAndroidMigrationLockProvider(nativePlugin) {
  if (!nativePlugin || typeof nativePlugin.acquireLock !== 'function'
      || typeof nativePlugin.assertLock !== 'function'
      || typeof nativePlugin.releaseLock !== 'function') {
    throw new TypeError('A registered MukhbiriMigrationBackupLock Capacitor plugin is required.');
  }

  return Object.freeze({
    async acquire() {
      const acquired = await nativePlugin.acquireLock();
      const token = acquired && acquired.token;
      if (typeof token !== 'string' || token.length < 16) {
        throw new Error('Native migration lock returned an invalid token.');
      }
      let closed = false;
      return Object.freeze({
        // Native backup adapters can forward this opaque token to the backup plugin,
        // allowing it to validate/reuse the same lock instead of opening a second flock.
        getNativeToken() {
          if (closed) {
            const error = new Error('Android migration lock handle is closed.');
            error.code = 'PERSISTENCE_LOCK_CLOSED';
            throw error;
          }
          return token;
        },
        async assertCurrent() {
          if (closed) {
            const error = new Error('Android migration lock handle is closed.');
            error.code = 'PERSISTENCE_LOCK_CLOSED';
            throw error;
          }
          await nativePlugin.assertLock({ token });
        },
        async close() {
          if (closed) return;
          await nativePlugin.releaseLock({ token });
          closed = true;
        }
      });
    }
  });
}

return Object.freeze({ createAndroidMigrationLockProvider });
});
