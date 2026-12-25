'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const INCLUDE = 'build/installer.nsh';

test('NSIS installer include removes only the unused updater installer copy', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.build.nsis.include, INCLUDE);
  const source = fs.readFileSync(path.join(ROOT, INCLUDE), 'utf8');
  const lines = source.split(/\r?\n/);

  assert.match(source, /!macro\s+customInstall\b/);
  assert.match(source, /!macro\s+customUnInstall\b/);

  const deletes = lines.filter((line) => /^\s*Delete\b/i.test(line));
  const rmdirs = lines.filter((line) => /^\s*RMDir\b/i.test(line));
  assert.equal(deletes.length, 2);
  assert.equal(rmdirs.length, 2);

  for (const line of deletes) {
    assert.match(line, /^\s*Delete\s+"\$LOCALAPPDATA\\whinchat-updater\\installer\.exe"\s*$/i);
  }
  for (const line of rmdirs) {
    assert.match(line, /^\s*RMDir\s+"\$LOCALAPPDATA\\whinchat-updater"\s*$/i);
  }
  assert.doesNotMatch(source, /RMDir\s+\/r/i);
  assert.doesNotMatch(source, /Delete\s+[^\r\n]*\*/i);
  assert.doesNotMatch(source, /installer\.exe[^\r\n]*\*/i);
});