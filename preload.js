'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktopApi', {
  getState: () => ipcRenderer.invoke('app:state'),
  chooseFolder: () => ipcRenderer.invoke('folder:choose'),
  rescan: () => ipcRenderer.invoke('folder:rescan'),
  searchTyped: (query) => ipcRenderer.invoke('search:typed', { query }),
  copyPassage: (fileId, passageId) => ipcRenderer.invoke('passage:copy', { fileId, passageId }),
  openFile: (fileId) => ipcRenderer.invoke('file:open', { fileId }),
  saveSettings: (patch) => ipcRenderer.invoke('settings:set', patch),
  acceptNotice: () => ipcRenderer.invoke('notice:accept'),
  startListening: () => ipcRenderer.invoke('listening:start'),
  stopListening: () => ipcRenderer.invoke('listening:stop'),
  sendUtterance: (channel, pcm, endedAt) => ipcRenderer.send('audio:utterance', { channel, pcm, endedAt }),
  onEvent: (callback) => {
    if (typeof callback !== 'function') return () => {};
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('app:event', listener);
    return () => ipcRenderer.removeListener('app:event', listener);
  }
});
