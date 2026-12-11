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


/**
 * Builds a read-only migration report. This function never writes to state or storage.
 * It deliberately reports only evidence present in the supplied legacy snapshot.
 */
function previewDailyReportLedger(state) {
  const validRoot = !!state && typeof state === 'object' && !Array.isArray(state);
  const reports = validRoot && Array.isArray(state.dailyReports) ? state.dailyReports : [];
  const dateNumbers = validRoot && state.dailyReportNumbers && typeof state.dailyReportNumbers === 'object'
    && !Array.isArray(state.dailyReportNumbers) ? state.dailyReportNumbers : {};
  const reservations = validRoot && Array.isArray(state.dailyReportReservations)
    ? state.dailyReportReservations : [];
  const sequences = validRoot && state.dailyReportSequences && typeof state.dailyReportSequences === 'object'
    && !Array.isArray(state.dailyReportSequences) ? state.dailyReportSequences : {};
  const reportDates = new Set();
  const activityIds = new Set();
  const duplicateActivityIds = [];
  const missingActivityIds = [];
  const invalidActivityDates = [];
  for (let index = 0; index < reports.length; index += 1) {
    const report = reports[index];
    if (!report || typeof report !== 'object') {
      invalidActivityDates.push(index);
      continue;
    }
    const date = String(report.date || '').slice(0, 10);
    if (!isIsoDate(date)) invalidActivityDates.push(index);
    else reportDates.add(date);
    if (typeof report.id !== 'string' || !report.id.trim()) missingActivityIds.push(index);
    else if (activityIds.has(report.id)) duplicateActivityIds.push(report.id);
    else activityIds.add(report.id);
  }
  const sequenceEntries = Object.keys(sequences).sort().map(academicYear => ({
    academicYear,
    nextNumber: sequences[academicYear],
    highestAllocated: Number.isSafeInteger(sequences[academicYear]) ? sequences[academicYear] - 1 : null,
    valid: academicYear.length === 9 && academicYear[4] === '/'
      && academicYear.slice(0, 4).split('').every(ch => ch >= '0' && ch <= '9')
      && academicYear.slice(5, 9).split('').every(ch => ch >= '0' && ch <= '9')
      && Number(academicYear.slice(0, 4)) === Number(academicYear.slice(5, 9)) + 1
      && Number.isSafeInteger(sequences[academicYear]) && sequences[academicYear] >= 1
  }));
  const migration = validRoot
    ? migrateDailyReportLedger(state)
    : fail('INVALID_STATE');
  const blockers = [];
  if (!validRoot) blockers.push({ code: 'INVALID_STATE', message: 'بيانات المصدر ليست كائناً صالحاً.' });
  if (validRoot && !Array.isArray(state.dailyReportReservations)) {
    blockers.push({ code: 'HISTORICAL_RESERVATIONS_UNPROVABLE', message: 'لا يوجد سجل مثبت للحجوزات التاريخية والأرقام المحذوفة.' });
  }
  if (migration.ok === false) {
    blockers.push({ code: migration.code, details: migration.details || null });
  }
  if (missingActivityIds.length) blockers.push({ code: 'ACTIVITY_ID_UNPROVEN', indexes: missingActivityIds });
  if (duplicateActivityIds.length) blockers.push({ code: 'DUPLICATE_ACTIVITY_ID', ids: duplicateActivityIds });
  if (invalidActivityDates.length) blockers.push({ code: 'INVALID_DAILY_REPORT', indexes: invalidActivityDates });
  const uniqueBlockers = [];
  const blockerCodes = new Set();
  for (const blocker of blockers) {
    if (!blockerCodes.has(blocker.code)) {
      blockerCodes.add(blocker.code);
      uniqueBlockers.push(blocker);
    }
  }
  return {
    ok: migration.ok && uniqueBlockers.length === 0,
    readOnly: true,
    ready: migration.ok && uniqueBlockers.length === 0,
    code: migration.ok && uniqueBlockers.length === 0 ? 'MIGRATION_PREVIEW_READY' : 'MIGRATION_PREVIEW_BLOCKED',
    counts: {
      activities: validRoot && Array.isArray(state.dailyReports) ? reports.length : null,
      visibleActivityDates: reportDates.size,
      dateNumberEntries: Object.keys(dateNumbers).length,
      reservations: reservations.length,
      activeReservations: reservations.filter(entry => entry && entry.status === 'active').length,
      deletedReservations: reservations.filter(entry => entry && entry.status === 'deleted').length,
      academicYearSequences: sequenceEntries.length
    },
    sequences: sequenceEntries,
    deletedReservationDetails: reservations.filter(entry => entry && entry.status === 'deleted').map(entry => ({
      date: entry.date,
      academicYear: entry.academicYear,
      number: entry.number
    })),
    blockers: uniqueBlockers,
    validation: { ok: migration.ok, code: migration.code, details: migration.details || null }
  };
}

return Object.freeze({ isIsoDate, academicYearForDate, migrateDailyReportLedger, previewDailyReportLedger });
});
