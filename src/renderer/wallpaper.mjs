import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { VRMLoaderPlugin, VRMUtils } from '@pixiv/three-vrm';
import { VRMLookAtQuaternionProxy } from '@pixiv/three-vrm-animation';
import { Motion, loadExternalClip, BLEND } from './motion.mjs';
import { AlivePlayer } from './alive-player.mjs';
import { Body } from './body.mjs';
import { TakeStore } from './take-store.mjs';
import { Rig } from '../studio/rig.mjs';
import { EXPRESSIONS } from '../studio/anim.mjs';
import { animationId } from '../shared/gestures.mjs';
import { t } from './i18n.mjs';

const msg = document.getElementById('msg');
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'low-power' });
renderer.setClearColor(0x000000, 0);
renderer.outputColorSpace = THREE.SRGBColorSpace;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(30, 1, 0.05, 50);
const ambient = new THREE.AmbientLight(0xffffff, 0.9);
scene.add(ambient);
const sun = new THREE.DirectionalLight(0xffffff, 1.6);
sun.position.set(0.6, 1.5, 2);
scene.add(sun);
const rim = new THREE.DirectionalLight(0xffffff, 0);
scene.add(rim, sun.target, rim.target);
const PREVIEW = new URLSearchParams(location.search).has('preview');
// Source navigateur OBS : personnage seul, fond transparent, éclairage neutre.
const OBS = !!window.codie.obs;
if (OBS) document.body.classList.add('obs');
// Linux : fenêtre transparente posée sur le bureau, déplacée en la faisant glisser.
if (new URLSearchParams(location.search).has('overlay')) document.documentElement.classList.add('overlay');
if (PREVIEW) document.body.classList.add('preview');

const lookTarget = new THREE.Object3D();
scene.add(lookTarget);

let settings = null, vrm = null, loadedFile = null, modelHeight = 1.6;
// Mise en scène active (ou null) et position courante du personnage.
const stage = { scene: null, spot: 0, timer: null, swap: null, run: 0, pending: null, pinned: null, play: false, clips: new Map(), poseKey: null };
const cursor = { x: 0.5, y: 0.4 };
const clock = new THREE.Clock();
let nextBlink = 2;
let motion = null;
// Mode Vivant : diagramme fait dans le studio (alive.json), joué quand aucune pose
// de scène n'est imposée.
let live = null, body = null, rig = null, items = [];
const heads = new Map();              // hauteur de la tête dans chaque boucle
const night = { next: 0 };
const store = new TakeStore({ model: () => ({ vrm, rig }), read: f => window.codie.readModel(f), clip: id => motion?.find(id)?.action.getClip() ?? null });
const debugHold = new URLSearchParams(location.search).get('pose'); // ex. ?pose=wave@1.5
const presence = { awaySince: 0, lastWave: 0 };
// Parole : quand le Pod parle (discussion ou voix), la bouche s'anime.
const speaking = { on: false, level: 0, target: 0, next: 0, lastTalk: 0 };

// ---- Voix jouée sur le PC -----------------------------------------------------
// Les segments (≈ phrases) arrivent dans l'ordre ; on les décode à la suite et
// on les enchaîne sans trou. L'analyseur donne le volume réel pour la bouche.
const voice = { ctx: null, gain: null, analyser: null, data: null, next: 0, turn: null, sources: new Set(), chain: Promise.resolve() };
function ensureVoice() {
  if (voice.ctx) return;
  voice.ctx = new AudioContext();
  voice.gain = voice.ctx.createGain();
  voice.analyser = voice.ctx.createAnalyser();
  voice.analyser.fftSize = 1024;
  voice.data = new Float32Array(voice.analyser.fftSize);
  voice.analyser.connect(voice.gain);
  voice.gain.connect(voice.ctx.destination);
}
function stopVoice() {
  for (const s of voice.sources) { try { s.stop(); } catch { /* fini */ } }
  voice.sources.clear();
  voice.next = 0;
}
function playSegment(seg) {
  ensureVoice();
  voice.chain = voice.chain.then(async () => {
    if (voice.ctx.state === 'suspended') await voice.ctx.resume();
    if (seg.turnId !== voice.turn) { stopVoice(); voice.turn = seg.turnId; }
    const bytes = seg.data instanceof Uint8Array ? seg.data : new Uint8Array(seg.data);
    const buf = await voice.ctx.decodeAudioData(bytes.slice().buffer);
    const src = voice.ctx.createBufferSource();
    src.buffer = buf;
    src.connect(voice.analyser);
    voice.gain.gain.value = settings?.voiceVolume ?? 1;
    const start = Math.max(voice.ctx.currentTime + 0.04, voice.next);
    src.start(start);
    voice.next = start + buf.duration;
    voice.sources.add(src);
    src.onended = () => voice.sources.delete(src);
    talkGesture();
  }).catch(e => console.error(`voix : segment illisible (${seg.format}) : ${e.message}`));
}
// Volume de la voix en cours (0..1), ou null si rien ne joue.
function voiceLevel() {
  if (!voice.ctx || !voice.sources.size) return null;
  voice.analyser.getFloatTimeDomainData(voice.data);
  let sum = 0;
  for (const v of voice.data) sum += v * v;
  return Math.min(1, Math.sqrt(sum / voice.data.length) * 5);
}

function resize() {
  const w = window.innerWidth, h = window.innerHeight;
  renderer.setPixelRatio(window.devicePixelRatio);
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  applyView();
}
window.addEventListener('resize', () => { resize(); renderLayers(); });

// Fenêtre déplacée (Linux) : le personnage et la caméra parcourent ensemble le
// même chemin dans le monde 3D. À l'écran rien ne bouge dans la fenêtre, mais
// les cheveux et les vêtements (spring bones) subissent l'inertie.
const sway = { x: 0, y: 0, toX: 0, toY: 0 };
const SWAY = 0.3; // intensité : à 1, un geste vif retourne les vêtements
window.codie.on('window:move', ({ dx, dy }) => {
  if (Math.hypot(dx, dy) > 600) return; // saut (autre écran, repositionnement) : pas d'à-coup
  const perPixel = 2 * camera.position.z * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) / window.innerHeight * SWAY;
  sway.toX += dx * perPixel;
  sway.toY -= dy * perPixel;
});
// Les positions arrivent par à-coups : on les rejoint en douceur.
function followWindow(dt) {
  const k = Math.min(1, dt * 15), x = (sway.toX - sway.x) * k, y = (sway.toY - sway.y) * k;
  sway.x += x; sway.y += y;
  camera.position.x += x; camera.position.y += y;
  vrm?.scene.position.set(sway.x, sway.y, 0);
}

// Cadrage : la caméra vise le haut du corps ; le zoom rapproche, le décalage
// déplace le personnage à l'écran (en part de l'écran, indépendant du zoom).
function applyView() {
  if (!settings) return;
  const w = window.innerWidth, h = window.innerHeight;
  const v = placement();
  const z = Math.max(0.2, v.zoom);
  // Zoom 1 : le personnage entier tient à l'écran avec une petite marge
  // (hauteur visible ≈ 1,15 × la taille du modèle). Plus on zoome, plus le
  // point visé remonte vers le visage.
  const visible = modelHeight * 1.15 / z;
  const dist = visible / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
  const focusY = Math.min(modelHeight * 0.5 + (modelHeight * 0.4) * (1 - 1 / z), modelHeight * 0.9);
  // Inclinaison : positive = caméra au-dessus (plongée), négative = en dessous (contre-plongée).
  const tilt = THREE.MathUtils.degToRad(v.tilt ?? 0);
  camera.position.set(0, focusY + Math.sin(tilt) * dist, Math.cos(tilt) * dist);
  camera.lookAt(0, focusY, 0);
  camera.position.x += sway.x; camera.position.y += sway.y;
  camera.setViewOffset(w, h, -v.x * w / 2, v.y * h / 2, w, h);
  camera.updateProjectionMatrix();
  if (vrm) vrm.scene.rotation.y = THREE.MathUtils.degToRad(v.rotation) + (vrm.meta?.metaVersion === '0' ? Math.PI : 0);
  placeLights();
}

// Position du personnage : celle de la scène si elle existe, sinon les réglages.
function currentSpot() { return stage.scene?.character.spots[stage.spot] ?? null; }
function placement() {
  const sp = currentSpot();
  if (sp) return { x: sp.x, y: sp.y, zoom: sp.zoom, rotation: sp.rotation, tilt: sp.tilt ?? 0, lookAtCursor: sp.lookAtCursor, gaze: sp.gaze ?? 'screen', gazePoint: sp.gazePoint ?? { x: 0.5, y: 0.4 } };
  return { x: settings?.offsetX ?? 0, y: settings?.offsetY ?? 0, zoom: settings?.zoom ?? 1, rotation: settings?.rotationY ?? 0, tilt: 0, lookAtCursor: !!settings?.lookAtCursor, gaze: 'screen' };
}

// ---- Éclairage -----------------------------------------------------------------
const DEFAULT_LIGHT = { ambient: { color: '#ffffff', intensity: 0.9 }, key: { color: '#ffffff', intensity: 1.6, azimuth: 17, elevation: 35 }, rim: { color: '#ffffff', intensity: 0, azimuth: 180, elevation: 20 } };
function lightDir(l, out) {
  const az = THREE.MathUtils.degToRad(l.azimuth ?? 0), el = THREE.MathUtils.degToRad(l.elevation ?? 30);
  return out.set(Math.sin(az) * Math.cos(el), Math.sin(el), Math.cos(az) * Math.cos(el)).multiplyScalar(3);
}
function placeLights() {
  const L = stage.scene?.lighting ?? DEFAULT_LIGHT;
  ambient.color.set(L.ambient.color); ambient.intensity = L.ambient.intensity;
  sun.color.set(L.key.color); sun.intensity = L.key.intensity;
  rim.color.set(L.rim.color); rim.intensity = L.rim.intensity;
  const center = new THREE.Vector3(0, modelHeight * 0.6, 0);
  sun.target.position.copy(center); rim.target.position.copy(center);
  sun.position.copy(center).add(lightDir(L.key, new THREE.Vector3()));
  rim.position.copy(center).add(lightDir(L.rim, new THREE.Vector3()));
}

// ---- Calques de la scène --------------------------------------------------------------
const layerBox = document.getElementById('layers');
const layerEls = new Map(); // id -> { el, key }
const FIT = { cover: 'cover', contain: 'contain', fill: '100% 100%', none: 'auto' };
function layerTransform(l, par = { x: 0, y: 0 }) {
  const px = (l.x ?? 0) * window.innerWidth / 2 + par.x, py = -(l.y ?? 0) * window.innerHeight / 2 + par.y;
  return `translate(${px}px, ${py}px) scale(${l.scale ?? 1})`;
}
function renderLayers() {
  const sc = stage.scene;
  const layers = sc?.layers ?? [];
  const seen = new Set();
  const charIdx = Math.max(0, layers.findIndex(l => l.type === 'character'));
  layers.forEach((l, i) => {
    if (l.type === 'character') return;
    seen.add(l.id);
    const key = `${l.type}|${l.url ?? ''}`;
    let rec = layerEls.get(l.id);
    if (rec && rec.key !== key) { rec.el.remove(); layerEls.delete(l.id); rec = null; }
    if (!rec) {
      const el = document.createElement(l.type === 'video' ? 'video' : 'div');
      el.className = 'layer';
      if (l.type === 'video') { Object.assign(el, { muted: true, loop: true, playsInline: true, autoplay: true }); if (l.url) { el.src = l.url; el.play().catch(() => {}); } }
      rec = { el, key };
      layerEls.set(l.id, rec);
      layerBox.append(el);
    }
    const el = rec.el;
    rec.layer = l;
    // Sous le personnage : 0..charIdx ; au-dessus : après le canevas.
    el.style.zIndex = String(i < charIdx ? i : 10 + i);
    el.style.display = l.hidden ? 'none' : '';
    el.style.opacity = String(l.opacity ?? 1);
    el.style.mixBlendMode = l.blend ?? 'normal';
    el.style.filter = `blur(${(l.blur ?? 0) * window.innerHeight / 1080}px) brightness(${l.brightness ?? 1}) saturate(${l.saturate ?? 1})`;
    el.style.transform = layerTransform(l);
    if (l.type === 'image') { el.style.backgroundImage = l.url ? `url("${l.url}")` : 'none'; el.style.backgroundSize = FIT[l.fit] ?? 'cover'; }
    if (l.type === 'video') { el.style.objectFit = l.fit === 'fill' ? 'fill' : l.fit === 'none' ? 'none' : l.fit ?? 'cover'; el.playbackRate = l.rate ?? 1; }
    if (l.type === 'color') el.style.background = l.color;
    if (l.type === 'gradient') {
      el.style.background = l.radial ? `radial-gradient(circle closest-side, ${l.colors.join(', ')})` : `linear-gradient(${l.angle ?? 180}deg, ${l.colors.join(', ')})`;
    }
  });
  for (const [id, rec] of layerEls) if (!seen.has(id)) { rec.el.remove(); layerEls.delete(id); }
  const ch = layers[charIdx];
  renderer.domElement.style.zIndex = String(sc ? charIdx : 1);
  renderer.domElement.style.visibility = ch?.hidden ? 'hidden' : '';
  stage.charOpacity = ch?.opacity ?? 1;
  renderer.domElement.style.opacity = String(stage.fading ? 0 : stage.charOpacity);
}
// Parallaxe : les calques glissent un peu avec la souris.
function parallax() {
  for (const rec of layerEls.values()) {
    const p = rec.layer?.parallax ?? 0;
    if (!p) continue;
    const amp = 60 * p;
    rec.el.style.transform = layerTransform(rec.layer, { x: -(cursor.x - 0.5) * amp, y: -(cursor.y - 0.5) * amp });
  }
}

// ---- Positions et poses --------------------------------------------------------------------
async function applyPose({ cut = false } = {}) {
  if (!motion) return;
  const m = motion;
  const sp = currentSpot();
  const pose = sp?.pose ?? { type: 'idle' };
  motion.reactive = sp?.react ?? null;
  // Dans l'éditeur, hors lecture, la pose choisie tourne en boucle pour rester visible.
  const playback = PREVIEW && !stage.play ? 'loop' : pose.playback ?? 'auto';
  const key = JSON.stringify([pose, loadedFile, playback]);
  if (key === stage.poseKey) return;
  stage.poseKey = key;
  calm(pose.type === 'calm');
  let entry = null;
  try {
    if (pose.type === 'builtin' || pose.type === 'library') entry = motion.find(pose.id);
    if (pose.type === 'asset' && pose.file) {
      let e = stage.clips.get(pose.file);
      if (!e) {
        const model = vrm;
        const clip = await loadExternalClip(pose.file, await window.codie.readModel(pose.file), model);
        if (m !== motion) return; // modèle changé entre-temps
        e = m.entryFor(clip);
        stage.clips.set(pose.file, e);
      }
      entry = e;
    }
    if ((pose.type === 'builtin' || pose.type === 'library' || pose.type === 'asset') && !entry) console.error(`scène : pose introuvable (${pose.id ?? pose.src})`);
  } catch (e) { console.error(`scène : animation illisible : ${e.message}`); }
  if (stage.poseKey !== key || m !== motion) return;
  const next = nextSpot();
  if (body && !!motion.fixed !== !!entry) body.cut = cut;
  motion.setFixed(entry, {
    hold: pose.hold ?? null, playback, cut,
    // Fin d'une animation sans boucle : position suivante ; s'il n'y en a pas,
    // le personnage s'efface, réapparaît et la même animation recommence.
    lead: next !== null && samePlace(next) ? BLEND : fadeTime(next ?? stage.spot, entry) / 2,
    onEnd: () => {
      if (stage.poseKey !== key) return; // une autre pose arrive
      goToSpot(nextSpot() ?? stage.spot); // recalculé : la scène a pu être modifiée
    },
  });
  if (playsOnce()) clearTimeout(stage.timer);
}
const playsOnce = () => !!motion?.fixed?.once;

// Position suivante selon l'enchaînement de la scène, ou null si elle ne change pas.
function nextSpot() {
  const c = stage.scene?.character, n = c?.spots.length ?? 0;
  if (n < 2 || currentSpot()?.stay || (PREVIEW ? !stage.play : c.cycle === 'fixed')) return null;
  if (c.cycle !== 'random') return (stage.spot + 1) % n;
  const i = Math.floor(Math.random() * (n - 1));
  return i >= stage.spot ? i + 1 : i;
}
// Durée du fondu vers une position. Quand la même animation recommence, il reste
// plus court qu'elle : sinon une animation brève ne serait jamais visible.
function fadeTime(i, entry = motion?.fixed?.entry) {
  const t = stage.scene?.character.transition ?? 1;
  return i === stage.spot && entry ? Math.min(t, entry.action.getClip().duration / 2) : t;
}
// Même cadrage que la position courante : seule la pose change.
function samePlace(i) {
  const a = currentSpot(), b = stage.scene?.character.spots[i];
  return !!a && !!b && ['x', 'y', 'zoom', 'rotation', 'tilt'].every(k => (a[k] ?? 0) === (b[k] ?? 0));
}

function scheduleSpot() {
  clearTimeout(stage.timer);
  // Une animation jouée une fois décide elle-même du moment (voir applyPose).
  if (nextSpot() === null || playsOnce()) return;
  stage.timer = setTimeout(() => {
    const next = nextSpot();
    if (next !== null) goToSpot(next);
  }, (currentSpot()?.duration ?? 30) * 1000);
}
// Changement de position : fondu du personnage, déplacement, nouvelle pose. Au
// même endroit, le personnage reste visible et passe d'une pose à l'autre.
function goToSpot(i, instant = false) {
  if (i >= (stage.scene?.character.spots.length ?? 0)) i = 0; // scène modifiée entre-temps
  clearTimeout(stage.timer);
  clearTimeout(stage.swap);
  const run = ++stage.run;
  const blend = !instant && i !== stage.spot && samePlace(i);
  const t = instant || blend ? 0 : fadeTime(i);
  const canvas = renderer.domElement;
  canvas.style.setProperty('--fade', `${t / 2}s`);
  const swap = () => {
    stage.spot = i;
    applyView();
    if (playsOnce()) stage.poseKey = null; // la même animation peut être rejouée
    // Le personnage réapparaît une fois sa nouvelle pose prête.
    applyPose({ cut: !blend }).finally(() => {
      if (run !== stage.run) return;
      stage.fading = false;
      canvas.style.opacity = String(stage.charOpacity ?? 1);
      scheduleSpot();
      playPending();
    });
  };
  if (!t) { swap(); return; }
  stage.fading = true;
  canvas.style.opacity = '0';
  stage.swap = setTimeout(swap, (t / 2) * 1000);
}

// Animation demandée pendant un fondu : jouée dès que le personnage est revenu.
function playNow(id) { if (stage.fading) stage.pending = id; else playAnimation(id); }
function playAnimation(id) {
  if (!body?.alive) return motion?.play(id);
  const lib = items.some(a => a.id === id);
  live.preview(`${lib ? 'lib' : 'builtin'}:${id}`);
}
function playPending() {
  const id = stage.pending;
  stage.pending = null;
  if (id) playAnimation(id);
}

function applyScene(sc, preview) {
  const prevId = stage.scene?.id;
  const changed = sc?.id !== prevId;
  stage.scene = sc ?? null;
  // Un changement de position en cours ne concerne plus la nouvelle scène.
  if (changed) { clearTimeout(stage.swap); stage.run++; stage.fading = false; stage.pending = null; stage.poseKey = null; }
  if (!sc) { if (body && motion.fixed) body.cut = changed; motion?.setFixed(null, { cut: changed }); if (motion) motion.reactive = null; calm(false); stage.poseKey = null; clearTimeout(stage.timer); }
  renderLayers();
  if (sc) {
    document.body.style.backgroundImage = 'none';
    document.body.style.backgroundColor = '#000';
    video.hidden = true; video.pause();
    const n = sc.character.spots.length;
    if (preview && preview.spot !== undefined) {
      stage.play = !!preview.play;
      if (stage.pinned !== preview.spot || stage.spot >= n) { stage.pinned = preview.spot; stage.spot = Math.min(preview.spot, n - 1); }
    } else if (changed || stage.spot >= n) stage.spot = 0;
    applyView();
    applyPose({ cut: changed });
    scheduleSpot();
  } else applyView();
}

// Vidéo d'arrière-plan : en boucle, sans son, derrière le canevas 3D.
const video = document.getElementById('bgVideo');
function applyBackground(bg) {
  document.body.style.backgroundColor = bg?.type === 'color' ? bg.value : bg?.type === 'transparent' ? 'transparent' : '#000';
  document.body.style.backgroundImage = bg?.type === 'image' ? `url("${bg.value}")` : 'none';
  if (bg?.type === 'video') {
    if (video.dataset.src !== bg.value) {
      video.dataset.src = bg.value;
      video.src = bg.value;
      video.play().catch(e => console.error('vidéo : ' + e.message));
    }
    video.playbackRate = bg.rate ?? 1;
    video.hidden = false;
  } else if (!video.hidden || video.src) {
    video.pause();
    video.removeAttribute('src');
    delete video.dataset.src;
    video.load();
    video.hidden = true;
  }
}
video.addEventListener('error', () => console.error(`vidéo illisible : ${video.dataset.src} (code ${video.error?.code})`));

async function loadModel(file) {
  if (!file || file === loadedFile) return;
  loadedFile = file;
  msg.textContent = 'Chargement du modèle…';
  try {
    const buf = await window.codie.readModel(file);
    const loader = new GLTFLoader();
    loader.register(p => new VRMLoaderPlugin(p));
    const gltf = await loader.parseAsync(buf, '');
    const next = gltf.userData.vrm;
    if (!next) throw new Error('ce fichier n’est pas un VRM');
    VRMUtils.removeUnnecessaryVertices(gltf.scene);
    VRMUtils.combineSkeletons?.(gltf.scene);
    VRMUtils.rotateVRM0(next);
    next.scene.traverse(o => { o.frustumCulled = false; });
    if (vrm) { motion?.dispose(); scene.remove(vrm.scene); VRMUtils.deepDispose(vrm.scene); }
    vrm = next;
    scene.add(vrm.scene);
    // Requis par les .vrma qui animent le regard.
    if (vrm.lookAt) {
      const proxy = new VRMLookAtQuaternionProxy(vrm.lookAt);
      proxy.name = 'VRMLookAtQuaternionProxy';
      vrm.scene.add(proxy);
    }
    rig = Rig.fromVRM(vrm); // avant toute animation : lit la pose de repos
    store.clear();
    motion = new Motion(vrm, { log: m => console.log(m) });
    live = body = null;
    if (debugHold) { const [id, t] = debugHold.split('@'); motion.hold = { id, t: Number(t) || 1 }; }
    motion.update(0);
    vrm.update(0);
    loadExternalAnimations().then(loadAlive);
    const head = vrm.humanoid.getNormalizedBoneNode('head');
    const p = new THREE.Vector3();
    head?.getWorldPosition(p);
    modelHeight = p.y > 0.3 ? p.y / 0.88 : 1.6;
    if (vrm.lookAt) vrm.lookAt.target = lookTarget;
    msg.textContent = '';
    stage.clips.clear();
    stage.poseKey = null;
    applyPose({ cut: true });
    console.log(`modèle chargé : ${file} (VRM ${next.meta?.metaVersion}, hauteur ${modelHeight.toFixed(2)} m)`);
    applyView();
  } catch (e) {
    msg.textContent = t('Modèle illisible : {error}', { error: e.message });
    console.error('chargement du modèle', e);
    loadedFile = null;
  }
}


let externalKey = null, externalRun = 0;
async function loadExternalAnimations(force = false) {
  if (!motion) return;
  // Seules les animations activées dans la bibliothèque sont chargées.
  items = (await window.codie.listAnimations().catch(() => [])).filter(a => a.enabled);
  // Les animations sont adaptées à un modèle : un autre modèle les recharge.
  const key = JSON.stringify([loadedFile, items.map(a => a.id)]);
  if (!force && key === externalKey) return;
  externalKey = key;
  const run = ++externalRun, m = motion, model = vrm;
  store.setLibrary({ items, builtin: [] });
  store.clear();
  live?.broken.clear();
  const stale = () => run !== externalRun || m !== motion;
  m.clearExternal();
  for (const a of items) {
    try {
      const clip = await loadExternalClip(a.file, await window.codie.readModel(a.file), model);
      if (stale()) return; // autre modèle ou nouvelle liste : un autre chargement a pris le relais
      m.addExternal(clip, a);
      console.log(`animation ajoutée : ${a.id}`);
      window.codie.animationStatus(a.id, { ok: true });
    } catch (e) {
      console.error(`animation illisible : ${a.id} : ${e.message}`);
      window.codie.animationStatus(a.id, { ok: false, error: e.message });
    }
  }
  if (stale()) return;
  window.codie.reportAnimations(m.list());
  // Seule une pose de la bibliothèque dépend de ce chargement.
  if (currentSpot()?.pose?.type === 'library') stage.poseKey = null;
  applyPose();
}

// Position de la tête à l'écran (0..1), pour réagir au curseur.
const _head = new THREE.Vector3();
function headOnScreen() {
  vrm.humanoid.getNormalizedBoneNode('head')?.getWorldPosition(_head);
  _head.project(camera);
  return { x: (_head.x + 1) / 2, y: (1 - _head.y) / 2 };
}

function presenceCheck(now) {
  if (!settings?.animGreet || !motion || motion.current || !motion.mayReact || stage.fading || (body?.alive && !live.resting)) return;
  if (stage.scene && stage.scene.character.greet === false) return;
  const h = headOnScreen();
  const d = Math.hypot((cursor.x - h.x) * 1.6, cursor.y - h.y - 0.15);
  if (d > 0.35) { presence.awaySince ||= now; return; }
  const awayLong = presence.awaySince && now - presence.awaySince > 20000;
  if (d < 0.2 && awayLong && now - presence.lastWave > 60000) {
    presence.lastWave = now;
    react('greet', { polite: true });
  }
  if (d < 0.35) presence.awaySince = 0;
}

function animate(t, dt) {
  if (!vrm) return;
  const posed = body ? body.update(dt, dt * (settings?.animLiveliness ?? 1)) : (motion.update(dt), null);
  const { expressions, closeEyes } = posed ? { expressions: Object.fromEntries(EXPRESSIONS.map(k => [k, posed[k] ?? 0])), closeEyes: false } : motion.face();

  const em = vrm.expressionManager;
  if (em) {
    for (const [k, v] of Object.entries(expressions)) em.setValue(k, v);
    // Mouvements de bouche approximatifs : syllabes de 80 à 200 ms.
    const live = voiceLevel();
    if (live !== null) {
      // Bouche pilotée par le son réel (seuil pour fermer entre les mots).
      speaking.target = live < 0.06 ? 0 : 0.15 + live * 0.85;
    } else if (speaking.on) {
      speaking.next -= dt;
      if (speaking.next <= 0) {
        speaking.target = Math.random() < 0.18 ? 0.05 : 0.25 + Math.random() * 0.55;
        speaking.next = 0.08 + Math.random() * 0.12;
      }
    } else speaking.target = 0;
    speaking.level += (speaking.target - speaking.level) * Math.min(1, dt * 18);
    // Émotion de la réponse : expression ajoutée en fondu (Réglages › Animations).
    const nowMs = performance.now();
    if (emo.until && nowMs > emo.until) { emo.target = 0; emo.until = 0; }
    emo.level += (emo.target - emo.level) * Math.min(1, dt * (emo.target > emo.level ? 6 : 2.5));
    if (emo.face && emo.face !== 'neutral' && emo.level > 0.01) em.setValue(emo.face, Math.max(em.getValue(emo.face) ?? 0, emo.level));
    if (speaking.level > 0.01) {
      em.setValue('aa', Math.max(expressions.aa ?? 0, speaking.level));
      em.setValue('oh', speaking.level * 0.25);
    }
    nextBlink -= dt;
    let b = 0;
    if (nextBlink < 0.15 && nextBlink > 0) b = 1 - Math.abs(nextBlink - 0.075) / 0.075;
    if (nextBlink <= 0) nextBlink = 2 + Math.random() * 4;
    // Pas de clignement pendant un sourire yeux fermés ; sinon on ferme en douceur.
    // Une animation qui anime elle-même les paupières garde la main.
    if (posed ? !(posed.blink > 0.01) : !motion.animatesBlink()) em.setValue('blink', closeEyes ? Math.min(1, (em.getValue('blink') ?? 0) + dt * 5) : b);
  }

  // Regard : la souris, un point fixe de l'écran, droit devant (yeux au centre) ou vers l'écran.
  const pl = placement();
  const gaze = pl.lookAtCursor ? 'cursor' : pl.gaze;
  if (vrm?.lookAt) vrm.lookAt.target = gaze === 'neutral' ? null : lookTarget;
  if (gaze === 'cursor' || gaze === 'point') {
    const at = gaze === 'cursor' ? cursor : pl.gazePoint;
    const ndc = new THREE.Vector3(at.x * 2 - 1, -(at.y * 2 - 1), 0.5).unproject(camera);
    const dir = ndc.sub(camera.position).normalize();
    // Point visé sur un plan devant le visage : sur celui du personnage, quelques
    // centimètres d'écart avec les yeux suffisaient à les pousser à fond.
    const plane = Math.min(modelHeight * 0.5, camera.position.z * 0.5);
    const pt = camera.position.clone().add(dir.multiplyScalar((camera.position.z - plane) / -dir.z));
    lookTarget.position.lerp(pt, 0.15);
  } else if (gaze === 'neutral') {
    // Sans cible, les yeux reviennent doucement au centre et suivent la tête.
    if (vrm?.lookAt) { vrm.lookAt.yaw *= 0.85; vrm.lookAt.pitch *= 0.85; }
    lookTarget.position.set(sway.x, sway.y + modelHeight * 0.9, 3);
  } else {
    lookTarget.position.lerp(new THREE.Vector3(sway.x, sway.y + modelHeight * 0.9, 3), 0.1);
  }
  if (PREVIEW) showGazeMarker(gaze === 'point' ? pl.gazePoint : null);
  presenceCheck(performance.now());
  nightCheck(performance.now());
}

// Pause automatique (plein écran, GPU occupé…) : plus aucun rendu, vidéos
// arrêtées ; la dernière image reste affichée. Ralenti : 5 images/s. Quand
// elle parle, elle reprend vie le temps de la réponse.
const perf = { paused: false, slow: false, held: false };
const talkingNow = () => speaking.on || voice.sources.size > 0;
function holdVideos(hold) {
  for (const v of document.querySelectorAll('video')) {
    if (hold) { if (!v.paused) v.pause(); } else if (v.paused && v.src && !v.hidden && v.style.display !== 'none') v.play().catch(() => {});
  }
}
window.codie.on('perf:pause', p => {
  perf.paused = !!p?.paused && !PREVIEW && !OBS;
  perf.slow = p?.action === 'slow';
});

const emo = { face: null, target: 0, level: 0, until: 0 };
// Réaction choisie dans le diagramme (émotion, salut, parole), sauf si la position
// de la scène n'autorise pas les gestes. Pendant une pose de scène, le geste se
// joue par-dessus, sans changer de boucle. Vrai si un geste est joué.
function react(port, { polite = false } = {}) {
  if (!motion?.mayReact || !live) return false;
  if (body.alive) return stage.fading ? false : !!live.react(port, { polite });
  if (polite && (motion.current || stage.fading)) return false;
  const id = live.director.sample(port);
  if (!id || motion.current?.id === animationId(id)) return false;
  playNow(animationId(id));
  return true;
}
function talkGesture() {
  if (performance.now() - speaking.lastTalk > 8000 && react('talk', { polite: true })) speaking.lastTalk = performance.now();
}
// La nuit (23 h à 6 h), un peu de fatigue de temps en temps.
function nightCheck(now) {
  const h = new Date().getHours();
  if (h < 23 && h >= 6) { night.next = 0; return; }
  if (!night.next) night.next = now + (60 + Math.random() * 120) * 1000;
  if (now < night.next || (stage.scene && currentSpot()?.pose?.type === 'calm')) return;
  night.next = now + (120 + Math.random() * 240) * 1000;
  react('tired', { polite: true });
}
// Pose « Calme » d'une scène : la boucle de départ, sans vie spontanée.
function calm(on) {
  if (!live) return;
  live.director.auto = !on;
  if (on) live.goTo(live.director.alive.start);
}
// La tête reste-t-elle à l'écran dans cette boucle ? Sinon, elle n'y va pas d'elle-même
// (cadrage serré sur le visage : à genoux, elle sortirait de l'image).
function staysInView(loop) {
  const y = heads.get(loop);
  if (y === undefined || !vrm) return true;
  const p = new THREE.Vector3(vrm.scene.position.x, vrm.scene.position.y + y, 0).project(camera);
  return Math.abs(p.y) < 0.9;
}
async function loadAlive() {
  const m = motion;
  const config = await window.codie.alive().catch(e => { console.error(`mode Vivant : ${e.message}`); return null; });
  if (!config || !m || m !== motion) return;
  if (live) live.setAlive(config);
  else {
    live = new AlivePlayer(store, config, { onError: e => console.error(`mode Vivant : ${e.message}`) });
    live.rig = rig;
    live.director.playable = id => !live.broken.has(id) && (!id.startsWith('lib:') || items.some(a => `lib:${a.id}` === id));
    live.director.mayTravel = staysInView;
    calm(stage.scene ? currentSpot()?.pose?.type === 'calm' : false);
    body = new Body(vrm, rig, motion, live);
    body.cut = true;
  }
  const l = live, found = await l.heads();
  if (l !== live) return;
  heads.clear();
  for (const [id, y] of found) heads.set(id, y);
}
window.codie.on('emotion', e => {
  if (e?.gesture) react(e.emotion);
  if (!e?.face) { emo.target = 0; return; }
  if (emo.face && emo.face !== e.face) emo.level = 0;
  emo.face = e.face;
  emo.target = Math.max(0, Math.min(1, e.intensity ?? 0.8));
  emo.until = performance.now() + (e.holdMs ?? 3500);
});

let last = 0;
function loop(now) {
  const hold = perf.paused && !perf.slow && !talkingNow();
  if (hold !== perf.held) { perf.held = hold; holdVideos(hold); }
  if (hold) { holdVideos(true); setTimeout(() => requestAnimationFrame(loop), 250); return; }
  requestAnimationFrame(loop);
  const fps = perf.paused && !talkingNow() ? 5 : settings?.fps ?? 30;
  if (now - last < 1000 / fps - 2) return;
  last = now;
  const dt = Math.min(clock.getDelta(), 0.1);
  const t = clock.elapsedTime;
  animate(t, dt);
  if (layerEls.size) parallax();
  followWindow(dt);
  vrm?.update(dt);
  renderer.render(scene, camera);
}

// Aperçu : repère du point de regard, et choix de ce point au clic.
const gazeMarker = document.getElementById('gazeMarker');
function showGazeMarker(p) {
  if (!gazeMarker) return;
  gazeMarker.hidden = !p;
  if (p) { gazeMarker.style.left = `${p.x * 100}%`; gazeMarker.style.top = `${p.y * 100}%`; }
}
function onState(s) {
  settings = s.settings;
  stage.pick = s.preview?.pick ?? null;
  document.body.classList.toggle('picking', stage.pick === 'gaze');
  if (!s.scene) applyBackground(s.background);
  applyScene(s.scene ?? null, s.preview);
  applyView();
  if (settings.model?.vrm) loadModel(settings.model.vrm);
  else msg.textContent = 'Aucun modèle : ouvre les réglages depuis l’icône de la barre des tâches.';
}

window.codie.on('state', onState);
window.codie.on('cursor', c => { cursor.x = c.x; cursor.y = c.y; });
window.codie.on('animations:changed', () => loadExternalAnimations(true).then(loadAlive));
window.codie.on('alive:changed', loadAlive);
window.codie.on('animations:play', playNow);
window.codie.on('voice:segment', playSegment);
window.codie.on('chat:turn', t => { if (t.state === 'cancelled') stopVoice(); });
window.codie.on('character:state', ({ state }) => {
  speaking.on = state === 'Talking';
  if (speaking.on) talkGesture();
});
window.codie.on('debug:hold', pose => { const [id, t] = pose.split('@'); if (motion) motion.hold = { id, t: Number(t) || 1 }; });
// Aperçu de l'éditeur : souris locale, glisser pour déplacer, molette pour zoomer.
if (PREVIEW) {
  // Clic gauche : déplacer ; clic droit : tourner.
  const drag = { on: false, mode: 'move', x: 0, y: 0 };
  window.addEventListener('mousemove', e => {
    cursor.x = e.clientX / window.innerWidth; cursor.y = e.clientY / window.innerHeight;
    if (!drag.on) return;
    const sp = currentSpot();
    if (!sp) return;
    if (drag.mode === 'rotate') {
      sp.rotation = Math.max(-180, Math.min(180, sp.rotation + (e.clientX - drag.x) * 0.6));
      sp.tilt = Math.max(-60, Math.min(75, (sp.tilt ?? 0) + (e.clientY - drag.y) * 0.4));
    } else {
      sp.x += (e.clientX - drag.x) / (window.innerWidth / 2);
      sp.y -= (e.clientY - drag.y) / (window.innerHeight / 2);
    }
    drag.x = e.clientX; drag.y = e.clientY;
    applyView();
  });
  renderer.domElement.addEventListener('mousedown', e => {
    if (!currentSpot() || (e.button !== 0 && e.button !== 2)) return;
    if (stage.pick === 'gaze' && e.button === 0) {
      const p = { x: Math.round(e.clientX / window.innerWidth * 1000) / 1000, y: Math.round(e.clientY / window.innerHeight * 1000) / 1000 };
      currentSpot().gazePoint = p;
      window.codie.previewEdit({ spot: stage.spot, gazePoint: p });
      return;
    }
    Object.assign(drag, { on: true, mode: e.button === 2 ? 'rotate' : 'move', x: e.clientX, y: e.clientY });
    document.body.classList.add(drag.mode === 'rotate' ? 'rotating' : 'dragging');
  });
  window.addEventListener('mouseup', () => {
    if (!drag.on) return;
    drag.on = false;
    document.body.classList.remove('dragging', 'rotating');
    const sp = currentSpot();
    window.codie.previewEdit(drag.mode === 'rotate' ? { spot: stage.spot, rotation: Math.round(sp.rotation), tilt: Math.round(sp.tilt ?? 0) } : { spot: stage.spot, x: sp.x, y: sp.y });
  });
  window.addEventListener('contextmenu', e => e.preventDefault());
  window.addEventListener('wheel', e => {
    const sp = currentSpot();
    if (!sp) return;
    sp.zoom = Math.min(6, Math.max(0.2, sp.zoom * (e.deltaY < 0 ? 1.06 : 1 / 1.06)));
    applyView();
    clearTimeout(drag.wheel);
    drag.wheel = setTimeout(() => window.codie.previewEdit({ spot: stage.spot, zoom: sp.zoom }), 200);
  }, { passive: true });
}

resize();
window.codie.state().then(onState);
requestAnimationFrame(loop);
