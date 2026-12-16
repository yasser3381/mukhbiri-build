'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const evidence = require('./source-evidence.json');
const featureBranch = evidence.auditedFeatureBranch;
const securityBranch = 'security/sync-token-storage-test-coverage-2026-11-26';
function excerpts(file) {
  const entry = evidence.files[file];
  assert.ok(entry, 'missing pinned source evidence for ' + file);
  return entry.excerpts.join('\n');
}
test('audit evidence is pinned to the intended private feature branch', () => {
  assert.equal(evidence.source.repository, 'yasser3381/mukhbiri');
  assert.equal(evidence.source.ref, featureBranch);
  for (const [path, entry] of Object.entries(evidence.files)) {
    assert.match(entry.gitBlobSha, /^[0-9a-f]{40}$/, path + ' must have a Git blob SHA');
    assert.ok(entry.excerpts.length > 0, path + ' must contain a reviewable excerpt');
  }
});
test('Capacitor packages the prepared www directory', () => {
  assert.match(excerpts('package.json'), /"prepare-www": "node prepare-www\.js"/);
  assert.match(excerpts('package.json'), /"capacitor:sync:after": "node post-sync\.js"/);
  assert.match(excerpts('capacitor.config.json'), /"webDir": "www"/);
});
test('prepare-www injects the Android bridge into the generated entry page', () => {
  const source = excerpts('prepare-www.js');
  assert.match(source, /inject\('<meta charset="UTF-8">'/);
  assert.match(source, /<script src="android-bridge\.js"><\/script>/);
});
test('post-sync registers the backup plugin but not the native lock plugin', () => {
  assert.match(excerpts('post-sync.js'), /registerPlugin\(MukhbiriMigrationBackupPlugin\.class\)/);
  assert.equal(evidence.observedFindings.backupPluginRegisteredByPostSync, true);
  assert.equal(evidence.files['post-sync.js'].lockPluginMentioned, false);
  assert.equal(evidence.observedFindings.lockPluginRegisteredByPostSync, false);
});
test('Android preview workflow is manual-only and gated to the legacy security branch', () => {
  const source = excerpts('.github/workflows/preview-build.yml');
  assert.match(source, /workflow_dispatch:/);
  assert.match(source, new RegExp("github\\\\.ref == 'refs/heads/" + securityBranch + "'"));
  assert.ok(source.indexOf('npm run prepare-www') < source.indexOf('npx cap add android'));
  assert.ok(source.indexOf('npx cap add android') < source.indexOf('npx cap sync android'));
  assert.ok(source.indexOf('npx cap sync android') < source.indexOf('./gradlew --no-daemon assembleDebug assembleDebugAndroidTest'));
  assert.equal(evidence.observedFindings.previewAndroidJobCoversFeatureBranch, false);
  assert.notEqual(featureBranch, securityBranch);
});
test('Android test workflow push and job condition exclude the current feature branch', () => {
  const source = excerpts('.github/workflows/test-pr.yml');
  assert.match(source, new RegExp(securityBranch));
  assert.match(source, new RegExp("github\\\\.ref == 'refs/heads/" + securityBranch + "'"));
  assert.match(source, /npm run prepare-www/);
  assert.match(source, /cap add android/);
  assert.match(source, /cap sync android/);
  assert.match(source, /connectedDebugAndroidTest/);
  assert.equal(evidence.observedFindings.testPrCoversFeatureBranch, false);
  assert.notEqual(featureBranch, securityBranch);
});
test('Windows workflow is restricted to main and does not validate the feature branch', () => {
  const source = excerpts('.github/workflows/build-windows.yml');
  assert.match(source, /branches: \[main\]/);
  assert.match(source, /github\.ref == 'refs\/heads\/main'/);
  assert.equal(evidence.observedFindings.windowsBuildCoversFeatureBranch, false);
  assert.notEqual(featureBranch, 'main');
});
test('the audit records the missing lock registration as a blocker, not a passing integration', () => {
  assert.equal(evidence.observedFindings.lockPluginRegisteredByPostSync, false);
  assert.equal(evidence.observedFindings.backupPluginRegisteredByPostSync, true);
});
