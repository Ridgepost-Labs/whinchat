'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { noteText } = require('../src/meaning-note');

test('the overlay shows a quiet note when match by meaning is unavailable or off', () => {
  const expected = 'Match by meaning is off, so answers may be missed';
  assert.equal(noteText({ state: 'unavailable', enabled: true }, { matchByMeaning: true }), expected);
  assert.equal(noteText({ state: 'off', enabled: false }, { matchByMeaning: true }), expected);
  assert.equal(noteText({ state: 'building', enabled: true }, { matchByMeaning: true }), '');
  assert.equal(noteText({ state: 'ready', enabled: true }, { matchByMeaning: true }), '');
  assert.equal(noteText({ state: 'ready', enabled: true }, { matchByMeaning: false }), expected);
});

test('the lookup overlay contains the meaning note and renderer hook', () => {
  const root = path.join(__dirname, '..', 'src');
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(root, 'styles.css'), 'utf8');
  const js = fs.readFileSync(path.join(root, 'renderer.js'), 'utf8');
  assert.match(html, /id="meaningNote"/);
  assert.match(html, /src="meaning-note\.js"/);
  assert.match(css, /\.meaning-note\s*\{/);
  assert.match(js, /MeaningNote\.noteText/);
});
