'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const main = fs.readFileSync(path.join(__dirname, 'main-source.js'), 'utf8');
const preload = fs.readFileSync(path.join(__dirname, 'preload-source.js'), 'utf8');

test('Windows migration backup status is owner-gated and remains disabled', () => {
  const start = main.indexOf("ipcMain.handle('migration:backup-status'");
  assert.notEqual(start, -1, 'Main Process must register the migration backup status IPC handler');
  const end = main.indexOf("ipcMain.handle('migration:preview'", start);
  assert.ok(end > start, 'status handler must be registered before migration preview');
  const handler = main.slice(start, end);
  assert.match(handler, /assertOwnerSession\(event\)/,
    'migration backup status must require the authenticated owner session');
  assert.match(handler, /integrationEnabled:\s*false/,
    'Windows migration integration must remain closed pending platform acceptance');
  assert.match(handler, /state:\s*'INTEGRATION_DISABLED'/,
    'disabled status must be explicit rather than masquerading as a ready backup');
  assert.doesNotMatch(handler, /integrationEnabled:\s*true/);
});

test('Windows preload exposes the status API consumed by the shared migration UI', () => {
  assert.match(preload, /migrationBackupStatus:\s*\(\)\s*=>\s*ipcRenderer\.invoke\('migration:backup-status'\)/);
  assert.match(preload, /previewDailyReportLedgerMigration:\s*\(\)\s*=>\s*ipcRenderer\.invoke\('migration:preview'\)/);
  assert.match(preload, /commitDailyReportLedgerMigration:\s*\(preview,\s*confirmed\)\s*=>\s*ipcRenderer\.invoke\('migration:commit'/);
});

test('Windows Main Process blocks preview and direct commit while integration is disabled', () => {
  const previewStart = main.indexOf("ipcMain.handle('migration:preview'");
  const commitStart = main.indexOf("ipcMain.handle('migration:commit'");
  const dataStart = main.indexOf("ipcMain.handle('data:save'", commitStart);
  assert.ok(previewStart >= 0 && commitStart > previewStart && dataStart > commitStart);
  const preview = main.slice(previewStart, commitStart);
  const commit = main.slice(commitStart, dataStart);
  for (const [name, handler] of [['preview', preview], ['commit', commit]]) {
    assert.match(handler, /assertOwnerSession\(event\)/,
      name + ' IPC must require the authenticated owner session');
    assert.match(handler, /gate\.integrationEnabled !== true/,
      name + ' IPC must enforce the native integration gate server-side');
    assert.match(handler, /MIGRATION_INTEGRATION_DISABLED/,
      name + ' IPC must fail closed with a stable error code');
    assert.ok(handler.indexOf('gate.integrationEnabled !== true') < handler.indexOf('ensureLanSyncPersistence'),
      name + ' IPC must reject before creating the persistence facade');
  }
});
