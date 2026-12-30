// Minimal bridge between the studio page and the main process.
const { contextBridge, ipcRenderer } = require('electron');

const call = async (ch, ...a) => {
  const r = await ipcRenderer.invoke(ch, ...a);
  if (!r.ok) throw new Error(r.error);
  return r.value;
};

contextBridge.exposeInMainWorld('ae', {
  read: f => call('ae:read', f),
  readText: f => call('ae:readText', f),
  write: (f, data) => call('ae:write', f, data),
  open: kind => call('ae:open', kind),
  saveAs: (kind, name) => call('ae:saveAs', kind, name),
  mediaUrl: f => call('ae:mediaUrl', f),
  dirty: (d, title) => call('ae:dirty', d, title),
  info: () => call('ae:info'),
  poseModel: () => call('ae:poseModel'),
  toLibrary: (name, bytes, info) => call('ae:toLibrary', name, bytes, info),
  library: () => call('ae:library'),
  importLibrary: f => call('ae:importLibrary', f),
  alive: () => call('ae:alive'),
  resetAlive: () => call('ae:resetAlive'),
  onAliveReplaced: fn => ipcRenderer.on('ae:aliveReplaced', () => fn()),
  saveAlive: data => call('ae:saveAlive', data),
});
// Interface translation (src/renderer/i18n.mjs).
contextBridge.exposeInMainWorld('codie', { i18n: () => call('ae:i18n') });
