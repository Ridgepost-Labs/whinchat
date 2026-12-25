'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Overlay = require('../src/overlay-state');

const heardResult = {
  source: 'question',
  query: 'What is the warranty period?',
  found: true,
  message: '',
  results: [{ id: 'p1', fileName: 'warranty.txt', text: 'Exact passage text', locator: 'Document' }]
};

test('expiring heard words keeps unpinned and pinned passages and removes only heard query text', () => {
  const unpinned = Overlay.applyResult(Overlay.initial(), heardResult, { automatic: true });
  const afterUnpinned = Overlay.clearHeardWords(unpinned);
  assert.ok(afterUnpinned.current, 'passages must stay after heard words expire');
  assert.deepEqual(afterUnpinned.current.results, heardResult.results);
  assert.equal('query' in afterUnpinned.current, false);
  assert.equal(afterUnpinned.current.source, 'question');

  const pinned = Overlay.togglePin(unpinned);
  const afterPinned = Overlay.clearHeardWords(pinned);
  assert.equal(afterPinned.pinned, true);
  assert.equal(afterPinned.current.results[0], heardResult.results[0]);
  assert.equal('query' in afterPinned.current, false);
  assert.deepEqual(Overlay.togglePin(afterPinned).current.results, heardResult.results);
});

test('pending heard words lose their query but keep passages and typed searches are untouched', () => {
  const pinned = Overlay.togglePin(Overlay.applyResult(Overlay.initial(), heardResult, { automatic: true }));
  const pending = Overlay.applyResult(pinned, heardResult, { automatic: true });
  const after = Overlay.clearHeardWords(pending);
  assert.equal(after.pinned, true);
  assert.equal(after.pending.results[0], heardResult.results[0]);
  assert.equal('query' in after.pending, false);

  const manual = {
    source: 'manual', query: 'dealer terms', found: true, message: '',
    results: [{ id: 'p2', fileName: 'manual.txt', text: 'Typed passage' }]
  };
  const typedState = Overlay.applyResult(Overlay.initial(), manual, { automatic: false });
  assert.equal(Overlay.clearHeardWords(typedState), typedState);
  assert.equal(Overlay.clearHeardWords(typedState).current.query, 'dealer terms');
});

test('the overlay timer event clears heard words without clearing the passage result', () => {
  const renderer = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer.js'), 'utf8');
  assert.match(renderer, /event\.type === 'heard-clear'\) clearHeardWords\(event\)/);
  assert.match(renderer, /function clearHeardWords\(piece\)[\s\S]*Overlay\.clearHeardWords\(overlay, piece\)/);
});
