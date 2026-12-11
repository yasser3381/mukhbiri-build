'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { adaptLegacyDailyReportState } = require('./daily-report-ledger-adapter');

function fixture(overrides) {
  return Object.assign({
    settings: {
      year: '2027/2026',
      academicPeriod: {
        academicYear: '2027/2026',
        startDate: '2026-07-01',
        endDate: '2027-06-30'
      }
    },
    dailyReports: [
      { id: 'activity-57-a', date: '2026-12-10', no: '2027/2026-057', title: 'النشاط الأول' },
      { id: 'activity-57-b', date: '2026-12-10', no: '2027/2026-057', title: 'النشاط الثاني' }
    ],
    dailyReportNumbers: { '2026-12-10': '2027/2026-057' },
    dailyReportSequences: { '2027/2026': 58, '2028/2027': 1 },
    dailyReportReservationLedgerVersion: 1,
    dailyReportReservationLedgerComplete: true,
    dailyReportReservations: [
      { date: '2026-12-10', academicYear: '2027/2026', number: '2027/2026-057', status: 'active' },
      { date: '2026-12-09', academicYear: '2027/2026', number: '2027/2026-056', status: 'deleted' }
    ]
  }, overrides || {});
}

test('adapts legacy reservations and preserves every activity ID and same-date grouping', () => {
  const legacy = fixture();
  const before = JSON.stringify(legacy);
  const result = adaptLegacyDailyReportState(legacy);
  assert.equal(result.ok, true, result.code);
  assert.equal(result.state.schemaVersion, 2);
  assert.equal(result.state.reservations.length, 2);
  assert.equal(result.state.activities.length, 2);
  assert.equal(result.state.activities[0].id, 'activity-57-a');
  assert.equal(result.state.activities[1].id, 'activity-57-b');
  assert.equal(result.state.activities[0].reservationId, result.state.activities[1].reservationId);
  assert.equal(result.state.reservations.find(x => x.status === 'deleted').number, 56);
  assert.equal(result.state.highWaterMarks['2027/2026'], 57);
  assert.equal(result.state.highWaterMarks['2028/2027'], 0);
  assert.equal(JSON.stringify(legacy), before);
});

test('legacy next-number sequence is converted to highest-allocated without skipping a number', () => {
  const result = adaptLegacyDailyReportState(fixture());
  assert.equal(result.ok, true);
  const { apply } = require('./daily-report-ledger');
  const next = apply(result.state, {
    id: 'after-migration',
    type: 'reserve',
    date: '2026-12-11',
    academicYear: '2027/2026',
    activity: { id: 'new-activity' }
  });
  assert.equal(next.ok, true);
  assert.equal(next.number, 58);
});

test('rejects missing or duplicate activity IDs instead of inventing identifiers', () => {
  const missing = fixture({ dailyReports: [{ date: '2026-12-10', no: '2027/2026-057' }] });
  assert.equal(adaptLegacyDailyReportState(missing).code, 'ACTIVITY_ID_UNPROVEN');

  const duplicate = fixture({
    dailyReports: [
      { id: 'same-id', date: '2026-12-10', no: '2027/2026-057' },
      { id: 'same-id', date: '2026-12-10', no: '2027/2026-057' }
    ]
  });
  assert.equal(adaptLegacyDailyReportState(duplicate).code, 'DUPLICATE_ACTIVITY_ID');
});

test('rejects a reservation year whose next-number sequence is missing', () => {
  const legacy = fixture({ dailyReportSequences: { '2028/2027': 1 } });
  assert.equal(adaptLegacyDailyReportState(legacy).code, 'MISSING_ACADEMIC_SEQUENCE');
});

test('rejects an activity number that disagrees with its proven reservation', () => {
  const legacy = fixture({
    dailyReports: [{ id: 'activity-57-a', date: '2026-12-10', no: '2027/2026-059' }]
  });
  assert.equal(adaptLegacyDailyReportState(legacy).code, 'CONFLICTING_VISIBLE_NUMBERS');
});

test('rejects unproven legacy history without changing the source state', () => {
  const legacy = fixture({ dailyReportReservationLedgerComplete: false });
  const before = JSON.stringify(legacy);
  const result = adaptLegacyDailyReportState(legacy);
  assert.equal(result.ok, false);
  assert.equal(result.code, 'HISTORICAL_RESERVATIONS_UNPROVABLE');
  assert.equal(result.state, null);
  assert.equal(JSON.stringify(legacy), before);
});


test('accepts a validated legacy calendar-year number and converts it to academic-year integer form', () => {
  const legacy = fixture({
    dailyReports: [{ id: 'legacy-calendar-activity', date: '2026-12-10', no: '2026/057' }],
    dailyReportNumbers: { '2026-12-10': '2026/057' },
    dailyReportReservations: [
      { date: '2026-12-10', academicYear: '2027/2026', number: '2026/057', status: 'active' }
    ]
  });
  const result = adaptLegacyDailyReportState(legacy);
  assert.equal(result.ok, true, result.code);
  assert.equal(result.state.reservations[0].number, 57);
  assert.equal(result.state.activities[0].id, 'legacy-calendar-activity');
});


test('browser runtime exposes migration gate and adapter after their dependencies load', () => {
  const fs = require('node:fs');
  const vm = require('node:vm');
  const path = require('node:path');
  const sandbox = { window: {} };
  for (const file of ['document-numbering.js', 'daily-report-ledger.js', 'daily-report-migration.js', 'daily-report-ledger-adapter.js']) {
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, file), 'utf8'), sandbox, { filename: file });
  }
  assert.equal(typeof sandbox.window.MukhbiriDailyReportMigration.migrateDailyReportLedger, 'function');
  assert.equal(typeof sandbox.window.MukhbiriDailyReportLedgerAdapter.adaptLegacyDailyReportState, 'function');

  for (const file of ['index.html', path.join('desktop-windows', 'index.html')]) {
    const html = fs.readFileSync(path.join(__dirname, file), 'utf8');
    const order = ['document-numbering.js', 'daily-report-ledger.js', 'daily-report-migration.js', 'daily-report-ledger-adapter.js', 'lan-sync-v2-state-adapter.js', 'lan-sync-v2-persistence.js'];
    let prior = -1;
    for (const script of order) {
      const position = html.indexOf('src="' + script + '"');
      assert.ok(position > prior, file + ' must load ' + script + ' after its dependencies');
      prior = position;
    }
  }
});

test('Windows build and asset sync include the explicit migration modules', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, 'desktop-windows', 'package.json'), 'utf8'));
  const sync = fs.readFileSync(path.join(__dirname, 'desktop-windows', 'sync-ui-assets.js'), 'utf8');
  for (const file of ['daily-report-migration.js', 'daily-report-ledger-adapter.js']) {
    assert.ok(pkg.build.files.includes(file), 'Windows installer must package ' + file);
    assert.ok(sync.includes("'" + file + "'"), 'Windows asset sync must copy ' + file);
  }
});
