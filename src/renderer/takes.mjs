// Prises : mouvements lisibles à n'importe quel instant, et lecteur qui les
// enchaîne. Une prise : { duration, loops, leadIn, leadOut, poseAt(t) } ; une
// pose : { fk: { hp, r }, fingers, expr } dans le repère canonique (rig.mjs).
//
// Entrée libre (leadIn > 0) : la première clé n'est pas à l'image 0. La pose
// affichée à cet instant sert d'image 0 et rejoint cette clé à temps. Sortie
// libre (leadOut) : après la dernière clé, le personnage rejoint déjà la suite.
import * as THREE from 'three';
import { util, isFinger, PARENT, FINGER_BONES } from '../studio/rig.mjs';
import { withBreath } from '../studio/breath.mjs';
import { handRotations, PRESETS } from '../studio/hands.mjs';
import { VARIANTS, IDLE_LOOP, REST, sample, clipLoops } from './motion.mjs';

const { qa, arr } = util;
export const FADE = 0.5; // raccord des mouvements sans entrée ni sortie libre
const smooth = x => { const s = Math.min(1, Math.max(0, x)); return s * s * (3 - 2 * s); };
const eq = (x, y, z) => arr(new THREE.Quaternion().setFromEuler(new THREE.Euler(x, y, z)));
const IDQ = [0, 0, 0, 1];
const LEGS = ['leftUpperLeg', 'leftLowerLeg', 'leftFoot', 'rightUpperLeg', 'rightLowerLeg', 'rightFoot'];
const LOWER = new Set(['hips', ...LEGS, 'leftToes', 'rightToes']);

// ---- Mélange de poses ---------------------------------------------------------
// w peut dépasser 0..1 (prolongement d'un mouvement).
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
// Ajuste une jambe pour que son pied atteigne `foot`, à partir de rotations déjà
// mélangées : le genou plie autour de son axe, puis la cuisse tourne du plus petit
// angle. Rien n'est recalculé de zéro, donc la jambe ne peut pas se retourner
// d'une image à l'autre (ce que fait une IK dont le pôle traverse la jambe).
const X = new THREE.Vector3(1, 0, 0);
function fitLeg(rig, fk, side, foot, footQ) {
  const [U, L, F] = ['UpperLeg', 'LowerLeg', 'Foot'].map(b => side + b);
  const l1 = rig.offset[L].length(), l2 = rig.offset[F].length();
  const w = rig.world(fk), A = w.pos[U], parentQ = w.rot[rig.parent[U]];
  const dist = Math.min(l1 + l2 - 1e-7, Math.max(Math.abs(l1 - l2) + 1e-4, foot.distanceTo(A)));
  const want = Math.acos(Math.min(1, Math.max(-1, (dist * dist - l1 * l1 - l2 * l2) / (2 * l1 * l2)))); // 0 : jambe tendue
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
// Place les deux pieds. Les hanches descendent si une jambe est trop courte, et
// montent si un genou passerait sous `floor` (hauteur la plus basse admise).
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
// Mélange de deux poses : les pieds vont en ligne droite d'un appui à l'autre.
// Sans cela, ils glissent ou traversent le sol pendant que les hanches descendent.
export function mixPose(rig, a, b, w) {
  if (w <= 0) return a;
  if (w >= 1) return b;
  const out = lerpPose(a, b, w);
  if (!hasLegs(rig)) return out;
  const wa = rig.world(a.fk), wb = rig.world(b.fk), feet = {};
  for (const s of SIDES) { const p = legOf(rig, wa, s), q = legOf(rig, wb, s); feet[s] = { p: p.p.clone().lerp(q.p, w), q: p.q.clone().slerp(q.q, w) }; }
  // Un pied qui bascule sur la pointe se lève : ses orteils restent hors du sol.
  if (rig.has.has('leftToes') && rig.has.has('rightToes')) for (const s of SIDES) {
    const low = Math.min(wa.pos[`${s}Toes`].y, wb.pos[`${s}Toes`].y), y = rig.offset[`${s}Toes`].clone().applyQuaternion(feet[s].q).y + feet[s].p.y;
    if (y < low) feet[s].p.y += low - y;
  }
  const knee = x => Math.min(x.pos.leftLowerLeg.y, x.pos.rightLowerLeg.y);
  fitLegs(rig, out.fk, feet, Math.min(knee(wa), knee(wb)));
  return out;
}

const DT = 1 / 60, REACH = 0.12, TURN = 0.35, SHIFT = 0.06;
const reach = t => REACH * Math.tanh(t / REACH); // prolongement qui s'épuise vite
const soft = (v, max) => max * Math.tanh(v / max);
// Prolonge un mouvement mesuré entre p et q (écart de 1/60 s), k fois plus loin
// (k négatif : vers l'arrière). Chaque os est limité à un petit angle, et les
// jambes suivent les pieds : la vitesse d'un genou presque tendu est immense et
// n'a pas de sens prolongée.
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
// Raccord sans à-coup : le mouvement quitté continue sur sa lancée pendant que
// la suite prend le dessus. from : { pose, next } (next : 1/60 s plus tard).
function carry(rig, from, t) { return from.next && t > 0 ? extend(rig, from.pose, from.next, reach(t) / DT) : from.pose; }
// Pose d'une prise pendant son entrée : avant la première clé, on y arrive déjà
// à la vitesse à laquelle le mouvement en repart.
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

// Pose d'une animation à l'instant t, reliée à ce qui la précède et la suit.
// Au milieu, renvoie null : l'animation seule décide.
export function linkedPose(rig, take, t, { before = null, after = null } = {}) {
  if (before && take.leadIn > 0 && t < take.leadIn) return blendInto(rig, before, take, t, take.leadIn);
  const exit = take.duration - take.leadOut;
  if (after && take.leadOut > 0 && t > exit) {
    const last = { pose: take.poseAt(exit), next: take.poseAt(exit - DT) };
    last.next = extend(rig, last.pose, last.next, -1); // élan mesuré juste avant la dernière clé
    return mixPose(rig, carry(rig, last, t - exit), after, smooth((t - exit) / take.leadOut));
  }
  return null;
}

// ---- Prises -------------------------------------------------------------------
export function restPose(rig) {
  const fk = rig.restFk();
  for (const [b, e] of Object.entries(REST)) if (rig.has.has(b)) fk.r[b] = eq(...e);
  return { fk, fingers: { ...handRotations(rig, 'left', PRESETS.relaxed), ...handRotations(rig, 'right', PRESETS.relaxed) }, expr: {} };
}

// Descend ou monte le corps pour que son point le plus bas touche le sol.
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

// Poses de base fournies, calculées sur les proportions du modèle.
export const POSES = {
  stand: { label: 'Debout' },
  kneel: {
    label: 'À genoux',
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
        leftUpperLeg: eq(-2.2, 0, 0.05), rightUpperLeg: eq(-2.2, 0, -0.05),
        leftLowerLeg: eq(1.75, 0, 0), rightLowerLeg: eq(1.75, 0, 0), leftFoot: eq(0.35, 0, 0), rightFoot: eq(0.35, 0, 0),
        spine: eq(0.16, 0, 0), chest: eq(0.1, 0, 0), head: eq(-0.12, 0, 0),
      });
      ground(rig, p, { hips: rig.legLength * 0.1, leftFoot: rig.rest.leftFoot[1] });
      return place(rig, p, (side, w, m, k) => ({
        hand: w[`${side}LowerLeg`].clone().add(V(-0.015 * m, 0.055 * k, 0.02 * k)),
        turn: [0.5, -1.2 * m, -0.15 * m], elbow: w[`${side}LowerArm`].clone().add(V(0.3 * m, -0.2, -0.1)),
      }));
    },
  },
};

// Pose figée qui respire.
export function stillTake(pose, rig, meta = {}) {
  const a = { duration: 4.2, loop: true, breath: { on: true, intensity: 1, bpm: 14 } };
  return { duration: a.duration, loops: true, leadIn: 0, leadOut: 0, ...meta, poseAt: t => ({ ...pose, fk: withBreath(a, pose.fk, t, rig.order) }) };
}
export function poseTake(id, rig) {
  const def = POSES[id];
  if (!def) throw new Error(`pose inconnue : ${id}`);
  return def.build ? stillTake(def.build(rig), rig) : builtinTake(IDLE_LOOP, rig, { loops: true });
}
// Mouvement intégré : écart par rapport au repos. `offsets` permet de le poser
// sur n'importe quelle pose (regarder autour, à genoux).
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

// État affiché du modèle (os et visage), pour le remettre exactement. Un mixer ne
// réécrit pas une valeur qu'il croit déjà en place : après un autre passage sur le
// squelette, il faut donc lui rendre ce qu'il avait laissé.
export function snapshot(vrm) {
  const bones = Object.keys(PARENT).concat(FINGER_BONES, 'leftEye', 'rightEye', 'jaw').map(b => vrm.humanoid.getNormalizedBoneNode(b)).filter(Boolean);
  return { bones: bones.map(n => ({ n, q: n.quaternion.clone(), p: n.position.clone() })), faces: (vrm.expressionManager?.expressions ?? []).map(x => ({ x, w: x.weight })) };
}
export function restore({ bones, faces }) {
  for (const { n, q, p } of bones) { n.quaternion.copy(q); n.position.copy(p); }
  for (const { x, w } of faces) x.weight = w;
}

// Fichier d'animation (.vrma, .fbx, .vmd) relu sur le squelette du modèle.
export function clipTake(clip, vrm, rig, expressions) {
  const rate = 30, n = Math.max(1, Math.round(clip.duration * rate)), D = clip.duration;
  const em = vrm.expressionManager;
  // Remis au repos une seule fois : le mixer n'écrit que les valeurs qui changent
  // d'une image à l'autre. Le refaire à chaque image donnait une pose en T dès
  // que le mouvement s'arrêtait.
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
    duration: D, loops: clipLoops(clip), leadIn: lead?.in ?? 0, leadOut: lead?.out ?? 0,
    poseAt(t) {
      const x = Math.min(n, Math.max(0, t * rate)), i = Math.min(n - 1, Math.floor(x));
      return x === i || n === 0 ? frames[i] : lerpPose(frames[i], frames[i + 1], x - i);
    },
  };
}
export const reverseTake = k => ({ ...k, leadIn: k.leadOut, leadOut: k.leadIn, offsets: undefined, poseAt: t => k.poseAt(k.duration - t) });

// Pose un mouvement par-dessus une pose de base : écarts (mouvements intégrés),
// ou haut du corps seulement (fichiers, si demandé).
export function layerTake(take, base, { upper = false } = {}) {
  const under = t => base.poseAt(base.loops ? t % base.duration : t);
  if (take.offsets) return {
    ...take,
    poseAt(t) {
      const b = under(t), o = take.offsets(t), r = { ...b.fk.r };
      for (const [k, q] of Object.entries(o.r)) r[k] = arr(qa(r[k]).multiply(qa(q)));
      return { fk: { hp: b.fk.hp, r }, fingers: b.fingers, expr: { ...b.expr, ...o.expr } };
    },
  };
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
// Passage calculé d'une pose à l'autre : le buste se penche au milieu.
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

// ---- Lecteur --------------------------------------------------------------------
export class PosePlayer {
  constructor(rig) { this.rig = rig; this.take = null; this.pose = null; }
  play(take, { blend = FADE, loop = false } = {}) {
    // Élan : la pose affichée et celle qu'elle allait prendre 1/60 s plus tard.
    this.from = this.pose ? { pose: this.pose, next: this.prev ? extend(this.rig, this.pose, this.prev.pose, -DT / this.prev.dt) : null } : null;
    Object.assign(this, { take, loop, blend, t: 0, ended: false });
  }
  // Avance de dt secondes. Vrai une seule fois, quand la suite doit commencer.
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
  // Fin de la prise laissée au raccord avec la suite.
  get tail() { const k = this.take; return k.auto ? 0 : k.leadOut > 0 ? k.leadOut : Math.min(FADE, k.duration / 3); }
}
export { moment, isFinger };
