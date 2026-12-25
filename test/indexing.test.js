'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const mammoth = require('mammoth');
const { scanFolder, SearchEngine, IndexManager, readWithWorker, MAX_FILE_BYTES } = require('../src/file-index');
const { inspectZip } = require('../src/zip-guard');
const { extractDocx } = require('../src/extract-docx');
const { decodeTextBuffer } = require('../src/text-decode');
const { resolveIndexedOpenPath, isWithin } = require('../src/open-guard');
const { FIXTURES, norm, tempDir, waitFor } = require('./support/helpers');

function rawPdfText(buffer) {
  const source = buffer.toString('latin1');
  const out = [];
  const re = /\(((?:\\.|[^\\)])*)\)\s*Tj/g;
  let match;
  while ((match = re.exec(source)) !== null) {
    out.push(match[1].replace(/\\([()\\])/g, '$1'));
  }
  return out.join(' ');
}

async function sourceText(file) {
  const full = path.join(FIXTURES, file.relPath);
  const ext = path.extname(full).toLowerCase();
  if (ext === '.txt' || ext === '.md') return decodeTextBuffer(fs.readFileSync(full)).text;
  if (ext === '.docx') {
    const result = await mammoth.convertToHtml({ path: full });
    return result.value.replace(/<[^>]+>/g, ' ').replace(/\[\d+\]/g, ' ').replace(/↑/g, ' ');
  }
  if (ext === '.pdf') return rawPdfText(fs.readFileSync(full));
  return '';
}

test('the made-up test folder contains 18 files and all four types', () => {
  const names = fs.readdirSync(FIXTURES);
  assert.equal(names.length, 18);
  const exts = new Set(names.map((n) => path.extname(n).toLowerCase()));
  for (const ext of ['.txt', '.md', '.docx', '.pdf']) assert.ok(exts.has(ext));
});

test('folder scan indexes text files and lists damaged and scanned files with reasons', async () => {
  const data = await scanFolder(FIXTURES);
  assert.equal(data.fileCount, 16);
  assert.equal(data.skippedCount, 2);
  const reasons = Object.fromEntries(data.skipped.map((s) => [s.relPath, s.reason]));
  assert.equal(reasons['damaged.docx'], 'damaged or unreadable document');
  assert.equal(reasons['scanned-invoice.pdf'], 'scanned PDF (no text)');
  assert.ok(data.passageCount >= 10);
  for (const p of data.passages) assert.ok(p.wordCount <= 150, p.fileName + ' passage too long');
});

test('every passage matches its source file word for word ignoring line breaks and spacing', async () => {
  const data = await scanFolder(FIXTURES);
  const cache = new Map();
  for (const passage of data.passages) {
    if (!cache.has(passage.relPath)) cache.set(passage.relPath, norm(await sourceText(passage)));
    const source = cache.get(passage.relPath);
    assert.ok(source.includes(norm(passage.text)), `Passage not found in ${passage.relPath}`);
  }
  const engine = new SearchEngine();
  engine.setIndex(data);
  const result = engine.searchKeyword('How do I repair a torn sail?', 3);
  assert.equal(result.found, true);
  for (const shown of result.results) {
    const source = norm(await sourceText({ relPath: shown.relPath }));
    assert.ok(source.includes(norm(shown.text)), 'Shown result does not match its file.');
  }
});

test('headings and PDF pages are preserved as locators', async () => {
  const data = await scanFolder(FIXTURES);
  const addendum = data.passages.find((p) => p.fileName === 'warranty-addendum.docx');
  assert.equal(addendum.locator, 'Extended Warranty Addendum');
  const repairPages = data.passages.filter((p) => p.fileName === 'repair-guide.pdf').map((p) => p.locator);
  assert.deepEqual(repairPages, ['Page 1', 'Page 2']);
});

test('HTML and script text from a file stays literal plain text', async () => {
  const data = await scanFolder(FIXTURES);
  const snippet = data.passages.find((p) => p.fileName === 'website-snippet.txt');
  assert.ok(snippet);
  assert.ok(snippet.text.includes('<script>alert("demo script should never run")'));
  assert.ok(snippet.text.includes('onerror="alert(1)"'));
});

test('DOCX extraction reads both good files and rejects a damaged archive', async () => {
  const good = await extractDocx(fs.readFileSync(path.join(FIXTURES, 'dealer-terms.docx')));
  assert.ok(norm(good.map((p) => p.text).join(' ')).includes('thirty-five percent'));
  await assert.rejects(() => extractDocx(fs.readFileSync(path.join(FIXTURES, 'damaged.docx'))), (err) => err.code === 'DOCX_DAMAGED');
});

test('ZIP guard rejects high-ratio or oversized DOCX archive metadata before extraction', () => {
  const name = Buffer.from('word/document.xml');
  const cd = Buffer.alloc(46);
  cd.writeUInt32LE(0x02014b50, 0);
  cd.writeUInt32LE(100, 20);
  cd.writeUInt32LE(200 * 1024 * 1024, 24);
  cd.writeUInt16LE(name.length, 28);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(cd.length + name.length, 12);
  eocd.writeUInt32LE(0, 16);
  const archive = Buffer.concat([cd, name, eocd]);
  assert.equal(inspectZip(archive).reason, 'zip_bomb');
});

test('scanner skips unsupported files, oversized files and junctions without following them', async () => {
  const root = tempDir('whinchat-scan-');
  const outside = tempDir('whinchat-outside-');
  fs.writeFileSync(path.join(outside, 'outside.txt'), 'outside secret');
  fs.writeFileSync(path.join(root, 'small.txt'), 'A small valid file about kites.');
  fs.writeFileSync(path.join(root, 'picture.png'), Buffer.from([1, 2, 3]));
  fs.writeFileSync(path.join(root, 'huge.txt'), Buffer.alloc(MAX_FILE_BYTES + 1, 97));
  let linked = false;
  try {
    fs.symlinkSync(outside, path.join(root, 'link'), 'junction');
    linked = true;
  } catch {
    // Some Windows policy configurations disallow creating junctions; the skip code is still exercised by the main fixture scan.
  }
  try {
    const data = await scanFolder(root);
    const reasons = Object.fromEntries(data.skipped.map((s) => [s.relPath, s.reason]));
    assert.equal(reasons['picture.png'], 'unsupported file type');
    assert.equal(reasons['huge.txt'], 'too large (over 25 MB)');
    if (linked) assert.equal(reasons['link'], 'link or junction (not followed)');
    assert.equal(data.files.some((f) => f.relPath.includes('outside')), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
});

test('separate file reader enforces its timeout and kills the worker', async () => {
  const file = path.join(FIXTURES, 'warranty-policy.txt');
  const result = await readWithWorker(file, 0);
  assert.equal(result.ok, false);
  assert.equal(result.code, 'timeout');
});

test('only indexed regular files inside the chosen folder can be opened', async () => {
  const root = tempDir('whinchat-open-');
  const outside = tempDir('whinchat-open-outside-');
  const insideFile = path.join(root, 'inside.txt');
  const outsideFile = path.join(outside, 'outside.txt');
  fs.writeFileSync(insideFile, 'inside');
  fs.writeFileSync(outsideFile, 'outside');
  const files = [
    { id: 'inside', relPath: 'inside.txt' },
    { id: 'escape', relPath: '../outside.txt' },
    { id: 'absolute', relPath: outsideFile }
  ];
  let linked = false;
  try {
    fs.symlinkSync(outside, path.join(root, 'link'), 'junction');
    linked = true;
    files.push({ id: 'junction', relPath: 'link/outside.txt' });
  } catch { /* optional on restricted Windows policy */ }
  const engine = new SearchEngine();
  engine.setIndex({ root, files, passages: [] });
  assert.equal(await resolveIndexedOpenPath(engine, 'inside'), fs.realpathSync.native(insideFile));
  assert.equal(await resolveIndexedOpenPath(engine, 'escape'), null);
  assert.equal(await resolveIndexedOpenPath(engine, 'absolute'), null);
  assert.equal(await resolveIndexedOpenPath(engine, 'missing'), null);
  if (linked) assert.equal(await resolveIndexedOpenPath(engine, 'junction'), null);
  assert.equal(isWithin(root, outsideFile), false);
  fs.rmSync(root, { recursive: true, force: true });
  fs.rmSync(outside, { recursive: true, force: true });
});

test('index manager notices added and deleted files in the chosen folder', async () => {
  const root = tempDir('whinchat-watch-');
  fs.writeFileSync(path.join(root, 'first.txt'), 'First file about harbor lights and kite sails.');
  const engine = new SearchEngine();
  const manager = new IndexManager(engine);
  try {
    await manager.setFolder(root);
    assert.equal(engine.snapshot().fileCount, 1);
    fs.writeFileSync(path.join(root, 'second.txt'), 'Second file about warranty and returns.');
    await waitFor(() => engine.snapshot().fileCount === 2, 8000, 200);
    fs.unlinkSync(path.join(root, 'second.txt'));
    await waitFor(() => engine.snapshot().fileCount === 1, 8000, 200);
  } finally {
    manager.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
