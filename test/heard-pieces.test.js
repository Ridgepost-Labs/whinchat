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
    setTimer: (fn, ms) => { const id = nextId++; timers.set(id, { at: now + ms, fn }); return id; },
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

test('ordinary speech and unfinished pieces each expire two minutes after they were heard', () => {
  const clock = fakeClock();
  const expired = [];
  const memory = new HeardMemory({
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    onExpire: (piece) => expired.push(piece)
  });
  memory.push('them', 'My card number is 5555.', { endedAt: clock.now() });
  assert.ok(memory.getLastHeard(), 'ordinary speech is kept while fresh');
  clock.advance(119999);
  assert.equal(expired.length, 0);
  clock.advance(1);
  assert.equal(expired.length, 1);
  assert.match(expired[0].text, /card number is 5555/);
  assert.equal(memory.getLastHeard(), null);

  memory.push('them', 'What is the', { endedAt: clock.now() });
  assert.equal(memory.getLastHeard().question, 'What is the');
  clock.advance(120000);
  assert.equal(expired.length, 2);
  assert.equal(expired[1].text, 'What is the');
  assert.equal(memory.getLastHeard(), null);
});

test('expiring an old question keeps newer speech in memory until its own limit', () => {
  const clock = fakeClock();
  const expired = [];
  const memory = new HeardMemory({
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    onExpire: (piece) => expired.push(piece)
  });
  const question = memory.push('them', 'What is the warranty period?', { endedAt: clock.now() });
  assert.ok(question);
  clock.advance(30000);
  memory.push('them', 'My card number is 5555.', { endedAt: clock.now() });

  clock.advance(90000);
  assert.equal(expired.length, 1);
  assert.equal(expired[0].text, 'What is the warranty period?');
  const current = memory.getLastHeard();
  assert.ok(current, 'newer speech must survive the old question expiry');
  assert.equal(current.question, 'My card number is 5555.');

  clock.advance(30000);
  assert.equal(expired.length, 2);
  assert.equal(expired[1].text, 'My card number is 5555.');
  assert.equal(memory.getLastHeard(), null);
});

test('expiring heard words removes only the matching query from stored results and heard line', () => {
  const old = {
    source: 'question', query: 'old heard words', queryId: 11,
    found: true, message: '', results: [{ id: 'p1', fileName: 'a.txt', text: 'Passage A' }]
  };
  const newer = {
    source: 'shortcut', query: 'newer spoken words', queryId: 22,
    found: true, message: '', results: [{ id: 'p2', fileName: 'b.txt', text: 'Passage B' }]
  };
  let state = Overlay.applyResult(Overlay.initial(), old, { automatic: true });
  state = Overlay.togglePin(state);
  state = Overlay.applyResult(state, newer, { automatic: true });
  const afterOldExpires = Overlay.clearHeardWords(state, { id: 11, text: 'old heard words' });
  assert.equal(afterOldExpires.pinned, true);
  assert.equal('query' in afterOldExpires.current, false);
  assert.equal(afterOldExpires.current.results[0].id, 'p1');
  assert.equal(afterOldExpires.pending.query, 'newer spoken words');
  assert.equal(afterOldExpires.pending.queryId, 22);
  assert.equal(afterOldExpires.pending.results[0].id, 'p2');

  const afterNewExpires = Overlay.clearHeardWords(afterOldExpires, { id: 22, text: 'newer spoken words' });
  assert.equal('query' in afterNewExpires.pending, false);
  assert.equal(afterNewExpires.pending.results[0].id, 'p2');

  assert.equal(Overlay.matchesHeard({ id: 11 }, 11, 'old heard words'), true);
  assert.equal(Overlay.matchesHeard({ id: 11 }, 22, 'newer spoken words'), false);
  assert.equal(Overlay.matchesHeard({ text: 'old heard words' }, null, 'old heard words'), true);
  assert.equal(Overlay.matchesHeard({ text: 'old heard words' }, null, 'newer spoken words'), false);
});
