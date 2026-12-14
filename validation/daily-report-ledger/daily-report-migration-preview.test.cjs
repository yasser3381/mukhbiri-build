'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { previewLegacyDailyReportState } = require('./daily-report-ledger-adapter');

function fixture(overrides) {
  return Object.assign({
    settings: {
      year: '2027/2026',
      academicPeriod: { academicYear: '2027/2026', startDate: '2026-07-01', endDate: '2027-06-30' }
    },
    dailyReports: [
      { id: 'activity-a', date: '2026-12-10', no: '2027/2026-057' },
      { id: 'activity-b', date: '2026-12-10', no: '2027/2026-057' }
    ],
    dailyReportNumbers: { '2026-12-10': '2027/2026-057' },
    dailyReportSequences: { '2027/2026': 58 },
    dailyReportReservationLedgerVersion: 1,
    dailyReportReservationLedgerComplete: true,
    dailyReportReservations: [
      { date: '2026-12-10', academicYear: '2027/2026', number: '2027/2026-057', status: 'active' },
      { date: '2026-12-09', academicYear: '2027/2026', number: '2027/2026-056', status: 'deleted' }
    ]
  }, overrides || {});
}

test('preview reports activity, reservation, deleted-number and sequence counts without mutation', () => {
  const state = fixture();
  const before = JSON.stringify(state);
  const report = previewLegacyDailyReportState(state);
  assert.equal(report.ok, true);
  assert.equal(report.ready, true);
  assert.equal(report.readOnly, true);
  assert.deepEqual(report.counts, {
    activities: 2,
    visibleActivityDates: 1,
    dateNumberEntries: 1,
    reservations: 2,
    activeReservations: 1,
    deletedReservations: 1,
    academicYearSequences: 1
  });
  assert.deepEqual(report.sequences[0], {
    academicYear: '2027/2026',
    nextNumber: 58,
    highestAllocated: 57,
    valid: true
  });
  assert.deepEqual(report.deletedReservationDetails, [
    { date: '2026-12-09', academicYear: '2027/2026', number: '2027/2026-056' }
  ]);
  assert.equal(JSON.stringify(state), before);
});

test('preview explains that deleted historical reservations cannot be reconstructed', () => {
  const state = fixture({
    dailyReportReservationLedgerVersion: undefined,
    dailyReportReservationLedgerComplete: undefined,
    dailyReportReservations: undefined
  });
  const report = previewLegacyDailyReportState(state);
  assert.equal(report.ok, false);
  assert.equal(report.ready, false);
  assert.ok(report.blockers.some(item => item.code === 'HISTORICAL_RESERVATIONS_UNPROVABLE'));
  assert.equal(report.adaptedState, null);
});

test('preview reports missing and duplicate activity IDs as separate blockers', () => {
  const state = fixture({
    dailyReports: [
      { date: '2026-12-10', no: '2027/2026-057' },
      { id: 'duplicate', date: '2026-12-10', no: '2027/2026-057' },
      { id: 'duplicate', date: '2026-12-10', no: '2027/2026-057' }
    ]
  });
  const report = previewLegacyDailyReportState(state);
  assert.equal(report.ok, false);
  assert.ok(report.blockers.some(item => item.code === 'ACTIVITY_ID_UNPROVEN'));
  assert.ok(report.blockers.some(item => item.code === 'DUPLICATE_ACTIVITY_ID'));
});

test('preview does not invent sequence values when sequence metadata is malformed', () => {
  const report = previewLegacyDailyReportState(fixture({
    dailyReportSequences: { '2027/2026': '58' }
  }));
  assert.equal(report.ok, false);
  assert.equal(report.sequences[0].valid, false);
  assert.equal(report.sequences[0].highestAllocated, null);
});

test('preview handles invalid roots and malformed collections without throwing', () => {
  assert.equal(previewLegacyDailyReportState(null).code, 'MIGRATION_PREVIEW_BLOCKED');
  assert.equal(previewLegacyDailyReportState({ dailyReports: {}, dailyReportNumbers: [] }).ok, false);
});
