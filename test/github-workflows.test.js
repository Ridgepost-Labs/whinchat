'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const CI = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'ci.yml'), 'utf8');
const RELEASE = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'release.yml'), 'utf8');

const PINNED = new Set([
  'actions/checkout@11bd71901bbe5b1630ceea73d27597364c9af683',
  'actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce',
  'actions/upload-artifact@ea165f8d65b6e75b540449e92b4886f43607fa02',
  'actions/download-artifact@d3f86a106a0bac45b974a628896c90dbdf5c8093',
  'actions/attest@1e69f48acb82d1966a394da916b4c1698aa569d6'
]);

test('every GitHub Action is pinned to its full commit ID', () => {
  const used = [];
  for (const workflow of [CI, RELEASE]) {
    for (const match of workflow.matchAll(/^\s*-?\s*uses:\s*(\S+)/gm)) used.push(match[1]);
  }
  assert.ok(used.length >= 6);
  for (const ref of used) {
    assert.match(ref, /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+@[0-9a-f]{40}$/, ref);
    assert.ok(PINNED.has(ref), ref);
  }
});

test('CI can only read and runs on Windows with Node 24', () => {
  assert.match(CI, /on:\s*\r?\n\s+push:/);
  assert.match(CI, /pull_request:/);
  assert.match(CI, /runs-on:\s*windows-latest/);
  assert.match(CI, /node-version:\s*24/);
  assert.match(CI, /run:\s*npm ci/);
  assert.match(CI, /run:\s*npm test/);
  assert.match(CI, /permissions:\s*\r?\n\s+contents:\s*read/);
  assert.doesNotMatch(CI, /:\s*write\b/i);
  assert.doesNotMatch(CI, /secrets\./);
});

test('release workflow only runs on v tags and always creates a draft', () => {
  assert.match(RELEASE, /on:\s*\r?\n\s+push:\s*\r?\n\s+tags:\s*\r?\n\s+- ['"]?v\*['"]?/);
  assert.doesNotMatch(RELEASE, /pull_request:|branches:/);
  assert.match(RELEASE, /runs-on:\s*windows-latest/);
  assert.match(RELEASE, /runs-on:\s*ubuntu-latest/);
  assert.match(RELEASE, /permissions:\s*\r?\n\s+contents:\s*write\s*\r?\n\s+id-token:\s*write\s*\r?\n\s+attestations:\s*write/);
  assert.match(RELEASE, /actions\/attest@1e69f48acb82d1966a394da916b4c1698aa569d6/);
  assert.match(RELEASE, /gh attestation verify/);
  assert.match(RELEASE, /retention-days:\s*3/);
  assert.equal((RELEASE.match(/gh release create/g) || []).length, 1);
  assert.match(RELEASE, /gh release create[\s\S]*?--draft/);
  assert.doesNotMatch(RELEASE, /--draft(?:\s*=?\s*false|\s+false)/);
  assert.doesNotMatch(RELEASE, /gh release edit/);
  assert.doesNotMatch(RELEASE, /secrets\./);
});