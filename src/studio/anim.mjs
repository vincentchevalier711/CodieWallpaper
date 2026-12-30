// Data of an animation and interpolation between keys.
//
// Project (.codieanim, JSON):
//   { format: 'codie-anim', version: 1, name, fps, duration, loop, mode: 'ik'|'fk',
//     interpolation: 'smooth'|'linear'|'step',
//     keys: [ { t, body, fingers: { bone: quat }, expr: { name: 0..1 } } ],
//     edges: { in, out }: poses that precede and follow (refs), in the format of a key.
//     They are only used to set the speed at the first and last keys. }
// `fps` only serves the editing grid: playback and export stay at real speed (keys
// are stored in seconds).
// `body` follows `mode`: FK { hp, r } or IK (see rig.mjs).
import * as THREE from 'three';
import { util } from './rig.mjs';

const { qa, va, arr } = util;
export const EXPRESSIONS = ['happy', 'angry', 'sad', 'relaxed', 'surprised', 'aa', 'ih', 'ou', 'ee', 'oh', 'blink', 'blinkLeft', 'blinkRight'];
export const EXPRESSION_LABEL = { happy: 'Joie', angry: 'Colère', sad: 'Tristesse', relaxed: 'Détente', surprised: 'Surprise', aa: 'Bouche A', ih: 'Bouche I', ou: 'Bouche OU', ee: 'Bouche É', oh: 'Bouche O', blink: 'Yeux fermés', blinkLeft: 'Clin d’œil G', blinkRight: 'Clin d’œil D' };

export function newAnimation(rig, { fps = 12, duration = 3, mode = 'ik' } = {}) {
  const fk = rig.restFk();
  return {
    format: 'codie-anim', version: 1, name: 'Nouvelle animation', fps, duration, loop: true, mode,
    interpolation: 'smooth', category: 'idle',
    keys: [{ t: 0, body: mode === 'ik' ? rig.ikFromFk(fk) : fk, fingers: {}, expr: {} }],
  };
}

export const frameOf = (anim, t) => Math.round(t * anim.fps);
export const timeOf = (anim, f) => f / anim.fps;
export const frameCount = anim => Math.round(anim.duration * anim.fps);
export const sortKeys = anim => anim.keys.sort((a, b) => a.t - b.t);
export const keyAt = (anim, t) => anim.keys.find(k => Math.abs(k.t - t) < 0.5 / anim.fps) ?? null;

// Free entry and exit (seconds), without loop: the time before the first key and
// after the last one. The character leaves its current pose and joins what follows
// during this time. A key at frame 0 or at the end removes them.
export function leadOf(anim) {
  if (anim.loop || !anim.keys.length) return { in: 0, out: 0 };
  const first = anim.keys[0].t, last = anim.keys.at(-1).t, eps = 0.5 / anim.fps, r = v => Math.round(v * 1e4) / 1e4;
  const single = anim.keys.length === 1 && first < eps; // a single key at the start: held pose
  return { in: first > eps && first < anim.duration ? r(first) : 0, out: !single && anim.duration - last > eps ? r(anim.duration - last) : 0 };
}

// ---- Interpolation ------------------------------------------------------------
// Hermite with Catmull-Rom tangents, non-regular keys.
// At the end of a free entry or exit, the movement does not stop: the tangent follows
// the segment (open). If the neighbouring pose is known (near), it counts too:
// leaving from a pose identical to the key gives a gentle start.
const ease = (a, b) => (a * b <= 0 ? 0 : 2 * a * b / (a + b));
function hermite(p0, p1, p2, p3, t0, t1, t2, t3, t, open = {}) {
  const h = t2 - t1, s = (t - t1) / h;
  const m1 = open.nearIn && p0 !== null ? ease((p1 - p0) / (t1 - t0), (p2 - p1) / h) * h : p0 === null ? (open.in ? p2 - p1 : 0) : (p2 - p0) / (t2 - t0) * h;
  const m2 = open.nearOut && p3 !== null ? ease((p2 - p1) / h, (p3 - p2) / (t3 - t2)) * h : p3 === null ? (open.out ? p2 - p1 : 0) : (p3 - p1) / (t3 - t1) * h;
  const s2 = s * s, s3 = s2 * s;
  return (2 * s3 - 3 * s2 + 1) * p1 + (s3 - 2 * s2 + s) * m1 + (-2 * s3 + 3 * s2) * p2 + (s3 - s2) * m2;
}

function lerpArr(vals, times, t, mode, isQuat, open) {
  const [a0, a1, a2, a3] = vals;
  if (isQuat) {
    // Same hemisphere as a1 to avoid flips.
    const align = q => (q && q[0] * a1[0] + q[1] * a1[1] + q[2] * a1[2] + q[3] * a1[3] < 0 ? q.map(x => -x) : q);
    vals = [align(a0), a1, align(a2), align(a3)];
  }
  const [b0, b1, b2, b3] = vals;
  const [t0, t1, t2, t3] = times;
  let out;
  if (mode === 'step') out = b1.slice();
  else if (mode === 'linear') { const s = (t - t1) / (t2 - t1); out = b1.map((v, i) => v + (b2[i] - v) * s); }
  else out = b1.map((v, i) => hermite(b0 ? b0[i] : null, v, b2[i], b3 ? b3[i] : null, t0, t1, t2, t3, t, open));
  if (isQuat) { const l = Math.hypot(...out) || 1; out = out.map(x => x / l); }
  return out;
}

const IDQ = [0, 0, 0, 1];
// Generic blend of two pose structures (nested objects of arrays).
// Arrays of length 4 are quaternions, of length 3 positions, numbers are expression
// weights. A null neighbour (n0, n3) means "no key on that side": it must stay null down
// to the bones, for a flat tangent. A bone missing from an existing key is at rest.
function blend(nodes, times, t, mode, open) {
  const [n0, n1, n2, n3] = nodes;
  if (Array.isArray(n1) || Array.isArray(n2)) {
    const len = (n1 ?? n2).length;
    const def = len === 4 ? IDQ : null;
    const g = n => (Array.isArray(n) ? n : n === null ? null : def);
    const a1 = g(n1) ?? n2, a2 = g(n2) ?? n1;
    return lerpArr([g(n0), a1, a2, g(n3)], times, t, mode, len === 4, open);
  }
  if (typeof n1 === 'number' || typeof n2 === 'number') {
    const v = x => (typeof x === 'number' ? x : 0);
    return lerpArr([n0 == null ? null : [v(n0)], [v(n1)], [v(n2)], n3 == null ? null : [v(n3)]], times, t, mode, false, open)[0];
  }
  const out = {};
  const keys = new Set([...Object.keys(n1 ?? {}), ...Object.keys(n2 ?? {})]);
  for (const k of keys) out[k] = blend(nodes.map(n => (n === null ? null : n?.[k])), times, t, mode, open);
  return out;
}

// Pose (body, fingers, expr) at time t.
export function evaluate(anim, t) {
  let keys = anim.keys;
  if (!keys.length) return null;
  const D = anim.duration;
  // When looping, the end is the beginning: a key set at t = duration (often a copy of
  // the first one) does not count, otherwise the tangent at the start runs away.
  // Keys beyond the duration are ignored.
  if (anim.loop && keys.length > 1) {
    const inside = keys.filter(k => k.t < D - 1e-6);
    if (inside.length) keys = inside;
  }
  if (keys.length === 1) return structuredClone({ body: keys[0].body, fingers: keys[0].fingers, expr: keys[0].expr });
  const at = i => {
    // Extended index (loop): key + time offset.
    const n = keys.length;
    if (anim.loop) {
      const w = Math.floor(i / n), j = ((i % n) + n) % n;
      return { k: keys[j], t: keys[j].t + w * D };
    }
    if (i < 0 || i >= n) return null;
    return { k: keys[i], t: keys[i].t };
  };
  let tt = t;
  if (anim.loop) tt = ((t % D) + D) % D;
  // Segment [i, i+1] that contains tt.
  let i = keys.findLastIndex(k => k.t <= tt + 1e-9);
  if (!anim.loop) {
    if (i < 0) return structuredClone(pick(keys[0]));
    if (i >= keys.length - 1) return structuredClone(pick(keys.at(-1)));
  } else if (i < 0) { i = -1; } // between the last key (previous loop) and the first one
  const lead = leadOf(anim), open = { in: lead.in > 0, out: lead.out > 0 };
  let k0 = at(i - 1), k3 = at(i + 2);
  const k1 = at(i), k2 = at(i + 1);
  if (!k0 && open.in && anim.edges?.in) { k0 = { k: anim.edges.in, t: 0 }; open.nearIn = true; }
  if (!k3 && open.out && anim.edges?.out) { k3 = { k: anim.edges.out, t: D }; open.nearOut = true; }
  const mode = anim.interpolation ?? 'smooth';
  const times = [k0?.t ?? 0, k1.t, k2.t, k3?.t ?? 0];
  // When looping, the last key joins the first one at t = D.
  if (k2.t - k1.t < 1e-6) return structuredClone(pick(k1.k));
  const parts = ['body', 'fingers', 'expr'];
  const out = {};
  for (const p of parts) out[p] = blend([k0 ? k0.k[p] : null, k1.k[p], k2.k[p], k3 ? k3.k[p] : null], times, tt, mode, open);
  return out;
}
const pick = k => ({ body: k.body, fingers: k.fingers, expr: k.expr });

// Body pose in FK at time t, whatever the mode.
export function fkAt(anim, rig, t) {
  const p = evaluate(anim, t);
  if (!p) return null;
  return { fk: anim.mode === 'ik' ? rig.solve(p.body) : p.body, fingers: p.fingers, expr: p.expr };
}

// ---- Mode change -----------------------------------------------------
export function convertMode(anim, rig, mode) {
  if (anim.mode === mode) return;
  for (const k of [...anim.keys, ...Object.values(anim.edges ?? {})]) if (k) k.body = mode === 'ik' ? rig.ikFromFk(k.body) : rig.solve(k.body);
  anim.mode = mode;
}

// ---- Smoothness analysis ----------------------------------------------------
// Speed and acceleration of the extremities, sampled at 60 Hz; reports jolts
// (acceleration peaks) and rotations that are too fast.
export const TRACKED = ['hips', 'head', 'leftHand', 'rightHand', 'leftFoot', 'rightFoot'];
export function analyze(anim, rig, { from = 0, to = anim.duration, rate = 60 } = {}) {
  const dt = 1 / rate, n = Math.max(3, Math.round((to - from) * rate) + 1);
  const pos = {}, rot = {};
  for (const e of TRACKED) { pos[e] = []; }
  const bones = rig.order.filter(b => !b.includes('Thumb') && !b.includes('Index') && !b.includes('Middle') && !b.includes('Ring') && !b.includes('Little'));
  for (const b of bones) rot[b] = [];
  for (let i = 0; i < n; i++) {
    const s = fkAt(anim, rig, from + i * dt);
    const w = rig.world(s.fk, s.fingers);
    for (const e of TRACKED) if (w.pos[e]) pos[e].push(w.pos[e].clone());
    for (const b of bones) rot[b].push(qa(s.fk.r?.[b]));
  }
  const report = { rate, effectors: {}, spikes: [], fastRotations: [] };
  for (const e of TRACKED) {
    const p = pos[e];
    if (p.length < 3) continue;
    const v = [], a = [];
    for (let i = 1; i < p.length; i++) v.push(p[i].distanceTo(p[i - 1]) / dt);
    for (let i = 1; i < p.length - 1; i++) a.push(p[i + 1].clone().add(p[i - 1]).sub(p[i].clone().multiplyScalar(2)).length() / (dt * dt));
    const maxV = Math.max(...v), meanA = a.reduce((s, x) => s + x, 0) / a.length, maxA = Math.max(...a);
    report.effectors[e] = { maxSpeed: +maxV.toFixed(3), meanAccel: +meanA.toFixed(2), maxAccel: +maxA.toFixed(2) };
    // Peak: acceleration well above the average and significant.
    a.forEach((x, i) => {
      if (x > Math.max(6, meanA * 4)) {
        const t = from + (i + 1) * dt;
        const last = report.spikes.at(-1);
        if (last && last.effector === e && t - last.t < 0.1) { if (x > last.accel) Object.assign(last, { t: +t.toFixed(3), accel: +x.toFixed(1) }); }
        else report.spikes.push({ effector: e, t: +t.toFixed(3), frame: Math.round(t * anim.fps), accel: +x.toFixed(1) });
      }
    });
  }
  for (const b of bones) {
    const r = rot[b];
    let worst = 0, at = 0;
    for (let i = 1; i < r.length; i++) { const d = r[i].angleTo(r[i - 1]) / dt; if (d > worst) { worst = d; at = i; } }
    if (worst > THREE.MathUtils.degToRad(720)) report.fastRotations.push({ bone: b, degPerSec: Math.round(THREE.MathUtils.radToDeg(worst)), t: +(from + at * dt).toFixed(3) });
  }
  report.summary = report.spikes.length || report.fastRotations.length
    ? `${report.spikes.length} à-coup(s) et ${report.fastRotations.length} rotation(s) très rapide(s) détectés.`
    : 'Aucun à-coup détecté : le mouvement semble fluide.';
  return report;
}

// ---- Key reduction -----------------------------------------------------
// Removes the keys that interpolation recovers within `tolDeg` degrees.
export function reduceKeys(anim, rig, tolDeg = 2) {
  const tol = THREE.MathUtils.degToRad(tolDeg), all = anim.keys, bones = rig.order;
  if (all.length < 3) return 0;
  const refs = all.map(k => ({ fk: anim.mode === 'ik' ? rig.solve(k.body) : k.body, fingers: k.fingers, expr: k.expr ?? {} }));
  const err = (a, b) => {
    let m = va(a.fk.hp).distanceTo(va(b.fk.hp)) * 5; // 1 cm ~ 3°
    for (const bone of bones) m = Math.max(m, qa(a.fk.r?.[bone] ?? a.fingers?.[bone]).angleTo(qa(b.fk.r?.[bone] ?? b.fingers?.[bone])));
    for (const e of new Set([...Object.keys(a.expr), ...Object.keys(b.expr ?? {})])) m = Math.max(m, Math.abs((a.expr[e] ?? 0) - (b.expr?.[e] ?? 0)) * tol * 10); // 10 % of an expression
    return m;
  };
  // Starts from both ends and puts back the worst key of each gap until every original
  // key is within the tolerance: the errors cannot add up.
  const kept = new Set([0, all.length - 1]);
  for (let missing = true; missing;) {
    missing = false;
    anim.keys = all.filter((_, i) => kept.has(i));
    let worst = -1, max = tol;
    const add = [];
    for (let i = 1; i < all.length; i++) {
      if (kept.has(i)) { if (worst > 0) add.push(worst); worst = -1; max = tol; continue; }
      const e = err(refs[i], fkAt(anim, rig, all[i].t));
      if (e > max) { max = e; worst = i; }
    }
    for (const i of add) { kept.add(i); missing = true; }
  }
  return all.length - anim.keys.length;
}

// ---- Smoothing --------------------------------------------------------------------
// Filter (1/4, 1/2, 1/4) on neighbouring keys, `passes` times: attenuates the shaking
// of a capture. The first and last keys stay in place (except when looping, where the
// neighbourhood wraps around).
function avg3(a, b, c) {
  if (Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(c) || a.length !== b.length || c.length !== b.length) return b.slice();
    const al = x => (b.length === 4 && x[0] * b[0] + x[1] * b[1] + x[2] * b[2] + x[3] * b[3] < 0 ? x.map(v => -v) : x);
    const A = al(a), C = al(c);
    let out = b.map((v, i) => 0.25 * A[i] + 0.5 * v + 0.25 * C[i]);
    if (b.length === 4) { const l = Math.hypot(...out) || 1; out = out.map(x => x / l); }
    return out;
  }
  if (typeof b === 'number') return 0.25 * (typeof a === 'number' ? a : b) + 0.5 * b + 0.25 * (typeof c === 'number' ? c : b);
  if (b && typeof b === 'object') {
    const out = {};
    for (const k of Object.keys(b)) out[k] = avg3(a?.[k], b[k], c?.[k]);
    return out;
  }
  return b;
}
export function smoothKeys(anim, { passes = 1, from = 0, to = Infinity } = {}) {
  const keys = anim.keys;
  const n = keys.length;
  if (n < 3) return 0;
  let count = 0;
  for (let p = 0; p < passes; p++) {
    const src = keys.map(k => ({ body: k.body, fingers: k.fingers, expr: k.expr }));
    for (let i = 0; i < n; i++) {
      if (keys[i].t < from - 1e-6 || keys[i].t > to + 1e-6) continue;
      const loop = anim.loop;
      if (!loop && (i === 0 || i === n - 1)) continue;
      const a = src[(i - 1 + n) % n], c = src[(i + 1) % n];
      keys[i].body = avg3(a.body, src[i].body, c.body);
      keys[i].fingers = avg3(a.fingers, src[i].fingers, c.fingers);
      if (p === 0) count++;
    }
  }
  return count;
}

export const _test = { hermite, blend };
export { arr };
