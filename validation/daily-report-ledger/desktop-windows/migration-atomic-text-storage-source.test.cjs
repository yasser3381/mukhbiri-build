'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createWindowsAtomicTextStorage, MOVEFILE_REPLACE_EXISTING, MOVEFILE_WRITE_THROUGH } = require('./migration-atomic-text-storage-source');

function tempDirectory() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'mukhbiri-migration-atomic-'));
}

test('Windows atomic text storage verifies the replacement bytes after publication', async () => {
  const directory = tempDirectory();
  const target = path.join(directory, 'snapshot.dat');
  fs.writeFileSync(target, 'old');
  const calls = [];
  try {
    const storage = createWindowsAtomicTextStorage(target, {
      platform: 'win32',
      publish(source, destination) {
        calls.push({ source, destination });
        fs.renameSync(source, destination);
        return { method: 'MoveFileExW', flags: MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH };
      }
    });
    const result = await storage.writeAtomic('new durable snapshot');
    assert.equal(result.ok, true);
    assert.equal(result.writeThrough, true);
    assert.equal(await storage.read(), 'new durable snapshot');
    assert.equal(fs.readFileSync(target, 'utf8'), 'new durable snapshot');
    assert.equal(calls.length, 1);
    assert.equal(calls[0].destination, target);
    assert.equal(fs.existsSync(calls[0].source), false);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('Windows atomic text storage rejects symbolic-link targets before replacement', async t => {
  const directory = tempDirectory();
  const target = path.join(directory, 'snapshot.dat');
  const link = path.join(directory, 'snapshot-link.dat');
  fs.writeFileSync(target, 'preserve');
  try {
    try { fs.symlinkSync(target, link, 'file'); }
    catch (error) {
      if (process.platform === 'win32' && ['EPERM', 'EACCES', 'UNKNOWN'].includes(error.code)) {
        t.skip('The Windows runner does not permit creating a symbolic link for this test.');
        return;
      }
      throw error;
    }
    let publishCalls = 0;
    const storage = createWindowsAtomicTextStorage(link, {
      platform: 'win32',
      publish() { publishCalls += 1; throw new Error('must not publish'); }
    });
    await assert.rejects(storage.writeAtomic('must not replace'), { code: 'UNSAFE_TEXT_STORAGE_TARGET' });
    assert.equal(publishCalls, 0);
    assert.equal(fs.readFileSync(target, 'utf8'), 'preserve');
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
test('Windows native publication refuses to impersonate MoveFileExW on non-Windows hosts', async () => {
  if (process.platform === 'win32') return;
  const directory = tempDirectory();
  const target = path.join(directory, 'snapshot.dat');
  try {
    const storage = createWindowsAtomicTextStorage(target, { platform: 'win32' });
    await assert.rejects(storage.writeAtomic('must not publish'), { code: 'WINDOWS_NATIVE_BRIDGE_UNAVAILABLE' });
    assert.equal(fs.existsSync(target), false);
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
