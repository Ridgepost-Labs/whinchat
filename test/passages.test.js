'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildPassages, splitLongText, parseTextBlocks, wordCount } = require('../src/passages');
const { norm } = require('./support/helpers');

test('long text splits into passages within the 150-word ceiling without changing words', () => {
  const sentences = [];
  for (let i = 0; i < 30; i++) {
    sentences.push(`Sentence number ${i} explains a different part of the Harborlight kite care routine in plain words.`);
  }
  const source = sentences.join(' ');
  const parts = splitLongText(source);
  assert.ok(parts.length >= 2);
  for (const part of parts) assert.ok(wordCount(part) <= 150);
  assert.equal(norm(parts.join(' ')), norm(source));
});

test('passage builder flushes at heading breaks and keeps the nearest heading', () => {
  const blocks = [
    { text: 'First paragraph under returns.', heading: 'Returns', page: null },
    { text: 'Second paragraph about refunds.', heading: 'Returns', page: null },
    { text: 'A paragraph under shipping.', heading: 'Shipping', page: null }
  ];
  const passages = buildPassages(blocks);
  assert.equal(passages.length, 2);
  assert.equal(passages[0].locator, 'Returns');
  assert.equal(norm(passages[0].text), 'First paragraph under returns. Second paragraph about refunds.');
  assert.equal(passages[1].locator, 'Shipping');
});

test('PDF-style blocks keep page locators and do not merge across pages', () => {
  const blocks = [
    { text: 'Page one text.', heading: null, page: 1 },
    { text: 'Page two text.', heading: null, page: 2 }
  ];
  const passages = buildPassages(blocks);
  assert.equal(passages.length, 2);
  assert.equal(passages[0].locator, 'Page 1');
  assert.equal(passages[1].locator, 'Page 2');
});

test('markdown headings become locators and are not treated as passage text', () => {
  const blocks = parseTextBlocks('# Refund timing\n\nApproved refunds take ten days.\n\n## Returns\n\nUnused kites may be returned.', true);
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0].heading, 'Refund timing');
  assert.equal(blocks[1].heading, 'Returns');
});

test('a very long paragraph is split at a word boundary without losing words', () => {
  const paragraph = Array.from({ length: 190 }, (_, i) => `word${i}`).join(' ');
  const passages = buildPassages([{ text: paragraph, heading: 'Long', page: null }]);
  assert.ok(passages.length >= 2);
  for (const p of passages) assert.ok(p.wordCount <= 150);
  assert.equal(norm(passages.map((p) => p.text).join(' ')), norm(paragraph));
});
