// Finger position presets.
//
// Each preset describes the LEFT hand semantically; the right hand is its mirror.
// The flexion axes are computed on the real skeleton of the model (rest direction of
// each finger, palm towards -Y in T pose), which adapts to thumbs oriented
// differently depending on the model.
//   finger: { c: [flexion of phalanx 1, 2, 3] in degrees, s: spread (towards the thumb > 0) }
//   thumb : { c: [flexion 1, 2, 3], s: spread out of the palm, t: rotation on itself }
import * as THREE from 'three';
import { mirrorQuat, util } from './rig.mjs';

const F = (c1, c2, c3, s = 0) => ({ c: [c1, c2, c3], s });
const FIST = F(88, 100, 62);
const STRAIGHT = F(0, 0, 0);

export const PRESETS = {
  relaxed: { label: 'Détendue', fingers: { Index: F(10, 14, 8, 3), Middle: F(13, 17, 9, 0), Ring: F(17, 21, 11, -2), Little: F(21, 25, 13, -5) }, thumb: { c: [10, 12, 10], s: 4, t: 0 } },
  fist: { label: 'Poing fermé', fingers: { Index: FIST, Middle: FIST, Ring: FIST, Little: FIST }, thumb: { c: [30, 45, 45], s: -18, t: 15 } },
  openTogether: { label: 'Main ouverte, doigts collés', fingers: { Index: F(0, 0, 0, -2), Middle: STRAIGHT, Ring: F(0, 0, 0, 2), Little: F(0, 0, 0, 3) }, thumb: { c: [-4, 0, 0], s: -8, t: 0 } },
  openSpread: { label: 'Main ouverte, doigts écartés', fingers: { Index: F(-3, 0, 0, 14), Middle: F(-3, 0, 0, 3), Ring: F(-3, 0, 0, -9), Little: F(-3, 0, 0, -20) }, thumb: { c: [-8, -5, 0], s: 30, t: 0 } },
  point: { label: 'Pointer (index)', fingers: { Index: F(0, 0, 0, 2), Middle: FIST, Ring: FIST, Little: FIST }, thumb: { c: [32, 45, 40], s: -18, t: 15 } },
  peace: { label: 'V (paix)', fingers: { Index: F(0, 0, 0, 10), Middle: F(0, 0, 0, -9), Ring: FIST, Little: FIST }, thumb: { c: [32, 45, 40], s: -18, t: 15 } },
  yo: { label: 'Yo 🤟 (pouce, index, auriculaire)', fingers: { Index: F(0, 0, 0, 6), Middle: FIST, Ring: FIST, Little: F(0, 0, 0, -14) }, thumb: { c: [-10, -5, 0], s: 32, t: 0 } },
  horns: { label: 'Cornes 🤘', fingers: { Index: F(0, 0, 0, 6), Middle: FIST, Ring: FIST, Little: F(0, 0, 0, -14) }, thumb: { c: [32, 45, 40], s: -18, t: 15 } },
  shaka: { label: 'Shaka 🤙', fingers: { Index: FIST, Middle: FIST, Ring: FIST, Little: F(0, 0, 0, -18) }, thumb: { c: [-10, -5, 0], s: 36, t: 0 } },
  thumbsUp: { label: 'Pouce levé 👍', fingers: { Index: FIST, Middle: FIST, Ring: FIST, Little: FIST }, thumb: { c: [-12, -8, 0], s: 30, t: 0 } },
  ok: { label: 'OK 👌', fingers: { Index: F(45, 62, 40, 2), Middle: F(8, 10, 5, 2), Ring: F(10, 12, 6, -5), Little: F(12, 14, 8, -12) }, thumb: { c: [28, 28, 18], s: -4, t: 15 } ,
    contact: { bone: 'IndexDistal', at: 1, offset: [0, -0.006, 0] } },
  phone: { label: 'Tenir un téléphone', fingers: { Index: F(6, 10, 12, 4), Middle: F(8, 14, 16, 0), Ring: F(10, 18, 20, -3), Little: F(16, 30, 26, -4) }, thumb: { c: [22, 10, 8], s: 8, t: 20 } },
  phoneTap: { label: 'Téléphone, pouce sur l’écran', fingers: { Index: F(6, 10, 12, 4), Middle: F(8, 14, 16, 0), Ring: F(10, 18, 20, -3), Little: F(16, 30, 26, -4) }, thumb: { c: [34, 14, 22], s: -6, t: 25 } },
  heart: { label: 'Cœur (moitié, à deux mains)', fingers: { Index: F(25, 62, 40, -2), Middle: F(28, 64, 40, 0), Ring: F(30, 66, 40, 2), Little: F(32, 68, 40, 3) }, thumb: { c: [8, 12, 12], s: 14, t: 0 } },
  fingerHeart: { label: 'Cœur pouce + index (coréen)', fingers: { Index: F(48, 22, 8, 6), Middle: FIST, Ring: FIST, Little: FIST }, thumb: { c: [20, 5, 0], s: -30, t: 30 },
    // The tip of the thumb crosses the middle of the index, on the palm side.
    contact: { bone: 'IndexIntermediate', at: 0.5, offset: [0, -0.009, -0.006] } },
  oshinokoHeart: { label: 'Cœur index + majeur (Oshi no Ko / idol)', fingers: { Index: F(85, 8, 5, 3), Middle: F(8, 88, 35, -3), Ring: FIST, Little: FIST }, thumb: { c: [30, 45, 45], s: -18, t: 15 } },
  grope: { label: 'Groping (main qui saisit)', fingers: { Index: F(35, 45, 30, 9), Middle: F(38, 48, 30, 2), Ring: F(40, 50, 30, -5), Little: F(42, 52, 30, -12) }, thumb: { c: [26, 18, 12], s: 8, t: 10 } },
  cat: { label: 'Patte de chat 🐾', fingers: { Index: F(40, 95, 70, 0), Middle: F(42, 95, 70, 0), Ring: F(44, 95, 70, 0), Little: F(46, 95, 70, 0) }, thumb: { c: [28, 35, 30], s: -14, t: 10 } },
  claw: { label: 'Griffes', fingers: { Index: F(5, 65, 55, 10), Middle: F(5, 65, 55, 2), Ring: F(5, 65, 55, -6), Little: F(5, 65, 55, -14) }, thumb: { c: [18, 28, 28], s: 12, t: 5 } },
};

const JOINTS = { Thumb: ['Metacarpal', 'Proximal', 'Distal'], Index: ['Proximal', 'Intermediate', 'Distal'], Middle: ['Proximal', 'Intermediate', 'Distal'], Ring: ['Proximal', 'Intermediate', 'Distal'], Little: ['Proximal', 'Intermediate', 'Distal'] };
const deg = THREE.MathUtils.degToRad;
const PALM = new THREE.Vector3(0, -1, 0); // normal of the left palm in T pose

function axes(rig, finger) {
  const j = JOINTS[finger];
  const a = `left${finger}${j[0]}`, b = `left${finger}${j[1]}`, c = `left${finger}${j[2]}`;
  if (!rig.has.has(a)) return null;
  const d = (rig.has.has(b) ? rig.offset[b] : rig.offset[a]).clone().normalize();
  const d2 = rig.has.has(c) ? rig.offset[c].clone().normalize() : d;
  const curl = new THREE.Vector3().crossVectors(d, PALM).normalize();
  if (finger === 'Thumb') {
    // Base of the thumb: opposition (under the palm) and a bit across.
    // Phalanges: flexion mostly across the palm, towards the little finger.
    const Yup = new THREE.Vector3(0, 1, 0);
    const down2 = new THREE.Vector3().crossVectors(d2, PALM).normalize();
    const base = curl.clone().multiplyScalar(0.83).addScaledVector(Yup, 0.55).normalize();
    const bend = down2.multiplyScalar(0.5).addScaledVector(Yup, 0.85).normalize();
    return { names: [a, b, c], curl: [base, bend, bend], spread: PALM.clone(), twist: d };
  }
  return { names: [a, b, c], curl: [curl, curl, curl], spread: PALM.clone() };
}

// Presets with `contact`: the thumb angles are searched so that its tip touches the
// indicated point (finger bone, position along the bone, offset in the bone frame),
// which adapts to each model. Result cached.
const fitCache = new WeakMap();
function fitThumb(rig, def) {
  let cache = fitCache.get(rig);
  if (!cache) fitCache.set(rig, cache = new Map());
  const key = JSON.stringify([def.fingers, def.contact, def.thumb]);
  if (cache.has(key)) return cache.get(key);
  const { bone, at = 0.5, offset = [0, 0, 0] } = def.contact;
  const names = ['Metacarpal', 'Proximal', 'Distal'].map(j => `leftThumb${j}`);
  if (!names.every(n => rig.has.has(n)) || !rig.has.has(`left${bone}`)) { cache.set(key, def.thumb); return def.thumb; }
  const fingerRot = rotations(rig, { fingers: def.fingers, thumb: { c: [0, 0, 0], s: 0, t: 0 } }, 1);
  const w0 = rig.world(rig.restFk(), fingerRot);
  const b = `left${bone}`, child = rig.children[b]?.[0];
  const A = w0.pos[b], B = child ? w0.pos[child] : A.clone().add(rig.tipOffset(b).applyQuaternion(w0.rot[b]));
  const target = A.clone().lerp(B, at).add(new THREE.Vector3(...offset).applyQuaternion(w0.rot[b]));
  // Thumb chain alone, from the hand.
  const handP = w0.pos.leftHand, handQ = w0.rot.leftHand;
  const tipLocal = rig.tipOffset(names[2]);
  const cost = p => {
    const r = rotations(rig, { fingers: {}, thumb: { c: [p[0], p[1], p[1] * 0.8], s: p[2], t: p[3] } }, 1, true);
    let pos = handP.clone(), q = handQ.clone();
    for (const n of names) { pos = rig.offset[n].clone().applyQuaternion(q).add(pos); q = q.clone().multiply(util.qa(r[n])); }
    return tipLocal.clone().applyQuaternion(q).add(pos).distanceTo(target);
  };
  let best = [def.thumb.c[0], def.thumb.c[1], def.thumb.s, def.thumb.t ?? 0], bestC = cost(best);
  for (let c0 = -10; c0 <= 80; c0 += 10) for (let c1 = -20; c1 <= 50; c1 += 10) for (let s = -60; s <= 30; s += 10) for (let t = -20; t <= 70; t += 15) {
    const c = cost([c0, c1, s, t]); if (c < bestC) { bestC = c; best = [c0, c1, s, t]; }
  }
  for (const step of [5, 2, 1]) {
    for (let moved = true; moved;) {
      moved = false;
      for (let i = 0; i < 4; i++) for (const d of [-step, step]) {
        const p = best.slice(); p[i] += d;
        const c = cost(p); if (c < bestC - 1e-6) { bestC = c; best = p; moved = true; }
      }
    }
  }
  const thumb = { c: [best[0], best[1], best[1] * 0.8], s: best[2], t: best[3], fitError: bestC };
  cache.set(key, thumb);
  return thumb;
}

// Local quaternions (canonical frame) of the fingers of one hand.
// `def`: preset or semantic object { fingers, thumb }; amount: 0..1.
// Replaces `contact` with the thumb angles computed for this model.
export function resolveContact(rig, def) {
  if (!def.contact) return def;
  const { contact, ...rest } = def;
  return { ...rest, thumb: fitThumb(rig, def) };
}

export function handRotations(rig, side, def, amount = 1) {
  def = resolveContact(rig, def);
  return rotations(rig, def, amount, false, side);
}

function rotations(rig, def, amount, thumbOnly = false, side = 'left') {
  const out = {};
  const qAxis = (axis, d) => new THREE.Quaternion().setFromAxisAngle(axis, deg(d * amount));
  for (const finger of Object.keys(JOINTS)) {
    if (thumbOnly && finger !== 'Thumb') continue;
    const ax = axes(rig, finger);
    if (!ax) continue;
    const p = finger === 'Thumb' ? def.thumb : def.fingers?.[finger];
    if (!p) continue;
    ax.names.forEach((name, i) => {
      if (!rig.has.has(name)) return;
      let q = qAxis(ax.curl[i], p.c[i] ?? 0);
      if (i === 0) {
        q = qAxis(ax.spread, p.s ?? 0).multiply(q);
        if (ax.twist && p.t) q.multiply(qAxis(ax.twist, -p.t));
      }
      const a = util.arr(q);
      out[side === 'left' ? name : 'right' + name.slice(4)] = side === 'left' ? a : mirrorQuat(a);
    });
  }
  return out;
}

export const presetList = () => Object.entries(PRESETS).map(([id, p]) => ({ id, label: p.label }));
