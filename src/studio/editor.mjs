// Character animation studio (Codie Wallpaper tool).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import { VRMLoaderPlugin, VRMUtils } from '@pixiv/three-vrm';
import { loadExternalClip } from '../renderer/motion.mjs';
import { applyPodToon } from '../renderer/pod-toon.mjs';
import { t } from '../renderer/i18n.mjs';
import { Rig, EFFECTORS, BONE_LABEL, BODY_BONES, FINGER_BONES, isFinger, mirrorFk, mirrorFingers, mirrorName, util } from './rig.mjs';
import { TakeStore } from '../renderer/take-store.mjs';
import { AliveUI, foldList } from './alive-ui.mjs';
import { PROPS, PropRack, cleanProps, propsAt } from '../renderer/props.mjs';
import { setupPanes } from './panes.mjs';
import { PosePlayer, autoMove, linkedPose, moment, restPose } from '../renderer/takes.mjs';
import { newAnimation, leadOf, evaluate, fkAt, convertMode, analyze, reduceKeys, smoothKeys, keyAt, frameOf, timeOf, frameCount, sortKeys, EXPRESSIONS, EXPRESSION_LABEL, TRACKED } from './anim.mjs';
import { PRESETS, handRotations, presetList, resolveContact } from './hands.mjs';
import { buildVrma } from './vrma.mjs';
import { withBreath, withoutBreath, breathSettings, breathCycles, breathValue } from './breath.mjs';
import { CornerGizmo, spaceQuaternion } from './corner-gizmo.mjs';
import { PoseDetector, poseFromLandmarks, poseDistance, drawLandmarks, PARTS } from './capture.mjs';

const { qa, va, arr } = util;
const $ = id => document.getElementById(id);
const deg = THREE.MathUtils.radToDeg, rad = THREE.MathUtils.degToRad;
const EXTRA_BONES = ['leftShoulder', 'rightShoulder', 'leftToes', 'rightToes'];
const FPS_CHOICES = [6, 8, 10, 12, 15, 20, 24, 30, 60];

function toast(msg, ms = 2600) {
  const el = $('toast');
  el.textContent = msg; el.hidden = false;
  clearTimeout(toast.t); toast.t = setTimeout(() => { el.hidden = true; }, ms);
}

// ---- 3D scene -----------------------------------------------------------------
const view = $('viewport');
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: false });
renderer.setPixelRatio(Math.min(2, devicePixelRatio));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.setClearColor(0x1f2130, 1); // transparent when a background (capture video) is displayed
view.appendChild(renderer.domElement);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(30, 1, 0.02, 60);
camera.position.set(0, 1.1, 4);
const orbit = new OrbitControls(camera, renderer.domElement);
orbit.target.set(0, 0.9, 0);
orbit.enableDamping = true;
orbit.update();
scene.add(new THREE.AmbientLight(0xffffff, 1.0));
const sun = new THREE.DirectionalLight(0xffffff, 1.6);
sun.position.set(1, 2, 2.5);
scene.add(sun);
const grid = new THREE.GridHelper(4, 16, 0x5a5e80, 0x34364a);
scene.add(grid);

const tc = new TransformControls(camera, renderer.domElement);
tc.setSize(0.75);
scene.add(tc.getHelper());
const proxy = new THREE.Object3D(); // carries the handle of a skeleton bone
scene.add(proxy);

const handles = new THREE.Group(); handles.renderOrder = 10;
scene.add(handles);
const trailsGroup = new THREE.Group();
scene.add(trailsGroup);

function resize() {
  const w = view.clientWidth || 800, h = view.clientHeight || 600;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  drawTimeline();
}
new ResizeObserver(resize).observe(view);

// ---- State ----------------------------------------------------------------------
const S = {
  vrm: null, rig: null, anim: null, modelFile: null, file: null,
  t: 0, playing: false, live: null, pose: null, poseDirty: true,
  sel: null, tool: 'translate', autoKey: true, trails: false, showFingers: true, dragging: false,
  undo: [], redo: [], undoTag: null, undoTime: 0, dirty: false, clipboard: null,
  hand: 'both', handState: { left: defaultHand(), right: defaultHand() },
  capPreview: null, info: null,
  space: 'anim', ref: { before: null, after: null }, chain: null,
};
function defaultHand() { return { preset: 'relaxed', amount: 1, adj: { Thumb: 0, Index: 0, Middle: 0, Ring: 0, Little: 0, spread: 0 } }; }
const frame = () => frameOf(S.anim, S.t);
// When looping, the last frame is a copy of the first (ghost key): editing it edits
// the first one.
const isLoopEnd = (t = S.t) => !!S.anim?.loop && frameOf(S.anim, t) >= frameCount(S.anim);
const editT = (t = S.t) => (isLoopEnd(t) ? 0 : t);
const topSpine = () => S.rig.spine.at(-1) ?? 'hips';
const headBone = () => S.rig.neck.at(-1) ?? topSpine();

// ---- Model loading ----------------------------------------------------
async function loadModel(file) {
  setStatus('Chargement du modèle…');
  const buf = await window.ae.read(file);
  const loader = new GLTFLoader();
  loader.register(p => new VRMLoaderPlugin(p));
  const gltf = await loader.parseAsync(buf, '');
  const vrm = gltf.userData.vrm;
  if (!vrm) throw new Error('ce fichier n’est pas un VRM');
  VRMUtils.removeUnnecessaryVertices(gltf.scene);
  VRMUtils.combineSkeletons?.(gltf.scene);
  VRMUtils.rotateVRM0(vrm);
  vrm.scene.traverse(o => { o.frustumCulled = false; });
  applyPodToon(vrm); // same rendering as the wallpaper
  const oldRig = S.rig;
  if (S.vrm) { scene.remove(S.vrm.scene); VRMUtils.deepDispose(S.vrm.scene); }
  S.vrm = vrm;
  scene.add(vrm.scene);
  S.rig = Rig.fromVRM(vrm);
  S.rack = new PropRack(vrm, S.rig.legLength / 0.76);
  S.modelFile = file;
  if (S.anim && oldRig) retarget(S.anim, oldRig, S.rig);
  if (!S.anim) S.anim = makeNew();
  S.live = null;
  buildHandles();
  buildExprSliders();
  buildSelList();
  frameCamera();
  stopChain();
  store.clear();
  resolveRefs();
  if (S.space === 'alive') await alive.reset();
  invalidate();
  setStatus('');
}

function makeNew(opts = {}) {
  const a = newAnimation(S.rig, { fps: opts.fps ?? 12, duration: opts.duration ?? 3, mode: opts.mode ?? 'ik' });
  const rp = restPose(S.rig);
  a.keys[0].body = a.mode === 'ik' ? S.rig.ikFromFk(rp.fk) : rp.fk;
  a.keys[0].fingers = rp.fingers;
  a.keys[0].handMeta = { left: defaultHand(), right: defaultHand() };
  return a;
}

// Changes skeleton (other model): goes through FK, positions scaled.
function retarget(anim, from, to) {
  const k = to.restHips[1] / (from.restHips[1] || 1);
  for (const key of anim.keys) {
    const fk = anim.mode === 'ik' ? from.solve(key.body) : key.body;
    fk.hp = fk.hp.map(v => v * k);
    key.body = anim.mode === 'ik' ? to.ikFromFk(fk) : fk;
  }
}

// ---- Current pose -------------------------------------------------------------
function invalidate() { S.poseDirty = true; S.trailsDirty = true; }

function currentPose() {
  if (S.live) return S.live;
  // Before the first key and after the last one: linked to the chosen poses.
  const link = linkedPose(S.rig, animTake(false), S.t, S.ref);
  // The computed pose is displayed as is: going through the IK targets again would distort it.
  if (link) return { fk: link.fk, body: S.anim.mode === 'ik' ? S.rig.ikFromFk(link.fk) : link.fk, fingers: link.fingers, expr: link.expr };
  return evaluate(S.anim, S.t) ?? { body: S.rig.restFk(), fingers: {}, expr: {} };
}

function computePose() {
  const p = S.capPreview ?? currentPose();
  const fk = !S.capPreview && p.fk ? p.fk : S.anim.mode === 'ik' && !S.capPreview ? S.rig.solve(p.body) : (S.capPreview ? S.capPreview.body : p.body);
  // Displayed pose (fkb, wd): with breathing, so that the model and the bone handles
  // stay aligned. The keys and IK targets stay without it.
  const fkb = S.capPreview ? fk : withBreath(S.anim, fk, S.t, S.rig.order);
  const w = S.rig.world(fk, p.fingers);
  S.pose = { ...p, fk, w, fkb, wd: fkb === fk ? w : S.rig.world(fkb, p.fingers) };
  S.poseDirty = false;
}

function applyPose(dt) {
  if (!S.vrm) return;
  if (S.poseDirty || S.playing) computePose();
  S.rig.applyToVRM(S.vrm, S.pose.fkb, S.pose.fingers);
  const em = S.vrm.expressionManager;
  if (em) for (const e of EXPRESSIONS) if (em.getExpression(e)) em.setValue(e, S.pose.expr?.[e] ?? 0);
  // Objects in the hand: those of the displayed take, or of the edited animation.
  S.rack.update(S.space === 'alive' ? alive.live.props : S.chain ? S.chain.player.props : S.capPreview ? [] : propsAt(cleanProps(S.anim.props, S.anim.duration), Math.min(S.t, S.anim.duration - 1e-4)), S.playing || S.chain || S.space === 'alive' ? dt : 0);
  S.vrm.update(dt);
}

// ---- Handles -------------------------------------------------------------------
const MAT = {
  joint: new THREE.MeshBasicMaterial({ color: 0x9fb4ff, depthTest: false, transparent: true, opacity: 0.85 }),
  finger: new THREE.MeshBasicMaterial({ color: 0xc8d2ff, depthTest: false, transparent: true, opacity: 0.8 }),
  extra: new THREE.MeshBasicMaterial({ color: 0x7fe0c0, depthTest: false, transparent: true, opacity: 0.85 }),
  eff: new THREE.MeshBasicMaterial({ color: 0xffb347, depthTest: false, transparent: true, opacity: 0.75 }),
  effRot: new THREE.MeshBasicMaterial({ color: 0x7fd4ff, depthTest: false, transparent: true, opacity: 0.8 }),
  pole: new THREE.MeshBasicMaterial({ color: 0xff7fd0, depthTest: false, transparent: true, opacity: 0.8 }),
  sel: new THREE.MeshBasicMaterial({ color: 0xffffff, depthTest: false }),
};
let boneLines = null, poleLines = null;
const handleMap = new Map(); // "bone:hips" / "eff:leftHand" -> mesh

function buildHandles() {
  handles.clear();
  handleMap.clear();
  const sph = r => new THREE.SphereGeometry(r, 12, 8);
  for (const b of S.rig.order) {
    const f = isFinger(b);
    const m = new THREE.Mesh(sph(f ? 0.0055 : 0.014), f ? MAT.finger : EXTRA_BONES.includes(b) ? MAT.extra : MAT.joint);
    m.userData = { kind: 'bone', name: b, base: m.material };
    m.renderOrder = 11;
    handles.add(m); handleMap.set(`bone:${b}`, m);
  }
  for (const [e, def] of Object.entries(EFFECTORS)) {
    let g;
    if (e === 'chest' || e === 'head') g = new THREE.TorusGeometry(e === 'head' ? 0.1 : 0.15, 0.006, 6, 40).rotateX(Math.PI / 2);
    else if (e === 'hips') g = new THREE.TorusGeometry(0.2, 0.008, 6, 48).rotateX(Math.PI / 2);
    else if (e.endsWith('Hand')) g = new THREE.BoxGeometry(0.06, 0.03, 0.05);
    else if (e.endsWith('Foot')) g = new THREE.BoxGeometry(0.07, 0.03, 0.12);
    else g = new THREE.OctahedronGeometry(0.022);
    const mat = def.pos ? (e.includes('Elbow') || e.includes('Knee') ? MAT.pole : MAT.eff) : MAT.effRot;
    const m = new THREE.Mesh(g, mat);
    m.userData = { kind: 'eff', name: e, base: mat };
    m.renderOrder = 12;
    handles.add(m); handleMap.set(`eff:${e}`, m);
  }
  const lineMat = new THREE.LineBasicMaterial({ color: 0x8a90c0, depthTest: false, transparent: true, opacity: 0.7 });
  boneLines = new THREE.LineSegments(new THREE.BufferGeometry(), lineMat);
  boneLines.geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(S.rig.order.length * 6), 3));
  boneLines.renderOrder = 9;
  handles.add(boneLines);
  poleLines = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineDashedMaterial({ color: 0xff7fd0, dashSize: 0.02, gapSize: 0.015, depthTest: false, transparent: true }));
  poleLines.geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(4 * 6), 3));
  handles.add(poleLines);
  buildTrails();
}

function effectorTransform(e) {
  const b = S.pose.body, w = S.pose.w;
  if (S.anim.mode !== 'ik' || S.capPreview) return null;
  if (e === 'hips') return { p: va(b.hips.p), q: qa(b.hips.q) };
  if (e === 'chest') return { p: w.pos[topSpine()], q: w.rot[topSpine()] };
  if (e === 'head') return { p: w.pos[headBone()].clone().add(new THREE.Vector3(0, 0.09, 0).applyQuaternion(w.rot[headBone()])), q: w.rot[headBone()] };
  const t = b[e];
  if (!t) return null;
  if (Array.isArray(t)) return { p: va(t), q: new THREE.Quaternion() };
  return { p: va(t.p), q: qa(t.q) };
}

function updateHandles() {
  const ik = S.anim.mode === 'ik';
  const w = S.pose.wd;
  for (const [key, m] of handleMap) {
    const { kind, name } = m.userData;
    let visible;
    if (kind === 'bone') {
      visible = isFinger(name) ? S.showFingers : ik ? EXTRA_BONES.includes(name) : true;
      if (visible) { m.position.copy(w.pos[name]); m.quaternion.copy(w.rot[name]); }
    } else {
      const tr = ik ? effectorTransform(name) : null;
      visible = !!tr;
      if (tr && !(S.dragging && S.target === m)) { m.position.copy(tr.p); m.quaternion.copy(tr.q); }
    }
    m.visible = visible;
    const selected = S.sel && S.sel.kind === kind && S.sel.name === name;
    m.material = selected ? MAT.sel : m.userData.base;
  }
  // Drawn bones.
  const pos = boneLines.geometry.attributes.position;
  let i = 0;
  for (const b of S.rig.order) {
    if (isFinger(b) && !S.showFingers) continue;
    const tip = S.rig.tipOffset(b);
    if (!tip) continue;
    const a = w.pos[b], c = tip.applyQuaternion(w.rot[b]).add(a);
    pos.setXYZ(i++, a.x, a.y, a.z); pos.setXYZ(i++, c.x, c.y, c.z);
  }
  boneLines.geometry.setDrawRange(0, i);
  pos.needsUpdate = true;
  // Elbow/knee -> pole lines.
  const pp = poleLines.geometry.attributes.position;
  let j = 0;
  if (ik && !S.capPreview) {
    for (const [mid, pole] of [['leftLowerArm', 'leftElbow'], ['rightLowerArm', 'rightElbow'], ['leftLowerLeg', 'leftKnee'], ['rightLowerLeg', 'rightKnee']]) {
      const p = S.pose.body[pole];
      if (!p || !w.pos[mid]) continue;
      const a = w.pos[mid];
      pp.setXYZ(j++, a.x, a.y, a.z); pp.setXYZ(j++, p[0], p[1], p[2]);
    }
  }
  poleLines.geometry.setDrawRange(0, j);
  pp.needsUpdate = true;
  poleLines.computeLineDistances();
  if (S.sel?.kind === 'bone' && !S.dragging && w.pos[S.sel.name]) { proxy.position.copy(w.pos[S.sel.name]); proxy.quaternion.copy(w.rot[S.sel.name]); }
  if (S.target && tc.object === pivot && !tc.dragging) syncPivot();
}

// ---- Handle axes -----------------------------------------------------------
// Local, global or camera, remembered separately for moving and rotating.
// The three handle only knows the first two: in camera mode, it is placed on a pivot
// oriented like the view, which passes the movement to the target.
const AXES_MODES = ['local', 'world', 'camera'];
S.axes = { translate: 'world', rotate: 'local' };
try { const a = JSON.parse(localStorage.getItem('studio.axes')); for (const k of Object.keys(S.axes)) if (AXES_MODES.includes(a?.[k])) S.axes[k] = a[k]; } catch { /* original values */ }
const pivot = new THREE.Object3D();
scene.add(pivot);
let pivotFrom = null;
function syncPivot() { pivot.position.copy(S.target.position); pivot.quaternion.copy(spaceQuaternion('camera', null, camera)); }
function pivotToTarget() {
  if (tc.mode === 'translate') S.target.position.copy(pivot.position);
  else S.target.quaternion.copy(pivot.quaternion).multiply(pivotFrom.pivot.clone().invert()).multiply(pivotFrom.target).normalize();
}
const activeTool = () => (S.sel ? tc.mode : S.tool);
function setAxes(axes) {
  if (S.dragging || !AXES_MODES.includes(axes)) return;
  S.axes[activeTool()] = axes;
  localStorage.setItem('studio.axes', JSON.stringify(S.axes));
  select(S.sel);
}

// ---- Selection ------------------------------------------------------------------
function select(sel) {
  S.sel = sel;
  S.target = null;
  tc.detach();
  tc.getHelper().visible = !!sel;
  if (sel) {
    if (sel.kind === 'eff') {
      const def = EFFECTORS[sel.name];
      S.target = handleMap.get(`eff:${sel.name}`);
      tc.setMode(def.pos && (S.tool === 'translate' || !def.rot) ? 'translate' : 'rotate');
    } else {
      updateHandles();
      S.target = proxy;
      tc.setMode(sel.name === 'hips' && S.tool === 'translate' && S.anim.mode === 'fk' ? 'translate' : 'rotate');
    }
    const axes = S.axes[tc.mode];
    if (axes === 'camera') syncPivot();
    tc.attach(axes === 'camera' ? pivot : S.target);
    tc.setSpace(axes === 'world' ? 'world' : 'local');
  }
  corner.set({ visible: !!sel, mode: tc.mode, space: S.axes[tc.mode] });
  refreshToolUI();
  for (const el of document.querySelectorAll('#selList .item')) el.classList.toggle('on', !!sel && el.dataset.key === `${sel.kind}:${sel.name}`);
  refreshSelPanel();
}

const ray = new THREE.Raycaster();
let downAt = null;
renderer.domElement.addEventListener('pointerdown', e => { downAt = { x: e.clientX, y: e.clientY, axis: tc.axis }; });
renderer.domElement.addEventListener('pointerup', e => {
  if (!downAt || e.button !== 0 || S.space === 'alive' || S.chain) return;
  const moved = Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y);
  const wasAxis = downAt.axis;
  downAt = null;
  if (moved > 4 || wasAxis || S.dragging) return;
  const r = renderer.domElement.getBoundingClientRect();
  ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1), camera);
  const hits = ray.intersectObjects(handles.children.filter(m => m.visible && m.isMesh), false);
  if (!hits.length) return select(null);
  // Small joints take precedence over the big handles crossed.
  hits.sort((a, b) => a.distance - b.distance);
  const h = hits.find(x => x.object.userData.kind === 'bone') && hits[0].object.userData.kind === 'eff' && hits[0].object.geometry.type === 'TorusGeometry'
    ? hits.find(x => x.object.userData.kind === 'bone') : hits[0];
  select({ kind: h.object.userData.kind, name: h.object.userData.name });
});

function setDragging(on) {
  orbit.enabled = !on && !camLocked;
  S.dragging = on;
  if (on) { pushUndo('drag'); ensureLive(); } else commit();
}
tc.addEventListener('dragging-changed', e => {
  if (e.value && tc.object === pivot) pivotFrom = { pivot: pivot.quaternion.clone(), target: S.target.quaternion.clone() };
  setDragging(e.value);
});
tc.addEventListener('objectChange', () => { if (tc.object === pivot) pivotToTarget(); onGizmo(); });
// Corner gizmo: it moves the same object as the view handle.
const corner = new CornerGizmo({
  el: $('cornerGizmo'), camera, target: () => S.target ?? null, viewHeight: () => view.clientHeight || 600,
  onStart: () => setDragging(true), onChange: () => onGizmo(), onEnd: () => setDragging(false),
  onHover: id => { if (!tc.dragging) tc.axis = id ? id.toUpperCase() : null; },
});

// Possible tools for the selection (most bones only rotate).
function toolAllowed(tool, sel = S.sel) {
  if (!sel) return true;
  if (sel.kind === 'eff') return tool === 'translate' ? !!EFFECTORS[sel.name].pos : !!EFFECTORS[sel.name].rot;
  return tool === 'rotate' || (sel.name === 'hips' && S.anim.mode === 'fk');
}
// After a mode change or an undo: releases a selection that no longer exists.
function keepValidSel() {
  const s = S.sel;
  if (!s) return;
  const ik = S.anim.mode === 'ik';
  select((s.kind === 'eff' ? ik : !ik || isFinger(s.name) || EXTRA_BONES.includes(s.name)) ? s : null);
}
function setTool(tool) {
  if (S.dragging) return;
  if (!toolAllowed(tool)) { toast(tool === 'translate' ? 'Cette articulation peut seulement tourner.' : 'Cette cible peut seulement se déplacer.'); return; }
  S.tool = tool;
  select(S.sel);
}
// The lit icon is the tool actually active on the selection.
function refreshToolUI() {
  const active = S.sel ? tc.mode : S.tool;
  for (const b of $('toolSeg').children) {
    b.classList.toggle('on', b.dataset.tool === active);
    b.setAttribute('aria-pressed', String(b.dataset.tool === active));
    b.disabled = !toolAllowed(b.dataset.tool);
  }
  for (const b of $('axesSeg').children) b.classList.toggle('on', b.dataset.axes === S.axes[active]);
}

function onGizmo() {
  if (!S.sel) return;
  ensureLive();
  const L = S.live, w = S.pose.w;
  if (S.sel.kind === 'bone') {
    const b = S.sel.name;
    if (tc.mode === 'translate' && b === 'hips') L.body.hp = arr(proxy.position);
    else {
      // The handle is displayed with breathing: it is removed from the obtained rotation.
      const wd = S.pose.wd;
      const parentW = S.rig.parent[b] ? wd.rot[S.rig.parent[b]] : new THREE.Quaternion();
      const local = arr(parentW.clone().invert().multiply(proxy.quaternion));
      setLocal(b, qa(isFinger(b) ? local : withoutBreath(S.anim, S.t, b, local, S.rig.order)));
    }
  } else {
    const m = handleMap.get(`eff:${S.sel.name}`), e = S.sel.name;
    if (e === 'hips') L.body.hips = { p: arr(m.position), q: arr(m.quaternion) };
    else if (e === 'chest') L.body.chest = arr(qa(L.body.hips.q).invert().multiply(m.quaternion));
    else if (e === 'head') L.body.head = arr(w.rot[topSpine()].clone().invert().multiply(m.quaternion));
    else if (EFFECTORS[e].rot) L.body[e] = { p: arr(m.position), q: arr(m.quaternion) };
    else L.body[e] = arr(m.position);
  }
  S.poseDirty = true;
  refreshSelPanel();
}

// Local rotation of a bone, whatever the mode.
function setLocal(b, q) {
  const L = S.live;
  const v = arr(q);
  if (isFinger(b)) { L.fingers[b] = v; markHandModified(b.startsWith('left') ? 'left' : 'right'); }
  else if (S.anim.mode === 'ik') {
    if (EXTRA_BONES.includes(b)) (L.body.extra ??= {})[b] = v;
    else {
      // Body bone in IK mode (via MCP): goes through FK then back to IK.
      const fk = S.rig.solve(L.body);
      fk.r[b] = v;
      L.body = S.rig.ikFromFk(fk);
    }
  } else L.body.r[b] = v;
}

function getLocal(b) {
  const p = S.pose;
  if (isFinger(b)) return qa(p.fingers?.[b]);
  return qa(p.fk.r?.[b]);
}

// ---- Editing and keys -------------------------------------------------------------
function ensureLive() {
  if (S.live) return S.live;
  const p = currentPose();
  S.live = structuredClone({ body: p.body, fingers: p.fingers ?? {}, expr: p.expr ?? {} });
  S.live.handMeta = structuredClone(keyAt(S.anim, editT())?.handMeta ?? { left: S.handState.left, right: S.handState.right });
  return S.live;
}

function upsertKey(t, pose) {
  t = editT(t);
  const k = keyAt(S.anim, t);
  const data = structuredClone({ body: pose.body, fingers: pose.fingers ?? {}, expr: pose.expr ?? {}, handMeta: pose.handMeta });
  if (k) Object.assign(k, data, { t: timeOf(S.anim, frameOf(S.anim, t)) });
  else { S.anim.keys.push({ t: timeOf(S.anim, frameOf(S.anim, t)), ...data }); sortKeys(S.anim); }
}

// End of a change: auto key, then refreshes.
function commit(force = false) {
  if (S.live && (S.autoKey || force)) { upsertKey(S.t, S.live); S.live = null; }
  changed();
}
function changed() {
  invalidate();
  setDirty(true);
  drawTimeline();
  refreshLinkUI();
  refreshSelPanel();
  refreshHandsUI();
  refreshExprUI();
}

// The file goes with the animation: undoing past an opening must not save into the other file.
const snapshot = () => ({ anim: JSON.stringify(S.anim), file: S.file });
const restore = s => { S.anim = JSON.parse(s.anim); S.file = s.file; };
function pushUndo(tag = null) {
  const now = performance.now();
  if (tag && tag === S.undoTag && now - S.undoTime < 1200) { S.undoTime = now; return; }
  S.undoTag = tag; S.undoTime = now;
  S.undo.push(snapshot());
  if (S.undo.length > 150) S.undo.shift();
  S.redo = [];
}
function undo() {
  if (!S.undo.length) return false;
  S.redo.push(snapshot());
  restore(S.undo.pop());
  S.live = null; S.undoTag = null;
  afterAnimSwap(); renderPicker();
  return true;
}
function redo() {
  if (!S.redo.length) return false;
  S.undo.push(snapshot());
  restore(S.redo.pop());
  S.live = null; S.undoTag = null;
  afterAnimSwap(); renderPicker();
  return true;
}
function afterAnimSwap() { resolveRefs(); syncTimelineUI(); keepValidSel(); refreshModeUI(); buildSelList(); changed(); syncAudio(); syncBackdrop(); S.camSlot = null; refreshCamUI(); }

function setFrame(f, { keepLive = false, follow = true } = {}) {
  stopChain();
  const n = frameCount(S.anim);
  f = Math.max(0, Math.min(n, Math.round(f)));
  S.t = timeOf(S.anim, f);
  if (!keepLive) S.live = null;
  invalidate();
  $('frameInput').value = f;
  $('timeLabel').textContent = `${S.t.toFixed(2)} s`;
  if (follow) followPlayhead();
  drawTimeline();
  refreshSelPanel();
  refreshHandsUI();
  refreshExprUI();
}

function addKey() { pushUndo(); upsertKey(S.t, S.live ?? currentPose()); S.live = null; changed(); }
function deleteKey(f = frame()) {
  if (isLoopEnd(timeOf(S.anim, f))) { toast('En boucle, la dernière image reprend la première : c’est la clé de l’image 0 qu’il faut supprimer.', 4000); return false; }
  const k = keyAt(S.anim, timeOf(S.anim, f));
  if (!k) return false;
  if (S.anim.keys.length === 1) { toast('Une animation garde au moins une clé.'); return false; }
  pushUndo();
  S.anim.keys.splice(S.anim.keys.indexOf(k), 1);
  S.live = null;
  changed();
  return true;
}
function moveKey(from, to) {
  const k = keyAt(S.anim, timeOf(S.anim, from));
  if (!k || from === to) return false;
  if (isLoopEnd(timeOf(S.anim, to))) { toast('En boucle, la dernière image est réservée : elle reprend la première.', 4000); return false; }
  pushUndo();
  const other = keyAt(S.anim, timeOf(S.anim, to));
  if (other) S.anim.keys.splice(S.anim.keys.indexOf(other), 1);
  k.t = timeOf(S.anim, to);
  sortKeys(S.anim);
  changed();
  return true;
}
function copyPose() { S.clipboard = structuredClone(S.live ?? currentPose()); toast('Pose copiée'); }
function pastePose() {
  if (!S.clipboard) return toast('Rien à coller');
  pushUndo();
  S.live = structuredClone(S.clipboard);
  commit(true);
}
function jumpKey(dir) {
  const f = frame();
  const frames = S.anim.keys.map(k => frameOf(S.anim, k.t));
  const target = dir > 0 ? frames.find(x => x > f) : frames.findLast(x => x < f);
  if (target !== undefined) setFrame(target);
}

// ---- Pose operations ------------------------------------------------------------
function currentFk() { ensureLive(); return S.anim.mode === 'ik' ? S.rig.solve(S.live.body) : S.live.body; }
function setFk(fk) { S.live.body = S.anim.mode === 'ik' ? S.rig.ikFromFk(fk) : fk; }

function resetPose() {
  pushUndo();
  ensureLive();
  const rp = restPose(S.rig);
  setFk(rp.fk);
  S.live.fingers = rp.fingers;
  S.live.handMeta = { left: defaultHand(), right: defaultHand() };
  commit(true);
}
function mirrorPose(kind = 'swap') {
  pushUndo();
  const fk = currentFk();
  const m = mirrorFk(fk), mf = mirrorFingers(S.live.fingers);
  if (kind === 'swap') { setFk(m); S.live.fingers = mf; }
  else {
    const src = kind === 'left_to_right' ? 'left' : 'right';
    const out = { hp: fk.hp.slice(), r: { ...fk.r } };
    for (const [b, q] of Object.entries(m.r)) if (b.startsWith(src === 'left' ? 'right' : 'left')) out.r[b] = q;
    setFk(out);
    for (const [b, q] of Object.entries(mf)) if (b.startsWith(src === 'left' ? 'right' : 'left')) S.live.fingers[b] = q;
  }
  commit(true);
}
function resetSelected() {
  if (!S.sel) return;
  pushUndo();
  ensureLive();
  const rp = restPose(S.rig);
  if (S.sel.kind === 'bone') setLocal(S.sel.name, qa(isFinger(S.sel.name) ? rp.fingers[S.sel.name] : rp.fk.r[S.sel.name]));
  else {
    const ik = S.rig.ikFromFk(rp.fk), e = S.sel.name;
    S.live.body[e] = structuredClone(ik[e]);
  }
  commit(true);
}

// ---- Hands -------------------------------------------------------------------------
const FINGER_JOINT_W = [1, 1, 0.8];
const SPREAD_W = { Thumb: 1, Index: 1, Middle: 0.3, Ring: -0.4, Little: -1 };
function handDef(state) {
  let base = structuredClone(PRESETS[state.preset] ?? PRESETS.relaxed);
  for (const f of ['Index', 'Middle', 'Ring', 'Little']) {
    const p = base.fingers[f];
    p.c = p.c.map((v, i) => v + (state.adj[f] ?? 0) * FINGER_JOINT_W[i]);
    p.s += (state.adj.spread ?? 0) * SPREAD_W[f];
  }
  // Thumb locked on its contact point (after the fingers, before its own setting).
  base = structuredClone(resolveContact(S.rig, base));
  base.thumb.c = base.thumb.c.map((v, i) => v + (state.adj.Thumb ?? 0) * FINGER_JOINT_W[i]);
  base.thumb.s += (state.adj.spread ?? 0) * SPREAD_W.Thumb;
  return base;
}
const handsFor = h => (h === 'both' ? ['left', 'right'] : [h]);
function applyHands(sides = handsFor(S.hand)) {
  ensureLive();
  for (const side of sides) {
    const st = S.handState[side];
    Object.assign(S.live.fingers, handRotations(S.rig, side, handDef(st), st.amount));
    (S.live.handMeta ??= {})[side] = structuredClone(st);
  }
  S.poseDirty = true;
}
function setHandPreset(sides, preset, amount) {
  pushUndo();
  for (const side of sides) {
    S.handState[side] = { preset, amount: amount ?? S.handState[side].amount ?? 1, adj: defaultHand().adj };
  }
  applyHands(sides);
  commit(true);
}
function markHandModified(side) {
  if (S.live?.handMeta?.[side]) S.live.handMeta[side].modified = true;
}

function buildHandsUI() {
  const box = $('presets');
  box.innerHTML = '';
  for (const p of presetList()) {
    const b = document.createElement('button');
    b.textContent = p.label; b.dataset.preset = p.id;
    b.onclick = () => setHandPreset(handsFor(S.hand), p.id);
    box.appendChild(b);
  }
  const fs = $('fingerSliders');
  fs.innerHTML = '';
  for (const [k, label] of [['Thumb', 'Pouce'], ['Index', 'Index'], ['Middle', 'Majeur'], ['Ring', 'Annulaire'], ['Little', 'Auriculaire'], ['spread', 'Écartement']]) {
    const l = document.createElement('label');
    l.className = 'slider';
    l.innerHTML = `${label} <input type="range" min="-60" max="60" value="0" data-adj="${k}"><output>0</output>`;
    const input = l.querySelector('input');
    input.oninput = () => {
      pushUndo(`adj-${k}`);
      for (const side of handsFor(S.hand)) S.handState[side].adj[k] = Number(input.value);
      l.querySelector('output').textContent = input.value;
      applyHands();
      commit(true);
    };
    fs.appendChild(l);
  }
  const amt = $('handAmount');
  amt.oninput = () => {
    pushUndo('amount');
    for (const side of handsFor(S.hand)) S.handState[side].amount = amt.value / 100;
    amt.nextElementSibling.textContent = `${amt.value}%`;
    applyHands();
    commit(true);
  };
  for (const b of $('handSeg').children) b.onclick = () => { S.hand = b.dataset.hand; refreshHandsUI(); };
}
function refreshHandsUI() {
  if (!S.anim) return;
  const meta = (S.live ?? keyAt(S.anim, editT()))?.handMeta;
  for (const side of ['left', 'right']) if (meta?.[side]) S.handState[side] = structuredClone(meta[side]);
  const st = S.handState[S.hand === 'right' ? 'right' : 'left'];
  for (const b of $('handSeg').children) b.classList.toggle('on', b.dataset.hand === S.hand);
  for (const b of $('presets').children) b.classList.toggle('on', b.dataset.preset === st.preset);
  $('handAmount').value = Math.round(st.amount * 100);
  $('handAmount').nextElementSibling.textContent = `${Math.round(st.amount * 100)}%`;
  for (const i of document.querySelectorAll('#fingerSliders input')) { i.value = st.adj[i.dataset.adj] ?? 0; i.nextElementSibling.textContent = i.value; }
}

// ---- Face ---------------------------------------------------------------------------
function buildExprSliders() {
  const box = $('exprSliders');
  box.innerHTML = '';
  const em = S.vrm?.expressionManager;
  for (const e of EXPRESSIONS) {
    if (em && !em.getExpression(e)) continue;
    const l = document.createElement('label');
    l.className = 'slider';
    l.innerHTML = `${EXPRESSION_LABEL[e]} <input type="range" min="0" max="100" value="0" data-expr="${e}"><output>0</output>`;
    const input = l.querySelector('input');
    input.oninput = () => {
      pushUndo(`expr-${e}`);
      ensureLive();
      S.live.expr[e] = input.value / 100;
      l.querySelector('output').textContent = input.value;
      commit(true);
    };
    box.appendChild(l);
  }
}
function refreshExprUI() {
  const p = S.live ?? currentPose();
  for (const i of document.querySelectorAll('#exprSliders input')) {
    const v = Math.round((p.expr?.[i.dataset.expr] ?? 0) * 100);
    i.value = v; i.nextElementSibling.textContent = v;
  }
}

// ---- Selection panel -------------------------------------------------------------
function buildSelList() {
  const box = $('selList');
  box.innerHTML = '';
  const add = (kind, name, label, cls = '') => {
    const d = document.createElement('div');
    d.className = `item ${cls}`; d.textContent = label; d.dataset.key = `${kind}:${name}`;
    d.onclick = () => select({ kind, name });
    box.appendChild(d);
  };
  const title = t => { const d = document.createElement('div'); d.className = 'group-title'; d.textContent = t; box.appendChild(d); };
  if (!S.rig) return;
  if (S.anim.mode === 'ik') {
    title('Cibles IK');
    for (const [e, def] of Object.entries(EFFECTORS)) add('eff', e, def.label);
    title('Os libres');
    for (const b of EXTRA_BONES) if (S.rig.has.has(b)) add('bone', b, BONE_LABEL[b]);
  } else {
    title('Corps');
    for (const b of BODY_BONES) if (S.rig.has.has(b)) add('bone', b, BONE_LABEL[b]);
  }
  title('Doigts');
  for (const b of FINGER_BONES) if (S.rig.has.has(b)) add('bone', b, BONE_LABEL[b], 'finger');
  $('selTitle').textContent = S.anim.mode === 'ik' ? 'Cibles et os' : 'Os du squelette';
  select(S.sel && ((S.sel.kind === 'eff') === (S.anim.mode === 'ik') || isFinger(S.sel.name) || EXTRA_BONES.includes(S.sel.name)) ? S.sel : null);
}

function refreshSelPanel() {
  const panel = $('selPanel');
  if (!S.sel || !S.pose) { panel.hidden = true; return; }
  if (S.poseDirty) computePose();
  panel.hidden = false;
  const { kind, name } = S.sel;
  $('selName').textContent = kind === 'eff' ? EFFECTORS[name].label : BONE_LABEL[name];
  let pos = null, rot = null;
  if (kind === 'bone') {
    rot = getLocal(name);
    if (name === 'hips' && S.anim.mode === 'fk') pos = va(S.pose.fk.hp);
  } else {
    const def = EFFECTORS[name], b = S.pose.body;
    if (name === 'chest') rot = qa(b.chest);
    else if (name === 'head') rot = qa(b.head);
    else if (name === 'hips') { pos = va(b.hips.p); rot = qa(b.hips.q); }
    else if (def.rot) { pos = va(b[name].p); rot = qa(b[name].q); }
    else pos = va(b[name]);
  }
  $('posRow').hidden = !pos; $('rotRow').hidden = !rot;
  const set = (k, v) => { const i = document.querySelector(`#selPanel input[data-k="${k}"]`); if (document.activeElement !== i) i.value = (Math.round(v * 10) / 10).toString(); };
  if (pos) { set('px', pos.x * 100); set('py', pos.y * 100); set('pz', pos.z * 100); }
  if (rot) { const e = new THREE.Euler().setFromQuaternion(rot); set('rx', deg(e.x)); set('ry', deg(e.y)); set('rz', deg(e.z)); }
}
for (const input of document.querySelectorAll('#selPanel input')) {
  input.addEventListener('change', () => {
    if (!S.sel) return;
    const g = k => Number(document.querySelector(`#selPanel input[data-k="${k}"]`).value) || 0;
    const pos = [g('px') / 100, g('py') / 100, g('pz') / 100];
    const rot = arr(new THREE.Quaternion().setFromEuler(new THREE.Euler(rad(g('rx')), rad(g('ry')), rad(g('rz')))));
    pushUndo();
    applySelectionValues(S.sel, input.dataset.k[0] === 'p' ? { position: pos } : { rotation: rot });
    commit(true);
  });
}
function applySelectionValues(sel, { position, rotation }) {
  ensureLive();
  const L = S.live;
  if (sel.kind === 'bone') {
    if (rotation) setLocal(sel.name, qa(rotation));
    if (position && sel.name === 'hips') {
      if (S.anim.mode === 'fk') L.body.hp = position;
      else L.body.hips.p = position;
    }
  } else {
    const e = sel.name;
    if (e === 'chest' || e === 'head') { if (rotation) L.body[e] = rotation; }
    else if (e === 'hips') { if (position) L.body.hips.p = position; if (rotation) L.body.hips.q = rotation; }
    else if (EFFECTORS[e].rot) { if (position) L.body[e].p = position; if (rotation) L.body[e].q = rotation; }
    else if (position) L.body[e] = position;
  }
  S.poseDirty = true;
}

// ---- Mode ------------------------------------------------------------------------------
function setMode(mode) {
  if (S.anim.mode === mode) return;
  pushUndo();
  if (S.live) S.live.body = mode === 'ik' ? S.rig.ikFromFk(S.live.body) : S.rig.solve(S.live.body);
  convertMode(S.anim, S.rig, mode);
  keepValidSel();
  refreshModeUI();
  buildSelList();
  changed();
  toast(mode === 'ik' ? 'Mode IK : la courbure du ventre est redistribuée de façon régulière.' : 'Mode squelette : chaque os se tourne individuellement.');
}
function refreshModeUI() {
  for (const b of $('modeSeg').children) b.classList.toggle('on', b.dataset.mode === S.anim.mode);
  $('modeHint').textContent = S.anim.mode === 'ik'
    ? 'Déplacez mains, pieds et hanches ; les bras et jambes suivent. Losanges roses : orientation des coudes et genoux.'
    : 'Cliquez une articulation pour la tourner. Passer en IK peut modifier légèrement la courbure du ventre.';
  $('trailsWrap').hidden = S.anim.mode !== 'ik';
  refreshToolUI();
}

// ---- Motion arcs ----------------------------------------------------------------
const TRAIL_N = 5;
const trailObjs = [];
function buildTrails() {
  trailsGroup.clear();
  trailObjs.length = 0;
  const n = TRAIL_N * 2 + 1;
  for (const e of TRACKED) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    const line = new THREE.Line(geo, new THREE.LineBasicMaterial({ vertexColors: true, depthTest: false, transparent: true, opacity: 0.9 }));
    const pts = new THREE.Points(geo, new THREE.PointsMaterial({ size: 9, sizeAttenuation: false, vertexColors: true, depthTest: false }));
    line.renderOrder = pts.renderOrder = 8;
    trailsGroup.add(line, pts);
    trailObjs.push({ e, geo });
  }
}
const C_PAST = new THREE.Color(0x57c7ff), C_FUT = new THREE.Color(0xffab4a), C_NOW = new THREE.Color(0xffffff), C_BG = new THREE.Color(0x1f2130);
function updateTrails() {
  const on = S.trails && S.anim.mode === 'ik' && !S.capPreview;
  trailsGroup.visible = on;
  if (!on || (!S.trailsDirty && !S.playing)) return;
  S.trailsDirty = false;
  const f0 = S.playing ? S.t * S.anim.fps : frame();
  const D = S.anim.duration;
  const samples = [];
  for (let i = -TRAIL_N; i <= TRAIL_N; i++) {
    let t = (f0 + i) / S.anim.fps;
    if (!S.anim.loop && (t < 0 || t > D)) { samples.push(null); continue; }
    const pose = i === 0 && S.live ? { fk: S.anim.mode === 'ik' ? S.rig.solve(S.live.body) : S.live.body, fingers: S.live.fingers } : fkAt(S.anim, S.rig, t);
    samples.push(S.rig.world(pose.fk, pose.fingers).pos);
  }
  for (const { e, geo } of trailObjs) {
    const p = geo.attributes.position, c = geo.attributes.color;
    let first = -1, count = 0;
    samples.forEach((s, i) => {
      if (!s?.[e]) return;
      if (first < 0) first = i;
      const v = e === 'head' ? s[e].clone().add(new THREE.Vector3(0, 0.09, 0)) : s[e];
      p.setXYZ(i, v.x, v.y, v.z);
      const d = i - TRAIL_N;
      const col = d === 0 ? C_NOW : (d < 0 ? C_PAST : C_FUT).clone().lerp(C_BG, (Math.abs(d) - 1) / (TRAIL_N + 1) * 0.8);
      c.setXYZ(i, col.r, col.g, col.b);
      count = i + 1;
    });
    geo.setDrawRange(Math.max(0, first), Math.max(0, count - Math.max(0, first)));
    p.needsUpdate = c.needsUpdate = true;
    geo.computeBoundingSphere();
  }
}

// ---- Timeline ----------------------------------------------------------------
// Zoom: wheel (centred on the mouse), − / + buttons of the bar, + and − keys.
// Navigation: Shift + wheel or horizontal wheel, drag with the middle or right button,
// scrollbar under the timeline; the view follows the playhead.
const tl = $('tl'), tctx = tl.getContext('2d');
const TL_M = 14, SB_H = 6;
const tlv = { a: 0, b: null }; // visible window, in frames (b = null: the whole animation)
let tlDrag = null;
const tlW = () => Math.max(1, tl.clientWidth - 2 * TL_M);
const tlMinSpan = n => Math.min(n, 6);
function tlRange() {
  const n = Math.max(1, frameCount(S.anim));
  if (tlv.b === null) return [0, n];
  const span = Math.max(tlMinSpan(n), Math.min(n, tlv.b - tlv.a));
  const a = Math.max(0, Math.min(n - span, tlv.a));
  return [a, a + span];
}
const tlZoomed = () => { const [a, b] = tlRange(); return b - a < Math.max(1, frameCount(S.anim)) - 1e-6; };
function setTlView(a, b) {
  const n = Math.max(1, frameCount(S.anim));
  const span = Math.max(tlMinSpan(n), Math.min(n, b - a));
  if (span >= n - 1e-6) { tlv.a = 0; tlv.b = null; }
  else { tlv.a = Math.max(0, Math.min(n - span, a)); tlv.b = tlv.a + span; }
  refreshZoomUI();
  drawTimeline();
}
function tlX(f) { const [a, b] = tlRange(); return TL_M + ((f - a) / (b - a)) * tlW(); }
function tlFrameF(x) { const [a, b] = tlRange(); return a + ((x - TL_M) / tlW()) * (b - a); }
function tlFrame(x) { return Math.round(tlFrameF(x)); }
const tlTX = t => tlX(t * S.anim.fps);
function zoomTl(factor, x = TL_M + tlW() / 2) {
  const [a, b] = tlRange(), f = Math.max(a, Math.min(b, tlFrameF(x)));
  const span = (b - a) * factor;
  const na = f - (f - a) * ((Math.max(tlMinSpan(frameCount(S.anim)), span)) / (b - a));
  setTlView(na, na + Math.max(tlMinSpan(frameCount(S.anim)), span));
}
function panTl(df) { const [a, b] = tlRange(); setTlView(a + df, b + df); }
// Keeps the playhead visible (next page when it leaves the view).
function followPlayhead() {
  if (!tlZoomed()) return;
  const [a, b] = tlRange(), f = S.t * S.anim.fps, span = b - a;
  if (f < a || f > b) setTlView(f - span * 0.05, f - span * 0.05 + span);
}
function refreshZoomUI() {
  if (!S.anim) return;
  const [a, b] = tlRange();
  const z = Math.max(1, frameCount(S.anim)) / (b - a);
  $('zFit').textContent = `×${z < 10 ? z.toFixed(1).replace('.', ',').replace(/,0$/, '') : Math.round(z)}`;
  $('zFit').disabled = !tlZoomed();
  $('zOut').disabled = !tlZoomed();
  $('zIn').disabled = b - a <= tlMinSpan(frameCount(S.anim)) + 1e-6;
}
function drawTimeline() {
  if (!S.anim) return;
  const dpr = devicePixelRatio;
  const W = tl.clientWidth, H = tl.clientHeight;
  if (tl.width !== W * dpr || tl.height !== H * dpr) { tl.width = W * dpr; tl.height = H * dpr; }
  tctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  tctx.clearRect(0, 0, W, H);
  const n = frameCount(S.anim), fps = S.anim.fps;
  const [va, vb] = tlRange(), zoomed = tlZoomed();
  tctx.save();
  tctx.beginPath(); tctx.rect(TL_M - 9, 0, tlW() + 18, H); tctx.clip();
  drawWave(W, H);
  const step = tlW() / (vb - va);
  const labelEvery = [1, 2, 3, 4, 5, 6, 10, 12, 15, 20, 24, 30, 60, 120, 240, 480, 960].find(k => k * step >= 34) ?? 960;
  tctx.font = '11px Segoe UI, sans-serif';
  tctx.textAlign = 'center';
  for (let f = Math.max(0, Math.floor(va)); f <= Math.min(n, Math.ceil(vb)); f++) {
    const x = tlX(f);
    const sec = f % fps === 0;
    if (step >= 3 || sec) {
      tctx.strokeStyle = sec ? '#ffffff55' : '#ffffff1c';
      tctx.beginPath(); tctx.moveTo(x + 0.5, sec ? 4 : 12); tctx.lineTo(x + 0.5, H - 4); tctx.stroke();
    }
    if (f % labelEvery === 0) { tctx.fillStyle = sec ? '#cfd2e6' : '#8e91a8'; tctx.fillText(sec ? `${f / fps}s` : String(f), x, 11); }
  }
  // Free entry and exit: green area linked to the start or arrival pose.
  const lead = leadOf(S.anim), LY = 36;
  for (const [from, to, ref, edge] of [[0, lead.in, S.ref.before, 0], [S.anim.duration - lead.out, S.anim.duration, S.ref.after, n]]) {
    if (to - from < 1e-6) continue;
    tctx.fillStyle = '#7fe0c01f'; tctx.fillRect(tlTX(from), 16, tlTX(to) - tlTX(from), H - 20);
    if (!ref) continue;
    tctx.strokeStyle = '#7fe0c0'; tctx.setLineDash([3, 3]);
    tctx.beginPath(); tctx.moveTo(tlTX(from), LY); tctx.lineTo(tlTX(to), LY); tctx.stroke(); tctx.setLineDash([]);
    tctx.fillStyle = '#7fe0c0'; tctx.beginPath(); tctx.arc(tlX(edge), LY, 5, 0, Math.PI * 2); tctx.fill();
  }
  // Keys (when looping, those set on the last frame are ignored: it repeats the first).
  const cur = frame();
  const KEY_Y = 36, BREATH_Y = 60;
  const diamond = (x, y, r) => { tctx.beginPath(); tctx.moveTo(x, y - r); tctx.lineTo(x + r * 6 / 7, y); tctx.lineTo(x, y + r); tctx.lineTo(x - r * 6 / 7, y); tctx.closePath(); };
  for (const k of S.anim.keys) {
    const f = tlDrag?.key === k ? tlDrag.to : frameOf(S.anim, k.t);
    if (S.anim.loop && f >= n && tlDrag?.key !== k) continue;
    if (f < va - 2 || f > vb + 2) continue;
    tctx.fillStyle = f === cur ? '#ffffff' : '#ffd44a';
    if (k.t > S.anim.duration + 1e-6) tctx.fillStyle = '#6d6a55';
    diamond(tlX(f), KEY_Y, 7); tctx.fill();
  }
  // Loop: ghost key (transparent) on the last frame, copy of the first.
  if (S.anim.loop) {
    const k0 = S.anim.keys[0];
    if (k0 && frameOf(S.anim, k0.t) === 0) {
      tctx.globalAlpha = 0.35; tctx.fillStyle = cur >= n ? '#ffffff' : '#ffd44a';
      diamond(tlX(n), KEY_Y, 7); tctx.fill();
      tctx.globalAlpha = 0.8; tctx.setLineDash([2, 2]); tctx.strokeStyle = '#ffd44a';
      diamond(tlX(n), KEY_Y, 7); tctx.stroke();
      tctx.setLineDash([]); tctx.globalAlpha = 1;
    }
  }
  // Breathing: breath curve and grey ghost keys (rest and peak of each inhale).
  const br = breathSettings(S.anim);
  if (br.on) {
    const D = S.anim.duration, w = tlW();
    tctx.strokeStyle = '#c8cce055';
    tctx.beginPath();
    for (let px = 0; px <= w; px += 2) {
      const y = BREATH_Y + 5 - breathValue(S.anim, tlFrameF(TL_M + px) / fps) * 11;
      px ? tctx.lineTo(TL_M + px, y) : tctx.moveTo(TL_M + px, y);
    }
    tctx.stroke();
    tctx.fillStyle = '#b8bccf';
    for (const [s0, d] of breathCycles(D, br.bpm).cycles) {
      tctx.globalAlpha = 0.3; diamond(tlTX(s0), BREATH_Y + 5, 4); tctx.fill();
      tctx.globalAlpha = 0.5; diamond(tlTX(s0 + 0.4 * d), BREATH_Y - 6, 5); tctx.fill();
    }
    tctx.globalAlpha = 0.3; diamond(tlTX(D), BREATH_Y + 5, 4); tctx.fill();
    tctx.globalAlpha = 1;
  }
  // Playhead.
  const px = tlTX(S.t);
  tctx.strokeStyle = '#ff5f6d'; tctx.lineWidth = 2;
  tctx.beginPath(); tctx.moveTo(px, 0); tctx.lineTo(px, H); tctx.stroke();
  tctx.lineWidth = 1;
  tctx.restore();
  // Scrollbar (zoomed view): position of the window in the whole animation.
  if (zoomed) {
    const y = H - SB_H - 1, w = tlW();
    tctx.fillStyle = '#ffffff12'; tctx.fillRect(TL_M, y, w, SB_H);
    tctx.fillStyle = tlDrag?.thumb ? '#a99fffcc' : '#8a7dff99';
    tctx.fillRect(TL_M + (va / n) * w, y, Math.max(8, ((vb - va) / n) * w), SB_H);
    const pf = (S.t * fps) / n;
    tctx.fillStyle = '#ff5f6d'; tctx.fillRect(TL_M + pf * w - 1, y, 2, SB_H);
  }
  if (S.live && !S.autoKey) { tctx.fillStyle = '#ff5f6d'; tctx.textAlign = 'left'; tctx.fillText('pose modifiée sans clé (K)', Math.min(px, W - 170) + 6, H - 10); }
}
const tlPos = e => { const r = tl.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
tl.addEventListener('contextmenu', e => e.preventDefault());
tl.addEventListener('pointerdown', e => {
  if (!S.anim) return;
  tl.setPointerCapture(e.pointerId);
  const { x, y } = tlPos(e);
  const [va, vb] = tlRange(), n = Math.max(1, frameCount(S.anim));
  // Middle or right button: drag the view.
  if (e.button === 1 || e.button === 2) { e.preventDefault(); tlDrag = { pan: true, x0: x, a0: va }; return; }
  // Scrollbar: grab the window, or jump into it.
  if (tlZoomed() && y >= tl.clientHeight - SB_H - 4) {
    const fx = ((x - TL_M) / tlW()) * n;
    if (fx < va || fx > vb) setTlView(fx - (vb - va) / 2, fx + (vb - va) / 2);
    tlDrag = { thumb: true, x0: x, a0: tlRange()[0] };
    return;
  }
  const key = y > 26 && y < 50 ? S.anim.keys.find(k => !isLoopEnd(k.t) && Math.abs(tlX(frameOf(S.anim, k.t)) - x) < 7) : null;
  if (key) { tlDrag = { key, from: frameOf(S.anim, key.t), to: frameOf(S.anim, key.t) }; setFrame(tlDrag.from); }
  else { tlDrag = { scrub: true }; S.playing = false; refreshPlay(); setFrame(tlFrame(x)); }
});
// While dragging a key or the playhead, the view scrolls near the edges.
function edgeScroll(x) {
  if (!tlZoomed()) return;
  const [a, b] = tlRange(), span = b - a;
  if (x < TL_M) panTl(-Math.max(0.5, span * 0.03));
  else if (x > TL_M + tlW()) panTl(Math.max(0.5, span * 0.03));
}
tl.addEventListener('pointermove', e => {
  if (!tlDrag) return;
  const { x } = tlPos(e);
  if (tlDrag.pan) { const [a, b] = tlRange(); setTlView(tlDrag.a0 - ((x - tlDrag.x0) / tlW()) * (b - a), tlDrag.a0 - ((x - tlDrag.x0) / tlW()) * (b - a) + (b - a)); return; }
  if (tlDrag.thumb) { const [a, b] = tlRange(), d = ((x - tlDrag.x0) / tlW()) * Math.max(1, frameCount(S.anim)); setTlView(tlDrag.a0 + d, tlDrag.a0 + d + (b - a)); return; }
  edgeScroll(x);
  const f = Math.max(0, Math.min(frameCount(S.anim), tlFrame(x)));
  if (tlDrag.scrub) setFrame(f, { follow: false });
  else { tlDrag.to = f; drawTimeline(); }
});
tl.addEventListener('pointerup', () => {
  const d = tlDrag; tlDrag = null;
  if (d?.key && d.to !== d.from) { moveKey(d.from, d.to); setFrame(d.to, { follow: false }); }
  drawTimeline();
});
tl.addEventListener('dblclick', e => {
  if (e.button !== 0) return;
  setFrame(tlFrame(tlPos(e).x));
  addKey();
});
tl.addEventListener('wheel', e => {
  if (!S.anim) return;
  e.preventDefault();
  const [a, b] = tlRange();
  const horiz = e.shiftKey ? e.deltaY || e.deltaX : e.deltaX;
  if (Math.abs(horiz) > 0 && (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY))) panTl((horiz / 400) * (b - a));
  else if (e.deltaY) zoomTl(Math.exp(e.deltaY * 0.0015), tlPos(e).x);
}, { passive: false });
$('zIn').onclick = () => zoomTl(1 / 1.6, tlX(S.t * S.anim.fps));
$('zOut').onclick = () => zoomTl(1.6, tlX(S.t * S.anim.fps));
$('zFit').onclick = () => setTlView(0, Infinity);

function syncTimelineUI() {
  const a = S.anim;
  const sel = $('fpsSel');
  if (!sel.options.length || ![...sel.options].some(o => Number(o.value) === a.fps)) {
    sel.innerHTML = '';
    for (const f of [...new Set([...FPS_CHOICES, a.fps])].sort((x, y) => x - y)) sel.add(new Option(f, f));
  }
  sel.value = a.fps;
  $('durInput').value = a.duration;
  $('loopBtn').classList.toggle('on', !!a.loop);
  $('interpSel').value = a.interpolation ?? 'smooth';
  $('upperChk').checked = !!a.upper && !a.loop; $('upperChk').disabled = !!a.loop;
  syncPropUI();
  syncBreathUI();
  $('frameTotal').textContent = frameCount(a);
  refreshZoomUI();
  $('animName').value = a.name;
  setFrame(Math.min(frame(), frameCount(a)));
}
// Object held in the hand; the panel edits the first one, others (from a file) are kept.
function syncPropUI() {
  const sel = $('propSel'), p = cleanProps(S.anim.props, S.anim.duration)[0];
  if (!sel.options.length) { sel.add(new Option(t('Aucun'), '')); for (const [id, d] of Object.entries(PROPS)) sel.add(new Option(t(d.label), id)); }
  sel.value = p?.id ?? '';
  $('propMore').hidden = !p;
  if (!p) return;
  $('propHand').value = p.hand; $('propFrom').value = round(p.from); $('propTo').value = round(p.to);
}
function editProp() {
  const id = $('propSel').value, rest = cleanProps(S.anim.props, S.anim.duration).slice(1), old = cleanProps(S.anim.props, S.anim.duration)[0];
  const next = !id ? [] : [old ? { ...old, id, hand: $('propHand').value, from: Number($('propFrom').value), to: Number($('propTo').value) } : { id, hand: 'right', from: 0, to: S.anim.duration }];
  setTimeline({ props: [...next, ...rest] });
}
function syncBreathUI() {
  const b = breathSettings(S.anim);
  $('breathChk').checked = b.on;
  $('breathInt').value = Math.round(b.intensity * 100);
  $('breathIntLabel').textContent = `${Math.round(b.intensity * 100)} %`;
  $('breathBpm').value = b.bpm;
  $('breathBpmLabel').textContent = b.bpm;
  $('breathBtn').classList.toggle('on', b.on);
  $('breathBtnInfo').textContent = b.on ? `· ${b.bpm}/min` : '';
  $('breathInfo').textContent = breathSummary();
}
// "3 breaths of 4.2 s": number of equal cycles closest to the targeted rhythm.
function breathSummary() {
  const b = breathSettings(S.anim);
  const { n, period } = breathCycles(S.anim.duration, b.bpm);
  const s = period.toFixed(1).replace('.', ',');
  const bpm = (n * 60 / S.anim.duration).toFixed(1).replace('.', ',').replace(/,0$/, '');
  return t('{n} respiration(s) de {s} s sur la durée (≈ {bpm}/min). Chaque cycle revient au repos : l’animation finit sur sa pose de départ.', { n, s, bpm });
}
function setBreath({ on, intensity, bpm } = {}) {
  pushUndo('timeline');
  const b = breathSettings(S.anim);
  if (on !== undefined) b.on = !!on;
  if (intensity !== undefined) b.intensity = Math.max(0, Math.min(2, Number(intensity)));
  if (bpm !== undefined) b.bpm = Math.max(4, Math.min(40, Math.round(Number(bpm))));
  S.anim.breath = b;
  syncBreathUI();
  changed();
  return b;
}
function setTimeline({ fps, duration, loop, interpolation, name, category, upper, props } = {}) {
  pushUndo('timeline');
  const a = S.anim;
  if (fps !== undefined) {
    a.fps = Math.max(1, Math.min(120, Math.round(fps)));
    // Keys stay at their instant; they are snapped to the new grid.
    const seen = new Map();
    for (const k of a.keys) { k.t = timeOf(a, frameOf(a, k.t)); seen.set(k.t, k); }
    a.keys = [...seen.values()];
    sortKeys(a);
  }
  if (duration !== undefined) a.duration = Math.max(0.2, Math.min(120, Number(duration)));
  if (loop !== undefined) a.loop = !!loop;
  if (interpolation !== undefined) a.interpolation = interpolation;
  if (name !== undefined) a.name = String(name).slice(0, 80);
  if (category !== undefined) a.category = category;
  if (upper !== undefined) a.upper = !!upper;
  if (props !== undefined) { const list = cleanProps(props, a.duration); if (list.length) a.props = list; else delete a.props; }
  syncTimelineUI();
  changed();
}

// ---- Playback ---------------------------------------------------------------------------
function refreshPlay() { $('tPlay').textContent = S.playing ? '⏸' : '▶'; }
function togglePlay(force) {
  stopChain();
  S.playing = force ?? !S.playing;
  if (S.playing) { if (S.live && S.autoKey) commit(); S.live = null; if (!S.anim.loop && S.t >= S.anim.duration) S.t = 0; }
  else setFrame(frame());
  refreshPlay();
  audioTick();
}

// ---- Reference sound -------------------------------------------------------------------
// Played during playback, synced to the playhead; its waveform is drawn behind the
// timeline. The path is kept in the project (anim.audio), the sound is never exported.
const PEAK_RATE = 200; // waveform values per second
const aud = { file: null, el: null, url: null, peaks: null, duration: 0, error: null };
// setAudio(): choose a file; setAudio(null): remove the sound.
async function setAudio(...args) {
  let file = args.length ? args[0] : await window.ae.open('audio');
  if (!args.length && !file) return null; // choice cancelled
  file = file || null;
  if (file === (S.anim.audio ?? null)) return audioState();
  pushUndo();
  if (file) S.anim.audio = file; else delete S.anim.audio;
  await syncAudio();
  changed();
  if (aud.error) throw new Error(aud.error);
  return audioState();
}
function clearAudio() {
  aud.el?.pause();
  if (aud.url) URL.revokeObjectURL(aud.url);
  Object.assign(aud, { file: null, el: null, url: null, peaks: null, duration: 0, error: null });
}
async function syncAudio() {
  const want = S.anim?.audio ?? null;
  if (want === aud.file) return;
  clearAudio();
  aud.file = want;
  if (want) {
    try {
      const buf = await window.ae.read(want);
      const data = await new OfflineAudioContext(1, 1, 44100).decodeAudioData(buf.slice(0));
      if (aud.file !== want) return;
      const per = Math.max(1, Math.round(data.sampleRate / PEAK_RATE));
      const peaks = new Float32Array(Math.ceil(data.length / per));
      for (let c = 0; c < data.numberOfChannels; c++) {
        const ch = data.getChannelData(c);
        for (let i = 0; i < ch.length; i++) { const v = Math.abs(ch[i]), j = (i / per) | 0; if (v > peaks[j]) peaks[j] = v; }
      }
      let max = 0; for (const v of peaks) if (v > max) max = v;
      if (max > 0) for (let i = 0; i < peaks.length; i++) peaks[i] /= max;
      aud.url = URL.createObjectURL(new Blob([buf]));
      aud.el = new Audio(aud.url);
      aud.el.preload = 'auto';
      aud.el.volume = $('audioVol').value / 100;
      aud.peaks = peaks; aud.duration = data.duration;
    } catch (e) {
      aud.error = t('Son illisible ou introuvable : {error}', { error: e.message });
      toast(aud.error, 5000);
    }
  }
  refreshAudioUI();
  drawTimeline();
}
function refreshAudioUI() {
  const name = aud.file ? aud.file.split(/[\\/]/).pop() : '';
  $('audioBtn').classList.toggle('on', !!aud.el);
  $('audioBtnInfo').textContent = name ? `· ${name.length > 18 ? `${name.slice(0, 16)}…` : name}` : '';
  $('audioClear').disabled = !aud.file;
  $('audioInfo').textContent = !aud.file
    ? t('Aucun son. Le son sert de repère pendant la lecture et sa forme d’onde s’affiche derrière la frise ; il n’est pas exporté.')
    : aud.error ?? t('{name} ({s} s). Joué pendant la lecture, non exporté.', { name, s: aud.duration.toFixed(1).replace('.', ',') });
}
// Called at each frame: the sound follows the playhead (loop restart, jump, pause).
function audioTick() {
  const el = aud.el;
  if (!el) return;
  const want = S.playing && S.t < aud.duration - 0.02;
  if (!want) { if (!el.paused) el.pause(); return; }
  if (el.paused) { el.currentTime = S.t; el.play().catch(() => {}); }
  else if (Math.abs(el.currentTime - S.t) > 0.08) el.currentTime = S.t;
}
function drawWave(W, H) {
  if (!aud.peaks) return;
  const fps = S.anim.fps, w = tlW(), top = 15, mid = (top + H) / 2, amp = (H - top - 2) / 2;
  tctx.fillStyle = '#57c7ff38';
  for (let px = 0; px < w; px++) {
    const t0 = tlFrameF(TL_M + px) / fps, t1 = tlFrameF(TL_M + px + 1) / fps;
    if (t0 >= aud.duration || t0 > S.anim.duration) break;
    const i0 = Math.floor(t0 * PEAK_RATE), i1 = Math.min(aud.peaks.length, Math.max(i0 + 1, Math.ceil(t1 * PEAK_RATE)));
    let m = 0;
    for (let i = i0; i < i1; i++) if (aud.peaks[i] > m) m = aud.peaks[i];
    const h = Math.max(1, m * amp);
    tctx.fillRect(TL_M + px, mid - h, 1, 2 * h);
  }
}
const audioState = () => (aud.file ? { file: aud.file, duration: round(aud.duration, 2), error: aud.error, playing: !!aud.el && !aud.el.paused, position: aud.el ? round(aud.el.currentTime, 2) : null } : null);

// ---- Files --------------------------------------------------------------------------
function setDirty(d) {
  S.dirty = d;
  $('dirty').hidden = !d;
  window.ae.dirty(d, `${S.anim?.name ?? ''}${d ? ' •' : ''} — ${t('Studio d’animation')}`).catch(() => {});
}
function projectJson() { return JSON.stringify({ ...S.anim, rig: S.rig.rest }, null, 1); }
async function saveProject(file = S.file) {
  if (!file) file = await window.ae.saveAs('project', `${S.anim.name}.codieanim`);
  if (!file) return null;
  S.file = file;
  // The animation follows into the library; if it was created from the Alive mode, it
  // also takes the requested place.
  let place = null, error = null;
  try { place = await toLibrary(); } catch (e) { error = e; }
  await window.ae.write(file, projectJson());
  setDirty(false);
  toast(error ? t('Projet enregistré, mais pas ajouté à la bibliothèque : {error}', { error: error.message }) : place ? t('Enregistré, ajouté à la bibliothèque et placé dans le mode Vivant.') : t('Projet enregistré et bibliothèque à jour.'), 3600);
  return file;
}
async function openProject(file) {
  if (!file) file = await window.ae.open('project');
  if (!file) return null;
  const data = JSON.parse(await window.ae.readText(file));
  if (data.format !== 'codie-anim') throw new Error('ce fichier n’est pas un projet d’animation');
  pushUndo();
  const savedRig = data.rig ? new Rig(data.rig) : null;
  delete data.rig;
  if (savedRig) retarget(data, savedRig, S.rig);
  S.anim = data;
  S.file = file;
  S.live = null;
  S.t = 0;
  afterAnimSwap();
  setDirty(false);
  return file;
}
function newProject(opts) {
  pushUndo();
  const cameras = S.anim?.cameras;
  S.anim = makeNew(opts);
  if (cameras) S.anim.cameras = cameras; // the camera angles stay
  S.file = null; S.live = null; S.t = 0;
  afterAnimSwap();
  setDirty(false);
}

async function toLibrary({ name = S.anim.name, category } = {}) {
  const r = await window.ae.toLibrary(name, buildVrma(S.anim, S.rig), { category, label: name, id: S.anim.library, project: S.file });
  S.anim.library = r.id;
  await refreshLibrary();
  const place = S.anim.place;
  delete S.anim.place;
  const placed = place ? alive.put(`lib:${r.id}`, place) : false;
  refreshLinkUI();
  return placed;
}

// ---- Sequencing ----------------------------------------------------------------------
// S.anim.refs = { start: { id, at }, end: { id } }: what the character does before
// and after. id: "stance:<pose of the Alive mode>" or an animation;
// at: instant of that animation (0..1), 1 = its end.
const store = new TakeStore({ model: () => S, read: f => window.ae.read(f) });
const alive = new AliveUI({
  store, model: () => S, toast,
  create: infos => createLinked(infos),
  edit: item => editItem(item).catch(e => toast(t('Erreur : {error}', { error: e.message }), 5000)),
});
// Opens a library animation: its project if there is one, otherwise the .vrma turned
// back into keys. Saving then updates that same animation. false: the user stayed.
async function editItem(item, { ask = true, play = false } = {}) {
  await setSpace('anim');
  if (ask && !await mayLeave()) return false;
  togglePlay(false);
  if (item.project) await openProject(item.project);
  else await importAnimation(item.file, { library: false, ...(item.pack && { fps: 30 }) }); // packs: at their own rate
  S.anim.name = item.label;
  if (/\.vrma$/i.test(item.id)) S.anim.library = item.id;
  afterAnimSwap();
  setDirty(false);
  setFrame(0);
  renderPicker();
  if (play) togglePlay(true);
  return true;
}
// Unsaved changes: save, drop or stay.
let leaving = null;
function mayLeave() {
  if (S.live && S.autoKey) commit();
  if (!S.dirty) return Promise.resolve(true);
  leaving?.(false);
  $('leaveText').textContent = t('« {name} » a des modifications non enregistrées.', { name: S.anim.name });
  $('leaveModal').hidden = false;
  return new Promise(done => { leaving = v => { leaving = null; $('leaveModal').hidden = true; done(v); }; });
}
$('leaveCancel').onclick = () => leaving?.(false);
$('leaveDrop').onclick = () => leaving?.(true);
$('leaveSave').onclick = async () => { let ok = null; try { ok = await saveProject(); } catch (e) { toast(t('Erreur : {error}', { error: e.message }), 5000); } leaving?.(!!ok); };

// Library in the title bar: choose the animation to edit.
const picker = { open: new Set([t('Mes animations')]), shown: null };
const openItem = () => S.anim?.library ?? null;
function renderPicker() {
  const q = $('pickSearch').value.trim().toLowerCase(), now = openItem(), groups = store.groups();
  // The group of the open animation unfolds when the animation changes.
  if (now !== picker.shown) { picker.shown = now; const g = groups.find(([, l]) => l.some(a => a.id === now)); if (g) picker.open.add(g[0]); }
  foldList($('pickList'), groups.map(([g, list]) => [g, list.filter(a => !q || a.label.toLowerCase().includes(q)).map(a => {
    const row = document.createElement('div');
    row.className = `item${a.id === now ? ' on' : ''}`; row.textContent = row.title = a.label; row.translate = false;
    row.onclick = () => pick(a);
    return row;
  })]), picker.open, !!q);
  $('pickEmpty').hidden = groups.length > 0;
  $('pickPrev').disabled = $('pickNext').disabled = !groups.length;
}
const pick = a => editItem(a, { play: true }).then(ok => { if (ok) $('pickList').querySelector('.on')?.scrollIntoView({ block: 'nearest' }); }).catch(e => toast(t('Erreur : {error}', { error: e.message }), 5000));
function pickNext(step) {
  const list = store.groups().flatMap(([, l]) => l), i = list.findIndex(a => a.id === openItem());
  if (list.length) pick(list[i < 0 ? (step > 0 ? 0 : list.length - 1) : (i + step + list.length) % list.length]);
}
$('pickSearch').oninput = () => renderPicker();
$('pickPrev').onclick = () => pickNext(-1);
$('pickNext').onclick = () => pickNext(1);
const animTake = (breath = true) => {
  const lead = leadOf(S.anim);
  return { duration: S.anim.duration, loops: !!S.anim.loop, leadIn: lead.in, leadOut: lead.out, upper: !!S.anim.upper, props: cleanProps(S.anim.props, S.anim.duration), poseAt: x => { const p = fkAt(S.anim, S.rig, Math.min(x, S.anim.duration)); return breath ? { ...p, fk: withBreath(S.anim, p.fk, x, S.rig.order) } : p; } };
};
const refTake = async ref => {
  if (!ref?.id) return null;
  if (!ref.id.startsWith('stance:')) return store.load(ref.id);
  const s = alive.loop(ref.id.slice(7));
  if (!s) throw new Error(t('cette pose n’existe plus'));
  return store.stance(s);
};
const refMoment = (ref, take) => (ref.id.startsWith('stance:') || ref.id.startsWith('pose:') ? 0 : take.duration * (ref.at ?? 1));
let refToken = 0;
async function resolveRefs() {
  const token = ++refToken, refs = S.anim?.refs ?? {}, out = { before: null, after: null };
  if (!S.rig || !S.anim) return;
  for (const [k, ref] of [['before', refs.start], ['after', refs.end]]) {
    try {
      const take = await refTake(ref);
      if (take) out[k] = k === 'before' ? { ...moment(take, refMoment(ref, take)), take } : { ...take.poseAt(0), take };
    } catch (e) { if (token === refToken) toast(t('Enchaînement : {error}', { error: e.message }), 4000); }
  }
  if (token !== refToken) return;
  S.ref = out;
  // Neighbouring poses, to set the speed at the first and last keys.
  const edge = p => p && { body: S.anim.mode === 'ik' ? S.rig.ikFromFk(p.fk) : p.fk, fingers: p.fingers, expr: p.expr ?? {} };
  if (out.before || out.after) S.anim.edges = { in: edge(out.before?.pose), out: edge(out.after) }; else delete S.anim.edges;
  invalidate(); refreshLinkUI(); drawTimeline();
}
function setRefs({ start, end } = {}) {
  pushUndo('refs');
  const r = S.anim.refs = { ...S.anim.refs };
  if (start !== undefined) r.start = start?.id ? start : null;
  if (end !== undefined) r.end = end?.id ? end : null;
  if (r.start || r.end) S.anim.loop = false; // a loop has neither start nor arrival
  syncTimelineUI(); changed();
  return resolveRefs();
}
const LEAD = 5; // frames added by "Free"
function setLead(side, free) {
  const n = frameCount(S.anim), lead = leadOf(S.anim), has = side === 'in' ? lead.in > 0 : lead.out > 0;
  if (S.anim.loop) { setTimeline({ loop: false }); if (!free) return; }
  if (free === has && !S.anim.loop) return;
  if (!free) { setFrame(side === 'in' ? 0 : n); addKey(); return; }
  pushUndo();
  if (side === 'in') for (const k of S.anim.keys) k.t = timeOf(S.anim, frameOf(S.anim, k.t) + LEAD);
  S.anim.duration = Math.round((S.anim.duration + LEAD / S.anim.fps) * 1e4) / 1e4;
  syncTimelineUI(); changed();
}
function refreshLinkUI() {
  if (!S.anim || !alive.alive) return;
  const refs = S.anim.refs ?? {}, lead = leadOf(S.anim), sec = v => v.toFixed(2).replace('.', ',');
  const fill = (sel, ref, none) => {
    const groups = [[t('Poses de base'), alive.loops.map(s => [`stance:${s.id}`, s.name])], ...store.groups().map(([g, list]) => [g, list.filter(a => a.id !== S.anim.library).map(a => [`lib:${a.id}`, a.label])]), [t('Mouvements intégrés'), store.builtin.map(a => [`builtin:${a.id}`, t(a.label)])]];
    sel.replaceChildren(new Option(none, ''), ...groups.filter(g => g[1].length).map(([label, list]) => { const g = document.createElement('optgroup'); g.label = label; g.append(...list.map(([v, l]) => new Option(l, v))); return g; }));
    sel.value = ref?.id ?? '';
  };
  fill($('refStart'), refs.start, t('rien de précis'));
  fill($('refEnd'), refs.end, t('rien de précis'));
  $('refAtRow').hidden = !refs.start || refs.start.id.startsWith('stance:');
  $('refAt').value = refs.start?.at ?? 1;
  for (const [id, v, free, fixed] of [['leadIn', lead.in, 'Entrée libre : {s} s pour rejoindre la première clé', 'Entrée fixe : clé à l’image 0'], ['leadOut', lead.out, 'Sortie libre : {s} s pour rejoindre la suite', 'Sortie fixe : clé à la dernière image']]) {
    const box = $(id), [label, btn] = box.children;
    box.classList.toggle('free', v > 0);
    label.textContent = S.anim.loop ? t(id === 'leadIn' ? 'Entrée : sans objet en boucle' : 'Sortie : sans objet en boucle') : v > 0 ? t(free, { s: sec(v) }) : t(fixed);
    btn.textContent = v > 0 ? t('Fixer') : t('Libérer');
    btn.title = v > 0 ? t('Ajoute une clé avec la pose affichée à cette extrémité') : t('Ajoute {n} images sans clé : le personnage part de sa pose du moment', { n: LEAD });
    btn.onclick = () => setLead(id === 'leadIn' ? 'in' : 'out', !(v > 0));
  }
  $('chainBtn').textContent = S.chain ? t('⏹ Arrêter') : t('▶ Tester l’enchaînement');
  const p = S.anim.place, at = p && alive.loop(p.stance);
  $('placeInfo').hidden = !at;
  if (at) $('placeInfo').textContent = t('À l’enregistrement, elle sera placée dans le mode Vivant ({where}).', { where: p.to ? `${at.name} → ${alive.name(p.to)}` : at.name });
}
// Test: end of what precedes, animation, then arrival, as on screen.
function startChain() {
  if (S.live && S.autoKey) commit();
  setFrame(0);
  S.playing = false; refreshPlay();
  const refs = S.anim.refs ?? {}, before = S.ref.before, player = new PosePlayer(S.rig), main = animTake();
  S.chain = { player, stage: 'main', hold: 0 };
  if (before) {
    const at = refMoment(refs.start, before.take);
    player.play({ duration: 0.9, loops: false, leadIn: 0, leadOut: 0, auto: true, poseAt: x => before.take.poseAt(at ? Math.max(0, at - 0.9 + x) : x) });
    S.chain.stage = 'before';
  } else player.play(main);
  S.chain.main = main;
  select(null); refreshLinkUI();
}
function stopChain() {
  if (!S.chain) return;
  S.chain = null; S.capPreview = null; S.poseDirty = true;
  refreshLinkUI();
}
function chainTick(dt) {
  const c = S.chain, end = c.player.update(dt), after = S.ref.after?.take;
  if (c.stage === 'before' && end) { c.stage = 'main'; c.player.play(c.main, { blend: 0.4 }); }
  else if (c.stage === 'main' && end) { c.stage = 'after'; if (after) c.player.play(after, { blend: c.player.tail, loop: true }); }
  else if (c.stage === 'after' && (c.hold += dt) > (after ? 2 : 0.6)) { stopChain(); setFrame(0); return; }
  if (c.stage === 'main') { S.t = Math.min(S.anim.duration, c.player.t); $('frameInput').value = frame(); }
  drawTimeline();
  showPose(c.player.pose);
}
const showPose = p => { if (p) { S.capPreview = { body: p.fk, fingers: p.fingers, expr: p.expr }; S.poseDirty = true; } };

// New animation requested by the Alive mode, already linked to its poses.
async function createLinked({ start, end, name, place, duration = 2, loop = false }) {
  setSpace('anim');
  const from = await refTake({ id: start }), to = end ? await refTake({ id: end }) : from;
  pushUndo();
  const cameras = S.anim?.cameras, a = makeNew({ duration: loop ? 4 : duration });
  const key = (f, p) => ({ t: timeOf(a, f), body: a.mode === 'ik' ? S.rig.ikFromFk(p.fk) : p.fk, fingers: p.fingers, expr: {}, handMeta: { left: defaultHand(), right: defaultHand() } });
  const n = frameCount(a), p0 = from.poseAt(0);
  a.keys = loop ? [key(0, p0)] : end && end !== start ? [1 / 3, 2 / 3].map(x => key(Math.round(n * x), autoMove(S.rig, from, to, 1).poseAt(x))) : [key(LEAD, p0), key(n - LEAD, p0)];
  Object.assign(a, { name, loop, place, category: 'gesture', refs: loop ? {} : { start: { id: start }, end: end ? { id: end } : null } });
  if (loop) a.breath = { on: true, intensity: 1, bpm: 14 };
  if (cameras) a.cameras = cameras;
  S.anim = a; S.file = null; S.live = null; S.t = 0;
  await resolveRefs();
  afterAnimSwap();
  setFrame(frameOf(a, a.keys[0].t));
}
async function refreshLibrary() { store.setLibrary(await window.ae.library()); alive.render(); renderPicker(); refreshLinkUI(); }
async function setSpace(space) {
  if (S.space === space) return;
  stopChain();
  togglePlay(false);
  if (S.live && S.autoKey) commit();
  S.space = document.body.dataset.space = space;
  for (const b of $('spaceSeg').children) b.classList.toggle('on', b.dataset.space === space);
  select(null);
  S.capPreview = null; $('capLive').checked = false; S.poseDirty = true;
  if (space === 'alive') { await alive.reset(); return; }
  resolveRefs();
  syncTimelineUI();
}

// .vrma / .fbx / .vmd import: sampled on the grid, one key per frame.
async function importAnimation(file, { reduce = 1.5, library = true, fps = S.anim.fps } = {}) {
  if (!file) file = await window.ae.open('animation');
  if (!file) return null;
  if (library) { await window.ae.importLibrary(file); await refreshLibrary(); }
  // In Alive mode, the animation only joins the library, as is.
  if (S.space === 'alive') { toast(t('Ajoutée à la bibliothèque : glisse-la où tu veux.')); return { library: true }; }
  const buf = await window.ae.read(file);
  const clip = await loadExternalClip(file, buf, S.vrm);
  // At rest only once, before reading (see clipTake); LoopOnce: the last frame is
  // really the end, not a return to the first.
  S.vrm.humanoid.resetNormalizedPose(); S.vrm.expressionManager?.resetValues();
  const mixer = new THREE.AnimationMixer(S.vrm.scene);
  const action = mixer.clipAction(clip);
  action.setLoop(THREE.LoopOnce, 1); action.clampWhenFinished = true;
  action.play();
  pushUndo();
  const mode = S.anim.mode;
  const anim = { ...makeNew({ fps, duration: Math.max(0.2, +clip.duration.toFixed(3)), mode: 'fk' }), name: file.split(/[\\/]/).pop().replace(/\.\w+$/, ''), keys: [] };
  anim.loop = clip.userData?.loop ?? true;
  if (clip.userData?.upper) anim.upper = true;
  if (clip.userData?.props) anim.props = clip.userData.props;
  // The reference sound, the background and the camera angles stay (music of a dance…).
  for (const k of ['audio', 'backdrop', 'cameras']) if (S.anim[k]) anim[k] = S.anim[k];
  const n = Math.round(clip.duration * fps);
  const em = S.vrm.expressionManager;
  for (let f = 0; f <= n; f++) {
    mixer.setTime(Math.min(clip.duration, f / fps));
    const { fk, fingers } = S.rig.readFromVRM(S.vrm);
    const expr = {};
    if (em) for (const e of EXPRESSIONS) { const x = em.getExpression(e); if (x && x.weight > 1e-3) expr[e] = +x.weight.toFixed(3); }
    anim.keys.push({ t: f / fps, body: fk, fingers, expr });
  }
  action.stop();
  mixer.uncacheRoot(S.vrm.scene);
  if (mode === 'ik') convertMode(anim, S.rig, 'ik');
  const removed = reduce > 0 ? reduceKeys(anim, S.rig, reduce) : 0;
  S.anim = anim;
  S.file = null; S.live = null; S.t = 0;
  afterAnimSwap();
  toast(t('Importé : {keys} clés ({removed} retirées par la simplification).', { keys: anim.keys.length, removed }), 4000);
  return { keys: anim.keys.length, removed, duration: anim.duration };
}

async function exportVrma(file) {
  const bytes = buildVrma(S.anim, S.rig);
  if (!file) file = await window.ae.saveAs('vrma', `${S.anim.name}.vrma`);
  if (!file) return null;
  await window.ae.write(file, bytes);
  toast(t('Exporté : {file}', { file }));
  return { file, bytes: bytes.byteLength };
}
async function sendToLibrary(name = S.anim.name, category = 'gesture') {
  S.anim.category = category;
  await toLibrary({ name, category });
  toast('Animation ajoutée au fond d’écran (rechargement automatique).');
  return { id: S.anim.library };
}

// ---- Video capture -----------------------------------------------------------------------
const cap = { det: null, ready: null, src: null, stream: null, busy: false, lastTime: -1, image: false };
async function detector() {
  if (cap.det) return cap.det;
  cap.ready ??= (async () => {
    setCapInfo('Chargement du détecteur de pose…');
    const d = new PoseDetector();
    await d.init(new URL('/node_modules/@mediapipe/tasks-vision/wasm', location.href).href, new Uint8Array(await window.ae.poseModel()));
    cap.det = d;
    setCapInfo('Détecteur prêt.');
    return d;
  })();
  return cap.ready;
}
function setCapInfo(t) { $('capInfo').textContent = t; }
function stopCapture() {
  cap.stream?.getTracks().forEach(t => t.stop());
  if (cap.stream) backdropWebcam(null);
  cap.stream = null;
  const v = $('capVideo');
  v.pause(); v.srcObject = null; v.removeAttribute('src');
  S.capPreview = null;
}
async function startWebcam() {
  stopCapture();
  await detector();
  cap.stream = await navigator.mediaDevices.getUserMedia({ video: { width: 1280, height: 720 } });
  const v = $('capVideo');
  v.srcObject = cap.stream; v.hidden = false; $('capImage').hidden = true;
  await v.play();
  cap.src = 'webcam'; cap.image = false;
  $('capEmpty').hidden = true; $('capSeek').hidden = true; $('capSeq').hidden = true;
  $('capMirror').checked = true;
  refreshCapMirror();
  backdropWebcam(cap.stream);
}
async function openMedia(file) {
  if (!file) file = await window.ae.open('media');
  if (!file) return null;
  stopCapture();
  await detector();
  const url = await window.ae.mediaUrl(file);
  cap.src = file;
  $('capEmpty').hidden = true;
  if (file !== S.anim.backdrop?.file) setBackdrop({ file, offset: 0 });
  if (/\.(png|jpe?g|webp)$/i.test(file)) {
    const img = $('capImage');
    img.src = url; await img.decode();
    img.hidden = false; $('capVideo').hidden = true; $('capSeek').hidden = true; $('capSeq').hidden = true;
    cap.image = true;
    const r = await cap.det.detectImage(img);
    drawCap(r, img.naturalWidth, img.naturalHeight);
    return r;
  }
  const v = $('capVideo');
  v.src = url; v.hidden = false; $('capImage').hidden = true;
  await new Promise((res, rej) => { v.onloadeddata = res; v.onerror = () => rej(new Error('vidéo illisible')); });
  cap.image = false;
  $('capSeek').hidden = false; $('capSeq').hidden = false;
  $('capMirror').checked = false;
  refreshCapMirror();
  return true;
}
function refreshCapMirror() {
  document.querySelector('.video-wrap').classList.toggle('mirror', $('capMirror').checked && cap.src === 'webcam');
  $('backdrop').classList.toggle('mirror', $('capMirror').checked);
}
function drawCap(r, w, h) {
  const c = $('capCanvas');
  c.width = w; c.height = h;
  drawLandmarks(c.getContext('2d'), r?.image, w, h);
  if (!r) setCapInfo('Aucune personne détectée.');
}
function capParts() { return [...document.querySelectorAll('#capParts input:checked')].map(i => i.dataset.part); }
// prev: FK pose of the previous frame (sequence); the closest left / right
// interpretation is then kept, to avoid flips.
function captureFk(world, prev = null) {
  const base = S.anim.mode === 'ik' ? S.rig.solve(currentPose().body) : currentPose().body;
  const opts = { parts: capParts(), mirror: $('capMirror').checked };
  const a = poseFromLandmarks(S.rig, base, world, opts);
  if (!prev) return a;
  let best = a, bestD = poseDistance(S.rig, a, prev);
  for (const v of [{ swapSides: true }, { flipDepth: true }, { swapSides: true, flipDepth: true }]) {
    const c = poseFromLandmarks(S.rig, base, world, { ...opts, ...v });
    const d = poseDistance(S.rig, c, prev);
    if (d < bestD) { best = c; bestD = d; }
  }
  return best;
}
async function capTick() {
  const v = $('capVideo');
  if (!cap.det || cap.busy || cap.image || !cap.src || v.readyState < 2) return;
  if (v.currentTime === cap.lastTime && cap.src !== 'webcam') return;
  cap.busy = true;
  try {
    cap.lastTime = v.currentTime;
    const r = await cap.det.detectVideo(v);
    drawCap(r, v.videoWidth, v.videoHeight);
    if (r) setCapInfo('Pose détectée. « Capturer la pose » l’enregistre dans la clé de l’image courante.');
    if ($('capLive').checked && r) { S.capPreview = { body: captureFk(cap.det.averaged(3), S.capPreview?.body ?? null), fingers: currentPose().fingers, expr: currentPose().expr }; S.poseDirty = true; }
    if (!$('capSeek').hidden && v.duration) $('capSeek').value = Math.round((v.currentTime / v.duration) * 1000);
  } finally { cap.busy = false; }
}
async function capturePose(world = cap.det?.averaged(5)) {
  if (!world) throw new Error('aucune pose détectée');
  pushUndo();
  ensureLive();
  const fk = captureFk(world);
  setFk(fk);
  S.capPreview = null; $('capLive').checked = false;
  commit(true);
  toast(t('Pose capturée à l’image {frame}.', { frame: frame() }));
}
async function captureSequence() {
  const v = $('capVideo');
  if (!v.duration) return;
  pushUndo();
  const fps = S.anim.fps, start = v.currentTime;
  // The background follows the sequence: frame 0 = start instant of the capture.
  if (bd.kind === 'video' && cap.src === S.anim.backdrop?.file) setBackdrop({ offset: Math.round(start * 1000) / 1000 });
  const n = Math.min(frameCount(S.anim), Math.floor((v.duration - start) * fps));
  v.pause();
  let prev = null;
  for (let f = 0; f <= n; f++) {
    v.currentTime = start + f / fps;
    await new Promise(r => v.addEventListener('seeked', r, { once: true }));
    const r = await cap.det.detectVideo(v);
    drawCap(r, v.videoWidth, v.videoHeight);
    if (!r) continue;
    S.t = timeOf(S.anim, f); S.live = null;
    ensureLive();
    prev = captureFk(cap.det.averaged(2), prev);
    setFk(prev);
    upsertKey(S.t, S.live); S.live = null;
    setCapInfo(t('Séquence : image {f} / {n}', { f, n }));
  }
  // A capture does not loop: otherwise the end jumps back to the beginning.
  S.anim.loop = false;
  syncTimelineUI();
  setFrame(0);
  changed();
  toast('Séquence capturée (boucle désactivée). « Lisser » puis « Simplifier… » nettoient le résultat.', 5000);
}

function buildCaptureUI() {
  const parts = $('capParts');
  for (const [k, label] of Object.entries(PARTS)) {
    const l = document.createElement('label');
    l.className = 'check';
    l.innerHTML = `<input type="checkbox" data-part="${k}" ${k === 'hands' ? '' : 'checked'}> ${label}`;
    parts.appendChild(l);
  }
  for (const b of $('srcSeg').children) b.onclick = () => (b.dataset.src === 'webcam' ? startWebcam() : openMedia()).catch(e => toast(t('Capture : {error}', { error: e.message }), 4000));
  $('capMirror').onchange = refreshCapMirror;
  $('capLive').onchange = () => { if (!$('capLive').checked) { S.capPreview = null; S.poseDirty = true; } };
  $('capPose').onclick = () => capturePose().catch(e => toast(t('Capture : {error}', { error: e.message })));
  $('capSeq').onclick = () => captureSequence().catch(e => toast(t('Capture : {error}', { error: e.message })));
  $('capSeek').oninput = () => { const v = $('capVideo'); if (v.duration) v.currentTime = ($('capSeek').value / 1000) * v.duration; };
}

// ---- Camera ----------------------------------------------------------------------------------
let modelHeight = 1.6;
function frameCamera() {
  const head = S.rig.rest.head ?? [0, 1.5, 0];
  modelHeight = head[1] / 0.88;
  setView('three');
}
function setView(v) {
  const h = modelHeight, d = h * 2.3, y = h * 0.55;
  if ((v === 'hand_left' || v === 'hand_right') && S.pose) {
    // Close-up on a hand, seen from the front and slightly from above.
    const side = v === 'hand_left' ? 'left' : 'right';
    const p = S.pose.w.pos[`${side}MiddleProximal`] ?? S.pose.w.pos[`${side}Hand`];
    orbit.target.copy(p);
    camera.position.copy(p).add(new THREE.Vector3(side === 'left' ? 0.12 : -0.12, 0.14, 0.42));
    orbit.update();
    return;
  }
  orbit.target.set(0, y, 0);
  const P = { front: [0, y, d], back: [0, y, -d], side: [d, y, 0], top: [0, y + d, 0.001], three: [d * 0.62, y + 0.15, d * 0.78], hands: [0, h * 0.75, h * 1.2] }[v] ?? [0, y, d];
  camera.position.set(...P);
  orbit.update();
  for (const b of $('viewSeg').children) b.classList.toggle('on', b.dataset.view === v);
}

// ---- Camera angles --------------------------------------------------------------------------
// Lock: the mouse no longer rotates nor moves the view. Nine angle slots (keys 1 to 9,
// Ctrl + digit to save), kept in the project (anim.cameras) and taken up by "New" and
// import.
let camLocked = false;
function setCamLock(on) {
  camLocked = !!on;
  orbit.enabled = !camLocked && !S.dragging;
  $('camLock').classList.toggle('on', camLocked);
  $('camLock').textContent = camLocked ? '🔒' : '🔓';
}
function saveCam(n) {
  const r4 = v => Math.round(v * 1e4) / 1e4;
  (S.anim.cameras ??= {})[n] = { p: camera.position.toArray().map(r4), t: orbit.target.toArray().map(r4) };
  S.camSlot = n;
  setDirty(true);
  refreshCamUI();
  toast(t('Angle {n} enregistré.', { n }));
}
function recallCam(n) {
  const c = S.anim.cameras?.[n];
  if (!c) return saveCam(n);
  camera.position.fromArray(c.p); orbit.target.fromArray(c.t);
  orbit.update();
  S.camSlot = n;
  for (const b of $('viewSeg').children) b.classList.remove('on');
  refreshCamUI();
}
function buildCamUI() {
  const box = $('camSlots');
  for (let n = 1; n <= 9; n++) {
    const b = document.createElement('button');
    b.textContent = n; b.dataset.slot = n;
    b.onclick = e => (e.ctrlKey || e.metaKey ? saveCam(n) : recallCam(n));
    b.oncontextmenu = e => { e.preventDefault(); saveCam(n); };
    box.appendChild(b);
  }
  $('camLock').onclick = () => setCamLock(!camLocked);
  orbit.addEventListener('start', () => { if (S.camSlot) { S.camSlot = null; refreshCamUI(); } });
}
function refreshCamUI() {
  for (const b of $('camSlots').children) {
    const n = Number(b.dataset.slot), saved = !!S.anim?.cameras?.[n];
    b.classList.toggle('saved', saved);
    b.classList.toggle('cur', S.camSlot === n);
    b.title = saved ? t('Angle {n} : clic pour y revenir, Ctrl+clic ou clic droit pour le remplacer.', { n }) : t('Emplacement {n} libre : clic pour y enregistrer l’angle actuel.', { n });
  }
}

// ---- View background -----------------------------------------------------------------------------
// The video or image imported in the Capture tab, displayed behind the character. A
// video follows the timeline: instant = playhead + start.
// Settings and file kept in the project (anim.backdrop); the webcam is shown live.
const bd = { file: undefined, kind: null, stream: null, error: null }; // kind: video | image | webcam
const bdSettings = () => ({ on: true, opacity: 0.6, offset: 0, ...(S.anim?.backdrop ?? {}) });
function setBackdrop(patch) {
  S.anim.backdrop = { ...bdSettings(), ...patch };
  setDirty(true);
  return syncBackdrop();
}
async function syncBackdrop() {
  const v = $('bdVideo'), img = $('bdImage');
  const want = S.anim?.backdrop?.file ?? null;
  if (!bd.stream && want !== bd.file) {
    bd.file = want; bd.kind = null; bd.error = null;
    v.pause(); v.srcObject = null; v.removeAttribute('src'); img.removeAttribute('src');
    if (want) {
      try {
        const url = await window.ae.mediaUrl(want);
        if (/\.(png|jpe?g|webp)$/i.test(want)) { img.src = url; await img.decode(); }
        else {
          v.src = url;
          await new Promise((res, rej) => { v.onloadeddata = res; v.onerror = () => rej(new Error(t('vidéo illisible'))); });
        }
        if (bd.file === want) bd.kind = /\.(png|jpe?g|webp)$/i.test(want) ? 'image' : 'video';
      } catch (e) { bd.error = e.message; }
    }
  }
  const s = bdSettings(), show = s.on && !!bd.kind;
  $('backdrop').hidden = !show;
  v.hidden = bd.kind === 'image'; img.hidden = bd.kind !== 'image';
  $('backdrop').style.opacity = s.opacity;
  $('backdrop').classList.toggle('mirror', $('capMirror').checked);
  renderer.setClearAlpha(show ? 0 : 1);
  refreshBackdropUI();
}
function backdropWebcam(stream) {
  const v = $('bdVideo');
  bd.stream = stream;
  if (stream) { v.removeAttribute('src'); v.srcObject = stream; v.play().catch(() => {}); bd.kind = 'webcam'; bd.file = undefined; }
  else if (bd.kind === 'webcam') { v.srcObject = null; bd.kind = null; }
  syncBackdrop();
}
function refreshBackdropUI() {
  const s = bdSettings();
  $('bdOn').checked = s.on;
  $('bdOpacity').value = Math.round(s.opacity * 100);
  $('bdOpacityLabel').textContent = Math.round(s.opacity * 100);
  if (document.activeElement !== $('bdOffset')) $('bdOffset').value = s.offset;
  document.querySelector('.bd-opts').classList.toggle('off', !s.on || !bd.kind);
  $('bdOffset').closest('label').hidden = bd.kind !== 'video';
}
// At each frame: the background video shows the instant of the playhead.
function backdropTick() {
  if (bd.kind !== 'video' || $('backdrop').hidden) return;
  const v = $('bdVideo');
  if (!v.duration) return;
  const want = Math.max(0, Math.min(v.duration - 0.01, S.t + bdSettings().offset));
  if (S.playing) {
    if (v.paused) { v.currentTime = want; v.play().catch(() => {}); }
    else if (Math.abs(v.currentTime - want) > 0.15) v.currentTime = want;
  } else {
    if (!v.paused) v.pause();
    if (!v.seeking && Math.abs(v.currentTime - want) > 0.004) v.currentTime = want;
  }
}
// For screenshots: the background as it is displayed (content, opacity, mirror).
function drawBackdrop(ctx, w, h) {
  if ($('backdrop').hidden) return;
  const el = bd.kind === 'image' ? $('bdImage') : $('bdVideo');
  const iw = el.naturalWidth || el.videoWidth, ih = el.naturalHeight || el.videoHeight;
  if (!iw || !ih) return;
  const k = Math.min(w / iw, h / ih), dw = iw * k, dh = ih * k;
  ctx.fillStyle = '#1f2130'; ctx.fillRect(0, 0, w, h);
  ctx.save();
  ctx.globalAlpha = bdSettings().opacity;
  if ($('capMirror').checked) { ctx.translate(w, 0); ctx.scale(-1, 1); }
  ctx.drawImage(el, (w - dw) / 2, (h - dh) / 2, dw, dh);
  ctx.restore();
}
$('bdOn').onchange = () => setBackdrop({ on: $('bdOn').checked });
$('bdOpacity').oninput = () => setBackdrop({ opacity: Number($('bdOpacity').value) / 100 });
$('bdOffset').onchange = () => setBackdrop({ offset: Math.max(0, Number($('bdOffset').value) || 0) });

// ---- Status bar ------------------------------------------------------------------------------
function setStatus(text) { $('status').textContent = text; }
function statusLine() {
  if (!S.anim) return;
  if (S.space === 'alive') { setStatus(t('Clic gauche glissé : tourner la vue, clic droit : déplacer, molette : zoom')); return; }
  const sel = S.sel ? t(S.sel.kind === 'eff' ? EFFECTORS[S.sel.name].label : BONE_LABEL[S.sel.name]) : t('rien');
  setStatus(t('{mode} · image {frame} ({time} s) · {keys} clés · sélection : {sel} · clic gauche glissé : tourner la vue, clic droit : déplacer, molette : zoom', { mode: S.anim.mode === 'ik' ? 'IK' : t('Squelette'), frame: frame(), time: S.t.toFixed(2), keys: S.anim.keys.length, sel }));
}

// ---- Buttons ----------------------------------------------------------------------------------
const startNew = async () => { if (await mayLeave()) { newProject(); renderPicker(); } };
const openAsked = async () => { if (await mayLeave()) { await openProject(); renderPicker(); } };
const guard = fn => () => Promise.resolve().then(fn).catch(e => toast(t('Erreur : {error}', { error: e.message }), 5000));
$('newBtn').onclick = guard(startNew);
$('openBtn').onclick = guard(openAsked);
$('saveBtn').onclick = guard(() => saveProject());
$('importBtn').onclick = guard(() => importAnimation());
$('exportBtn').onclick = guard(() => exportVrma());
$('modelBtn').onclick = guard(async () => { const f = await window.ae.open('model'); if (f) await loadModel(f); });
$('libraryBtn').onclick = () => { $('libName').value = S.anim.name; $('libModal').hidden = false; };
$('libCancel').onclick = () => { $('libModal').hidden = true; };
$('libOk').onclick = guard(async () => { $('libModal').hidden = true; await sendToLibrary($('libName').value); });
$('undoBtn').onclick = () => (S.space === 'alive' ? alive.history(true) : undo());
$('redoBtn').onclick = () => (S.space === 'alive' ? alive.history(false) : redo());
for (const b of $('spaceSeg').children) b.onclick = guard(() => setSpace(b.dataset.space));
for (const b of document.querySelectorAll('.dd-panel.menu button')) b.addEventListener('click', () => closeMenus());
$('refStart').onchange = () => setRefs({ start: { id: $('refStart').value, at: 1 } });
$('refEnd').onchange = () => setRefs({ end: { id: $('refEnd').value } });
$('refAt').onchange = () => setRefs({ start: { ...S.anim.refs.start, at: Number($('refAt').value) } });
$('chainBtn').onclick = () => (S.chain ? stopChain() : startChain());
$('animName').onchange = () => setTimeline({ name: $('animName').value });
for (const b of $('modeSeg').children) b.onclick = () => setMode(b.dataset.mode);
for (const b of $('toolSeg').children) b.onclick = () => setTool(b.dataset.tool);
for (const b of $('viewSeg').children) b.onclick = () => setView(b.dataset.view);
for (const b of $('axesSeg').children) b.onclick = () => setAxes(b.dataset.axes);
$('showFingers').onchange = () => { S.showFingers = $('showFingers').checked; };
$('trails').onchange = () => { S.trails = $('trails').checked; S.trailsDirty = true; };
$('resetSel').onclick = () => resetSelected();
$('restPose').onclick = () => resetPose();
$('mirrorPose').onclick = () => mirrorPose('swap');
$('copyLR').onclick = () => mirrorPose('left_to_right');
$('copyRL').onclick = () => mirrorPose('right_to_left');
$('tStart').onclick = () => setFrame(0);
$('tEnd').onclick = () => setFrame(frameCount(S.anim));
$('tPrev').onclick = () => setFrame(frame() - 1);
$('tNext').onclick = () => setFrame(frame() + 1);
$('tPrevKey').onclick = () => jumpKey(-1);
$('tNextKey').onclick = () => jumpKey(1);
$('tPlay').onclick = () => togglePlay();
$('frameInput').onchange = () => setFrame(Number($('frameInput').value));
$('fpsSel').onchange = () => setTimeline({ fps: Number($('fpsSel').value) });
$('durInput').onchange = () => setTimeline({ duration: Number($('durInput').value) });
$('upperChk').onchange = () => setTimeline({ upper: $('upperChk').checked });
for (const id of ['propSel', 'propHand', 'propFrom', 'propTo']) $(id).onchange = editProp;
$('loopBtn').onclick = () => setTimeline({ loop: !S.anim.loop });
$('interpSel').onchange = () => setTimeline({ interpolation: $('interpSel').value });
$('breathChk').onchange = () => setBreath({ on: $('breathChk').checked });
$('breathInt').oninput = () => { $('breathIntLabel').textContent = `${$('breathInt').value} %`; };
$('breathInt').onchange = () => setBreath({ intensity: Number($('breathInt').value) / 100 });
$('breathBpm').oninput = () => { $('breathBpmLabel').textContent = $('breathBpm').value; };
$('breathBpm').onchange = () => setBreath({ bpm: Number($('breathBpm').value) });
$('audioLoad').onclick = guard(() => setAudio());
$('audioClear').onclick = guard(() => setAudio(null));
$('audioVol').oninput = () => { $('audioVolLabel').textContent = $('audioVol').value; if (aud.el) aud.el.volume = $('audioVol').value / 100; };
// Drop-down menus of the timeline bar.
const closeMenus = (except = null) => { for (const p of document.querySelectorAll('.dd-panel')) if (p !== except) p.hidden = true; };
for (const dd of document.querySelectorAll('.dd')) {
  const panel = dd.querySelector('.dd-panel');
  dd.querySelector('.dd-btn').addEventListener('click', () => { closeMenus(panel); panel.hidden = !panel.hidden; });
}
document.addEventListener('pointerdown', e => { if (!e.target.closest('.dd')) closeMenus(); });
$('kAdd').onclick = () => addKey();
$('kDel').onclick = () => deleteKey();
$('kCopy').onclick = () => copyPose();
$('kPaste').onclick = () => pastePose();
$('autoKey').onchange = () => { S.autoKey = $('autoKey').checked; drawTimeline(); };
$('kSmooth').onclick = () => {
  pushUndo();
  const n = smoothKeys(S.anim, { passes: 2 });
  changed();
  const r = analyze(S.anim, S.rig);
  const found = r.spikes.length || r.fastRotations.length
    ? t('{a} à-coup(s) et {b} rotation(s) très rapide(s) détectés.', { a: r.spikes.length, b: r.fastRotations.length })
    : t('Aucun à-coup détecté : le mouvement semble fluide.');
  toast(`${t('{n} clé(s) lissée(s).', { n })} ${found}`, 4000);
};
$('kReduce').onclick = () => {
  const tol = Math.max(0.1, Math.min(20, Number($('reduceTol').value) || 1.5));
  pushUndo();
  const n = reduceKeys(S.anim, S.rig, tol);
  changed();
  toast(t('{n} clé(s) retirée(s), {left} restantes.', { n, left: S.anim.keys.length }));
};
for (const b of $('tabs').children) b.onclick = () => {
  for (const x of $('tabs').children) x.classList.toggle('on', x === b);
  for (const t of document.querySelectorAll('.tab')) t.hidden = t.dataset.tab !== b.dataset.tab;
};

window.addEventListener('keydown', e => {
  if (e.target.closest('input, select, textarea') && e.key !== 'Escape') return;
  const ctrl = e.ctrlKey || e.metaKey;
  const k = e.key.toLowerCase();
  if (S.space === 'alive') {
    if (ctrl && (k === 'z' || k === 'y')) { e.preventDefault(); alive.history(k === 'z' && !e.shiftKey); }
    else if (k === ' ') { e.preventDefault(); $('simBtn').click(); }
    else if (k === 'delete' || k === 'backspace') { e.preventDefault(); alive.removeSelection(); }
    else if (k === 'escape') { closeMenus(); alive.closeMenu(); }
    return;
  }
  if (ctrl && k === 'z') { e.preventDefault(); undo(); }
  else if (ctrl && (k === 'y' || (e.shiftKey && k === 'z'))) { e.preventDefault(); redo(); }
  else if (ctrl && k === 's') { e.preventDefault(); guard(() => saveProject())(); }
  else if (ctrl && k === 'o') { e.preventDefault(); guard(openAsked)(); }
  else if (ctrl && k === 'n') { e.preventDefault(); guard(startNew)(); }
  else if (ctrl && k === 'c') copyPose();
  else if (ctrl && k === 'v') pastePose();
  else if (k === ' ') { e.preventDefault(); togglePlay(); }
  else if (k === 'arrowleft') e.shiftKey ? jumpKey(-1) : setFrame(frame() - 1);
  else if (k === 'arrowright') e.shiftKey ? jumpKey(1) : setFrame(frame() + 1);
  else if (k === 'home') setFrame(0);
  else if (k === 'end') setFrame(frameCount(S.anim));
  else if (k === 'k') addKey();
  else if (/^(Digit|Numpad)[1-9]$/.test(e.code)) { e.preventDefault(); const n = Number(e.code.slice(-1)); ctrl ? saveCam(n) : recallCam(n); }
  else if (e.code === 'Digit0' || e.code === 'Numpad0') { if (!ctrl) setTlView(0, Infinity); }
  else if (e.code === 'NumpadAdd' || k === '+' || k === '=') zoomTl(1 / 1.6, tlX(S.t * S.anim.fps));
  else if (e.code === 'NumpadSubtract' || k === '-') zoomTl(1.6, tlX(S.t * S.anim.fps));
  else if (k === 'l') setCamLock(!camLocked);
  else if (k === 'delete') deleteKey();
  else if (!ctrl && k === 't') setTool('translate');
  else if (!ctrl && k === 'r') setTool('rotate');
  else if (!ctrl && k === 'x') setAxes(AXES_MODES[(AXES_MODES.indexOf(S.axes[activeTool()]) + 1) % 3]);
  else if (k === 'escape') { closeMenus(); select(null); }
});

// ---- Loop ----------------------------------------------------------------------------------
const clock = new THREE.Clock();
let statusTimer = 0;
function loop() {
  requestAnimationFrame(loop);
  const dt = Math.min(0.1, clock.getDelta());
  if (!S.vrm) { renderer.render(scene, camera); return; }
  if (S.playing) {
    S.t += dt;
    if (S.t > S.anim.duration) { if (S.anim.loop) S.t %= S.anim.duration; else { S.t = S.anim.duration; togglePlay(false); } }
    S.poseDirty = true; S.trailsDirty = true;
    $('frameInput').value = frame();
    $('timeLabel').textContent = `${S.t.toFixed(2)} s`;
    followPlayhead();
    drawTimeline();
  }
  if (S.space === 'alive') showPose(alive.tick(dt));
  else if (S.chain) chainTick(dt);
  else capTick();
  handles.visible = S.space === 'anim' && !S.chain;
  audioTick();
  backdropTick();
  applyPose(dt);
  updateHandles();
  updateTrails();
  orbit.update();
  renderer.render(scene, camera);
  corner.render(renderer);
  if ((statusTimer += dt) > 0.25) { statusTimer = 0; statusLine(); }
}

// ---- API for the assistant (MCP) -----------------------------------------------------------
const round = (v, d = 2) => Math.round(v * 10 ** d) / 10 ** d;
const eulerDeg = q => { const e = new THREE.Euler().setFromQuaternion(qa(q)); return [round(deg(e.x), 1), round(deg(e.y), 1), round(deg(e.z), 1)]; };
const quatDeg = a => arr(new THREE.Quaternion().setFromEuler(new THREE.Euler(rad(a[0] ?? 0), rad(a[1] ?? 0), rad(a[2] ?? 0))));
const cm = p => p.map(v => round(v, 3));
function atFrame(args) { if (args?.frame !== undefined && args.frame !== null) setFrame(args.frame); }
function poseReport() {
  computePose();
  const p = S.pose;
  const bones = {};
  for (const b of S.rig.order) if (!isFinger(b)) bones[b] = eulerDeg(p.fk.r?.[b]);
  const fingers = {};
  for (const b of S.rig.order) if (isFinger(b)) fingers[b] = eulerDeg(p.fingers?.[b]);
  const world = {};
  for (const e of TRACKED) if (p.w.pos[e]) world[e] = cm(p.w.pos[e].toArray());
  const out = { frame: frame(), time: round(S.t, 3), isKey: !!keyAt(S.anim, editT()), loop_end_mirrors_frame_0: isLoopEnd(), mode: S.anim.mode, hips_position: cm(p.fk.hp), bones_local_euler_deg: bones, fingers_local_euler_deg: fingers, world_positions_m: world, expressions: p.expr, hands: (keyAt(S.anim, editT())?.handMeta ?? null) };
  if (S.anim.mode === 'ik') {
    const b = p.body, ik = {};
    for (const [e, def] of Object.entries(EFFECTORS)) {
      const v = b[e];
      if (!v) continue;
      if (e === 'chest' || e === 'head') ik[e] = { rotation: eulerDeg(v) };
      else if (Array.isArray(v)) ik[e] = { position: cm(v) };
      else ik[e] = { position: cm(v.p), rotation: eulerDeg(v.q) };
    }
    out.ik_targets = ik;
  }
  return out;
}
function state() {
  return {
    space: S.space, lead: leadOf(S.anim), refs: S.anim.refs ?? {}, testing_chain: S.chain?.stage ?? null,
    name: S.anim.name, category: S.anim.category, mode: S.anim.mode, fps: S.anim.fps, duration: S.anim.duration, loop: S.anim.loop, upper: !!S.anim.upper, props: cleanProps(S.anim.props, S.anim.duration),
    interpolation: S.anim.interpolation, breath: { ...breathSettings(S.anim), cycles: breathCycles(S.anim.duration, breathSettings(S.anim).bpm).n }, audio: audioState(), camera_lock: camLocked, camera_slots: Object.keys(S.anim.cameras ?? {}).map(Number), backdrop: { ...bdSettings(), kind: bd.kind, error: bd.error, video_time: bd.kind === 'video' ? round($('bdVideo').currentTime, 3) : null }, timeline_view: (([f0, f1]) => ({ from: round(f0, 1), to: round(f1, 1), zoomed: tlZoomed() }))(tlRange()), frame: frame(), frames: frameCount(S.anim), playing: S.playing,
    keys: S.anim.keys.map(k => frameOf(S.anim, k.t)), selection: S.sel, autoKey: S.autoKey, trails: S.trails,
    project_file: S.file, model_file: S.modelFile, model_height_m: round(modelHeight, 2), dirty: S.dirty,
    vrm_version: S.vrm?.meta?.metaVersion, unkeyed_edit: !!S.live,
  };
}
async function screenshot({ view: v, frame: f, width = 900, show_handles = true, camera_position, camera_target } = {}) {
  const saved = { pos: camera.position.clone(), target: orbit.target.clone() };
  if (f !== undefined && f !== null) setFrame(f);
  computePose();
  if (v && v !== 'current') setView(v);
  if (camera_target) orbit.target.fromArray(camera_target);
  if (camera_position) { camera.position.fromArray(camera_position); v ||= 'custom'; }
  orbit.update();
  const vis = { handles: handles.visible, tc: tc.getHelper().visible, trails: S.trails };
  if (!show_handles) S.trails = false;
  handles.visible = show_handles; tc.getHelper().visible = show_handles && !!tc.object;
  computePose(); applyPose(0); updateHandles(); S.trailsDirty = true; updateTrails();
  renderer.render(scene, camera);
  const src = renderer.domElement;
  const c = document.createElement('canvas');
  c.width = Math.min(width, src.width); c.height = Math.round(c.width * src.height / src.width);
  const cx = c.getContext('2d');
  drawBackdrop(cx, c.width, c.height);
  cx.drawImage(src, 0, 0, c.width, c.height);
  handles.visible = vis.handles; tc.getHelper().visible = vis.tc; S.trails = vis.trails; S.trailsDirty = true;
  if (v && v !== 'current') { camera.position.copy(saved.pos); orbit.target.copy(saved.target); orbit.update(); }
  return { image: c.toDataURL('image/png').split(',')[1] };
}

const API = {
  get_state: () => state(),
  list_bones: () => ({
    convention: 'Repère canonique : personnage face à +Z, sa gauche en +X, haut +Y. Rotations locales en degrés (Euler XYZ) par rapport à la pose en T. Ex. bras gauche baissé : leftUpperArm ≈ [3, 0, -70] ; bras droit baissé : rightUpperArm ≈ [3, 0, 70] ; tête vers le bas : head x > 0 ; coude gauche plié : leftLowerArm y < 0.',
    bones: S.rig.order.map(b => ({ name: b, label: BONE_LABEL[b], parent: S.rig.parent[b], finger: isFinger(b), rest_offset_cm: S.rig.offset[b].toArray().map(v => round(v * 100, 1)) })),
    ik_effectors: Object.entries(EFFECTORS).map(([k, v]) => ({ name: k, label: v.label, position: v.pos, rotation: v.rot })),
    ik_notes: 'Positions en mètres dans le monde (pieds au sol, y = 0). chest = rotation du buste relative aux hanches ; head = rotation de la tête relative au buste ; mains, pieds, hanches en rotation monde. Elbow / Knee = point vers lequel pointe le coude / genou.',
    expressions: EXPRESSIONS.filter(e => S.vrm?.expressionManager?.getExpression(e)),
  }),
  get_pose: a => { atFrame(a); return poseReport(); },
  set_bones: a => {
    atFrame(a); pushUndo(); ensureLive();
    for (const [b, r] of Object.entries(a.rotations ?? {})) {
      if (!S.rig.has.has(b)) throw new Error(t('os inconnu : {name}', { name: b }));
      const q = qa(quatDeg(r));
      setLocal(b, a.additive ? getLocal(b).multiply(q) : q);
      computePose();
    }
    if (a.hips_position) { if (S.anim.mode === 'fk') S.live.body.hp = a.hips_position; else S.live.body.hips.p = a.hips_position; }
    commit(true); return poseReport();
  },
  set_ik: a => {
    atFrame(a);
    pushUndo();
    if (S.anim.mode !== 'ik') {
      // In skeleton mode: we solve then come back to FK.
      ensureLive();
      const ik = S.rig.ikFromFk(S.live.body);
      applyIkTargets(ik, a.targets ?? {});
      S.live.body = S.rig.solve(ik);
    } else { ensureLive(); applyIkTargets(S.live.body, a.targets ?? {}); }
    commit(true); return poseReport();
  },
  hand_preset: a => {
    atFrame(a);
    if (!PRESETS[a.preset]) throw new Error(t('préréglage inconnu : {name} (voir list_hand_presets)', { name: a.preset }));
    setHandPreset(handsFor(a.hand ?? 'both'), a.preset, a.amount);
    if (a.adjust) {
      for (const side of handsFor(a.hand ?? 'both')) Object.assign(S.handState[side].adj, a.adjust);
      applyHands(handsFor(a.hand ?? 'both')); commit(true);
    }
    return { ok: true, hands: keyAt(S.anim, editT())?.handMeta };
  },
  list_hand_presets: () => ({ presets: presetList(), adjust_keys: ['Thumb', 'Index', 'Middle', 'Ring', 'Little', 'spread'], note: 'adjust : degrés ajoutés à la flexion de chaque doigt (spread = écartement).' }),
  set_expressions: a => { atFrame(a); pushUndo(); ensureLive(); Object.assign(S.live.expr, a.values ?? {}); commit(true); return { expressions: keyAt(S.anim, editT())?.expr }; },
  keys: a => {
    const act = a.action ?? 'list';
    if (act === 'list') return { keys: S.anim.keys.map(k => ({ frame: frameOf(S.anim, k.t), time: round(k.t, 3), hands: k.handMeta ? { left: k.handMeta.left?.preset, right: k.handMeta.right?.preset } : null, expressions: k.expr })) };
    if (act === 'add') { atFrame(a); addKey(); }
    else if (act === 'delete') { if (!deleteKey(a.frame ?? frame())) throw new Error('pas de clé à cette image'); }
    else if (act === 'move') { if (!moveKey(a.frame, a.to)) throw new Error('déplacement impossible'); setFrame(a.to); }
    else if (act === 'copy') { setFrame(a.frame); const p = structuredClone(currentPose()); setFrame(a.to); pushUndo(); S.live = p; commit(true); }
    else throw new Error(t('action inconnue : {name}', { name: act }));
    return { keys: S.anim.keys.map(k => frameOf(S.anim, k.t)) };
  },
  set_timeline: async a => {
    setTimeline(a);
    if (a.breath) setBreath(a.breath);
    if (a.audio !== undefined) await setAudio(a.audio || null);
    if (a.frame !== undefined) setFrame(a.frame);
    return state();
  },
  set_mode: a => { setMode(a.mode); return state(); },
  playback: a => { if (a.action === 'play') togglePlay(true); else if (a.action === 'pause') togglePlay(false); else { togglePlay(false); setFrame(0); } return state(); },
  mirror: a => { atFrame(a); mirrorPose(a.kind ?? 'swap'); return poseReport(); },
  reset_pose: a => { atFrame(a); resetPose(); return poseReport(); },
  analyze_motion: a => analyze(S.anim, S.rig, a ?? {}),
  smooth_keys: a => { pushUndo(); const n = smoothKeys(S.anim, { passes: a.passes ?? 1, from: a.from ?? 0, to: a.to ?? Infinity }); changed(); return { smoothed: n, analysis: analyze(S.anim, S.rig).summary }; },
  reduce_keys: a => { pushUndo(); const n = reduceKeys(S.anim, S.rig, a.tolerance_deg ?? 1.5); changed(); return { removed: n, keys: S.anim.keys.length }; },
  screenshot: a => screenshot(a),
  export_vrma: async a => (a.to_wallpaper ? sendToLibrary(a.name ?? S.anim.name) : exportVrma(a.path)),
  project: async a => {
    if (a.action === 'new') { newProject(a); return state(); }
    if (a.action === 'save') return { file: await saveProject(a.path ?? S.file) };
    if (a.action === 'load') return { file: await openProject(a.path) };
    if (a.action === 'edit') {
      const id = String(a.id ?? '').replace(/^lib:/, ''), item = store.items.find(x => x.id === id);
      if (!item) throw new Error(t('animation absente de la bibliothèque : {name}', { name: id }));
      await editItem(item, { ask: false });
      return state();
    }
    throw new Error('action : new | save | load | edit');
  },
  import_animation: a => importAnimation(a.path, { reduce: a.reduce_tolerance ?? 1.5, library: a.to_library ?? true }),
  link: async a => {
    if (a.start !== undefined || a.end !== undefined) await setRefs({ start: a.start === undefined ? undefined : { at: 1, ...a.start }, end: a.end });
    if (a.free_entry !== undefined) setLead('in', a.free_entry);
    if (a.free_exit !== undefined) setLead('out', a.free_exit);
    if (a.test) startChain();
    return state();
  },
  alive: async a => {
    const act = a.action ?? 'get';
    if (act === 'set') { const before = JSON.stringify(alive.alive); alive.undoStack.push(before); alive.alive = await window.ae.saveAlive(a.config); alive.changed(); }
    else if (act === 'open') await setSpace('alive');
    else if (act === 'close') await setSpace('anim');
    else if (act !== 'get') {
      if (S.space !== 'alive') await setSpace('alive');
      if (act === 'emotion') alive.emotion(a.emotion);
      else if (act === 'go') alive.goTo(a.stance);
      else if (act === 'play') await alive.preview(a.id);
      else if (act === 'run') await alive.run(a.id);
      else if (act === 'select') alive.select({ id: a.id ?? a.stance });
      else if (act === 'create') {
        // Same path as the "Create the animation…" buttons of the right panel.
        await alive.create(alive.prepare(a), a.name);
        return state();
      }
      else if (act === 'auto') { alive.director.auto = !!a.on; alive.renderSim(); }
      else throw new Error(t('action inconnue : {name}', { name: act }));
    }
    const d = alive.director;
    return { space: S.space, now: d.step, stance: d.loop, config: alive.alive, library: store.items.map(x => ({ id: `lib:${x.id}`, label: x.label })), builtin: store.builtin.map(x => `builtin:${x.id}`) };
  },
  capture_pose_from_image: async a => {
    atFrame(a);
    const r = await openMedia(a.path);
    if (!r || r === true) throw new Error('aucune pose détectée dans l’image');
    if (a.parts) for (const i of document.querySelectorAll('#capParts input')) i.checked = a.parts.includes(i.dataset.part);
    if (a.mirror !== undefined) $('capMirror').checked = !!a.mirror;
    await capturePose(r.world);
    return poseReport();
  },
  capture_video: async a => {
    if (a.parts) for (const i of document.querySelectorAll('#capParts input')) i.checked = a.parts.includes(i.dataset.part);
    if (a.mirror !== undefined) $('capMirror').checked = !!a.mirror;
    await openMedia(a.path);
    const v = $('capVideo');
    if (!v.duration) throw new Error('pas une vidéo');
    if (a.duration) setTimeline({ duration: a.duration });
    v.currentTime = a.start ?? 0;
    await new Promise(r => v.addEventListener('seeked', r, { once: true }));
    await captureSequence();
    if (a.reduce_tolerance) { pushUndo(); reduceKeys(S.anim, S.rig, a.reduce_tolerance); changed(); }
    document.querySelector('#tabs button[data-tab="capture"]').click();
    return { keys: S.anim.keys.length, duration: S.anim.duration, video_duration: v.duration };
  },
  history: a => ({ done: a.action === 'redo' ? redo() : undo(), undo: S.undo.length, redo: S.redo.length }),
  load_model: async a => { await loadModel(a.path); return state(); },
  set_view: async a => {
    if (a.trails !== undefined) { S.trails = !!a.trails; $('trails').checked = S.trails; S.trailsDirty = true; }
    if (a.fingers !== undefined) { S.showFingers = !!a.fingers; $('showFingers').checked = S.showFingers; }
    if (a.camera) setView(a.camera);
    if (a.select !== undefined) select(a.select);
    if (a.auto_key !== undefined) { S.autoKey = !!a.auto_key; $('autoKey').checked = S.autoKey; }
    if (a.tab) document.querySelector(`#tabs button[data-tab="${a.tab}"]`)?.click();
    if (a.camera_lock !== undefined) setCamLock(a.camera_lock);
    if (a.camera_slot) { if (a.camera_slot.save) saveCam(a.camera_slot.save); else if (a.camera_slot.recall) recallCam(a.camera_slot.recall); }
    if (a.backdrop) { const { path, ...rest } = a.backdrop; await setBackdrop(path !== undefined ? { ...rest, file: path || undefined } : rest); }
    if (a.timeline !== undefined) { if (!a.timeline || a.timeline === 'fit') setTlView(0, Infinity); else setTlView(a.timeline.from ?? 0, a.timeline.to ?? Infinity); }
    if (a.menu !== undefined) { closeMenus(); if (a.menu) $(`${a.menu}Dd`).querySelector('.dd-panel').hidden = false; }
    return state();
  },
};
function applyIkTargets(ik, targets) {
  for (const [e, v] of Object.entries(targets)) {
    const def = EFFECTORS[e];
    if (!def) throw new Error(t('cible inconnue : {name}', { name: e }));
    if (e === 'chest' || e === 'head') { if (v.rotation) ik[e] = quatDeg(v.rotation); }
    else if (e === 'hips') { if (v.position) ik.hips.p = v.position; if (v.rotation) ik.hips.q = quatDeg(v.rotation); }
    else if (def.rot) { ik[e] ??= { p: [0, 0, 0], q: [0, 0, 0, 1] }; if (v.position) ik[e].p = v.position; if (v.rotation) ik[e].q = quatDeg(v.rotation); }
    else if (v.position) ik[e] = v.position;
  }
}
window.__editor = {
  async call(name, args) {
    const fn = API[name];
    if (!fn) throw new Error(t('outil inconnu : {name}', { name }));
    if (!S.vrm && !['get_state', 'load_model'].includes(name)) throw new Error('aucun modèle chargé (load_model)');
    const r = await fn(args ?? {});
    return JSON.parse(JSON.stringify(r ?? { ok: true }));
  },
};

// ---- Startup ----------------------------------------------------------------------------------
document.body.dataset.space = S.space;
$('spaceSeg').firstElementChild.classList.add('on');
buildHandsUI();
buildCaptureUI();
buildCamUI();
setupPanes();
resize();
loop();
(async () => {
  S.info = await window.ae.info();
  $('bridgeInfo').textContent = S.info.bridge ? t('Pont MCP actif (127.0.0.1:{port}).', { port: S.info.bridge.port }) : t('Pont MCP en cours de démarrage…');
  await alive.load();
  await refreshLibrary();
  if (S.info.model) {
    await loadModel(S.info.model);
    syncTimelineUI();
    refreshModeUI();
    refreshHandsUI();
    setDirty(false);
  } else setStatus('Aucun modèle : cliquez « Modèle… » pour ouvrir un fichier .vrm.');
})().catch(e => { setStatus(t('Erreur : {error}', { error: e.message })); console.error(e); });
