'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const plugin = fs.readFileSync(path.join(__dirname, 'MukhbiriMigrationBackupPlugin.java'), 'utf8');
const postSync = fs.readFileSync(path.join(__dirname, 'post-sync.js'), 'utf8');
const bridge = fs.readFileSync(path.join(__dirname, 'android-bridge-source.js'), 'utf8');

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
  const publication = plugin.slice(plugin.indexOf('static File writeExclusiveDurable'), plugin.indexOf('private static byte[] readStoredFile'));
  assert.doesNotMatch(publication, /AtomicFile|mukhbiri-data\.json|DATA\//);
});

test('Android migration backup uses exclusive native publication, fsync, and read-back', () => {
  assert.match(plugin, /NoReplacePublicationProbe\.renameNoReplace\(directoryFd, temporaryName, targetName\)/);
  assert.match(plugin, /NoReplacePublicationProbe\.createAndSyncTracked\(directoryFd, temporaryName, bytes\)/);
  assert.match(plugin, /NoReplacePublicationProbe\.syncDirectory\(directoryFd\)/);
  assert.match(plugin, /NoReplacePublicationProbe\.readFileAt\(directoryFd, targetName, MAX_STORED_BYTES\)/);
  assert.doesNotMatch(plugin, /Os\.link\(/);
  assert.match(plugin, /MessageDigest\.isEqual\(stored, readBack\)/);
  assert.match(plugin, /MessageDigest\.isEqual\(plain, verifiedPlain\)/);
  assert.match(plugin, /RECOVERY_REQUIRED: backup files exist but the Keystore key is missing/);
  assert.match(plugin, /Arrays\.fill\(ciphertext, \(byte\) 0\)/);
});

test('Android post-sync generates and registers the dedicated migration backup plugin', () => {
  assert.match(postSync, /MukhbiriMigrationBackupPlugin\.java/);
  assert.match(postSync, /MukhbiriMigrationBackupPlugin\.class/);
  assert.match(postSync, /NoReplacePublicationProbe\.java/);
  assert.match(postSync, /android-native/);
  assert.match(postSync, /src\/main\/cpp\/CMakeLists\.txt/);
  assert.match(postSync, /externalNativeBuild/);
  assert.match(postSync, /writeGeneratedFile\(path\.join\(path\.dirname\(mainFile\), 'MukhbiriMigrationBackupPlugin\.java'\)/);
  assert.equal(postSync.split('mukhbiri-migration-backups/').length - 1, 3);
});

test('Android bridge exposes only the dedicated native migration backup operations', () => {
  assert.match(bridge, /P\.MukhbiriMigrationBackup/);
  assert.match(bridge, /migrationBackupStatus/);
  assert.match(bridge, /migrationBackupWrite/);
  assert.match(bridge, /migrationBackupRead/);
});


test('Android instrumentation generates native migration-backup filesystem tests', () => {
  const nativeTest = fs.readFileSync(path.join(__dirname, '..', 'android-migration-backup-source-parity', 'app', 'src', 'androidTest', 'java', 'dz', 'mukhbiri', 'app', 'MigrationBackupStorageTest.java'), 'utf8');
  assert.match(postSync, /MigrationBackupStorageTest\\.java/);
  assert.match(nativeTest, /writeExclusiveDurable/);
  assert.match(nativeTest, /isSymbolicLink/);
  assert.match(nativeTest, /exclusivePublicationNeverReplacesExistingBackup/);
  assert.match(nativeTest, /detectsDanglingSymbolicLinkAsUnsafe/);
});


test('Android native migration lock exposes exclusive acquisition, validation, release, and durable fencing', () => {
  assert.match(plugin, /FileChannel channel = file\.getChannel\(\)/);
  assert.match(plugin, /channel\.tryLock\(\)/);
  assert.match(plugin, /acquireLock\(PluginCall call\)/);
  assert.match(plugin, /assertLock\(PluginCall call\)/);
  assert.match(plugin, /releaseLock\(PluginCall call\)/);
  assert.match(plugin, /reserveFence\(PluginCall call\)/);
  assert.match(plugin, /new AtomicFile\(fenceFile\)/);
  assert.match(plugin, /requireMigrationLock\(call\.getString\("lockToken"\)\)/);
});

test('Android bridge wires staged migration behind native lock and explicit owner confirmation', () => {
  assert.match(bridge, /createAndroidMigrationLockProvider\(MigrationBackup\)/);
  assert.match(bridge, /migrationLockProvider: migrationLockProvider/);
  assert.match(bridge, /previewDailyReportLedgerMigration: previewDailyReportLedgerMigration/);
  assert.match(bridge, /commitDailyReportLedgerMigration: commitDailyReportLedgerMigration/);
  assert.match(bridge, /confirmed !== true/);
  assert.match(bridge, /await requireOwnerIdentitySession\(\)/);
});


test('Android no-replace publisher is JNI-backed and fails closed when renameat2 is unavailable', () => {
  const probe = fs.readFileSync(path.join(__dirname, '..', 'android-migration-backup-source-parity', 'app', 'src', 'main', 'java', 'dz', 'mukhbiri', 'app', 'NoReplacePublicationProbe.java'), 'utf8');
  const native = fs.readFileSync(path.join(__dirname, '..', 'android-migration-backup-source-parity', 'app', 'src', 'main', 'cpp', 'renameat2_parity.c'), 'utf8');
  const cmake = fs.readFileSync(path.join(__dirname, '..', 'android-migration-backup-source-parity', 'app', 'src', 'main', 'cpp', 'CMakeLists.txt'), 'utf8');
  assert.match(probe, /System\.loadLibrary\("migration_noreplace_parity"\)/);
  assert.match(probe, /renameNoReplace/);
  assert.match(native, /syscall\(__NR_renameat2/);
  assert.match(native, /RENAME_NOREPLACE/);
  assert.match(cmake, /add_library\(migration_noreplace_parity SHARED renameat2_parity\.c\)/);
  assert.doesNotMatch(plugin, /Os\.link\(/);
});
