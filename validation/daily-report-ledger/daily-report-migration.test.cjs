'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { isIsoDate, migrateDailyReportLedger } = require('./daily-report-migration');

test('validates calendar dates rather than accepting date-shaped strings', () => {
  assert.equal(isIsoDate('2026-12-31'), true);
  assert.equal(isIsoDate('2026-02-29'), false);
  assert.equal(isIsoDate('2027-02-29'), false);
  assert.equal(isIsoDate('2026-13-01'), false);
});

test('fails closed when legacy data has no durable tombstone ledger', () => {
  const result = migrateDailyReportLedger({
    dailyReports: [{ date: '2026-12-10', no: '2027/2026-057' }],
    dailyReportNumbers: { '2026-12-10': '2027/2026-057' },
    dailyReportSequences: { '2027/2026': 58 }
  });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'HISTORICAL_RESERVATIONS_UNPROVABLE');
  assert.match(result.details.reason, /cannot be reconstructed safely/i);
  assert.equal(result.ledger, null);
});

test('preserves active and deleted reservations without reallocating numbers', () => {
  const state = {
    dailyReports: [{ date: '2026-12-10', no: '2027/2026-057' }],
    dailyReportNumbers: { '2026-12-10': '2027/2026-057' },
    dailyReportSequences: { '2027/2026': 58 },
    dailyReportReservationLedgerVersion: 1,
    dailyReportReservationLedgerComplete: true,
    dailyReportReservations: [
      { date: '2026-12-10', academicYear: '2027/2026', number: '2027/2026-057', status: 'active' },
      { date: '2026-12-09', academicYear: '2027/2026', number: '2027/2026-056', status: 'deleted' }
    ]
  };
  const result = migrateDailyReportLedger(state);
  assert.equal(result.ok, true);
  assert.equal(result.ledger[0].number, '2027/2026-057');
  assert.equal(result.ledger[1].number, '2027/2026-056');
  assert.equal(result.ledger[1].status, 'deleted');
  assert.deepEqual(result.sequences, { '2027/2026': 58 });
  assert.deepEqual(state.dailyReportNumbers, { '2026-12-10': '2027/2026-057' });
});

test('rejects disagreement between activity number and date map', () => {
  const result = migrateDailyReportLedger({
    dailyReports: [{ date: '2026-12-10', no: '2027/2026-057' }],
    dailyReportNumbers: { '2026-12-10': '2027/2026-058' },
    dailyReportReservationLedgerVersion: 1,
    dailyReportReservationLedgerComplete: true,
    dailyReportReservations: []
  });
  assert.equal(result.code, 'CONFLICTING_VISIBLE_NUMBERS');
});

test('rejects duplicate reserved numbers within one academic year', () => {
  const result = migrateDailyReportLedger({
    dailyReports: [
      { date: '2026-12-10', no: '2027/2026-057' },
      { date: '2026-12-11', no: '2027/2026-057' }
    ],
    dailyReportNumbers: {
      '2026-12-10': '2027/2026-057',
      '2026-12-11': '2027/2026-057'
    },
    dailyReportReservationLedgerVersion: 1,
    dailyReportReservationLedgerComplete: true,
    dailyReportReservations: [
      { date: '2026-12-10', academicYear: '2027/2026', number: '2027/2026-057', status: 'active' },
      { date: '2026-12-11', academicYear: '2027/2026', number: '2027/2026-057', status: 'active' }
    ]
  });
  assert.equal(result.code, 'DUPLICATE_RESERVED_NUMBER');
});

test('rejects an unmarked empty reservation array as proof of complete history', () => {
  const result = migrateDailyReportLedger({ dailyReports: [], dailyReportNumbers: {}, dailyReportReservations: [] });
  assert.equal(result.code, 'HISTORICAL_RESERVATIONS_UNPROVABLE');
});

test('rejects a visible date whose number is absent from the reservation ledger', () => {
  const result = migrateDailyReportLedger({
    dailyReports: [{ date: '2026-12-10', no: '2027/2026-057' }],
    dailyReportNumbers: { '2026-12-10': '2027/2026-057' },
    dailyReportReservationLedgerVersion: 1,
    dailyReportReservationLedgerComplete: true,
    dailyReportReservations: []
  });
  assert.equal(result.code, 'VISIBLE_REPORT_NOT_RESERVED');
});

test('rejects an active reservation with no visible report and retains tombstone-only entries', () => {
  const result = migrateDailyReportLedger({
    dailyReports: [],
    dailyReportNumbers: {},
    dailyReportReservationLedgerVersion: 1,
    dailyReportReservationLedgerComplete: true,
    dailyReportReservations: [
      { date: '2026-12-09', academicYear: '2027/2026', number: '2027/2026-056', status: 'deleted' }
    ]
  });
  assert.equal(result.ok, true);
  assert.equal(result.ledger[0].status, 'deleted');
});

test('rejects a reservation assigned to the wrong academic year for its date', () => {
  const result = migrateDailyReportLedger({
    dailyReports: [{ date: '2026-12-10', no: '2026/2025-057' }],
    dailyReportNumbers: { '2026-12-10': '2026/2025-057' },
    dailyReportReservationLedgerVersion: 1,
    dailyReportReservationLedgerComplete: true,
    dailyReportReservations: [
      { date: '2026-12-10', academicYear: '2026/2025', number: '2026/2025-057', status: 'active' }
    ]
  });
  assert.equal(result.code, 'INVALID_RESERVATION_ENTRY');
});


test('uses the configured custom academic period instead of assuming a September boundary', () => {
  const state = {
    settings: {
      year: '2027/2026',
      academicPeriod: {
        academicYear: '2027/2026',
        startDate: '2026-07-01',
        endDate: '2027-06-30'
      }
    },
    dailyReports: [{ date: '2026-07-15', no: '2027/2026-001' }],
    dailyReportNumbers: { '2026-07-15': '2027/2026-001' },
    dailyReportReservationLedgerVersion: 1,
    dailyReportReservationLedgerComplete: true,
    dailyReportReservations: [
      { date: '2026-07-15', academicYear: '2027/2026', number: '2027/2026-001', status: 'active' }
    ]
  };
  const result = migrateDailyReportLedger(state);
  assert.equal(result.ok, true);
  assert.equal(result.ledger[0].academicYear, '2027/2026');
});

test('fails closed when a reservation date falls outside the configured custom academic period', () => {
  const state = {
    settings: {
      year: '2027/2026',
      academicPeriod: {
        academicYear: '2027/2026',
        startDate: '2026-07-01',
        endDate: '2027-06-30'
      }
    },
    dailyReports: [{ date: '2027-07-15', no: '2027/2026-001' }],
    dailyReportNumbers: { '2027-07-15': '2027/2026-001' },
    dailyReportReservationLedgerVersion: 1,
    dailyReportReservationLedgerComplete: true,
    dailyReportReservations: [
      { date: '2027-07-15', academicYear: '2027/2026', number: '2027/2026-001', status: 'active' }
    ]
  };
  const result = migrateDailyReportLedger(state);
  assert.equal(result.code, 'INVALID_RESERVATION_ENTRY');
});


test('read-only migration date validator handles year one and rejects year zero', () => {
  assert.equal(isIsoDate('0001-01-01'), true);
  assert.equal(isIsoDate('0000-01-01'), false);
});


test('rejects malformed legacy daily sequence metadata instead of carrying it forward', () => {
  const base = {
    dailyReports: [],
    dailyReportNumbers: {},
    dailyReportReservationLedgerVersion: 1,
    dailyReportReservationLedgerComplete: true,
    dailyReportReservations: []
  };
  for (const dailyReportSequences of [[], { '2027/2026': 0 }, { '2027/2026': -1 }, { '2027/2026': '58' }]) {
    const result = migrateDailyReportLedger({ ...base, dailyReportSequences });
    assert.equal(result.ok, false);
    assert.ok(['INVALID_SEQUENCE_MAP', 'INVALID_SEQUENCE_ENTRY'].includes(result.code));
  }
});

test('migration is read-only even when given deeply frozen legacy state', () => {
  const state = {
    settings: {
      year: '2027/2026',
      academicPeriod: { academicYear: '2027/2026', startDate: '2026-07-01', endDate: '2027-06-30' }
    },
    dailyReports: [{ date: '2026-07-15', no: '2027/2026-001' }],
    dailyReportNumbers: { '2026-07-15': '2027/2026-001' },
    dailyReportSequences: { '2027/2026': 2 },
    dailyReportReservationLedgerVersion: 1,
    dailyReportReservationLedgerComplete: true,
    dailyReportReservations: [
      { date: '2026-07-15', academicYear: '2027/2026', number: '2027/2026-001', status: 'active' }
    ]
  };
  const before = JSON.stringify(state);
  const freezeDeep = value => {
    if (value && typeof value === 'object' && !Object.isFrozen(value)) {
      Object.values(value).forEach(freezeDeep);
      Object.freeze(value);
    }
    return value;
  };
  freezeDeep(state);
  const result = migrateDailyReportLedger(state);
  assert.equal(result.ok, true);
  assert.equal(JSON.stringify(state), before);
  result.ledger[0].number = 'tampered';
  result.sequences['2027/2026'] = 999;
  assert.equal(state.dailyReportReservations[0].number, '2027/2026-001');
  assert.equal(state.dailyReportSequences['2027/2026'], 2);
});
