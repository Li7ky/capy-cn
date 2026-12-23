'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const invoke = async (channel, payload) => {
  const res = await ipcRenderer.invoke(channel, payload);
  if (!res || res.ok !== true) throw new Error((res && res.error) || '操作失败');
  return res.data;
};

contextBridge.exposeInMainWorld('capyTool', {
  status: () => invoke('app:status'),
  logs: () => invoke('app:logs'),
  openFolder: (which) => invoke('app:openFolder', { which }),
  launchCapy: () => invoke('app:launchCapy'),
  quitCapy: () => invoke('app:quitCapy'),
  getSettings: () => invoke('settings:get'),
  saveSettings: (patch) => invoke('settings:save', patch),
  autoDetect: () => invoke('settings:autodetect'),
  apply: () => invoke('localize:apply'),
  restore: () => invoke('localize:restore'),
  dictStats: () => invoke('dict:stats'),
  dictSearch: (query) => invoke('dict:search', query),
  dictOverrides: () => invoke('dict:overrides'),
  dictAll: () => invoke('dict:all'),
  dictSet: (en, zh) => invoke('dict:set', { en, zh }),
  dictRemove: (en) => invoke('dict:remove', { en }),
  dictSetBatch: (entries) => invoke('dict:setBatch', { entries }),
  dictRemoveBatch: (ens) => invoke('dict:removeBatch', { ens }),
  importFile: () => invoke('dict:importFile'),
  saveFile: (opts) => invoke('dict:saveFile', opts || {}),
  exportLogs: () => invoke('logs:export'),
  onProgress: (cb) => { const h = (_e, p) => cb(p); ipcRenderer.on('localize:progress', h); return () => ipcRenderer.removeListener('localize:progress', h); },
  onLog: (cb) => { const h = (_e, p) => cb(p); ipcRenderer.on('log:push', h); return () => ipcRenderer.removeListener('log:push', h); }
});
