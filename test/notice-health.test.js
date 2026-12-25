'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { SpeechHealth } = require('../src/speech-health');
const { AudioHealth } = require('../src/audio-health');

test('a visible warning is raised after three consecutive transcription failures and clears on success', () => {
  let warnings = 0;
  let recoveries = 0;
  const health = new SpeechHealth({
    threshold: 3,
    onWarning: (message) => { warnings++; assert.match(message, /transcri/i); },
    onRecover: () => { recoveries++; }
  });
  health.failed();
  health.failed();
  assert.equal(warnings, 0);
  health.failed();
  assert.equal(warnings, 1);
  health.failed();
  assert.equal(warnings, 1, 'Warning should not repeat on every later failure.');
  health.succeeded();
  assert.equal(recoveries, 1);
  health.failed();
  health.failed();
  assert.equal(warnings, 1, 'Failure count should restart after a success.');
  health.failed();
  assert.equal(warnings, 2);
  health.reset();
  health.failed();
  health.failed();
  assert.equal(warnings, 2);
  health.failed();
  assert.equal(warnings, 3);
});

test('system audio trouble is called out while the microphone keeps working', () => {
  const health = new AudioHealth();
  health.startResult({ started: ['you'], errors: ['System audio: NotAllowedError'] });
  assert.equal(health.has('you'), true);
  assert.equal(health.has('them'), false);
  assert.match(health.notice(), /system audio.*microphone/i);

  health.status({ channel: 'you', state: 'on' });
  health.status({ channel: 'them', state: 'on' });
  health.startResult({ started: ['you', 'them'], errors: [] });
  assert.equal(health.notice(), '');

  health.status({ channel: 'them', state: 'ended' });
  assert.equal(health.has('you'), true);
  assert.match(health.notice(), /system audio ended.*microphone/i);

  health.stop();
  assert.equal(health.notice(), '');
  assert.equal(health.has('you'), false);
});
test('the overlay has a visible notice element wired to health events', () => {
  const root = path.join(__dirname, '..', 'src');
  const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(root, 'styles.css'), 'utf8');
  const js = fs.readFileSync(path.join(root, 'renderer.js'), 'utf8');
  assert.match(html, /id="healthNotice"/);
  assert.match(html, /src="audio-health\.js"/);
  assert.match(css, /\.health-notice\s*\{/);
  assert.match(js, /event\.type === 'health'/);
  assert.match(js, /els\.healthNotice\.hidden = !message/);
});
