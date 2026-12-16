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
          closed = true;
          await nativePlugin.releaseLock({ token });
        }
      });
    }
  });
}

module.exports = Object.freeze({ createAndroidMigrationLockProvider });
