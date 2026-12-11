(function (root, factory) {
  var numbering = typeof module === 'object' && module.exports
    ? require('./document-numbering')
    : (root && root.MukhbiriDocumentNumbering);
  var api = factory(numbering);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.MukhbiriDailyReportMigration = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function (numbering) {
  'use strict';

  if (!numbering) throw new Error('Load document-numbering before daily-report-migration.');

function isIsoDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parts = value.split('-').map(Number);
  if (parts[0] < 1) return false;
  const date = new Date(0);
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCFullYear(parts[0], parts[1] - 1, parts[2]);
  return date.getUTCFullYear() === parts[0] &&
    date.getUTCMonth() === parts[1] - 1 &&
    date.getUTCDate() === parts[2];
}

function academicYearForDate(date, state) {
  const settings = state && state.settings && typeof state.settings === 'object'
    ? state.settings
    : {};
  return numbering.academicYearForDate(date, settings.year, settings.academicPeriod);
}

function fail(code, details) {
  return { ok: false, code, details: details || null, ledger: null };
}

/**
 * Read-only, fail-closed migration gate for the daily-report reservation ledger.
 * Legacy state cannot prove reservations for dates whose final activity and date
 * key were deleted. It must not synthesize those reservations from sequence counters.
 *
 * Canonical ledger entry:
 * { date: "YYYY-MM-DD", academicYear: "YYYY/YYYY", number: string,
 *   status: "active" | "deleted" }
 */
function migrateDailyReportLedger(state) {
  if (!state || typeof state !== 'object' || Array.isArray(state)) return fail('INVALID_STATE');

  const reports = state.dailyReports == null ? [] : state.dailyReports;
  const dateNumbers = state.dailyReportNumbers == null ? {} : state.dailyReportNumbers;
  const sequences = state.dailyReportSequences == null ? {} : state.dailyReportSequences;
  if (!sequences || typeof sequences !== 'object' || Array.isArray(sequences)) {
    return fail('INVALID_SEQUENCE_MAP');
  }
  for (const [key, value] of Object.entries(sequences)) {
    if (!key.trim() || !Number.isSafeInteger(value) || value < 1) {
      return fail('INVALID_SEQUENCE_ENTRY', { key });
    }
  }
  if (!Array.isArray(reports) || !dateNumbers || typeof dateNumbers !== 'object' || Array.isArray(dateNumbers)) {
    return fail('INVALID_LEGACY_COLLECTIONS');
  }

  const visible = new Map();
  for (const [date, number] of Object.entries(dateNumbers)) {
    if (!isIsoDate(date) || typeof number !== 'string' || !number.trim()) {
      return fail('INVALID_DATE_NUMBER_MAP', { date });
    }
    visible.set(date, number);
  }

  for (const report of reports) {
    if (!report || typeof report !== 'object' || !isIsoDate(String(report.date || '').slice(0, 10))) {
      return fail('INVALID_DAILY_REPORT');
    }
    const date = String(report.date).slice(0, 10);
    const rowNumber = report.no == null ? '' : String(report.no);
    const mappedNumber = visible.get(date);
    if (rowNumber && mappedNumber && rowNumber !== mappedNumber) {
      return fail('CONFLICTING_VISIBLE_NUMBERS', { date });
    }
    if (rowNumber && !mappedNumber) visible.set(date, rowNumber);
  }

  if (!Array.isArray(state.dailyReportReservations) || state.dailyReportReservationLedgerVersion !== 1 || state.dailyReportReservationLedgerComplete !== true) {
    return fail('HISTORICAL_RESERVATIONS_UNPROVABLE', {
      reason: 'Legacy state has no durable reservation/tombstone ledger; deleted dates cannot be reconstructed safely.',
      visibleDates: Array.from(visible.keys()).sort()
    });
  }

  const ledger = [];
  const dates = new Set();
  const numbers = new Set();
  for (const entry of state.dailyReportReservations) {
    if (!entry || typeof entry !== 'object' || !isIsoDate(entry.date) ||
        typeof entry.academicYear !== 'string' || !/^\d{4}\/\d{4}$/.test(entry.academicYear) ||
        Number(entry.academicYear.slice(0, 4)) !== Number(entry.academicYear.slice(5, 9)) + 1 ||
        academicYearForDate(entry.date, state) !== entry.academicYear ||
        typeof entry.number !== 'string' || !entry.number.trim() ||
        !['active', 'deleted'].includes(entry.status)) {
      return fail('INVALID_RESERVATION_ENTRY');
    }
    if (dates.has(entry.date)) return fail('DUPLICATE_RESERVATION_DATE', { date: entry.date });
    const numberKey = entry.academicYear + '|' + entry.number;
    if (numbers.has(numberKey)) {
      return fail('DUPLICATE_RESERVED_NUMBER', { academicYear: entry.academicYear, number: entry.number });
    }
    dates.add(entry.date);
    numbers.add(numberKey);
    ledger.push({
      date: entry.date,
      academicYear: entry.academicYear,
      number: entry.number,
      status: entry.status
    });
  }

  for (const [date, number] of visible) {
    const reservation = ledger.find(entry => entry.date === date);
    if (!reservation || reservation.status !== 'active' || reservation.number !== number) {
      return fail('VISIBLE_REPORT_NOT_RESERVED', { date, number });
    }
  }
  for (const entry of ledger) {
    if (entry.status === 'active' && !visible.has(entry.date)) {
      return fail('ACTIVE_RESERVATION_WITHOUT_REPORT', { date: entry.date });
    }
    if (entry.status === 'deleted' && visible.has(entry.date)) {
      return fail('DELETED_RESERVATION_STILL_VISIBLE', { date: entry.date });
    }
  }

  return {
    ok: true,
    code: 'MIGRATION_VALIDATED',
    ledger: ledger.map(entry => ({ ...entry })),
    sequences: { ...sequences }
  };
}

return Object.freeze({ isIsoDate, academicYearForDate, migrateDailyReportLedger });
});
