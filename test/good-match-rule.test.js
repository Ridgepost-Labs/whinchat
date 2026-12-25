'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { SearchEngine } = require('../src/file-index');
const { SemanticIndex } = require('../src/semantic');

function dataFor(text) {
  return {
    root: 'test-root', files: [], skipped: [],
    passages: [{
      id: 'p1', fileId: 'f1', fileName: 'price-list.pdf', relPath: 'price-list.pdf',
      locator: 'Document', heading: null, page: null, text, wordCount: 6
    }],
    fileCount: 1, passageCount: 1, skippedCount: 0
  };
}

async function searchWithCos(text, query, cos) {
  const client = {
    async embed(texts) {
      if (texts.length === 1 && /^task: search result/.test(texts[0])) {
        return { model: 'embeddinggemma:latest', embeddings: [[1, 0]] };
      }
      const y = Math.sqrt(Math.max(0, 1 - cos * cos));
      return { model: 'embeddinggemma:latest', embeddings: texts.map(() => [cos, y]) };
    }
  };
  const data = dataFor(text);
  const engine = new SearchEngine();
  engine.setIndex(data);
  const semantic = new SemanticIndex(engine, { client });
  engine.setSemantic(semantic);
  semantic.setIndexData(data);
  assert.equal(await semantic.ensureVectors(2000), true);
  return engine.search(query, 3);
}

test('with meaning, good needs 0.55 plus half the main words, or 0.65 by itself', async () => {
  const weakWords = await searchWithCos('Kite prices are listed here.', 'How much is a kite lesson?', 0.57);
  assert.equal(weakWords.found, true);
  assert.equal(weakWords.results[0].possible, true, '0.57 without half the words is only Possible');

  const halfWords = await searchWithCos('Kite prices are listed here.', 'kite lesson', 0.57);
  assert.equal(halfWords.results[0].possible, false, '0.57 with half the words is good');

  const strongMeaning = await searchWithCos('Kite prices are listed here.', 'zzzxxyyy', 0.66);
  assert.equal(strongMeaning.results[0].possible, false, '0.65 or more is good by itself');

  const middleNoWords = await searchWithCos('Kite prices are listed here.', 'zzzxxyyy', 0.60);
  assert.equal(middleNoWords.results[0].possible, true, '0.60 without main words is only Possible');
});

test('without meaning, only an all-main-word keyword match is good', () => {
  const data = dataFor('Return a card. Dealers get shipping. Winter open. Kite repair guide.');
  const engine = new SearchEngine();
  engine.setIndex(data);

  for (const query of ['Can I return a gift card?', 'Do dealers get free shipping?', 'When does the winter festival open?']) {
    const result = engine.searchKeyword(query, 3);
    if (result.found) {
      for (const item of result.results) {
        assert.equal(item.possible, true, query + ' should not be a good match');
        assert.equal(item.label, 'Possible match');
      }
    }
  }

  const allWords = engine.searchKeyword('kite repair guide', 3);
  assert.equal(allWords.found, true);
  assert.equal(allWords.results[0].possible, false);
  assert.equal(allWords.results[0].label, '');
});
