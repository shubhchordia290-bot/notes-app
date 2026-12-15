'use strict';
const { contextBridge, ipcRenderer } = require('electron');
const inv = (ch, ...a) => ipcRenderer.invoke(ch, ...a);

contextBridge.exposeInMainWorld('api', {
  list: () => inv('notes:list'),
  create: (o) => inv('notes:create', o),
  save: (o) => inv('notes:save', o),
  trash: (id) => inv('notes:trash', id),
  discardIfEmpty: (id) => inv('notes:discardIfEmpty', id),
  duplicate: (id) => inv('notes:duplicate', id),
  move: (id, folder) => inv('notes:move', id, folder),
  reveal: (id) => inv('notes:reveal', id),
  openRoot: () => inv('notes:openRoot'),
  createFolder: (n) => inv('folders:create', n),
  renameFolder: (a, b) => inv('folders:rename', a, b),
  deleteFolder: (n) => inv('folders:delete', n),
  exportMd: (id) => inv('export:md', id),
  exportPdf: (o) => inv('export:pdf', o),
  setFullscreen: (v) => inv('win:setFullscreen', v),
  isFullscreen: () => inv('win:isFullscreen'),
  openExternal: (u) => inv('shell:openExternal', u),
  onChanged: (cb) => ipcRenderer.on('notes:changed', () => cb()),
  onFullscreen: (cb) => ipcRenderer.on('win:fullscreen', (_e, v) => cb(v)),
  ai: {
    getConfig: () => inv('ai:getConfig'),
    setConfig: (patch) => inv('ai:setConfig', patch),
    setKey: (provider, key) => inv('ai:setKey', provider, key),
    models: (provider) => inv('ai:models', provider),
    send: (payload) => inv('ai:send', payload),
    cancel: () => inv('ai:cancel'),
    onEvent: (cb) => ipcRenderer.on('ai:event', (_e, v) => cb(v)),
  },
});
