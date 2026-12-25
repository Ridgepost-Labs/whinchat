'use strict';

const {
  app, BrowserWindow, ipcMain, globalShortcut, Tray, Menu, nativeImage,
  session, screen, desktopCapturer, dialog, shell, clipboard
} = require('electron');
const path = require('path');
const { pathToFileURL } = require('url');
const BRAND = require('./src/brand');
const { SettingsStore } = require('./src/settings-store');
const { SearchEngine, IndexManager } = require('./src/file-index');
const { SemanticIndex } = require('./src/semantic');
const { WhisperService } = require('./src/whisper-service');
const { QuestionTracker } = require('./src/question-finder');
const { HeardMemory } = require('./src/heard-memory');
const { SpeechHealth } = require('./src/speech-health');
const { resolveIndexedOpenPath } = require('./src/open-guard');

const APP_URL = pathToFileURL(path.join(__dirname, 'src', 'index.html')).href;
const APP_PATH = path.resolve(__dirname, 'src', 'index.html').toLowerCase();

app.setName(BRAND.APP_NAME);
app.setAppUserModelId(BRAND.APP_ID);
if (!app.isPackaged && process.env[BRAND.ENV_PREFIX + '_USER_DATA']) {
  try { app.setPath('userData', process.env[BRAND.ENV_PREFIX + '_USER_DATA']); } catch { /* ignore */ }
}
app.commandLine.appendSwitch('disable-background-networking');
app.commandLine.appendSwitch('disable-component-update');
app.commandLine.appendSwitch('disable-domain-reliability');
app.commandLine.appendSwitch('disable-http-cache');
app.commandLine.appendSwitch('disable-features', 'MediaRouter,Translate,OptimizationHints');

let win = null;
let tray = null;
let isQuitting = false;
let settingsStore = null;
let settings = null;
let engine = null;
let semantic = null;
let indexManager = null;
let indexState = { phase: 'idle', folderPath: '', fileCount: 0, passageCount: 0, skippedCount: 0, skipped: [], files: [] };
let shortcutStatus = {};
let boundsTimer = null;
let captureArmed = false;
let whisper = null;
let questionTracker = new QuestionTracker();
let heardMemory = new HeardMemory({
  tracker: questionTracker,
  onExpire: (piece) => {
    if (listening) sendEvent('heard-clear', { id: piece.id, text: piece.text });
  }
});
let speechHealth = new SpeechHealth({
  threshold: 3,
  onWarning: (message) => { if (listening) sendEvent('health', { kind: 'transcription', state: 'warning', message }); },
  onRecover: () => { if (listening) sendEvent('health', { kind: 'transcription', state: 'ok' }); }
});
let listening = false;
let startingListening = false;
let listeningEpoch = 0;
let utteranceQueues = new Map();
let searchSeq = 0;

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!win || win.isDestroyed()) {
      if (app.isReady()) createWindow();
      return;
    }
    try { if (win.isMinimized()) win.restore(); } catch { /* ignore */ }
    showWindow(true);
  });
}

function isAppUrl(raw) {
  if (typeof raw !== 'string' || !raw) return false;
  try {
    const url = new URL(raw);
    if (url.protocol !== 'file:') return false;
    let pathname = decodeURIComponent(url.pathname);
    pathname = pathname.replace(/^\/([A-Za-z]:)/, '$1').replace(/\//g, '\\').toLowerCase();
    return pathname === APP_PATH;
  } catch {
    return false;
  }
}

function trustedEvent(event) {
  if (!win || win.isDestroyed() || !event || event.sender !== win.webContents) return false;
  const frame = event.senderFrame;
  return Boolean(frame && frame === win.webContents.mainFrame && isAppUrl(frame.url));
}

function handle(channel, fn) {
  ipcMain.handle(channel, async (event, ...args) => {
    if (!trustedEvent(event)) throw new Error('Untrusted sender.');
    return fn(event, ...args);
  });
}

function onTrusted(channel, fn) {
  ipcMain.on(channel, (event, ...args) => {
    if (!trustedEvent(event)) return;
    fn(event, ...args);
  });
}

function sendEvent(type, payload) {
  if (win && !win.isDestroyed()) win.webContents.send('app:event', { type, ...(payload || {}) });
}

function publicSettings() {
  return {
    folderPath: settings.folderPath,
    contentProtection: settings.contentProtection,
    matchByMeaning: settings.matchByMeaning,
    microphone: settings.microphone,
    noticeAccepted: settings.noticeAccepted,
    shortcuts: { ...settings.shortcuts }
  };
}

function buildBounds(stored) {
  const workAreas = screen.getAllDisplays().map((d) => d.workArea);
  const primary = screen.getPrimaryDisplay().workArea;
  const fallback = () => {
    const width = Math.min(460, Math.max(340, primary.width - 32));
    const height = Math.min(640, Math.max(420, primary.height - 64));
    return { width, height, x: primary.x + primary.width - width - 20, y: primary.y + 24 };
  };
  if (!stored) return fallback();
  let best = null;
  let bestArea = 0;
  for (const area of workAreas) {
    const left = Math.max(stored.x, area.x);
    const top = Math.max(stored.y, area.y);
    const right = Math.min(stored.x + stored.width, area.x + area.width);
    const bottom = Math.min(stored.y + stored.height, area.y + area.height);
    const w = Math.max(0, right - left);
    const h = Math.max(0, bottom - top);
    if (w * h > bestArea) { bestArea = w * h; best = area; }
  }
  if (!best || bestArea < 80 * 80) return fallback();
  const width = Math.min(stored.width, best.width);
  const height = Math.min(stored.height, best.height);
  const x = Math.min(Math.max(stored.x, best.x), best.x + best.width - width);
  const y = Math.min(Math.max(stored.y, best.y), best.y + best.height - height);
  return { x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) };
}

function keepOnScreen() {
  if (!win || win.isDestroyed()) return;
  const next = buildBounds(win.getBounds());
  const cur = win.getBounds();
  if (next.x !== cur.x || next.y !== cur.y || next.width !== cur.width || next.height !== cur.height) {
    win.setBounds(next);
  }
}

function queueBoundsSave() {
  clearTimeout(boundsTimer);
  boundsTimer = setTimeout(() => {
    if (!win || win.isDestroyed() || !settings) return;
    const b = win.getBounds();
    settings = settingsStore.patch({ bounds: b });
  }, 300);
}

function applyContentProtection() {
  if (!win || win.isDestroyed()) return;
  try { win.setContentProtection(Boolean(settings.contentProtection)); } catch { /* best effort */ }
}

function trayImage(listening) {
  const name = listening ? 'tray-listening.png' : 'tray-idle.png';
  let img = nativeImage.createFromPath(path.join(__dirname, 'assets', name));
  if (!img.isEmpty()) img = img.resize({ width: 16, height: 16 });
  return img;
}

function showWindow(focus) {
  if (!win || win.isDestroyed()) return;
  try { win.setAlwaysOnTop(true, 'screen-saver'); } catch { /* ignore */ }
  if (focus) { win.show(); win.focus(); } else { win.showInactive(); }
}

function toggleWindow() {
  if (!win || win.isDestroyed()) return;
  if (win.isVisible()) win.hide();
  else showWindow(false);
}

function openSettings() {
  if (!win || win.isDestroyed()) return;
  showWindow(true);
  sendEvent('command', { name: 'open-settings' });
}

function refreshTray(active = false) {
  if (!tray) return;
  try {
    tray.setImage(trayImage(active));
    tray.setToolTip(active ? `${BRAND.APP_NAME} — listening` : `${BRAND.APP_NAME} — not listening`);
    const menu = Menu.buildFromTemplate([
      { label: 'Show / Hide', click: () => toggleWindow() },
      { label: active ? 'Stop listening' : 'Start listening', click: () => toggleListeningFromShell() },
      { type: 'separator' },
      { label: 'Settings', click: () => openSettings() },
      { type: 'separator' },
      { label: `Quit ${BRAND.APP_NAME}`, click: () => { isQuitting = true; app.quit(); } }
    ]);
    tray.setContextMenu(menu);
  } catch { /* tray can be unavailable in some sessions */ }
}

function createTray() {
  if (tray) return;
  try {
    tray = new Tray(trayImage(false));
    tray.on('click', () => toggleWindow());
    refreshTray(false);
  } catch { tray = null; }
}

function prettyAccelerator(value) {
  return String(value || '').replace(/CommandOrControl/g, 'Ctrl').replace(/Control/g, 'Ctrl');
}

function registerShortcuts() {
  try { globalShortcut.unregisterAll(); } catch { /* ignore */ }
  shortcutStatus = {};
  const entries = [
    ['toggleOverlay', 'toggle-overlay'],
    ['toggleListening', 'toggle-listening'],
    ['searchLast', 'search-last'],
    ['panicHide', 'panic-hide']
  ];
  const used = new Map();
  for (const [key, action] of entries) {
    const accelerator = settings.shortcuts[key];
    const status = { accelerator, pretty: prettyAccelerator(accelerator), registered: false, reason: '' };
    const norm = accelerator.toLowerCase();
    if (used.has(norm)) {
      status.reason = 'Duplicate of another shortcut';
      shortcutStatus[key] = status;
      continue;
    }
    used.set(norm, key);
    try {
      const ok = globalShortcut.register(accelerator, () => onShortcut(action));
      status.registered = Boolean(ok);
      if (!ok) status.reason = 'Already in use by another program';
    } catch {
      status.reason = 'Invalid shortcut';
    }
    shortcutStatus[key] = status;
  }
  sendEvent('shortcuts', { shortcuts: shortcutStatus });
}

function onShortcut(action) {
  if (action === 'toggle-overlay') { toggleWindow(); return; }
  if (action === 'toggle-listening') { toggleListeningFromShell(); return; }
  if (action === 'search-last') { searchLastFromShortcut(); return; }
  if (action === 'panic-hide') {
    if (win && !win.isDestroyed()) win.hide();
    stopListening('panic').catch(() => {});
    sendEvent('command', { name: 'panic-hide' });
  }
}

async function chooseFolder() {
  const result = await dialog.showOpenDialog(win, {
    title: 'Choose a folder of your files',
    defaultPath: settings.folderPath || undefined,
    properties: ['openDirectory']
  });
  if (result.canceled || !result.filePaths || !result.filePaths.length) return { ok: false, canceled: true };
  const folderPath = result.filePaths[0];
  settings = settingsStore.patch({ folderPath });
  sendEvent('settings', { settings: publicSettings() });
  if (indexManager) indexManager.setFolder(folderPath).catch(() => {});
  return { ok: true, folderPath };
}

function speechInstalled() {
  try {
    const probe = whisper || new WhisperService();
    return probe.installed();
  } catch {
    return false;
  }
}

function listeningPayload() {
  return {
    listening,
    starting: startingListening,
    noticeAccepted: Boolean(settings && settings.noticeAccepted),
    speechInstalled: speechInstalled()
  };
}

function broadcastListening() {
  sendEvent('listening', listeningPayload());
  refreshTray(listening);
}

function stopCommand() {
  sendEvent('command', { name: 'stop-listening' });
}

async function performStartListening() {
  if (listening) return { ok: true };
  if (startingListening) return { ok: false, code: 'STARTING', error: 'Listening is already starting.' };
  if (!settings.noticeAccepted) return { ok: false, code: 'NOTICE_REQUIRED', error: 'Accept the notice before listening.' };
  startingListening = true;
  captureArmed = false;
  refreshTray(false);
  const epoch = ++listeningEpoch;
  const service = new WhisperService();
  whisper = service;
  service.on('exit', () => {
    if (whisper === service) handleUnexpectedWhisperExit();
  });
  try {
    await service.start();
    if (epoch !== listeningEpoch || !settings.noticeAccepted) {
      if (whisper === service) whisper = null;
      await service.stop().catch(() => {});
      return { ok: false, code: 'STOPPED', error: 'Listening was stopped.' };
    }
    heardMemory.clear();
    speechHealth.reset();
    utteranceQueues.clear();
    listening = true;
    startingListening = false;
    captureArmed = true;
    broadcastListening();
    return { ok: true };
  } catch (err) {
    if (whisper === service) whisper = null;
    await service.stop().catch(() => {});
    // A late failure belongs to this attempt only. If Stop or a newer Start has
    // advanced the epoch, never overwrite that newer state.
    if (epoch !== listeningEpoch) {
      return { ok: false, code: 'STOPPED', error: 'Listening was stopped.' };
    }
    startingListening = false;
    captureArmed = false;
    listening = false;
    refreshTray(false);
    const code = err && err.code ? err.code : 'WHISPER_FAILED';
    const error = code === 'WHISPER_MISSING'
      ? 'The local speech program or small.en model is not installed. Typed search still works.'
      : 'Listening could not start. Typed search still works.';
    return { ok: false, code, error };
  }
}

async function stopListening(reason = 'user') {
  listeningEpoch++;
  captureArmed = false;
  const wasActive = listening || startingListening || whisper;
  listening = false;
  startingListening = false;
  heardMemory.clear();
  speechHealth.reset();
  utteranceQueues.clear();
  searchSeq++;
  const service = whisper;
  whisper = null;
  if (service) await service.stop().catch(() => {});
  if (wasActive || reason !== 'quiet') {
    stopCommand();
    broadcastListening();
  }
  return { ok: true };
}

function handleUnexpectedWhisperExit() {
  if (!listening && !startingListening) return;
  listeningEpoch++;
  captureArmed = false;
  listening = false;
  startingListening = false;
  heardMemory.clear();
  speechHealth.reset();
  utteranceQueues.clear();
  searchSeq++;
  whisper = null;
  refreshTray(false);
  stopCommand();
  sendEvent('listening', listeningPayload());
  sendEvent('info', { message: 'Listening stopped because the local speech program ended.' });
}

function toggleListeningFromShell() {
  if (listening || startingListening) {
    stopListening('shell').catch(() => {});
    return;
  }
  if (!win || win.isDestroyed()) return;
  showWindow(!settings.noticeAccepted);
  sendEvent('command', { name: 'start-listening' });
}

function searchLastFromShortcut() {
  if (!listening) {
    showWindow(false);
    sendEvent('info', { message: 'No recent question to search.' });
    return;
  }
  const heard = questionTracker.getLastHeard(Date.now());
  if (!heard) {
    showWindow(false);
    sendEvent('info', { message: 'No recent question to search.' });
    return;
  }
  showWindow(false);
  runQuestionSearch({ id: heard.id, question: heard.question, endedAt: heard.endedAt }, { source: 'shortcut', measureFrom: Date.now() }).catch(() => {});
}

async function runQuestionSearch(heard, options = {}) {
  if (!engine || !heard || !heard.question) return null;
  const seq = ++searchSeq;
  const startedAt = Number.isFinite(options.measureFrom)
    ? options.measureFrom
    : (Number.isFinite(heard.endedAt) ? heard.endedAt : Date.now());
  const result = await engine.search(heard.question, 3);
  if (!listening || seq !== searchSeq) return null;
  const shownAt = Date.now();
  const payload = {
    ...result,
    source: options.source || 'question',
    query: heard.question,
    queryId: heard.id !== undefined ? heard.id : null,
    latencyMs: Math.max(0, shownAt - startedAt),
    shownAt
  };
  if (win && !win.isDestroyed() && !win.isVisible()) showWindow(false);
  sendEvent('result', { result: payload });
  return payload;
}

function pcmBuffer(value) {
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof ArrayBuffer) return Buffer.from(value);
  if (ArrayBuffer.isView(value)) return Buffer.from(value.buffer, value.byteOffset, value.byteLength);
  if (Array.isArray(value)) {
    const buf = Buffer.alloc(value.length * 2);
    for (let i = 0; i < value.length; i++) buf.writeInt16LE(Number(value[i]) || 0, i * 2);
    return buf;
  }
  return null;
}

async function processUtterance(payload) {
  if (!listening || !captureArmed || !settings.noticeAccepted || !whisper) return;
  if (!payload || typeof payload !== 'object') return;
  const channel = payload.channel;
  if (channel !== 'them' && channel !== 'you') return;
  if (channel === 'you' && !settings.microphone) return;
  const pcm = pcmBuffer(payload.pcm);
  if (!pcm || pcm.length < 3200 || pcm.length > 16000 * 2 * 20 || pcm.length % 2 !== 0) return;
  const now = Date.now();
  let endedAt = Number(payload.endedAt);
  if (!Number.isFinite(endedAt) || endedAt > now + 500 || endedAt < now - 30000) endedAt = now;
  const service = whisper;
  let text = '';
  try {
    text = await service.transcribe(pcm);
    if (listening && whisper === service) speechHealth.succeeded();
  } catch {
    if (listening && whisper === service) speechHealth.failed();
    return;
  }
  if (!listening || whisper !== service || !text) return;
  const heard = heardMemory.push(channel, text, { endedAt });
  if (!heard) return;
  sendEvent('heard', { id: heard.id, question: heard.question, endedAt: heard.endedAt });
  await runQuestionSearch(heard, { source: 'question' }).catch(() => {});
}

function enqueueUtterance(payload) {
  if (!listening || !captureArmed) return;
  const channel = payload && (payload.channel === 'you' || payload.channel === 'them') ? payload.channel : '';
  if (!channel) return;
  const previous = utteranceQueues.get(channel) || Promise.resolve();
  const next = previous.then(() => processUtterance(payload)).catch(() => {});
  utteranceQueues.set(channel, next);
}

function registerIpc() {
  handle('app:state', () => ({
    brand: {
      name: BRAND.APP_NAME,
      publisher: BRAND.PUBLISHER,
      contact: BRAND.CONTACT,
      website: BRAND.WEBSITE
    },
    version: app.getVersion(),
    settings: publicSettings(),
    index: indexState,
    meaning: semantic ? semantic.getStatus() : { enabled: false, state: 'off', available: false, detail: '' },
    shortcuts: shortcutStatus,
    listening: listeningPayload(),
    windowVisible: Boolean(win && !win.isDestroyed() && win.isVisible()),
    platform: process.platform
  }));

  handle('folder:choose', () => chooseFolder());
  handle('folder:rescan', async () => {
    if (indexManager) indexManager.rebuild({ forceAll: true }).catch(() => {});
    return { ok: true };
  });

  handle('search:typed', async (_event, payload) => {
    const query = payload && typeof payload.query === 'string' ? payload.query.trim().slice(0, 1000) : '';
    if (!query) return { found: false, message: 'Type something to search.', results: [], source: 'manual', query };
    searchSeq++;
    const result = await engine.search(query, 3);
    return { ...result, source: 'manual', query };
  });

  handle('notice:accept', () => {
    settings = settingsStore.patch({ noticeAccepted: true });
    sendEvent('settings', { settings: publicSettings() });
    sendEvent('listening', listeningPayload());
    return { ok: true, settings: publicSettings() };
  });

  handle('listening:start', () => performStartListening());
  handle('listening:stop', () => stopListening('user'));
  onTrusted('audio:utterance', (_event, payload) => enqueueUtterance(payload));

  handle('passage:copy', (_event, payload) => {
    const fileId = payload && payload.fileId;
    const passageId = payload && payload.passageId;
    const passage = engine.findPassage(fileId, passageId);
    if (!passage) return { ok: false, error: 'Passage is no longer in the index.' };
    clipboard.writeText(passage.text);
    return { ok: true };
  });

  handle('file:open', async (_event, payload) => {
    const fileId = payload && payload.fileId;
    try {
      const resolved = await resolveIndexedOpenPath(engine, fileId);
      if (!resolved) return { ok: false, error: 'File is not in the indexed folder.' };
      const message = await shell.openPath(resolved);
      return message ? { ok: false, error: 'Could not open file.' } : { ok: true };
    } catch {
      return { ok: false, error: 'Could not open file.' };
    }
  });

  handle('settings:set', (_event, patch) => {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return { ok: false, error: 'Invalid settings.' };
    const allowed = {};
    for (const key of ['contentProtection', 'matchByMeaning', 'microphone']) {
      if (typeof patch[key] === 'boolean') allowed[key] = patch[key];
    }
    if (patch.shortcuts && typeof patch.shortcuts === 'object' && !Array.isArray(patch.shortcuts)) {
      allowed.shortcuts = { ...settings.shortcuts, ...patch.shortcuts };
    }
    const beforeShortcuts = JSON.stringify(settings.shortcuts);
    const beforeMeaning = settings.matchByMeaning;
    const beforeMicrophone = settings.microphone;
    settings = settingsStore.patch(allowed);
    applyContentProtection();
    if (semantic && beforeMeaning !== settings.matchByMeaning) semantic.setEnabled(settings.matchByMeaning);
    if (JSON.stringify(settings.shortcuts) !== beforeShortcuts) registerShortcuts();
    if (beforeMicrophone !== settings.microphone && (listening || startingListening)) stopListening('settings').catch(() => {});
    sendEvent('settings', { settings: publicSettings() });
    return { ok: true, settings: publicSettings(), shortcuts: shortcutStatus };
  });
}

function secureSession() {
  const ses = session.defaultSession;
  ses.setSpellCheckerEnabled(false);
  ses.on('will-download', (event) => event.preventDefault());
  ses.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*', 'ws://*/*', 'wss://*/*'] }, (details, callback) => callback({ cancel: true }));

  const originAllowed = (origin) => origin === 'file://' || isAppUrl(origin);
  const mediaAllowed = () => Boolean(captureArmed && settings.noticeAccepted);

  ses.setPermissionRequestHandler((wc, permission, callback, details) => {
    if (!win || win.isDestroyed() || wc !== win.webContents || !isAppUrl(wc.getURL())) return callback(false);
    if (details && details.requestingUrl && !isAppUrl(details.requestingUrl)) return callback(false);
    const types = details && Array.isArray(details.mediaTypes) ? details.mediaTypes : [];
    if (permission === 'media') return callback(mediaAllowed() && !types.includes('video'));
    if (permission === 'display-capture' || permission === 'audioCapture') return callback(mediaAllowed());
    return callback(false);
  });

  ses.setPermissionCheckHandler((wc, permission, requestingOrigin, details) => {
    if (!win || win.isDestroyed() || wc !== win.webContents || !isAppUrl(wc.getURL())) return false;
    if (requestingOrigin && !originAllowed(requestingOrigin)) return false;
    if (permission === 'media') return mediaAllowed() && !(details && details.mediaType === 'video');
    if (permission === 'display-capture' || permission === 'audioCapture') return mediaAllowed();
    return false;
  });

  ses.setDisplayMediaRequestHandler((request, callback) => {
    let answered = false;
    const reply = (arg) => { if (answered) return; answered = true; try { callback(arg); } catch { /* ignore */ } };
    const frameUrl = request && request.frame ? request.frame.url : '';
    if (!isAppUrl(frameUrl) || !mediaAllowed()) return reply(null);
    desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 1, height: 1 } })
      .then((sources) => reply(sources.length ? { video: sources[0], audio: 'loopback' } : null))
      .catch(() => reply(null));
  }, { useSystemPicker: false });
}

function createWindow() {
  const bounds = buildBounds(settings.bounds);
  win = new BrowserWindow({
    ...bounds,
    minWidth: 340,
    minHeight: 420,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    show: false,
    resizable: true,
    movable: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    hasShadow: true,
    icon: path.join(__dirname, 'assets', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      webSecurity: true,
      spellcheck: false,
      allowRunningInsecureContent: false,
      webviewTag: false,
      backgroundThrottling: false
    }
  });
  try { win.setAlwaysOnTop(true, 'screen-saver'); } catch { /* ignore */ }
  applyContentProtection();
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event, url) => { if (!isAppUrl(url)) event.preventDefault(); });
  win.webContents.on('will-attach-webview', (event) => event.preventDefault());
  win.webContents.on('render-process-gone', () => {
    if (listening || startingListening) stopListening('renderer-gone').catch(() => {});
    if (win && !win.isDestroyed()) win.hide();
  });
  win.on('move', queueBoundsSave);
  win.on('resize', queueBoundsSave);
  win.once('ready-to-show', () => showWindow(false));
  win.on('close', (event) => {
    if (!isQuitting) { event.preventDefault(); win.hide(); }
  });
  win.on('closed', () => { win = null; });
  win.loadURL(APP_URL).catch(() => {});
}

app.whenReady().then(() => {
  if (!gotSingleInstanceLock) return;
  settingsStore = new SettingsStore(app.getPath('userData'));
  settings = settingsStore.load();
  engine = new SearchEngine();
  semantic = new SemanticIndex(engine);
  engine.setSemantic(semantic);
  semantic.setEnabled(settings.matchByMeaning);
  semantic.on('status', (status) => sendEvent('meaning', { meaning: status }));
  indexManager = new IndexManager(engine);
  indexManager.on('index-changed', (data) => semantic.setIndexData(data));
  indexManager.on('state', (state) => {
    indexState = state;
    sendEvent('index', { index: state });
  });
  secureSession();
  registerIpc();
  createWindow();
  createTray();
  registerShortcuts();
  screen.on('display-removed', () => keepOnScreen());
  screen.on('display-metrics-changed', () => keepOnScreen());
  if (settings.folderPath) {
    indexState = { ...indexState, phase: 'scanning', folderPath: settings.folderPath };
    indexManager.setFolder(settings.folderPath).catch(() => {});
  }
});

app.on('activate', () => {
  if (!gotSingleInstanceLock) return;
  if (!win) createWindow();
  else showWindow(false);
});

app.on('window-all-closed', () => {
  // Keep running in the tray until Quit.
});

app.on('before-quit', () => {
  isQuitting = true;
  listeningEpoch++;
  captureArmed = false;
  listening = false;
  startingListening = false;
  heardMemory.clear();
  speechHealth.reset();
  utteranceQueues.clear();
  clearTimeout(boundsTimer);
  const service = whisper;
  whisper = null;
  if (service) service.stop().catch(() => {});
  try { globalShortcut.unregisterAll(); } catch { /* ignore */ }
  if (indexManager) indexManager.close();
});

app.on('will-quit', () => {
  try { if (tray) tray.destroy(); } catch { /* ignore */ }
});
