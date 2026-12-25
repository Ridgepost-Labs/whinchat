'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const AUDIO_SOURCE = fs.readFileSync(path.join(__dirname, '..', 'src', 'audio.js'), 'utf8');

function makeStream() {
  const audio = { kind: 'audio', stopped: false, addEventListener() {}, stop() { this.stopped = true; } };
  const video = { kind: 'video', stopped: false, stop() { this.stopped = true; } };
  const stream = {
    getAudioTracks: () => [audio],
    getVideoTracks: () => [video],
    getTracks: () => [audio, video]
  };
  return { stream, audio, video };
}

function loadAudioEngine(mediaDevices) {
  class FakeSource { connect() {} disconnect() {} }
  class FakeProcessor { connect() {} disconnect() {} }
  class FakeGain { constructor() { this.gain = { value: 0 }; } connect() {} disconnect() {} }
  class FakeContext {
    constructor() { this.sampleRate = 16000; this.destination = {}; }
    async resume() {}
    createMediaStreamSource() { return new FakeSource(); }
    createScriptProcessor() { return new FakeProcessor(); }
    createGain() { return new FakeGain(); }
    async close() {}
  }
  class FakeMediaStream {
    constructor(tracks) { this.tracks = tracks; }
    getTracks() { return this.tracks; }
  }
  const sandbox = {
    window: null,
    navigator: { mediaDevices },
    performance: { now: () => Date.now() },
    Date,
    setTimeout,
    clearTimeout,
    Float32Array,
    Int16Array,
    MediaStream: FakeMediaStream,
    AudioContext: FakeContext
  };
  sandbox.window = sandbox;
  sandbox.window.webkitAudioContext = FakeContext;
  vm.createContext(sandbox);
  vm.runInContext(AUDIO_SOURCE, sandbox, { filename: 'audio.js' });
  return sandbox.window.AudioEngine;
}

const tick = () => new Promise((resolve) => setImmediate(resolve));

test('Stop during a delayed system-audio request stops all tracks and does not attach', async () => {
  let resolveDisplay;
  const getDisplayMedia = () => new Promise((resolve) => { resolveDisplay = resolve; });
  const Engine = loadAudioEngine({ getDisplayMedia, getUserMedia: async () => { throw new Error('unused'); } });
  const statuses = [];
  const engine = new Engine({ onStatus: (s) => statuses.push(s) });
  const pending = engine.start({ mic: false, system: true });
  await tick();
  await engine.stop();
  const media = makeStream();
  resolveDisplay(media.stream);
  const result = await pending;
  assert.equal(media.audio.stopped, true, 'audio track must be stopped when start is abandoned');
  assert.equal(media.video.stopped, true);
  assert.equal(result.started.length, 0);
  assert.equal(engine.pipelines.length, 0);
  assert.equal(engine.running, false);
  assert.equal(statuses.some((s) => s.channel === 'them' && s.state === 'on'), false);
});

test('Stop during a delayed microphone request stops all tracks and does not attach', async () => {
  let resolveMic;
  const getUserMedia = () => new Promise((resolve) => { resolveMic = resolve; });
  const Engine = loadAudioEngine({ getDisplayMedia: async () => { throw new Error('unused'); }, getUserMedia });
  const statuses = [];
  const engine = new Engine({ onStatus: (s) => statuses.push(s) });
  const pending = engine.start({ mic: true, system: false });
  await tick();
  await engine.stop();
  const media = makeStream();
  resolveMic(media.stream);
  const result = await pending;
  assert.equal(media.audio.stopped, true, 'microphone track must be stopped when start is abandoned');
  assert.equal(result.started.length, 0);
  assert.equal(engine.pipelines.length, 0);
  assert.equal(engine.running, false);
  assert.equal(statuses.some((s) => s.channel === 'you' && s.state === 'on'), false);
});
