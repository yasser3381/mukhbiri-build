(function (root, factory) {
  var numbering = typeof module === 'object' && module.exports
    ? require('./document-numbering')
    : (root && root.MukhbiriDocumentNumbering);
  var migration = typeof module === 'object' && module.exports
    ? require('./daily-report-migration')
    : (root && root.MukhbiriDailyReportMigration);
  var ledger = typeof module === 'object' && module.exports
    ? require('./daily-report-ledger')
    : (root && root.MukhbiriDailyReportLedger);
  var api = factory(numbering, migration, ledger);
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.MukhbiriDailyReportLedgerAdapter = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function (numbering, migrationApi, ledger) {
  'use strict';

  if (!numbering || !migrationApi || !ledger) {
    throw new Error('Load document-numbering, daily-report-migration, and daily-report-ledger before the legacy adapter.');
  }
  const migrateDailyReportLedger = migrationApi.migrateDailyReportLedger;
const previewDailyReportLedger = migrationApi.previewDailyReportLedger;

function fail(code, details) {
  return { ok: false, code, details: details || null, state: null };
}

function adaptLegacyDailyReportState(legacyState) {
  const migrated = migrateDailyReportLedger(legacyState);
  if (!migrated.ok) return fail(migrated.code, migrated.details);

  const reservationsByDate = new Map();
  const reservations = [];
  const maxReservedByYear = new Map();

  for (const entry of migrated.ledger) {
    const parsed = numbering.parseDaily(entry.number, entry.academicYear, entry.date.slice(0, 4));
    if (!parsed || parsed.academicYear !== entry.academicYear) {
      return fail('INVALID_ACADEMIC_NUMBER', { date: entry.date, number: entry.number });
    }
    const reservation = {
      id: 'legacy-daily-report:' + entry.date,
      date: entry.date,
      academicYear: entry.academicYear,
      number: parsed.number,
      retiredNumbers: [],
      status: entry.status
    };
    reservations.push(reservation);
    reservationsByDate.set(entry.date, reservation);
    maxReservedByYear.set(entry.academicYear, Math.max(maxReservedByYear.get(entry.academicYear) || 0, parsed.number));
  }

  const reports = legacyState.dailyReports == null ? [] : legacyState.dailyReports;
  const activities = [];
  const activityIds = new Set();
  for (let index = 0; index < reports.length; index += 1) {
    const report = reports[index];
    const date = String(report && report.date || '').slice(0, 10);
    const reservation = reservationsByDate.get(date);
    if (!reservation || reservation.status !== 'active') {
      return fail('ACTIVITY_WITHOUT_ACTIVE_RESERVATION', { index, date });
    }
    if (typeof report.id !== 'string' || !report.id.trim()) {
      return fail('ACTIVITY_ID_UNPROVEN', { index, date });
    }
    if (activityIds.has(report.id)) {
      return fail('DUPLICATE_ACTIVITY_ID', { id: report.id });
    }
    if (report.no != null && String(report.no).trim()) {
      const activityNumber = numbering.parseDaily(String(report.no), reservation.academicYear, date.slice(0, 4));
      if (!activityNumber || activityNumber.number !== reservation.number || activityNumber.academicYear !== reservation.academicYear) {
        return fail('ACTIVITY_NUMBER_MISMATCH', { id: report.id, date });
      }
    }
    activityIds.add(report.id);
    activities.push({
      ...JSON.parse(JSON.stringify(report)),
      id: report.id,
      date: reservation.date,
      academicYear: reservation.academicYear,
      reservationId: reservation.id
    });
  }

  for (const reservation of reservations) {
    const count = activities.filter(activity => activity.reservationId === reservation.id).length;
    if ((reservation.status === 'active') !== (count > 0)) {
      return fail('RESERVATION_ACTIVITY_MISMATCH', { date: reservation.date, status: reservation.status, activityCount: count });
    }
  }

  const highWaterMarks = {};
  for (const [academicYear, nextNumber] of Object.entries(migrated.sequences)) {
    if (!/^\d{4}\/\d{4}$/.test(academicYear) ||
        Number(academicYear.slice(0, 4)) !== Number(academicYear.slice(5, 9)) + 1) {
      return fail('INVALID_SEQUENCE_ACADEMIC_YEAR', { academicYear });
    }
    // Legacy dailyReportSequences stores the NEXT number to allocate, not the
    // highest number already allocated. Convert it without advancing the sequence.
    highWaterMarks[academicYear] = Math.max(nextNumber - 1, maxReservedByYear.get(academicYear) || 0);
  }

  for (const academicYear of maxReservedByYear.keys()) {
    if (!Object.prototype.hasOwnProperty.call(highWaterMarks, academicYear)) {
      return fail('MISSING_ACADEMIC_SEQUENCE', { academicYear });
    }
  }

  const state = {
    schemaVersion: ledger.SCHEMA_VERSION,
    reservations,
    activities,
    appliedOperationIds: [],
    highWaterMarks
  };
  const validation = ledger.validate(state);
  if (!validation.ok) return fail('INVALID_ADAPTED_LEDGER', { reason: validation.reason, message: validation.message });

  return { ok: true, code: 'LEGACY_LEDGER_ADAPTED', state: JSON.parse(JSON.stringify(state)) };
}

function previewLegacyDailyReportState(legacyState) {
  const report = previewDailyReportLedger(legacyState);
  const adapted = report.ready ? adaptLegacyDailyReportState(legacyState) : null;
  const blockers = report.blockers.slice();
  if (report.ready && (!adapted || adapted.ok !== true)) {
    blockers.push({ code: adapted && adapted.code || 'ADAPTER_REJECTED', details: adapted && adapted.details || null });
  }
  return Object.assign({}, report, {
    ready: report.ready && !!adapted && adapted.ok === true,
    ok: report.ready && !!adapted && adapted.ok === true,
    code: report.ready && adapted && adapted.ok === true ? 'MIGRATION_PREVIEW_READY' : 'MIGRATION_PREVIEW_BLOCKED',
    blockers,
    adaptedState: report.ready && adapted && adapted.ok === true ? JSON.parse(JSON.stringify(adapted.state)) : null
  });
}

return Object.freeze({ adaptLegacyDailyReportState, previewLegacyDailyReportState });
});
