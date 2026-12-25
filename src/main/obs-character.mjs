// Personnage pour OBS : la page /character du serveur local (127.0.0.1) affiche
// le personnage seul, sur fond transparent et avec un éclairage neutre, à
// ajouter comme « Source navigateur ». OBS gère la transparence de ces sources :
// ni incrustation (chroma key) ni module externe. La page réutilise le rendu du
// fond d'écran ; elle reçoit l'état, les animations et la voix par SSE.
import fs from 'node:fs';
import path from 'node:path';

export const OBS_DEFAULTS = {
  enabled: false,
  x: 0,          // -1..1
  y: 0,          // -1..1
  zoom: 1,       // 0.3..4
  rotation: 0,   // degrés
  voice: false,  // jouer aussi la voix dans OBS (sinon : bouche animée, son par le PC)
  fps: 60,
};

const MIME = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.html': 'text/html; charset=utf-8', '.css': 'text/css' };
// Seuls ces dossiers de l'application sont servis.
const PUBLIC = ['src/renderer/', 'src/vendor/', 'node_modules/three/', 'node_modules/@pixiv/',
  ...['alive', 'emotions', 'gestures'].map(f => `src/shared/${f}.mjs`), ...['rig', 'anim', 'hands', 'breath'].map(f => `src/studio/${f}.mjs`)];

const PAGE = `<!DOCTYPE html>
<html lang="fr"><head><meta charset="utf-8"><title>Codie – personnage</title>
<style>
  html, body { margin: 0; height: 100%; overflow: hidden; background: transparent !important; }
  canvas { position: fixed; inset: 0; display: block; width: 100vw; height: 100vh; transition: opacity var(--fade, .6s) ease; }
  #bgVideo, #layers, #gazeMarker { display: none !important; }
  #msg { position: fixed; left: 50%; bottom: 8%; transform: translateX(-50%); color: #fff; font: 600 18px system-ui, sans-serif; text-shadow: 0 1px 3px #000, 0 0 8px #000; }
</style>
<script type="importmap">
{ "imports": {
  "three": "/app/node_modules/three/build/three.module.js",
  "three/addons/": "/app/src/vendor/three/addons/",
  "@pixiv/three-vrm": "/app/node_modules/@pixiv/three-vrm/lib/three-vrm.module.js",
  "@pixiv/three-vrm-animation": "/app/node_modules/@pixiv/three-vrm-animation/lib/three-vrm-animation.module.js"
} }
</script>
<script src="/codie/shim.js"></script>
</head>
<body>
<video id="bgVideo" muted loop playsinline hidden></video>
<div id="layers"></div>
<div id="gazeMarker" hidden></div>
<div id="msg"></div>
<script type="module" src="/app/src/renderer/wallpaper.mjs"></script>
</body></html>`;

// Remplace le pont IPC de l'application (preload) par HTTP + SSE.
const SHIM = `(() => {
  const handlers = new Map();
  const es = new EventSource('/codie/events');
  const b64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  es.onmessage = e => {
    const { ch, data } = JSON.parse(e.data);
    const v = ch === 'voice:segment' ? { ...data, data: b64(data.data) } : data;
    for (const fn of handlers.get(ch) ?? []) fn(v);
  };
  const get = async u => { const r = await fetch(u); if (!r.ok) throw new Error(await r.text()); return r; };
  const none = async () => null;
  window.codie = {
    obs: true,
    state: () => get('/codie/state').then(r => r.json()),
    i18n: () => get('/codie/i18n').then(r => r.json()),
    readModel: f => get('/codie/file?path=' + encodeURIComponent(f)).then(r => r.arrayBuffer()),
    listAnimations: () => get('/codie/animations').then(r => r.json()),
    alive: () => get('/codie/alive').then(r => r.json()),
    animationStatus: none, reportAnimations: none, previewEdit: none,
    on: (ch, fn) => { if (!handlers.has(ch)) handlers.set(ch, new Set()); handlers.get(ch).add(fn); return () => handlers.get(ch).delete(fn); },
  };
})();`;

export class ObsCharacter {
  // root : dossier de l'application ; settings() : réglages ; animations() : bibliothèque ;
  // alive() : diagramme du mode Vivant ;
  // i18n() : { lang, dict } ; port() : port du serveur (contrôle de l'en-tête Host).
  constructor({ root, settings, animations, alive, i18n, port }) {
    Object.assign(this, { root, settings, animations, alive, i18n, port });
    this.clients = new Set();
  }

  config() { return { ...OBS_DEFAULTS, ...this.settings().obsCharacter }; }
  get enabled() { return !!this.config().enabled; }

  // État vu par la page : cadrage propre à OBS, pas d'arrière-plan ni de scène.
  state() {
    const s = this.settings(), o = this.config();
    return {
      // Seulement ce dont le rendu a besoin (rien du Pod, de Twitch ni des consignes).
      settings: {
        model: s.model ? { vrm: s.model.vrm } : null, language: s.language,
        animLiveliness: s.animLiveliness,
        offsetX: o.x, offsetY: o.y, zoom: o.zoom, rotationY: o.rotation,
        lookAtCursor: false, animGreet: false, fps: o.fps, scene: null,
        voiceVolume: o.voice ? s.voiceVolume ?? 1 : 0,
      },
      background: { type: 'transparent' }, scene: null, desktopMode: null, device: null,
    };
  }

  // Fichiers que la page a le droit de lire : le modèle et les animations activées.
  allowed(file) {
    const norm = f => path.resolve(String(f)).toLowerCase();
    const want = norm(file);
    const s = this.settings();
    if (s.model?.vrm && norm(s.model.vrm) === want) return true;
    return this.animations().some(a => a.enabled && norm(a.file) === want);
  }

  emit(ch, data) {
    if (!this.clients.size) return;
    let payload = data;
    if (ch === 'voice:segment') payload = { ...data, data: Buffer.from(data.data ?? []).toString('base64') };
    const line = `data: ${JSON.stringify({ ch, data: payload })}\n\n`;
    for (const c of this.clients) c.write(line);
  }
  pushState() { if (this.clients.size) this.emit('state', this.state()); }

  close() { for (const c of this.clients) c.end(); this.clients.clear(); }

  // Renvoie true si la requête a été traitée.
  handle(req, res, url) {
    const p = url.pathname;
    if (p !== '/character' && !p.startsWith('/codie/') && !p.startsWith('/app/')) return false;
    // Contre le « DNS rebinding » : seule une adresse locale est acceptée.
    const host = String(req.headers.host ?? '').toLowerCase();
    if (host !== `127.0.0.1:${this.port()}` && host !== `localhost:${this.port()}`) { res.writeHead(403).end(); return true; }
    if (!this.enabled) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Personnage pour OBS désactivé dans Codie Wallpaper.'); return true; }
    const json = v => { res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(v)); };

    if (p === '/character') { res.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-store' }); res.end(PAGE); return true; }
    if (p === '/codie/shim.js') { res.writeHead(200, { 'Content-Type': MIME['.js'], 'Cache-Control': 'no-store' }); res.end(SHIM); return true; }
    if (p === '/codie/state') { json(this.state()); return true; }
    if (p === '/codie/i18n') { json(this.i18n()); return true; }
    if (p === '/codie/animations') { json(this.animations()); return true; }
    if (p === '/codie/alive') { json(this.alive()); return true; }
    if (p === '/codie/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
      res.write('retry: 2000\n\n');
      this.clients.add(res);
      req.on('close', () => this.clients.delete(res));
      return true;
    }
    if (p === '/codie/file') {
      const f = url.searchParams.get('path');
      if (!f || !this.allowed(f)) { res.writeHead(403).end(); return true; }
      fs.readFile(f, (err, buf) => {
        if (err) { res.writeHead(404).end(); return; }
        res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store' });
        res.end(buf);
      });
      return true;
    }
    if (p.startsWith('/app/')) {
      const rel = decodeURIComponent(p.slice(5)).replace(/\\/g, '/');
      if (rel.includes('..') || !PUBLIC.some(d => rel.startsWith(d))) { res.writeHead(403).end(); return true; }
      fs.readFile(path.join(this.root, rel), (err, buf) => {
        if (err) { res.writeHead(404).end(); return; }
        res.writeHead(200, { 'Content-Type': MIME[path.extname(rel).toLowerCase()] ?? 'application/octet-stream', 'Cache-Control': 'no-cache' });
        res.end(buf);
      });
      return true;
    }
    res.writeHead(404).end();
    return true;
  }
}
