// Interface storybook: the real pages of the application, loaded with the real bridge
// (preload.cjs) but a fake Pod and predefined states (stories.mjs). Nothing touches
// the user's data or the network.
//   npm run storybook                      navigation window
//   npm run storybook -- --capture <dir>   PNG captures of all stories (hidden windows)
import { app, BrowserWindow, WebContentsView, ipcMain, nativeTheme } from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const SRC = path.join(here, '..');
const RENDERER = path.join(SRC, 'renderer');
const PRELOAD = path.join(SRC, 'preload', 'preload.cjs');
// Separate data: never the application folder.
process.env.CODIE_WALLPAPER_HOME = path.join(os.tmpdir(), 'codie-storybook');
fs.mkdirSync(process.env.CODIE_WALLPAPER_HOME, { recursive: true });
// Captures: separate Chromium profile, otherwise the storage stays locked by an already open storybook window.
app.setPath('userData', path.join(process.env.CODIE_WALLPAPER_HOME, process.argv.includes('--capture') ? `capture-${process.pid}` : 'electron'));

const { STORIES, DEFAULTS, BASE_SETTINGS } = await import('./stories.mjs');
const { DemoDevice } = await import('../main/demo.mjs');
const { defaultAlive } = await import('../shared/alive.mjs');
const { NEWS } = await import('../shared/whats-new.mjs');
const { shippedPacks } = await import('../main/packs.mjs');
const { CharacterService } = await import('../main/character.mjs');
const { ChatService } = await import('../main/chat.mjs');
const { sanitizeScene } = await import('../main/scenes.mjs');
const { setLanguage, LANGUAGES, t } = await import('../shared/i18n.mjs');

const args = process.argv.slice(2);
const captureDir = args.includes('--capture') ? path.resolve(args[args.indexOf('--capture') + 1] || 'storybook-shots') : null;
let lang = args.includes('--lang') ? args[args.indexOf('--lang') + 1] : 'fr';
let theme = 'dark';

// ---- State of the current story ---------------------------------------------------
let story = STORIES[0];
let session = null; // modifiable state (settings change while the page is being used)
let view = null, win = null;
const merge = (a, b) => (b && typeof b === 'object' && !Array.isArray(b) && a && typeof a === 'object' && !Array.isArray(a)) ? Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])].map(k => [k, k in b ? merge(a[k], b[k]) : a[k]])) : (b === undefined ? a : b);
function start(s) {
  story = s;
  const o = { ...DEFAULTS, ...s };
  session = {
    settings: merge(structuredClone(BASE_SETTINGS), s.settings ?? {}),
    device: o.device, pods: structuredClone(o.pods), perf: o.perf, share: o.share,
  };
}
const target = () => view?.webContents ?? null;
const log = (kind, text) => win?.webContents.send('sb:log', { kind, text, at: Date.now() });
const pushState = () => target()?.send('state', appState());
const appState = () => ({ settings: session.settings, background: { type: 'color', value: '#1b1d2a' }, desktopMode: 'progman-child', device: session.device, scene: null, memory: story.memory ?? { mode: 'on', reason: null } });

// ---- Fake backend: all the preload channels ---------------------------------------
const demo = new DemoDevice({ portrait: null });
const dev = () => {
  if (!session.device.paired) throw Object.assign(new Error('Codie non appairé'), { code: 'NOT_PAIRED' });
  return demo;
};
const emit = (ch, data) => target()?.send(ch, data);
const characters = new CharacterService({ dev, onModel: () => {}, emit });
const chat = new ChatService({ dev, emit });
function dict() {
  if (lang === 'fr') return {};
  try { return JSON.parse(fs.readFileSync(path.join(SRC, 'locales', `${lang}.json`), 'utf8')); } catch { return {}; }
}
const svgThumb = (label, hue) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><defs><linearGradient id="g" x2="1" y2="1"><stop offset="0" stop-color="hsl(${hue} 60% 45%)"/><stop offset="1" stop-color="hsl(${hue + 40} 60% 25%)"/></linearGradient></defs><rect width="320" height="180" fill="url(#g)"/><text x="16" y="160" font-family="Segoe UI" font-size="20" fill="#fff">${label}</text></svg>`)}`;

// Fictional diagram: "Look at the sky" is placed in it, not the others.
const demoAlive = () => defaultAlive({ library: [{ id: 'pack:regarder-ciel', category: 'idle' }] });

const handlers = {
  state: () => appState(),
  i18n: () => ({ lang, dict: dict(), languages: LANGUAGES, preference: session.settings.language ?? 'auto' }),
  'settings:set': patch => { session.settings = merge(session.settings, patch); pushState(); return session.settings; },
  displays: () => [{ id: 1, label: 'Écran 1 (1920×1080) – principal' }, { id: 2, label: 'Écran 2 (2560×1440)' }],
  'window:env': () => ({ mica: false }),
  'device:list': () => session.pods,
  'device:activate': id => { session.pods = session.pods.map(p => ({ ...p, active: p.deviceId === id })); const p = session.pods.find(x => x.active); session.device = { ...session.device, name: p.label, host: p.host }; pushState(); return session.pods; },
  'device:forget': id => { session.pods = session.pods.filter(p => p.deviceId !== id); return session.pods; },
  'device:rename': (id, label) => { session.pods = session.pods.map(p => p.deviceId === id ? { ...p, label } : p); return session.pods; },
  'device:scan': () => [{ host: '192.168.1.42', port: 8081, deviceId: 'demo-1', label: 'Pod du salon – 192.168.1.42' }, { host: '192.168.1.80', port: 8081, deviceId: 'demo-3', label: 'Pod a1b2c3 – 192.168.1.80' }],
  'device:pairRequest': () => ({ challenge_id: 'demo' }),
  'perf:status': () => session.perf,
  'screen:status': () => session.share,
  'screen:defaults': () => ({ prompt: 'Commente ce que tu vois à l’écran, en une ou deux phrases.', twitchPrompt: 'Réponds aux spectateurs du chat, brièvement.', bots: 'nightbot, streamelements' }),
  'screen:sources': () => [['Écran 1', 210], ['Écran 2', 260], ['Jeu – fenêtre', 20], ['Navigateur', 330]].map(([n, h], i) => ({ id: i < 2 ? `screen:${i + 1}` : `window:${i}`, name: n, kind: i < 2 ? 'screen' : 'window', thumb: svgThumb(n, h) })),
  'screen:toggle': on => { session.share = on ? { ...DEFAULTS.share, enabled: true, state: 'watching', watchScreen: true } : { enabled: false, twitch: { state: 'off' } }; emit('screen:status', session.share); return session.share; },
  'overlay:sync': () => ({ url: 'http://127.0.0.1:7827/', characterUrl: session.settings.obsCharacter?.enabled ? 'http://127.0.0.1:7827/character' : null, error: null }),
  'device:api': (method, sub, body) => {
    const o = story.api?.[sub.split('?')[0]] ?? story.api?.['*'];
    if (o?.error) throw Object.assign(new Error(o.error), { code: o.code });
    if (o) return o.data;
    return demo.request(method, `/v1/api/data/user${sub}`, body);
  },
  'models:list': () => ({ remote: [], local: [{ character: 'Mon modèle', outfit: 'Fichier local', vrm: 'C:\\demo\\mon-modele.vrm' }], remoteError: null }),
  'alive:get': () => demoAlive(),
  'alive:status': () => story.alive ?? { kind: 'default', pack: null, backup: null },
  'alive:reset': () => ({ kind: 'default', pack: null, backup: Date.now() }),
  'alive:restore': () => ({ kind: 'own', pack: null, backup: null }),
  // The real shipped packs, and an imported one without a picture.
  'packs:list': () => [
    ...shippedPacks({ t }).map(p => ({ ...p, image: pathToFileURL(p.image).href, shipped: true, pack: story.alive?.pack === p.name ? p.name : null, update: story.packUpdate === p.name })),
    { pack: 'idles', source: 'zip:demo-0001', name: 'Idles du quotidien', description: null, author: 'Communauté', license: 'CC-BY 4.0', count: 2, hasAlive: false, image: null },
  ],
  'packs:inspect': () => ({ name: 'Pack reçu', count: 12, hasAlive: true, image: null, file: 'C:\\demo\\pack.zip', plain: false }),
  'packs:use': (which, o) => ({ name: 'Glamour', added: 2, updated: 3, removed: 1, kept: 1, alive: !!o.alive }),
  'packs:exportInfo': () => ({ placed: 9, all: 14, fromPlaced: [], fromAll: ['Idles du quotidien'] }),
  'packs:export': () => ({ file: 'C:\\demo\\Mon pack.zip', count: 9 }),
  'animations:list': () => [
    { id: 'pack:regarder-ciel', label: 'Regarder le ciel', category: 'idle', weight: 1.5, enabled: true, pack: 'idles', packInfo: { name: 'Idles du quotidien', author: 'Communauté', license: 'CC-BY 4.0' }, status: { ok: true } },
    { id: 'pack:coucou', label: 'Coucou', category: 'greeting', weight: 1, enabled: true, pack: 'idles', packInfo: { name: 'Idles du quotidien', author: 'Communauté', license: 'CC-BY 4.0' }, status: { ok: true } },
    { id: 'file:danse', label: 'Danse (MMD)', category: 'idle', weight: 0.5, enabled: false, pack: null, status: { ok: false, error: 'aucune clé d’os' } },
  ],
  'animations:get': () => Object.entries({ lookAround: 'Regarder autour', headTilt: 'Pencher la tête', stretch: 'S’étirer', handsBehindBack: 'Mains dans le dos', weightShift: 'Changer d’appui', wave: 'Faire coucou', yawn: 'Bâiller', doze: 'Somnoler', happyBounce: 'Petit sourire' }).map(([id, label]) => ({ id, label, external: false })),
  'scenes:list': () => ({ list: [{ id: 'demo-scene', name: 'Coucher de soleil' }, { id: 'demo-2', name: 'Chambre de nuit' }], active: session.settings.scene ?? null, mode: session.settings.screens?.mode ?? 'single', screens: story.screens ?? [] }),
  'screens:done': () => false,
  'editor:env': () => ({ aspect: 16 / 9, width: 1920, height: 1080 }),
  'scenes:get': () => ({ scene: sanitizeScene(story.scene), base: '' }),
  'chat:info': () => chat.info(),
  'chat:history': (slot, cursor) => chat.history(slot, cursor),
  // Fictional off-memory conversation (Lilya, imaginary game).
  'chat:offline': () => [
    { id: 'o1', at: Date.now() - 300000, slot: 1, source: 'game', user: '📷 Capture du jeu', bot: 'Oh, tu entres dans la caverne de cristal ! Garde ta potion pour le gardien du fond.' },
    { id: 'o2', at: Date.now() - 120000, slot: 1, source: 'chat', user: 'Je fais quoi contre ce boss ?', bot: 'Esquive ses vagues bleues puis frappe son flanc gauche quand il recharge.' },
  ],
  'chat:offlineClear': () => true,
  'character:state': () => ({ state: 'Idle' }),
  'char:list': () => characters.list(),
  'char:thumb': () => null,
  'mcp:status': () => (session.settings.integrations?.mcp ?? []).map(sv => ({ id: sv.id, state: sv.enabled ? 'online' : 'off', error: null, tools: [{ name: 'generate_image', description: 'Génère une image', risk: 'reversible' }, { name: 'list_workflows', description: 'Liste les workflows', risk: 'read' }] })),
  'mcp:prereqs': () => ({ node: true, uv: false, docker: false, python: true, browsers: { chrome: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', msedge: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe', brave: null } }),
  'mcp:test': draft => draft.kind === 'http' ? { ok: true, tools: [{ name: 'searchJiraIssuesUsingJql', risk: 'read' }, { name: 'getJiraIssue', risk: 'read' }, { name: 'createJiraIssue', risk: 'reversible' }], oauth: true } : { ok: false, error: 'programme « uvx » introuvable', code: null },
  'mcp:secretKeys': () => ({ key: false, env: ['COMFY_URL'], headers: [], oauth: false }),
  'tools:slots': () => ({ ours: 2, others: 2, online: 'online', plugin: false }),
  'tools:log': () => [{ at: Date.now() - 120000, who: 'ComfyUI', tool: 'generate_image', result: 'réussi', ms: 14000 }],
  'platforms:status': () => ({ twitchBot: { state: 'off', connected: false, login: null }, youtube: { state: 'off' }, kick: { state: 'off' }, streamerbot: { state: 'off' }, youtubeKey: false }),
  'updates:status': () => story.updates ?? { supported: true, state: 'none', version: null, error: null, lastCheck: 0 },
  'updates:check': () => story.updates ?? { supported: true, state: 'none', version: null, error: null, lastCheck: 0 },
  'updates:install': () => null,
  'news:get': () => ({ version: NEWS[0].version, news: story.news ?? NEWS.slice(0, 1), covers: shippedPacks({ t }).map(p => ({ name: p.name, image: pathToFileURL(p.image).href })) }),
  'app:info': () => ({ version: JSON.parse(fs.readFileSync(path.join(SRC, '..', 'package.json'), 'utf8')).version, electron: process.versions.electron, home: '%APPDATA%\\codie-wallpaper', packaged: false }),
};
const channels = [...fs.readFileSync(PRELOAD, 'utf8').matchAll(/call\('([^']+)'/g)].map(m => m[1]);
for (const ch of new Set(channels)) {
  ipcMain.handle(ch, async (e, ...a) => {
    if (e.sender !== target()) return { ok: false, error: 'storybook : page inconnue' };
    const h = handlers[ch];
    if (!h) { log('action', `${ch}(${a.map(x => JSON.stringify(x)).join(', ').slice(0, 160)})`); return { ok: true, data: null }; }
    if (ch === 'settings:set' || ch.includes(':activate') || ch.includes(':forget') || ch === 'screen:toggle' || ch === 'device:api' && a[0] !== 'GET') log('action', `${ch}(${a.map(x => JSON.stringify(x)).join(', ').slice(0, 160)})`);
    try { return { ok: true, data: await h(...a) }; } catch (err) { return { ok: false, error: err.message, code: err.code }; }
  });
}

// ---- Loading of a story ------------------------------------------------------
function storyUrlArgs(s) { return s.query ? { query: s.query } : undefined; }
async function load(wc, s) {
  start(s);
  nativeTheme.themeSource = theme;
  setLanguage(lang);
  await wc.loadFile(path.join(RENDERER, s.page), storyUrlArgs(s)).catch(() => {});
  for (const [ch, data] of s.events ?? []) setTimeout(() => wc.send(ch, data), 600);
  // Story focused on a lower part of the page.
  // Actions of the story: clicks then typing, before scrolling.
  if (s.actions) setTimeout(async () => {
    for (const [kind, sel, value] of s.actions) {
      const js = kind === 'click' ? `document.querySelector(${JSON.stringify(sel)})?.click()`
        : `(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (e) { e.value = ${JSON.stringify(value)}; e.dispatchEvent(new Event('input')); } })()`;
      await wc.executeJavaScript(js).catch(() => {});
      await new Promise(r => setTimeout(r, 250));
    }
  }, 700);
  if (s.scrollTo) for (const ms of [900, 1500, ...(s.actions ? [(s.wait ?? 2000) - 500] : [])]) setTimeout(() => wc.executeJavaScript(`document.querySelector(${JSON.stringify(s.scrollTo)})?.scrollIntoView({ block: 'start' })`).catch(() => {}), ms);
}

if (captureDir) {
  // Captures: hidden window, one image per story.
  app.whenReady().then(async () => {
    fs.mkdirSync(captureDir, { recursive: true });
    // Profiles of previous captures (still locked when they exited): cleaned at the next launch.
    for (const d of fs.readdirSync(process.env.CODIE_WALLPAPER_HOME)) if (d.startsWith('capture-') && d !== `capture-${process.pid}`) { try { fs.rmSync(path.join(process.env.CODIE_WALLPAPER_HOME, d), { recursive: true, force: true }); } catch { /* still in use */ } }
    const only = args.includes('--only') ? args[args.indexOf('--only') + 1].split(',') : null;
    for (const s of STORIES.filter(x => !only || only.includes(x.id))) {
      const size = s.size ?? DEFAULTS.size;
      const w = new BrowserWindow({ show: false, width: size.width, height: size.height, useContentSize: true, backgroundColor: '#1c1c22', webPreferences: { preload: PRELOAD } });
      view = { webContents: w.webContents };
      w.webContents.on('console-message', (_e, level, message, line, source) => { if (level >= 2) console.log(`[${s.id}] ${message} (${path.basename(source || '')}:${line})`); });
      await load(w.webContents, s);
      await new Promise(r => setTimeout(r, s.wait ?? (s.page === 'character.html' ? 3500 : 1800)));
      fs.writeFileSync(path.join(captureDir, `${s.id}.png`), (await w.webContents.capturePage()).toPNG());
      console.log(`capture : ${s.id}`);
      w.destroy();
    }
    app.exit(0);
  });
} else {
  app.whenReady().then(() => {
    win = new BrowserWindow({ width: 1400, height: 900, minWidth: 900, minHeight: 600, title: 'Codie Wallpaper – Storybook', backgroundColor: '#16161b', autoHideMenuBar: true, webPreferences: { preload: path.join(here, 'index-preload.cjs') } });
    view = new WebContentsView({ webPreferences: { preload: PRELOAD } });
    win.contentView.addChildView(view);
    win.loadFile(path.join(here, 'index.html'));
    win.on('closed', () => app.quit());
  });
  ipcMain.handle('sb:stories', () => ({ stories: STORIES.map(s => ({ id: s.id, group: s.group, title: s.title, size: s.size ?? DEFAULTS.size })), languages: [{ code: 'fr', name: 'Français' }, ...LANGUAGES.filter(l => l.code !== 'fr')], lang, theme }));
  ipcMain.handle('sb:open', async (_e, id, opts = {}) => {
    if (opts.lang) lang = opts.lang;
    if (opts.theme) theme = opts.theme;
    const s = STORIES.find(x => x.id === id) ?? STORIES[0];
    await load(view.webContents, s);
    return s.size ?? DEFAULTS.size;
  });
  ipcMain.handle('sb:bounds', (_e, r) => view?.setBounds({ x: Math.round(r.x), y: Math.round(r.y), width: Math.max(0, Math.round(r.width)), height: Math.max(0, Math.round(r.height)) }));
  ipcMain.handle('sb:reload', () => view?.webContents.reload());
  ipcMain.handle('sb:devtools', () => view?.webContents.openDevTools({ mode: 'detach' }));
}
app.on('window-all-closed', () => { if (!captureDir) app.quit(); });
