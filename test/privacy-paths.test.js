'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SKIP_DIRS = new Set(['node_modules', '.git', '.downloads', 'bin', 'models', 'fixtures']);
const TEXT_EXT = new Set(['.md', '.txt', '.js', '.json', '.html', '.css']);

function textFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.') && entry.name !== '.gitignore') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) textFiles(full, out);
    } else if (TEXT_EXT.has(path.extname(entry.name).toLowerCase())) {
      out.push(full);
    }
  }
  return out;
}

test('project text files do not contain the Windows user name in folder paths', () => {
  const hits = [];
  for (const file of textFiles(ROOT)) {
    const text = fs.readFileSync(file, 'utf8');
    if (/C:[\\/]Users[\\/][^\\/\s]+/i.test(text)) {
      hits.push(path.relative(ROOT, file));
    }
  }
  assert.deepEqual(hits, [], 'remove Windows user names from paths in: ' + hits.join(', '));
});

test('the privacy path check uses only the general user-folder pattern', () => {
  const source = fs.readFileSync(__filename, 'utf8');
  const namedUser = new RegExp('Us' + 'ers[\\\\/]' + 'rob' + 'in', 'i');
  assert.equal(namedUser.test(source), false, 'the check must not contain the user name it guards');
});
