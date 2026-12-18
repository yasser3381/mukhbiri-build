'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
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


test('Windows lock reserves a durable monotonic fencing counter across acquisitions', windowsOnly, async () => {
  const directory = makeDirectory();
  const lockPath = path.join(directory, 'migration.lock');
  let first;
  let second;
  try {
    first = await acquireWindowsExclusiveFileLock({ lockPath });
    assert.equal(await first.reserveFence(), 1);
    assert.equal(await first.reserveFence(), 2);
    await first.close();
    await assert.rejects(first.reserveFence(), { code: 'WINDOWS_LOCK_STALE' });

    second = await acquireWindowsExclusiveFileLock({ lockPath });
    assert.equal(await second.reserveFence(), 3);
    assert.equal(fs.readFileSync(lockPath + '.fence', 'utf8'), '3');
  } finally {
    if (second) await second.close();
    if (first) await first.close();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('Windows lock helper exits and releases its handle when the owning Node process dies', windowsOnly, async () => {
  const directory = makeDirectory();
  const lockPath = path.join(directory, 'migration.lock');
  const modulePath = require.resolve('./windows-exclusive-file-lock-candidate');
  const parentScript = [
    "const { acquireWindowsExclusiveFileLock } = require(process.argv[1]);",
    "(async () => {",
    "  const lock = await acquireWindowsExclusiveFileLock({ lockPath: process.argv[2] });",
    "  process.stdout.write('HELPER_PID=' + lock.ownerPid + String.fromCharCode(10));",
    "  setInterval(() => {}, 1000);",
    "})().catch(error => { process.stderr.write(String(error && error.stack || error)); process.exitCode = 1; });"
  ].join(String.fromCharCode(10));
  let owner;
  let helperPid = null;
  let successor;
  try {
    owner = spawn(process.execPath, ['-e', parentScript, modulePath, lockPath], {
      windowsHide: true, stdio: ['ignore', 'pipe', 'pipe']
    });
    let stdout = '';
    let stderr = '';
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Windows lock-owning Node process did not acquire the lock.')), 20000);
      owner.stdout.on('data', chunk => {
        stdout += chunk.toString('utf8');
        const match = stdout.match(/HELPER_PID=(\d+)/);
        if (match) {
          helperPid = Number(match[1]);
          clearTimeout(timer);
          resolve();
        }
      });
      owner.stderr.on('data', chunk => { stderr += chunk.toString('utf8'); });
      owner.once('error', error => { clearTimeout(timer); reject(error); });
      owner.once('exit', code => {
        if (helperPid === null) {
          clearTimeout(timer);
          reject(new Error('Lock owner exited before acquisition: ' + stderr + stdout + ' (exit ' + code + ')'));
        }
      });
    });
    assert.ok(Number.isInteger(helperPid) && helperPid > 0);
    owner.kill();
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Owning Node process did not terminate.')), 10000);
      owner.once('exit', () => { clearTimeout(timer); resolve(); });
      owner.once('error', error => { clearTimeout(timer); reject(error); });
    });

    successor = await acquireWindowsExclusiveFileLock({ lockPath, waitTimeoutMs: 10000 });
    await successor.assertCurrent();
  } finally {
    if (successor) await successor.close();
    if (owner && owner.exitCode === null) {
      try { owner.kill(); } catch (_) {}
    }
    if (helperPid && !successor) {
      try { process.kill(helperPid); } catch (_) {}
    }
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
