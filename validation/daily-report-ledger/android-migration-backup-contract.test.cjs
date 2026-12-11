'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const plugin = fs.readFileSync(path.join(__dirname, 'MukhbiriMigrationBackupPlugin.java'), 'utf8');
const postSync = fs.readFileSync(path.join(__dirname, 'post-sync.js'), 'utf8');
const bridge = fs.readFileSync(path.join(__dirname, 'android-bridge.js'), 'utf8');

test('Android migration backup uses an isolated owner-gated AES-GCM Keystore store', () => {
  assert.match(plugin, /@CapacitorPlugin\(name = "MukhbiriMigrationBackup"\)/);
  assert.match(plugin, /MukhbiriOwnerSession\.touch\(\)/);
  assert.match(plugin, /AES\/GCM\/NoPadding/);
  assert.match(plugin, /mukhbiri\.daily-report\.migration-backup\.v1/);
  assert.match(plugin, /setKeySize\(256\)/);
  assert.match(plugin, /setRandomizedEncryptionRequired\(true\)/);
  assert.match(plugin, /mukhbiri-migration-backups/);
  assert.match(plugin, /isCanonicalTimestamp\(createdAt\)/);
  assert.match(plugin, /expectedEnvelopeSha/);
  assert.match(plugin, /new JSONObject\(sourceText\)/);
  assert.doesNotMatch(plugin, /AtomicFile|mukhbiri-data\.json|DATA\//);
});

test('Android migration backup uses exclusive native publication, fsync, and read-back', () => {
  assert.match(plugin, /OsConstants\.O_CREAT \| OsConstants\.O_EXCL/);
  assert.match(plugin, /Os\.link\(temporary\.getAbsolutePath\(\), target\.getAbsolutePath\(\)\)/);
  assert.match(plugin, /Os\.fsync\(fd\)/);
  assert.match(plugin, /Os\.fsync\(directory\)/);
  assert.match(plugin, /MessageDigest\.isEqual\(stored, readBack\)/);
  assert.match(plugin, /MessageDigest\.isEqual\(plain, verifiedPlain\)/);
  assert.match(plugin, /RECOVERY_REQUIRED: backup files exist but the Keystore key is missing/);
  assert.match(plugin, /Arrays\.fill\(ciphertext, \(byte\) 0\)/);
});

test('Android post-sync generates and registers the dedicated migration backup plugin', () => {
  assert.match(postSync, /MukhbiriMigrationBackupPlugin\.java/);
  assert.match(postSync, /MukhbiriMigrationBackupPlugin\.class/);
  assert.match(postSync, /writeGeneratedFile\(path\.join\(path\.dirname\(mainFile\), 'MukhbiriMigrationBackupPlugin\.java'\)/);
  assert.equal(postSync.split('mukhbiri-migration-backups/').length - 1, 3);
});

test('Android bridge exposes only the dedicated native migration backup operations', () => {
  assert.match(bridge, /P\.MukhbiriMigrationBackup/);
  assert.match(bridge, /migrationBackupStatus/);
  assert.match(bridge, /migrationBackupWrite/);
  assert.match(bridge, /migrationBackupRead/);
});
