'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const envelope = require('../daily-report-migration-backup-source');
const store = require('./daily-report-migration-backup-store-source');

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

function windowsTestOptions() {
  if (process.platform === 'win32') return { platform: 'win32' };
  return {
    platform: 'win32',
    publishWindows: (sourcePath, targetPath) => {
      // POSIX test stand-in for Win32 no-replace publication; Windows CI uses real MoveFileExW.
      fs.linkSync(sourcePath, targetPath);
      fs.unlinkSync(sourcePath);
      return { method: 'MoveFileExW', flags: store.MOVEFILE_WRITE_THROUGH, replaceExisting: false };
    }
  };
}

test('Windows migration backup store publishes write-through and verifies read-back', async () => {
  await withFolder(async folder => {
    const text = await envelope.build(source, options);
    const result = await store.writeExclusive(folder, text, windowsTestOptions());
    assert.equal(result.ok, true);
    assert.equal(result.verified, true);
    assert.equal(result.durability.fileSynced, true);
    assert.equal(result.durability.writeThrough, true);
    assert.equal(result.durability.directoryFsync, false);
    assert.equal(result.durability.publicationMethod, 'MoveFileExW');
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
    const firstResult = await store.writeExclusive(folder, first, windowsTestOptions());
    await assert.rejects(store.writeExclusive(folder, second, windowsTestOptions()),
      error => error.code === 'EEXIST');
    const after = await store.readVerified(folder, options.operationId);
    assert.equal(after.sourceText, source);
    assert.equal(after.envelopeSha256, firstResult.envelopeSha256);
  });
});

test('Windows migration backup store fails closed when native publication fails', async () => {
  await withFolder(async folder => {
    const text = await envelope.build(source, options);
    await assert.rejects(store.writeExclusive(folder, text, {
      platform: 'win32',
      publishWindows: () => {
        const error = new Error('native publisher unavailable');
        error.code = 'WINDOWS_NATIVE_BRIDGE_UNAVAILABLE';
        throw error;
      }
    }), error => error.code === 'WINDOWS_NATIVE_BRIDGE_UNAVAILABLE' && !error.targetPublished);
    assert.deepEqual(fs.readdirSync(folder), []);
  });
});

test('Windows migration backup store detects corruption after publication', async () => {
  await withFolder(async folder => {
    const text = await envelope.build(source, options);
    await assert.rejects(store.writeExclusive(folder, text, {
      platform: 'win32',
      publishWindows: (sourcePath, targetPath) => {
        fs.linkSync(sourcePath, targetPath);
        fs.unlinkSync(sourcePath);
        fs.appendFileSync(targetPath, 'tampered');
        return { method: 'MoveFileExW', flags: store.MOVEFILE_WRITE_THROUGH, replaceExisting: false };
      }
    }), error => error.code === 'READ_BACK_MISMATCH' && error.targetPublished === true);
  });
});

test('Windows migration backup store uses the real native publisher on Windows CI', async () => {
  if (process.platform !== 'win32') return;
  await withFolder(async folder => {
    const text = await envelope.build(source, options);
    const result = await store.writeExclusive(folder, text);
    assert.equal(result.durability.publicationMethod, 'MoveFileExW');
    assert.equal(result.durability.writeThrough, true);
  });
});

test('Windows migration backup store rejects invalid operation IDs and symbolic-link folders', async () => {
  assert.throws(() => store.fileNameFor('../bad'), error => error.code === 'INVALID_OPERATION_ID');
  await withFolder(async folder => {
    const link = folder + '-link';
    fs.symlinkSync(folder, link, process.platform === 'win32' ? 'junction' : 'dir');
    try {
      const text = await envelope.build(source, options);
      await assert.rejects(store.writeExclusive(link, text, windowsTestOptions()),
        error => error.code === 'UNSAFE_BACKUP_FOLDER');
    } finally {
      fs.unlinkSync(link);
    }
  });
});
