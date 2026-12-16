'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createAndroidMigrationLockProvider } = require('./android-migration-lock-provider');

test('maps native acquire/assert/release to persistence lockProvider contract', async () => {
  const calls = [];
  const native = {
    async acquireLock() { calls.push(['acquire']); return { token: 'token-0123456789abcdef' }; },
    async assertLock(input) { calls.push(['assert', input.token]); return { ok: true }; },
    async releaseLock(input) { calls.push(['release', input.token]); return { released: true }; }
  };
  const provider = createAndroidMigrationLockProvider(native);
  const lock = await provider.acquire();
  assert.equal(lock.getNativeToken(), 'token-0123456789abcdef');
  await lock.assertCurrent();
  await lock.close();
  await lock.close();
  assert.deepEqual(calls, [
    ['acquire'],
    ['assert', 'token-0123456789abcdef'],
    ['release', 'token-0123456789abcdef']
  ]);
  await assert.rejects(lock.assertCurrent(), { code: 'PERSISTENCE_LOCK_CLOSED' });
  assert.throws(() => lock.getNativeToken(), { code: 'PERSISTENCE_LOCK_CLOSED' });
});

test('releases native lock even when caller operation fails', async () => {
  const calls = [];
  const native = {
    async acquireLock() { return { token: 'token-0123456789abcdef' }; },
    async assertLock() { calls.push('assert'); throw new Error('lock identity changed'); },
    async releaseLock() { calls.push('release'); }
  };
  const lock = await createAndroidMigrationLockProvider(native).acquire();
  await assert.rejects(lock.assertCurrent(), /identity changed/);
  await lock.close();
  assert.deepEqual(calls, ['assert', 'release']);
});

test('rejects missing or malformed native plugin contract', () => {
  assert.throws(() => createAndroidMigrationLockProvider(null), /Capacitor plugin/);
  assert.throws(() => createAndroidMigrationLockProvider({ acquireLock() {} }), /Capacitor plugin/);
});

test('rejects native acquisition without a valid opaque token', async () => {
  const provider = createAndroidMigrationLockProvider({
    async acquireLock() { return { token: '' }; },
    async assertLock() {},
    async releaseLock() {}
  });
  await assert.rejects(provider.acquire(), /invalid token/);
});

test('keeps handle retryable when native release call fails transiently', async () => {
  let attempts = 0;
  const native = {
    async acquireLock() { return { token: 'token-0123456789abcdef' }; },
    async assertLock() { return { ok: true }; },
    async releaseLock() {
      attempts += 1;
      if (attempts === 1) throw new Error('temporary bridge failure');
      return { released: true };
    }
  };
  const lock = await createAndroidMigrationLockProvider(native).acquire();
  await assert.rejects(lock.close(), /temporary bridge failure/);
  await lock.assertCurrent();
  await lock.close();
  await lock.close();
  assert.equal(attempts, 2);
  await assert.rejects(lock.assertCurrent(), { code: 'PERSISTENCE_LOCK_CLOSED' });
});
