'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { scanFolder } = require('../src/file-index');
const { extractPdf } = require('../src/extract-pdf');

test('a password-protected PDF is reported as password protected, not damaged', async () => {
  const source = path.join(__dirname, 'support', 'password-protected.pdf');
  await assert.rejects(
    () => extractPdf(fs.readFileSync(source)),
    (err) => err && err.code === 'PDF_PASSWORD'
  );

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whinchat-pdf-password-'));
  try {
    fs.copyFileSync(source, path.join(dir, 'locked.pdf'));
    fs.writeFileSync(path.join(dir, 'broken.pdf'), 'not a real pdf file');
    const data = await scanFolder(dir);
    const reasons = Object.fromEntries(data.skipped.map((item) => [item.relPath, item.reason]));
    assert.equal(reasons['locked.pdf'], 'password protected');
    assert.equal(reasons['broken.pdf'], 'damaged or unreadable document');
    assert.equal(data.fileCount, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
