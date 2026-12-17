(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.MukhbiriLanSyncAndroidSnapshotStorage = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const FILE_TYPE = 'snapshot';
  const FILE_ID = 'app-state-v2';
  const MAX_BYTES = 20 * 1024 * 1024;
  function createAndroidSnapshotStorage(ownerData) {
    let lockContextProvider = null;
    function currentLockContext() {
      const context = lockContextProvider && lockContextProvider();
      if (!context || typeof context.assertCurrent !== 'function'
          || typeof context.getNativeToken !== 'function') {
        const error = new Error('Android snapshot IO requires the active persistence transaction lock.');
        error.code = 'OWNER_DATA_LOCK_REQUIRED';
        throw error;
      }
      return context;
    }

    if (!ownerData || typeof ownerData.ownerDataExists !== 'function'
        || typeof ownerData.ownerDataRead !== 'function'
        || typeof ownerData.ownerDataWrite !== 'function') {
      throw new TypeError('Owner-gated encrypted Android storage methods are required.');
    }

    async function read() {
      const lockContext = currentLockContext();
      const exists = await ownerData.ownerDataExists(FILE_TYPE, FILE_ID, lockContext);
      if (exists !== true) return null;
      const result = await ownerData.ownerDataRead(FILE_TYPE, FILE_ID, lockContext);
      if (!result || typeof result.data !== 'string'
          || new TextEncoder().encode(result.data).byteLength > MAX_BYTES) {
        throw new Error('Android encrypted coordinated snapshot is invalid or too large.');
      }
      return result.data;
    }

    async function writeAtomic(text) {
      const lockContext = currentLockContext();
      if (typeof text !== 'string' || new TextEncoder().encode(text).byteLength > MAX_BYTES) {
        throw new Error('Android coordinated snapshot content is invalid or too large.');
      }
      await ownerData.ownerDataWrite(FILE_TYPE, FILE_ID, text, lockContext);
      const verified = await read();
      if (verified !== text) throw new Error('Android coordinated snapshot read-back differs from committed bytes.');
      return { ok: true };
    }

    function setLockContextProvider(provider) {
      if (typeof provider !== 'function') throw new TypeError('A lock-context provider is required.');
      lockContextProvider = provider;
    }

    return Object.freeze({ read, writeAtomic, setLockContextProvider });
  }

  return Object.freeze({ createAndroidSnapshotStorage, FILE_TYPE, FILE_ID, MAX_BYTES });
});
