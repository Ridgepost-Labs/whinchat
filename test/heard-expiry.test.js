'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { HeardMemory } = require('../src/heard-memory');
const Overlay = require('../src/overlay-state');

function fakeClock(start = 100000) {
  let now = start;
  let nextId = 1;
  const timers = new Map();
  return {
    now: () => now,
    setTimer: (fn, ms) => {
      const id = nextId++;
      timers.set(id, { at: now + ms, fn });
      return id;
    },
    clearTimer: (id) => { timers.delete(id); },
    advance: (ms) => {
      const target = now + ms;
      for (;;) {
        let soon = null;
        for (const [id, timer] of timers.entries()) {
          if (timer.at <= target && (!soon || timer.at < soon.at)) soon = { id, ...timer };
        }
        if (!soon) break;
        timers.delete(soon.id);
        now = soon.at;
        soon.fn();
      }
      now = target;
    },
    pending: () => timers.size
  };
}

test('heard words clear from memory on a two-minute timer with no further speech', () => {
  const clock = fakeClock();
  let expiries = 0;
  const memory = new HeardMemory({
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    lifetimeMs: 2 * 60 * 1000,
    onExpire: () => { expiries++; }
  });
  const heard = memory.push('them', 'What is the warranty period?', { endedAt: clock.now() });
  assert.equal(heard.question, 'What is the warranty period?');
  assert.ok(memory.getLastHeard());
  assert.equal(clock.pending(), 1);

  clock.advance(119999);
  assert.equal(expiries, 0);
  assert.ok(memory.getLastHeard());

  clock.advance(1);
  assert.equal(expiries, 1);
  assert.equal(memory.getLastHeard(), null);
});

test('continuing speech expires on its own schedule without restarting the old question', () => {
  const clock = fakeClock();
  const expired = [];
  const memory = new HeardMemory({
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    onExpire: (piece) => expired.push(piece.text)
  });
  memory.push('them', 'What is the minimum order for dealers?', { endedAt: clock.now() });
  clock.advance(60000);
  memory.push('them', 'The team keeps talking about other things.', { endedAt: clock.now() });
  clock.advance(60000);
  assert.equal(expired.length, 1);
  assert.match(expired[0], /minimum order/i);
  const remaining = memory.getLastHeard();
  assert.equal(remaining.question, 'The team keeps talking about other things.');
  clock.advance(60000);
  assert.equal(expired.length, 2);
  assert.match(expired[1], /keeps talking/i);
  assert.equal(memory.getLastHeard(), null);

  memory.push('them', 'When is support open?', { endedAt: clock.now() });
  memory.clear();
  assert.equal(clock.pending(), 0);
  clock.advance(180000);
  assert.equal(expired.length, 2);
  assert.equal(memory.getLastHeard(), null);
});

test('overlay clears a heard result when the timer expires but keeps a typed search', () => {
  const heard = { source: 'question', query: 'What is the warranty period?', found: true };
  const pinnedHeard = Overlay.applyResult(Overlay.initial(), heard, { automatic: true });
  pinnedHeard.pinned = true;
  const afterHeard = Overlay.clearHeard(pinnedHeard);
  assert.equal(afterHeard.current, null);
  assert.equal(afterHeard.pinned, true);

  const typed = { source: 'manual', query: 'dealer', found: true };
  const state = Overlay.applyResult(Overlay.initial(), typed, { automatic: false });
  assert.equal(Overlay.clearHeard(state), state);
  assert.equal(Overlay.clearHeard(state).current, typed);
});
