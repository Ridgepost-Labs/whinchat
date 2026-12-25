'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { decodeTextBuffer } = require('../src/text-decode');
const { scanFolder } = require('../src/file-index');
const { tempDir } = require('./support/helpers');

function windows1252Buffer(bytesWanted) {
  const line = Buffer.from('café fee is £50 and version 3.5\r\n', 'latin1');
  const parts = [];
  let size = 0;
  while (size < bytesWanted) {
    const room = bytesWanted - size;
    if (room >= line.length) {
      parts.push(line);
      size += line.length;
    } else {
      parts.push(line.subarray(0, room));
      size += room;
    }
  }
  return Buffer.concat(parts);
}

test('large Windows-1252 buffers decode in chunks without corrupting accents or currency', () => {
  for (const size of [1024 * 1024, 20 * 1024 * 1024]) {
    const buffer = windows1252Buffer(size);
    assert.equal(buffer.length, size);
    const decoded = decodeTextBuffer(buffer);
    assert.equal(decoded.encoding, 'windows-1252');
    assert.ok(decoded.text.includes('café fee is £50 and version 3.5'));
    assert.equal(decoded.text.includes('\uFFFD'), false);
    assert.ok(decoded.text.length >= size / 2);
  }
});

test('1 MB and 20 MB Windows-1252 files are indexed, or the 20 MB limit reason says time or memory', async () => {
  const root = tempDir('whinchat-large-1252-');
  try {
    fs.writeFileSync(path.join(root, 'one-mb.txt'), windows1252Buffer(1024 * 1024));
    fs.writeFileSync(path.join(root, 'twenty-mb.txt'), windows1252Buffer(20 * 1024 * 1024));
    const data = await scanFolder(root);
    const indexed = new Set(data.files.map((f) => f.name));
    assert.ok(indexed.has('one-mb.txt'), '1 MB Windows-1252 file should be indexed');
    if (!indexed.has('twenty-mb.txt')) {
      const skipped = data.skipped.find((s) => s.relPath === 'twenty-mb.txt');
      assert.ok(skipped, '20 MB file should be indexed or listed as skipped');
      assert.match(skipped.reason, /(time|memory) limit/i, 'limit reason should name the limit: ' + skipped.reason);
    }
    for (const passage of data.passages) {
      assert.equal(passage.text.includes('\uFFFD'), false);
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
