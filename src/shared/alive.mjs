// Mode vivant : poses de base (debout, à genoux…), passages de l'une à l'autre,
// petites animations de repos et gestes d'émotion propres à chaque pose.
// Logique pure : aucun accès au rendu ni au disque.
//
// alive.json :
//   { version: 1, start: 'stand',
//     stances: [ { id, name, x, y,                 position dans le schéma (0..1)
//                  pose: { id, at },               animation affichée ; at = image figée (s) ou null
//                  wait: [min, max],               secondes entre deux animations de repos
//                  stay: [min, max],               secondes avant de changer de pose d'elle-même
//                  idles: [ { id, weight, upper } ],
//                  emotions: { joy: { mode, to, back, gestures: [ { id, weight, upper } ] } } } ],
//     transitions: [ { from, to, id, reversed, duration, weight } ] }
//
// Identifiants d'animation : « pose:<id> » (pose fournie), « builtin:<id> »
// (mouvement intégré) ou « lib:<id> » (bibliothèque).
// mode : 'play' joue un geste, 'via' passe d'abord par la pose `to`,
// 'face' laisse le visage réagir seul.
// transition.id null : passage calculé. weight 0 : jamais de sa propre initiative.
import { EMOTIONS } from './emotions.mjs';
import { gesturesFor } from './gestures.mjs';

export const MODES = ['play', 'via', 'face'];
const num = (v, d, min, max) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Math.min(max, Math.max(min, Number(v))) : d);
const range = (v, d, max) => { const a = num(v?.[0], d[0], 0.5, max); return [a, Math.max(a, num(v?.[1], d[1], 0.5, max))]; };
const animRef = id => typeof id === 'string' && /^(pose|builtin|lib):./.test(id);
const items = list => (Array.isArray(list) ? list : []).filter(x => animRef(x?.id))
  .map(x => ({ id: x.id, weight: num(x.weight, 1, 0.1, 5), upper: !!x.upper }));

export function newStance(name, pose = 'pose:stand', extra = {}) {
  return { id: `s${Date.now().toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`, name, x: 0.5, y: 0.5, pose: { id: pose, at: null }, wait: [5, 12], stay: [40, 120], idles: [], emotions: {}, ...extra };
}

// Données lues sur le disque ou reçues d'une fenêtre : valeurs bornées, liens morts retirés.
export function normalizeAlive(raw) {
  const seen = new Set();
  const stances = (Array.isArray(raw?.stances) ? raw.stances : []).filter(s => typeof s?.id === 'string' && s.id && !seen.has(s.id) && seen.add(s.id)).map(s => ({
    id: s.id, name: String(s.name || 'Pose').slice(0, 40), x: num(s.x, 0.5, 0, 1), y: num(s.y, 0.5, 0, 1),
    pose: { id: animRef(s.pose?.id) ? s.pose.id : 'pose:stand', at: s.pose?.at == null ? null : num(s.pose.at, null, 0, 3600) },
    wait: range(s.wait, [5, 12], 600), stay: range(s.stay, [40, 120], 3600),
    idles: items(s.idles), emotions: s.emotions && typeof s.emotions === 'object' ? s.emotions : {},
  }));
  if (!stances.length) return null;
  for (const s of stances) {
    s.emotions = Object.fromEntries(EMOTIONS.filter(e => s.emotions[e]).map(e => {
      const r = s.emotions[e];
      const mode = MODES.includes(r.mode) && (r.mode !== 'via' || (seen.has(r.to) && r.to !== s.id)) ? r.mode : 'face';
      return [e, { mode, to: mode === 'via' ? r.to : null, back: r.back !== false, gestures: items(r.gestures) }];
    }));
  }
  const pairs = new Set();
  const transitions = (Array.isArray(raw.transitions) ? raw.transitions : []).filter(x => {
    const k = `${x?.from}>${x?.to}`;
    return seen.has(x?.from) && seen.has(x?.to) && x.from !== x.to && !pairs.has(k) && pairs.add(k);
  }).map(x => ({ from: x.from, to: x.to, id: animRef(x.id) ? x.id : null, reversed: !!x.reversed, duration: num(x.duration, 1.4, 0.2, 10), weight: num(x.weight, 1, 0, 5) }));
  return { version: 1, start: seen.has(raw.start) ? raw.start : stances[0].id, stances, transitions };
}

// Premier démarrage : reprend la bibliothèque et les gestes déjà choisis dans
// les réglages pour la pose debout, et propose deux poses au sol.
export function defaultAlive({ library = [], emotions = {} } = {}) {
  const lib = library.filter(a => a.enabled && a.category === 'idle').map(a => ({ id: `lib:${a.id}`, weight: a.weight ?? 1 }));
  const stand = {};
  for (const e of EMOTIONS) {
    const gestures = gesturesFor(e, emotions[e]);
    stand[e] = { mode: gestures.length ? 'play' : 'face', gestures };
  }
  const ground = {
    joy: { mode: 'play', gestures: [{ id: 'builtin:headTilt' }] }, shy: { mode: 'play', gestures: [{ id: 'builtin:headTilt' }] },
    think: { mode: 'play', gestures: [{ id: 'builtin:lookAround' }] }, nervous: { mode: 'play', gestures: [{ id: 'builtin:lookAround' }] },
    excited: { mode: 'via', to: 'stand', back: true, gestures: [] }, tired: { mode: 'face', gestures: [] },
  };
  const calm = [{ id: 'builtin:lookAround', weight: 1.5 }, { id: 'builtin:headTilt', weight: 1 }];
  return normalizeAlive({
    start: 'stand',
    stances: [
      { id: 'stand', name: 'Debout', x: 0.5, y: 0.26, pose: { id: 'pose:stand' }, wait: [4, 10], stay: [60, 180], emotions: stand,
        idles: [{ id: 'builtin:lookAround', weight: 1.5 }, { id: 'builtin:weightShift', weight: 1.5 }, { id: 'builtin:headTilt', weight: 1 }, { id: 'builtin:handsBehindBack', weight: 1 }, { id: 'builtin:stretch', weight: 0.4 }, ...lib] },
      { id: 'kneel', name: 'À genoux', x: 0.22, y: 0.74, pose: { id: 'pose:kneel' }, stay: [40, 120], idles: calm, emotions: ground },
      { id: 'sit', name: 'Assise', x: 0.78, y: 0.74, pose: { id: 'pose:sit' }, stay: [40, 120], idles: calm, emotions: ground },
    ],
    transitions: [
      { from: 'stand', to: 'kneel', weight: 0.4 }, { from: 'kneel', to: 'stand' },
      { from: 'stand', to: 'sit', weight: 0.4, duration: 1.7 }, { from: 'sit', to: 'stand', duration: 1.7 },
    ],
  });
}

// Plus court chemin d'une pose à une autre : liste de transitions, ou null.
export function findRoute(alive, from, to) {
  if (from === to) return [];
  const prev = new Map([[from, null]]), queue = [from];
  while (queue.length) {
    const at = queue.shift();
    for (const x of alive.transitions) {
      if (x.from !== at || prev.has(x.to)) continue;
      prev.set(x.to, x);
      if (x.to === to) { const out = []; for (let y = x; y; y = prev.get(y.from)) out.unshift(y); return out; }
      queue.push(x.to);
    }
  }
  return null;
}

export function pickWeighted(list, { last = null, random = Math.random } = {}) {
  let pool = list.filter(x => x.weight > 0);
  if (pool.length > 1) pool = pool.filter(x => x.id !== last || last === null);
  let r = random() * pool.reduce((s, x) => s + x.weight, 0);
  for (const x of pool) if ((r -= x.weight) <= 0) return x;
  return pool.at(-1) ?? null;
}

// Retire une animation partout où elle est utilisée (supprimée de la bibliothèque).
export function usesOf(alive, id) {
  const out = [];
  for (const s of alive.stances) {
    if (s.pose.id === id || s.idles.some(x => x.id === id) || Object.values(s.emotions).some(r => r.gestures.some(x => x.id === id))) out.push(s.name);
  }
  if (alive.transitions.some(x => x.id === id)) out.push('transition');
  return out;
}

// Décide quoi jouer. Le lecteur appelle `finished()` à la fin d'une étape jouée
// une fois, et `tick(dt)` pendant le repos ; les deux renvoient l'étape à lancer
// ou null. Étapes : { type: 'rest'|'idle'|'gesture'|'move', stance, … }.
export class Director {
  constructor(alive, { random = Math.random } = {}) {
    this.random = random;
    this.queue = [];
    this.last = null;
    this.alive = alive;
    this.stance = alive.start;
    this.step = null;
    this.pending = null; // émotion reçue pendant un déplacement
    this.auto = true;    // vie spontanée (repos et changements de pose)
  }
  get current() { return this.alive.stances.find(s => s.id === this.stance) ?? this.alive.stances[0]; }
  // Configuration modifiée pendant la lecture.
  setAlive(alive) {
    this.alive = alive;
    if (!alive.stances.some(s => s.id === this.stance)) this.stance = alive.start;
    this.queue = [];
  }
  #between([a, b]) { return a + this.random() * (b - a); }
  #go(step) { this.step = step; return step; }
  rest() {
    this.wait = this.#between(this.current.wait);
    return this.#go({ type: 'rest', stance: this.stance });
  }
  begin(stance = this.alive.start) {
    this.stance = stance; this.queue = []; this.pending = null;
    this.stay = this.#between(this.current.stay);
    return this.rest();
  }
  finished() {
    if (this.step?.type === 'move') { this.stance = this.step.to; this.stay = this.#between(this.current.stay); }
    this.step = null;
    if (this.pending) {
      const e = this.pending; this.pending = null; this.queue = [];
      const s = this.emotion(e); if (s) return s;
    }
    const next = this.queue.shift();
    return next ? this.#go(next) : this.rest();
  }
  tick(dt) {
    if (this.step?.type !== 'rest' || !this.auto) return null;
    this.wait -= dt; this.stay -= dt;
    if (this.wait > 0) return null;
    if (this.stay <= 0) {
      const x = pickWeighted(this.alive.transitions.filter(y => y.from === this.stance), { random: this.random });
      if (x) return this.#go({ type: 'move', ...x });
      this.stay = this.#between(this.current.stay);
    }
    const idle = pickWeighted(this.current.idles, { last: this.last, random: this.random });
    if (!idle) { this.wait = this.#between(this.current.wait); return null; }
    this.last = idle.id;
    return this.#go({ type: 'idle', stance: this.stance, id: idle.id, upper: idle.upper });
  }
  goTo(id) {
    if (this.step?.type === 'move') { const r = findRoute(this.alive, this.step.to, id); this.queue = (r ?? []).map(x => ({ type: 'move', ...x })); return null; }
    const route = findRoute(this.alive, this.stance, id);
    if (!route?.length) return null;
    this.queue = route.map(x => ({ type: 'move', ...x }));
    return this.#go(this.queue.shift());
  }
  // Émotion détectée : étape à lancer tout de suite, ou null (visage seul, ou
  // réaction gardée pour la fin du déplacement en cours).
  emotion(e) {
    if (this.step?.type === 'move') { this.pending = e; return null; }
    const here = this.current, rule = here.emotions[e];
    if (!rule || rule.mode === 'face') return null;
    const gesture = (stance, list) => {
      const g = pickWeighted(list, { last: this.last, random: this.random });
      if (g) this.last = g.id;
      return g && { type: 'gesture', stance, id: g.id, upper: g.upper, emotion: e };
    };
    if (rule.mode === 'play') { const g = gesture(here.id, rule.gestures); if (!g) return null; this.queue = []; return this.#go(g); }
    const route = findRoute(this.alive, here.id, rule.to);
    const there = this.alive.stances.find(s => s.id === rule.to);
    // Sans chemin, ou sans geste là-bas, se déplacer ne servirait à rien.
    if (!route?.length || there?.emotions[e]?.mode !== 'play') return null;
    const g = gesture(there.id, there.emotions[e].gestures);
    if (!g) return null;
    const back = rule.back ? findRoute(this.alive, rule.to, here.id) ?? [] : [];
    const move = x => ({ type: 'move', ...x });
    this.queue = [...route.map(move), g, ...back.map(move)];
    return this.#go(this.queue.shift());
  }
}
