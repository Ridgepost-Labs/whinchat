'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { scanFolder, SearchEngine } = require('../src/file-index');
const { SemanticIndex } = require('../src/semantic');
const { tempDir, wait, waitFor } = require('./support/helpers');

function makeData(count = 20) {
  const passages = [];
  for (let i = 0; i < count; i++) {
    passages.push({
      id: 'p' + i,
      fileId: 'f' + i,
      fileName: 'file' + i + '.txt',
      relPath: 'file' + i + '.txt',
      locator: 'Document',
      heading: null,
      page: null,
      text: i === 0 ? 'targetword first passage' : `ordinary passage ${i}`,
      wordCount: 3
    });
  }
  return { root: 'test-root', files: [], skipped: [], passages, fileCount: count, passageCount: count, skippedCount: 0 };
}

function makeClient(control = {}) {
  const inputs = [];
  let batch = 0;
  return {
    inputs,
    async embed(texts) {
      inputs.push(texts.slice());
      if (texts.length === 1 && /targetquestion/i.test(texts[0])) {
        return { model: 'embeddinggemma:latest', embeddings: [[1, 0]] };
      }
      if (texts.length === 1 && control.onQuery) control.onQuery(texts[0]);
      if (control.pendingBatch && batch === 1) {
        batch++;
        await control.pendingBatch;
      } else {
        batch++;
      }
      return {
        model: 'embeddinggemma:latest',
        embeddings: texts.map((t) => (/targetword/i.test(t) ? [1, 0] : [0, 1]))
      };
    }
  };
}

test('rescanning only reads new and changed files and reuses unchanged passages', async () => {
  const root = tempDir('whinchat-incremental-scan-');
  try {
    fs.writeFileSync(path.join(root, 'alpha.txt'), 'Alpha original text about warranty.');
    fs.writeFileSync(path.join(root, 'beta.txt'), 'Beta stays the same about returns.');
    const first = await scanFolder(root);
    assert.equal(first.readCount, 2);
    await wait(20);
    fs.writeFileSync(path.join(root, 'alpha.txt'), 'Alpha changed text about shipping and warranty updates.');
    const second = await scanFolder(root, { previous: first });
    assert.equal(second.readCount, 1, 'only the changed file should be read');
    assert.equal(second.reusedCount, 1, 'the unchanged file should be reused');
    const alpha = second.passages.find((p) => p.fileName === 'alpha.txt');
    const beta = second.passages.find((p) => p.fileName === 'beta.txt');
    assert.match(alpha.text, /changed text/);
    assert.match(beta.text, /Beta stays the same/);
    assert.equal(beta.id, first.passages.find((p) => p.fileName === 'beta.txt').id);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('meaning index keeps unchanged vectors, reports progress, and builds only changed passages', async () => {
  const data = makeData(20);
  const client = makeClient();
  const engine = new SearchEngine();
  engine.setIndex(data);
  const semantic = new SemanticIndex(engine, { client });
  engine.setSemantic(semantic);
  const statuses = [];
  semantic.on('status', (s) => statuses.push(s));
  semantic.setIndexData(data);
  assert.equal(await semantic.ensureVectors(4000), true);
  assert.ok(statuses.some((s) => s.state === 'building' && s.detail === 'Match by meaning: 16 of 20'), 'progress should be shown during build');
  assert.equal(client.inputs.length, 2);
  assert.equal(statuses[statuses.length - 1].state, 'ready');

  const changed = makeData(20);
  changed.passages[5].text = 'changed passage five about targetword';
  const before = client.inputs.length;
  semantic.setIndexData(changed);
  assert.equal(await semantic.ensureVectors(4000), true);
  const newCalls = client.inputs.slice(before);
  assert.equal(newCalls.length, 1, 'only changed passage should be embedded');
  assert.equal(newCalls[0].length, 1);
  assert.match(newCalls[0][0], /changed passage five/);
});

test('a search during a build uses finished vectors and goes before later batches', async () => {
  const data = makeData(20);
  let releaseBatch;
  const pendingBatch = new Promise((resolve) => { releaseBatch = resolve; });
  const client = makeClient({ pendingBatch });
  const engine = new SearchEngine();
  engine.setIndex(data);
  const semantic = new SemanticIndex(engine, { client });
  engine.setSemantic(semantic);

  let searchPromise = null;
  let order = [];
  semantic.on('status', (s) => {
    if (s.detail === 'Match by meaning: 16 of 20' && !searchPromise) {
      order.push('progress16');
      searchPromise = engine.search('targetquestion', 3).then((r) => { order.push('searchDone'); return r; });
    }
  });
  semantic.setIndexData(data);
  await waitFor(() => Boolean(searchPromise), 1000, 5);
  const result = await Promise.race([searchPromise, wait(250).then(() => null)]);
  assert.ok(result, 'partial search should finish without waiting for the full build');
  assert.equal(result.found, true);
  assert.equal(result.results[0].fileName, 'file0.txt');
  assert.equal(order[0], 'progress16');
  assert.deepEqual(order, ['progress16', 'searchDone']);
  releaseBatch();
  await semantic.ensureVectors(4000);
});
