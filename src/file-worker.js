'use strict';

const fs = require('fs');
const path = require('path');
const { parseTextBlocks, buildPassages } = require('./passages');
const { extractDocx } = require('./extract-docx');
const { extractPdf } = require('./extract-pdf');
const { decodeTextBuffer } = require('./text-decode');
const { startMemoryGuard, DEFAULT_WORKER_MEMORY_MB } = require('./memory-guard');
const BRAND = require('./brand');

const MAX_FILE_BYTES = 25 * 1024 * 1024;
let terminating = false;

function send(message) {
  if (terminating) return;
  terminating = true;
  if (typeof process.send === 'function') {
    process.send(message, () => process.exit(0));
  } else {
    process.exit(0);
  }
}

const configuredMb = Number(process.env[BRAND.ENV_PREFIX + '_WORKER_MEMORY_MB']);
const memoryLimitMb = Number.isFinite(configuredMb) && configuredMb > 0 ? configuredMb : DEFAULT_WORKER_MEMORY_MB;
startMemoryGuard({
  limitBytes: memoryLimitMb * 1024 * 1024,
  intervalMs: 10,
  onExceed: () => {
    if (terminating) return;
    terminating = true;
    const exit = () => process.exit(1);
    try {
      if (typeof process.send === 'function') process.send({ ok: false, code: 'memory_limit' }, exit);
      else exit();
    } catch {
      exit();
    }
    setTimeout(exit, 100);
  }
});

function classifyError(err) {
  const code = err && err.code ? String(err.code) : '';
  if (code === 'ENOENT') return 'missing';
  if (code === 'EACCES' || code === 'EPERM' || code === 'EBUSY' || code === 'ENFILE') return 'locked';
  if (code === 'PDF_SCANNED') return 'scanned';
  if (code === 'PDF_PASSWORD') return 'password_protected';
  if (code === 'DOCX_ZIP_BOMB') return 'zip_bomb';
  if (code === 'DOCX_DAMAGED' || code === 'Z_DATA_ERROR' || code === 'ENOEXEC') return 'damaged';
  if (code === 'FILE_TOO_LARGE') return 'too_large';
  if (code === 'UNKNOWN_ENCODING') return 'unknown_encoding';
  return 'damaged';
}

async function readBounded(filePath) {
  const info = await fs.promises.lstat(filePath);
  if (info.isSymbolicLink()) {
    const e = new Error('link');
    e.code = 'EACCES';
    throw e;
  }
  if (!info.isFile()) {
    const e = new Error('not a file');
    e.code = 'EINVAL';
    throw e;
  }
  if (info.size > MAX_FILE_BYTES) {
    const e = new Error('too large');
    e.code = 'FILE_TOO_LARGE';
    throw e;
  }
  return fs.promises.readFile(filePath);
}

async function handle({ filePath }) {
  const ext = path.extname(filePath).toLowerCase();
  const buffer = await readBounded(filePath);
  let passages = [];
  if (ext === '.txt' || ext === '.md') {
    const decoded = decodeTextBuffer(buffer);
    passages = buildPassages(parseTextBlocks(decoded.text, ext === '.md'));
  } else if (ext === '.docx') {
    passages = await extractDocx(buffer);
  } else if (ext === '.pdf') {
    passages = await extractPdf(buffer);
  } else {
    const e = new Error('unsupported');
    e.code = 'ENOTSUP';
    throw e;
  }
  if (!passages.length) {
    const e = new Error('empty');
    e.code = ext === '.docx' ? 'DOCX_DAMAGED' : 'ENODATA';
    throw e;
  }
  return passages;
}

process.on('message', async (message) => {
  try {
    const passages = await handle(message || {});
    send({ ok: true, passages });
  } catch (err) {
    send({ ok: false, code: classifyError(err) });
  }
});

process.on('disconnect', () => process.exit(0));
