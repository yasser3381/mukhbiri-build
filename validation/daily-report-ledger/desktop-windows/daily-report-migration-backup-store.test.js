'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const envelope = require('../daily-report-migration-backup');
const store = require('./daily-report-migration-backup-store');

const source = JSON.stringify({
  settings: { year: '2026/2027' },
  reference: { teachers: [] },
  dailyReports: [{ id: 'migration-store-fixture', date: '2026-12-11' }]
});
const options = {
  operationId: 'abcdef0123456789abcdef0123456789',
  createdAt: '2026-12-11T12:00:00.000Z'
};

async function withFolder(fn) {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'mukhbiri-migration-backup-'));
  try { await fn(folder); }
  finally { fs.rmSync(folder, { recursive: true, force: true }); }
}

test('Windows migration backup store writes exclusively, syncs, and verifies read-back', async () => {
  await withFolder(async folder => {
    const text = await envelope.build(source, options);
    let syncCalls = 0;
    const result = await store.writeExclusive(folder, text, {
      platform: 'win32',
      syncDirectory: () => { syncCalls += 1; return true; }
    });
    assert.equal(result.ok, true);
    assert.equal(result.verified, true);
    assert.equal(result.durability.fileSynced, true);
    assert.equal(result.durability.directoryEntrySynced, true);
    assert.equal(syncCalls, 1);
    const restored = await store.readVerified(folder, options.operationId);
    assert.equal(restored.sourceText, source);
    assert.equal(restored.envelopeSha256, result.envelopeSha256);
  });
});

test('Windows migration backup store never replaces an existing operation file', async () => {
  await withFolder(async folder => {
    const first = await envelope.build(source, options);
    const changedSource = source.replace('migration-store-fixture', 'different-fixture');
    const second = await envelope.build(changedSource, options);
    const firstResult = await store.writeExclusive(folder, first, {
      platform: 'win32',
      syncDirectory: () => true
    });
    await assert.rejects(store.writeExclusive(folder, second, {
      platform: 'win32',
      syncDirectory: () => {}
    }), error => error.code === 'EEXIST');
    const after = await store.readVerified(folder, options.operationId);
    assert.equal(after.sourceText, source);
    assert.equal(after.envelopeSha256, firstResult.envelopeSha256);
  });
});

test('Windows migration backup store fails closed if directory durability cannot be confirmed', async () => {
  await withFolder(async folder => {
    const text = await envelope.build(source, options);
    await assert.rejects(store.writeExclusive(folder, text, {
      platform: 'win32',
      syncDirectory: () => {
        const error = new Error('directory flush unavailable');
        error.code = 'DIRECTORY_SYNC_FAILED';
        throw error;
      }
    }), error => error.code === 'DIRECTORY_SYNC_FAILED' && error.targetPublished === true);
    const restored = await store.readVerified(folder, options.operationId);
    assert.equal(restored.sourceText, source);
  });
});

test('Windows migration backup store default Windows path refuses unsupported directory sync', async () => {
  await withFolder(async folder => {
    const text = await envelope.build(source, options);
    await assert.rejects(store.writeExclusive(folder, text, { platform: 'win32' }),
      error => error.code === 'WINDOWS_DIRECTORY_SYNC_UNAVAILABLE' && error.targetPublished === true);
  });
});

test('Windows migration backup store rejects invalid operation IDs and symbolic-link folders', async () => {
  assert.throws(() => store.fileNameFor('../bad'), error => error.code === 'INVALID_OPERATION_ID');
  await withFolder(async folder => {
    const link = folder + '-link';
    fs.symlinkSync(folder, link, process.platform === 'win32' ? 'junction' : 'dir');
    try {
      const text = await envelope.build(source, options);
      await assert.rejects(store.writeExclusive(link, text, {
        platform: 'win32',
        syncDirectory: () => {}
      }), error => error.code === 'UNSAFE_BACKUP_FOLDER');
    } finally {
      fs.unlinkSync(link);
    }
  });
});

test('Windows migration backup store rejects an unconfirmed directory-sync result', async () => {
  await withFolder(async folder => {
    const text = await envelope.build(source, options);
    await assert.rejects(store.writeExclusive(folder, text, {
      platform: 'win32',
      syncDirectory: () => false
    }), error => error.code === 'DIRECTORY_SYNC_UNCONFIRMED' && error.targetPublished === true);
  });
});
