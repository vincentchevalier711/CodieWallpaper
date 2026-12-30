// Alive mode: node diagram describing what the character does.
// Pure logic: no access to the renderer nor to the disk.
//
// alive.json:
//   { version: 3, start: 'stand', free: false,     free: nodes placed by hand
//     nodes: [
//       { kind: 'loop',  id, name, x, y, folded,    state where the character stays
//         pose: { id, at },                         animation; at = frozen frame (s) or null
//         ex: { x, y },                             place of its expressions node
//         outs: { idle: [groups], joy: [nodes], … } },
//       { kind: 'play',  id, x, y, anim, upper, reversed, duration, base, next },  read only
//       { kind: 'group', id, name, x, y, wait: [min, max], items: [{ id, weight, upper }], base, next },
//     ] }
//
// Animations: "pose:<id>" (provided), "builtin:<id>" (built-in movement),
// "lib:<id>" (library).
// play.anim null: computed transition, in `duration` seconds, to the loop that follows.
// next null: back to the start loop. base: loop to join before playing
// ("get up first"); null = wherever the character is.
// A group linked to "At rest" waits a random time within `wait` each time; without an
// animation, it goes straight to what follows. Linked to an emotion or to a read, it
// picks an animation right away.
// Outputs of a loop (PORTS): at rest, greeting (the mouse comes back), speech (she
// starts talking) and one per emotion.
import { EMOTIONS } from './emotions.mjs';
import { gesturesFor } from './gestures.mjs';

export const PORTS = ['idle', 'greet', 'talk', ...EMOTIONS];
export const GRID = { W: 158, H: 44, COL: 206, ROW: 60, HEAD: 28, LINE: 24 };
const MAX_NODES = 400;

const num = (v, d, min, max) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Math.min(max, Math.max(min, Number(v))) : d);
const range = (v, d, max) => { const a = num(v?.[0], d[0], 0.5, max); return [a, Math.max(a, num(v?.[1], d[1], 0.5, max))]; };
const animRef = id => typeof id === 'string' && /^(pose|builtin|lib):./.test(id);
const items = list => (Array.isArray(list) ? list : []).filter(x => animRef(x?.id))
  .map(x => ({ id: x.id, weight: num(x.weight, 1, 0.1, 5), upper: !!x.upper }));
const at = v => num(v, 0, -1e5, 1e5);

let serial = 0;
const newId = () => `n${Date.now().toString(36)}${(serial++).toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`;
export const newLoop = (name, extra = {}) => ({ kind: 'loop', id: newId(), name, x: 0, y: 0, folded: false, pose: { id: 'pose:stand', at: null }, ex: { x: GRID.COL, y: 0 }, outs: {}, ...extra });
export const newPlay = (extra = {}) => ({ kind: 'play', id: newId(), x: 0, y: 0, anim: null, upper: false, reversed: false, duration: 1.4, base: null, next: null, ...extra });
export const newGroup = (extra = {}) => ({ kind: 'group', id: newId(), name: '', x: 0, y: 0, wait: [5, 15], items: [], base: null, next: null, ...extra });

export const nodeOf = (alive, id) => alive.nodes.find(n => n.id === id) ?? null;
export const loopsOf = alive => alive.nodes.filter(n => n.kind === 'loop');
export const portsOf = loop => PORTS.filter(p => loop.outs[p]?.length);
export const edgeId = (from, port, to) => `${from}|${port}|${to ?? ''}`;
export const exHeight = loop => GRID.HEAD + GRID.LINE * (portsOf(loop).length + 1); // + "add" row
export function edgesOf(alive) {
  return alive.nodes.flatMap(n => (n.kind === 'loop' ? portsOf(n).flatMap(port => n.outs[port].map(to => ({ from: n.id, port, to }))) : n.next ? [{ from: n.id, port: 'next', to: n.next }] : []));
}

// ---- Reading and conversion ------------------------------------------------------
// Data read from disk or received from a window: values bounded, dead links removed.
export function normalizeAlive(raw) {
  if (Array.isArray(raw?.stances)) raw = fromV1(raw);
  if (!(raw?.version >= 3)) raw = withGreeting(raw);
  const seen = new Set(), nodes = [];
  let placed = true;
  for (const n of (Array.isArray(raw?.nodes) ? raw.nodes : []).slice(0, MAX_NODES)) {
    if (!['loop', 'play', 'group'].includes(n?.kind) || typeof n.id !== 'string' || !/^[\w-]{1,80}$/.test(n.id) || seen.has(n.id)) continue;
    seen.add(n.id);
    if (!Number.isFinite(n.x) || !Number.isFinite(n.y)) placed = false;
    const p = { kind: n.kind, id: n.id, x: at(n.x), y: at(n.y) };
    if (n.kind === 'loop') nodes.push({ ...p, name: String(n.name || 'Boucle').slice(0, 40), folded: !!n.folded,
      pose: { id: animRef(n.pose?.id) ? n.pose.id : 'pose:stand', at: n.pose?.at == null ? null : num(n.pose.at, null, 0, 3600) },
      ex: { x: num(n.ex?.x, p.x + GRID.COL, -1e5, 1e5), y: num(n.ex?.y, p.y, -1e5, 1e5) }, outs: n.outs });
    else if (n.kind === 'play') nodes.push({ ...p, anim: animRef(n.anim) ? n.anim : null, upper: !!n.upper, reversed: !!n.reversed, duration: num(n.duration, 1.4, 0.2, 10), base: n.base, next: n.next });
    else nodes.push({ ...p, name: String(n.name ?? '').slice(0, 40), wait: range(n.wait, [5, 15], 3600), items: items(n.items), base: n.base, next: n.next });
  }
  const kind = new Map(nodes.map(n => [n.id, n.kind])), loops = nodes.filter(n => n.kind === 'loop');
  if (!loops.length) return null;
  for (const n of nodes) {
    if (n.kind === 'loop') {
      const outs = n.outs && typeof n.outs === 'object' ? n.outs : {};
      n.outs = Object.fromEntries(PORTS.map(p => [p, [...new Set(Array.isArray(outs[p]) ? outs[p] : [])].filter(id => id !== n.id && (p === 'idle' ? kind.get(id) === 'group' : kind.has(id)))]).filter(([, list]) => list.length));
    } else {
      n.base = kind.get(n.base) === 'loop' ? n.base : null;
      n.next = kind.has(n.next) && n.next !== n.id ? n.next : null;
    }
  }
  const alive = { version: 3, start: kind.get(raw.start) === 'loop' ? raw.start : loops[0].id, free: !!raw.free, nodes };
  return placed && alive.free ? alive : layout(alive);
}

// Before version 3, the greeting was not in the diagram: added to the start loop.
function withGreeting(raw) {
  const loops = (Array.isArray(raw?.nodes) ? raw.nodes : []).filter(n => n?.kind === 'loop'), l = loops.find(n => n.id === raw.start) ?? loops[0];
  if (!l || loops.some(n => n.outs?.greet) || raw.nodes.some(n => n?.id === `${l.id}-greet`)) return raw;
  return { ...raw, nodes: [...raw.nodes.map(n => (n === l ? { ...n, outs: { ...n.outs, greet: [`${l.id}-greet`] } } : n)), newPlay({ id: `${l.id}-greet`, anim: 'builtin:wave', x: at(l.x) + 2 * GRID.COL, y: at(l.y) - GRID.ROW })] };
}

// First format (poses, transitions and expressions separate) → nodes.
function fromV1(raw) {
  const nodes = [], stances = raw.stances.filter(s => typeof s?.id === 'string');
  const moves = (Array.isArray(raw.transitions) ? raw.transitions : []);
  const range1 = (v, d) => (Array.isArray(v) ? v : d);
  for (const s of stances) {
    const outs = {}, loop = { kind: 'loop', id: s.id, name: s.name, pose: s.pose, outs, folded: s.id !== raw.start };
    const add = (port, n) => { nodes.push(n); (outs[port] ??= []).push(n.id); };
    const gesture = (id, list, extra) => (list.length === 1 ? newPlay({ id, anim: list[0].id, upper: list[0].upper, ...extra }) : newGroup({ id, items: list, ...extra }));
    nodes.push(loop);
    if (s.idles?.length) add('idle', newGroup({ id: `${s.id}-idle`, name: 'Petits gestes', wait: range1(s.wait, [5, 12]), items: s.idles }));
    // Spontaneous pose changes: one timer each, slower if it is rarer.
    const own = moves.filter(x => x.from === s.id && (x.weight ?? 1) > 0), total = own.reduce((n, x) => n + (x.weight ?? 1), 0);
    for (const x of own) {
      const go = newPlay({ id: `${s.id}-to-${x.to}`, anim: x.id ?? null, reversed: x.reversed, duration: x.duration ?? 1.4, next: x.to });
      nodes.push(go);
      add('idle', newGroup({ id: `${s.id}-wait-${x.to}`, name: 'Changer de pose', wait: range1(s.stay, [40, 120]).map(v => Math.round(v * total / (x.weight ?? 1))), next: go.id }));
    }
    for (const e of EMOTIONS) {
      const r = s.emotions?.[e];
      if (r?.mode === 'play' && r.gestures?.length) add(e, gesture(`${s.id}-${e}`, items(r.gestures), {}));
      else if (r?.mode === 'via') {
        const there = stances.find(o => o.id === r.to)?.emotions?.[e], list = there?.mode === 'play' ? items(there.gestures) : [];
        if (!list.length) continue;
        const g = gesture(`${s.id}-${e}`, list, { base: r.to, next: r.back === false ? r.to : s.id });
        const by = moves.find(x => x.from === s.id && x.to === r.to && x.id); // transition made by hand: kept
        if (by) { nodes.push(g); add(e, newPlay({ id: `${s.id}-${e}-via`, anim: by.id, reversed: by.reversed, next: g.id })); } else add(e, g);
      }
    }
  }
  for (const n of nodes) { delete n.x; delete n.y; }
  return { start: raw.start, nodes };
}

// Replaces the animations of a diagram. fn(id) gives the new identifier, or null: the
// animation is then removed, and a loop goes back to the standing pose.
export function mapAnims(alive, fn) {
  const nodes = (Array.isArray(alive?.nodes) ? alive.nodes : []).map(n => {
    if (n?.kind === 'loop') { const id = fn(n.pose?.id); return { ...n, pose: id ? { ...n.pose, id } : { id: 'pose:stand', at: null } }; }
    if (n?.kind === 'play') return { ...n, anim: n.anim ? fn(n.anim) : null };
    if (n?.kind === 'group') return { ...n, items: (Array.isArray(n.items) ? n.items : []).map(x => ({ ...x, id: fn(x?.id) })).filter(x => x.id) };
    return n;
  });
  return { ...alive, nodes };
}
// Every animation of a diagram, once.
export function animsOf(alive) { const ids = new Set(); mapAnims(alive, id => { if (id) ids.add(id); return id; }); return ids; }

// Starting diagram: standing and kneeling. It takes up the library (according to the
// old categories) and the gestures chosen before 2.2. t: translation of the names.
export function defaultAlive({ library = [], emotions = {}, builtin = true, t = s => s } = {}) {
  const lib = cat => library.filter(a => a.enabled !== false && a.category === cat).map(a => ({ id: `lib:${a.id}`, weight: a.weight ?? 1 }));
  const own = list => (builtin ? list : list.filter(x => !x.id.startsWith('builtin:')));
  const b = (id, weight = 1) => ({ id: `builtin:${id}`, weight });
  const nodes = [], loop = (id, name) => { const l = newLoop(t(name), { id, pose: { id: `pose:${id}`, at: null } }); nodes.push(l); return l; };
  const add = (l, port, n) => { nodes.push(n); (l.outs[port] ??= []).push(n.id); return n; };
  // One animation: read only. Several: random group. None: no link.
  const gesture = (l, port, list, extra = {}) => {
    const id = `${l.id}-${port}`;
    if (list.length) add(l, port, list.length === 1 ? newPlay({ id, anim: list[0].id, ...extra }) : newGroup({ id, items: items(list), ...extra }));
  };
  const travel = (l, to, anim, wait) => {
    const go = newPlay({ id: `${l.id}-to-${to}`, anim: `builtin:${anim}`, next: to });
    nodes.push(go);
    add(l, 'idle', newGroup({ id: `${l.id}-wait-${to}`, name: t('Changer de pose'), wait, next: go.id }));
  };
  const stand = loop('stand', 'Debout'), kneel = loop('kneel', 'À genoux');
  const rest = [...own([b('lookAround', 1.5), b('weightShift', 1.5), b('headTilt'), b('handsBehindBack')]), ...lib('idle')];
  if (rest.length) add(stand, 'idle', newGroup({ id: 'stand-idle', name: t('Petits gestes'), wait: [4, 12], items: items(rest) }));
  if (builtin) add(stand, 'idle', newGroup({ id: 'stand-slow', name: t('De temps en temps'), wait: [45, 120], items: items([b('stretch')]) }));
  travel(stand, 'kneel', 'kneelDown', [120, 360]);
  gesture(stand, 'greet', [...own([b('wave')]), ...lib('greeting')]);
  gesture(stand, 'talk', lib('talk'));
  for (const e of EMOTIONS) gesture(stand, e, [...own(gesturesFor(e, emotions[e])), ...(e === 'tired' ? lib('sleepy') : [])]);
  if (builtin) {
    add(kneel, 'idle', newGroup({ id: 'kneel-idle', name: t('Petits gestes'), wait: [5, 14], items: items([b('lookAround', 1.5), b('headTilt')]) }));
    for (const [e, id] of [['joy', 'headTilt'], ['shy', 'headTilt'], ['think', 'lookAround'], ['nervous', 'lookAround']]) gesture(kneel, e, [b(id)]);
  }
  travel(kneel, 'stand', 'standUp', [40, 120]);
  kneel.folded = true;
  return normalizeAlive({ version: 3, start: 'stand', nodes });
}

// ---- Diagram --------------------------------------------------------------------
// Reads and groups that depend on a loop, without crossing the other loops.
export function branchOf(alive, loop) {
  const out = new Set(), todo = portsOf(loop).flatMap(p => loop.outs[p]);
  while (todo.length) {
    const n = nodeOf(alive, todo.pop());
    if (!n || n.kind === 'loop' || out.has(n.id)) continue;
    out.add(n.id); if (n.next) todo.push(n.next);
  }
  return out;
}
export const ownerOf = (alive, id) => loopsOf(alive).find(l => l.id === id || branchOf(alive, l).has(id)) ?? null;
// Hidden nodes: those whose origin loops are all folded.
export function hiddenNodes(alive) {
  const folded = new Set(), open = new Set();
  for (const l of loopsOf(alive)) for (const id of branchOf(alive, l)) (l.folded ? folded : open).add(id);
  return new Set([...folded].filter(id => !open.has(id)));
}

// Arranges everything from left to right, one row per branch.
export function layout(alive) {
  const { COL, ROW } = GRID, done = new Set();
  const place = (id, x, y, hidden) => {
    const n = nodeOf(alive, id);
    if (!n || done.has(id) || (hidden && n.kind === 'loop')) return y;
    done.add(id); n.x = x; n.y = y;
    if (n.kind !== 'loop') return Math.max(y + ROW, n.next ? place(n.next, x + COL, y, hidden) : 0);
    n.ex = { x: x + COL, y };
    let row = y;
    const inner = hidden || n.folded;
    for (const p of portsOf(n)) for (const to of n.outs[p]) row = place(to, x + 2 * COL, row, inner);
    return n.folded ? y + ROW : Math.max(row, y + exHeight(n) + ROW - GRID.H);
  };
  let y = 0;
  const root = id => { if (!done.has(id)) y = place(id, 0, y, false) + (nodeOf(alive, id).kind === 'loop' ? 14 : 0); };
  root(alive.start);
  for (const l of loopsOf(alive)) root(l.id);
  const fed = new Set(alive.nodes.map(n => n.next)); // lone nodes: chain heads first
  for (const n of alive.nodes) if (!fed.has(n.id)) root(n.id);
  for (const n of alive.nodes) root(n.id);
  alive.free = false;
  return alive;
}

// Links an output to a node. "At rest" needs a rhythm: a timer is added in front of
// what is not a group. Returns the linked node, or null.
export function connect(alive, from, port, to) {
  const a = nodeOf(alive, from), b = nodeOf(alive, to);
  if (!a || !b || a === b) return null;
  if (port === 'next') { if (a.kind === 'loop') return null; a.next = to; return b; }
  if (a.kind !== 'loop' || !PORTS.includes(port)) return null;
  let target = b;
  if (port === 'idle' && b.kind !== 'group') { target = newGroup({ name: 'Minuteur', wait: [40, 120], next: to }); alive.nodes.push(target); }
  const list = a.outs[port] ??= [];
  if (!list.includes(target.id)) list.push(target.id);
  return target;
}
export function disconnect(alive, from, port, to) {
  const a = nodeOf(alive, from);
  if (!a) return;
  if (port === 'next') { if (a.next === to) a.next = null; return; }
  a.outs[port] = (a.outs[port] ?? []).filter(id => id !== to);
  if (!a.outs[port].length) delete a.outs[port];
}
// A loop goes away with the nodes that only serve it; the last one stays.
export function removeNode(alive, id) {
  const n = nodeOf(alive, id), loops = loopsOf(alive);
  if (!n || (n.kind === 'loop' && loops.length < 2)) return false;
  const gone = new Set([id]);
  if (n.kind === 'loop') {
    const kept = new Set(loops.filter(l => l !== n).flatMap(l => [...branchOf(alive, l)]));
    for (const x of branchOf(alive, n)) if (!kept.has(x)) gone.add(x);
  }
  alive.nodes = alive.nodes.filter(x => !gone.has(x.id));
  for (const x of alive.nodes) {
    if (x.kind === 'loop') for (const p of portsOf(x)) for (const g of gone) disconnect(alive, x.id, p, g);
    else { if (gone.has(x.next)) x.next = null; if (gone.has(x.base)) x.base = null; }
  }
  if (gone.has(alive.start)) alive.start = loopsOf(alive)[0].id;
  return true;
}

export function pickWeighted(list, { last = null, random = Math.random } = {}) {
  let pool = list.filter(x => x.weight > 0);
  if (pool.length > 1) pool = pool.filter(x => x.id !== last);
  let r = random() * pool.reduce((s, x) => s + x.weight, 0);
  for (const x of pool) if ((r -= x.weight) <= 0) return x;
  return pool.at(-1) ?? null;
}

// Loops where an animation is used (loop name, or null if the node is linked to nothing).
export function usesOf(alive, id) {
  return alive.nodes.filter(n => (n.kind === 'loop' ? n.pose.id === id : n.kind === 'play' ? n.anim === id : n.items.some(x => x.id === id)))
    .map(n => ownerOf(alive, n.id)?.name ?? null);
}

// ---- Execution ------------------------------------------------------------------
// Decides what to play. The player calls `finished()` at the end of a step played
// once, and `tick(dt)` during rest; both return the step to start or null. Steps:
//   { type: 'rest', loop }                                   the loop runs
//   { type: 'play', loop, node, id, upper, reversed, travel }  travel: leads to another loop
//   { type: 'move', from, to, node, duration, settle }       computed transition; settle: useless
//                                                            if the character is already there
// `edge`: link of the diagram that was just followed.
export class Director {
  constructor(alive, { random = Math.random } = {}) {
    this.random = random;
    this.alive = alive;
    this.loop = alive.start;
    this.origin = this.loop; // loop to come back to when a branch has no continuation
    this.step = null;
    this.pending = null;     // emotion received during a move
    this.last = new Map();   // last animation drawn, per group
    this.timers = new Map(); // seconds before each rest group
    this.auto = true;        // spontaneous life
    this.playable = () => true;  // animation available? (file removed or disabled: no)
    this.mayTravel = () => true; // spontaneous pose change allowed towards this loop?
  }
  node(id) { return id ? nodeOf(this.alive, id) : null; }
  get current() { return this.node(this.loop) ?? this.node(this.alive.start); }
  // Configuration changed during playback.
  setAlive(alive) {
    const before = new Map([...this.timers.keys()].map(id => [id, String(this.node(id)?.wait)]));
    this.alive = alive;
    if (!this.node(this.loop)) this.loop = alive.start;
    if (!this.node(this.origin)) this.origin = this.loop;
    const old = this.timers; this.#arm();
    for (const [id, v] of old) if (this.timers.has(id) && before.get(id) === String(this.node(id).wait)) this.timers.set(id, v);
  }
  #between([a, b]) { return a + this.random() * (b - a); }
  #arm() { this.timers = new Map((this.current.outs.idle ?? []).map(id => [id, this.#between(this.node(id).wait)])); }
  #go(step) { this.step = step; return step; }
  #move(to, edge, extra) { return this.#go({ type: 'move', from: this.loop, to, node: null, duration: 1.4, settle: true, edge, ...extra }); }
  rest() { return this.#go({ type: 'rest', loop: this.loop }); }
  begin(loop = this.alive.start) {
    this.loop = this.origin = loop; this.pending = null;
    this.#arm();
    return this.rest();
  }
  #enter(id, edge, hops = 0) {
    const n = this.node(id);
    if (hops > 50) return this.rest(); // empty nodes linked in a circle
    if (!n) return this.origin !== this.loop && this.node(this.origin) ? this.#move(this.origin, edge) : this.rest();
    if (n.kind === 'loop') return n.id === this.loop ? this.rest() : this.#move(n.id, edge);
    if (n.base && n.base !== this.loop) return this.#move(n.base, edge, { after: n.id });
    const next = this.node(n.next), out = edgeId(n.id, 'next', n.next), travel = next?.kind === 'loop' && next.id !== this.loop;
    if (n.kind === 'play' && !n.anim && travel) return this.#move(next.id, edge, { node: n.id, duration: n.duration, settle: false });
    const pick = n.kind === 'play' ? (n.anim && this.playable(n.anim) ? { id: n.anim, upper: n.upper } : null) : pickWeighted(n.items.filter(x => this.playable(x.id)), { last: this.last.get(n.id), random: this.random });
    if (!pick) return this.#enter(n.next, out, hops + 1);
    this.last.set(n.id, pick.id);
    return this.#go({ type: 'play', loop: this.loop, node: n.id, id: pick.id, upper: pick.upper, reversed: !!n.reversed, travel, edge });
  }
  // Branch starting from the displayed loop; null if it contains nothing to play.
  #start(id, port) {
    const before = this.step;
    this.origin = this.loop;
    const s = this.#enter(id, edgeId(this.loop, port, id));
    if (s.type !== 'rest') return s;
    this.step = before;
    return null;
  }
  finished() {
    const s = this.step;
    this.step = null;
    if (s?.type === 'move') {
      this.loop = this.node(s.to) ? s.to : this.alive.start;
      this.#arm();
      if (this.pending) { const e = this.pending; this.pending = null; const r = this.emotion(e); if (r) return r; }
      return s.after ? this.#enter(s.after, null) : this.rest();
    }
    if (s?.type !== 'play') return this.rest();
    const next = this.node(s.node)?.next ?? null;
    return this.#enter(next, s.node ? edgeId(s.node, 'next', next) : null);
  }
  tick(dt) {
    if (this.step?.type !== 'rest' || !this.auto) return null;
    let due = null;
    for (const [id, v] of this.timers) { this.timers.set(id, v - dt); if (v - dt <= 0 && (due === null || v - dt < this.timers.get(due))) due = id; }
    if (due === null) return null;
    this.timers.set(due, this.#between(this.node(due).wait));
    const to = this.#leadsTo(due);
    if (to && to !== this.loop && !this.mayTravel(to)) return null;
    return this.#start(due, 'idle');
  }
  // Loop at the end of a branch, or null if it comes back to its start.
  #leadsTo(id) {
    for (let n = this.node(id), i = 0; n && i < 50; n = this.node(n.next), i++) if (n.kind === 'loop') return n.id;
    return null;
  }
  // Animation of a reaction without following the diagram: character in a scene pose.
  // Branches that change pose are discarded. Identifier or null.
  sample(port) {
    const start = this.node(this.alive.start);
    const list = (start.outs[port] ?? []).filter(id => [null, start.id].includes(this.#leadsTo(id))).map(id => this.node(id))
      .flatMap(n => (n.kind === 'play' ? (n.anim ? [{ id: n.anim, weight: 1 }] : []) : n.items)).filter(x => this.playable(x.id));
    const pick = pickWeighted(list, { last: this.last.get(`sample:${port}`), random: this.random });
    if (pick) this.last.set(`sample:${port}`, pick.id);
    return pick?.id ?? null;
  }
  get moving() { return this.step?.type === 'move' || !!this.step?.travel; }
  // Emotion detected: step to start right away, or null (face only, or reaction kept
  // for the end of the move in progress).
  emotion(e) {
    if (this.moving) { this.pending = e; return null; }
    const list = this.current.outs[e] ?? [];
    return list.length ? this.#start(list[Math.min(list.length - 1, Math.floor(this.random() * list.length))], e) : null;
  }
  // Goes directly to a loop.
  goTo(id) {
    if (this.step?.type === 'move') { this.origin = id; this.step.after = id; return null; }
    if (id === this.loop) return null;
    this.origin = id;
    return this.#move(id, null);
  }
  preview(id, upper = false) { this.origin = this.loop; return this.#go({ type: 'play', loop: this.loop, node: null, id, upper, reversed: false, travel: false, edge: null }); }
  // Plays a branch from a node, from the loop it belongs to.
  run(id) { this.origin = this.loop; return this.#enter(id, null); }
}
