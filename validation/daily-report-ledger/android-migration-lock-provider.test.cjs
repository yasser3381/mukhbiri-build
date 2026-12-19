'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createAndroidMigrationLockProvider } = require('./android-migration-lock-provider');

const token = '0123456789abcdef0123456789abcdef';

test('maps the registered backup plugin acquire/assert/fence/release API to persistence', async () => {
  const calls = [];
  const native = {
    async acquireLock() { calls.push(['acquire']); return { token }; },
    async assertLock(input) { calls.push(['assert', input.token]); return { ok: true }; },
    async reserveFence(input) { calls.push(['fence', input.token]); return { ok: true, fence: 9 }; },
    async releaseLock(input) { calls.push(['release', input.token]); return { released: true }; }
  };
  const lock = await createAndroidMigrationLockProvider(native).acquire();
  assert.equal(lock.getNativeToken(), token);
  await lock.assertCurrent();
  assert.equal(await lock.reserveFence(), 9);
  await lock.close();
  await lock.close();
  assert.deepEqual(calls, [
    ['acquire'],
    ['assert', token],
    ['assert', token],
    ['fence', token],
    ['assert', token],
    ['release', token]
  ]);
  await assert.rejects(lock.assertCurrent(), { code: 'PERSISTENCE_LOCK_CLOSED' });
  await assert.rejects(lock.reserveFence(), { code: 'PERSISTENCE_LOCK_CLOSED' });
  assert.throws(() => lock.getNativeToken(), { code: 'PERSISTENCE_LOCK_CLOSED' });
});

test('releases native lock even when caller operation fails', async () => {
  const calls = [];
  const native = {
    async acquireLock() { return { token }; },
    async assertLock() { calls.push('assert'); throw new Error('lock identity changed'); },
    async reserveFence() { return { ok: true, fence: 1 }; },
    async releaseLock() { calls.push('release'); }
  };
  const lock = await createAndroidMigrationLockProvider(native).acquire();
  await assert.rejects(lock.assertCurrent(), /identity changed/);
  await lock.close();
  assert.deepEqual(calls, ['assert', 'release']);
});

test('rejects missing or malformed native plugin contract', () => {
  assert.throws(() => createAndroidMigrationLockProvider(null), /lock methods are required/);
  assert.throws(() => createAndroidMigrationLockProvider({ acquireLock() {} }), /lock methods are required/);
});

test('rejects native acquisition without a valid 32-character opaque token', async () => {
  const provider = createAndroidMigrationLockProvider({
    async acquireLock() { return { token: 'token-0123456789abcdef' }; },
    async assertLock() {},
    async reserveFence() { return { ok: true, fence: 1 }; },
    async releaseLock() {}
  });
  await assert.rejects(provider.acquire(), /invalid migration lock token/);
});

test('keeps handle retryable when native release call fails transiently', async () => {
  let attempts = 0;
  const native = {
    async acquireLock() { return { token }; },
    async assertLock() { return { ok: true }; },
    async reserveFence() { return { ok: true, fence: 1 }; },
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
