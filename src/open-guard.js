'use strict';

const fs = require('fs');
const path = require('path');

function isWithin(root, candidate) {
  const relative = path.relative(root, candidate);
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
}

// Resolve only an indexed file, and only if its real path is still inside the indexed folder.
async function resolveIndexedOpenPath(engine, fileId) {
  if (!engine || !engine.indexData || !fileId || typeof fileId !== 'string') return null;
  const root = await fs.promises.realpath(engine.indexData.root);
  const file = engine.findFile(fileId);
  if (!file || typeof file.relPath !== 'string') return null;
  const candidate = path.resolve(root, file.relPath);
  if (!isWithin(root, candidate)) return null;
  let stat;
  try { stat = await fs.promises.lstat(candidate); } catch { return null; }
  if (!stat.isFile() || stat.isSymbolicLink()) return null;
  let real;
  try { real = await fs.promises.realpath(candidate); } catch { return null; }
  if (!isWithin(root, real)) return null;
  const indexedReal = engine.indexData.files.find((f) => f.id === file.id);
  if (!indexedReal) return null;
  return real;
}

module.exports = { isWithin, resolveIndexedOpenPath };
