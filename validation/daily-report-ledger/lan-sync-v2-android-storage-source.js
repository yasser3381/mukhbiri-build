(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.MukhbiriLanSyncAndroidStorage = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const FILE_TYPE = 'journal';
  const FILE_ID = 'replica-v2';
  const MAX_BYTES = 20 * 1024 * 1024;

  function createAndroidJournalStorage(ownerData) {
    if (!ownerData || typeof ownerData.ownerDataExists !== 'function'
        || typeof ownerData.ownerDataRead !== 'function'
        || typeof ownerData.ownerDataWrite !== 'function') {
      throw new TypeError('Owner-gated encrypted Android storage methods are required.');
    }

    async function read() {
      const exists = await ownerData.ownerDataExists(FILE_TYPE, FILE_ID);
      if (exists !== true) return null;
      const result = await ownerData.ownerDataRead(FILE_TYPE, FILE_ID);
      if (!result || typeof result.data !== 'string'
          || new TextEncoder().encode(result.data).byteLength > MAX_BYTES) {
        throw new Error('Android encrypted operation journal is invalid or too large.');
      }
      return result.data;
    }

    async function writeAtomic(text) {
      if (typeof text !== 'string' || new TextEncoder().encode(text).byteLength > MAX_BYTES) {
        throw new Error('Android operation journal content is invalid or too large.');
      }
      // The journal engine performs the authoritative read-back after this atomic native commit.
      await ownerData.ownerDataWrite(FILE_TYPE, FILE_ID, text);
      return { ok: true };
    }

    return Object.freeze({ read, writeAtomic });
  }

  return Object.freeze({ createAndroidJournalStorage, FILE_TYPE, FILE_ID, MAX_BYTES });
});
