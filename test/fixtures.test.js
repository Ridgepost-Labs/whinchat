'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { FIXTURES, norm } = require('./support/helpers');
const questions = require('./benchmark-questions');

test('fixture set has the original 12 files plus six longer files', () => {
  const names = fs.readdirSync(FIXTURES);
  assert.equal(names.length, 18);
  for (const name of [
    '3-page-wrapped-guide.pdf',
    'price-list-60-lines.pdf',
    'dealer-handbook.docx',
    'long-field-manual.md',
    'windows1252-notes.txt',
    'utf16-bulletin.txt'
  ]) assert.ok(names.includes(name), name);
});

test('long fixture shapes match the requested sizes', () => {
  const pricePdf = fs.readFileSync(path.join(FIXTURES, 'price-list-60-lines.pdf')).toString('latin1');
  const priceLines = pricePdf.match(/\)\s*Tj/g) || [];
  assert.equal(priceLines.length, 60);
  assert.ok(pricePdf.includes('Kite model K7 costs 275 dollars each'));
  assert.ok(pricePdf.includes('Kite model K45 costs 450 dollars each'));

  const guidePdf = fs.readFileSync(path.join(FIXTURES, '3-page-wrapped-guide.pdf')).toString('latin1');
  const pageCount = (guidePdf.match(/\/Type \/Page\b/g) || []).length;
  assert.equal(pageCount, 3);

  const cp = fs.readFileSync(path.join(FIXTURES, 'windows1252-notes.txt'));
  assert.ok(cp.includes(0xE9));
  assert.ok(cp.includes(0xA3));
  assert.equal(cp.includes(Buffer.from('Ã©', 'utf8')), false);

  const utf = fs.readFileSync(path.join(FIXTURES, 'utf16-bulletin.txt'));
  assert.equal(utf[0], 0xFF);
  assert.equal(utf[1], 0xFE);
});

test('the frozen benchmark has 40 questions in the required groups', () => {
  assert.equal(questions.length, 40);
  const counts = {};
  for (const q of questions) counts[q.type] = (counts[q.type] || 0) + 1;
  assert.deepEqual(counts, { same: 12, different: 4, none: 14, new: 10 });
  assert.equal(norm(questions[0].question), 'How many days does the warranty policy give from delivery?');
  assert.equal(questions[20].question, 'What does model K7 cost?');
  assert.equal(questions[30].question, 'What is the warranty on your boats?');
  assert.equal(questions[39].question, 'How many models are in the museum?');
});
