'use strict';

// Short windowed checks, approved for this build. No sound is played, no microphone
// is used, and no system audio is captured: speech is fed as in-memory PCM from
// computer-made WAV files into the same local pipeline the renderer uses.

const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { connectToPage } = require('./support/cdp');
const {
  ROOT, FIXTURES, SUPPORT, readWavPcm, tempDir, wait, waitFor,
  freePort, listFiles, imageRunning
} = require('./support/helpers');

const ELECTRON = require('electron');

const DEFAULT_SHORTCUTS = {
  toggleOverlay: 'CommandOrControl+Alt+F9',
  toggleListening: 'CommandOrControl+Alt+F10',
  searchLast: 'CommandOrControl+Alt+F11',
  panicHide: 'CommandOrControl+Alt+F12'
};

function writeSettings(userData, extra = {}) {
  const settings = {
    folderPath: FIXTURES,
    contentProtection: false,
    matchByMeaning: true,
    microphone: false,
    noticeAccepted: false,
    noticeAcceptedAt: '',
    shortcuts: DEFAULT_SHORTCUTS,
    bounds: { x: 80, y: 80, width: 500, height: 660 },
    ...extra
  };
  fs.writeFileSync(path.join(userData, 'settings.json'), JSON.stringify(settings, null, 2));
}

async function startApp(userData, envExtra = {}) {
  const port = await freePort();
  const child = spawn(ELECTRON, ['.', `--remote-debugging-port=${port}`, '--remote-debugging-address=127.0.0.1'], {
    cwd: ROOT,
    env: { ...process.env, WHINCHAT_USER_DATA: userData, ...envExtra },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let stderr = '';
  child.stderr.on('data', (chunk) => { if (stderr.length < 4000) stderr += chunk.toString('utf8'); });
  const cdp = await connectToPage(port, 25000);
  await waitFor(() => cdp.evaluate('Boolean(window.desktopApi)'), 12000, 150);
  return { child, cdp, port, stderr: () => stderr };
}

async function quitApp(ctx) {
  try { ctx.cdp.close(); } catch { /* ignore */ }
  if (ctx.child.exitCode === null) {
    try {
      spawnSync('taskkill', ['/PID', String(ctx.child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    } catch {
      try { ctx.child.kill('SIGKILL'); } catch { /* ignore */ }
    }
    await wait(600);
  }
}

function appState(cdp) {
  return cdp.evaluate('window.desktopApi.getState()');
}

function text(cdp, selector) {
  return cdp.evaluate(`(() => { const n = document.querySelector(${JSON.stringify(selector)}); return n ? n.textContent : null; })()`);
}

function count(cdp, selector) {
  return cdp.evaluate(`document.querySelectorAll(${JSON.stringify(selector)}).length`);
}

function scanForMarkers(dir, markers) {
  const hits = [];
  for (const file of listFiles(dir)) {
    let buffer;
    try { buffer = fs.readFileSync(file); } catch { continue; }
    const hay = buffer.toString('latin1') + '\n' + buffer.toString('utf16le');
    for (const marker of markers) {
      if (hay.includes(marker)) hits.push({ file: path.basename(file), marker: marker.slice(0, 28) });
    }
  }
  return hits;
}

async function offlineWindowTest() {
  const userData = tempDir('whinchat-window-offline-');
  const unusedPort = await freePort();
  writeSettings(userData, { noticeAccepted: false });
  const ctx = await startApp(userData, {
    WHINCHAT_OLLAMA_PORT: String(unusedPort),
    WHINCHAT_WHISPER_SERVER: path.join(userData, 'missing', 'whisper-server.exe'),
    WHINCHAT_WHISPER_MODEL: path.join(userData, 'missing', 'ggml-small.en.bin')
  });
  const cdp = ctx.cdp;
  try {
    const networkLoads = [];
    cdp.on('Network.requestWillBeSent', (params) => {
      if (params && params.request && params.request.url) networkLoads.push(params.request.url);
    });
    await cdp.send('Network.enable');
    await cdp.send('Page.reload', { ignoreCache: true });
    await waitFor(() => cdp.evaluate('Boolean(window.desktopApi)'), 12000, 150);
    await waitFor(async () => {
      const st = await appState(cdp);
      return st && st.index && st.index.phase === 'ready' && st.index.fileCount === 16;
    }, 15000, 200);

    const loaded = await appState(cdp);
    assert.equal(loaded.brand.name, 'Whinchat');
    assert.equal(loaded.brand.publisher, 'Ridgepost Labs');
    assert.equal(loaded.index.fileCount, 16);
    assert.equal(loaded.index.skippedCount, 2);
    const localOnly = networkLoads.every((url) => url.startsWith('file://') || url.startsWith('devtools://'));
    assert.equal(localOnly, true, 'Renderer loaded a non-local URL: ' + networkLoads.join(', '));
    const fetchOutcome = await cdp.evaluate("fetch('https://example.com/').then(() => 'ok').catch(() => 'blocked')");
    assert.equal(fetchOutcome, 'blocked');

    assert.equal(await cdp.evaluate("document.getElementById('liveBadge').hidden"), true);
    assert.match(await text(cdp, '#listenStatus'), /local speech not installed/i);

    const preNotice = await cdp.evaluate('window.desktopApi.startListening()');
    assert.equal(preNotice.ok, false);
    assert.equal(preNotice.code, 'NOTICE_REQUIRED');
    await cdp.evaluate("window.desktopApi.sendUtterance('them', new Int16Array(16000), Date.now())");
    await wait(600);
    assert.equal(await cdp.evaluate("document.getElementById('heardRow').hidden"), true);
    assert.equal(await cdp.evaluate("document.getElementById('liveBadge').hidden"), true);

    await cdp.evaluate(`(() => {
      const input = document.getElementById('searchInput');
      input.value = 'How many days does the warranty policy give from delivery?';
      document.getElementById('searchForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      return true;
    })()`);
    await waitFor(async () => (await text(cdp, '.result .filename')) === 'warranty-policy.txt', 8000, 150);
    const meta = await text(cdp, '#resultMeta');
    assert.match(meta, /keyword/);
    assert.doesNotMatch(meta, /meaning/);

    await cdp.evaluate("document.getElementById('listenBtn').click()");
    await waitFor(() => cdp.evaluate("!document.getElementById('noticeModal').hidden"), 3000, 100);
    const noticeText = await text(cdp, '#noticeModal');
    assert.match(noticeText, /everyone's consent/i);
    assert.match(noticeText, /exams, tests/i);
    assert.match(noticeText, /outside help is not allowed/i);
    await cdp.evaluate("document.getElementById('noticeAcceptBtn').click()");
    await waitFor(async () => {
      const st = await appState(cdp);
      return st.settings.noticeAccepted === true && st.listening.listening === false;
    }, 8000, 150);
    await wait(500);
    const afterAccept = await appState(cdp);
    assert.equal(afterAccept.listening.listening, false);
    assert.equal(afterAccept.listening.speechInstalled, false);
    assert.equal(await cdp.evaluate("document.getElementById('liveBadge').hidden"), true);

    await cdp.evaluate(`(() => {
      const input = document.getElementById('searchInput');
      input.value = 'How do I repair a torn sail?';
      document.getElementById('searchForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      return true;
    })()`);
    await waitFor(async () => (await text(cdp, '.result .filename')) === 'repair-guide.pdf', 8000, 150);
    assert.match(await text(cdp, '.result .locator'), /Page 1/);
    assert.ok((await count(cdp, '.result')).between ? true : (await count(cdp, '.result')) >= 1);

    const shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(require('os').tmpdir(), 'whinchat-window.png'), Buffer.from(shot.data, 'base64'));
  } finally {
    await quitApp(ctx);
  }

  const markers = [
    'manufacturing defects for thirty',
    'wholesale discount of thirty-five',
    'How many days does the warranty policy',
    'How do I repair a torn sail?',
    'The safe wind range for the standard kite'
  ];
  const hits = scanForMarkers(userData, markers);
  assert.deepEqual(hits, [], 'File text or typed searches were found on disk.');
  fs.rmSync(userData, { recursive: true, force: true });
  return { networkLoads: undefined, screenshot: path.join(require('os').tmpdir(), 'whinchat-window.png') };
}

async function liveSpeechWindowTest() {
  const userData = tempDir('whinchat-window-live-');
  const unusedPort = await freePort();
  writeSettings(userData, { noticeAccepted: true, noticeAcceptedAt: new Date().toISOString() });
  const ctx = await startApp(userData, { WHINCHAT_OLLAMA_PORT: String(unusedPort) });
  const cdp = ctx.cdp;
  const latencies = [];
  try {
    await waitFor(async () => {
      const st = await appState(cdp);
      return st && st.index && st.index.phase === 'ready' && st.index.fileCount === 16;
    }, 15000, 200);
    assert.equal(imageRunning('whisper-server.exe'), false, 'No whisper-server should exist before Start.');

    await cdp.evaluate("document.getElementById('listenBtn').click()");
    await waitFor(async () => {
      const st = await appState(cdp);
      return st.listening.listening === true;
    }, 12000, 200);
    await wait(1200);
    const afterStart = await appState(cdp);
    assert.equal(afterStart.listening.listening, true, 'Audio start should stay on after the notice.');
    assert.match(await text(cdp, '#listenStatus'), /Listening to system audio/);
    await waitFor(() => imageRunning('whisper-server.exe'), 4000, 150);
    assert.equal(await cdp.evaluate("document.getElementById('liveBadge').hidden"), false);

    const sendSpeech = async (file) => {
      const base64 = readWavPcm(path.join(SUPPORT, file)).toString('base64');
      return cdp.evaluate(`(() => {
        const raw = atob(${JSON.stringify(base64)});
        const bytes = new Uint8Array(raw.length);
        for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
        const pcm = new Int16Array(bytes.buffer);
        const endedAt = Date.now();
        window.desktopApi.sendUtterance('them', pcm, endedAt);
        return endedAt;
      })()`);
    };

    const firstSent = await sendSpeech('sample-dealers-16k.wav');
    await waitFor(async () => (await text(cdp, '.result .filename')) === 'dealer-handbook.docx', 10000, 120);
    const firstLatency = Date.now() - firstSent;
    latencies.push(firstLatency);
    const firstPassage = await text(cdp, '.passage');
    assert.match(firstPassage, /minimum order 12 units/i);
    assert.match(await text(cdp, '#heardText'), /minimum order for dealers/i);
    const firstMeta = await text(cdp, '#resultMeta');
    const shownMatch = firstMeta.match(/shown in ([0-9.]+) s/);
    assert.ok(shownMatch, 'Result should report its real shown time.');
    assert.ok(Number(shownMatch[1]) < 4.5, 'Live result should be shown promptly: ' + firstMeta);

    await cdp.evaluate("document.getElementById('pinBtn').click()");
    assert.equal(await cdp.evaluate("document.getElementById('pinBtn').getAttribute('aria-pressed')"), 'true');

    const secondSent = await sendSpeech('sample-question-16k.wav');
    await waitFor(() => cdp.evaluate("!document.getElementById('pendingBanner').hidden"), 10000, 120);
    latencies.push(Date.now() - secondSent);
    assert.equal(await text(cdp, '#pendingBanner'), 'New question heard');
    assert.equal(await text(cdp, '.result .filename'), 'dealer-handbook.docx');
    assert.equal(await text(cdp, '.passage'), firstPassage);
    assert.match(await text(cdp, '#heardText'), /warranty period/i);

    await cdp.evaluate("document.getElementById('pendingBanner').click()");
    await waitFor(async () => (await text(cdp, '.result .filename')) === 'warranty-addendum.docx', 4000, 100);
    assert.equal(await cdp.evaluate("document.getElementById('pinBtn').getAttribute('aria-pressed')"), 'false');
    assert.equal(await cdp.evaluate("document.getElementById('pendingBanner').hidden"), true);

    await cdp.evaluate(`(() => {
      const input = document.getElementById('searchInput');
      input.value = 'How many days does the warranty policy give from delivery?';
      document.getElementById('searchForm').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      return true;
    })()`);
    await waitFor(async () => (await text(cdp, '.result .filename')) === 'warranty-policy.txt', 8000, 120);

    await cdp.evaluate("document.getElementById('listenBtn').click()");
    await waitFor(async () => {
      const st = await appState(cdp);
      return st.listening.listening === false;
    }, 6000, 150);
    await waitFor(() => !imageRunning('whisper-server.exe'), 6000, 150);
    assert.equal(imageRunning('whisper-server.exe'), false);
    await waitFor(() => cdp.evaluate("document.getElementById('heardRow').hidden"), 3000, 100);
    assert.equal(await text(cdp, '.result .filename'), 'warranty-policy.txt');
  } finally {
    await quitApp(ctx);
  }

  const markers = [
    'minimum order for dealers is twelve units',
    'warranty period of sixty',
    'What is the minimum order for dealers?',
    'What is the warranty period?'
  ];
  const hits = scanForMarkers(userData, markers);
  assert.deepEqual(hits, [], 'Heard words or file text were found on disk.');
  fs.rmSync(userData, { recursive: true, force: true });
  return { latenciesMs: latencies };
}

async function raceWindowTest() {
  const userData = tempDir('whinchat-window-race-');
  const unusedPort = await freePort();
  writeSettings(userData, { noticeAccepted: true, noticeAcceptedAt: new Date().toISOString() });
  const ctx = await startApp(userData, { WHINCHAT_OLLAMA_PORT: String(unusedPort) });
  const cdp = ctx.cdp;
  try {
    await waitFor(async () => {
      const st = await appState(cdp);
      return st && st.index && st.index.phase === 'ready' && st.index.fileCount === 16;
    }, 15000, 200);

    await cdp.evaluate(`(() => {
      window.__resolveAudioStart = null;
      window.AudioEngine.prototype.start = function () {
        return new Promise((resolve) => {
          window.__resolveAudioStart = () => resolve({ started: ['them'], errors: [] });
        });
      };
      return true;
    })()`);

    await cdp.evaluate("document.getElementById('listenBtn').click()");
    await waitFor(() => cdp.evaluate("typeof window.__resolveAudioStart === 'function'"), 12000, 120);
    assert.match(await text(cdp, '#listenBtn'), /Stop listening|Cancel start/);
    await cdp.evaluate("document.getElementById('listenBtn').click()");
    await waitFor(async () => (await appState(cdp)).listening.listening === false, 6000, 150);
    await cdp.evaluate('window.__resolveAudioStart()');
    await wait(700);
    const after = await appState(cdp);
    assert.equal(after.listening.listening, false);
    assert.equal(await cdp.evaluate("document.getElementById('liveBadge').hidden"), true);
    assert.equal(await text(cdp, '#listenBtn'), 'Start listening');
    await waitFor(() => !imageRunning('whisper-server.exe'), 6000, 150);
    assert.equal(imageRunning('whisper-server.exe'), false);
  } finally {
    await quitApp(ctx);
  }
  fs.rmSync(userData, { recursive: true, force: true });
}

async function singleInstanceWindowTest() {
  const userData = tempDir('whinchat-window-single-');
  const unusedPort = await freePort();
  writeSettings(userData, { noticeAccepted: true, noticeAcceptedAt: new Date().toISOString() });
  const ctx = await startApp(userData, { WHINCHAT_OLLAMA_PORT: String(unusedPort) });
  const cdp = ctx.cdp;
  let second = null;
  try {
    await waitFor(async () => {
      const st = await appState(cdp);
      return st && st.index && st.index.phase === 'ready' && st.index.fileCount === 16;
    }, 15000, 200);
    const mainSource = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
    assert.match(mainSource, /requestSingleInstanceLock/);
    assert.match(mainSource, /on\('second-instance'[\s\S]{0,400}showWindow\(true\)/);
    second = spawn(ELECTRON, ['.'], {
      cwd: ROOT,
      env: { ...process.env, WHINCHAT_USER_DATA: userData, WHINCHAT_OLLAMA_PORT: String(unusedPort) },
      stdio: 'ignore'
    });
    await waitFor(() => second.exitCode !== null, 8000, 120);
    assert.equal((await appState(cdp)).windowVisible, true);
    assert.ok(await cdp.evaluate('Boolean(window.desktopApi)'), 'The first instance should still be open.');
  } finally {
    if (second && second.exitCode === null) {
      try { spawnSync('taskkill', ['/PID', String(second.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }); } catch { /* ignore */ }
    }
    await quitApp(ctx);
  }
  fs.rmSync(userData, { recursive: true, force: true });
}

(async () => {
  const offline = await offlineWindowTest();
  console.log('offline window checks passed', offline.screenshot);
  const live = await liveSpeechWindowTest();
  console.log('live speech window checks passed; latencies ms:', live.latenciesMs.join(', '));
  await raceWindowTest();
  console.log('Stop-during-start window race check passed');
  await singleInstanceWindowTest();
  console.log('Single-instance reveal check passed');
})().catch((err) => {
  console.error(err && err.stack ? err.stack : err);
  process.exit(1);
});
