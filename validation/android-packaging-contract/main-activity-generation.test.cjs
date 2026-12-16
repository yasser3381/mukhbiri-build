'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const snapshot = require('./main-activity-generation-evidence.json');

function renderMainActivity(pkg) {
  return vm.runInNewContext(
    snapshot.generatedMainActivityExpression + '\ngeneratedMainActivity',
    { pkg }
  );
}

function applyWriteGuard(currentMainActivity, generatedMainActivity) {
  const writes = [];
  const fs = {
    writeFileSync(file, content) {
      writes.push({ file, content });
    }
  };
  const result = vm.runInNewContext(
    snapshot.mainActivityWriteGuard + '\n({ isVanillaMainActivity, currentMainActivity })',
    { currentMainActivity, generatedMainActivity, mainFile: '/isolated/android/MainActivity.java', fs }
  );
  return { writes, result };
}

test('pinned MainActivity generator renders the expected Java package and Capacitor base class', () => {
  const generated = renderMainActivity('com.example.mukhbiri');
  assert.match(generated, /^package com\.example\.mukhbiri;\n/);
  assert.match(generated, /public class MainActivity extends BridgeActivity/);
  assert.match(generated, /public void onCreate\(Bundle savedInstanceState\)/);
  assert.match(generated, /createMukhbiriNotificationChannel\(\);/);
});

test('generated MainActivity registers the exact pinned native plugin set once', () => {
  const generated = renderMainActivity('com.example.mukhbiri');
  const actual = [...generated.matchAll(/registerPlugin\((\w+)\.class\);/g)].map(match => match[1]);
  assert.deepEqual(actual, snapshot.registrationExpectation);
  for (const plugin of snapshot.registrationExpectation) {
    assert.equal(actual.filter(name => name === plugin).length, 1, plugin + ' must be registered exactly once');
  }
  const registrationsEnd = generated.lastIndexOf('registerPlugin(');
  const superOnCreate = generated.indexOf('super.onCreate(savedInstanceState)');
  assert.ok(registrationsEnd >= 0 && registrationsEnd < superOnCreate, 'plugins must be registered before BridgeActivity onCreate');
});

test('generated MainActivity currently omits the native migration lock plugin', () => {
  const generated = renderMainActivity('com.example.mukhbiri');
  assert.doesNotMatch(generated, /MukhbiriMigrationBackupLockPlugin/);
});

test('write guard replaces only a vanilla generated Capacitor MainActivity', () => {
  const generated = renderMainActivity('com.example.mukhbiri');
  const vanilla = 'package com.example.mukhbiri;\n\nimport com.getcapacitor.BridgeActivity;\n\npublic class MainActivity extends BridgeActivity {\n}';
  const outcome = applyWriteGuard(vanilla, generated);
  assert.equal(outcome.result.isVanillaMainActivity, true);
  assert.equal(outcome.writes.length, 1);
  assert.equal(outcome.writes[0].file, '/isolated/android/MainActivity.java');
  assert.equal(outcome.writes[0].content, generated);
});

test('write guard leaves an already generated MainActivity unchanged', () => {
  const generated = renderMainActivity('com.example.mukhbiri');
  const outcome = applyWriteGuard(generated, generated);
  assert.equal(outcome.writes.length, 0);
});

test('write guard rejects customized MainActivity without overwriting it', () => {
  const generated = renderMainActivity('com.example.mukhbiri');
  const customized = 'package com.example.mukhbiri;\n\nimport com.getcapacitor.BridgeActivity;\n\npublic class MainActivity extends BridgeActivity {\n    private void keepCustomBehavior() {}\n}';
  const fsWrites = [];
  const fs = { writeFileSync(file, content) { fsWrites.push({ file, content }); } };
  assert.throws(() => vm.runInNewContext(
    snapshot.mainActivityWriteGuard + '\n({ isVanillaMainActivity })',
    { currentMainActivity: customized, generatedMainActivity: generated, mainFile: '/isolated/android/MainActivity.java', fs }
  ), /يحتوي تخصيصات غير مطابقة للقالب المعروف/);
  assert.equal(fsWrites.length, 0);
});


test('migration backup instrumentation package regex is malformed but current appId happens to match the vector', () => {
  const pkg = snapshot.migrationBackupTestPackageRewrite.expectedAndroidPackageExample;
  const currentAppId = snapshot.migrationBackupTestPackageRewrite.currentCapacitorConfig.appId;
  const originalVector = snapshot.migrationBackupTestPackageRewrite.inputVectorPackageLine + '\npublic class MigrationBackupStorageTest {}\n';
  const fs = { readFileSync() { return originalVector; } };
  const path = { join(...parts) { return parts.join('/'); } };
  const root = '/isolated/source';
  function runFor(targetPackage) {
    return vm.runInNewContext(
      snapshot.migrationBackupTestPackageRewrite.exactStatement + '\nmigrationBackupStorageTest',
      { fs, path, root, pkg: targetPackage }
    );
  }
  const currentGenerated = runFor(currentAppId);
  assert.match(currentGenerated, /^package dz\.mukhbiri\.app;\n/);
  assert.equal(snapshot.migrationBackupTestPackageRewrite.inputVectorPackageLine, 'package ' + currentAppId + ';');
  const futureGenerated = runFor(pkg);
  assert.match(futureGenerated, /^package dz\.mukhbiri\.app;\n/);
  assert.doesNotMatch(futureGenerated, /^package com\.example\.mukhbiri;\n/);
  const corrected = originalVector.replace(/package [\w.]+;/, 'package ' + pkg + ';');
  assert.match(corrected, /^package com\.example\.mukhbiri;\n/);
});
