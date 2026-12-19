'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = __dirname;
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
const bridge = read('android-bridge-source.js');
const html = read('index-source-snapshot.html');
const postSync = read('post-sync.js');
const provider = read('lan-sync-v2-android-migration-lock-provider-source.js');
const plugin = read('MukhbiriMigrationBackupPlugin.java');

test('source Android WebView loads the shared-lock provider before persistence', () => {
  const providerTag = '<script src="lan-sync-v2-android-migration-lock-provider.js"></script>';
  const persistenceTag = '<script src="lan-sync-v2-persistence.js"></script>';
  const providerIndex = html.indexOf(providerTag);
  const persistenceIndex = html.indexOf(persistenceTag);
  assert.notEqual(providerIndex, -1, 'source index must load the source shared-lock provider');
  assert.ok(persistenceIndex > providerIndex, 'shared-lock provider must load before persistence');
  assert.match(bridge, /MigrationBackup\s*=\s*P\.MukhbiriMigrationBackup/);
  assert.match(bridge, /createAndroidMigrationLockProvider\(MigrationBackup\)/);
  assert.doesNotMatch(bridge, /MigrationBackupLock\s*=\s*P\.MukhbiriMigrationBackupLock/);
});

test('the registered source backup plugin owns the complete native lock API', () => {
  assert.match(plugin, /@CapacitorPlugin\(name\s*=\s*"MukhbiriMigrationBackup"\)/);
  for (const method of ['acquireLock', 'assertLock', 'reserveFence', 'releaseLock']) {
    assert.match(plugin, new RegExp('@PluginMethod[\\s\\S]{0,180}\\b' + method + '\\s*\\('),
      method + ' must be exposed by the registered backup plugin');
  }
  for (const method of ['acquireLock', 'assertLock', 'reserveFence', 'releaseLock']) {
    assert.match(provider, new RegExp('nativePlugin\\.' + method + '\\s*\\('),
      'the source JS lock adapter must call ' + method + ' on that same plugin');
  }
});

test('post-sync copies and registers one backup plugin, not a separate lock plugin', () => {
  assert.match(postSync, /MukhbiriMigrationBackupPlugin\.java/);
  assert.match(postSync, /registerPlugin\(MukhbiriMigrationBackupPlugin\.class\)/);
  assert.equal((postSync.match(/registerPlugin\(MukhbiriMigrationBackupPlugin\.class\)/g) || []).length, 1);
  assert.doesNotMatch(postSync, /registerPlugin\(MukhbiriMigrationBackupLockPlugin\.class\)/);
});
