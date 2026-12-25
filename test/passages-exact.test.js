'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildPassages } = require('../src/passages');

function wordList(text) {
  return String(text || '').trim().split(/\s+/).filter(Boolean);
}

function norm(text) {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

test('long paragraphs keep prices, decimals, abbreviations and web addresses intact', () => {
  const sentence = 'The price is $2.50 for version 3.5 at e.g. www.example.com and the warranty lasts thirty days.';
  const words = [];
  while (wordList(words.join(' ')).length < 220) words.push(sentence);
  const source = words.join(' ');
  const passages = buildPassages([{ text: source, heading: 'Long paragraph', page: null }]);
  assert.ok(passages.length >= 2);
  const normalizedSource = norm(source);
  let combined = '';
  for (const p of passages) {
    assert.ok(p.wordCount <= 150, 'passage exceeded 150 words');
    assert.ok(normalizedSource.includes(norm(p.text)), 'passage is not an exact source substring: ' + p.text.slice(0, 80));
    combined += (combined ? ' ' : '') + norm(p.text);
  }
  assert.equal(combined, normalizedSource);
  for (const token of ['$2.50', 'version 3.5', 'e.g.', 'www.example.com']) {
    assert.ok(combined.includes(token), token + ' was changed');
  }
  assert.equal(combined.includes('$2. 50'), false);
  assert.equal(combined.includes('version 3. 5'), false);
  assert.equal(combined.includes('e. g.'), false);
  assert.equal(combined.includes('www. example. com'), false);
});
