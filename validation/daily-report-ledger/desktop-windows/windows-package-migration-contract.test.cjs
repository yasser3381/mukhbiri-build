'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, 'package-source.json'), 'utf8'));
const sync = fs.readFileSync(path.join(__dirname, 'sync-ui-assets-source.js'), 'utf8');

test('Windows package includes its HTML entry point and staged migration dependencies', () => {
  for (const file of ['index.html', 'extras-ui.js', 'daily-report-migration-transaction.js', 'lan-sync-v2-android-snapshot-storage.js', 'lan-sync-v2-android-migration-backup-adapter.js', 'lan-sync-v2-android-migration-lock-provider.js']) {
    assert.ok(sync.includes("'" + file + "'"), 'startup sync must copy ' + file);
    assert.ok(pkg.build.files.includes(file), 'installer must package ' + file);
  }
  assert.ok(pkg.build.files.includes('daily-report-migration-backup-adapter.js'),
    'installer must package the Main Process migration backup adapter');
  assert.ok(pkg.build.files.includes('migration-exclusive-file-lock.js'),
    'installer must package the Windows exclusive migration lock');
});
