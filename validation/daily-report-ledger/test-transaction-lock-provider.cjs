'use strict';

const states = new WeakMap();

function createTestTransactionLockProvider(identity) {
  if (!identity || (typeof identity !== 'object' && typeof identity !== 'function')) {
    throw new TypeError('A stable object identity is required for the test lock provider.');
  }
  let state = states.get(identity);
  if (!state) {
    state = { tail: Promise.resolve() };
    states.set(identity, state);
  }
  return Object.freeze({
    async acquire() {
      const prior = state.tail;
      let release;
      state.tail = new Promise(resolve => { release = resolve; });
      await prior;
      let closed = false;
      return Object.freeze({
        async assertCurrent() {
          if (closed) throw Object.assign(new Error('test lock is closed'), { code: 'TEST_LOCK_CLOSED' });
        },
        async close() {
          if (closed) return;
          closed = true;
          release();
        }
      });
    }
  });
}

module.exports = Object.freeze({ createTestTransactionLockProvider });
