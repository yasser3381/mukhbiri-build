'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const ledger = require('./daily-report-ledger');

function apply(state, operation) {
  const result = ledger.apply(state, operation);
  assert.equal(result.ok, true, result.message || result.reason);
  assert.equal(ledger.validate(result.state).ok, true);
  return result;
}

test('reserving multiple activities on one date shares one academic number', () => {
  let state = ledger.createState();
  let first = apply(state, { id: 'op-1', type: 'reserve', date: '2026-12-11', academicYear: '2027/2026', activity: { id: 'a1', title: 'first' } });
  state = first.state;
  let second = apply(state, { id: 'op-2', type: 'reserve', date: '2026-12-11', academicYear: '2027/2026', activity: { id: 'a2', title: 'second' } });
  assert.equal(first.number, 1);
  assert.equal(second.number, 1);
  assert.equal(second.state.reservations.length, 1);
  assert.equal(second.state.activities.length, 2);
});

test('deleting the last activity leaves a permanent tombstone and next date skips its number', () => {
  let state = apply(ledger.createState(), { id: 'reserve-1', type: 'reserve', date: '2026-12-10', academicYear: '2027/2026', activity: { id: 'a1' } }).state;
  state = apply(state, { id: 'delete-1', type: 'delete-activity', activityId: 'a1' }).state;
  assert.equal(state.reservations[0].status, 'deleted');
  const next = apply(state, { id: 'reserve-2', type: 'reserve', date: '2026-12-11', academicYear: '2027/2026', activity: { id: 'a2' } });
  assert.equal(next.number, 2);
});

test('corrected numbers cannot reuse a deleted or retired number', () => {
  let state = apply(ledger.createState(), { id: 'r1', type: 'reserve', date: '2026-12-10', academicYear: '2027/2026', activity: { id: 'a1' } }).state;
  state = apply(state, { id: 'c1', type: 'correct', reservationId: 'reservation:r1', number: 8 }).state;
  const duplicate = ledger.apply(state, { id: 'c2', type: 'correct', reservationId: 'reservation:r1', number: 1 });
  assert.equal(duplicate.ok, false);
  assert.equal(duplicate.reason, 'duplicate');
  const duplicateRetired = ledger.apply(state, { id: 'c3', type: 'reserve', date: '2026-12-11', academicYear: '2027/2026', activity: { id: 'a2' } });
  assert.equal(duplicateRetired.ok, true);
  assert.equal(duplicateRetired.number, 9);
});

test('moving the last activity tombstones the old date and atomically reserves the destination', () => {
  let state = apply(ledger.createState(), { id: 'r1', type: 'reserve', date: '2026-12-10', academicYear: '2027/2026', activity: { id: 'a1' } }).state;
  const moved = apply(state, { id: 'm1', type: 'move-activity', activityId: 'a1', toDate: '2026-12-12', toAcademicYear: '2027/2026' });
  assert.equal(moved.state.reservations.find((item) => item.date === '2026-12-10').status, 'deleted');
  assert.equal(moved.state.reservations.find((item) => item.date === '2026-12-12').number, 2);
  assert.equal(moved.state.activities[0].date, '2026-12-12');
});

test('deleting one of several activities keeps its date reservation active', () => {
  let state = apply(ledger.createState(), { id: 'r1', type: 'reserve', date: '2026-12-10', academicYear: '2027/2026', activity: { id: 'a1' } }).state;
  state = apply(state, { id: 'r2', type: 'reserve', date: '2026-12-10', academicYear: '2027/2026', activity: { id: 'a2' } }).state;
  state = apply(state, { id: 'd1', type: 'delete-activity', activityId: 'a1' }).state;
  assert.equal(state.reservations[0].status, 'active');
  assert.equal(state.activities.length, 1);
});

test('operation replay is idempotent and serialization round-trip preserves tombstones', () => {
  let state = apply(ledger.createState(), { id: 'r1', type: 'reserve', date: '2026-12-10', academicYear: '2027/2026', activity: { id: 'a1' } }).state;
  state = apply(state, { id: 'd1', type: 'delete-activity', activityId: 'a1' }).state;
  const replay = ledger.apply(state, { id: 'd1', type: 'delete-activity', activityId: 'a1' });
  assert.equal(replay.ok, true);
  assert.equal(replay.replayed, true);
  const restored = JSON.parse(JSON.stringify(state));
  assert.deepEqual(restored, state);
  assert.equal(ledger.validate(restored).ok, true);
});

test('rejects impossible calendar dates and malformed academic-year ranges', () => {
  const state = ledger.createState();
  const impossibleDate = ledger.apply(state, {
    id: 'bad-date', type: 'reserve', date: '2026-02-30',
    academicYear: '2027/2026', activity: { id: 'bad-date-activity' }
  });
  assert.equal(impossibleDate.ok, false);
  assert.equal(impossibleDate.reason, 'date-year');

  const malformedYear = ledger.apply(state, {
    id: 'bad-year', type: 'reserve', date: '2026-12-11',
    academicYear: '2028/2026', activity: { id: 'bad-year-activity' }
  });
  assert.equal(malformedYear.ok, false);
  assert.equal(malformedYear.reason, 'date-year');
});

test('move into an existing active destination reservation reuses its number', () => {
  let state = apply(ledger.createState(), {
    id: 'source', type: 'reserve', date: '2026-12-10',
    academicYear: '2027/2026', activity: { id: 'source-activity' }
  }).state;
  state = apply(state, {
    id: 'destination', type: 'reserve', date: '2026-12-12',
    academicYear: '2027/2026', activity: { id: 'destination-activity' }
  }).state;
  const moved = apply(state, {
    id: 'move-existing', type: 'move-activity', activityId: 'source-activity',
    toDate: '2026-12-12', toAcademicYear: '2027/2026'
  });
  const destination = moved.state.reservations.find(item => item.date === '2026-12-12');
  assert.equal(destination.number, 2);
  assert.equal(moved.state.activities.filter(item => item.reservationId === destination.id).length, 2);
  assert.equal(moved.state.reservations.find(item => item.date === '2026-12-10').status, 'deleted');
});

test('validate rejects malformed retired-number collections and non-integer values', () => {
  const base = apply(ledger.createState(), {
    id: 'valid-reservation', type: 'reserve', date: '2026-12-10',
    academicYear: '2027/2026', activity: { id: 'valid-activity' }
  }).state;
  const malformedCollection = JSON.parse(JSON.stringify(base));
  malformedCollection.reservations[0].retiredNumbers = null;
  assert.equal(ledger.validate(malformedCollection).reason, 'reservation');

  const malformedNumber = JSON.parse(JSON.stringify(base));
  malformedNumber.reservations[0].retiredNumbers = [2.5];
  assert.equal(ledger.validate(malformedNumber).reason, 'number');
});

test('validate rejects duplicate activity IDs and duplicate applied operation IDs', () => {
  const base = apply(ledger.createState(), {
    id: 'operation-one', type: 'reserve', date: '2026-12-10',
    academicYear: '2027/2026', activity: { id: 'activity-one' }
  }).state;

  const duplicateActivity = JSON.parse(JSON.stringify(base));
  duplicateActivity.activities.push({ ...duplicateActivity.activities[0] });
  assert.equal(ledger.validate(duplicateActivity).reason, 'activity-id');

  const duplicateOperation = JSON.parse(JSON.stringify(base));
  duplicateOperation.appliedOperationIds.push('operation-one');
  assert.equal(ledger.validate(duplicateOperation).reason, 'operation-id');
});

test('validate rejects two active reservations for the same academic date', () => {
  const base = apply(ledger.createState(), {
    id: 'first-reservation', type: 'reserve', date: '2026-12-10',
    academicYear: '2027/2026', activity: { id: 'first-activity' }
  }).state;
  const duplicate = JSON.parse(JSON.stringify(base));
  duplicate.reservations.push({
    id: 'reservation:second-reservation',
    date: '2026-12-10',
    academicYear: '2027/2026',
    number: 2,
    retiredNumbers: [],
    status: 'active'
  });
  duplicate.activities.push({
    id: 'second-activity', date: '2026-12-10',
    academicYear: '2027/2026',
    reservationId: 'reservation:second-reservation'
  });
  assert.equal(ledger.validate(duplicate).reason, 'reservation-date');
});

test('apply refuses a corrupted persisted state without changing the supplied object', () => {
  const corrupted = ledger.createState();
  corrupted.reservations.push({
    id: 'bad-reservation', date: '2026-12-10',
    academicYear: '2027/2026', number: 1,
    retiredNumbers: 'not-an-array', status: 'deleted'
  });
  const before = JSON.stringify(corrupted);
  const result = ledger.apply(corrupted, {
    id: 'must-not-apply', type: 'reserve', date: '2026-12-11',
    academicYear: '2027/2026', activity: { id: 'must-not-exist' }
  });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'reservation');
  assert.equal(JSON.stringify(corrupted), before);
});


test('academic-year number sequences are independent', () => {
  let state = ledger.createState();
  state = apply(state, { id: 'year-a', type: 'reserve', date: '2026-12-11', academicYear: '2027/2026', activity: { id: 'year-a-activity' } }).state;
  const otherYear = apply(state, { id: 'year-b', type: 'reserve', date: '2026-12-11', academicYear: '2028/2027', activity: { id: 'year-b-activity' } });
  assert.equal(otherYear.number, 1);
});

test('operation and activity identifiers must be strings, not coerced values', () => {
  const state = ledger.createState();
  for (const id of [7, {}, ['x'], null, '   ']) {
    const result = ledger.apply(state, { id, type: 'reserve', date: '2026-12-11', academicYear: '2027/2026', activity: { id: 'activity-valid' } });
    assert.equal(result.ok, false);
    assert.equal(result.reason, 'operation-id');
  }
  const badActivity = ledger.apply(state, { id: 'valid-op', type: 'reserve', date: '2026-12-11', academicYear: '2027/2026', activity: { id: 42 } });
  assert.equal(badActivity.ok, false);
  assert.equal(badActivity.reason, 'activity-id');
  assert.deepEqual(state, ledger.createState());
});

test('invalid operation containers and unknown operation types fail closed', () => {
  const state = ledger.createState();
  for (const operation of [null, [], 'reserve', { id: 'x', type: 'unknown' }]) {
    const result = ledger.apply(state, operation);
    assert.equal(result.ok, false);
  }
});

test('correction requires a numeric safe integer and does not coerce strings', () => {
  const state = apply(ledger.createState(), { id: 'strict-number-r', type: 'reserve', date: '2026-12-11', academicYear: '2027/2026', activity: { id: 'strict-number-a' } }).state;
  const result = ledger.apply(state, { id: 'strict-number-c', type: 'correct', reservationId: 'reservation:strict-number-r', number: '8' });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'number');
});

test('year zero is rejected in dates and academic-year ranges', () => {
  assert.equal(ledger.apply(ledger.createState(), { id: 'zero-date', type: 'reserve', date: '0000-01-01', academicYear: '2027/2026', activity: { id: 'zero-date-a' } }).reason, 'date-year');
  assert.equal(ledger.apply(ledger.createState(), { id: 'zero-year', type: 'reserve', date: '2026-01-01', academicYear: '0001/0000', activity: { id: 'zero-year-a' } }).reason, 'date-year');
  assert.equal(ledger.apply(ledger.createState(), { id: 'year-1', type: 'reserve', date: '0001-01-01', academicYear: '0002/0001', activity: { id: 'year-1-a' } }).ok, true);
});

test('serialization round-trip retains idempotency across independent state instances', () => {
  const first = apply(ledger.createState(), { id: 'serialized-op', type: 'reserve', date: '2026-12-11', academicYear: '2027/2026', activity: { id: 'serialized-a' } });
  const restored = JSON.parse(JSON.stringify(first.state));
  const replay = ledger.apply(restored, { id: 'serialized-op', type: 'reserve', date: '2026-12-11', academicYear: '2027/2026', activity: { id: 'serialized-a' } });
  assert.equal(replay.ok, true);
  assert.equal(replay.replayed, true);
  assert.deepEqual(replay.state, restored);
});

test('reservation number exhaustion is rejected without mutating input', () => {
  const state = ledger.createState();
  state.reservations.push({ id: 'max-number', date: '2026-12-10', academicYear: '2027/2026', number: Number.MAX_SAFE_INTEGER, retiredNumbers: [], status: 'deleted' });
  state.highWaterMarks['2027/2026'] = Number.MAX_SAFE_INTEGER;
  assert.equal(ledger.validate(state).ok, true);
  const before = JSON.stringify(state);
  const result = ledger.apply(state, { id: 'after-max', type: 'reserve', date: '2026-12-11', academicYear: '2027/2026', activity: { id: 'after-max-a' } });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'number-exhausted');
  assert.equal(JSON.stringify(state), before);
});


test('duplicate activity IDs are rejected without changing the existing reservation', () => {
  let state = apply(ledger.createState(), { id: 'dup-activity-first', type: 'reserve', date: '2026-12-11', academicYear: '2027/2026', activity: { id: 'same-activity' } }).state;
  const before = JSON.stringify(state);
  const result = ledger.apply(state, { id: 'dup-activity-second', type: 'reserve', date: '2026-12-11', academicYear: '2027/2026', activity: { id: 'same-activity' } });
  assert.equal(result.ok, false);
  assert.equal(result.reason, 'activity-id');
  assert.equal(JSON.stringify(state), before);
});

test('moving an activity to another academic year reserves from that year sequence', () => {
  let state = apply(ledger.createState(), { id: 'cross-year-source', type: 'reserve', date: '2026-06-30', academicYear: '2026/2025', activity: { id: 'cross-year-activity' } }).state;
  state = apply(state, { id: 'other-year-existing', type: 'reserve', date: '2026-07-02', academicYear: '2027/2026', activity: { id: 'other-year-existing-activity' } }).state;
  const moved = apply(state, { id: 'cross-year-move', type: 'move-activity', activityId: 'cross-year-activity', toDate: '2026-07-03', toAcademicYear: '2027/2026' });
  assert.equal(moved.number, 2);
  assert.equal(moved.state.activities.find(item => item.id === 'cross-year-activity').academicYear, '2027/2026');
  assert.equal(moved.state.reservations.find(item => item.date === '2026-06-30').status, 'deleted');
});
