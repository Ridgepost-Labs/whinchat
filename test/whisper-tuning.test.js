'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { defaultWhisperArgs } = require('../src/whisper-service');

test('the default whisper-server tuning uses 4 to 8 threads and a 1024 audio context', () => {
  assert.deepEqual(defaultWhisperArgs(16), ['--threads', '8', '--audio-ctx', '1024']);
  assert.deepEqual(defaultWhisperArgs(8), ['--threads', '4', '--audio-ctx', '1024']);
  assert.deepEqual(defaultWhisperArgs(4), ['--threads', '4', '--audio-ctx', '1024']);
  assert.deepEqual(defaultWhisperArgs(2), ['--threads', '4', '--audio-ctx', '1024']);
});
