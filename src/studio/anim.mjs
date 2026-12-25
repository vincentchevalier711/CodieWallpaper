// Données d'une animation et interpolation entre les clés.
//
// Projet (.codieanim, JSON) :
//   { format: 'codie-anim', version: 1, name, fps, duration, loop, mode: 'ik'|'fk',
//     interpolation: 'smooth'|'linear'|'step',
//     keys: [ { t, body, fingers: { os: quat }, expr: { nom: 0..1 } } ],
//     edges: { in, out } : poses qui précèdent et suivent (refs), au format d'une
//     clé. Elles ne servent qu'à régler la vitesse à la première et à la dernière clé. }
// `fps` ne sert qu'à la grille d'édition : la lecture et l'export restent à la
// vitesse réelle (les clés sont rangées en secondes).
// `body` suit `mode` : FK { hp, r } ou IK (voir rig.mjs).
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

// Entrée et sortie libres (secondes), sans boucle : le temps avant la première
// clé et après la dernière. Le personnage part de sa pose du moment et rejoint
// la suite pendant ce temps. Une clé à l'image 0 ou à la fin les supprime.
export function leadOf(anim) {
  if (anim.loop || !anim.keys.length) return { in: 0, out: 0 };
  const first = anim.keys[0].t, last = anim.keys.at(-1).t, eps = 0.5 / anim.fps, r = v => Math.round(v * 1e4) / 1e4;
  const single = anim.keys.length === 1 && first < eps; // une seule clé au début : pose tenue
  return { in: first > eps && first < anim.duration ? r(first) : 0, out: !single && anim.duration - last > eps ? r(anim.duration - last) : 0 };
}

// ---- Interpolation ------------------------------------------------------------
// Hermite à tangentes de Catmull-Rom, clés non régulières.
// Au bout d'une entrée ou d'une sortie libre, le mouvement ne s'arrête pas : la
// tangente suit le segment (open). Si la pose voisine est connue (near), elle
// compte aussi : partir d'une pose identique à la clé donne un départ doux.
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
    // Même hémisphère que a1 pour éviter les retournements.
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
// Mélange générique de deux structures de pose (objets imbriqués de tableaux).
// Les tableaux de longueur 4 sont des quaternions, de longueur 3 des positions,
// les nombres des poids d'expression.
function blend(nodes, times, t, mode, open) {
  const [n0, n1, n2, n3] = nodes;
  if (Array.isArray(n1) || Array.isArray(n2)) {
    const len = (n1 ?? n2).length;
    const def = len === 4 ? IDQ : null;
    const g = n => (Array.isArray(n) ? n : def);
    const a1 = g(n1) ?? n2, a2 = g(n2) ?? n1;
    return lerpArr([g(n0), a1, a2, g(n3)], times, t, mode, len === 4, open);
  }
  if (typeof n1 === 'number' || typeof n2 === 'number') {
    const v = x => (typeof x === 'number' ? x : 0);
    return lerpArr([n0 == null ? null : [v(n0)], [v(n1)], [v(n2)], n3 == null ? null : [v(n3)]], times, t, mode, false, open)[0];
  }
  const out = {};
  const keys = new Set([...Object.keys(n1 ?? {}), ...Object.keys(n2 ?? {})]);
  for (const k of keys) out[k] = blend(nodes.map(n => n?.[k]), times, t, mode, open);
  return out;
}

// Pose (body, fingers, expr) à l'instant t.
export function evaluate(anim, t) {
  let keys = anim.keys;
  if (!keys.length) return null;
  const D = anim.duration;
  // En boucle, la fin est le début : une clé posée à t = durée (souvent une
  // copie de la première) ne compte pas, sinon la tangente au départ s'emballe.
  // Les clés au-delà de la durée sont ignorées.
  if (anim.loop && keys.length > 1) {
    const inside = keys.filter(k => k.t < D - 1e-6);
    if (inside.length) keys = inside;
  }
  if (keys.length === 1) return structuredClone({ body: keys[0].body, fingers: keys[0].fingers, expr: keys[0].expr });
  const at = i => {
    // Index étendu (boucle) : clé + décalage de temps.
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
  // Segment [i, i+1] qui contient tt.
  let i = keys.findLastIndex(k => k.t <= tt + 1e-9);
  if (!anim.loop) {
    if (i < 0) return structuredClone(pick(keys[0]));
    if (i >= keys.length - 1) return structuredClone(pick(keys.at(-1)));
  } else if (i < 0) { i = -1; } // entre la dernière clé (boucle précédente) et la première
  const lead = leadOf(anim), open = { in: lead.in > 0, out: lead.out > 0 };
  let k0 = at(i - 1), k3 = at(i + 2);
  const k1 = at(i), k2 = at(i + 1);
  if (!k0 && open.in && anim.edges?.in) { k0 = { k: anim.edges.in, t: 0 }; open.nearIn = true; }
  if (!k3 && open.out && anim.edges?.out) { k3 = { k: anim.edges.out, t: D }; open.nearOut = true; }
  const mode = anim.interpolation ?? 'smooth';
  const times = [k0?.t ?? 0, k1.t, k2.t, k3?.t ?? 0];
  // En boucle, la dernière clé rejoint la première à t = D.
  if (k2.t - k1.t < 1e-6) return structuredClone(pick(k1.k));
  const parts = ['body', 'fingers', 'expr'];
  const out = {};
  for (const p of parts) out[p] = blend([k0?.k[p] ?? null, k1.k[p], k2.k[p], k3?.k[p] ?? null], times, tt, mode, open);
  return out;
}
const pick = k => ({ body: k.body, fingers: k.fingers, expr: k.expr });

// Pose du corps en FK à l'instant t, quel que soit le mode.
export function fkAt(anim, rig, t) {
  const p = evaluate(anim, t);
  if (!p) return null;
  return { fk: anim.mode === 'ik' ? rig.solve(p.body) : p.body, fingers: p.fingers, expr: p.expr };
}

// ---- Changement de mode -----------------------------------------------------
export function convertMode(anim, rig, mode) {
  if (anim.mode === mode) return;
  for (const k of [...anim.keys, ...Object.values(anim.edges ?? {})]) if (k) k.body = mode === 'ik' ? rig.ikFromFk(k.body) : rig.solve(k.body);
  anim.mode = mode;
}

// ---- Analyse de fluidité ----------------------------------------------------
// Vitesse et accélération des extrémités, échantillonnées à 60 Hz ; signale
// les à-coups (pics d'accélération) et les rotations trop rapides.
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
    // Pic : accélération bien au-dessus de la moyenne et significative.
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

// ---- Réduction des clés -----------------------------------------------------
// Retire les clés que l'interpolation retrouve à `tolDeg` degrés près.
export function reduceKeys(anim, rig, tolDeg = 2) {
  const tol = THREE.MathUtils.degToRad(tolDeg);
  const err = (a, b) => {
    let m = 0;
    for (const bone of rig.order) m = Math.max(m, qa(a.fk.r?.[bone] ?? a.fingers?.[bone]).angleTo(qa(b.fk.r?.[bone] ?? b.fingers?.[bone])));
    const dp = va(a.fk.hp).distanceTo(va(b.fk.hp));
    return Math.max(m, dp * 5); // 1 cm ~ 3°
  };
  let removed = 0;
  for (let changed = true; changed;) {
    changed = false;
    for (let i = 1; i < anim.keys.length - 1; i++) {
      const k = anim.keys[i];
      const ref = { fk: anim.mode === 'ik' ? rig.solve(k.body) : k.body, fingers: k.fingers };
      anim.keys.splice(i, 1);
      const got = fkAt(anim, rig, k.t);
      if (err(ref, got) <= tol) { removed++; changed = true; i--; } else anim.keys.splice(i, 0, k);
    }
  }
  return removed;
}

// ---- Lissage --------------------------------------------------------------------
// Filtre (1/4, 1/2, 1/4) sur les clés voisines, `passes` fois : atténue le
// tremblement d'une capture. La première et la dernière clé restent en place
// (sauf en boucle, où le voisinage fait le tour).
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
