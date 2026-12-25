// Studio d'animation du personnage : fenêtre d'édition de poses et d'animations
// (.codieanim), export .vrma vers la bibliothèque du fond d'écran.
// Utilisé par l'app (menu, réglages) et par src/studio/standalone.mjs.
//
// Pont MCP : tant que le studio est ouvert, un petit serveur HTTP sur 127.0.0.1
// (port libre, jeton aléatoire) est décrit dans <appHome>/anim-editor/bridge.json ;
// src/studio/mcp-server.mjs s'y connecte.
import { BrowserWindow, ipcMain, dialog, protocol, net, session, app } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { appHome } from '../shared/device.mjs';
import { AnimationLibrary } from './animations.mjs';
import { defaultAlive, normalizeAlive } from '../shared/alive.mjs';
import { VARIANT_LABELS } from '../shared/gestures.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..'); // racine de l'app (app.asar une fois installée)
const STUDIO = path.join(ROOT, 'src', 'studio');
const HOME = () => path.join(appHome(), 'anim-editor');
const BRIDGE = () => path.join(HOME(), 'bridge.json');
const PARTITION = 'persist:studio';

// À appeler avant app.whenReady() : fetch() et WebAssembly (MediaPipe) marchent
// avec ce protocole privé, pas avec file://.
export function registerStudioScheme() {
  protocol.registerSchemesAsPrivileged([{ scheme: 'cae', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, codeCache: true } }]);
}

const MIME = { '.mjs': 'text/javascript', '.js': 'text/javascript', '.wasm': 'application/wasm', '.html': 'text/html', '.css': 'text/css', '.json': 'application/json', '.task': 'application/octet-stream', '.png': 'image/png', '.svg': 'image/svg+xml' };
const MEDIA_MIME = { '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };
// Seules ces parties de l'app sont servies au studio.
const SERVED = ['src', 'node_modules'];

// Fichier servi par plages d'octets : sans cela, une vidéo n'est pas navigable.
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
let opts = { t: s => s, i18n: () => ({ lang: 'fr', dict: {} }), onLibraryChanged: () => {}, icon: undefined, model: () => null, emotions: () => ({}), hidden: false };
const ALIVE = () => path.join(appHome(), 'alive.json');
const library = () => new AnimationLibrary(path.join(appHome(), 'animations'));

const FILTERS = () => ({
  model: [{ name: opts.t('Modèle VRM'), extensions: ['vrm', 'glb'] }],
  project: [{ name: opts.t('Projet d’animation'), extensions: ['codieanim'] }],
  animation: [{ name: opts.t('Animation VRM / Mixamo / MMD'), extensions: ['vrma', 'fbx', 'vmd'] }],
  vrma: [{ name: 'VRM Animation', extensions: ['vrma'] }],
  audio: [{ name: opts.t('Son'), extensions: ['mp3', 'wav', 'ogg', 'm4a', 'aac', 'flac', 'opus'] }],
  media: [{ name: opts.t('Vidéo ou image'), extensions: ['mp4', 'webm', 'mov', 'm4v', 'png', 'jpg', 'jpeg', 'webp'] }],
});

// Les appels ne sont acceptés que de la fenêtre du studio.
const ok = fn => async (e, ...a) => {
  if (!win || e.sender !== win.webContents) return { ok: false, error: 'refusé' };
  try { return { ok: true, value: await fn(...a) }; } catch (err) { return { ok: false, error: err.message }; }
};

let ready = false;
// t(texte), i18n() → { lang, dict }, onLibraryChanged(), model() → .vrm à ouvrir, hidden.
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
  // Webcam pour la capture de pose (session propre au studio).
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
  // Vidéos / images choisies pour la capture : servies par cae://media/ (liste blanche).
  ipcMain.handle('ae:mediaUrl', ok(file => { media.add(path.resolve(file)); return `cae://media/${encodeURIComponent(path.resolve(file))}`; }));
  ipcMain.handle('ae:dirty', ok((d, title) => { dirty = !!d; if (title) win.setTitle(title); }));
  ipcMain.handle('ae:info', ok(() => {
    const model = process.env.CODIE_AE_MODEL || opts.model();
    return { model: model && fs.existsSync(model) ? model : null, home: HOME(), projects: path.join(HOME(), 'projets'), animations: path.join(appHome(), 'animations'), hidden: opts.hidden, bridge: bridge ? { port: bridge.info.port } : null };
  }));
  ipcMain.handle('ae:poseModel', ok(() => { const b = fs.readFileSync(path.join(STUDIO, 'models', 'pose_landmarker_full.task')); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); }));
  ipcMain.handle('ae:i18n', ok(() => opts.i18n()));
  // Envoi dans la bibliothèque du fond d'écran.
  // id : animation déjà envoyée, à remplacer ; sinon un nouveau fichier est créé
  // sans jamais en écraser un autre qui porterait le même nom.
  ipcMain.handle('ae:toLibrary', ok((name, bytes, { category, label, id: known, project } = {}) => {
    const lib = library(), dir = lib.dir;
    const old = known ? lib.list().find(a => a.id === known && /\.vrma$/i.test(a.id)) : null;
    const safe = String(name).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim().slice(0, 60) || 'animation';
    let id = old?.id ?? `${safe}.vrma`;
    for (let i = 2; !old && fs.existsSync(path.join(dir, id)); i++) { id = `${safe} (${i}).vrma`; label = `${name} (${i})`; }
    const file = old?.file ?? path.join(dir, id);
    fs.writeFileSync(file, Buffer.from(bytes));
    lib.list();
    // Ajout automatique : « geste », donc jamais jouée au hasard avant d'être placée.
    lib.update(id, { category: category ?? old?.category ?? 'gesture', label: label || safe, project });
    opts.onLibraryChanged();
    return { file, id };
  }));
  ipcMain.handle('ae:library', ok(() => ({
    builtin: Object.entries(VARIANT_LABELS).map(([id, label]) => ({ id, label })),
    items: library().list().map(({ id, file, label, category, enabled, project, pack }) => ({ id, file, label, category, enabled, pack, project: project && fs.existsSync(project) ? project : null, stamp: fs.statSync(file).mtimeMs })),
  })));
  ipcMain.handle('ae:importLibrary', ok(file => {
    const lib = library(), { added, skipped } = lib.import([file]);
    if (!added.length) throw new Error(skipped[0] ?? 'import impossible');
    for (const id of added) lib.update(id, { category: 'gesture' });
    opts.onLibraryChanged();
    return added;
  }));
  // Mode vivant : poses, passages, repos et gestes (alive.json).
  ipcMain.handle('ae:alive', ok(() => {
    if (fs.existsSync(ALIVE())) {
      let saved = null;
      try { saved = normalizeAlive(JSON.parse(fs.readFileSync(ALIVE(), 'utf8'))); } catch { /* illisible */ }
      if (saved) return saved;
      fs.copyFileSync(ALIVE(), `${ALIVE()}.illisible`); // gardé, au lieu d'être écrasé
    }
    return defaultAlive({ library: library().list(), emotions: opts.emotions() });
  }));
  ipcMain.handle('ae:saveAlive', ok(data => {
    const a = normalizeAlive(data);
    if (!a) throw new Error('il faut au moins une pose');
    fs.writeFileSync(`${ALIVE()}.tmp`, JSON.stringify(a, null, 2));
    fs.renameSync(`${ALIVE()}.tmp`, ALIVE());
    return a;
  }));
}

export function openStudio() {
  if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); return win; }
  const hidden = opts.hidden;
  dirty = false;
  win = new BrowserWindow({
    width: 1600, height: 960, minWidth: 1100, minHeight: 700,
    show: false, backgroundColor: '#1c1c22', title: opts.t('Studio d’animation'),
    // Même barre que les autres fenêtres (main.mjs, modernWindow). Le studio reste
    // sombre quel que soit le thème de Windows : les boutons sont donc clairs.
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
      const result = await win.webContents.executeJavaScript(`window.__editor ? window.__editor.call(${JSON.stringify(String(tool))}, ${JSON.stringify(args ?? {})}) : Promise.reject(new Error('éditeur pas encore prêt'))`, true);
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
  try { bridge.server.close(); } catch { /* déjà fermé */ }
  try { if (JSON.parse(fs.readFileSync(BRIDGE(), 'utf8')).token === bridge.info?.token) fs.rmSync(BRIDGE()); } catch { /* déjà parti */ }
  bridge = null;
}
