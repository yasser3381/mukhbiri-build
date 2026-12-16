'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const evidence = JSON.parse(fs.readFileSync(path.join(__dirname, 'post-sync-output-evidence.json'), 'utf8'));
const activity = JSON.parse(fs.readFileSync(path.join(__dirname, 'main-activity-generation-evidence.json'), 'utf8'));

test('post-sync evidence is pinned to the inspected private source and current app id', () => {
  assert.equal(evidence.source.gitBlobSha, '3e094086028b122baf2b786d9ea2f69f8c68d038');
  assert.equal(evidence.currentAppId.value, 'dz.mukhbiri.app');
  assert.equal(activity.source.gitBlobSha, evidence.source.gitBlobSha);
});

test('manifest transformation preserves app-data backup and adds required rule references and permissions', () => {
  const context = {};
  vm.runInNewContext(evidence.manifestTransformExpression + '\nthis.result = m;', context);
  assert.match(context.result, /android:allowBackup="true"/);
  assert.match(context.result, /android:fullBackupContent="@xml\/backup_rules"/);
  assert.match(context.result, /android:dataExtractionRules="@xml\/data_extraction_rules"/);
  assert.match(context.result, /android\.permission\.INTERNET/);
  assert.match(context.result, /android\.permission\.REQUEST_INSTALL_PACKAGES/);
  assert.match(context.result, /android\.permission\.POST_NOTIFICATIONS/);
});

test('legacy full-backup rules exclude migration backup artifacts', () => {
  const context = {};
  vm.runInNewContext(evidence.backupRulesExpression + '\nthis.result = backupRules;', context);
  assert.match(context.result, /<full-backup-content>/);
  assert.match(context.result, /<exclude domain="file" path="mukhbiri-migration-backups\/" \/>/);
  assert.match(context.result, /requireFlags="clientSideEncryption"/);
});

test('cloud backup and device transfer both exclude migration backup artifacts', () => {
  const context = {};
  vm.runInNewContext(evidence.dataExtractionRulesExpression + '\nthis.result = dataExtractionRules;', context);
  assert.match(context.result, /<cloud-backup disableIfNoEncryptionCapabilities="true">[\s\S]*mukhbiri-migration-backups\/[\s\S]*<\/cloud-backup>/);
  assert.match(context.result, /<device-transfer>[\s\S]*mukhbiri-migration-backups\/[\s\S]*<\/device-transfer>/);
});

test('Background Runner Gradle transformation adds native libs and raises minSdk to 24', () => {
  const context = {};
  vm.runInNewContext(evidence.backgroundRunnerGradleExpression + '\nthis.gradle = g; this.variables = v;', context);
  assert.match(context.gradle, /flatDir \{ dirs '\.\.\/\.\.\/node_modules\/@capacitor\/background-runner\/android\/src\/main\/libs' \}/);
  assert.match(context.variables, /minSdkVersion = 24/);
});

test('generated MainActivity registers backup plugin but not native migration lock plugin', () => {
  const context = { pkg: 'dz.mukhbiri.app' };
  vm.runInNewContext(activity.generatedMainActivityExpression + '\nthis.generated = generatedMainActivity;', context);
  assert.match(context.generated, /registerPlugin\(MukhbiriMigrationBackupPlugin\.class\)/);
  assert.doesNotMatch(context.generated, /MukhbiriMigrationBackupLockPlugin/);
});
