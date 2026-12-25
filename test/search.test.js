'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const { scanFolder, SearchEngine } = require('../src/file-index');
const { SemanticIndex, SEMANTIC_THRESHOLD, WEIGHTS, cosine } = require('../src/semantic');
const { OllamaClient, OLLAMA_HOST } = require('../src/ollama-client');
const { WHISPER_HOST } = require('../src/whisper-service');
const { EMBEDDING_MODEL, isSafeModel, selectSafeEmbeddingModel } = require('../src/model-safety');
const { FIXTURES, freePort } = require('./support/helpers');

function fakeVector(text) {
  const s = String(text).toLowerCase();
  const v = [0, 0, 0];
  if (/warrant|guarantee|coverage/.test(s)) v[0] = 1;
  if (/day|period|month|thirty/.test(s)) v[1] = 1;
  if (/ship|charge|fifty|dollar/.test(s)) v[2] = 1;
  return v;
}

const semanticData = {
  root: 'test',
  files: [],
  skipped: [],
  passages: [
    { id: 'a', fileId: 'fa', fileName: 'terms.txt', relPath: 'terms.txt', locator: 'Document', heading: null, page: null, text: 'The guarantee period lasts thirty days from delivery.', wordCount: 9 },
    { id: 'b', fileId: 'fb', fileName: 'shipping.txt', relPath: 'shipping.txt', locator: 'Document', heading: null, page: null, text: 'Orders over fifty dollars ship without a charge.', wordCount: 9 }
  ],
  fileCount: 2,
  passageCount: 2,
  skippedCount: 0
};

async function startFakeOllama() {
  let tagMode = 'safe';
  let embedPosts = 0;
  let tagChecks = 0;
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (chunk) => { body += chunk; });
    req.on('end', () => {
      res.setHeader('Content-Type', 'application/json');
      if (req.url === '/api/tags') {
        tagChecks++;
        let models = [{ name: 'embeddinggemma:latest' }];
        if (tagMode === 'cloud') models = [{ name: 'embeddinggemma:cloud' }];
        if (tagMode === 'remote-host') models = [{ name: 'embeddinggemma:latest', remote_host: 'https://remote.invalid' }];
        if (tagMode === 'remote-model') models = [{ name: 'embeddinggemma:latest', remote_model: 'cloud-model' }];
        res.end(JSON.stringify({ models }));
        return;
      }
      if (req.url === '/api/embed') {
        embedPosts++;
        const payload = JSON.parse(body);
        res.end(JSON.stringify({ model: payload.model, embeddings: payload.input.map(fakeVector) }));
        return;
      }
      res.statusCode = 404;
      res.end('{}');
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    port: server.address().port,
    setTagMode: (mode) => { tagMode = mode; },
    counts: () => ({ embedPosts, tagChecks }),
    close: () => new Promise((resolve) => server.close(resolve))
  };
}

test('Ollama and whisper clients are fixed to 127.0.0.1, and the embedding model name is fixed', () => {
  assert.equal(OLLAMA_HOST, '127.0.0.1');
  assert.equal(WHISPER_HOST, '127.0.0.1');
  assert.equal(EMBEDDING_MODEL, 'embeddinggemma');
  const client = new OllamaClient({ port: 9 });
  assert.equal(client.port, 9);
});

test('typical keyword queries match the right files with no AI or speech service', async () => {
  const data = await scanFolder(FIXTURES);
  const engine = new SearchEngine();
  engine.setIndex(data);
  const r = engine.searchKeyword('How many days does the warranty policy give from delivery?', 3);
  assert.equal(r.found, true);
  assert.equal(r.results[0].fileName, 'warranty-policy.txt');
  const none = engine.searchKeyword("What is the CEO's personal phone number?", 3);
  if (none.found) {
    for (const item of none.results) {
      assert.equal(item.possible, true);
      assert.equal(item.label, 'Possible match');
    }
  } else {
    assert.equal(none.message, 'Nothing found in your files.');
  }
});

test('typed search falls back to keyword when Ollama is unavailable on an unused port', async () => {
  const port = await freePort();
  const data = await scanFolder(FIXTURES);
  const engine = new SearchEngine();
  engine.setIndex(data);
  const semantic = new SemanticIndex(engine, { client: new OllamaClient({ port }) });
  engine.setSemantic(semantic);
  semantic.setIndexData(data);
  assert.equal(isSafeModel({ name: 'embeddinggemma:latest' }), true);
  const started = Date.now();
  const result = await engine.search('How many days does the warranty policy give from delivery?', 3);
  assert.equal(result.found, true);
  assert.equal(result.mode, 'keyword');
  assert.equal(result.results[0].fileName, 'warranty-policy.txt');
  assert.ok(Date.now() - started < 5000);
  assert.equal(semantic.getStatus().state, 'unavailable');
});

test('cloud tags, remote_host and remote_model are refused before an embed request', async () => {
  assert.equal(isSafeModel({ name: 'embeddinggemma:cloud' }), false);
  assert.equal(isSafeModel({ name: 'embeddinggemma:latest', remote_host: 'x' }), false);
  assert.equal(isSafeModel({ name: 'embeddinggemma:latest', remote_model: 'x' }), false);
  assert.equal(selectSafeEmbeddingModel({ models: [{ name: 'embeddinggemma:cloud' }] }).ok, false);
  assert.equal(selectSafeEmbeddingModel({ models: [{ name: 'other:latest' }] }).reason, 'missing');

  const fake = await startFakeOllama();
  try {
    const client = new OllamaClient({ port: fake.port });
    for (const mode of ['cloud', 'remote-host', 'remote-model']) {
      fake.setTagMode(mode);
      await assert.rejects(() => client.embed(['warranty'], 3000), (err) => err.code === 'MODEL_REFUSED');
    }
    assert.equal(fake.counts().embedPosts, 0);
  } finally {
    await fake.close();
  }
});

test('model safety is checked again before use, and a later cloud tag is refused', async () => {
  const fake = await startFakeOllama();
  try {
    const data = semanticData;
    const engine = new SearchEngine();
    engine.setIndex(data);
    const semantic = new SemanticIndex(engine, { client: new OllamaClient({ port: fake.port }) });
    engine.setSemantic(semantic);
    semantic.setIndexData(data);
    assert.equal(await semantic.ensureVectors(4000), true);
    const afterBuild = fake.counts();
    assert.equal(afterBuild.embedPosts, 1);

    fake.setTagMode('cloud');
    const result = await engine.search('guarantee period', 3);
    assert.equal(result.mode, 'keyword');
    assert.equal(result.found, true);
    assert.equal(fake.counts().embedPosts, 1, 'No embed request may be sent after the cloud check fails');
    assert.ok(fake.counts().tagChecks > afterBuild.tagChecks);
    assert.equal(semantic.getStatus().state, 'unavailable');
    assert.match(semantic.getStatus().detail, /refused/i);
  } finally {
    await fake.close();
  }
});

test('semantic matches with different words are combined with keyword scores', async () => {
  const fake = await startFakeOllama();
  try {
    const engine = new SearchEngine();
    engine.setIndex(semanticData);
    const semantic = new SemanticIndex(engine, { client: new OllamaClient({ port: fake.port }) });
    engine.setSemantic(semantic);
    semantic.setIndexData(semanticData);
    assert.equal(await semantic.ensureVectors(4000), true);
    const result = await engine.search('warranty', 3);
    assert.equal(result.found, true);
    assert.equal(result.mode, 'keyword+meaning');
    assert.equal(result.results[0].fileName, 'terms.txt');
    assert.equal(result.results[0].keywordScore, 0);
    assert.ok(result.results[0].semanticScore >= SEMANTIC_THRESHOLD);
    assert.ok(result.results[0].combinedScore > 0);
    assert.equal(WEIGHTS.keyword + WEIGHTS.meaning, 1);
    assert.ok(cosine([1, 0], [1, 0]) === 1);
    const none = await engine.search('Which planet is largest?', 3);
    assert.equal(none.found, false);
    assert.equal(none.message, 'Nothing found in your files.');
  } finally {
    await fake.close();
  }
});

test('local clients do not follow redirects', async () => {
  let targetHits = 0;
  const target = http.createServer((req, res) => { targetHits++; res.end('{}'); });
  await new Promise((resolve) => target.listen(0, '127.0.0.1', resolve));
  const redirect = http.createServer((req, res) => {
    res.writeHead(302, { Location: `http://127.0.0.1:${target.address().port}/api/tags` });
    res.end();
  });
  await new Promise((resolve) => redirect.listen(0, '127.0.0.1', resolve));
  try {
    const client = new OllamaClient({ port: redirect.address().port });
    await assert.rejects(() => client.checkModel(3000), (err) => err.code === 'REDIRECT');
    assert.equal(targetHits, 0);
  } finally {
    await new Promise((resolve) => redirect.close(resolve));
    await new Promise((resolve) => target.close(resolve));
  }
});
