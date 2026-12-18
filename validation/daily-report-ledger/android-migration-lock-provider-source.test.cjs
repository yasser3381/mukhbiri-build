'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createAndroidMigrationLockProvider } = require('./android-migration-lock-provider-source');

test('acquires, asserts, reserves a durable fence, and releases the native migration lock', async () => {
  const calls = [];
  const token = 'a'.repeat(32);
  const native = {
    async acquireLock() { calls.push('acquire'); return { ok: true, token }; },
    async assertLock(input) { assert.equal(input.token, token); calls.push('assert'); return { ok: true }; },
    async reserveFence(input) { assert.equal(input.token, token); calls.push('fence'); return { ok: true, fence: 9 }; },
    async releaseLock(input) { assert.equal(input.token, token); calls.push('release'); return { ok: true }; }
  };
  const lock = await createAndroidMigrationLockProvider(native).acquire();
  assert.equal(lock.getNativeToken(), token);
  await lock.assertCurrent();
  assert.equal(await lock.reserveFence(), 9);
  await lock.close();
  assert.deepEqual(calls, ['acquire', 'assert', 'assert', 'fence', 'assert', 'release']);
  await assert.rejects(lock.assertCurrent(), { code: 'PERSISTENCE_LOCK_CLOSED' });
});

test('rejects malformed token and missing native fencing method', async () => {
  assert.throws(() => createAndroidMigrationLockProvider({}), /lock methods are required/i);
  const provider = createAndroidMigrationLockProvider({
    async acquireLock() { return { token: 'invalid' }; },
    async assertLock() {}, async reserveFence() {}, async releaseLock() {}
  });
  await assert.rejects(provider.acquire(), { code: 'ANDROID_MIGRATION_LOCK_INVALID' });
});

test('does not mark a failed native release as closed, allowing a safe retry', async () => {
  let releases = 0;
  const token = 'b'.repeat(32);
  const lock = await createAndroidMigrationLockProvider({
    async acquireLock() { return { token }; },
    async assertLock() { return { ok: true }; },
    async reserveFence() { return { ok: true, fence: 1 }; },
    async releaseLock() { releases++; if (releases === 1) throw new Error('bridge unavailable'); return { ok: true }; }
  }).acquire();
  await assert.rejects(lock.close(), /bridge unavailable/);
  await lock.assertCurrent();
  await lock.close();
  assert.equal(releases, 2);
});
