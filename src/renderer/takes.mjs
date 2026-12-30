// Takes: movements readable at any instant, and the player that chains them. A
// take: { duration, loops, leadIn, leadOut, poseAt(t) }; a pose:
// { fk: { hp, r }, fingers, expr } in the canonical frame (rig.mjs).
//
// Free entry (leadIn > 0): the first key is not at frame 0. The pose displayed at
// that instant serves as frame 0 and reaches that key in time. Free exit (leadOut):
// after the last key, the character is already joining what follows.
import { propsAt, reverseProps } from './props.mjs';
import * as THREE from 'three';
import { aim, util, isFinger, PARENT, FINGER_BONES } from '../studio/rig.mjs';
import { withBreath } from '../studio/breath.mjs';
import { handRotations, PRESETS } from '../studio/hands.mjs';
import { VARIANTS, IDLE_LOOP, REST, sample, clipLoops } from './motion.mjs';

const { qa, arr } = util;
export const FADE = 0.5; // joining of movements without free entry or exit
const smooth = x => { const s = Math.min(1, Math.max(0, x)); return s * s * (3 - 2 * s); };
const eq = (x, y, z) => arr(new THREE.Quaternion().setFromEuler(new THREE.Euler(x, y, z)));
const IDQ = [0, 0, 0, 1];
const LEGS = ['leftUpperLeg', 'leftLowerLeg', 'leftFoot', 'rightUpperLeg', 'rightLowerLeg', 'rightFoot'];
const LOWER = new Set(['hips', ...LEGS, 'leftToes', 'rightToes']);

// ---- Pose blending ---------------------------------------------------------
// w may exceed 0..1 (extension of a movement).
function slerp(a, b, w) {
  a ??= IDQ; b ??= IDQ;
  let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  const s = d < 0 ? -1 : 1; d = Math.min(1, d * s);
  let ka = 1 - w, kb = w * s;
  if (d < 0.9995) { const th = Math.acos(d), sn = Math.sin(th); ka = Math.sin((1 - w) * th) / sn; kb = s * Math.sin(w * th) / sn; }
  const o = [0, 1, 2, 3].map(i => a[i] * ka + b[i] * kb), l = Math.hypot(...o) || 1;
  return o.map(v => v / l);
}
const mapQ = (a = {}, b = {}, w) => Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])].map(k => [k, slerp(a[k], b[k], w)]));
function lerpPose(a, b, w, clampExpr = true) {
  const expr = {};
  for (const k of new Set([...Object.keys(a.expr ?? {}), ...Object.keys(b.expr ?? {})])) {
    const v = (a.expr?.[k] ?? 0) * (1 - w) + (b.expr?.[k] ?? 0) * w;
    expr[k] = clampExpr ? Math.min(1, Math.max(0, v)) : v;
  }
  return { fk: { hp: a.fk.hp.map((v, i) => v + (b.fk.hp[i] - v) * w), r: mapQ(a.fk.r, b.fk.r, w) }, fingers: mapQ(a.fingers, b.fingers, w), expr };
}
// Adjusts a leg so that its foot reaches `foot`, starting from already blended
// rotations: the knee bends around its axis, then the thigh turns by the smallest
// angle. Nothing is recomputed from scratch, so the leg cannot flip from one frame to
// the next (which an IK whose pole crosses the leg does).
const X = new THREE.Vector3(1, 0, 0);
function fitLeg(rig, fk, side, foot, footQ) {
  const [U, L, F] = ['UpperLeg', 'LowerLeg', 'Foot'].map(b => side + b);
  const l1 = rig.offset[L].length(), l2 = rig.offset[F].length();
  const w = rig.world(fk), A = w.pos[U], parentQ = w.rot[rig.parent[U]];
  const dist = Math.min(l1 + l2 - 1e-7, Math.max(Math.abs(l1 - l2) + 1e-4, foot.distanceTo(A)));
  const want = Math.acos(Math.min(1, Math.max(-1, (dist * dist - l1 * l1 - l2 * l2) / (2 * l1 * l2)))); // 0: straight leg
  let thigh = qa(fk.r[U]), shin = qa(fk.r[L]);
  const a = rig.offset[L];
  for (let i = 0; i < 3; i++) {
    const b = rig.offset[F].clone().applyQuaternion(shin);
    shin = new THREE.Quaternion().setFromAxisAngle(X, want - Math.atan2(a.y * b.z - a.z * b.y, a.y * b.y + a.z * b.z)).multiply(shin);
  }
  const reached = rig.offset[F].clone().applyQuaternion(shin).add(a).applyQuaternion(thigh).applyQuaternion(parentQ).normalize();
  const turn = new THREE.Quaternion().setFromUnitVectors(reached, foot.clone().sub(A).normalize());
  const thighW = turn.multiply(parentQ.clone().multiply(thigh));
  thigh = parentQ.clone().invert().multiply(thighW);
  fk.r[U] = arr(thigh); fk.r[L] = arr(shin);
  fk.r[F] = arr(thighW.multiply(shin).invert().multiply(footQ));
}
const SIDES = ['left', 'right'];
const hasLegs = rig => SIDES.every(s => ['UpperLeg', 'LowerLeg', 'Foot'].every(b => rig.has.has(s + b)));
const legOf = (rig, w, s) => ({ p: w.pos[`${s}Foot`], q: w.rot[`${s}Foot`] });
// Places both feet. The hips go down if a leg is too short, and go up if a knee
// would go below `floor` (lowest allowed height).
function fitLegs(rig, fk, feet, floor = null) {
  const lift = v => { fk.hp = [fk.hp[0], fk.hp[1] + v, fk.hp[2]]; };
  const settle = () => {
    const w = rig.world(fk).pos;
    let over = 0;
    for (const s of SIDES) {
      const A = w[`${s}UpperLeg`], T = feet[s].p, l = rig.offset[`${s}LowerLeg`].length() + rig.offset[`${s}Foot`].length() - 1e-7;
      const flat = Math.hypot(A.x - T.x, A.z - T.z);
      if (flat < l) over = Math.max(over, A.y - T.y - Math.sqrt(l * l - flat * flat));
    }
    if (over > 0) lift(-over);
    for (const s of SIDES) fitLeg(rig, fk, s, feet[s].p, feet[s].q);
  };
  settle();
  if (floor === null) return fk;
  for (let i = 0; i < 6; i++) {
    const w = rig.world(fk).pos, low = floor - Math.min(w.leftLowerLeg.y, w.rightLowerLeg.y);
    if (low < 5e-4) break;
    lift(low); settle();
  }
  return fk;
}
// Blending of two poses: the feet go in a straight line from one support to the
// other. Without it, they slide or go through the floor while the hips go down.
export function mixPose(rig, a, b, w) {
  if (w <= 0) return a;
  if (w >= 1) return b;
  const out = lerpPose(a, b, w);
  if (!hasLegs(rig)) return out;
  const wa = rig.world(a.fk), wb = rig.world(b.fk), feet = {};
  for (const s of SIDES) { const p = legOf(rig, wa, s), q = legOf(rig, wb, s); feet[s] = { p: p.p.clone().lerp(q.p, w), q: p.q.clone().slerp(q.q, w) }; }
  // A foot that tips onto its toes is raised: its toes stay above the floor.
  if (rig.has.has('leftToes') && rig.has.has('rightToes')) for (const s of SIDES) {
    const low = Math.min(wa.pos[`${s}Toes`].y, wb.pos[`${s}Toes`].y), y = rig.offset[`${s}Toes`].clone().applyQuaternion(feet[s].q).y + feet[s].p.y;
    if (y < low) feet[s].p.y += low - y;
  }
  const knee = x => Math.min(x.pos.leftLowerLeg.y, x.pos.rightLowerLeg.y);
  fitLegs(rig, out.fk, feet, Math.min(knee(wa), knee(wb)));
  return out;
}

const DT = 1 / 60, REACH = 0.12, TURN = 0.35, SHIFT = 0.06;
const reach = t => REACH * Math.tanh(t / REACH); // extension that quickly fades out
const soft = (v, max) => max * Math.tanh(v / max);
// Extends a movement measured between p and q (1/60 s apart), k times further
// (negative k: backwards). Each bone is limited to a small angle, and the legs follow
// the feet: the speed of an almost straight knee is huge and makes no sense when
// extended.
function extend(rig, p, q, k) {
  const out = lerpPose(p, q, 0), along = (a = IDQ, b = IDQ) => {
    const th = 2 * Math.acos(Math.min(1, Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3])));
    return th < 1e-5 ? a : slerp(a, b, soft(k * th, TURN) / th);
  };
  const LEG = new Set(LEGS), all = (a = {}, b = {}) => Object.fromEntries(Object.keys(a).map(n => [n, along(a[n], b[n])]));
  const shift = (a, b) => { const d = b.map((v, i) => v - a[i]), l = Math.hypot(...d); return l < 1e-7 ? a.slice() : a.map((v, i) => v + d[i] * soft(k * l, SHIFT) / l); };
  out.fk = { hp: shift(p.fk.hp, q.fk.hp), r: all(p.fk.r, q.fk.r) };
  out.fingers = all(p.fingers, q.fingers);
  if (!hasLegs(rig)) return out;
  for (const n of LEG) out.fk.r[n] = p.fk.r[n] ?? IDQ;
  const wp = rig.world(p.fk), wq = rig.world(q.fk), feet = {};
  for (const s of SIDES) {
    const a = legOf(rig, wp, s), b = legOf(rig, wq, s);
    feet[s] = { p: new THREE.Vector3(...shift(a.p.toArray(), b.p.toArray())), q: qa(along(a.q.toArray(), b.q.toArray())) };
  }
  fitLegs(rig, out.fk, feet);
  return out;
}
// Smooth joining: the movement being left carries on by its momentum while what
// follows takes over. from: { pose, next } (next: 1/60 s later).
function carry(rig, from, t) { return from.next && t > 0 ? extend(rig, from.pose, from.next, reach(t) / DT) : from.pose; }
// Pose of a take during its entry: before the first key, we already arrive there at
// the speed at which the movement leaves it.
function entering(rig, take, t) {
  if (!(take.leadIn > 0) || t >= take.leadIn) return take.poseAt(t);
  return extend(rig, take.poseAt(take.leadIn), take.poseAt(take.leadIn + DT), -reach(take.leadIn - t) / DT);
}
export function blendInto(rig, from, take, t, blend) {
  const T = take.leadIn > 0 ? take.leadIn : blend;
  if (!from || t >= T) return take.poseAt(t);
  return mixPose(rig, carry(rig, from, t), entering(rig, take, t), smooth(t / T));
}
const moment = (take, t) => ({ pose: take.poseAt(t), next: take.poseAt(t + DT) });

// Pose of an animation at time t, linked to what precedes and follows it. In the
// middle, returns null: the animation alone decides.
export function linkedPose(rig, take, t, { before = null, after = null } = {}) {
  if (before && take.leadIn > 0 && t < take.leadIn) return blendInto(rig, before, take, t, take.leadIn);
  const exit = take.duration - take.leadOut;
  if (after && take.leadOut > 0 && t > exit) {
    const last = { pose: take.poseAt(exit), next: take.poseAt(exit - DT) };
    last.next = extend(rig, last.pose, last.next, -1); // momentum measured just before the last key
    return mixPose(rig, carry(rig, last, t - exit), after, smooth((t - exit) / take.leadOut));
  }
  return null;
}

// ---- Takes -------------------------------------------------------------------
export function restPose(rig) {
  const fk = rig.restFk();
  for (const [b, e] of Object.entries(REST)) if (rig.has.has(b)) fk.r[b] = eq(...e);
  return { fk, fingers: { ...handRotations(rig, 'left', PRESETS.relaxed), ...handRotations(rig, 'right', PRESETS.relaxed) }, expr: {} };
}

// Lowers or raises the body so that its lowest point touches the floor.
function ground(rig, pose, clearance) {
  const { pos } = rig.world(pose.fk);
  const low = Math.min(...Object.entries(clearance).filter(([b]) => pos[b]).map(([b, c]) => pos[b].y - c));
  pose.fk.hp[1] -= low;
  return pose;
}
function place(rig, pose, targets) {
  const w = rig.world(pose.fk), ik = rig.ikFromFk(pose.fk), k = rig.legLength / 0.8;
  for (const side of ['left', 'right']) {
    const m = side === 'left' ? 1 : -1, t = targets(side, w.pos, m, k);
    if (t.hand) ik[`${side}Hand`] = { p: arr(t.hand), q: eq(...t.turn) };
    if (t.elbow) ik[`${side}Elbow`] = arr(t.elbow);
  }
  const solved = rig.solve(ik).r;
  for (const side of ['left', 'right']) for (const b of ['UpperArm', 'LowerArm', 'Hand']) pose.fk.r[side + b] = solved[side + b];
  return pose;
}
const V = (x, y, z) => new THREE.Vector3(x, y, z);
// Legs given by directions (canonical frame), whatever the proportions of the model.
// legs: { side: { thigh, shin, toes, sole } }; toes: direction of the foot, sole: where
// its top faces (null: pointed foot, in line with the shin).
function legsAlong(rig, pose, legs) {
  const W = {}, Y = V(0, 1, 0), Z = V(0, 0, 1);
  for (const side of ['left', 'right']) {
    const { thigh, shin, toes = null, top = null } = legs[side], t = V(...thigh).normalize(), s = V(...shin).normalize();
    W[`${side}UpperLeg`] = aim(rig.offset[`${side}LowerLeg`], Z, t, s.clone().negate());
    W[`${side}LowerLeg`] = aim(rig.offset[`${side}Foot`], Z, s, t);
    W[`${side}Foot`] = aim(Z, Y, toes ? V(...toes) : s, top ? V(...top) : t);
  }
  pose.fk = rig.setWorldRotations(pose.fk, W);
  return pose;
}

// Provided base poses, computed from the model's proportions.
export const POSES = {
  stand: { label: 'Debout' },
  kneel: {
    label: 'Assise sur les talons',
    build(rig) {
      const p = restPose(rig);
      Object.assign(p.fk.r, {
        leftUpperLeg: eq(-1.3, 0, 0.1), rightUpperLeg: eq(-1.3, 0, -0.1),
        leftLowerLeg: eq(2.82, 0, 0), rightLowerLeg: eq(2.82, 0, 0), leftFoot: eq(1.2, 0, 0), rightFoot: eq(1.2, 0, 0),
        spine: eq(0.04, 0, 0), head: eq(0.03, 0, 0),
      });
      const c = rig.legLength * 0.06;
      ground(rig, p, { leftLowerLeg: c, leftFoot: c * 0.9 });
      return place(rig, p, (side, w, m, k) => ({
        hand: w[`${side}UpperLeg`].clone().lerp(w[`${side}LowerLeg`], 0.62).add(V(-0.01 * m, 0.095 * k, 0)),
        turn: [0.25, -1.15 * m, -0.1 * m], elbow: w[`${side}LowerArm`].clone().add(V(0.25 * m, 0, -0.35)),
      }));
    },
  },
  sit: {
    label: 'Assise au sol',
    build(rig) {
      const p = restPose(rig);
      Object.assign(p.fk.r, {
        hips: eq(-0.1, 0, 0), spine: eq(0.2, 0, 0), chest: eq(0.12, 0, 0), head: eq(-0.12, 0, 0),
      });
      // Buttocks and feet both on the floor: the knees follow.
      const L = rig.legLength, ik = rig.ikFromFk(p.fk);
      ik.hips.p = [0, L * 0.195, ik.hips.p[2]];
      for (const [side, m] of [['left', 1], ['right', -1]]) {
        ik[`${side}Foot`] = { p: [0.115 * L * m, rig.rest.leftFoot[1], 0.5 * L], q: [0, 0, 0, 1] };
        ik[`${side}Knee`] = [0.14 * L * m, 2 * L, 0.6 * L];
      }
      p.fk = rig.solve(ik);
      return place(rig, p, (side, w, m, k) => ({
        hand: w[`${side}LowerLeg`].clone().add(V(-0.015 * m, 0.055 * k, 0.02 * k)),
        turn: [0.5, -1.2 * m, -0.15 * m], elbow: w[`${side}LowerArm`].clone().add(V(0.3 * m, -0.2, -0.1)),
      }));
    },
  },
  kneelUp: {
    label: 'À genoux, buste droit',
    build(rig) {
      // Heels up, toes bent: only the toes and the ball of the foot touch the floor.
      const p = restPose(rig), heel = 1.36, leg = m => ({ thigh: [0.1 * m, -1, 0.03], shin: [0.05 * m, 0.17, -1], toes: [0, -Math.sin(heel), Math.cos(heel)], top: [0, Math.cos(heel), Math.sin(heel)] });
      legsAlong(rig, p, { left: leg(1), right: leg(-1) });
      for (const b of ['leftToes', 'rightToes']) if (rig.has.has(b)) p.fk.r[b] = eq(-1.15, 0, 0);
      const c = rig.legLength * 0.06;
      return ground(rig, p, { leftLowerLeg: c, leftToes: c * 0.45 });
    },
  },
  sitSide: {
    label: 'Assise, jambes sur le côté',
    build(rig) {
      const p = restPose(rig);
      Object.assign(p.fk.r, { hips: eq(0, 0.12, -0.06), spine: eq(0.05, -0.04, 0.05), chest: eq(0.03, -0.04, 0.03), head: eq(0, -0.04, -0.02) });
      legsAlong(rig, p, {
        // Relaxed ankles: without `toes`, the foot would carry on past the line of the shin.
        left: { thigh: [0.62, -0.1, 0.8], shin: [-0.93, -0.06, -0.12], toes: [-0.85, 0, 0.53], top: [0.93, 0.06, 0.12] },
        right: { thigh: [-0.12, -0.06, 1], shin: [-0.62, -0.1, -0.8], toes: [-0.95, 0, 0.22], top: [0.62, 0.1, 0.8] },
      });
      const c = rig.legLength * 0.06;
      ground(rig, p, { hips: rig.legLength * 0.12, leftLowerLeg: c, rightLowerLeg: c, leftFoot: c, rightFoot: c, leftToes: c * 0.45, rightToes: c * 0.45 });
      return place(rig, p, (side, w, m, k) => ({
        hand: w[`${side}UpperLeg`].clone().lerp(w[`${side}LowerLeg`], side === 'left' ? 0.5 : 0.62).add(V(0, 0.09 * k, 0)),
        turn: [0.2, -1.2 * m, -0.05 * m], elbow: w[`${side}LowerArm`].clone().add(V(0.25 * m, 0, -0.3)),
      }));
    },
  },
  sitCross: {
    label: 'Assise en tailleur',
    build(rig) {
      const p = restPose(rig);
      Object.assign(p.fk.r, { hips: eq(-0.08, 0, 0), spine: eq(0.1, 0, 0), chest: eq(0.06, 0, 0), head: eq(-0.04, 0, 0) });
      legsAlong(rig, p, {
        // Feet rest on their outer edge, at a right angle to the shin (as when standing), not in line with it.
        left: { thigh: [0.76, 0.1, 0.64], shin: [-0.93, -0.22, -0.31], toes: [-0.38, 0, 0.92], top: [0.93, 0.22, 0.31] },
        right: { thigh: [-0.72, 0.1, 0.69], shin: [0.95, -0.22, 0.2], toes: [-0.1, 0, 0.99], top: [-0.95, 0.22, -0.2] },
      });
      const c = rig.legLength * 0.06;
      ground(rig, p, { hips: rig.legLength * 0.12, leftLowerLeg: c, rightLowerLeg: c, leftFoot: c, rightFoot: c, leftToes: c, rightToes: c });
      return place(rig, p, (side, w, m, k) => ({
        hand: w[`${side}UpperLeg`].clone().lerp(w[`${side}LowerLeg`], 0.78).add(V(-0.02 * m, 0.08 * k, 0.01)),
        turn: [0.3, -0.95 * m, -0.1 * m], elbow: w[`${side}LowerArm`].clone().add(V(0.28 * m, 0, -0.2)),
      }));
    },
  },
};

// Frozen pose that breathes.
export function stillTake(pose, rig, meta = {}) {
  const a = { duration: 4.2, loop: true, breath: { on: true, intensity: 1, bpm: 14 } };
  return { duration: a.duration, loops: true, leadIn: 0, leadOut: 0, ...meta, poseAt: t => ({ ...pose, fk: withBreath(a, pose.fk, t, rig.order) }) };
}
export function poseTake(id, rig) {
  const def = POSES[id];
  if (!def) throw new Error(`pose inconnue : ${id}`);
  return def.build ? stillTake(def.build(rig), rig) : builtinTake(IDLE_LOOP, rig, { loops: true });
}
// Built-in movement: offset from rest. `offsets` allows applying it on any pose
// (looking around, kneeling).
export function builtinTake(def, rig, { loops = false } = {}) {
  const rest = restPose(rig), D = def.duration;
  const bones = Object.keys(def.bones).filter(b => rig.has.has(b));
  const expr = t => {
    const e = Object.fromEntries(Object.entries(def.face ?? {}).map(([k, keys]) => [k, sample(keys, t)[0]]));
    for (const [a, b] of def.closeEyes ?? []) e.blink = Math.max(e.blink ?? 0, smooth((t - a) / 0.2) * smooth((b - t) / 0.2));
    return e;
  };
  const clamp = t => (loops ? ((t % D) + D) % D : Math.min(D, Math.max(0, t)));
  return {
    duration: D, loops, leadIn: 0, leadOut: 0,
    offsets: t => ({ r: Object.fromEntries(bones.map(b => [b, arr(qa(rest.fk.r[b]).invert().multiply(qa(eq(...sample(def.bones[b], clamp(t)).map((v, i) => v + REST[b][i])))))])), expr: expr(clamp(t)) }),
    poseAt(t) {
      t = clamp(t);
      const r = { ...rest.fk.r };
      for (const b of bones) r[b] = eq(...sample(def.bones[b], t).map((v, i) => v + REST[b][i]));
      return { fk: { hp: rest.fk.hp, r }, fingers: rest.fingers, expr: expr(t) };
    },
  };
}
export const variantTake = (id, rig) => { if (!VARIANTS[id]) throw new Error(`mouvement inconnu : ${id}`); return builtinTake(VARIANTS[id], rig); };

// Displayed state of the model (bones and face), to restore it exactly. A mixer does
// not rewrite a value it believes is already in place: after another pass on the
// skeleton, what it had left must therefore be given back to it.
export function snapshot(vrm) {
  const bones = Object.keys(PARENT).concat(FINGER_BONES, 'leftEye', 'rightEye', 'jaw').map(b => vrm.humanoid.getNormalizedBoneNode(b)).filter(Boolean);
  return { bones: bones.map(n => ({ n, q: n.quaternion.clone(), p: n.position.clone() })), faces: (vrm.expressionManager?.expressions ?? []).map(x => ({ x, w: x.weight })) };
}
export function restore({ bones, faces }) {
  for (const { n, q, p } of bones) { n.quaternion.copy(q); n.position.copy(p); }
  for (const { x, w } of faces) x.weight = w;
}

// Animation file (.vrma, .fbx, .vmd) re-read on the model skeleton.
export function clipTake(clip, vrm, rig, expressions) {
  const rate = 30, n = Math.max(1, Math.round(clip.duration * rate)), D = clip.duration;
  const em = vrm.expressionManager;
  // Reset to rest only once: the mixer only writes the values that change from one
  // frame to the next. Doing it at every frame gave a T pose as soon as the movement
  // stopped.
  const before = snapshot(vrm);
  vrm.humanoid.resetNormalizedPose(); em?.resetValues();
  const mixer = new THREE.AnimationMixer(vrm.scene), action = mixer.clipAction(clip);
  action.setLoop(THREE.LoopOnce, 1); action.clampWhenFinished = true; action.play();
  const frames = [];
  for (let i = 0; i <= n; i++) {
    mixer.setTime(Math.min(D, i / rate));
    const f = rig.readFromVRM(vrm);
    f.expr = {};
    if (em) for (const e of expressions) { const x = em.getExpression(e); if (x?.weight > 1e-3) f.expr[e] = x.weight; }
    frames.push(f);
  }
  action.stop(); mixer.uncacheRoot(vrm.scene); restore(before);
  const lead = clip.userData?.lead;
  return {
    duration: D, loops: clipLoops(clip), leadIn: lead?.in ?? 0, leadOut: lead?.out ?? 0, upper: !!clip.userData?.upper, props: clip.userData?.props,
    poseAt(t) {
      const x = Math.min(n, Math.max(0, t * rate)), i = Math.min(n - 1, Math.floor(x));
      return x === i || n === 0 ? frames[i] : lerpPose(frames[i], frames[i + 1], x - i);
    },
  };
}
export const reverseTake = k => ({ ...k, leadIn: k.leadOut, leadOut: k.leadIn, offsets: undefined, props: reverseProps(k.props, k.duration), poseAt: t => k.poseAt(k.duration - t) });

// Same legs, within 0.4 rad?
function sameLegs(a, b) {
  return LEGS.every(k => k.endsWith('Foot') || 2 * Math.acos(Math.min(1, Math.abs((a.fk.r[k] ?? IDQ).reduce((n, v, i) => n + v * (b.fk.r[k] ?? IDQ)[i], 0)))) < 0.4);
}
// Gesture made standing, replayed in another posture: hips and legs stay in place, the
// lean of the hips moves up into the spine, and an arm only leaves the posture (hands on
// the knees…) as far as the gesture lifts it from rest. So one file serves everywhere.
// Rest of an arm: hanging, or the pose the gesture starts from and comes back to (hand on
// the hip, in a pocket…).
function adaptTake(take, under, rig) {
  const rest = restPose(rig), ARM = side => ['Shoulder', 'UpperArm', 'LowerArm', 'Hand'].map(b => side + b);
  const first = take.poseAt(0).fk.r, last = take.poseAt(take.duration).fk.r, ends = !take.leadIn && !take.leadOut;
  const from = Object.fromEntries(SIDES.map(s => [s, ends && ARM(s).every(b => !first[b] || qa(first[b]).angleTo(qa(last[b])) < 0.1) ? first : rest.fk.r]));
  const off = (r, side, b) => qa(r[side + b]).angleTo(qa(from[side][side + b]));
  return {
    ...take,
    poseAt(t) {
      const b = under(t), p = take.poseAt(t), r = { ...p.fk.r }, fingers = { ...p.fingers };
      for (const k of LOWER) r[k] = b.fk.r[k] ?? IDQ;
      if (r.spine) r.spine = arr(qa(b.fk.r.spine).multiply(qa(p.fk.r.hips)).multiply(qa(p.fk.r.spine)));
      for (const side of SIDES) {
        const w = smooth((Math.max(off(r, side, 'UpperArm'), off(r, side, 'LowerArm')) - 0.15) / 0.5);
        for (const k of ARM(side)) if (r[k]) r[k] = slerp(b.fk.r[k], r[k], w);
        for (const k of Object.keys(fingers)) if (k.startsWith(side)) fingers[k] = slerp(b.fingers[k], fingers[k], w);
      }
      return { fk: { hp: b.fk.hp, r }, fingers, expr: p.expr };
    },
  };
}

// Applies a movement on top of a base pose: offsets (built-in movements), upper body
// only (files, if requested), or adapted by itself when the file allows it (take.upper)
// and the posture is not the one it was made in.
export function layerTake(take, base, { upper = false, rig = null } = {}) {
  const under = t => base.poseAt(base.loops ? t % base.duration : t);
  if (take.offsets) return {
    ...take,
    poseAt(t) {
      const b = under(t), o = take.offsets(t), r = { ...b.fk.r };
      for (const [k, q] of Object.entries(o.r)) r[k] = arr(qa(r[k]).multiply(qa(q)));
      return { fk: { hp: b.fk.hp, r }, fingers: b.fingers, expr: { ...b.expr, ...o.expr } };
    },
  };
  if (take.upper && rig && !sameLegs(take.poseAt(take.leadIn), base.poseAt(0))) return adaptTake(take, under, rig);
  if (!upper) return take;
  return {
    ...take,
    poseAt(t) {
      const b = under(t), p = take.poseAt(t), r = { ...p.fk.r };
      for (const k of LOWER) r[k] = b.fk.r[k] ?? IDQ;
      return { fk: { hp: b.fk.hp, r }, fingers: p.fingers, expr: p.expr };
    },
  };
}
// Computed transition from one pose to the other: the torso leans in the middle.
export function autoMove(rig, from, to, duration) {
  return {
    duration, loops: false, leadIn: 0, leadOut: 0, auto: true,
    poseAt(t) {
      const w = smooth(t / duration), p = mixPose(rig, from.poseAt(0), to.poseAt(0), w);
      const lean = Math.sin(Math.PI * w), r = { ...p.fk.r };
      for (const [b, k] of [['spine', 0.22], ['chest', 0.14], ['head', -0.16]]) if (r[b]) r[b] = arr(qa(r[b]).multiply(qa(eq(k * lean, 0, 0))));
      return { ...p, fk: { hp: p.fk.hp, r } };
    },
  };
}

// ---- Player --------------------------------------------------------------------
export class PosePlayer {
  constructor(rig) { this.rig = rig; this.take = null; this.pose = null; }
  play(take, { blend = FADE, loop = false } = {}) {
    // Momentum: the displayed pose and the one it was about to take 1/60 s later.
    this.from = this.pose ? { pose: this.pose, next: this.prev ? extend(this.rig, this.pose, this.prev.pose, -DT / this.prev.dt) : null } : null;
    Object.assign(this, { take, loop, blend, t: 0, ended: false });
  }
  // Advances by dt seconds. True only once, when what follows must start.
  update(dt) {
    const k = this.take;
    if (!k) return false;
    this.t += dt;
    if (this.loop && this.t >= k.duration) {
      if (k.loops || k.duration < 0.1) this.t %= k.duration; else this.play(k, { loop: true });
    }
    const T = k.leadIn > 0 ? k.leadIn : this.blend;
    if (this.t >= T) this.from = null;
    const pose = this.from ? blendInto(this.rig, this.from, k, this.t, this.blend) : k.poseAt(this.t);
    if (dt > 1e-4) { this.prev = this.pose ? { pose: this.pose, dt } : null; }
    this.pose = pose;
    if (this.loop || this.ended || this.t < k.duration - this.tail) return false;
    this.ended = true;
    return true;
  }
  // Objects held at this moment.
  get props() { return propsAt(this.take?.props, this.t); }
  // End of the take left to the joining with what follows.
  get tail() { const k = this.take; return k.auto ? 0 : k.leadOut > 0 ? k.leadOut : Math.min(FADE, k.duration / 3); }
}
export { moment, isFinger, fitLegs };
