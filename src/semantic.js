'use strict';

const { EventEmitter } = require('events');
const { OllamaClient } = require('./ollama-client');
const { keywordStrongEnough, keywordPossibleEnough } = require('./bm25');


const WEIGHTS = Object.freeze({ keyword: 0.55, meaning: 0.45 });
const SEMANTIC_THRESHOLD = 0.62;
const SEMANTIC_GOOD_THRESHOLD = 0.55;
const SEMANTIC_POSSIBLE_THRESHOLD = 0.45;
const SEMANTIC_FLOOR = 0.35;
const SEMANTIC_CEIL = 0.85;
const INDEX_BATCH = 16;

function passageEmbeddingText(passage) {
  if (!passage) return '';
  const title = passage.heading || passage.fileName || '';
  return 'title: ' + title + ' | text: ' + (passage.text || '');
}

function queryEmbeddingText(query) {
  return 'task: search result | query: ' + String(query || '');
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function cosine(a, b) {
  if (!Array.isArray(a) && !(a instanceof Float32Array)) return 0;
  if (!b || a.length !== b.length || !a.length) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    const x = Number(a[i]);
    const y = Number(b[i]);
    dot += x * y;
    na += x * x;
    nb += y * y;
  }
  if (!na || !nb) return 0;
  return dot / Math.sqrt(na * nb);
}

const OPTIONAL_MEANING_HELP = 'Match by meaning is optional. To use it: 1. Install Ollama from ollama.com. 2. Run "ollama pull embeddinggemma". Keyword search still works without it.';

function detailForError(err) {
  const code = err && err.code ? String(err.code) : 'NETWORK';
  if (code === 'MODEL_REFUSED') return 'The embedding model was refused because it is a cloud or remote model. Keyword search still works.';
  return OPTIONAL_MEANING_HELP;
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

class SemanticIndex extends EventEmitter {
  constructor(engine, options = {}) {
    super();
    this.engine = engine;
    this.client = options.client || new OllamaClient();
    this.enabled = true;
    this.data = null;
    this.vectors = null;
    this.keys = [];
    this.cache = new Map();
    this.root = '';
    this.vectorToken = 0;
    this.buildPromise = null;
    this.queryPending = 0;
    this.status = { enabled: true, state: 'idle', available: false, detail: 'Choose a folder to use match by meaning.' };
  }

  setStatus(state, detail) {
    const next = {
      enabled: this.enabled,
      state,
      available: state === 'ready',
      detail: detail || ''
    };
    if (next.enabled === this.status.enabled && next.state === this.status.state && next.detail === this.status.detail) return;
    this.status = next;
    this.emit('status', this.getStatus());
  }

  getStatus() {
    return { ...this.status };
  }

  countReady() {
    if (!Array.isArray(this.vectors)) return 0;
    let count = 0;
    for (const vector of this.vectors) if (vector) count++;
    return count;
  }

  hasAllVectors() {
    const passages = this.data && this.data.passages ? this.data.passages : [];
    return Boolean(Array.isArray(this.vectors) && this.vectors.length === passages.length &&
      passages.length > 0 && this.vectors.every(Boolean));
  }

  prepareVectors() {
    if (!this.keys.length) {
      this.vectors = null;
      return;
    }
    this.vectors = this.keys.map((key) => this.cache.get(key) || null);
  }

  setEnabled(enabled) {
    const next = Boolean(enabled);
    if (next === this.enabled) return this.getStatus();
    this.enabled = next;
    this.vectorToken++;
    this.buildPromise = null;
    if (!next) {
      this.vectors = null;
      this.setStatus('off', 'Match by meaning is off.');
    } else if (!this.data) {
      this.setStatus('idle', 'Choose a folder to use match by meaning.');
    } else {
      this.prepareVectors();
      if (this.hasAllVectors()) this.setStatus('ready', 'Ready with local embeddinggemma.');
      else this.warm();
    }
    return this.getStatus();
  }

  setIndexData(data) {
    this.vectorToken++;
    this.buildPromise = null;
    if (!data) {
      this.data = null;
      this.vectors = null;
      this.keys = [];
      this.root = '';
      this.cache.clear();
      this.setStatus('idle', 'Choose a folder to use match by meaning.');
      return;
    }
    if (this.root && data.root && data.root !== this.root) this.cache.clear();
    this.root = data.root || this.root || '';
    this.data = data;
    this.keys = (data.passages || []).map((p) => passageEmbeddingText(p));
    const live = new Set(this.keys);
    for (const key of Array.from(this.cache.keys())) {
      if (!live.has(key)) this.cache.delete(key);
    }
    this.prepareVectors();
    if (!this.enabled) this.setStatus('off', 'Match by meaning is off.');
    else if (!this.keys.length) this.setStatus('idle', 'Choose a folder to use match by meaning.');
    else if (this.hasAllVectors()) this.setStatus('ready', 'Ready with local embeddinggemma.');
    else this.warm();
  }

  warm() {
    if (!this.enabled || !this.data || !this.data.passages.length) return Promise.resolve(false);
    if (this.hasAllVectors()) return Promise.resolve(true);
    if (this.buildPromise) return this.buildPromise;
    const token = this.vectorToken;
    this.setStatus('building', progressDetail(this.countReady(), this.data.passages.length));
    const promise = this.build(token).finally(() => {
      if (this.buildPromise === promise) this.buildPromise = null;
    });
    this.buildPromise = promise;
    return promise;
  }

  async waitForQueries(token) {
    while (this.queryPending > 0 && token === this.vectorToken) {
      await wait(2);
    }
  }

  async build(token) {
    const passages = this.data ? this.data.passages : [];
    try {
      while (token === this.vectorToken) {
        await this.waitForQueries(token);
        if (token !== this.vectorToken) return false;
        const missing = [];
        for (let i = 0; i < passages.length; i++) {
          if (!this.vectors || !this.vectors[i]) missing.push(i);
        }
        if (!missing.length) break;
        const batchIndices = missing.slice(0, INDEX_BATCH);
        const batch = batchIndices.map((index) => this.keys[index] || passageEmbeddingText(passages[index]));
        const result = await this.client.embed(batch, 20000);
        if (token !== this.vectorToken) return false;
        const vectors = result && result.embeddings;
        if (!Array.isArray(vectors) || vectors.length !== batchIndices.length) {
          throw Object.assign(new Error('count'), { code: 'BAD_EMBEDDINGS' });
        }
        for (let j = 0; j < batchIndices.length; j++) {
          const index = batchIndices[j];
          const vector = vectors[j];
          this.vectors[index] = vector;
          this.cache.set(this.keys[index], vector);
        }
        const done = this.countReady();
        if (done < passages.length) {
          this.setStatus('building', progressDetail(done, passages.length));
        }
      }
      if (token !== this.vectorToken) return false;
      if (!this.hasAllVectors()) {
        throw Object.assign(new Error('count'), { code: 'BAD_EMBEDDINGS' });
      }
      this.setStatus('ready', 'Ready with local embeddinggemma.');
      return true;
    } catch (err) {
      if (token === this.vectorToken) {
        if (err && err.code === 'MODEL_REFUSED') {
          this.vectorToken++;
          this.cache.clear();
          this.vectors = null;
        }
        this.setStatus('unavailable', detailForError(err));
      }
      return false;
    }
  }

  async ensureVectors(waitMs = 2500) {
    if (!this.enabled || !this.data || !this.data.passages.length) return false;
    if (this.hasAllVectors()) return true;
    let pending = this.buildPromise;
    if (!pending) pending = this.warm();
    if (pending && waitMs > 0) await Promise.race([pending, wait(msSafe(waitMs))]);
    return this.hasAllVectors();
  }

  async waitForSomeVectors(waitMs = 1500) {
    const deadline = Date.now() + waitMs;
    let pending = this.buildPromise;
    if (!pending) pending = this.warm();
    while (this.countReady() === 0 && Date.now() < deadline) {
      if (this.status.state === 'unavailable' || this.status.state === 'off') break;
      await Promise.race([pending, wait(25)]);
    }
  }

  runtimeFailure(err) {
    if (err && err.code === 'MODEL_REFUSED') {
      this.vectorToken++;
      this.cache.clear();
      this.vectors = null;
      this.buildPromise = null;
    }
    this.setStatus('unavailable', detailForError(err));
  }

  keywordFallback(query, limit) {
    return this.engine.searchKeyword(query, limit);
  }

  async search(query, limit = 3) {
    if (!this.enabled) return this.keywordFallback(query, limit);
    if (!this.data || !this.data.passages.length) return this.keywordFallback(query, limit);
    this.warm();
    if (this.countReady() === 0) await this.waitForSomeVectors(1500);
    if (this.countReady() === 0) return this.keywordFallback(query, limit);
    const bm25Matches = this.engine.bm25 ? this.engine.bm25.search(query, 40) : [];

    let queryVector;
    this.queryPending++;
    try {
      const result = await this.client.embed([queryEmbeddingText(query)], 6000);
      queryVector = result && result.embeddings ? result.embeddings[0] : null;
    } catch (err) {
      this.runtimeFailure(err);
      return this.keywordFallback(query, limit);
    } finally {
      this.queryPending = Math.max(0, this.queryPending - 1);
    }
    if (!Array.isArray(queryVector)) {
      this.runtimeFailure({ code: 'BAD_EMBEDDINGS' });
      return this.keywordFallback(query, limit);
    }

    const passages = this.data.passages;
    const vectors = this.vectors;
    if (!Array.isArray(vectors) || vectors.length !== passages.length) {
      this.runtimeFailure({ code: 'BAD_EMBEDDINGS' });
      return this.keywordFallback(query, limit);
    }

    const keywordMap = new Map(bm25Matches.map((m) => [m.passageIndex, m]));
    const semanticScores = new Float32Array(passages.length);
    for (let i = 0; i < passages.length; i++) {
      if (vectors[i]) semanticScores[i] = cosine(queryVector, vectors[i]);
    }

    const topSemantic = [];
    for (let i = 0; i < semanticScores.length; i++) {
      if (vectors[i] && semanticScores[i] >= 0.35) topSemantic.push(i);
    }
    topSemantic.sort((a, b) => semanticScores[b] - semanticScores[a]);
    topSemantic.splice(20);

    const union = new Set();
    for (const idx of keywordMap.keys()) union.add(idx);
    for (const idx of topSemantic) union.add(idx);

    const candidates = [];
    for (const idx of union) {
      const kw = keywordMap.get(idx) || { score: 0, normalized: 0, coverage: 0, matchedTerms: [] };
      const cos = semanticScores[idx] || 0;
      const kwStrong = keywordMap.has(idx) && keywordStrongEnough(kw);
      const semPossible = cos >= SEMANTIC_POSSIBLE_THRESHOLD;
      if (!semPossible && !kwStrong) continue;
      const semNorm = clamp((cos - SEMANTIC_FLOOR) / (SEMANTIC_CEIL - SEMANTIC_FLOOR), 0, 1);
      const kwPossible = keywordMap.has(idx) && keywordPossibleEnough(kw);
      const kwScore = kwPossible ? (0.4 * kw.normalized + 0.6 * kw.coverage) : 0;
      const combined = WEIGHTS.keyword * kwScore + WEIGHTS.meaning * semNorm;
      const kwCoverage = keywordMap.has(idx) ? kw.coverage : 0;
      const good = cos >= 0.65 || (cos >= SEMANTIC_GOOD_THRESHOLD && kwCoverage >= 0.5);
      candidates.push({ idx, kw, cos, combined, good, possible: !good });
    }
    candidates.sort((a, b) => Number(b.good) - Number(a.good) || b.combined - a.combined || b.kw.score - a.kw.score || a.idx - b.idx);
    const goodCandidates = candidates.filter((c) => c.good);
    const shown = (goodCandidates.length ? goodCandidates : candidates).slice(0, limit);

    const results = shown.map((c) => {
      const passage = passages[c.idx];
      return this.engine.publicResult(passage, {
        score: c.combined,
        keywordScore: c.kw.normalized,
        semanticScore: c.cos,
        combinedScore: c.combined,
        keywordRaw: c.kw.score,
        coverage: c.kw.coverage,
        matchedTerms: c.kw.matchedTerms,
        possible: c.possible,
        label: c.possible ? 'Possible match' : ''
      });
    });
    if (!results.length) {
      return { found: false, message: 'Nothing found in your files.', results: [], mode: 'keyword+meaning' };
    }
    return { found: true, message: '', results, mode: 'keyword+meaning' };
  }
}

function progressDetail(done, total) {
  return 'Match by meaning: ' + Number(done).toLocaleString('en-US') + ' of ' + Number(total).toLocaleString('en-US');
}

function msSafe(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

module.exports = {
  WEIGHTS,
  SEMANTIC_THRESHOLD,
  SEMANTIC_GOOD_THRESHOLD,
  SEMANTIC_POSSIBLE_THRESHOLD,
  SEMANTIC_FLOOR,
  SEMANTIC_CEIL,
  cosine,
  passageEmbeddingText,
  queryEmbeddingText,
  SemanticIndex
};
