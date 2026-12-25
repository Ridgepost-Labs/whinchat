'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const retiredDisplay = ['Back', 'pocket'].join(' ');
const retiredSlug = ['back', 'pocket'].join('-');
const retiredEnv = ['BACK', 'POCKET'].join('');
const retired = [retiredDisplay, retiredSlug, retiredEnv];
const skipDirs = new Set(['.git', 'node_modules', 'dist', 'bin', 'models', '.downloads']);
const binaryExt = new Set(['.png', '.ico', '.wav', '.pdf', '.exe', '.dll', '.bin', '.zip', '.woff', '.woff2']);

function textFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (skipDirs.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      textFiles(full, out);
      continue;
    }
    if (binaryExt.has(path.extname(entry.name).toLowerCase())) continue;
    const buf = fs.readFileSync(full);
    if (buf.includes(0)) continue;
    out.push(full);
  }
  return out;
}

test('project text files do not use the retired app name', () => {
  const hits = [];
  for (const file of textFiles(root)) {
    const rel = path.relative(root, file).replace(/\\/g, '/');
    let text = fs.readFileSync(file, 'utf8');
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      for (const oldName of retired) {
        if (lines[i].includes(oldName)) hits.push(`${rel}:${i + 1}: ${lines[i].trim()}`);
      }
    }
  }
  assert.deepEqual(hits, []);
});

test('runtime and package identity use Whinchat', () => {
  const brand = require('../src/brand');
  assert.equal(brand.APP_NAME, 'Whinchat');
  assert.equal(brand.APP_ID, 'net.ridgepostlabs.whinchat');
  assert.equal(brand.ENV_PREFIX, 'WHINCHAT');
  const pkg = require('../package.json');
  assert.equal(pkg.name, 'whinchat');
  assert.equal(pkg.productName, 'Whinchat');
  const lock = require('../package-lock.json');
  assert.equal(lock.name, 'whinchat');
  assert.equal(lock.packages[''].name, 'whinchat');
});
