(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.MukhbiriAndroidMigrationLockProvider = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function () {
  'use strict';
  function fail(code, message) { var error = new Error(message); error.code = code; throw error; }

  function createAndroidMigrationLockProvider(nativePlugin) {
    if (!nativePlugin || typeof nativePlugin.acquireLock !== 'function'
        || typeof nativePlugin.assertLock !== 'function'
        || typeof nativePlugin.reserveFence !== 'function'
        || typeof nativePlugin.releaseLock !== 'function') {
      throw new TypeError('The registered MukhbiriMigrationBackup lock methods are required.');
    }
    return Object.freeze({
      async acquire() {
        var acquired = await nativePlugin.acquireLock();
        var token = acquired && acquired.token;
        if (typeof token !== 'string' || !/^[a-f0-9]{32}$/.test(token)) {
          fail('ANDROID_MIGRATION_LOCK_INVALID', 'Android returned an invalid migration lock token.');
        }
        var closed = false;
        function assertOpen() {
          if (closed) fail('PERSISTENCE_LOCK_CLOSED', 'Android migration lock handle is closed.');
        }
        return Object.freeze({
          getNativeToken: function () { assertOpen(); return token; },
          async assertCurrent() { assertOpen(); await nativePlugin.assertLock({ token: token }); },
          async reserveFence() {
            assertOpen();
            await nativePlugin.assertLock({ token: token });
            var result = await nativePlugin.reserveFence({ token: token });
            if (!result || result.ok !== true || !Number.isSafeInteger(result.fence) || result.fence < 1) {
              fail('ANDROID_MIGRATION_FENCE_INVALID', 'Android did not return a durable fencing value.');
            }
            await nativePlugin.assertLock({ token: token });
            return result.fence;
          },
          async close() {
            if (closed) return;
            await nativePlugin.releaseLock({ token: token });
            closed = true;
          }
        });
      }
    });
  }
  return Object.freeze({ createAndroidMigrationLockProvider: createAndroidMigrationLockProvider });
});
