'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Overlay = require('../src/overlay-state');

const first = { found: true, message: '', results: [{ fileName: 'first.txt', text: 'First passage' }], query: 'First question?', source: 'question' };
const second = { found: true, message: '', results: [{ fileName: 'second.txt', text: 'Second passage' }], query: 'Second question?', source: 'question' };

test('a new automatic result replaces the shown result when not pinned', () => {
  let state = Overlay.initial();
  state = Overlay.applyResult(state, first, { automatic: true });
  state = Overlay.applyResult(state, second, { automatic: true });
  assert.equal(state.current, second);
  assert.equal(state.pending, null);
  assert.equal(state.pinned, false);
});

test('while pinned, a new automatic result is held and the shown result does not move', () => {
  let state = Overlay.initial();
  state = Overlay.applyResult(state, first, { automatic: true });
  state = Overlay.togglePin(state);
  assert.equal(state.pinned, true);
  state = Overlay.applyResult(state, second, { automatic: true });
  assert.equal(state.current, first);
  assert.equal(state.pending, second);
  const beforeUnpin = state.current;
  state = Overlay.togglePin(state);
  assert.equal(state.pinned, false);
  assert.equal(state.current, second);
  assert.equal(state.pending, null);
  assert.notEqual(beforeUnpin, second);
});

test('an explicit typed search may replace a pinned result, and clear removes words', () => {
  let state = Overlay.initial();
  state = Overlay.applyResult(state, first, { automatic: true });
  state = Overlay.togglePin(state);
  state = Overlay.applyResult(state, second, { automatic: false });
  assert.equal(state.current, second);
  assert.equal(state.pinned, true);
  const cleared = Overlay.clear(state);
  assert.equal(cleared.current, null);
  assert.equal(cleared.pending, null);
  assert.equal(cleared.pinned, true);
});
