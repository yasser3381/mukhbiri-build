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
