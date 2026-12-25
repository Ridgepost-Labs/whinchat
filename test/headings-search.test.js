'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { scanFolder, SearchEngine } = require('../src/file-index');
const { SemanticIndex } = require('../src/semantic');
const { tempDir } = require('./support/helpers');

function headingClient() {
  return {
    async embed(texts) {
      return {
        model: 'embeddinggemma:latest',
        embeddings: texts.map((text) => (/support hours/i.test(text) ? [1, 0] : [0, 1]))
      };
    }
  };
}

async function makeIndex() {
  const root = tempDir('whinchat-headings-');
  fs.writeFileSync(path.join(root, 'support.md'), '# Support hours\n\nMonday to Friday, nine to five.');
  fs.writeFileSync(path.join(root, 'kestrel-notes.txt'), 'Quarterly numbers are reviewed on Friday.');
  const data = await scanFolder(root);
  const engine = new SearchEngine();
  engine.setIndex(data);
  return { root, data, engine };
}

test('a heading and file name are searchable by keyword while the shown passage stays exact', async () => {
  const { root, engine } = await makeIndex();
  try {
    const support = engine.searchKeyword('What are your support hours?', 3);
    assert.equal(support.found, true);
    assert.equal(support.results[0].fileName, 'support.md');
    assert.equal(support.results[0].locator, 'Support hours');
    assert.equal(support.results[0].text, 'Monday to Friday, nine to five.');

    const byName = engine.searchKeyword('kestrel', 3);
    assert.equal(byName.found, true);
    assert.equal(byName.results[0].fileName, 'kestrel-notes.txt');
    assert.equal(byName.results[0].text, 'Quarterly numbers are reviewed on Friday.');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('heading and file name are included in the meaning index without altering passage text', async () => {
  const { root, data, engine } = await makeIndex();
  try {
    const semantic = new SemanticIndex(engine, { client: headingClient() });
    engine.setSemantic(semantic);
    semantic.setIndexData(data);
    assert.equal(await semantic.ensureVectors(4000), true);
    const result = await engine.search('What are your support hours?', 3);
    assert.equal(result.found, true);
    assert.equal(result.results[0].fileName, 'support.md');
    assert.equal(result.results[0].locator, 'Support hours');
    assert.equal(result.results[0].text, 'Monday to Friday, nine to five.');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
