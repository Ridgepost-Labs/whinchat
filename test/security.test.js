'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { SettingsStore } = require('../src/settings-store');
const { ROOT, tempDir, listFiles } = require('./support/helpers');

const mainSource = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
const settingsSource = fs.readFileSync(path.join(ROOT, 'src', 'settings-store.js'), 'utf8');
const htmlSource = fs.readFileSync(path.join(ROOT, 'src', 'index.html'), 'utf8');
const rendererSource = fs.readFileSync(path.join(ROOT, 'src', 'renderer.js'), 'utf8');

test('the window uses context isolation, sandbox, no Node, strict CSP, and navigation blocking', () => {
  assert.match(mainSource, /contextIsolation:\s*true/);
  assert.match(mainSource, /sandbox:\s*true/);
  assert.match(mainSource, /nodeIntegration:\s*false/);
  assert.match(mainSource, /webSecurity:\s*true/);
  assert.match(htmlSource, /connect-src 'none'/);
  assert.match(htmlSource, /object-src 'none'/);
  assert.match(htmlSource, /frame-ancestors 'none'/);
  assert.match(htmlSource, /script-src 'self'/);
  assert.match(mainSource, /setWindowOpenHandler\(\(\) => \(\{ action: 'deny' \}\)\)/);
  assert.match(mainSource, /will-navigate/);
  assert.match(mainSource, /will-download/);
  assert.match(mainSource, /setDisplayMediaRequestHandler/);
  assert.match(mainSource, /setPermissionRequestHandler/);
  assert.match(mainSource, /setPermissionCheckHandler/);
  assert.match(mainSource, /permission === 'media'\) return callback\(mediaAllowed\(\) && !types\.includes\('video'\)\)/);
  assert.match(mainSource, /permission === 'display-capture' \|\| permission === 'audioCapture'\) return callback\(mediaAllowed\(\)\)/);
  assert.match(mainSource, /noticeAccepted/);
});

test('overlay protection is on and file content is rendered through textContent, never HTML', () => {
  assert.match(mainSource, /setContentProtection\(Boolean\(settings\.contentProtection\)\)/);
  assert.match(settingsSource, /contentProtection:\s*true/);
  assert.match(rendererSource, /passage\.textContent = item\.text/);
  assert.match(rendererSource, /filename\.textContent = item\.fileName/);
  assert.match(rendererSource, /heardText\.textContent = question/);
  assert.doesNotMatch(rendererSource, /\.innerHTML\s*=/);
  assert.doesNotMatch(rendererSource, /insertAdjacentHTML|document\.write|eval\(/);
});

test('IPC handlers check the sender and preload exposes only narrow methods', () => {
  assert.match(mainSource, /function trustedEvent\(event\)/);
  assert.match(mainSource, /event\.sender !== win\.webContents/);
  assert.match(mainSource, /frame === win\.webContents\.mainFrame/);
  assert.match(mainSource, /if \(!trustedEvent\(event\)\) throw new Error/);
  assert.match(mainSource, /if \(!trustedEvent\(event\)\) return/);
  const preload = fs.readFileSync(path.join(ROOT, 'preload.js'), 'utf8');
  assert.match(preload, /contextBridge\.exposeInMainWorld\('desktopApi'/);
  assert.doesNotMatch(preload, /exposeInMainWorld\('desktopApi',\s*ipcRenderer\)/);
  assert.doesNotMatch(preload, /sendSync|invoke\('app:quit'|openExternal/);
});

test('application code has no console logging and writes no file text', () => {
  const files = ['main.js', 'preload.js', ...fs.readdirSync(path.join(ROOT, 'src')).filter((n) => n.endsWith('.js')).map((n) => path.join('src', n))];
  for (const rel of files) {
    const text = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.doesNotMatch(text, /console\.(log|info|warn|error|debug)\s*\(/, rel + ' must not log');
  }
  assert.doesNotMatch(mainSource, /writeFile|appendFile|createWriteStream/);
  assert.match(mainSource, /clipboard\.writeText\(passage\.text\)/);
});

test('settings store saves only known settings and keeps the notice timestamp local', () => {
  const dir = tempDir('whinchat-settings-');
  try {
    const store = new SettingsStore(dir);
    store.load();
    const saved = store.patch({
      contentProtection: true,
      bounds: { x: 10, y: 20, width: 500, height: 600 },
      fileContents: 'must-not-be-saved',
      transcript: 'must-not-be-saved',
      shortcuts: { toggleOverlay: 'Ctrl+Alt+F9' }
    });
    assert.equal('fileContents' in saved, false);
    assert.equal('transcript' in saved, false);
    assert.equal(saved.bounds.width, 500);
    const files = listFiles(dir);
    assert.deepEqual(files.map((f) => path.basename(f)), ['settings.json']);
    const raw = fs.readFileSync(files[0], 'utf8');
    assert.doesNotMatch(raw, /must-not-be-saved/);
    assert.match(raw, /contentProtection/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Ollama and whisper contacts are loopback-only and do not use https clients', () => {
  const ollama = fs.readFileSync(path.join(ROOT, 'src', 'ollama-client.js'), 'utf8');
  const whisper = fs.readFileSync(path.join(ROOT, 'src', 'whisper-service.js'), 'utf8');
  assert.match(ollama, /const OLLAMA_HOST = '127\.0\.0\.1'/);
  assert.match(whisper, /const WHISPER_HOST = '127\.0\.0\.1'/);
  assert.doesNotMatch(ollama, /require\('https'\)|https\.request/);
  assert.doesNotMatch(whisper, /require\('https'\)|https\.request/);
  assert.doesNotMatch(ollama, /followRedirects|maxRedirects/);
  assert.match(ollama, /res\.statusCode >= 300 && res\.statusCode < 400/);
  assert.match(ollama, /path: '\/api\/embed'/);
  assert.match(mainSource, /webRequest\.onBeforeRequest\([\s\S]*?callback\(\{ cancel: true \}\)/);
});
