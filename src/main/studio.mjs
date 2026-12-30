// Character animation studio: editing window for poses and animations (.codieanim),
// .vrma export to the wallpaper library.
// Used by the app (menu, settings) and by src/studio/standalone.mjs.
//
// MCP bridge: while the studio is open, a small HTTP server on 127.0.0.1 (free port,
// random token) is described in <appHome>/anim-editor/bridge.json;
// src/studio/mcp-server.mjs connects to it.
import { BrowserWindow, ipcMain, dialog, protocol, net, session, app } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { appHome } from '../shared/device.mjs';
import { AnimationLibrary } from './animations.mjs';
import { AliveFile } from './alive-file.mjs';
import { INCLUDED_LABELS, VARIANT_LABELS } from '../shared/gestures.mjs';
import { t } from '../shared/i18n.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..'); // app root (app.asar once installed)
const STUDIO = path.join(ROOT, 'src', 'studio');
const HOME = () => path.join(appHome(), 'anim-editor');
const BRIDGE = () => path.join(HOME(), 'bridge.json');
const PARTITION = 'persist:studio';

// To be called before app.whenReady(): fetch() and WebAssembly (MediaPipe) work
// with this private protocol, not with file://.
export function registerStudioScheme() {
  protocol.registerSchemesAsPrivileged([{ scheme: 'cae', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, codeCache: true } }]);
}

const MIME = { '.mjs': 'text/javascript', '.js': 'text/javascript', '.wasm': 'application/wasm', '.html': 'text/html', '.css': 'text/css', '.json': 'application/json', '.task': 'application/octet-stream', '.png': 'image/png', '.svg': 'image/svg+xml' };
const MEDIA_MIME = { '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };
// Only these parts of the app are served to the studio.
const SERVED = ['src', 'node_modules'];

// File served by byte ranges: without it, a video cannot be seeked.
function serveRange(file, range) {
  const size = fs.statSync(file).size;
  const type = MEDIA_MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream';
  const m = /bytes=(\d*)-(\d*)/.exec(range ?? '');
  if (!m) return new Response(Readable.toWeb(fs.createReadStream(file)), { status: 200, headers: { 'content-type': type, 'content-length': String(size), 'accept-ranges': 'bytes' } });
  let start = m[1] ? Number(m[1]) : size - Number(m[2]);
  let end = m[1] && m[2] ? Number(m[2]) : size - 1;
  start = Math.max(0, start); end = Math.min(size - 1, end);
  if (start > end) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${size}` } });
  return new Response(Readable.toWeb(fs.createReadStream(file, { start, end })), {
    status: 206,
    headers: { 'content-type': type, 'content-length': String(end - start + 1), 'content-range': `bytes ${start}-${end}/${size}`, 'accept-ranges': 'bytes' },
  });
}

let win = null;
let dirty = false;
let bridge = null; // { server, info }
const media = new Set();
const log = m => { fs.mkdirSync(HOME(), { recursive: true }); fs.appendFile(path.join(HOME(), 'editor.log'), `${new Date().toISOString()} ${m}\n`, () => {}); };
let opts = { t: s => s, i18n: () => ({ lang: 'fr', dict: {} }), onLibraryChanged: () => {}, onAliveChanged: () => {}, icon: undefined, model: () => null, settings: () => ({}), hidden: false };
const library = () => new AnimationLibrary(path.join(appHome(), 'animations'));
const aliveFile = () => new AliveFile(path.join(appHome(), 'alive.json'), { library: () => library().list(), settings: () => opts.settings(), t: opts.t });

const FILTERS = () => ({
  model: [{ name: opts.t('Modèle VRM'), extensions: ['vrm', 'glb'] }],
  project: [{ name: opts.t('Projet d’animation'), extensions: ['codieanim'] }],
  animation: [{ name: opts.t('Animation VRM / Mixamo / MMD'), extensions: ['vrma', 'fbx', 'vmd'] }],
  vrma: [{ name: 'VRM Animation', extensions: ['vrma'] }],
  audio: [{ name: opts.t('Son'), extensions: ['mp3', 'wav', 'ogg', 'm4a', 'aac', 'flac', 'opus'] }],
  media: [{ name: opts.t('Vidéo ou image'), extensions: ['mp4', 'webm', 'mov', 'm4v', 'png', 'jpg', 'jpeg', 'webp'] }],
});

// Calls are only accepted from the studio window.
const ok = fn => async (e, ...a) => {
  if (!win || e.sender !== win.webContents) return { ok: false, error: 'refusé' };
  try { return { ok: true, value: await fn(...a) }; } catch (err) { return { ok: false, error: err.message }; }
};

let ready = false;
// t(text), i18n() → { lang, dict }, onLibraryChanged(), onAliveChanged(), model() → .vrm
// to open, settings() → app settings, hidden.
export function setupStudio(options = {}) {
  opts = { ...opts, ...options };
  if (ready) return;
  ready = true;
  const ses = session.fromPartition(PARTITION);
  ses.protocol.handle('cae', req => {
    const u = new URL(req.url);
    if (u.host === 'media') {
      const file = path.resolve(decodeURIComponent(u.pathname.slice(1)));
      if (!media.has(file)) return new Response('interdit', { status: 403 });
      return serveRange(file, req.headers.get('range'));
    }
    const rel = decodeURIComponent(u.pathname).replace(/^\/+/, '');
    const file = path.resolve(ROOT, rel);
    if (!SERVED.some(d => file.startsWith(path.join(ROOT, d) + path.sep))) return new Response('interdit', { status: 403 });
    return net.fetch(pathToFileURL(file).href).then(r => {
      const type = MIME[path.extname(file).toLowerCase()];
      return type ? new Response(r.body, { status: r.status, headers: { 'content-type': type } }) : r;
    });
  });
  // Webcam for pose capture (session specific to the studio).
  ses.setPermissionRequestHandler((_wc, perm, cb) => cb(perm === 'media'));
  ses.setPermissionCheckHandler((_wc, perm) => perm === 'media');

  ipcMain.handle('ae:read', ok(file => { const b = fs.readFileSync(file); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); }));
  ipcMain.handle('ae:readText', ok(file => fs.readFileSync(file, 'utf8')));
  ipcMain.handle('ae:write', ok((file, data) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof data === 'string' ? data : Buffer.from(data)); return file; }));
  ipcMain.handle('ae:open', ok(async kind => {
    const r = await dialog.showOpenDialog(win, { filters: FILTERS()[kind], properties: ['openFile'] });
    return r.canceled ? null : r.filePaths[0];
  }));
  ipcMain.handle('ae:saveAs', ok(async (kind, name) => {
    const dir = kind === 'project' ? path.join(HOME(), 'projets') : app.getPath('documents');
    fs.mkdirSync(dir, { recursive: true });
    const r = await dialog.showSaveDialog(win, { filters: FILTERS()[kind], defaultPath: path.join(dir, name) });
    return r.canceled ? null : r.filePath;
  }));
  // Videos / images chosen for capture: served by cae://media/ (allow list).
  ipcMain.handle('ae:mediaUrl', ok(file => { media.add(path.resolve(file)); return `cae://media/${encodeURIComponent(path.resolve(file))}`; }));
  ipcMain.handle('ae:dirty', ok((d, title) => { dirty = !!d; if (title) win.setTitle(title); }));
  ipcMain.handle('ae:info', ok(() => {
    const model = process.env.CODIE_AE_MODEL || opts.model();
    return { model: model && fs.existsSync(model) ? model : null, home: HOME(), projects: path.join(HOME(), 'projets'), animations: path.join(appHome(), 'animations'), hidden: opts.hidden, bridge: bridge ? { port: bridge.info.port } : null };
  }));
  ipcMain.handle('ae:poseModel', ok(() => { const b = fs.readFileSync(path.join(STUDIO, 'models', 'pose_landmarker_full.task')); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); }));
  ipcMain.handle('ae:i18n', ok(() => opts.i18n()));
  // Sending to the wallpaper library.
  // id: animation already sent, to be replaced; otherwise a new file is created without
  // ever overwriting another one that would have the same name.
  ipcMain.handle('ae:toLibrary', ok((name, bytes, { category, label, id: known, project } = {}) => {
    const lib = library(), dir = lib.dir;
    const old = known ? lib.list().find(a => a.id === known && /\.vrma$/i.test(a.id)) : null;
    const safe = String(name).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim().slice(0, 60) || 'animation';
    let id = old?.id ?? `${safe}.vrma`;
    for (let i = 2; !old && fs.existsSync(path.join(dir, id)); i++) { id = `${safe} (${i}).vrma`; label = `${name} (${i})`; }
    const file = old?.file ?? path.join(dir, id);
    fs.writeFileSync(file, Buffer.from(bytes));
    lib.list();
    // Automatic addition: "gesture", so never played at random before being placed.
    lib.update(id, { category: category ?? old?.category ?? 'gesture', label: label || safe, project });
    opts.onLibraryChanged();
    return { file, id };
  }));
  ipcMain.handle('ae:library', ok(() => ({
    builtin: Object.entries({ ...INCLUDED_LABELS, ...VARIANT_LABELS }).map(([id, label]) => ({ id, label })),
    items: library().list().map(({ id, file, label, category, enabled, project, pack, packInfo, group }) => ({ id, file, label, category, enabled, pack, group: group ?? null, packName: packInfo?.name ?? pack, project: project && fs.existsSync(project) ? project : null, stamp: fs.statSync(file).mtimeMs })),
  })));
  ipcMain.handle('ae:importLibrary', ok(file => {
    const lib = library(), { added, skipped } = lib.import([file]);
    if (!added.length) throw new Error(skipped[0] ?? 'import impossible');
    for (const id of added) lib.update(id, { category: 'gesture' });
    opts.onLibraryChanged();
    return added;
  }));
  // Alive mode: poses, transitions, rests and gestures (alive.json).
  ipcMain.handle('ae:alive', ok(() => aliveFile().load()));
  ipcMain.handle('ae:resetAlive', ok(() => { const a = aliveFile().reset(); opts.onAliveChanged(); return a; }));
  ipcMain.handle('ae:saveAlive', ok(data => { const a = aliveFile().save(data); opts.onAliveChanged(); return a; }));
}

export function openStudio() {
  if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); return win; }
  const hidden = opts.hidden;
  dirty = false;
  win = new BrowserWindow({
    width: 1600, height: 960, minWidth: 1100, minHeight: 700,
    show: false, backgroundColor: '#1c1c22', title: opts.t('Studio d’animation'),
    // Same bar as the other windows (main.mjs, modernWindow). The studio stays dark
    // whatever the Windows theme: the buttons are therefore light.
    titleBarStyle: 'hidden', titleBarOverlay: { color: '#00000000', symbolColor: '#ececf1', height: 40 },
    autoHideMenuBar: true, icon: opts.icon,
    webPreferences: {
      preload: path.join(STUDIO, 'preload.cjs'), contextIsolation: true, sandbox: false,
      backgroundThrottling: false, offscreen: hidden, partition: PARTITION,
    },
  });
  win.setMenu(null);
  win.loadURL('cae://app/src/studio/index.html');
  if (!hidden) win.once('ready-to-show', () => win.show());
  win.webContents.on('console-message', (_e, level, message, line, source) => {
    if (level >= 1) log(`[console ${level}] ${message} (${path.basename(source || '')}:${line})`);
  });
  win.on('close', e => {
    if (!dirty || hidden) return;
    const r = dialog.showMessageBoxSync(win, { type: 'question', buttons: [opts.t('Fermer sans enregistrer'), opts.t('Annuler')], defaultId: 1, cancelId: 1, message: opts.t('L’animation a des modifications non enregistrées.') });
    if (r !== 0) e.preventDefault();
  });
  win.on('closed', () => { win = null; stopBridge(); });
  startBridge();
  return win;
}

export const studioWindow = () => win;
// Diagram replaced from the settings: the open studio must not write its own over it.
export const aliveReplaced = () => win?.webContents.send('ae:aliveReplaced');

function startBridge() {
  if (bridge) return;
  const token = crypto.randomBytes(24).toString('hex');
  const server = http.createServer(async (req, res) => {
    const send = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
    if (req.headers['x-token'] !== token) return send(403, { error: 'jeton invalide' });
    if (req.method !== 'POST' || req.url !== '/call') return send(404, { error: 'inconnu' });
    let body = '';
    for await (const c of req) body += c;
    try {
      if (!win) throw new Error('studio fermé');
      const { tool, args } = JSON.parse(body || '{}');
      if (tool === 'ui_screenshot') {
        const img = await win.webContents.capturePage();
        const w = Math.min(args?.width ?? 1280, img.getSize().width);
        return send(200, { result: { image: img.resize({ width: w, quality: 'good' }).toPNG().toString('base64') } });
      }
      const result = await win.webContents.executeJavaScript(`window.__editor ? window.__editor.call(${JSON.stringify(String(tool))}, ${JSON.stringify(args ?? {})}) : Promise.reject(new Error(${JSON.stringify(t('éditeur pas encore prêt'))}))`, true);
      send(200, { result });
    } catch (e) {
      send(200, { error: String(e?.message ?? e) });
    }
  });
  bridge = { server, info: null };
  server.listen(0, '127.0.0.1', () => {
    bridge.info = { port: server.address().port, token, pid: process.pid, startedAt: Date.now() };
    fs.mkdirSync(HOME(), { recursive: true });
    fs.writeFileSync(BRIDGE(), JSON.stringify(bridge.info, null, 2));
    log(`pont MCP sur 127.0.0.1:${bridge.info.port}`);
  });
}

export function stopBridge() {
  if (!bridge) return;
  try { bridge.server.close(); } catch { /* already closed */ }
  try { if (JSON.parse(fs.readFileSync(BRIDGE(), 'utf8')).token === bridge.info?.token) fs.rmSync(BRIDGE()); } catch { /* already gone */ }
  bridge = null;
}
