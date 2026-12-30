import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { VRMLoaderPlugin, VRMUtils } from '@pixiv/three-vrm';
import { VRMLookAtQuaternionProxy } from '@pixiv/three-vrm-animation';
import { Motion, loadExternalClip, BLEND } from './motion.mjs';
import { PropRack } from './props.mjs';
import { AlivePlayer } from './alive-player.mjs';
import { Body } from './body.mjs';
import { HeadTurn, screenTarget } from './gaze.mjs';
import { applyPodToon } from './pod-toon.mjs';
import { ModelRest, speaksUp } from './model-rest.mjs';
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
// OBS browser source: character alone, transparent background, neutral lighting.
const OBS = !!window.codie.obs;
if (OBS) document.body.classList.add('obs');
// Linux: transparent window placed on the desktop, moved by dragging it.
if (new URLSearchParams(location.search).has('overlay')) document.documentElement.classList.add('overlay');
if (PREVIEW) document.body.classList.add('preview');

const lookTarget = new THREE.Object3D();
scene.add(lookTarget);

let settings = null, vrm = null, loadedFile = null, modelHeight = 1.6;
// Active staging (or null) and current position of the character.
const stage = { scene: null, spot: 0, timer: null, swap: null, run: 0, pending: null, pinned: null, play: false, clips: new Map(), poseKey: null };
// Several screens: is the character on this one (here), does she go to another one after
// the positions (relay, or after `every` seconds without a scene), does the voice come
// out of it. Preview, OBS and single screen: always here.
const ALONE = { here: true, relay: false, every: 60, voice: true };
let role = null;
const away = { gone: false, timer: null, blank: false }; // gone: faded out, nothing left to draw; blank: here again, model not back yet
const cursor = { x: 0.5, y: 0.4 };
const clock = new THREE.Clock();
let nextBlink = 2;
let motion = null;
// Alive mode: diagram made in the studio (alive.json), played when no scene pose is
// imposed.
let live = null, body = null, rig = null, items = [];
let rack = null; // objects held in the hand (props.mjs)
let headTurn = null, headTarget = null; // head turned towards the point looked at (null: pose alone)
const heads = new Map();              // height of the head in each loop
const night = { next: 0 };
const store = new TakeStore({ model: () => ({ vrm, rig }), read: f => window.codie.readModel(f), clip: id => motion?.find(id)?.action.getClip() ?? null });
const debugHold = new URLSearchParams(location.search).get('pose'); // e.g. ?pose=wave@1.5
const presence = { awaySince: 0, lastWave: 0 };
// Speech: when the Pod speaks (chat or voice), the mouth moves.
const speaking = { on: false, level: 0, target: 0, next: 0, lastTalk: 0 };

// ---- Voice played on the PC -----------------------------------------------------
// The segments (≈ sentences) arrive in order; they are decoded one after the other
// and chained without gap. The analyser gives the real volume for the mouth.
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
  for (const s of voice.sources) { try { s.stop(); } catch { /* finished */ } }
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
    // One screen plays the sound; the others only read it, to move the mouth.
    voice.gain.gain.value = role?.voice === false ? 0 : settings?.voiceVolume ?? 1;
    const start = Math.max(voice.ctx.currentTime + 0.04, voice.next);
    src.start(start);
    voice.next = start + buf.duration;
    voice.sources.add(src);
    src.onended = () => voice.sources.delete(src);
    talkGesture();
  }).catch(e => console.error(`voix : segment illisible (${seg.format}) : ${e.message}`));
}
// Volume of the current voice (0..1), or null if nothing is playing.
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

// Window moved (Linux): the character and the camera travel together along the same
// path in the 3D world. On screen nothing moves inside the window, but the hair and
// clothes (spring bones) are subject to inertia.
const sway = { x: 0, y: 0, toX: 0, toY: 0 };
const SWAY = 0.3; // intensity: at 1, a sharp move flips the clothes
window.codie.on('window:move', ({ dx, dy }) => {
  if (Math.hypot(dx, dy) > 600) return; // jump (other screen, repositioning): no jolt
  const perPixel = 2 * camera.position.z * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) / window.innerHeight * SWAY;
  sway.toX += dx * perPixel;
  sway.toY -= dy * perPixel;
});
// Positions arrive in jerks: we catch up with them smoothly.
function followWindow(dt) {
  const k = Math.min(1, dt * 15), x = (sway.toX - sway.x) * k, y = (sway.toY - sway.y) * k;
  sway.x += x; sway.y += y;
  camera.position.x += x; camera.position.y += y;
  vrm?.scene.position.set(sway.x, sway.y, 0);
}

// Framing: the camera aims at the upper body; zoom gets closer, offset moves the
// character on screen (fraction of the screen, independent of zoom).
function applyView() {
  if (!settings) return;
  const w = window.innerWidth, h = window.innerHeight;
  const v = placement();
  const z = Math.max(0.2, v.zoom);
  // Zoom 1: the whole character fits the screen with a small margin (visible height
  // ≈ 1.15 × the model size). The more we zoom, the more the aimed point rises towards
  // the face.
  const visible = modelHeight * 1.15 / z;
  const dist = visible / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
  const focusY = Math.min(modelHeight * 0.5 + (modelHeight * 0.4) * (1 - 1 / z), modelHeight * 0.9);
  // Tilt: positive = camera above (high angle), negative = below (low angle).
  const tilt = THREE.MathUtils.degToRad(v.tilt ?? 0);
  camera.position.set(0, focusY + Math.sin(tilt) * dist, Math.cos(tilt) * dist);
  camera.lookAt(0, focusY, 0);
  camera.position.x += sway.x; camera.position.y += sway.y;
  camera.setViewOffset(w, h, -v.x * w / 2, v.y * h / 2, w, h);
  camera.updateProjectionMatrix();
  if (vrm) vrm.scene.rotation.y = THREE.MathUtils.degToRad(v.rotation) + (vrm.meta?.metaVersion === '0' ? Math.PI : 0);
  placeLights();
}

// Character position: that of the scene if there is one, otherwise the settings.
function currentSpot() { return stage.scene?.character.spots[stage.spot] ?? null; }
function placement() {
  const sp = currentSpot();
  if (sp) return { x: sp.x, y: sp.y, zoom: sp.zoom, rotation: sp.rotation, tilt: sp.tilt ?? 0, lookAtCursor: sp.lookAtCursor, turnHead: sp.turnHead !== false, gazeDistance: sp.gazeDistance ?? 0.5, gaze: sp.gaze ?? 'screen', gazePoint: sp.gazePoint ?? { x: 0.5, y: 0.4 } };
  return { x: settings?.offsetX ?? 0, y: settings?.offsetY ?? 0, zoom: settings?.zoom ?? 1, rotation: settings?.rotationY ?? 0, tilt: 0, lookAtCursor: !!settings?.lookAtCursor, turnHead: settings?.turnHead !== false, gazeDistance: settings?.gazeDistance ?? 0.5, gaze: 'screen' };
}

// ---- Lighting -----------------------------------------------------------------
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

// ---- Scene layers --------------------------------------------------------------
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
    // Below the character: 0..charIdx; above: after the canvas.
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
  showCharacter();
}
function showCharacter() { renderer.domElement.style.opacity = String(stage.fading || away.blank || role?.here === false ? 0 : stage.charOpacity ?? 1); }
// Parallax: the layers slide a little with the mouse.
function parallax() {
  for (const rec of layerEls.values()) {
    const p = rec.layer?.parallax ?? 0;
    if (!p) continue;
    const amp = 60 * p;
    rec.el.style.transform = layerTransform(rec.layer, { x: -(cursor.x - 0.5) * amp, y: -(cursor.y - 0.5) * amp });
  }
}

// ---- Positions and poses --------------------------------------------------------------------
async function applyPose({ cut = false } = {}) {
  if (!motion) return;
  const m = motion;
  const sp = currentSpot();
  const pose = sp?.pose ?? { type: 'idle' };
  motion.reactive = sp?.react ?? null;
  // In the editor, outside playback, the chosen pose loops to stay visible.
  const playback = PREVIEW && !stage.play ? 'loop' : pose.playback ?? 'auto';
  const key = JSON.stringify([pose, loadedFile, playback]);
  if (key === stage.poseKey) return;
  stage.poseKey = key;
  calm(pose.type === 'calm');
  let entry = null;
  try {
    if (pose.type === 'builtin') entry = motion.find(pose.id);
    if (pose.type === 'library') entry = await libraryEntry(pose.id);
    if (pose.type === 'asset' && pose.file) {
      let e = stage.clips.get(pose.file);
      if (!e) {
        const model = vrm;
        const clip = await loadExternalClip(pose.file, await window.codie.readModel(pose.file), model);
        if (m !== motion) return; // model changed in the meantime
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
    // End of a non-looping animation: next position; if there is none, the character
    // fades out, reappears and the same animation starts again.
    lead: next !== null && samePlace(next) && !passOver() ? BLEND : fadeTime(next ?? stage.spot, entry) / 2,
    onEnd: () => {
      if (stage.poseKey !== key) return; // another pose is arriving
      moveOn();
    },
  });
  if (playsOnce()) clearTimeout(stage.timer);
}
const playsOnce = () => !!motion?.fixed?.once;

// Next position according to the scene sequence, or null if it does not change.
function nextSpot() {
  const c = stage.scene?.character, n = c?.spots.length ?? 0;
  if (n < 2 || currentSpot()?.stay || (PREVIEW ? !stage.play : c.cycle === 'fixed')) return null;
  if (c.cycle !== 'random') return (stage.spot + 1) % n;
  const i = Math.floor(Math.random() * (n - 1));
  return i >= stage.spot ? i + 1 : i;
}
// Duration of the fade towards a position. When the same animation starts again, it
// stays shorter than it: otherwise a brief animation would never be visible.
function fadeTime(i, entry = motion?.fixed?.entry) {
  const t = stage.scene?.character.transition ?? 1;
  return i === stage.spot && entry ? Math.min(t, entry.action.getClip().duration / 2) : t;
}
// Same framing as the current position: only the pose changes.
function samePlace(i) {
  const a = currentSpot(), b = stage.scene?.character.spots[i];
  return !!a && !!b && ['x', 'y', 'zoom', 'rotation', 'tilt'].every(k => (a[k] ?? 0) === (b[k] ?? 0));
}

function scheduleSpot() {
  clearTimeout(stage.timer);
  if (role?.here === false) return;
  // An animation played once decides the moment itself (see applyPose).
  if ((nextSpot() === null && !passOver()) || playsOnce()) return;
  stage.timer = setTimeout(moveOn, (currentSpot()?.duration ?? (stage.scene ? 30 : role.every)) * 1000);
}
// Several screens: have all the positions of this one been played? A position kept
// permanently keeps her here.
function passOver() {
  if (!role?.relay || !role.here) return false;
  const c = stage.scene?.character, n = c?.spots.length ?? 0;
  if (currentSpot()?.stay) return false;
  if (n < 2 || c.cycle === 'fixed') return true;
  return c.cycle === 'random' ? stage.visits >= n : stage.spot === n - 1;
}
// End of a position: next one, or another screen after the last one. She never leaves
// in the middle of a sentence, and stays if the other screens are hidden.
async function moveOn() {
  const run = stage.run, pose = stage.poseKey;
  if (passOver() && !talkingNow() && await window.codie.screenDone().catch(() => false)) return;
  if (run !== stage.run || pose !== stage.poseKey || role?.here === false) return; // changed in the meantime
  const next = nextSpot();
  if (next !== null) goToSpot(next);
  else if (playsOnce()) goToSpot(stage.spot);
  else if (talkingNow()) { clearTimeout(stage.timer); stage.timer = setTimeout(moveOn, 3000); }
  else scheduleSpot();
}
// She leaves this screen (fade out, then nothing is drawn any more) or arrives on it (first
// position, once the other screen has faded out).
function setRole(next) {
  const was = role;
  role = { ...ALONE, ...next };
  if (was && was.here === role.here) { if (was.relay !== role.relay || was.every !== role.every) scheduleSpot(); return; }
  clearTimeout(away.timer);
  const half = (stage.scene?.character.transition ?? 1) / 2;
  renderer.domElement.style.setProperty('--fade', `${half}s`);
  if (!role.here) {
    clearTimeout(stage.timer); clearTimeout(stage.swap);
    stage.run++; stage.fading = false; stage.pending = null;
    showCharacter();
    if (was) away.timer = setTimeout(() => { away.gone = true; }, half * 1000 + 50);
    else away.gone = true;
    return;
  }
  away.gone = false;
  away.blank = !vrm; // unloaded: do not fade in the old image
  if (!was) { scheduleSpot(); return; }
  stage.fading = true;
  stage.visits = 0; // goToSpot counts the first one
  away.timer = setTimeout(() => {
    if (stage.scene) {
      const c = stage.scene.character;
      goToSpot(c.cycle === 'random' ? Math.floor(Math.random() * c.spots.length) : 0, true);
      renderer.domElement.style.setProperty('--fade', `${half}s`); // in place at once, but fades in
      return;
    }
    stage.fading = false;
    showCharacter();
    scheduleSpot();
  }, half * 1000);
}
// Position change: character fade, move, new pose. At the same place, the character
// stays visible and goes from one pose to the other.
function goToSpot(i, instant = false) {
  if (role?.here === false) return;
  if (i >= (stage.scene?.character.spots.length ?? 0)) i = 0; // scene modified in the meantime
  clearTimeout(stage.timer);
  clearTimeout(stage.swap);
  const run = ++stage.run;
  stage.visits = (stage.visits ?? 1) + 1;
  const blend = !instant && i !== stage.spot && samePlace(i);
  const t = instant || blend ? 0 : fadeTime(i);
  const canvas = renderer.domElement;
  canvas.style.setProperty('--fade', `${t / 2}s`);
  const swap = () => {
    stage.spot = i;
    applyView();
    if (playsOnce()) stage.poseKey = null; // the same animation can be replayed
    // The character reappears once its new pose is ready.
    applyPose({ cut: !blend }).finally(() => {
      if (run !== stage.run) return;
      stage.fading = false;
      showCharacter();
      scheduleSpot();
      playPending();
    });
  };
  if (!t) { swap(); return; }
  stage.fading = true;
  canvas.style.opacity = '0';
  stage.swap = setTimeout(swap, (t / 2) * 1000);
}

// Animation requested during a fade: played as soon as the character is back.
function playNow(id) { if (role?.here === false) return; if (stage.fading) stage.pending = id; else playAnimation(id); }
function playAnimation(id) {
  const lib = items.some(a => a.id === id);
  if (!body?.alive) { const m = motion; if (lib) libraryEntry(id).then(e => { if (e && m === motion) m.play(id); }); else m?.play(id); return; }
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
  // A position change in progress no longer concerns the new scene.
  if (changed) { clearTimeout(stage.swap); stage.visits = 1; stage.run++; stage.fading = false; stage.pending = null; stage.poseKey = null; }
  if (!sc) { if (body && motion.fixed) body.cut = changed; motion?.setFixed(null, { cut: changed }); if (motion) motion.reactive = null; calm(false); stage.poseKey = null; if (changed) clearTimeout(stage.timer); }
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
  } else {
    applyView();
    if (changed) scheduleSpot();
  }
}

// Background video: looped, muted, behind the 3D canvas.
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

let loading = 0; // models being loaded
async function loadModel(file, { quiet = false } = {}) {
  if (!file || file === loadedFile) return;
  loadedFile = file;
  if (!quiet) msg.textContent = 'Chargement du modèle…';
  loading++;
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
    applyPodToon(next); // close to the rendering of the Pod
    if (vrm) { motion?.dispose(); scene.remove(vrm.scene); VRMUtils.deepDispose(vrm.scene); }
    vrm = next;
    scene.add(vrm.scene);
    // Required by the .vrma that animate the gaze.
    if (vrm.lookAt) {
      const proxy = new VRMLookAtQuaternionProxy(vrm.lookAt);
      proxy.name = 'VRMLookAtQuaternionProxy';
      vrm.scene.add(proxy);
    }
    rig = Rig.fromVRM(vrm); // before any animation: reads the rest pose
    store.clear();
    headTurn = new HeadTurn(vrm);
    rack = new PropRack(vrm, rig.legLength / 0.76);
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
    if (away.blank) { away.blank = false; showCharacter(); }
    console.log(`modèle chargé : ${file} (VRM ${next.meta?.metaVersion}, hauteur ${modelHeight.toFixed(2)} m)`);
    applyView();
  } catch (e) {
    msg.textContent = t('Modèle illisible : {error}', { error: e.message });
    console.error('chargement du modèle', e);
    loadedFile = null;
  } finally { loading--; }
}
// Long pause: geometry, textures and animations leave the memory.
function unloadModel() {
  motion.dispose();
  scene.remove(vrm.scene);
  const images = new Set();
  vrm.scene.traverse(o => {
    for (const m of [o.material].flat()) {
      if (!m) continue;
      for (const v of [...Object.values(m), ...Object.values(m.uniforms ?? {}).map(u => u?.value)]) if (v?.isTexture) images.add(v.source.data);
    }
  });
  VRMUtils.deepDispose(vrm.scene);
  for (const i of images) i?.close?.(); // decoded images: do not wait for the garbage collector
  renderer.renderLists.dispose();
  renderer.getContext().finish(); // nothing is drawn any more: without this, the driver keeps the deleted textures
  vrm = rack = motion = live = body = rig = headTurn = headTarget = null;
  loadedFile = externalKey = null;
  externalRun++;
  store.clear();
  stage.clips.clear();
  stage.poseKey = null;
  console.log('modèle déchargé (pause prolongée)');
}
const rest = new ModelRest();
function checkRest() {
  const paused = perf.paused && !perf.slow;
  const todo = rest.update({ paused, held: paused && !awake(), ready: !!vrm && !loading, now: performance.now() });
  if (todo === 'unload') unloadModel();
  if (todo === 'load') loadModel(settings?.model?.vrm, { quiet: true });
}
setInterval(checkRest, 1000);


// Library: a pack can bring more than a hundred animations, so each one is only read when
// it is needed (scene pose, request, Alive mode through the store).
let externalKey = null, externalRun = 0;
async function loadExternalAnimations(force = false) {
  if (!motion) return;
  items = (await window.codie.listAnimations().catch(() => [])).filter(a => a.enabled);
  // Animations are adapted to a model: another model reads them again.
  const key = JSON.stringify([loadedFile, items.map(a => a.id)]);
  if (!motion || (!force && key === externalKey)) return;
  externalKey = key;
  const run = ++externalRun;
  store.setLibrary({ items, builtin: [] });
  store.clear();
  live?.broken.clear();
  motion.clearExternal();
  reading.clear();
  window.codie.reportAnimations([...motion.list(), ...items.map(a => ({ id: a.id, label: a.label, external: true }))]);
  // Only a pose from the library depends on the list.
  if (currentSpot()?.pose?.type === 'library') stage.poseKey = null;
  applyPose();
  checkLibrary(run);
}
// Library animation in the mixer, read the first time. null: absent or unreadable.
const reading = new Map();
function libraryEntry(id) {
  const m = motion, model = vrm, a = items.find(x => x.id === id);
  if (!a || m.find(id)) return Promise.resolve(m.find(id));
  if (!reading.has(id)) reading.set(id, (async () => {
    try {
      const clip = await loadExternalClip(a.file, await window.codie.readModel(a.file), model);
      if (m !== motion || !items.includes(a)) return null; // other model or new list
      m.addExternal(clip, a);
      window.codie.animationStatus(a.id, { ok: true });
      return m.find(id);
    } catch (e) {
      console.error(`animation illisible : ${a.id} : ${e.message}`);
      window.codie.animationStatus(a.id, { ok: false, error: e.message });
      return null;
    }
  })());
  return reading.get(id);
}
// The settings tell which files are unreadable: those received from outside are read once,
// one after the other and without keeping them.
async function checkLibrary(run) {
  if (window.codie.obs || PREVIEW) return;
  for (const a of items.filter(x => !x.status && !x.packInfo?.source?.startsWith('app:'))) {
    await new Promise(r => setTimeout(r, 250));
    if (run !== externalRun || !vrm) return;
    let status = { ok: true };
    try { await loadExternalClip(a.file, await window.codie.readModel(a.file), vrm); } catch (e) { status = { ok: false, error: e.message }; console.error(`animation illisible : ${a.id} : ${e.message}`); }
    if (run !== externalRun) return;
    window.codie.animationStatus(a.id, status);
  }
}

// Position of the head on screen (0..1), to react to the cursor.
const _head = new THREE.Vector3(), _held = new THREE.Vector3();
function headOnScreen() {
  vrm.humanoid.getNormalizedBoneNode('head')?.getWorldPosition(_head);
  _head.project(camera);
  return { x: (_head.x + 1) / 2, y: (1 - _head.y) / 2 };
}

function presenceCheck(now) {
  if (role?.here === false || !settings?.animGreet || !motion || motion.current || !motion.mayReact || stage.fading || (body?.alive && !live.resting)) return;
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

  const held = body ? body.props : motion.props();
  rack.update(held, dt);

  const em = vrm.expressionManager;
  if (em) {
    for (const [k, v] of Object.entries(expressions)) em.setValue(k, v);
    // Approximate mouth movements: syllables of 80 to 200 ms.
    const live = voiceLevel();
    if (live !== null) {
      // Mouth driven by the real sound (threshold to close between words).
      speaking.target = live < 0.06 ? 0 : 0.15 + live * 0.85;
    } else if (speaking.on) {
      speaking.next -= dt;
      if (speaking.next <= 0) {
        speaking.target = Math.random() < 0.18 ? 0.05 : 0.25 + Math.random() * 0.55;
        speaking.next = 0.08 + Math.random() * 0.12;
      }
    } else speaking.target = 0;
    speaking.level += (speaking.target - speaking.level) * Math.min(1, dt * 18);
    // Emotion of the answer: expression added with a blend (Settings › Animations).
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
    // No blinking during an eyes-closed smile; otherwise we close gently.
    // An animation that animates the eyelids itself keeps control.
    if (posed ? !(posed.blink > 0.01) : !motion.animatesBlink()) em.setValue('blink', closeEyes ? Math.min(1, (em.getValue('blink') ?? 0) + dt * 5) : b);
  }

  // Gaze: the mouse, a fixed point of the screen, straight ahead (eyes centred) or towards the screen.
  const pl = placement();
  // Choosing the fixed point in the preview: she follows the mouse until the click.
  const picking = PREVIEW && stage.pick === 'gaze' && stage.hover;
  const gaze = picking ? 'point' : pl.lookAtCursor ? 'cursor' : pl.gaze;
  headTarget = null;
  if (vrm?.lookAt) vrm.lookAt.target = gaze === 'neutral' ? null : lookTarget;
  if (gaze === 'cursor' || gaze === 'point') {
    const at = gaze === 'cursor' || picking ? cursor : pl.gazePoint;
    const head = vrm.humanoid.getNormalizedBoneNode('head')?.getWorldPosition(_head) ?? _head.set(sway.x, sway.y + modelHeight * 0.88, 0);
    lookTarget.position.lerp(screenTarget(camera, head, at, pl.gazeDistance), 1 - Math.exp(-dt * 10));
    if (pl.turnHead) headTarget = lookTarget.position;
  } else if (gaze === 'neutral') {
    // Without a target, the eyes gently return to the centre and follow the head.
    if (vrm?.lookAt) { vrm.lookAt.yaw *= 0.85; vrm.lookAt.pitch *= 0.85; }
    lookTarget.position.set(sway.x, sway.y + modelHeight * 0.9, 3);
  } else {
    lookTarget.position.lerp(new THREE.Vector3(sway.x, sway.y + modelHeight * 0.9, 3), 0.1);
  }
  // Object in her hand: her eyes go to it, whatever the gaze setting; the pose turns the head.
  const onto = picking ? null : rack.focus(held, _held);
  if (onto && vrm?.lookAt) { vrm.lookAt.target = lookTarget; lookTarget.position.lerp(onto, 1 - Math.exp(-dt * 10)); headTarget = null; }
  if (PREVIEW) showGazeMarker(picking ? cursor : gaze === 'point' ? pl.gazePoint : null);
  presenceCheck(performance.now());
  nightCheck(performance.now());
}

// Automatic pause (fullscreen, busy GPU…): no more rendering, videos stopped; the
// last image stays displayed. Slowed down: 5 frames/s. When she speaks on a screen that
// can be seen, she comes back to life for the duration of the answer; hidden, she is only heard.
const perf = { paused: false, slow: false, held: false, reason: null };
const talkingNow = () => speaking.on || voice.sources.size > 0;
const awake = () => speaksUp({ talking: talkingNow(), reason: perf.reason, here: role?.here !== false, out: rest.out });
function holdVideos(hold) {
  for (const v of document.querySelectorAll('video')) {
    if (hold) { if (!v.paused) v.pause(); } else if (v.paused && v.src && !v.hidden && v.style.display !== 'none') v.play().catch(() => {});
  }
}
window.codie.on('perf:pause', p => {
  perf.paused = !!p?.paused && !PREVIEW && !OBS;
  perf.slow = p?.action === 'slow';
  perf.reason = p?.reason ?? null;
  if (p?.restAfter !== undefined) rest.after = p.restAfter; // tests
  checkRest();
});

const emo = { face: null, target: 0, level: 0, until: 0 };
// Reaction chosen in the diagram (emotion, greeting, speech), unless the scene
// position does not allow gestures. During a scene pose, the gesture plays on top,
// without changing loop. True if a gesture is played.
function react(port, { polite = false } = {}) {
  if (!motion?.mayReact || !live || role?.here === false || (perf.paused && !perf.slow && !awake())) return false;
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
// At night (11 pm to 6 am), a bit of tiredness from time to time.
function nightCheck(now) {
  const h = new Date().getHours();
  if (h < 23 && h >= 6) { night.next = 0; return; }
  if (!night.next) night.next = now + (60 + Math.random() * 120) * 1000;
  if (now < night.next || (stage.scene && currentSpot()?.pose?.type === 'calm')) return;
  night.next = now + (120 + Math.random() * 240) * 1000;
  react('tired', { polite: true });
}
// "Calm" pose of a scene: the start loop, without spontaneous life.
function calm(on) {
  if (!live) return;
  live.director.auto = !on;
  if (on) live.goTo(live.director.alive.start);
}
// Does the head stay on screen in this loop? If not, she does not go there on her own
// (tight framing on the face: on her knees, she would leave the image).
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
  const hold = perf.paused && !perf.slow && !awake();
  if (hold !== perf.held) { perf.held = hold; holdVideos(hold); }
  if (hold) { holdVideos(true); setTimeout(() => requestAnimationFrame(loop), 250); return; }
  requestAnimationFrame(loop);
  const fps = perf.paused && !awake() ? 5 : settings?.fps ?? 30;
  if (now - last < 1000 / fps - 2) return;
  last = now;
  const dt = Math.min(clock.getDelta(), 0.1);
  const t = clock.elapsedTime;
  if (layerEls.size) parallax();
  if (away.gone || !vrm) return; // on another screen, or unloaded: the last image stays
  animate(t, dt);
  followWindow(dt);
  headTurn?.apply(headTarget, dt);
  vrm?.update(dt);
  headTurn?.restore();
  renderer.render(scene, camera);
}

// Preview: marker of the gaze point, and choice of that point by clicking.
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
  const first = !role;
  if (first) role = { ...ALONE, ...s.screen };
  if (first && !role.here) away.gone = true;
  applyScene(s.scene ?? null, s.preview);
  if (first) { showCharacter(); if (!s.scene) scheduleSpot(); } else setRole(s.screen);
  applyView();
  if (settings.model?.vrm) { if (!rest.out) loadModel(settings.model.vrm); }
  else msg.textContent = 'Aucun modèle : ouvre les réglages depuis l’icône de la barre des tâches.';
}

window.codie.on('state', onState);
window.codie.on('screen:role', r => { if (role) setRole(r); });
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
// Editor preview: local mouse, drag to move, wheel to zoom.
if (PREVIEW) {
  // Left click: move; right click: rotate.
  const drag = { on: false, mode: 'move', x: 0, y: 0 };
  document.documentElement.addEventListener('mouseleave', () => { stage.hover = false; });
  window.addEventListener('mousemove', e => {
    stage.hover = true;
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
      stage.pick = null; // the editor confirms just after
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
