'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = __dirname;
const bridge = fs.readFileSync(path.join(root, 'android-bridge.js'), 'utf8');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');

test('Android bridge supplies the native migration lock provider to every persistence facade instance', () => {
  assert.match(bridge, /MigrationBackupLock\s*=\s*P\.MukhbiriMigrationBackupLock/);
  assert.match(bridge, /MukhbiriAndroidMigrationLockProvider/);
  assert.match(bridge, /createAndroidMigrationLockProvider\(MigrationBackupLock\)/);
  assert.match(bridge, /lockProvider:\s*lockProvider/);
});

test('Android backup status, write, and read forward the same live native lock token', () => {
  assert.match(bridge, /MigrationBackup\.status\(\{\s*lockToken:\s*lockToken\s*\}\)/);
  assert.match(bridge, /MigrationBackup\.write\(\{\s*data:\s*data,\s*lockToken:\s*lockToken\s*\}\)/);
  assert.match(bridge, /MigrationBackup\.read\(\{\s*operationId:\s*operationId,\s*lockToken:\s*lockToken\s*\}\)/);
  assert.match(bridge, /lockContext\.getNativeToken\(\)/);
  assert.match(bridge, /await lock\.close\(\)/);
});

test('WebView loads the browser lock-provider adapter before the persistence facade', () => {
  const adapter = html.indexOf('<script src="android-migration-lock-provider.js"></script>');
  const persistence = html.indexOf('<script src="lan-sync-v2-persistence.js"></script>');
  assert.notEqual(adapter, -1);
  assert.notEqual(persistence, -1);
  assert.ok(adapter < persistence);
});
