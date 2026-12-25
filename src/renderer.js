'use strict';

(function startRenderer() {
  const api = window.desktopApi;
  const $ = (id) => document.getElementById(id);
  const Overlay = window.OverlayState;
  const AudioHealth = window.AudioHealth;
  const MeaningNote = window.MeaningNote;

  const els = {
    appName: $('appName'), liveBadge: $('liveBadge'), pinBtn: $('pinBtn'),
    settingsBtn: $('settingsBtn'), filesBtn: $('filesBtn'), lookupView: $('lookupView'),
    settingsView: $('settingsView'), searchForm: $('searchForm'), searchInput: $('searchInput'),
    searchBtn: $('searchBtn'), heardRow: $('heardRow'), heardText: $('heardText'),
    resultMeta: $('resultMeta'), results: $('results'), emptyState: $('emptyState'),
    emptyTitle: document.querySelector('.empty-title'), emptyCopy: document.querySelector('.empty-copy'),
    emptyRule: document.querySelector('.empty-rule'), pendingBanner: $('pendingBanner'),
    contentWrap: document.querySelector('.content-wrap'), backBtn: $('backBtn'),
    versionTag: $('versionTag'), folderPath: $('folderPath'), chooseFolderBtn: $('chooseFolderBtn'),
    rescanBtn: $('rescanBtn'), indexSummary: $('indexSummary'), skippedDetails: $('skippedDetails'),
    skippedSummary: $('skippedSummary'), skippedList: $('skippedList'),
    contentProtection: $('contentProtection'), meaningCard: $('meaningCard'),
    matchByMeaning: $('matchByMeaning'), meaningStatus: $('meaningStatus'),
    listeningCard: $('listeningCard'), microphone: $('microphone'), listeningStatus: $('listeningStatus'),
    shortcutList: $('shortcutList'), saveShortcutsBtn: $('saveShortcutsBtn'),
    shortcutSaveMsg: $('shortcutSaveMsg'), publisher: $('publisher'), contact: $('contact'),
    website: $('website'), toast: $('toast'), listenBtn: $('listenBtn'), listenStatus: $('listenStatus'),
    noticeModal: $('noticeModal'), noticeAcceptBtn: $('noticeAcceptBtn'), noticeCancelBtn: $('noticeCancelBtn'),
    healthNotice: $('healthNotice'), meaningNote: $('meaningNote')
  };

  const shortcutLabels = {
    toggleOverlay: 'Show / hide',
    toggleListening: 'Start / stop listening',
    searchLast: 'Search last heard',
    panicHide: 'Hide and stop at once'
  };

  let appState = null;
  let indexState = { phase: 'idle', folderPath: '', fileCount: 0, passageCount: 0, skippedCount: 0, skipped: [], files: [] };
  let settings = {};
  let meaning = { enabled: true, state: 'idle', detail: '' };
  let shortcuts = {};
  let overlay = Overlay.initial();
  let renderedCurrent = null;
  let toastTimer = null;
  let indexAtSettings = false;
  let listening = false;
  let startingListen = false;
  let audioEngine = null;
  let speechInstalled = false;
  let pendingStart = false;
  let listenAttempt = 0;
  let heardId = null;
  let audioHealth = new AudioHealth();
  let transcriptionWarning = '';
  let audioNotice = '';

  function showToast(message) {
    clearTimeout(toastTimer);
    els.toast.textContent = message;
    els.toast.hidden = false;
    toastTimer = setTimeout(() => { els.toast.hidden = true; }, 2600);
  }

  function renderHealthNotice() {
    const message = transcriptionWarning || audioNotice;
    els.healthNotice.textContent = message;
    els.healthNotice.hidden = !message;
  }

  function clearHealthNotices() {
    transcriptionWarning = '';
    audioNotice = '';
    audioHealth.stop();
    renderHealthNotice();
  }

  function showLookup() {
    els.settingsView.hidden = true;
    els.lookupView.hidden = false;
  }

  function showSettings() {
    els.lookupView.hidden = true;
    els.settingsView.hidden = false;
    renderSettings();
    renderMeaning();
    renderIndex();
    renderShortcuts();
    if (indexAtSettings) {
      indexAtSettings = false;
      document.querySelector('.settings-scroll').scrollTop = 0;
    }
  }

  function renderBrand() {
    if (!appState) return;
    document.title = appState.brand.name;
    els.appName.textContent = appState.brand.name;
    els.versionTag.textContent = 'v' + appState.version;
    els.publisher.textContent = appState.brand.publisher;
    els.contact.textContent = appState.brand.contact;
    els.website.textContent = appState.brand.website;
  }

  function renderSettings() {
    els.contentProtection.checked = settings.contentProtection !== false;
    els.matchByMeaning.checked = settings.matchByMeaning !== false;
    els.microphone.checked = settings.microphone === true;
  }

  function renderMeaningNote() {
    const text = MeaningNote.noteText(meaning, settings);
    els.meaningNote.textContent = text;
    els.meaningNote.hidden = !text;
  }

  function renderMeaning() {
    els.meaningCard.hidden = false;
    els.matchByMeaning.checked = settings.matchByMeaning !== false;
    els.meaningStatus.textContent = (meaning && meaning.detail) || (settings.matchByMeaning === false ? 'Match by meaning is off.' : 'Match by meaning is optional. To use it: 1. Install Ollama from ollama.com. 2. Run "ollama pull embeddinggemma". Keyword search always works without it.');
    renderMeaningNote();
  }

  function renderListening() {
    const active = listening;
    els.liveBadge.hidden = !active;
    els.listenBtn.textContent = active ? 'Stop listening' : (startingListen ? 'Cancel start' : 'Start listening');
    els.listenBtn.disabled = false;
    els.listenBtn.setAttribute('aria-pressed', active ? 'true' : 'false');
    let status = 'Not listening';
    if (startingListen) status = 'Starting local speech…';
    else if (active) {
      if (audioHealth.has('you') && !audioHealth.has('them')) status = 'Listening to microphone only';
      else if (audioHealth.has('them') && !audioHealth.has('you')) status = 'Listening to system audio only';
      else status = settings.microphone ? 'Listening to system audio + microphone' : 'Listening to system audio';
    }
    else if (!speechInstalled) status = 'Not listening · local speech not installed';
    els.listenStatus.textContent = status;
    if (els.listeningStatus) {
      if (active) els.listeningStatus.textContent = 'Listening is on. Press Stop to end it.';
      else if (!speechInstalled) els.listeningStatus.textContent = 'The local speech program is not installed yet. Typed search still works.';
      else els.listeningStatus.textContent = 'Not listening. Start only when you are ready.';
    }
  }

  function indexSummaryText() {
    if (!indexState || indexState.phase === 'idle') return 'No folder is indexed yet.';
    if (indexState.phase === 'scanning') return 'Reading files into memory…';
    if (indexState.phase === 'error') return indexState.error || 'Folder could not be read.';
    return `${indexState.fileCount} file${indexState.fileCount === 1 ? '' : 's'} · ${indexState.passageCount} passage${indexState.passageCount === 1 ? '' : 's'} · ${indexState.skippedCount} skipped`;
  }

  function renderIndex() {
    const summary = indexSummaryText();
    els.indexSummary.textContent = summary;
    els.folderPath.textContent = (indexState && indexState.folderPath) || settings.folderPath || 'No folder chosen';
    const skipped = Array.isArray(indexState.skipped) ? indexState.skipped : [];
    els.skippedSummary.textContent = `Skipped files (${skipped.length})`;
    els.skippedList.textContent = '';
    for (const item of skipped) {
      const li = document.createElement('li');
      const name = document.createElement('span');
      name.textContent = item.relPath;
      const reason = document.createElement('span');
      reason.className = 'skip-reason';
      reason.textContent = item.reason;
      li.append(name, reason);
      els.skippedList.appendChild(li);
    }
    if (!skipped.length) {
      const li = document.createElement('li');
      li.textContent = 'None.';
      els.skippedList.appendChild(li);
    }
  }

  function renderShortcuts() {
    if (!els.shortcutList.children.length) {
      for (const key of Object.keys(shortcutLabels)) {
        const row = document.createElement('div');
        row.className = 'shortcut-row';
        const label = document.createElement('label');
        label.className = 'shortcut-label';
        label.htmlFor = 'shortcut_' + key;
        label.textContent = shortcutLabels[key];
        const input = document.createElement('input');
        input.className = 'shortcut-input';
        input.id = 'shortcut_' + key;
        input.type = 'text';
        input.dataset.key = key;
        input.maxLength = 80;
        input.autocomplete = 'off';
        input.spellcheck = false;
        const status = document.createElement('div');
        status.className = 'shortcut-status';
        status.id = 'shortcut_status_' + key;
        row.append(label, input, status);
        els.shortcutList.appendChild(row);
      }
    }
    for (const key of Object.keys(shortcutLabels)) {
      const input = $('shortcut_' + key);
      const statusEl = $('shortcut_status_' + key);
      const info = shortcuts && shortcuts[key];
      if (settings.shortcuts && settings.shortcuts[key] && document.activeElement !== input) {
        input.value = settings.shortcuts[key];
      }
      statusEl.className = 'shortcut-status';
      if (!info) {
        statusEl.textContent = '';
      } else if (info.registered) {
        statusEl.textContent = 'Ready: ' + info.pretty;
        statusEl.classList.add('good');
      } else {
        statusEl.textContent = info.reason || 'Unavailable';
        statusEl.classList.add('bad');
      }
    }
  }

  function applyIndex(index) {
    indexState = index || indexState;
    renderIndex();
  }

  function applySettings(next) {
    settings = next || settings;
    renderSettings();
    renderMeaning();
    renderListening();
    if (!indexState.folderPath && settings.folderPath) {
      indexState = { ...indexState, folderPath: settings.folderPath };
      renderIndex();
    }
    renderShortcuts();
  }

  function showHeard(question, id = null) {
    if (!question) return;
    els.heardText.textContent = question;
    heardId = id === undefined ? null : id;
    els.heardRow.hidden = false;
  }

  function clearHeardView() {
    els.heardRow.hidden = true;
    els.heardText.textContent = '';
    heardId = null;
    const next = Overlay.clearHeard(overlay);
    if (next !== overlay) {
      overlay = next;
      renderedCurrent = overlay.current;
      renderResults();
      renderPin();
      renderPending();
    }
  }

  function clearHeardWords(piece) {
    if (Overlay.matchesHeard(piece, heardId, els.heardText.textContent)) {
      els.heardRow.hidden = true;
      els.heardText.textContent = '';
      heardId = null;
    }
    const next = Overlay.clearHeardWords(overlay, piece);
    if (next !== overlay) {
      overlay = next;
      renderedCurrent = overlay.current;
      renderResults();
      renderPin();
      renderPending();
    }
  }

  function stopLocalAudio() {
    listenAttempt++;
    clearHealthNotices();
    const hadAudio = listening || startingListen || Boolean(audioEngine);
    listening = false;
    startingListen = false;
    const eng = audioEngine;
    audioEngine = null;
    if (eng) eng.stop().catch(() => {});
    if (hadAudio) clearHeardView();
    renderListening();
  }

  function syncListening(info, fromEvent) {
    if (!info || typeof info !== 'object') return;
    if (typeof info.speechInstalled === 'boolean') speechInstalled = info.speechInstalled;
    if (typeof info.noticeAccepted === 'boolean') settings.noticeAccepted = info.noticeAccepted;
    if (info.listening) {
      listening = true;
      startingListen = false;
      renderListening();
      return;
    }
    if (fromEvent) stopLocalAudio();
    else { listening = false; renderListening(); }
  }

  function showNotice() {
    pendingStart = true;
    els.noticeModal.hidden = false;
    try { els.noticeAcceptBtn.focus(); } catch { /* ignore */ }
  }

  async function beginListening() {
    if (startingListen || listening) return;
    clearHealthNotices();
    if (!settings.noticeAccepted) { showNotice(); return; }
    const attempt = ++listenAttempt;
    const abandoned = () => attempt !== listenAttempt;
    startingListen = true;
    renderListening();
    let res;
    try {
      res = await api.startListening();
    } catch {
      res = { ok: false, error: 'Listening could not start. Typed search still works.' };
    }
    if (abandoned()) {
      if (res && res.ok) await api.stopListening().catch(() => {});
      return;
    }
    if (!res || !res.ok) {
      startingListen = false;
      if (res && res.code === 'NOTICE_REQUIRED') { settings.noticeAccepted = false; showNotice(); }
      renderListening();
      showToast((res && res.error) || 'Listening could not start. Typed search still works.');
      return;
    }
    const Engine = window.AudioEngine;
    if (!Engine) {
      startingListen = false;
      await api.stopListening().catch(() => {});
      renderListening();
      showToast('Audio is unavailable.');
      return;
    }
    if (abandoned()) {
      await api.stopListening().catch(() => {});
      return;
    }
    try {
      const engine = new Engine({
        onUtterance: (channel, pcm, meta) => {
          if (!listening) return;
          api.sendUtterance(channel, pcm, meta && meta.endedAt);
        },
        onStatus: (status) => {
          audioNotice = audioHealth.status(status);
          renderHealthNotice();
          if (status && status.channel === 'them' && status.state === 'ended' && listening && !audioNotice) {
            showToast('System audio ended.');
          }
        },
        onLevel: () => {}
      });
      audioEngine = engine;
      const started = await engine.start({ mic: settings.microphone === true, system: true });
      if (abandoned()) {
        await engine.stop().catch(() => {});
        if (audioEngine === engine) audioEngine = null;
        return;
      }
      if (!started.started.length) {
        audioEngine = null;
        await engine.stop().catch(() => {});
        await api.stopListening().catch(() => {});
        listening = false;
        startingListen = false;
        clearHealthNotices();
        renderListening();
        showToast('Audio could not start. Check system audio sharing.');
        return;
      }
      listening = true;
      startingListen = false;
      audioNotice = audioHealth.startResult(started);
      renderHealthNotice();
      renderListening();
      if (started.errors.length && !audioNotice) showToast(started.errors.join(' '));
    } catch {
      if (abandoned()) return;
      const eng = audioEngine;
      audioEngine = null;
      if (eng) eng.stop().catch(() => {});
      await api.stopListening().catch(() => {});
      listening = false;
      startingListen = false;
      clearHealthNotices();
      clearHeardView();
      renderListening();
      showToast('Audio could not start.');
    }
  }

  async function stopListeningFlow() {
    listenAttempt++;
    if (!listening && !startingListen && !audioEngine) return;
    listening = false;
    startingListen = false;
    const eng = audioEngine;
    audioEngine = null;
    renderListening();
    try { if (eng) await eng.stop(); } catch { /* ignore */ }
    try { await api.stopListening(); } catch { /* ignore */ }
    clearHealthNotices();
    clearHeardView();
    renderListening();
  }

  function renderPin() {
    els.pinBtn.textContent = overlay.pinned ? 'Unpin' : 'Pin';
    els.pinBtn.setAttribute('aria-pressed', overlay.pinned ? 'true' : 'false');
  }

  function renderPending() {
    els.pendingBanner.hidden = !(overlay.pinned && overlay.pending);
  }

  function metaText(result) {
    if (!result || !result.found) return '';
    const count = result.results.length;
    const modes = [];
    if (result.mode && result.mode.includes('keyword')) modes.push('keyword');
    if (result.mode && result.mode.includes('meaning')) modes.push('meaning');
    const label = modes.length ? modes.join(' + ') : 'keyword';
    const timing = Number.isFinite(result.latencyMs) ? ` · shown in ${(result.latencyMs / 1000).toFixed(2)} s` : '';
    const possible = result.results.some((item) => item.possible);
    const prefix = possible ? 'Possible match · ' : '';
    return `${prefix}${count} exact passage${count === 1 ? '' : 's'} · ${label}${timing}`;
  }

  function renderResults() {
    const result = overlay.current;
    els.results.textContent = '';
    if (!result) {
      els.emptyState.hidden = false;
      els.emptyTitle.textContent = 'Your files, quoted in the moment.';
      els.emptyCopy.hidden = false;
      els.emptyCopy.textContent = 'Pick a folder in Settings. The overlay shows exact passages from your own files, with the file name and page or heading.';
      els.emptyRule.hidden = false;
      els.resultMeta.textContent = '';
      return;
    }
    if (!result.found) {
      els.emptyState.hidden = false;
      els.emptyTitle.textContent = result.message || 'Nothing found in your files.';
      els.emptyCopy.hidden = false;
      els.emptyCopy.textContent = 'Try different words, or check that your folder is indexed.';
      els.emptyRule.hidden = true;
      els.resultMeta.textContent = '';
      return;
    }
    els.emptyState.hidden = true;
    els.resultMeta.textContent = metaText(result);
    for (const item of result.results) {
      const article = document.createElement('article');
      article.className = 'result';
      const head = document.createElement('div');
      head.className = 'result-head';
      const source = document.createElement('div');
      source.className = 'source';
      if (item.possible) {
        const possibleTag = document.createElement('div');
        possibleTag.className = 'possible-tag';
        possibleTag.textContent = 'Possible match';
        source.appendChild(possibleTag);
        article.classList.add('possible');
      }
      const locator = document.createElement('div');
      locator.className = 'locator';
      locator.textContent = item.locator || 'Document';
      const filename = document.createElement('div');
      filename.className = 'filename';
      filename.textContent = item.fileName;
      filename.title = item.fileName;
      source.append(locator, filename);
      const actions = document.createElement('div');
      actions.className = 'result-actions';
      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'mini-btn';
      copyBtn.textContent = 'Copy';
      copyBtn.addEventListener('click', async () => {
        try {
          const res = await api.copyPassage(item.fileId, item.id);
          if (res && res.ok) {
            copyBtn.textContent = 'Copied';
            setTimeout(() => { copyBtn.textContent = 'Copy'; }, 1400);
          } else showToast((res && res.error) || 'Could not copy.');
        } catch { showToast('Could not copy.'); }
      });
      const openBtn = document.createElement('button');
      openBtn.type = 'button';
      openBtn.className = 'mini-btn';
      openBtn.textContent = 'Open file';
      openBtn.addEventListener('click', async () => {
        try {
          const res = await api.openFile(item.fileId);
          if (!res || !res.ok) showToast((res && res.error) || 'Could not open file.');
        } catch { showToast('Could not open file.'); }
      });
      actions.append(copyBtn, openBtn);
      head.append(source, actions);
      const passage = document.createElement('p');
      passage.className = 'passage';
      passage.textContent = item.text;
      article.append(head, passage);
      els.results.appendChild(article);
    }
    if (!overlay.pinned) els.contentWrap.scrollTop = 0;
  }

  function acceptResult(result, options = {}) {
    overlay = Overlay.applyResult(overlay, result, options);
    if (overlay.current !== renderedCurrent) {
      renderedCurrent = overlay.current;
      renderResults();
    }
    renderPin();
    renderPending();
  }

  function togglePin() {
    overlay = Overlay.togglePin(overlay);
    if (overlay.current !== renderedCurrent) {
      renderedCurrent = overlay.current;
      renderResults();
    }
    renderPin();
    renderPending();
  }

  function bindUi() {
    els.settingsBtn.addEventListener('click', showSettings);
    els.filesBtn.addEventListener('click', () => { indexAtSettings = true; showSettings(); });
    els.backBtn.addEventListener('click', showLookup);
    els.pinBtn.addEventListener('click', togglePin);
    els.pendingBanner.addEventListener('click', () => {
      if (overlay.pinned) togglePin();
    });
    els.listenBtn.addEventListener('click', () => {
      if (listening || startingListen) stopListeningFlow();
      else beginListening();
    });
    els.noticeAcceptBtn.addEventListener('click', async () => {
      try {
        const res = await api.acceptNotice();
        settings = (res && res.settings) || settings;
        settings.noticeAccepted = true;
        els.noticeModal.hidden = true;
        renderSettings();
        renderListening();
        if (pendingStart) {
          pendingStart = false;
          await beginListening();
        }
      } catch { showToast('Could not save the notice.'); }
    });
    els.noticeCancelBtn.addEventListener('click', () => {
      els.noticeModal.hidden = true;
      pendingStart = false;
    });

    els.searchForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      const query = els.searchInput.value.trim();
      if (!query) { els.searchInput.focus(); return; }
      els.searchBtn.disabled = true;
      try {
        const result = await api.searchTyped(query);
        acceptResult(result, { automatic: false });
      } catch {
        showToast('Search failed.');
      } finally {
        els.searchBtn.disabled = false;
      }
    });

    els.chooseFolderBtn.addEventListener('click', async () => {
      try {
        const res = await api.chooseFolder();
        if (res && res.ok) showToast('Folder selected. Reading files…');
      } catch { showToast('Could not choose a folder.'); }
    });
    els.rescanBtn.addEventListener('click', async () => {
      try { await api.rescan(); showToast('Rescanning folder…'); }
      catch { showToast('Could not rescan.'); }
    });

    els.contentProtection.addEventListener('change', async () => {
      try { await api.saveSettings({ contentProtection: els.contentProtection.checked }); }
      catch { showToast('Could not save settings.'); }
    });
    els.matchByMeaning.addEventListener('change', async () => {
      try { await api.saveSettings({ matchByMeaning: els.matchByMeaning.checked }); }
      catch { showToast('Could not save settings.'); }
    });
    els.microphone.addEventListener('change', async () => {
      try { await api.saveSettings({ microphone: els.microphone.checked }); }
      catch { showToast('Could not save settings.'); }
    });

    els.saveShortcutsBtn.addEventListener('click', async () => {
      const next = {};
      for (const key of Object.keys(shortcutLabels)) next[key] = $('shortcut_' + key).value.trim();
      try {
        const res = await api.saveSettings({ shortcuts: next });
        if (res && res.shortcuts) shortcuts = res.shortcuts;
        settings = (res && res.settings) || settings;
        renderShortcuts();
        els.shortcutSaveMsg.textContent = 'Shortcuts saved and checked.';
      } catch {
        els.shortcutSaveMsg.textContent = 'Could not save shortcuts.';
      }
    });

    api.onEvent((event) => {
      if (!event || typeof event !== 'object') return;
      if (event.type === 'index') applyIndex(event.index);
      else if (event.type === 'settings') applySettings(event.settings);
      else if (event.type === 'meaning') { meaning = event.meaning || meaning; renderMeaning(); }
      else if (event.type === 'shortcuts') { shortcuts = event.shortcuts || {}; renderShortcuts(); }
      else if (event.type === 'listening') syncListening(event, true);
      else if (event.type === 'heard') showHeard(event.question, event.id);
      else if (event.type === 'heard-clear') clearHeardWords(event);
      else if (event.type === 'health' && event.kind === 'transcription') {
        transcriptionWarning = event.state === 'warning' ? (event.message || 'Speech could not be transcribed.') : '';
        renderHealthNotice();
      }
      else if (event.type === 'result' && event.result) {
        const result = event.result;
        if (result.source === 'question' || result.source === 'shortcut') {
          showHeard(result.query, result.queryId);
          acceptResult(result, { automatic: true });
        }
      }
      else if (event.type === 'info') showToast(event.message || '');
      else if (event.type === 'command' && event.name === 'open-settings') { indexAtSettings = true; showSettings(); }
      else if (event.type === 'command' && event.name === 'panic-hide') { stopLocalAudio(); showLookup(); }
      else if (event.type === 'command' && event.name === 'search-last') showLookup();
      else if (event.type === 'command' && event.name === 'start-listening') beginListening();
      else if (event.type === 'command' && event.name === 'stop-listening') stopLocalAudio();
    });
  }

  async function init() {
    bindUi();
    try {
      appState = await api.getState();
      settings = appState.settings || {};
      indexState = appState.index || indexState;
      shortcuts = appState.shortcuts || {};
      meaning = appState.meaning || meaning;
      renderBrand();
      renderSettings();
      renderMeaning();
      renderIndex();
      renderShortcuts();
      renderPin();
      renderPending();
      renderResults();
      syncListening(appState.listening, false);
    } catch {
      showToast('Could not start the overlay.');
    }
  }

  init();
})();
