'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { tokenize, BM25Index } = require('../src/bm25');

function oneTerm(text) {
  const terms = tokenize(text);
  assert.equal(terms.length, 1, 'Expected one token for ' + text + ', got ' + JSON.stringify(terms));
  return terms[0];
}

test('common word endings map to the same search term', () => {
  assert.equal(oneTerm('price'), oneTerm('prices'));
  assert.equal(oneTerm('service'), oneTerm('services'));
  assert.equal(oneTerm('include'), oneTerm('included'));
  assert.equal(oneTerm('ship'), oneTerm('shipping'));
});

test('accented letters and their plain spelling match', () => {
  assert.deepEqual(tokenize('Café résumé naïve piñata'), tokenize('cafe resume naive pinata'));
  assert.deepEqual(tokenize('CAFÉ'), tokenize('cafe'));
});

test('single digits such as tier 3 are kept as search terms', () => {
  const terms = tokenize('tier 3');
  assert.ok(terms.includes('tier'));
  assert.ok(terms.includes('3'));
  assert.equal(tokenize('a b c').length, 0);
});

test('keyword search matches the word forms and accented source text', () => {
  const idx = new BM25Index([
    'Shipping is included in the service price for tier 3.',
    'The café serves piñata rentals.'
  ]);
  const match = idx.search('ship include services prices tier 3', 5)
    .find((item) => item.passageIndex === 0);
  assert.ok(match, 'Expected the first passage to match.');
  assert.equal(match.coverage, 1);
  const accent = idx.search('cafe pinata', 5).find((item) => item.passageIndex === 1);
  assert.ok(accent, 'Expected the accented passage to match plain spelling.');
  assert.equal(accent.coverage, 1);
});
