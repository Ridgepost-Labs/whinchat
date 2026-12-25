'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { scanFolder, SearchEngine } = require('../src/file-index');
const { buildPassages } = require('../src/passages');
const { FIXTURES, tempDir, norm } = require('./support/helpers');
const { buildSimpleDocx } = require('./support/docx-build');

function wordList(text) {
  return String(text || '').trim().split(/\s+/).filter(Boolean);
}

function pdfText(buffer) {
  const source = buffer.toString('latin1');
  const lines = [];
  const re = /\(((?:\\.|[^\\)])*)\)\s*Tj/g;
  let match;
  while ((match = re.exec(source)) !== null) lines.push(match[1].replace(/\\([()\\])/g, '$1'));
  return lines.join('\n');
}

function assertAllWordsInOrder(sourceText, passages, label) {
  for (const p of passages) assert.ok(p.wordCount <= 150, `${label}: passage has ${p.wordCount} words`);
  const sourceWords = wordList(sourceText);
  const passageWords = wordList(passages.map((p) => p.text).join('\n'));
  assert.deepEqual(passageWords, sourceWords, `${label}: words were lost, added, or reordered`);
}

function assertLinesWhole(lines, passages, label) {
  const fullTexts = passages.map((p) => norm(p.text));
  for (const line of lines.map(norm).filter(Boolean)) {
    const holders = fullTexts.filter((text) => text.includes(line));
    assert.equal(holders.length, 1, `${label}: line not kept whole: ${line.slice(0, 60)}`);
  }
}

test('45-line style price list PDF keeps every line and K7 is not answered by K45', async () => {
  const file = path.join(FIXTURES, 'price-list-60-lines.pdf');
  const sourceLines = pdfText(fs.readFileSync(file)).split('\n');
  const data = await scanFolder(FIXTURES);
  const passages = data.passages.filter((p) => p.fileName === 'price-list-60-lines.pdf');
  assertAllWordsInOrder(sourceLines.join('\n'), passages, '60-line PDF');
  assertLinesWhole(sourceLines, passages, '60-line PDF');
  const engine = new SearchEngine();
  engine.setIndex(data);
  const result = engine.searchKeyword('What does model K7 cost?', 3);
  assert.equal(result.found, true);
  assert.equal(result.results[0].fileName, 'price-list-60-lines.pdf');
  assert.match(result.results[0].text, /model K7/);
  assert.doesNotMatch(result.results[0].text, /model K45/);
});

test('three-page wrapped PDF keeps every line from every page and caps passages at 150 words', async () => {
  const file = path.join(FIXTURES, '3-page-wrapped-guide.pdf');
  const sourceLines = pdfText(fs.readFileSync(file)).split('\n');
  const data = await scanFolder(FIXTURES);
  const passages = data.passages.filter((p) => p.fileName === '3-page-wrapped-guide.pdf');
  assertAllWordsInOrder(sourceLines.join('\n'), passages, '3-page wrapped PDF');
  assertLinesWhole(sourceLines, passages, '3-page wrapped PDF');
  assert.equal(new Set(passages.map((p) => p.page)).size, 3);
});

test('wrapped paragraphs and punctuation-free lists in txt and md keep every word in order', async () => {
  const root = tempDir('whinchat-wrapped-');
  try {
    const wrapped = [];
    for (let i = 0; i < 36; i++) wrapped.push(`Wrapped line ${i} carries part of one long paragraph with no stop`);
    fs.writeFileSync(path.join(root, 'wrapped.txt'), wrapped.join('\n'));

    const items = [];
    for (let i = 1; i <= 32; i++) items.push(`- list item ${i} includes a whole phrase with no full stop`);
    fs.writeFileSync(path.join(root, 'items.md'), '# Many items\n\n' + items.join('\n'));

    const data = await scanFolder(root);
    const txt = data.passages.filter((p) => p.fileName === 'wrapped.txt');
    assertAllWordsInOrder(wrapped.join('\n'), txt, 'wrapped txt');
    assertLinesWhole(wrapped, txt, 'wrapped txt');

    const md = data.passages.filter((p) => p.fileName === 'items.md');
    assertAllWordsInOrder(items.join('\n'), md, 'md list');
    assertLinesWhole(items, md, 'md list');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a long DOCX paragraph with no punctuation keeps every word and stays within 150 words', async () => {
  const root = tempDir('whinchat-docx-long-');
  try {
    const lines = [];
    for (let i = 0; i < 34; i++) lines.push(`Docx wrapped line ${i} carries text without a final stop`);
    fs.writeFileSync(path.join(root, 'long.docx'), buildSimpleDocx([lines.join('\n')]));
    const data = await scanFolder(root);
    const passages = data.passages.filter((p) => p.fileName === 'long.docx');
    assertAllWordsInOrder(lines.join('\n'), passages, 'long docx');
    assertLinesWhole(lines, passages, 'long docx');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a table-like block over 150 words is split between rows, never inside a row', () => {
  const rows = [];
  for (let i = 1; i <= 30; i++) rows.push(`Region ${i} delivery charge ${i * 5} dollars each`);
  const passages = buildPassages([{ text: rows.join('\n'), heading: 'Charges', page: null }]);
  assertAllWordsInOrder(rows.join('\n'), passages, 'table block');
  assertLinesWhole(rows, passages, 'table block');
  for (const p of passages) assert.equal(p.locator, 'Charges');
});

test('a single punctuation-free line over 150 words is split without losing words', () => {
  const words = [];
  for (let i = 0; i < 245; i++) words.push(`word${i}`);
  const passages = buildPassages([{ text: words.join(' '), heading: 'One line', page: null }]);
  assertAllWordsInOrder(words.join(' '), passages, 'one long line');
  for (const p of passages) assert.ok(p.wordCount <= 150);
});
