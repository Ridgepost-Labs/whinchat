'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { scanFolder, SearchEngine } = require('../src/file-index');
const { SemanticIndex } = require('../src/semantic');
const { FIXTURES } = require('./support/helpers');

const WEAK_QUESTIONS = [
  'What is your parking policy?',
  'What is your privacy policy?',
  'Do you have a store in Chicago?',
  'Can I pay by phone?',
  'What is the warranty on your boats?'
];

function lowMeaningClient() {
  const questions = new Set(WEAK_QUESTIONS);
  const passageVector = [0.2, Math.sqrt(1 - 0.04)];
  return {
    async embed(texts) {
      return {
        model: 'embeddinggemma:latest',
        embeddings: texts.map((text) => {
          const query = String(text).startsWith('task: search result | query: ')
            ? String(text).slice('task: search result | query: '.length)
            : '';
          return questions.has(query) ? [1, 0] : passageVector.slice();
        })
      };
    }
  };
}

test('five weak questions return Nothing found when match-by-meaning sees only a low score', async () => {
  const data = await scanFolder(FIXTURES);
  const engine = new SearchEngine();
  engine.setIndex(data);
  const semantic = new SemanticIndex(engine, { client: lowMeaningClient() });
  engine.setSemantic(semantic);
  semantic.setIndexData(data);
  assert.equal(await semantic.ensureVectors(4000), true);
  for (const question of WEAK_QUESTIONS) {
    const result = await engine.search(question, 3);
    assert.equal(result.found, false, question + ' should not show a weak passage');
    assert.equal(result.message, 'Nothing found in your files.');
    assert.deepEqual(result.results, []);
  }
});

test('keyword-only partial matches are labelled Possible match, not shown as good', async () => {
  const data = await scanFolder(FIXTURES);
  const engine = new SearchEngine();
  engine.setIndex(data);

  const weak = engine.searchKeyword('What is your parking policy?', 3);
  assert.equal(weak.found, true);
  assert.ok(weak.results.length > 0);
  for (const item of weak.results) {
    assert.equal(item.possible, true);
    assert.equal(item.label, 'Possible match');
  }

  const partial = engine.searchKeyword('How many days does the warranty policy give from delivery?', 3);
  assert.equal(partial.found, true);
  assert.equal(partial.results[0].fileName, 'warranty-policy.txt');
  assert.equal(partial.results[0].possible, true);
  assert.equal(partial.results[0].label, 'Possible match');

  const allWords = engine.searchKeyword('How do I repair a torn sail?', 3);
  assert.equal(allWords.found, true);
  assert.equal(allWords.results[0].fileName, 'repair-guide.pdf');
  assert.equal(allWords.results[0].possible, false);
  assert.equal(allWords.results[0].label, '');
});

test('a half-word keyword match plus low meaning is rejected even when BM25 is high', async () => {
  const data = await scanFolder(FIXTURES);
  const engine = new SearchEngine();
  engine.setIndex(data);
  const semantic = new SemanticIndex(engine, { client: lowMeaningClient() });
  engine.setSemantic(semantic);
  semantic.setIndexData(data);
  assert.equal(await semantic.ensureVectors(4000), true);
  const result = await engine.search('Can I pay by phone?', 3);
  assert.equal(result.found, false);
});
