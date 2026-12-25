'use strict';

// Runs the unpacked packaged app from dist\win-unpacked with a temporary settings
// folder. This opens a window, so ask for approval before running it.

const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { connectToPage } = require('./support/cdp');
const {
  ROOT, FIXTURES, SUPPORT, readWavPcm, tempDir, wait, waitFor, freePort, imageRunning, processExists
} = require('./support/helpers');

const EXE = path.join(ROOT, 'dist', 'win-unpacked', 'Whinchat.exe');
const DEFAULT_SHORTCUTS = {
  toggleOverlay: 'CommandOrControl+Alt+F9',
  toggleListening: 'CommandOrControl+Alt+F10',
  searchLast: 'CommandOrControl+Alt+F11',
  panicHide: 'CommandOrControl+Alt+F12'
};

function walkFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, out);
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

function scanSettingsFolder(userData, markers, pcm) {
  const files = walkFiles(userData);
  const hits = [];
  const audioHits = [];
  let best = { off: 0, count: 0 };
  for (let off = 0; off + 512 <= pcm.length; off += 256) {
    let count = 0;
    for (let i = 0; i < 512; i++) if (pcm[off + i] !== 0) count++;
    if (count > best.count) best = { off, count };
  }
  const audioSignature = pcm.subarray(best.off, best.off + 512);
  const audioExt = /\.(wav|pcm|mp3|m4a|ogg|flac|webm|opus)$/i;
  for (const file of files) {
    const buf = fs.readFileSync(file);
    const hay = (buf.toString('latin1') + '\n' + buf.toString('utf16le')).toLowerCase();
    for (const marker of markers) {
      if (hay.includes(marker.toLowerCase())) hits.push(path.relative(userData, file) + ': ' + marker);
    }
    if (audioExt.test(file)) audioHits.push(path.relative(userData, file) + ': audio extension');
    if (audioSignature.length && buf.indexOf(audioSignature) !== -1) audioHits.push(path.relative(userData, file) + ': raw speech audio');
  }
  return { files, hits, audioHits };
}

function writeSettings(userData, docsFolder) {
  const settings = {
    folderPath: docsFolder,
    contentProtection: false,
    matchByMeaning: false,
    microphone: false,
    noticeAccepted: true,
    noticeAcceptedAt: new Date().toISOString(),
    shortcuts: DEFAULT_SHORTCUTS,
    bounds: { x: 80, y: 80, width: 500, height: 660 }
  };
  fs.writeFileSync(path.join(userData, 'settings.json'), JSON.stringify(settings, null, 2));
}

async function quitApp(child, cdp) {
  try { cdp.close(); } catch { /* ignore */ }
  if (child.exitCode === null) {
    try { spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }); }
    catch { try { child.kill('SIGKILL'); } catch { /* ignore */ } }
    await wait(600);
  }
}

(async () => {
  if (!fs.existsSync(EXE)) throw new Error('Unpacked app not found: ' + EXE);
  const userData = tempDir('whinchat-packaged-user-');
  const docs = tempDir('whinchat-packaged-docs-');
  const bogusUserData = path.join(os.tmpdir(), 'whinchat-blocked-user-data-' + process.pid);
  fs.rmSync(bogusUserData, { recursive: true, force: true });
  fs.cpSync(FIXTURES, docs, { recursive: true });
  writeSettings(userData, docs);

  const port = await freePort();
  const child = spawn(EXE, [
    `--remote-debugging-port=${port}`,
    '--remote-debugging-address=127.0.0.1',
    `--user-data-dir=${userData}`
  ], {
    cwd: path.dirname(EXE),
    env: {
      ...process.env,
      WHINCHAT_USER_DATA: bogusUserData,
      WHINCHAT_WHISPER_SERVER: path.join(os.tmpdir(), 'missing-whisper-server.exe'),
      WHINCHAT_WHISPER_MODEL: path.join(os.tmpdir(), 'missing-ggml-small.en.bin'),
      WHINCHAT_OLLAMA_PORT: '1'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let stderr = '';
  child.stderr.on('data', (chunk) => { if (stderr.length < 4000) stderr += chunk.toString('utf8'); });
  let cdp;
  try {
    cdp = await connectToPage(port, 30000);
    await waitFor(() => cdp.evaluate('Boolean(window.desktopApi)'), 15000, 150);
    await waitFor(async () => {
      const st = await cdp.evaluate('window.desktopApi.getState()');
      return st && st.index && st.index.phase === 'ready' && st.index.fileCount === 16;
    }, 20000, 200);

    const st = await cdp.evaluate('window.desktopApi.getState()');
    assert.equal(st.brand.name, 'Whinchat');
    assert.equal(st.version, '1.0.0');
    assert.equal(path.resolve(st.settings.folderPath).toLowerCase(), path.resolve(docs).toLowerCase());
    const names = st.index.files.map((f) => f.name);
    for (const name of ['shipping-and-delivery.txt', 'returns.md', 'dealer-terms.docx', 'price-list.pdf']) {
      const file = st.index.files.find((f) => f.name === name);
      assert.ok(file && file.passageCount > 0, `packaged reader should index ${name}`);
    }
    assert.ok(st.index.passageCount >= 30, 'packaged reader should produce passages for every type');

    const searches = [
      ['What does the website contact form use?', 'website-snippet.txt'],
      ['What wind range is safe for the standard kite?', 'safety-checklist.md'],
      ['What is the highland delivery charge?', 'dealer-handbook.docx'],
      ['What is the price of the biggest kite?', 'price-list.pdf']
    ];
    for (const [query, expected] of searches) {
      const result = await cdp.evaluate(`window.desktopApi.searchTyped(${JSON.stringify(query)})`);
      assert.ok(result && result.found && result.results && result.results.length, 'search found result for ' + query);
      assert.equal(result.results[0].fileName, expected, 'packaged search reads ' + expected);
    }

    assert.equal(imageRunning('whisper-server.exe'), false, 'no whisper-server before Start');
    await cdp.evaluate("document.getElementById('listenBtn').click()");
    await waitFor(async () => {
      const state = await cdp.evaluate('window.desktopApi.getState()');
      return state.listening && state.listening.listening === true;
    }, 15000, 200);
    await waitFor(() => imageRunning('whisper-server.exe'), 6000, 150);

    const pcmBase64 = readWavPcm(path.join(SUPPORT, 'sample-question-16k.wav')).toString('base64');
    await cdp.evaluate(`(() => {
      const raw = atob(${JSON.stringify(pcmBase64)});
      const bytes = new Uint8Array(raw.length);
      for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
      const pcm = new Int16Array(bytes.buffer);
      window.desktopApi.sendUtterance('them', pcm, Date.now());
      return true;
    })()`);
    await waitFor(async () => {
      return (await cdp.evaluate("document.querySelector('.result .filename')?.textContent || ''")) === 'warranty-addendum.docx';
    }, 15000, 150);
    const passage = await cdp.evaluate("document.querySelector('.passage')?.textContent || ''");
    assert.match(passage, /registered|warranty|coverage/i);

    await cdp.evaluate("document.getElementById('listenBtn').click()");
    await waitFor(async () => {
      const state = await cdp.evaluate('window.desktopApi.getState()');
      return state.listening && state.listening.listening === false;
    }, 8000, 150);
    await waitFor(() => !imageRunning('whisper-server.exe'), 6000, 150);
    assert.equal(imageRunning('whisper-server.exe'), false, 'whisper-server stops cleanly');
    assert.equal(fs.existsSync(bogusUserData), false, 'blocked WHINCHAT_USER_DATA was ignored');

    await quitApp(child, cdp);
    cdp = null;
    const scanMarkers = [
      ...searches.map((item) => item[0]),
      'minimum order for dealers is twelve units',
      'warranty period of sixty',
      'What is the minimum order for dealers?',
      'What is the warranty period?',
      'registered owners receive',
      'highland delivery charge',
      'website contact form'
    ];
    const pcm = readWavPcm(path.join(SUPPORT, 'sample-question-16k.wav'));
    const folderScan = scanSettingsFolder(userData, scanMarkers, pcm);
    assert.deepEqual(folderScan.hits, [], 'settings folder held a search query, heard word, or file text');
    assert.deepEqual(folderScan.audioHits, [], 'settings folder held call audio');
    assert.ok(folderScan.files.length > 1, 'settings folder should contain settings.json and Electron technical files');
    assert.ok(folderScan.files.some((file) => path.basename(file) === 'settings.json'), 'settings.json should exist');
    console.log('settings-folder scan passed:');
    console.log('  files scanned=' + folderScan.files.length);
    console.log('  no search query, heard word, file text, or raw speech audio found');

    console.log('packaged unpacked app smoke passed:');
    console.log('  indexed files=' + st.index.fileCount + ' passages=' + st.index.passageCount);
    console.log('  searches passed=' + searches.length + ' (txt, md, docx, pdf)');
    console.log('  bundled speech transcribed sample-question-16k.wav and stopped cleanly');
    console.log('  blocked env vars ignored; temporary user-data used via --user-data-dir');
    console.log('  settings dir=' + userData);
  } catch (err) {
    if (stderr) console.error('STDERR:', stderr);
    throw err;
  } finally {
    if (cdp) await quitApp(child, cdp);
    else if (child.exitCode === null) { try { child.kill('SIGKILL'); } catch { /* ignore */ } }
    fs.rmSync(userData, { recursive: true, force: true });
    fs.rmSync(docs, { recursive: true, force: true });
    fs.rmSync(bogusUserData, { recursive: true, force: true });
  }
})().catch((err) => { console.error(err.stack || err); process.exit(1); });