'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { acquireWindowsExclusiveFileLock } = require('./windows-exclusive-file-lock-candidate');

const windowsOnly = { skip: process.platform !== 'win32' };

function makeDirectory() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'mukhbiri-win-lock-'));
}

test('Windows exclusive file handle serializes independent processes and releases cleanly', windowsOnly, async () => {
  const directory = makeDirectory();
  const lockPath = path.join(directory, 'migration.lock');
  let first;
  let second;
  try {
    first = await acquireWindowsExclusiveFileLock({ lockPath });
    assert.match(first.identity, /^[0-9A-F]{8}:[0-9A-F]{16}$/);
    await first.assertCurrent();

    await assert.rejects(
      acquireWindowsExclusiveFileLock({ lockPath }),
      { code: 'WINDOWS_LOCK_BUSY', win32Code: 32 }
    );

    await first.close();
    second = await acquireWindowsExclusiveFileLock({ lockPath });
    assert.equal(second.identity, first.identity);
    await second.assertCurrent();
  } finally {
    if (second) await second.close();
    if (first) await first.close();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('Windows kernel releases the exclusive handle when the lock owner process is terminated', windowsOnly, async () => {
  const directory = makeDirectory();
  const lockPath = path.join(directory, 'migration.lock');
  let owner;
  let successor;
  try {
    owner = await acquireWindowsExclusiveFileLock({ lockPath });
    const ownerPid = owner.ownerPid;
    assert.ok(Number.isInteger(ownerPid) && ownerPid > 0);
    process.kill(ownerPid);
    await owner.waitForOwnerExit();
    await assert.rejects(owner.assertCurrent(), { code: 'WINDOWS_LOCK_STALE' });

    // The terminated helper's kernel handle must be gone before a new process can acquire.
    successor = await acquireWindowsExclusiveFileLock({ lockPath });
    await successor.assertCurrent();
  } finally {
    if (successor) await successor.close();
    if (owner) {
      try { await owner.close(); } catch (_) {}
    }
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('Windows lock rejects a symlink or reparse-point lock file', windowsOnly, async () => {
  const directory = makeDirectory();
  const target = path.join(directory, 'target.dat');
  const lockPath = path.join(directory, 'migration.lock');
  fs.writeFileSync(target, 'do-not-lock-through-reparse');
  try {
    fs.symlinkSync(target, lockPath, 'file');
    await assert.rejects(
      acquireWindowsExclusiveFileLock({ lockPath }),
      { code: 'WINDOWS_LOCK_ACQUIRE_FAILED' }
    );
  } catch (error) {
    if (error && ['EPERM', 'EACCES', 'UNKNOWN'].includes(error.code)) {
      return;
    }
    throw error;
  } finally {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});


test('Windows lock provider waits for the current owner and acquires after release', windowsOnly, async () => {
  const directory = makeDirectory();
  const lockPath = path.join(directory, 'migration.lock');
  let first;
  let second;
  try {
    first = await acquireWindowsExclusiveFileLock({ lockPath });
    const waiting = acquireWindowsExclusiveFileLock({ lockPath, waitTimeoutMs: 5000 });
    await new Promise(resolve => setTimeout(resolve, 150));
    await first.close();
    second = await waiting;
    await second.assertCurrent();
  } finally {
    if (second) await second.close();
    if (first) await first.close();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
