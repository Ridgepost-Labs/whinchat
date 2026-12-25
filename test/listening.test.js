'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { spawn } = require('child_process');
const { WhisperService, wavFromPcm, WHISPER_HOST } = require('../src/whisper-service');
const { isQuestion, isSmallTalk, QuestionTracker, WORDS_LIFETIME_MS } = require('../src/question-finder');
const { SUPPORT, readWavPcm, processExists, wait, waitFor } = require('./support/helpers');

const FAKE = path.join(SUPPORT, 'fake-whisper.js');

test('question detection uses question marks and common openings, ignoring small talk', () => {
  assert.equal(isQuestion('What is the warranty period?'), true);
  assert.equal(isQuestion('Tell me about the refund policy'), true);
  assert.equal(isQuestion('Can you explain the dealer terms'), true);
  assert.equal(isQuestion('How are you?'), false);
  assert.equal(isQuestion('Can you hear me?'), false);
  assert.equal(isQuestion('How are you doing today?'), false);
  assert.equal(isQuestion('The warehouse ships on Tuesday.'), false);
  assert.equal(isSmallTalk('Can everyone hear me?'), true);
});

test('split sentence pieces are joined across a short pause', () => {
  let now = 1000;
  const tracker = new QuestionTracker(() => now);
  assert.equal(tracker.push('them', 'What is the', { endedAt: 1000 }), null);
  now = 1800;
  const heard = tracker.push('them', 'warranty period', { endedAt: 1800 });
  assert.ok(heard);
  assert.equal(heard.question, 'What is the warranty period');
  assert.equal(heard.pieceCount, 2);
  assert.equal(heard.joined, true);
});

test('the last-heard fallback keeps a missed question for the search shortcut', () => {
  let now = 5000;
  const tracker = new QuestionTracker(() => now);
  const result = tracker.push('them', 'The return window is thirty days.', { endedAt: now });
  assert.equal(result, null);
  assert.equal(tracker.getLastHeard(now).question, 'The return window is thirty days.');
  tracker.clear();
  assert.equal(tracker.getLastHeard(now), null);
});

test('words expire after two minutes and clear immediately on stop', () => {
  let now = 10000;
  const tracker = new QuestionTracker(() => now);
  assert.ok(tracker.push('them', 'When is customer support open?', { endedAt: now }));
  assert.ok(tracker.getLastHeard(now));
  now += WORDS_LIFETIME_MS + 1;
  assert.equal(tracker.getLastHeard(now), null);

  now += 1;
  assert.ok(tracker.push('them', 'What is the minimum order for dealers?', { endedAt: now }));
  tracker.clear();
  assert.equal(tracker.getLastHeard(now), null);
});

test('whisper-server starts only through the watchdog on a loopback random port and random path', async () => {
  const svc = new WhisperService({ serverPath: process.execPath, modelPath: FAKE, extraArgs: [FAKE] });
  const first = await svc.start();
  try {
    assert.equal(WHISPER_HOST, '127.0.0.1');
    assert.ok(first.port > 0);
    assert.match(svc.requestPath, /^\/[0-9a-f]{48}$/);
    assert.ok(processExists(first.pid));
    assert.equal(processExists(svc.launcherPid), true);
    const text = await svc.transcribe(Buffer.alloc(32000));
    assert.equal(text, 'What is the warranty period?');
    const firstPath = svc.requestPath;
    await svc.stop();
    await wait(700);
    assert.equal(processExists(first.pid), false);
    assert.equal(svc.running, false);
    const second = await svc.start();
    try {
      assert.notEqual(svc.requestPath, firstPath);
      assert.ok(second.port > 0);
    } finally {
      await svc.stop();
    }
  } finally {
    if (svc.running) await svc.stop();
  }
});

test('the watchdog ends whisper-server when its parent process crashes', async () => {
  const harness = spawn(process.execPath, [path.join(SUPPORT, 'whisper-harness.js')], {
    cwd: path.join(SUPPORT, '..', '..'),
    stdio: ['ignore', 'pipe', 'pipe']
  });
  try {
    let buffer = '';
    const info = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Harness did not start.')), 10000);
      harness.stdout.on('data', (chunk) => {
        buffer += chunk.toString('utf8');
        const match = buffer.match(/\{[^\n]*\}/);
        if (match) {
          clearTimeout(timer);
          resolve(JSON.parse(match[0]));
        }
      });
      harness.once('exit', () => { clearTimeout(timer); reject(new Error('Harness exited early.')); });
    });
    assert.ok(processExists(info.serverPid));
    harness.kill('SIGKILL');
    await waitFor(() => !processExists(info.serverPid), 6000, 100);
    assert.equal(processExists(info.serverPid), false);
  } finally {
    if (harness.exitCode === null) harness.kill('SIGKILL');
  }
});

test('wav builder creates a 16 kHz mono PCM header for in-memory audio', () => {
  const wav = wavFromPcm(Buffer.alloc(320));
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
  assert.equal(wav.toString('ascii', 8, 12), 'WAVE');
  assert.equal(wav.readUInt32LE(24), 16000);
  assert.equal(wav.readUInt16LE(22), 1);
  assert.equal(wav.readUInt16LE(34), 16);
  assert.equal(wav.readUInt32LE(40), 320);
});

const REAL_SERVER = path.join(__dirname, '..', 'bin', 'whisper', 'whisper-server.exe');
const REAL_MODEL = path.join(__dirname, '..', 'models', 'ggml-small.en.bin');
const realInstalled = require('fs').existsSync(REAL_SERVER) && require('fs').existsSync(REAL_MODEL);

test('real whisper-server transcribes computer-made speech and stops cleanly', { skip: realInstalled ? false : 'real speech files not installed' }, async () => {
  const svc = new WhisperService();
  const pcm = readWavPcm(path.join(SUPPORT, 'sample-question-16k.wav'));
  const started = Date.now();
  const info = await svc.start();
  try {
    const startedIn = Date.now() - started;
    const t0 = Date.now();
    const text = await svc.transcribe(pcm);
    const transcribeMs = Date.now() - t0;
    assert.match(text.toLowerCase(), /warranty|period/);
    assert.ok(startedIn < 15000);
    assert.ok(transcribeMs < 12000);
    const pid = info.pid;
    await svc.stop();
    await waitFor(() => !processExists(pid), 5000, 100);
    assert.equal(processExists(pid), false);
  } finally {
    if (svc.running) await svc.stop();
  }
});
