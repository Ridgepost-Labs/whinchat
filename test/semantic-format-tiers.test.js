'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  SemanticIndex,
  passageEmbeddingText,
  queryEmbeddingText,
  SEMANTIC_GOOD_THRESHOLD,
  SEMANTIC_POSSIBLE_THRESHOLD
} = require('../src/semantic');
const { SearchEngine } = require('../src/file-index');

function dataFor(text, heading = null, fileName = 'doc.txt') {
  return {
    root: 'test-root',
    files: [],
    skipped: [],
    passages: [{
      id: 'p1', fileId: 'f1', fileName, relPath: fileName, locator: heading || 'Document',
      heading, page: null, text, wordCount: 5
    }],
    fileCount: 1, passageCount: 1, skippedCount: 0
  };
}

test('embeddinggemma uses the required task/query and title/text formats', () => {
  assert.equal(queryEmbeddingText('What is the warranty?'), 'task: search result | query: What is the warranty?');
  assert.equal(
    passageEmbeddingText({ heading: 'Support hours', fileName: 'support.md', text: 'Monday to Friday.' }),
    'title: Support hours | text: Monday to Friday.'
  );
  assert.equal(
    passageEmbeddingText({ heading: null, fileName: 'returns.md', text: 'Thirty days.' }),
    'title: returns.md | text: Thirty days.'
  );
});

test('meaning scores use good, Possible match, and Nothing found tiers', async () => {
  assert.ok(SEMANTIC_GOOD_THRESHOLD > SEMANTIC_POSSIBLE_THRESHOLD);
  assert.ok(SEMANTIC_POSSIBLE_THRESHOLD > 0);

  async function runAt(cosineValue) {
    const client = {
      async embed(texts) {
        if (texts.length === 1 && /^task: search result/.test(texts[0])) {
          return { model: 'embeddinggemma:latest', embeddings: [[1, 0]] };
        }
        const y = Math.sqrt(Math.max(0, 1 - cosineValue * cosineValue));
        return { model: 'embeddinggemma:latest', embeddings: texts.map(() => [cosineValue, y]) };
      }
    };
    const data = dataFor('The passage says nothing about the asked word.');
    const engine = new SearchEngine();
    engine.setIndex(data);
    const semantic = new SemanticIndex(engine, { client });
    engine.setSemantic(semantic);
    semantic.setIndexData(data);
    assert.equal(await semantic.ensureVectors(2000), true);
    return engine.search('zzzxxyyy', 3);
  }

  const good = await runAt(0.66);
  assert.equal(good.found, true);
  assert.equal(good.results[0].possible, false);
  assert.equal(good.results[0].label, '');

  const middle = (SEMANTIC_GOOD_THRESHOLD + SEMANTIC_POSSIBLE_THRESHOLD) / 2;
  const possible = await runAt(middle);
  assert.equal(possible.found, true);
  assert.equal(possible.results[0].possible, true);
  assert.equal(possible.results[0].label, 'Possible match');

  const low = Math.max(0, SEMANTIC_POSSIBLE_THRESHOLD - 0.05);
  const nothing = await runAt(low);
  assert.equal(nothing.found, false);
  assert.equal(nothing.message, 'Nothing found in your files.');
});
