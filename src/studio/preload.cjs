// Pont minimal entre la page du studio et le processus principal.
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
  defaultAlive: () => call('ae:defaultAlive'),
  saveAlive: data => call('ae:saveAlive', data),
});
// Traduction de l'interface (src/renderer/i18n.mjs).
contextBridge.exposeInMainWorld('codie', { i18n: () => call('ae:i18n') });
