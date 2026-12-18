'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const source = fs.readFileSync(path.join(__dirname, 'extras-ui-source.js'), 'utf8');

test('migration UI stays closed until native integrationEnabled is explicitly true', () => {
  assert.match(source, /var gateOpen = false/);
  assert.match(source, /gate\.integrationEnabled === true/);
  assert.match(source, /previewButton\.disabled = !gateOpen \|\| busy/);
  assert.match(source, /if \(busy \|\| !currentPreview \|\| !gateOpen\) return/);
  assert.match(source, /window\.confirm\(/);
  assert.match(source, /api\.previewDailyReportLedgerMigration\(\)/);
  assert.match(source, /api\.commitDailyReportLedgerMigration\(currentPreview, true\)/);
});
