(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.MukhbiriDailyReportLedger = api;
})(typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : this), function () {
  'use strict';

const SCHEMA_VERSION = 2;

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function createState() {
  return { schemaVersion: SCHEMA_VERSION, reservations: [], activities: [], appliedOperationIds: [], highWaterMarks: {} };
}

function fail(reason, message) {
  return { ok: false, reason, message };
}

function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  if (year < 1) return false;
  const date = new Date(0);
  date.setUTCHours(0, 0, 0, 0);
  date.setUTCFullYear(year, month - 1, day);
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function validYear(value) {
  if (typeof value !== 'string') return false;
  const match = /^(\d{4})\/(\d{4})$/.exec(value);
  if (!match) return false;
  const current = Number(match[1]);
  const previous = Number(match[2]);
  return previous >= 1 && current >= 2 && current - previous === 1;
}

function usedNumbers(state, academicYear) {
  const values = [];
  state.reservations.forEach((reservation) => {
    if (reservation.academicYear !== academicYear) return;
    values.push(reservation.number, ...(reservation.retiredNumbers || []));
  });
  return values;
}

function nextNumber(state, academicYear) {
  const used = usedNumbers(state, academicYear);
  const highestUsed = used.length ? Math.max(...used) : 0;
  const highWater = state.highWaterMarks[academicYear] || 0;
  const highest = Math.max(highestUsed, highWater);
  return highest >= Number.MAX_SAFE_INTEGER ? null : highest + 1;
}

function findActiveReservation(state, date, academicYear) {
  return state.reservations.find((item) =>
    item.date === date && item.academicYear === academicYear && item.status === 'active'
  );
}

function attachActivity(state, reservation, activity) {
  if (!activity || typeof activity !== 'object' || Array.isArray(activity) ||
      typeof activity.id !== 'string' || !activity.id.trim() ||
      state.activities.some((item) => item.id === activity.id)) {
    return fail('activity-id', 'Activity ID must be a unique non-empty string.');
  }
  state.activities.push({ ...clone(activity), date: reservation.date, academicYear: reservation.academicYear, reservationId: reservation.id });
  return { ok: true };
}

function reserve(state, operation) {
  const { date, academicYear } = operation;
  if (!validDate(date) || !validYear(academicYear)) return fail('date-year', 'A valid date and academic year are required.');
  let reservation = findActiveReservation(state, date, academicYear);
  if (!reservation) {
    const number = nextNumber(state, academicYear);
    if (number === null) return fail('number-exhausted', 'No safe positive integer remains in this academic year.');
    reservation = {
      id: 'reservation:' + operation.id,
      date,
      academicYear,
      number,
      retiredNumbers: [],
      status: 'active'
    };
    state.reservations.push(reservation);
    state.highWaterMarks[academicYear] = Math.max(state.highWaterMarks[academicYear] || 0, number);
  }
  const added = attachActivity(state, reservation, operation.activity);
  if (!added.ok) return added;
  return { ok: true, reservationId: reservation.id, number: reservation.number };
}

function correct(state, operation) {
  const reservation = state.reservations.find((item) => item.id === operation.reservationId);
  const number = operation.number;
  if (!reservation || reservation.status !== 'active') return fail('reservation', 'An active reservation is required.');
  if (!Number.isSafeInteger(number) || number < 1) return fail('number', 'A positive integer number is required.');
  if (number === reservation.number) return { ok: true, reservationId: reservation.id, number, unchanged: true };
  if (usedNumbers(state, reservation.academicYear).includes(number)) return fail('duplicate', 'The number has already been reserved, including deleted or corrected numbers.');
  if (number <= (state.highWaterMarks[reservation.academicYear] || 0)) return fail('number-below-high-water', 'A corrected number must be above the academic-year high-water mark unless it is already the current number.');
  reservation.retiredNumbers.push(reservation.number);
  reservation.number = number;
  state.highWaterMarks[reservation.academicYear] = Math.max(state.highWaterMarks[reservation.academicYear] || 0, number);
  return { ok: true, reservationId: reservation.id, number };
}

function deleteActivity(state, operation) {
  const index = state.activities.findIndex((item) => item.id === operation.activityId);
  if (index < 0) return fail('activity', 'Activity was not found.');
  const [activity] = state.activities.splice(index, 1);
  const reservation = state.reservations.find((item) => item.id === activity.reservationId);
  if (reservation && !state.activities.some((item) => item.reservationId === reservation.id)) reservation.status = 'deleted';
  return { ok: true, reservationId: reservation && reservation.id, deletedReservation: !!reservation && reservation.status === 'deleted' };
}

function moveActivity(state, operation) {
  const index = state.activities.findIndex((item) => item.id === operation.activityId);
  if (index < 0) return fail('activity', 'Activity was not found.');
  if (!validDate(operation.toDate) || !validYear(operation.toAcademicYear)) return fail('date-year', 'A valid destination date and academic year are required.');
  const activity = state.activities[index];
  const source = state.reservations.find((item) => item.id === activity.reservationId);
  let destination = findActiveReservation(state, operation.toDate, operation.toAcademicYear);
  if (!destination) {
    const number = nextNumber(state, operation.toAcademicYear);
    if (number === null) return fail('number-exhausted', 'No safe positive integer remains in the destination academic year.');
    destination = {
      id: 'reservation:' + operation.id,
      date: operation.toDate,
      academicYear: operation.toAcademicYear,
      number,
      retiredNumbers: [],
      status: 'active'
    };
    state.reservations.push(destination);
    state.highWaterMarks[operation.toAcademicYear] = Math.max(state.highWaterMarks[operation.toAcademicYear] || 0, number);
  }
  activity.date = destination.date;
  activity.academicYear = destination.academicYear;
  activity.reservationId = destination.id;
  if (source && !state.activities.some((item) => item.reservationId === source.id)) source.status = 'deleted';
  return { ok: true, sourceReservationId: source && source.id, destinationReservationId: destination.id, number: destination.number };
}

function apply(inputState, operation) {
  if (!inputState || inputState.schemaVersion !== SCHEMA_VERSION ||
      !Array.isArray(inputState.reservations) || !Array.isArray(inputState.activities) ||
      !Array.isArray(inputState.appliedOperationIds) || !inputState.highWaterMarks ||
      typeof inputState.highWaterMarks !== 'object' || Array.isArray(inputState.highWaterMarks)) return fail('state', 'Unsupported or malformed ledger state.');
  const integrity = validate(inputState);
  if (!integrity.ok) return integrity;
  if (!operation || typeof operation !== 'object' || Array.isArray(operation) ||
      typeof operation.id !== 'string' || !operation.id.trim()) {
    return fail('operation-id', 'A stable non-empty string operation ID is required.');
  }
  const state = clone(inputState);
  if (state.appliedOperationIds.includes(operation.id)) return { ok: true, state, replayed: true };
  let result;
  switch (operation.type) {
    case 'reserve': result = reserve(state, operation); break;
    case 'correct': result = correct(state, operation); break;
    case 'delete-activity': result = deleteActivity(state, operation); break;
    case 'move-activity': result = moveActivity(state, operation); break;
    default: return fail('operation-type', 'Unsupported ledger operation.');
  }
  if (!result.ok) return result;
  state.appliedOperationIds.push(operation.id);
  const outputIntegrity = validate(state);
  if (!outputIntegrity.ok) return outputIntegrity;
  return { ...result, state, replayed: false };
}

function validate(state) {
  if (!state || state.schemaVersion !== SCHEMA_VERSION ||
      !Array.isArray(state.reservations) || !Array.isArray(state.activities) ||
      !Array.isArray(state.appliedOperationIds) || !state.highWaterMarks ||
      typeof state.highWaterMarks !== 'object' || Array.isArray(state.highWaterMarks)) return fail('state', 'Malformed ledger state.');

  const reservationIds = new Set();
  const activityIds = new Set();
  const operationIds = new Set();
  const usedNumbers = new Set();
  const maxUsedByYear = new Map();
  const activeDates = new Set();

  for (const operationId of state.appliedOperationIds) {
    if (typeof operationId !== 'string' || !operationId.trim() || operationIds.has(operationId)) {
      return fail('operation-id', 'Applied operation IDs must be unique non-empty strings.');
    }
    operationIds.add(operationId);
  }

  for (const reservation of state.reservations) {
    if (!reservation || typeof reservation.id !== 'string' || !reservation.id.trim() ||
        reservationIds.has(reservation.id) || !validDate(reservation.date) ||
        !validYear(reservation.academicYear) || !Number.isSafeInteger(reservation.number) ||
        reservation.number < 1 || !Array.isArray(reservation.retiredNumbers) ||
        !['active', 'deleted'].includes(reservation.status)) {
      return fail('reservation', 'Invalid or duplicate reservation.');
    }
    reservationIds.add(reservation.id);

    const dateKey = reservation.academicYear + ':' + reservation.date;
    if (reservation.status === 'active') {
      if (activeDates.has(dateKey)) return fail('reservation-date', 'Only one active reservation is allowed per date and academic year.');
      activeDates.add(dateKey);
    }

    const numbers = [reservation.number, ...reservation.retiredNumbers];
    for (const number of numbers) {
      if (!Number.isSafeInteger(number) || number < 1) return fail('number', 'Current and retired numbers must be positive safe integers.');
      const key = reservation.academicYear + ':' + number;
      if (usedNumbers.has(key)) return fail('duplicate', 'A number is reused within an academic year.');
      usedNumbers.add(key);
      maxUsedByYear.set(reservation.academicYear, Math.max(maxUsedByYear.get(reservation.academicYear) || 0, number));
    }
  }

  for (const [academicYear, highWater] of Object.entries(state.highWaterMarks)) {
    if (!validYear(academicYear) || !Number.isSafeInteger(highWater) || highWater < 0 ||
        highWater < (maxUsedByYear.get(academicYear) || 0)) {
      return fail('high-water', 'Each academic-year high-water mark must be a positive safe integer not below any reserved or retired number.');
    }
  }
  for (const [academicYear, highestUsed] of maxUsedByYear) {
    if (!Object.prototype.hasOwnProperty.call(state.highWaterMarks, academicYear) || state.highWaterMarks[academicYear] < highestUsed) {
      return fail('high-water', 'A high-water mark is required for every academic year with reservations.');
    }
  }

  for (const activity of state.activities) {
    if (!activity || typeof activity.id !== 'string' || !activity.id.trim() || activityIds.has(activity.id)) {
      return fail('activity-id', 'Activity IDs must be unique non-empty strings.');
    }
    activityIds.add(activity.id);
    const reservation = state.reservations.find((item) => item.id === activity.reservationId);
    if (!reservation || reservation.status !== 'active' ||
        activity.date !== reservation.date || activity.academicYear !== reservation.academicYear) {
      return fail('activity-link', 'Activity does not match an active reservation.');
    }
  }

  for (const reservation of state.reservations) {
    const count = state.activities.filter((item) => item.reservationId === reservation.id).length;
    if ((reservation.status === 'active') !== (count > 0)) {
      return fail('reservation-activity', 'Reservation status does not match its activities.');
    }
  }
  return { ok: true };
}

function upgradeV1State(input, suppliedHighWaterMarks) {
  if (!input || input.schemaVersion !== 1 || !Array.isArray(input.reservations) ||
      !Array.isArray(input.activities) || !Array.isArray(input.appliedOperationIds)) {
    return fail('legacy-state', 'A valid schema v1 ledger state is required for explicit upgrade.');
  }
  if (!suppliedHighWaterMarks || typeof suppliedHighWaterMarks !== 'object' || Array.isArray(suppliedHighWaterMarks)) {
    return fail('high-water', 'Explicit academic-year high-water marks are required for v1 upgrade.');
  }
  const derived = {};
  for (const reservation of input.reservations) {
    if (!reservation || typeof reservation.academicYear !== 'string' || !validYear(reservation.academicYear)) {
      return fail('legacy-state', 'The v1 ledger contains an invalid reservation academic year.');
    }
    const numbers = [reservation.number, ...(Array.isArray(reservation.retiredNumbers) ? reservation.retiredNumbers : [])];
    for (const number of numbers) {
      if (!Number.isSafeInteger(number) || number < 1) return fail('legacy-state', 'The v1 ledger contains an invalid reserved number.');
      derived[reservation.academicYear] = Math.max(derived[reservation.academicYear] || 0, number);
    }
  }
  for (const [academicYear, minimum] of Object.entries(derived)) {
    const supplied = suppliedHighWaterMarks[academicYear];
    if (!Number.isSafeInteger(supplied) || supplied < minimum) {
      return fail('high-water', 'The supplied high-water mark is missing or below a v1 reserved number for ' + academicYear + '.');
    }
  }
  const upgraded = {
    schemaVersion: SCHEMA_VERSION,
    reservations: clone(input.reservations),
    activities: clone(input.activities),
    appliedOperationIds: clone(input.appliedOperationIds),
    highWaterMarks: clone(suppliedHighWaterMarks)
  };
  const result = validate(upgraded);
  if (!result.ok) return result;
  return { ok: true, state: upgraded };
}

return Object.freeze({ SCHEMA_VERSION, createState, apply, validate, upgradeV1State });
});
