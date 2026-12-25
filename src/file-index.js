'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { fork } = require('child_process');
const { EventEmitter } = require('events');
const BRAND = require('./brand');
const { BM25Index, keywordStrongEnough, keywordAllWordsEnough, keywordPossibleEnough } = require('./bm25');
const { passageSearchText } = require('./search-text');

const MAX_FILES = 500;
const MAX_FILE_BYTES = 25 * 1024 * 1024;
const READ_TIMEOUT_MS = 12000;
const SUPPORTED = new Set(['.txt', '.md', '.docx', '.pdf']);
const REASONS = Object.freeze({
  unsupported: 'unsupported file type',
  link: 'link or junction (not followed)',
  too_large: 'too large (over 25 MB)',
  too_many: 'too many files (500 file limit)',
  locked: 'locked or unreadable',
  scanned: 'scanned PDF (no text)',
  password_protected: 'password protected',
  zip_bomb: 'rejected (possible zip bomb)',
  damaged: 'damaged or unreadable document',
  timeout: 'read time limit exceeded',
  worker_failed: 'read process failed',
  missing: 'missing or changed during scan',
  empty: 'empty (no text)',
  unknown_encoding: 'unknown text encoding',
  memory_limit: 'memory limit exceeded'
});

const CONTENT_SKIP_REASONS = new Set([
  REASONS.scanned,
  REASONS.password_protected,
  REASONS.zip_bomb,
  REASONS.damaged,
  REASONS.unknown_encoding,
  REASONS.empty,
  REASONS.memory_limit
]);

const RETRY_SKIP_REASONS = new Set([
  REASONS.locked,
  REASONS.worker_failed,
  REASONS.missing,
  REASONS.timeout
]);

function relPathOf(root, fullPath) {
  return path.relative(root, fullPath).split(path.sep).join('/');
}

function readWithWorker(filePath, timeoutMs = READ_TIMEOUT_MS, options = {}) {
  return new Promise((resolve) => {
    let settled = false;
    const memoryLimitMb = Number(options.memoryLimitMb) > 0 ? Number(options.memoryLimitMb) : 256;
    const child = fork(path.join(__dirname, 'file-worker.js'), [], {
      execArgv: ['--max-old-space-size=192'],
      env: {
        ...process.env,
        ELECTRON_RUN_AS_NODE: '1',
        [BRAND.ENV_PREFIX + '_WORKER']: '1',
        [BRAND.ENV_PREFIX + '_WORKER_MEMORY_MB']: String(memoryLimitMb)
      },
      stdio: ['ignore', 'ignore', 'ignore', 'ipc']
    });
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    const timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch { /* ignore */ }
      finish({ ok: false, code: 'timeout' });
    }, timeoutMs);
    child.on('message', (msg) => finish(msg && typeof msg === 'object' ? msg : { ok: false, code: 'damaged' }));
    child.on('error', () => finish({ ok: false, code: 'worker_failed' }));
    child.on('exit', (code, signal) => {
      if (!settled) {
        // V8 aborts a process that exhausts its heap with code 134 (SIGABRT).
        // Report that as the memory limit instead of a generic worker failure.
        const memoryCrash = code === 134 || code === 137 || signal === 'SIGABRT';
        finish({ ok: false, code: memoryCrash ? 'memory_limit' : 'worker_failed' });
      }
    });
    try {
      child.send({ filePath });
    } catch {
      try { child.kill('SIGKILL'); } catch { /* ignore */ }
      finish({ ok: false, code: 'worker_failed' });
    }
  });
}

async function mapLimit(items, limit, worker) {
  const out = new Array(items.length);
  let next = 0;
  async function run() {
    while (next < items.length) {
      const i = next++;
      out[i] = await worker(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));
  return out;
}

async function scanFolder(rootInput, options = {}) {
  const root = await fs.promises.realpath(rootInput);
  const rootStat = await fs.promises.stat(root);
  if (!rootStat.isDirectory()) throw new Error('Folder is not available.');
  const candidates = [];
  const skipped = [];
  let seenFiles = 0;
  const forceAll = Boolean(options && options.forceAll);
  const previous = !forceAll && options && options.previous && options.previous.root === root ? options.previous : null;
  const prevFiles = new Map();
  const prevSkipped = new Map();
  const prevPassages = new Map();
  if (previous) {
    for (const file of previous.files || []) prevFiles.set(file.relPath, file);
    for (const item of previous.skipped || []) {
      if (item && item.relPath && CONTENT_SKIP_REASONS.has(item.reason) && Number.isFinite(Number(item.mtimeMs))) {
        prevSkipped.set(item.relPath, item);
      }
    }
    for (const passage of previous.passages || []) {
      if (!prevPassages.has(passage.relPath)) prevPassages.set(passage.relPath, []);
      prevPassages.get(passage.relPath).push(passage);
    }
  }

  async function walk(dir) {
    let items;
    try {
      items = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch {
      skipped.push({ relPath: relPathOf(root, dir) || '.', reason: 'folder unreadable' });
      return;
    }
    items.sort((a, b) => a.name.localeCompare(b.name));
    for (const item of items) {
      const full = path.join(dir, item.name);
      const relPath = relPathOf(root, full);
      let st;
      try {
        st = await fs.promises.lstat(full);
      } catch {
        skipped.push({ relPath, reason: REASONS.missing });
        seenFiles++;
        continue;
      }
      if (st.isSymbolicLink()) {
        seenFiles++;
        skipped.push({
          relPath,
          reason: seenFiles > MAX_FILES ? REASONS.too_many : REASONS.link
        });
        continue;
      }
      if (st.isDirectory()) {
        await walk(full);
        continue;
      }
      seenFiles++;
      if (seenFiles > MAX_FILES) {
        skipped.push({ relPath, reason: REASONS.too_many });
        continue;
      }
      const ext = path.extname(item.name).toLowerCase();
      if (!SUPPORTED.has(ext)) {
        skipped.push({ relPath, reason: REASONS.unsupported });
        continue;
      }
      if (st.size > MAX_FILE_BYTES) {
        skipped.push({ relPath, reason: REASONS.too_large });
        continue;
      }
      candidates.push({ full, relPath, name: item.name, ext, size: st.size, mtimeMs: st.mtimeMs });
    }
  }
  await walk(root);

  const files = [];
  const passages = [];
  let readCount = 0;
  let reusedCount = 0;
  let cachedSkipCount = 0;
  const results = await mapLimit(candidates, 3, async (candidate) => {
    const cachedSkip = prevSkipped.get(candidate.relPath);
    if (cachedSkip && cachedSkip.size === candidate.size && Number(cachedSkip.mtimeMs) === candidate.mtimeMs) {
      return { candidate, cachedSkip, read: false };
    }
    const previousFile = prevFiles.get(candidate.relPath);
    if (previousFile && previousFile.size === candidate.size &&
        Number(previousFile.mtimeMs) === candidate.mtimeMs && prevPassages.has(candidate.relPath)) {
      return { candidate, reusedFile: previousFile, read: false };
    }
    const result = await readWithWorker(candidate.full);
    return { candidate, result, read: true };
  });

  for (const item of results) {
    const { candidate } = item;
    if (item.cachedSkip) {
      cachedSkipCount++;
      skipped.push({
        relPath: candidate.relPath,
        reason: item.cachedSkip.reason,
        size: candidate.size,
        mtimeMs: candidate.mtimeMs
      });
      continue;
    }
    if (item.reusedFile) {
      reusedCount++;
      const previousList = prevPassages.get(candidate.relPath) || [];
      for (const passage of previousList) passages.push(passage);
      files.push({
        id: item.reusedFile.id,
        name: candidate.name,
        relPath: candidate.relPath,
        size: candidate.size,
        passageCount: previousList.length,
        mtimeMs: candidate.mtimeMs
      });
      continue;
    }
    readCount++;
    const result = item.result;
    if (!result || !result.ok) {
      const code = result && result.code ? result.code : 'worker_failed';
      const reason = REASONS[code] || REASONS.damaged;
      skipped.push({ relPath: candidate.relPath, reason, size: candidate.size, mtimeMs: candidate.mtimeMs });
      continue;
    }
    const fileId = crypto.createHash('sha1').update(candidate.relPath).digest('hex').slice(0, 16);
    const filePassages = [];
    const rawPassages = Array.isArray(result.passages) ? result.passages : [];
    rawPassages.forEach((p, index) => {
      if (!p || typeof p.text !== 'string' || !p.text.trim()) return;
      const passage = {
        id: `p_${fileId}_${index}`,
        fileId,
        fileName: candidate.name,
        relPath: candidate.relPath,
        locator: String(p.locator || 'Document').slice(0, 200),
        heading: p.heading ? String(p.heading).slice(0, 200) : null,
        page: Number.isFinite(Number(p.page)) && p.page ? Number(p.page) : null,
        text: p.text,
        wordCount: Number(p.wordCount) || 0
      };
      filePassages.push(passage);
      passages.push(passage);
    });
    if (!filePassages.length) {
      skipped.push({ relPath: candidate.relPath, reason: REASONS.empty, size: candidate.size, mtimeMs: candidate.mtimeMs });
      continue;
    }
    files.push({
      id: fileId,
      name: candidate.name,
      relPath: candidate.relPath,
      size: candidate.size,
      passageCount: filePassages.length,
      mtimeMs: candidate.mtimeMs
    });
  }

  files.sort((a, b) => a.relPath.localeCompare(b.relPath));
  skipped.sort((a, b) => a.relPath.localeCompare(b.relPath));
  return {
    root,
    files,
    skipped,
    passages,
    fileCount: files.length,
    passageCount: passages.length,
    skippedCount: skipped.length,
    readCount,
    reusedCount,
    cachedSkipCount,
    scannedAt: Date.now()
  };
}

class SearchEngine {
  constructor() {
    this.indexData = null;
    this.bm25 = null;
    this.semantic = null;
  }

  setSemantic(semantic) {
    this.semantic = semantic || null;
  }

  setIndex(indexData) {
    this.indexData = indexData;
    this.bm25 = new BM25Index(indexData ? indexData.passages.map((p) => passageSearchText(p)) : []);
  }

  async search(query, limit = 3) {
    if (this.semantic) return this.semantic.search(query, limit);
    return this.searchKeyword(query, limit);
  }

  keywordResults(query, limit = 10) {
    if (!this.indexData || !this.bm25) return [];
    return this.bm25.search(query, limit).map((match) => {
      const passage = this.indexData.passages[match.passageIndex];
      return this.publicResult(passage, {
        score: match.normalized,
        keywordScore: match.normalized,
        semanticScore: 0,
        combinedScore: match.normalized,
        keywordRaw: match.score,
        coverage: match.coverage,
        matchedTerms: match.matchedTerms
      });
    });
  }

  searchKeyword(query, limit = 3) {
    if (!this.indexData || !this.bm25) {
      return { found: false, message: 'Nothing found in your files.', results: [], mode: 'keyword' };
    }
    const matches = this.bm25.search(query, 30)
      .filter(keywordPossibleEnough)
      .map((match) => ({ ...match, certain: keywordAllWordsEnough(match) }));
    matches.sort((a, b) => Number(b.certain) - Number(a.certain) || b.score - a.score || a.passageIndex - b.passageIndex);
    const results = matches.slice(0, limit).map((match) => {
      const passage = this.indexData.passages[match.passageIndex];
      const possible = !match.certain;
      return this.publicResult(passage, {
        score: match.normalized,
        keywordScore: match.normalized,
        semanticScore: 0,
        combinedScore: match.normalized,
        keywordRaw: match.score,
        coverage: match.coverage,
        matchedTerms: match.matchedTerms,
        possible,
        label: possible ? 'Possible match' : ''
      });
    });
    return results.length
      ? { found: true, message: '', results, mode: 'keyword' }
      : { found: false, message: 'Nothing found in your files.', results: [], mode: 'keyword' };
  }

  publicResult(passage, scores = {}) {
    return {
      id: passage.id,
      fileId: passage.fileId,
      fileName: passage.fileName,
      relPath: passage.relPath,
      locator: passage.locator,
      heading: passage.heading,
      page: passage.page,
      text: passage.text,
      wordCount: passage.wordCount,
      score: scores.score || 0,
      keywordScore: scores.keywordScore || 0,
      semanticScore: scores.semanticScore || 0,
      combinedScore: scores.combinedScore || 0,
      possible: Boolean(scores.possible),
      label: scores.possible ? 'Possible match' : ''
    };
  }

  findPassage(fileId, passageId) {
    if (!this.indexData) return null;
    return this.indexData.passages.find((p) => p.fileId === fileId && p.id === passageId) || null;
  }

  findFile(fileId) {
    if (!this.indexData) return null;
    return this.indexData.files.find((f) => f.id === fileId) || null;
  }

  snapshot() {
    if (!this.indexData) {
      return { folderPath: '', fileCount: 0, passageCount: 0, skippedCount: 0, skipped: [], files: [] };
    }
    return {
      folderPath: this.indexData.root,
      fileCount: this.indexData.fileCount,
      passageCount: this.indexData.passageCount,
      skippedCount: this.indexData.skippedCount,
      skipped: this.indexData.skipped,
      files: this.indexData.files
    };
  }
}

class IndexManager extends EventEmitter {
  constructor(engine, options = {}) {
    super();
    this.engine = engine;
    this.retryDelayMs = Number.isFinite(options.retryDelayMs) && options.retryDelayMs > 0 ? options.retryDelayMs : 30000;
    this.retryTimer = null;
    this.forcePending = false;
    this.folderPath = '';
    this.watcher = null;
    this.fallbackTimer = null;
    this.debounceTimer = null;
    this.scanning = false;
    this.dirty = false;
    this.scanId = 0;
    this.closed = false;
  }

  setState(state) {
    this.emit('state', { ...state, scanning: this.scanning });
  }

  stopWatching(keepRetry = false) {
    clearTimeout(this.debounceTimer);
    if (!keepRetry && this.retryTimer) { clearTimeout(this.retryTimer); this.retryTimer = null; }
    if (this.watcher) { try { this.watcher.close(); } catch { /* ignore */ } this.watcher = null; }
    if (this.fallbackTimer) { clearInterval(this.fallbackTimer); this.fallbackTimer = null; }
  }

  scheduleRetry(skipped) {
    if (this.retryTimer) { clearTimeout(this.retryTimer); this.retryTimer = null; }
    if (this.closed || !this.folderPath) return;
    const needsRetry = Array.isArray(skipped) && skipped.some((item) => RETRY_SKIP_REASONS.has(item.reason));
    if (!needsRetry) return;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (!this.closed) this.rebuild().catch(() => {});
    }, this.retryDelayMs);
    if (this.retryTimer.unref) this.retryTimer.unref();
  }

  watch() {
    this.stopWatching(true);
    if (!this.folderPath) return;
    try {
      this.watcher = fs.watch(this.folderPath, { recursive: true }, () => this.schedule(350));
      this.watcher.on('error', () => {
        try { this.watcher.close(); } catch { /* ignore */ } this.watcher = null;
        if (!this.fallbackTimer) this.fallbackTimer = setInterval(() => this.rebuild(), 5000);
      });
    } catch {
      if (!this.fallbackTimer) this.fallbackTimer = setInterval(() => this.rebuild(), 5000);
    }
  }

  schedule(delay = 700) {
    clearTimeout(this.debounceTimer);
    this.debounceTimer = setTimeout(() => this.rebuild(), delay);
  }

  async setFolder(folderPath) {
    this.folderPath = String(folderPath || '');
    this.stopWatching();
    const result = await this.rebuild();
    if (this.folderPath) this.watch();
    return result;
  }

  async rebuild(options = {}) {
    const forceAll = Boolean(options.forceAll);
    if (this.closed) return null;
    if (this.scanning) { this.dirty = true; this.forcePending = this.forcePending || forceAll; return null; }
    this.scanning = true;
    const myScan = ++this.scanId;
    this.setState({ phase: 'scanning', folderPath: this.folderPath });
    try {
      if (!this.folderPath) {
        this.scheduleRetry([]);
        this.engine.setIndex(null);
        this.emit('index-changed', null);
        this.setState({ phase: 'idle', ...this.engine.snapshot() });
        return this.engine.snapshot();
      }
      const data = await scanFolder(this.folderPath, { previous: forceAll ? null : this.engine.indexData, forceAll });
      this.scheduleRetry(data.skipped);
      if (myScan === this.scanId && !this.closed) {
        this.engine.setIndex(data);
        this.emit('index-changed', data);
      }
      const snap = this.engine.snapshot();
      this.setState({ phase: 'ready', ...snap });
      return snap;
    } catch {
      this.scheduleRetry([]);
      if (myScan === this.scanId && !this.closed) {
        this.engine.setIndex(null);
        this.emit('index-changed', null);
        this.setState({ phase: 'error', error: 'Folder could not be read.', folderPath: this.folderPath, fileCount: 0, passageCount: 0, skippedCount: 0, skipped: [], files: [] });
      }
      return this.engine.snapshot();
    } finally {
      this.scanning = false;
      if (this.dirty && !this.closed) {
        this.dirty = false;
        const forceNext = this.forcePending;
        this.forcePending = false;
        setImmediate(() => this.rebuild({ forceAll: forceNext }));
      }
    }
  }

  close() {
    this.closed = true;
    this.stopWatching();
  }
}

module.exports = {
  MAX_FILES,
  MAX_FILE_BYTES,
  READ_TIMEOUT_MS,
  REASONS,
  readWithWorker,
  scanFolder,
  SearchEngine,
  IndexManager
};
