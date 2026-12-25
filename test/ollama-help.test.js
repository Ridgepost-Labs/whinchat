'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const { SemanticIndex } = require('../src/semantic');

function assertPlainSteps(text) {
  assert.match(text, /Match by meaning is optional/);
  assert.match(text, /Install Ollama from ollama\.com/);
  assert.match(text, /ollama pull embeddinggemma/);
  assert.match(text, /Keyword search/);
}

test('Settings shows the optional two-step Ollama help', () => {
  const html = fs.readFileSync(path.join(ROOT, 'src', 'index.html'), 'utf8');
  const renderer = fs.readFileSync(path.join(ROOT, 'src', 'renderer.js'), 'utf8');
  const hint = (html.match(/<p class="hint">([^<]*Ollama[^<]*)<\/p>/) || [])[1] || '';
  assertPlainSteps(hint);
  assertPlainSteps(renderer);
});

test('missing Ollama status gives the optional two-step help', async () => {
  const client = { embed: async () => { throw Object.assign(new Error('network'), { code: 'NETWORK' }); } };
  const semantic = new SemanticIndex({}, { client });
  semantic.setIndexData({ root: 'test', passages: [{ text: 'Kite text', fileName: 'a.txt', heading: '' }] });
  await semantic.ensureVectors(500);
  const status = semantic.getStatus();
  assert.equal(status.state, 'unavailable');
  assertPlainSteps(status.detail);
});
