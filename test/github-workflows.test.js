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

test('release workflow supports a practice build and only uploads or releases from v tags', () => {
  assert.match(RELEASE, /on:\s*\r?\n\s+push:\s*\r?\n\s+tags:\s*\r?\n\s+- ['"]?v\*['"]?\s*\r?\n\s+workflow_dispatch:/);
  assert.doesNotMatch(RELEASE, /pull_request:|branches:/);

  assert.match(RELEASE, /runs-on:\s*windows-latest/);
  assert.match(RELEASE, /runs-on:\s*ubuntu-latest/);
  assert.match(RELEASE, /Check tag matches package\.json\s*\r?\n\s+if:\s*\$\{\{\s*startsWith\(github\.ref,\s*'refs\/tags\/v'\)\s*\}\}/);
  assert.match(RELEASE, /if:\s*\$\{\{\s*github\.event_name == 'push' && startsWith\(github\.ref,\s*'refs\/tags\/v'\)\s*\}\}\s*\r?\n\s+uses:\s*actions\/upload-artifact@ea165f8d65b6e75b540449e92b4886f43607fa02/);
  assert.match(RELEASE, /release:\s*\r?\n\s+needs:\s*build\s*\r?\n\s+if:\s*\$\{\{\s*github\.event_name == 'push' && startsWith\(github\.ref,\s*'refs\/tags\/v'\)\s*\}\}/);
  assert.equal((RELEASE.match(/^\s+if:/gm) || []).length, 3, 'only the tag check, upload, and release job may be conditional');

  assert.doesNotMatch(RELEASE, /Whinchat-Setup-1\.0\.0\.exe/);
  assert.match(RELEASE, /Whinchat-Setup-\$\(\$pkg\.version\)\.exe/);
  assert.match(RELEASE, /GITHUB_REF_NAME#v/);
  assert.match(RELEASE, /Write-Host "Size: \$\(\$installer\.Length\) bytes"/);
  assert.match(RELEASE, /Write-Host "SHA-256: \$hash"/);

  assert.match(RELEASE, /permissions:\s*\r?\n\s+contents:\s*write\s*\r?\n\s+id-token:\s*write\s*\r?\n\s+attestations:\s*write/);
  assert.match(RELEASE, /actions\/attest@1e69f48acb82d1966a394da916b4c1698aa569d6/);
  assert.match(RELEASE, /subject-path:\s*release-artifacts\/Whinchat-Setup-\*\.exe/);
  assert.match(RELEASE, /gh attestation verify/);
  assert.match(RELEASE, /retention-days:\s*3/);
  assert.equal((RELEASE.match(/gh release create/g) || []).length, 1);
  assert.match(RELEASE, /gh release create[\s\S]*?--draft/);
  assert.doesNotMatch(RELEASE, /--draft(?:\s*=?\s*false|\s+false)/);
  assert.doesNotMatch(RELEASE, /gh release edit/);
  assert.doesNotMatch(RELEASE, /secrets\./);
});
