'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { readWithWorker } = require('../src/file-index');
const { FIXTURES } = require('./support/helpers');

test('the file-reading worker stops itself when its whole-process memory limit is exceeded', async () => {
  const file = path.join(FIXTURES, 'warranty-policy.txt');
  const result = await readWithWorker(file, 5000, { memoryLimitMb: 1 });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'memory_limit');
});
