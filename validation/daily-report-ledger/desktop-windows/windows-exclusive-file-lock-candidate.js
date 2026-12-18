'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { createWindowsAtomicTextStorage } = require('./windows-atomic-text-storage-candidate');

function fail(code, message, extra) {
  const error = new Error(message);
  error.code = code;
  if (extra) Object.assign(error, extra);
  throw error;
}

function getPowerShellPath() {
  const root = process.env.SystemRoot || process.env.WINDIR || 'C:\\Windows';
  return path.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
}

function buildScript(lockPath, waitTimeoutMs) {
  const encodedPath = Buffer.from(lockPath, 'utf8').toString('base64');
  return [
    "$ErrorActionPreference = 'Stop'",
    "$lockPath = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('" + encodedPath + "'))",
    "Add-Type -TypeDefinition @'",
    'using System;',
    'using System.ComponentModel;',
    'using System.Runtime.InteropServices;',
    'using System.Diagnostics;',
    'using System.Threading;',
    'public static class MukhbiriWindowsExclusiveFileLock {',
    '  [StructLayout(LayoutKind.Sequential)]',
    '  private struct BY_HANDLE_FILE_INFORMATION {',
    '    public uint FileAttributes;',
    '    public System.Runtime.InteropServices.ComTypes.FILETIME CreationTime;',
    '    public System.Runtime.InteropServices.ComTypes.FILETIME LastAccessTime;',
    '    public System.Runtime.InteropServices.ComTypes.FILETIME LastWriteTime;',
    '    public uint VolumeSerialNumber;',
    '    public uint FileSizeHigh;',
    '    public uint FileSizeLow;',
    '    public uint NumberOfLinks;',
    '    public uint FileIndexHigh;',
    '    public uint FileIndexLow;',
    '  }',
    '  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true, EntryPoint = "CreateFileW")]',
    '  private static extern IntPtr CreateFile(string name, uint access, uint share, IntPtr security, uint creation, uint flags, IntPtr template);',
    '  [DllImport("kernel32.dll", SetLastError = true)]',
    '  private static extern bool GetFileInformationByHandle(IntPtr handle, out BY_HANDLE_FILE_INFORMATION info);',
    '  [DllImport("kernel32.dll", SetLastError = true)]',
    '  private static extern bool CloseHandle(IntPtr handle);',
    '  private const uint GENERIC_READ = 0x80000000;',
    '  private const uint GENERIC_WRITE = 0x40000000;',
    '  private const uint OPEN_ALWAYS = 4;',
    '  private const uint FILE_ATTRIBUTE_NORMAL = 0x80;',
    '  private const uint FILE_FLAG_OPEN_REPARSE_POINT = 0x00200000;',
    '  private const uint FILE_ATTRIBUTE_DIRECTORY = 0x10;',
    '  private const uint FILE_ATTRIBUTE_REPARSE_POINT = 0x400;',
    '  public static IntPtr Acquire(string name, int waitTimeoutMs) {',
    '    Stopwatch elapsed = Stopwatch.StartNew();',
    '    while (true) {',
    '      IntPtr h = CreateFile(name, GENERIC_READ | GENERIC_WRITE, 0, IntPtr.Zero, OPEN_ALWAYS, FILE_ATTRIBUTE_NORMAL | FILE_FLAG_OPEN_REPARSE_POINT, IntPtr.Zero);',
    '      if (h != new IntPtr(-1) && h != IntPtr.Zero) {',
    '        BY_HANDLE_FILE_INFORMATION info;',
    '        if (!GetFileInformationByHandle(h, out info)) { int e = Marshal.GetLastWin32Error(); CloseHandle(h); throw new Win32Exception(e); }',
    '        if ((info.FileAttributes & FILE_ATTRIBUTE_REPARSE_POINT) != 0 || (info.FileAttributes & FILE_ATTRIBUTE_DIRECTORY) != 0) { CloseHandle(h); throw new InvalidOperationException("Lock path must be a regular non-reparse file."); }',
    '        return h;',
    '      }',
    '      int error = Marshal.GetLastWin32Error();',
    '      if ((error != 32 && error != 33) || waitTimeoutMs <= 0 || elapsed.ElapsedMilliseconds >= waitTimeoutMs) throw new Win32Exception(error);',
    '      Thread.Sleep(25);',
    '    }',
    '  }',
    '  public static string Identity(IntPtr h) {',
    '    BY_HANDLE_FILE_INFORMATION info;',
    '    if (!GetFileInformationByHandle(h, out info)) throw new Win32Exception(Marshal.GetLastWin32Error());',
    '    return info.VolumeSerialNumber.ToString("X8") + ":" + info.FileIndexHigh.ToString("X8") + info.FileIndexLow.ToString("X8");',
    '  }',
    '  public static void Release(IntPtr h) { if (h != IntPtr.Zero && h != new IntPtr(-1)) CloseHandle(h); }',
    '}',
    "'@",
    'try {',
    '  $handle = [MukhbiriWindowsExclusiveFileLock]::Acquire($lockPath, ' + waitTimeoutMs + ')',
    '  $identity = [MukhbiriWindowsExclusiveFileLock]::Identity($handle)',
    "  [Console]::Out.WriteLine('LOCK_ACQUIRED|' + $identity)",
    '  [Console]::Out.Flush()',
    '  try { while ($null -ne [Console]::In.ReadLine()) { } }',
    '  finally { [MukhbiriWindowsExclusiveFileLock]::Release($handle) }',
    '} catch {',
    '  $code = 0',
    '  $e = $_.Exception',
    '  while ($null -ne $e) {',
    '    if ($e -is [System.ComponentModel.Win32Exception]) { $code = $e.NativeErrorCode; break }',
    '    $e = $e.InnerException',
    '  }',
    "  [Console]::Out.WriteLine('LOCK_ERROR|' + $code)",
    '  [Console]::Out.Flush()',
    '  exit 23',
    '}'
  ].join('\n');
}

function waitForExit(child, timeoutMs) {
  if (child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      try { child.kill(); } catch (_) {}
      reject(Object.assign(new Error('Windows lock helper did not exit after release.'), { code: 'WINDOWS_LOCK_RELEASE_TIMEOUT' }));
    }, timeoutMs);
    timer.unref();
    child.once('exit', () => { clearTimeout(timer); resolve(); });
    child.once('error', error => { clearTimeout(timer); reject(error); });
  });
}

async function acquireWindowsExclusiveFileLock(options = {}) {
  if (process.platform !== 'win32' && options.platform !== 'win32') {
    fail('WINDOWS_LOCK_UNSUPPORTED', 'The Windows exclusive-file lock is available only on Windows.');
  }
  if (typeof options.lockPath !== 'string' || !path.isAbsolute(options.lockPath)) {
    throw new TypeError('An absolute Windows lock-file path is required.');
  }
  const lockPath = path.resolve(options.lockPath);
  const fencePath = options.fencePath === undefined ? lockPath + '.fence' : options.fencePath;
  if (typeof fencePath !== 'string' || !path.isAbsolute(fencePath)
      || path.resolve(fencePath) === lockPath) {
    throw new TypeError('A distinct absolute Windows fencing-file path is required.');
  }
  const fenceStorage = createWindowsAtomicTextStorage(path.resolve(fencePath), { platform: 'win32' });
  const parent = path.dirname(lockPath);
  const parentStat = fs.lstatSync(parent);
  if (!parentStat.isDirectory() || parentStat.isSymbolicLink()) {
    fail('WINDOWS_LOCK_PARENT_UNSAFE', 'The lock parent must be an existing real directory.');
  }

  const waitTimeoutMs = options.waitTimeoutMs === undefined ? 0 : options.waitTimeoutMs;
  if (!Number.isSafeInteger(waitTimeoutMs) || waitTimeoutMs < 0 || waitTimeoutMs > 120000) {
    throw new TypeError('waitTimeoutMs must be an integer between 0 and 120000.');
  }
  const script = buildScript(lockPath, waitTimeoutMs);
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  const child = spawn(options.powerShellPath || getPowerShellPath(), [
    '-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
    '-EncodedCommand', encoded
  ], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });

  let stdout = '';
  let stderr = '';
  let settled = false;
  let timer;
  const acquired = await new Promise((resolve, reject) => {
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      if (error) reject(error); else resolve(value);
    };
    timer = setTimeout(() => {
      try { child.kill(); } catch (_) {}
      finish(Object.assign(new Error('Timed out while acquiring the Windows exclusive-file lock.'), {
        code: 'WINDOWS_LOCK_ACQUIRE_TIMEOUT', stderr: stderr.slice(-4000)
      }));
    }, options.acquireTimeoutMs || Math.max(15000, waitTimeoutMs + 5000));
    timer.unref();

    child.stdout.on('data', chunk => {
      stdout += chunk.toString('utf8');
      const match = stdout.match(/LOCK_ACQUIRED\|([0-9A-F]{8}:[0-9A-F]{16})/);
      if (match) {
        finish(null, match[1]);
        return;
      }
      const failed = stdout.match(/LOCK_ERROR\|(\d+)/);
      if (failed) {
        const win32Code = Number(failed[1]);
        finish(Object.assign(new Error(
          win32Code === 32 || win32Code === 33
            ? 'The Windows migration lock is already held by another process.'
            : 'Windows lock acquisition failed (Win32 ' + win32Code + ').'
        ), {
          code: win32Code === 32 || win32Code === 33 ? 'WINDOWS_LOCK_BUSY' : 'WINDOWS_LOCK_ACQUIRE_FAILED',
          win32Code,
          stderr: stderr.slice(-4000)
        }));
      }
    });
    child.stderr.on('data', chunk => { stderr += chunk.toString('utf8'); });
    child.once('error', error => finish(Object.assign(error, { code: 'WINDOWS_LOCK_HELPER_FAILED' })));
    child.once('exit', (code, signal) => {
      if (!settled) finish(Object.assign(new Error('Windows lock helper exited before acquiring the lock.'), {
        code: 'WINDOWS_LOCK_HELPER_EXITED', exitCode: code, signal, stdout: stdout.slice(-4000), stderr: stderr.slice(-4000)
      }));
    });
  }).catch(async error => {
    try { child.stdin.end(); } catch (_) {}
    try { child.kill(); } catch (_) {}
    throw error;
  });

  let closed = false;
  async function assertCurrent() {
    if (closed || child.exitCode !== null || child.signalCode !== null) {
      fail('WINDOWS_LOCK_STALE', 'The Windows lock helper no longer owns the exclusive file handle.');
    }
    return true;
  }

  async function reserveFence() {
    await assertCurrent();
    const currentText = await fenceStorage.read();
    let current = 0;
    if (currentText !== null) {
      if (typeof currentText !== 'string' || !/^(?:0|[1-9][0-9]*)$/.test(currentText)) {
        fail('WINDOWS_FENCE_CORRUPT', 'The durable Windows fencing counter is malformed; refusing to reset it.');
      }
      current = Number(currentText);
      if (!Number.isSafeInteger(current) || current < 0) {
        fail('WINDOWS_FENCE_CORRUPT', 'The durable Windows fencing counter is outside the safe integer range.');
      }
    }
    if (current >= Number.MAX_SAFE_INTEGER) {
      fail('WINDOWS_FENCE_EXHAUSTED', 'The durable Windows fencing counter cannot be incremented safely.');
    }
    const next = current + 1;
    await fenceStorage.writeAtomic(String(next));
    await assertCurrent();
    if (await fenceStorage.read() !== String(next)) {
      fail('WINDOWS_FENCE_READBACK_MISMATCH', 'The durable Windows fencing counter failed read-back verification.');
    }
    return next;
  }

  return Object.freeze({
    identity: acquired,
    ownerPid: child.pid,
    async waitForOwnerExit() { await waitForExit(child, options.releaseTimeoutMs || 5000); },
    assertCurrent,
    reserveFence,
    async close() {
      if (closed) return;
      closed = true;
      child.stdin.end();
      await waitForExit(child, options.releaseTimeoutMs || 5000);
    }
  });
}

module.exports = Object.freeze({ acquireWindowsExclusiveFileLock });
