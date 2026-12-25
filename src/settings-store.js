'use strict';

const fs = require('fs');
const path = require('path');

const DEFAULT_SHORTCUTS = Object.freeze({
  toggleOverlay: 'CommandOrControl+Alt+F9',
  toggleListening: 'CommandOrControl+Alt+F10',
  searchLast: 'CommandOrControl+Alt+F11',
  panicHide: 'CommandOrControl+Alt+F12'
});

const DEFAULT_SETTINGS = Object.freeze({
  folderPath: '',
  contentProtection: true,
  matchByMeaning: true,
  microphone: false,
  noticeAccepted: false,
  noticeAcceptedAt: '',
  shortcuts: DEFAULT_SHORTCUTS,
  bounds: null
});

function cleanShortcuts(value) {
  const source = value && typeof value === 'object' ? value : {};
  const out = {};
  for (const key of Object.keys(DEFAULT_SHORTCUTS)) {
    const raw = source[key];
    out[key] = typeof raw === 'string' && raw.trim() && raw.length <= 80
      ? raw.trim()
      : DEFAULT_SHORTCUTS[key];
  }
  return out;
}

function cleanBounds(value) {
  if (!value || typeof value !== 'object') return null;
  const x = Number(value.x);
  const y = Number(value.y);
  const width = Number(value.width);
  const height = Number(value.height);
  if (![x, y, width, height].every(Number.isFinite)) return null;
  return {
    x: Math.round(x),
    y: Math.round(y),
    width: Math.min(1400, Math.max(340, Math.round(width))),
    height: Math.min(1600, Math.max(380, Math.round(height)))
  };
}

function cleanSettings(input) {
  const source = input && typeof input === 'object' ? input : {};
  const out = {};
  for (const key of Object.keys(DEFAULT_SETTINGS)) {
    const def = DEFAULT_SETTINGS[key];
    if (key === 'shortcuts') out.shortcuts = cleanShortcuts(source.shortcuts);
    else if (key === 'bounds') out.bounds = cleanBounds(source.bounds);
    else if (typeof def === 'boolean') out[key] = source[key] === undefined ? def : Boolean(source[key]);
    else if (key === 'folderPath') out.folderPath = typeof source.folderPath === 'string' ? source.folderPath.slice(0, 1000) : '';
    else if (key === 'noticeAcceptedAt') out.noticeAcceptedAt = typeof source.noticeAcceptedAt === 'string' ? source.noticeAcceptedAt.slice(0, 40) : '';
  }
  return out;
}

class SettingsStore {
  constructor(userDataDir) {
    this.dir = userDataDir;
    this.file = path.join(userDataDir, 'settings.json');
    this.settings = cleanSettings(null);
  }

  load() {
    try {
      const raw = fs.readFileSync(this.file, 'utf8');
      this.settings = cleanSettings(JSON.parse(raw));
    } catch {
      this.settings = cleanSettings(null);
    }
    return this.settings;
  }

  save() {
    try {
      fs.mkdirSync(this.dir, { recursive: true });
      fs.writeFileSync(this.file, JSON.stringify(cleanSettings(this.settings), null, 2), 'utf8');
    } catch {
      // Settings failures must not interrupt the overlay.
    }
    return this.settings;
  }

  patch(input) {
    const current = cleanSettings(this.settings);
    const clean = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
    const next = { ...current };
    if (typeof clean.folderPath === 'string') next.folderPath = clean.folderPath.slice(0, 1000);
    if (typeof clean.contentProtection === 'boolean') next.contentProtection = clean.contentProtection;
    if (typeof clean.matchByMeaning === 'boolean') next.matchByMeaning = clean.matchByMeaning;
    if (typeof clean.microphone === 'boolean') next.microphone = clean.microphone;
    if (clean.noticeAccepted === true && !current.noticeAccepted) {
      next.noticeAccepted = true;
      next.noticeAcceptedAt = new Date().toISOString();
    }
    if (clean.shortcuts && typeof clean.shortcuts === 'object') {
      next.shortcuts = cleanShortcuts({ ...current.shortcuts, ...clean.shortcuts });
    }
    if (clean.bounds !== undefined) next.bounds = cleanBounds(clean.bounds);
    this.settings = cleanSettings(next);
    this.save();
    return this.settings;
  }
}

module.exports = {
  DEFAULT_SETTINGS,
  DEFAULT_SHORTCUTS,
  cleanSettings,
  cleanBounds,
  SettingsStore
};
