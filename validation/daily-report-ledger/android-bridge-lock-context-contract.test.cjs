'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const root = __dirname;
const read = name => fs.readFileSync(path.join(root, name), 'utf8');
function gitBlobSha(content) {
  // Git stores LF line endings; Windows checkout may materialize CRLF.
  const normalized = content.replace(/\r\n/g, '\n');
  return crypto.createHash('sha1')
    .update(Buffer.from('blob ' + Buffer.byteLength(normalized) + '\0' + normalized, 'utf8'))
    .digest('hex');
}

test('Android OwnerData wrappers require and forward the active persistence lock token', () => {
  const bridge = read('android-bridge.js');
  assert.match(bridge, /function requireOwnerDataLockContext\(lockContext\)/);
  for (const method of ['writeEncrypted', 'readEncrypted', 'existsEncrypted']) {
    assert.match(bridge, new RegExp('OwnerData\\.' + method + '\\(\\{[^}]*lockToken: lockToken'));
  }
  assert.match(bridge, /function ownerDataWrite\(fileType, fileId, data, lockContext\)/);
  assert.match(bridge, /function ownerDataRead\(fileType, fileId, lockContext\)/);
  assert.match(bridge, /function ownerDataExists\(fileType, fileId, lockContext\)/);
  assert.match(bridge, /async function ownerDataStatus\(lockContext\)/);
  assert.match(bridge, /OwnerData\.status\(\{ lockToken: lockToken \}\)/);
  assert.match(bridge, /lockContextTargets:\s*\[journalStorage, snapshotStorage\]/);
});

test('persistence scopes one instance-local lock context over refresh, journal and snapshot IO', () => {
  const persistence = read('lan-sync-v2-persistence.js');
  assert.match(persistence, /var activeLockContext = null/);
  assert.match(persistence, /target\.setLockContextProvider\(function \(\) \{ return activeLockContext; \}\)/);
  assert.match(persistence, /activeLockContext = lock/);
  assert.match(persistence, /var result = await task\(lock\)/);
  assert.match(persistence, /activeLockContext = null;[\s\S]*?await lock\.close\(\)/);
});

test('candidate adapter source snapshots remain byte-identical to inspected private source', () => {
  const snapshotsRoot = path.join(root, '..', 'android-migration-backup-source-parity', 'source-snapshots');
  const journal = fs.readFileSync(path.join(snapshotsRoot, 'lan-sync-v2-android-storage.js.snapshot'), 'utf8');
  const snapshot = fs.readFileSync(path.join(snapshotsRoot, 'lan-sync-v2-android-snapshot-storage.js.snapshot'), 'utf8');
  assert.equal(gitBlobSha(journal), 'abf495f8ccea6ae32a853af37d71a2e2f0023a6a');
  assert.equal(gitBlobSha(snapshot), '9c2b3e9c890002a372b2f577f11d3d58ff9f09cb');
});

test('candidate Android storage adapters require lock context for every native IO path', () => {
  const journal = read('lan-sync-v2-android-storage.js');
  const snapshot = read('lan-sync-v2-android-snapshot-storage.js');
  for (const source of [journal, snapshot]) {
    assert.match(source, /function currentLockContext\(\)/);
    assert.match(source, /function createAndroid(?:Journal|Snapshot)Storage\(ownerData\) \{\s*let lockContextProvider = null/);
    assert.match(source, /OWNER_DATA_LOCK_REQUIRED/);
    assert.match(source, /ownerData\.ownerDataExists\(FILE_TYPE, FILE_ID, lockContext\)/);
    assert.match(source, /ownerData\.ownerDataRead\(FILE_TYPE, FILE_ID, lockContext\)/);
    assert.match(source, /ownerData\.ownerDataWrite\(FILE_TYPE, FILE_ID, text, lockContext\)/);
    assert.match(source, /setLockContextProvider/);
  }
});

test('isolated Capacitor WebView stages and loads both encrypted lock-context adapters', () => {
  const workflow = fs.readFileSync(path.join(root, '..', '..', '.github', 'workflows', 'android-migration-backup-source-parity.yml'), 'utf8');
  const index = fs.readFileSync(path.join(root, '..', 'android-migration-backup-source-parity', 'app', 'src', 'main', 'assets', 'public', 'index.html'), 'utf8');
  assert.match(workflow, /lan-sync-v2-android-storage\.js lan-sync-v2-android-snapshot-storage\.js/);
  assert.ok(index.includes('<script src="lan-sync-v2-android-storage-lock-context.js"></script>'));
  assert.ok(index.includes('<script src="lan-sync-v2-android-snapshot-storage-lock-context.js"></script>'));
  assert.ok(index.indexOf('lan-sync-v2-android-storage-lock-context.js') < index.indexOf('lan-sync-v2-persistence-lock-context.js'));
  assert.ok(index.indexOf('lan-sync-v2-android-snapshot-storage-lock-context.js') < index.indexOf('lan-sync-v2-persistence-lock-context.js'));
});

test('Android bootstrap source is preserved and staged into the isolated WebView host', () => {
  const bootstrap = read('lan-sync-v2-android-bootstrap.js');
  assert.match(bootstrap, /await opts\.persistence\.load\(\)/);
  assert.match(bootstrap, /await opts\.persistence\.save\(seedText\)/);
  assert.match(bootstrap, /await opts\.persistence\.load\(\)/);
  assert.match(bootstrap, /PERSISTENCE_VERIFY_FAILED/);
  const snapshotsRoot = path.join(root, '..', 'android-migration-backup-source-parity', 'source-snapshots');
  const snapshot = fs.readFileSync(path.join(snapshotsRoot, 'lan-sync-v2-android-bootstrap.js.snapshot'), 'utf8');
  assert.equal(gitBlobSha(snapshot), '3da468185e6ca149844a6a40cb81f41ea1652a02');
  const workflow = fs.readFileSync(path.join(root, '..', '..', '.github', 'workflows', 'android-migration-backup-source-parity.yml'), 'utf8');
  const index = fs.readFileSync(path.join(root, '..', 'android-migration-backup-source-parity', 'app', 'src', 'main', 'assets', 'public', 'index.html'), 'utf8');
  assert.match(workflow, /android-migration-lock-provider\.js lan-sync-v2-android-bootstrap\.js/);
  assert.ok(index.includes('<script src="lan-sync-v2-android-bootstrap.js"></script>'));
});

test('Android WebView integration stages and uses the exact data recovery module', () => {
  const recovery = read('data-recovery-core.js');
  assert.match(recovery, /root\.MukhbiriDataRecovery = api/);
  assert.match(recovery, /function classify\(localText, durableText\)/);
  const snapshotsRoot = path.join(root, '..', 'android-migration-backup-source-parity', 'source-snapshots');
  const snapshot = fs.readFileSync(path.join(snapshotsRoot, 'data-recovery-core.js.snapshot'), 'utf8');
  assert.equal(gitBlobSha(snapshot), '5a7753abbb8584491fa0eadca0b85f39d46ff75f');
  const workflow = fs.readFileSync(path.join(root, '..', '..', '.github', 'workflows', 'android-migration-backup-source-parity.yml'), 'utf8');
  const index = fs.readFileSync(path.join(root, '..', 'android-migration-backup-source-parity', 'app', 'src', 'main', 'assets', 'public', 'index.html'), 'utf8');
  const java = fs.readFileSync(path.join(root, '..', 'android-migration-backup-source-parity', 'app', 'src', 'androidTest', 'java', 'dz', 'mukhbiri', 'app', 'MigrationLockCapacitorBridgeTest.java'), 'utf8');
  assert.match(workflow, /lan-sync-v2-android-bootstrap\.js data-recovery-core\.js/);
  assert.ok(index.includes('<script src="data-recovery-core.js"></script>'));
  assert.match(java, /window\.MukhbiriDataRecovery/);
});
