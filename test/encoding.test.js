'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { scanFolder } = require('../src/file-index');
const { FIXTURES, tempDir } = require('./support/helpers');

test('Windows-1252 and UTF-16 BOM text files are read exactly with accents and currency signs', async () => {
  const data = await scanFolder(FIXTURES);
  const byName = Object.fromEntries(data.files.map((f) => [f.name, f]));

  assert.ok(byName['windows1252-notes.txt'], 'Windows-1252 file should be indexed');
  const cp = data.passages.filter((p) => p.fileName === 'windows1252-notes.txt').map((p) => p.text).join('\n');
  assert.match(cp, /Harborlight Café Notes/);
  assert.match(cp, /The café fee is £50 per table booking\./);
  assert.match(cp, /The “early bird” menu/);
  assert.match(cp, /counter — we do not add/);
  assert.equal(cp.includes('\uFFFD'), false);

  assert.ok(byName['utf16-bulletin.txt'], 'UTF-16 file should be indexed');
  const utf = data.passages.filter((p) => p.fileName === 'utf16-bulletin.txt').map((p) => p.text).join('\n');
  assert.match(utf, /The winter schedule begins on the first Monday of December\./);
  assert.match(utf, /The winter open house takes place on the second Saturday of January\./);
  assert.equal(utf.includes('\uFFFD'), false);
});

test('unclear text encodings are skipped with a reason and never shown with replacement characters', async () => {
  const root = tempDir('whinchat-encoding-');
  try {
    // Invalid UTF-8 and undefined Windows-1252 bytes (0x81, 0x8D, 0x8F), with no NUL bytes.
    fs.writeFileSync(path.join(root, 'unknown.txt'), Buffer.from([0x48, 0x69, 0x20, 0x81, 0x8D, 0x8F, 0x20, 0x74, 0x68, 0x65, 0x72, 0x65]));
    fs.writeFileSync(path.join(root, 'good.txt'), 'Clearly UTF-8 café text.');
    const data = await scanFolder(root);
    assert.equal(data.files.some((f) => f.name === 'unknown.txt'), false);
    const skipped = data.skipped.find((s) => s.relPath === 'unknown.txt');
    assert.ok(skipped);
    assert.equal(skipped.reason, 'unknown text encoding');
    for (const p of data.passages) assert.equal(p.text.includes('\uFFFD'), false);
    assert.ok(data.passages.some((p) => p.text.includes('Clearly UTF-8 café text.')));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
