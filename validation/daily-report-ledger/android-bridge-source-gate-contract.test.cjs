'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, 'android-bridge-source.js'), 'utf8');

test('exact Android bridge rejects preview while native integration gate is closed', () => {
  const start = source.indexOf('async function previewDailyReportLedgerMigration()');
  const end = source.indexOf('async function commitDailyReportLedgerMigration(', start);
  assert.ok(start >= 0 && end > start, 'preview API must exist in exact Android bridge source');
  const preview = source.slice(start, end);
  assert.match(preview, /await requireOwnerIdentitySession\(\)/);
  assert.match(preview, /await migrationBackupStatus\(\)/);
  assert.match(preview, /gate\.integrationEnabled !== true/);
  assert.match(preview, /code:\s*'MIGRATION_INTEGRATION_DISABLED'/);
  assert.ok(preview.indexOf('gate.integrationEnabled !== true') < preview.indexOf('ensureLanSyncPersistence'),
    'closed gate must be checked before opening the persistence facade');
});

test('exact Android bridge rejects direct confirmed commit while native integration gate is closed', () => {
  const start = source.indexOf('async function commitDailyReportLedgerMigration(');
  const end = source.indexOf('\n  window.mukhbiriAPI =', start);
  assert.ok(start >= 0 && end > start, 'commit API must exist in exact Android bridge source');
  const commit = source.slice(start, end);
  assert.match(commit, /await requireOwnerIdentitySession\(\)/);
  assert.match(commit, /await migrationBackupStatus\(\)/);
  assert.match(commit, /gate\.integrationEnabled !== true/);
  assert.match(commit, /code:\s*'MIGRATION_INTEGRATION_DISABLED'/);
  assert.ok(commit.indexOf('gate.integrationEnabled !== true') < commit.indexOf('ensureLanSyncPersistence'),
    'closed gate must be checked before creating or committing a transaction');
});
