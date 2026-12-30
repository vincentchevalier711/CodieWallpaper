import test from 'node:test';
import * as THREE from 'three';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { defaultAlive, normalizeAlive, loopsOf, mapAnims, animsOf, nodeOf, connect, disconnect, removeNode, layout, hiddenNodes, exHeight, GRID, Director } from '../src/shared/alive.mjs';
import { INCLUDED_LABELS, VARIANT_LABELS } from '../src/shared/gestures.mjs';
import { AliveFile } from '../src/main/alive-file.mjs';
import { VARIANTS } from '../src/renderer/motion.mjs';
import { Rig, util, PARENT } from '../src/studio/rig.mjs';
import { newAnimation, leadOf, fkAt } from '../src/studio/anim.mjs';
import { POSES, poseTake, variantTake, clipTake, layerTake, autoMove, linkedPose, PosePlayer, reverseTake, mixPose } from '../src/renderer/takes.mjs';

const REST = {
  hips: [0, 0.9, 0], spine: [0, 1, 0], chest: [0, 1.12, 0], neck: [0, 1.35, 0], head: [0, 1.42, 0],
  leftShoulder: [0.03, 1.3, 0], leftUpperArm: [0.13, 1.3, 0], leftLowerArm: [0.36, 1.3, 0], leftHand: [0.58, 1.3, 0],
  rightShoulder: [-0.03, 1.3, 0], rightUpperArm: [-0.13, 1.3, 0], rightLowerArm: [-0.36, 1.3, 0], rightHand: [-0.58, 1.3, 0],
  leftUpperLeg: [0.08, 0.85, 0], leftLowerLeg: [0.08, 0.46, 0], leftFoot: [0.08, 0.08, 0], leftToes: [0.08, 0.02, 0.1],
  rightUpperLeg: [-0.08, 0.85, 0], rightLowerLeg: [-0.08, 0.46, 0], rightFoot: [-0.08, 0.08, 0], rightToes: [-0.08, 0.02, 0.1],
};
const rig = new Rig(REST);
const angle = (a, b) => util.qa(a).angleTo(util.qa(b));
const gap = (a, b) => Math.max(...Object.keys(PARENT).map(k => angle(a.fk.r[k], b.fk.r[k])), Math.hypot(...a.fk.hp.map((v, i) => v - b.fk.hp[i])) * 5);

test('liste des mouvements intégrés à jour', () => {
  assert.deepEqual(VARIANT_LABELS, Object.fromEntries(Object.entries(VARIANTS).map(([k, v]) => [k, v.label])));
});

const mini = () => normalizeAlive({ version: 3, start: 'a', nodes: [
  { kind: 'loop', id: 'a', name: 'Debout', outs: { idle: ['g'], tired: ['down'], joy: ['up'] } },
  { kind: 'loop', id: 'b', name: 'Assise', outs: { joy: ['via'] } },
  { kind: 'group', id: 'g', wait: [5, 20], items: [{ id: 'builtin:wave' }, { id: 'builtin:yawn' }] },
  { kind: 'play', id: 'down', anim: 'lib:sit.vrma', next: 'b' },
  { kind: 'play', id: 'up', anim: 'builtin:wave' },
  { kind: 'play', id: 'via', anim: 'builtin:wave', base: 'a' },
] });
const chain = (d, s) => { const out = [s]; while (out.at(-1).type !== 'rest') out.push(d.finished()); return out.map(x => x.type); };

test('configuration : liens morts retirés, valeurs bornées', () => {
  assert.equal(normalizeAlive({ nodes: [] }), null);
  const a = normalizeAlive({ version: 3, start: 'x', nodes: [
    { kind: 'loop', id: 'a', outs: { joy: ['p', 'zz', 'a'], idle: ['p', 'g'], __proto__: ['p'] } }, { kind: 'loop', id: 'a' }, { kind: 'loop', id: 'a|b' },
    { kind: 'play', id: 'p', anim: '../x', next: 'p', base: 'g', duration: 99 },
    { kind: 'group', id: 'g', wait: [9, 2], next: 'zz', items: [{ id: '../x' }, { id: 'lib:b.vrma', weight: 99 }] }] });
  assert.equal(a.start, 'a'); assert.equal(a.nodes.length, 3);
  const [l, p, g] = a.nodes;
  assert.deepEqual(l.outs, { idle: ['g'], joy: ['p'] }, 'au repos, seulement des groupes');
  assert.deepEqual([p.anim, p.next, p.base, p.duration], [null, null, null, 10]);
  assert.deepEqual([g.wait, g.next, g.items], [[9, 9], null, [{ id: 'lib:b.vrma', weight: 5, upper: false }]]);
  assert.deepEqual(normalizeAlive(JSON.parse(JSON.stringify(a))), a, 'stable après un aller-retour sur le disque');
});

test('premier démarrage : reprend la bibliothèque et les gestes des réglages', () => {
  const a = defaultAlive({ library: [{ id: 'x.vrma', enabled: true, category: 'idle', weight: 2 }, { id: 'g.vrma', enabled: true, category: 'gesture' }], emotions: { sad: { anims: [{ id: 'lib:g.vrma', weight: 1 }] } } });
  const idle = nodeOf(a, 'stand-idle').items.map(x => x.id);
  assert.ok(idle.includes('lib:x.vrma')); assert.ok(!idle.includes('lib:g.vrma'));
  assert.equal(nodeOf(a, 'stand-sad').anim, 'lib:g.vrma');
  assert.deepEqual(normalizeAlive(JSON.parse(JSON.stringify(a))), a);
});

test('fichier du diagramme : ce qui est personnel est mis de côté, puis repris', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'codie-alive-')), at = path.join(home, 'alive.json'), dir = path.join(home, 'alive-sauvegardes');
  const make = () => new AliveFile(at, { library: () => [], settings: () => ({}) }), kept = () => (fs.existsSync(dir) ? fs.readdirSync(dir).length : 0);
  const named = name => { const a = defaultAlive(); nodeOf(a, 'kneel').name = name; return a; };
  try {
    make().load(); assert.deepEqual(make().status(), { kind: 'default', pack: null, backup: null });
    // Pack over the basic diagram, then another pack: nothing personal, nothing to keep.
    make().replace(named('Pack A'), 'A'); assert.deepEqual(make().status(), { kind: 'pack', pack: 'A', backup: null });
    make().replace(named('Pack B'), 'B'); assert.equal(kept(), 0); assert.equal(make().status().pack, 'B');
    // Tidied by hand only: still the pack. Changed: personal, and kept when replaced.
    const moved = make().load(); moved.nodes[0].x += 40; make().save(moved); assert.equal(make().status().kind, 'pack');
    const mine = make().load(); nodeOf(mine, 'stand-idle').wait = [5, 12]; make().save(mine); assert.equal(make().status().kind, 'own');
    make().replace(named('Pack A'), 'A'); assert.equal(kept(), 1);
    assert.deepEqual(make().restore(), mine); assert.equal(kept(), 0); assert.equal(make().status().kind, 'own');
    // Back to the basic one, then two diagrams set aside: the last one comes back first.
    make().reset(); assert.equal(make().status().kind, 'default');
    make().save(named('Zen')); make().reset(); assert.equal(kept(), 2);
    assert.equal(nodeOf(make().restore(), 'kneel').name, 'Zen'); fs.rmSync(at); make().load(); assert.deepEqual(make().restore(), mine);
    assert.throws(() => make().restore()); assert.throws(() => make().replace({ nodes: [] }, 'vide')); assert.deepEqual(make().load(), mine);
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
});

test('animations d’un diagramme : liste et remplacement', () => {
  const a = mini();
  assert.deepEqual([...animsOf(a)].sort(), ['builtin:wave', 'builtin:yawn', 'lib:sit.vrma', 'pose:stand']);
  const b = normalizeAlive(mapAnims(a, id => (id === 'builtin:wave' ? null : id === 'pose:stand' ? 'lib:p/stand.vrma' : id)));
  assert.deepEqual([nodeOf(b, 'a').pose.id, nodeOf(b, 'g').items.map(x => x.id), nodeOf(b, 'up').anim, nodeOf(b, 'down').anim], ['lib:p/stand.vrma', ['builtin:yawn'], null, 'lib:sit.vrma']);
  assert.equal(normalizeAlive(mapAnims(null, x => x)), null);
});

test('diagramme par défaut : debout et à genoux, reliés par les animations fournies', () => {
  const a = defaultAlive();
  assert.deepEqual(a.nodes.filter(n => n.kind === 'loop').map(n => n.id), ['stand', 'kneel']);
  assert.deepEqual(['stand-to-kneel', 'kneel-to-stand'].map(id => [nodeOf(a, id).anim, nodeOf(a, id).next]), [['builtin:kneelDown', 'kneel'], ['builtin:standUp', 'stand']]);
  const known = new Set(Object.keys({ ...VARIANT_LABELS, ...INCLUDED_LABELS }).map(id => `builtin:${id}`));
  for (const n of a.nodes) for (const id of n.kind === 'play' ? [n.anim] : (n.items ?? []).map(x => x.id)) assert.ok(known.has(id), id);
  assert.equal(nodeOf(a, 'stand-greet').anim, 'builtin:wave');
});

test('anciennes catégories et réglage « Animations intégrées » repris', () => {
  const library = [['s.vrma', 'greeting'], ['p.vrma', 'talk'], ['n.vrma', 'sleepy'], ['r.vrma', 'idle'], ['off.vrma', 'idle', false]].map(([id, category, enabled = true]) => ({ id, category, enabled }));
  const a = defaultAlive({ library, builtin: false });
  assert.deepEqual(['greet', 'talk', 'tired'].map(p => nodeOf(a, `stand-${p}`).anim), ['lib:s.vrma', 'lib:p.vrma', 'lib:n.vrma']);
  assert.deepEqual(nodeOf(a, 'stand-idle').items.map(x => x.id), ['lib:r.vrma']);
});

test('diagramme d’avant la version 3 : le salut est ajouté une seule fois, le reste ne bouge pas', () => {
  const raw = { version: 2, start: 'a', free: true, nodes: [{ kind: 'loop', id: 'a', x: 7, y: 9, outs: {} }] };
  const a = normalizeAlive(raw);
  assert.deepEqual([nodeOf(a, 'a').x, nodeOf(a, 'a').y, nodeOf(a, 'a').outs.greet], [7, 9, ['a-greet']]);
  removeNode(a, 'a-greet');
  assert.equal(normalizeAlive(JSON.parse(JSON.stringify(a))).nodes.length, 1, 'retiré par l’utilisateur : il ne revient pas');
});

test('animation indisponible ignorée, et changement de pose refusé hors de l’image', () => {
  const a = mini(), d = new Director(a, { random: () => 0 });
  d.begin(); d.playable = id => id !== 'builtin:wave';
  assert.equal(d.tick(5).id, 'builtin:yawn'); d.finished();
  assert.equal(d.emotion('joy'), null, 'seule animation retirée : visage seul');
  assert.equal(d.sample('tired'), null, 'mène à une autre boucle : pas pendant une scène');
  assert.equal(d.sample('joy'), null); d.playable = () => true; assert.equal(d.sample('joy'), 'builtin:wave');
  nodeOf(a, 'g').items = []; nodeOf(a, 'g').next = 'down';
  d.setAlive(a); d.mayTravel = () => false; assert.equal(d.tick(100), null);
  d.mayTravel = () => true; assert.equal(d.tick(100).id, 'lib:sit.vrma');
});

test('premier format : converti, réglages gardés', () => {
  const g = [{ id: 'builtin:wave', weight: 1, upper: false }, { id: 'lib:x.vrma', weight: 2, upper: true }];
  const a = normalizeAlive({ version: 1, start: 's', stances: [
    { id: 's', name: 'Debout', pose: { id: 'lib:p.vrma', at: 1 }, wait: [3, 9], stay: [60, 90], idles: g, emotions: { joy: { mode: 'play', gestures: g }, sad: { mode: 'face' } } },
    { id: 'k', name: 'Sol', emotions: { joy: { mode: 'via', to: 's', back: true } } }],
  transitions: [{ from: 's', to: 'k', id: null, duration: 2, weight: 1 }, { from: 'k', to: 's', id: 'lib:up.vrma', weight: 0 }] });
  const s = nodeOf(a, 's');
  assert.deepEqual(s.pose, { id: 'lib:p.vrma', at: 1 });
  assert.deepEqual(nodeOf(a, 's-idle').wait, [3, 9]); assert.deepEqual(nodeOf(a, 's-joy').items, g);
  assert.equal(s.outs.sad, undefined);
  assert.deepEqual([nodeOf(a, 's-wait-k').wait, nodeOf(a, 's-to-k').duration], [[60, 90], 2]);
  const d = new Director(a, { random: () => 0.5 }); d.begin('k');
  const first = d.emotion('joy');
  assert.equal(first.id, 'lib:up.vrma', 'passage fait à la main');
  assert.deepEqual(chain(d, first), ['play', 'move', 'play', 'move', 'rest']); assert.equal(d.loop, 'k');
});

test('une émotion peut mener à une autre boucle et y rester', () => {
  const d = new Director(mini(), { random: () => 0 });
  d.begin();
  const s = d.emotion('tired');
  assert.deepEqual([s.id, s.travel, s.edge], ['lib:sit.vrma', true, 'a|tired|down']);
  assert.deepEqual(chain(d, s), ['play', 'move', 'rest']); assert.equal(d.loop, 'b');
  assert.equal(d.emotion('sad'), null, 'sortie non reliée : visage seul'); assert.equal(d.step.type, 'rest');
});

test('lecture sans suite : retour à la boucle de départ, même après un détour', () => {
  const d = new Director(mini(), { random: () => 0 });
  d.begin();
  assert.deepEqual(chain(d, d.emotion('joy')), ['play', 'rest']); assert.equal(d.loop, 'a');
  d.begin('b');
  assert.deepEqual(chain(d, d.emotion('joy')), ['move', 'play', 'move', 'rest'], 'se lève, joue, se rassoit'); assert.equal(d.loop, 'b');
});

test('une émotion reçue pendant un déplacement attend l’arrivée', () => {
  const d = new Director(mini(), { random: () => 0 });
  d.begin(); d.emotion('tired');
  assert.equal(d.emotion('joy'), null);
  assert.equal(d.finished().type, 'move');
  const s = d.finished();
  assert.deepEqual([s.type, s.to], ['move', 'a']); assert.equal(d.loop, 'b');
});

test('groupe au repos : délai différent à chaque fois, dans la plage choisie', () => {
  let seed = 7; const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const d = new Director(mini(), { random }), waits = [], anims = [];
  d.begin();
  for (let i = 0; i < 200; i++) { let t = 0, s; do { t += 0.1; s = d.tick(0.1); } while (!s); waits.push(t); anims.push(s.id); assert.equal(d.finished().type, 'rest'); }
  assert.ok(Math.min(...waits) >= 5 && Math.min(...waits) < 6.5 && Math.max(...waits) <= 20.2 && Math.max(...waits) > 18.5);
  assert.ok(new Set(waits.map(w => w.toFixed(1))).size > 60);
  assert.ok(anims.every((x, i) => x !== anims[i - 1]), 'jamais deux fois la même de suite');
  d.auto = false; assert.equal(d.tick(1e6), null);
});

test('nœuds vides reliés en rond : le personnage reste au repos', () => {
  const a = mini(); Object.assign(nodeOf(a, 'g'), { items: [], next: 'up' }); Object.assign(nodeOf(a, 'up'), { anim: null, next: 'g' });
  const d = new Director(a); d.begin();
  assert.equal(d.tick(99), null); assert.equal(d.emotion('joy'), null); assert.equal(d.step.type, 'rest');
});

test('relier : « au repos » reçoit un minuteur, une lecture n’a qu’une suite', () => {
  const a = mini();
  const timer = connect(a, 'b', 'idle', 'a');
  assert.deepEqual([timer.kind, timer.next, nodeOf(a, 'b').outs.idle], ['group', 'a', [timer.id]]);
  connect(a, 'up', 'next', 'b'); connect(a, 'up', 'next', 'down'); assert.equal(nodeOf(a, 'up').next, 'down');
  assert.equal(connect(a, 'up', 'next', 'up'), null);
  disconnect(a, 'b', 'joy', 'via'); assert.equal(nodeOf(a, 'b').outs.joy, undefined);
});

test('supprimer une boucle : ses nœuds partent, les liens vers elle aussi', () => {
  const a = mini();
  assert.ok(removeNode(a, 'b')); assert.deepEqual(a.nodes.map(n => n.id), ['a', 'g', 'down', 'up'].sort((x, y) => a.nodes.findIndex(n => n.id === x) - a.nodes.findIndex(n => n.id === y)));
  assert.equal(nodeOf(a, 'down').next, null); assert.equal(removeNode(a, 'a'), false, 'la dernière boucle reste');
});

test('rangement : aucun chevauchement, ouvert ou replié', () => {
  const a = defaultAlive();
  const check = () => {
    layout(a);
    const hidden = hiddenNodes(a), boxes = [];
    for (const n of a.nodes) if (!hidden.has(n.id)) { boxes.push([n.id, n.x, n.y, GRID.H]); if (n.kind === 'loop' && !n.folded) boxes.push([`${n.id}:ex`, n.ex.x, n.ex.y, exHeight(n)]); }
    for (const p of boxes) for (const q of boxes) if (p !== q) assert.ok(Math.abs(p[1] - q[1]) >= GRID.W || p[2] + p[3] <= q[2] || q[2] + q[3] <= p[2], `${p[0]} / ${q[0]}`);
    return hidden.size;
  };
  assert.ok(check() > 0);
  for (const l of loopsOf(a)) l.folded = false;
  assert.equal(check(), 0);
  nodeOf(a, 'stand').folded = true; check();
});

test('entrée et sortie libres : temps avant la première clé et après la dernière', () => {
  const a = newAnimation(rig, { fps: 12, duration: 2, mode: 'fk' });
  a.loop = false;
  assert.deepEqual(leadOf(a), { in: 0, out: 0 }, 'une seule clé au début : pose tenue');
  a.keys = [{ ...a.keys[0], t: 5 / 12 }, { ...a.keys[0], t: 1.5 }];
  assert.deepEqual(leadOf(a), { in: 0.4167, out: 0.5 });
  a.loop = true;
  assert.deepEqual(leadOf(a), { in: 0, out: 0 });
});

test('poses fournies : au-dessus du sol, membres entiers', () => {
  for (const id of Object.keys(POSES)) {
    const { pos } = rig.world(poseTake(id, rig).poseAt(0).fk);
    for (const [b, p] of Object.entries(pos)) assert.ok(p.y > -0.03 && Number.isFinite(p.x), `${id} ${b} ${p.y}`);
  }
});

test('mélange : exact aux deux bouts, pieds posés pendant la descente', () => {
  const a = poseTake('stand', rig).poseAt(0), b = poseTake('kneel', rig).poseAt(0);
  assert.ok(gap(mixPose(rig, a, b, 1e-6), a) < 0.01); assert.ok(gap(mixPose(rig, a, b, 1 - 1e-6), b) < 0.01);
  const m = autoMove(rig, poseTake('stand', rig), poseTake('kneel', rig), 1.4);
  for (let t = 0; t <= 1.4; t += 0.05) assert.ok(rig.world(m.poseAt(t).fk).pos.leftFoot.y > 0.02, `t=${t}`);
});

test('raccords : aucun saut, quel que soit l’enchaînement', () => {
  const stand = poseTake('stand', rig), kneel = poseTake('kneel', rig), p = new PosePlayer(rig);
  const free = { duration: 1.5, loops: false, leadIn: 0.4, leadOut: 0.4, poseAt: t => variantTake('wave', rig).poseAt(1 + t) };
  p.play(stand, { loop: true });
  let prev = null, worst = 0;
  const run = s => { for (let i = 0; i < s * 60; i++) { const end = p.update(1 / 60); if (prev) worst = Math.max(worst, gap(prev, p.pose)); prev = p.pose; if (end) return; } };
  run(1); p.play(free); run(9); p.play(stand, { blend: 0.4, loop: true }); run(0.2);
  p.play(autoMove(rig, stand, kneel, 1.4), { blend: 0.3 }); run(9); p.play(kneel, { loop: true }); run(1);
  p.play(layerTake(variantTake('lookAround', rig), kneel)); run(1); p.play(reverseTake(free)); run(9);
  assert.ok(worst < 0.25, `écart maximal entre deux images : ${worst.toFixed(3)} rad`);
});

test('mouvement intégré à genoux : les jambes restent à genoux', () => {
  const k = poseTake('kneel', rig), l = layerTake(variantTake('lookAround', rig), k);
  assert.ok(angle(l.poseAt(2).fk.r.leftUpperLeg, k.poseAt(2).fk.r.leftUpperLeg) < 1e-3);
  assert.ok(angle(l.poseAt(2).fk.r.head, k.poseAt(2).fk.r.head) > 0.2);
});

test('image 0 reliée à la pose de départ, dernière image à la pose d’arrivée', () => {
  const stand = poseTake('stand', rig), kneel = poseTake('kneel', rig).poseAt(0);
  const take = { duration: 2, loops: false, leadIn: 0.5, leadOut: 0.5, poseAt: () => variantTake('stretch', rig).poseAt(2) };
  const o = { before: { pose: stand.poseAt(0) }, after: kneel };
  assert.ok(gap(linkedPose(rig, take, 0, o), stand.poseAt(0)) < 1e-6);
  assert.ok(gap(linkedPose(rig, take, 2, o), kneel) < 1e-6);
  assert.equal(linkedPose(rig, take, 1, o), null);
});

// Real case: two IK keys (standing at frame 5, one knee on the ground at frame 20),
// free entry and exit. The legs flipped by 180° from one frame to the next.
test('se mettre à genoux : aucune jambe qui se retourne, rien sous le sol', () => {
  const stand = poseTake('stand', rig), kneel = poseTake('kneel', rig).poseAt(0), s0 = stand.poseAt(0);
  const down = rig.ikFromFk(s0.fk), side = down.leftFoot.p[0];
  Object.assign(down, { hips: { p: [0, 0.44, 0.05], q: [0.461, 0, 0, 0.888] }, chest: [0.294, 0.403, 0.138, 0.856], rightFoot: { p: [-side, 0.119, -0.386], q: [0.742, 0, 0, 0.671] }, leftKnee: [side, 0.49, 0.49], rightKnee: [-side, 0.49, 0.49] });
  const a = { ...newAnimation(rig, { fps: 12, duration: 41 / 12 }), loop: false };
  a.keys = [[5, rig.ikFromFk(s0.fk)], [20, down]].map(([f, body]) => ({ t: f / 12, body, fingers: s0.fingers, expr: {} }));
  for (const known of [true, false]) {
    a.edges = known ? { in: { body: rig.ikFromFk(s0.fk), fingers: s0.fingers, expr: {} }, out: { body: rig.ikFromFk(kneel.fk), fingers: kneel.fingers, expr: {} } } : undefined;
    const lead = leadOf(a), take = { duration: a.duration, loops: false, leadIn: lead.in, leadOut: lead.out, poseAt: t => fkAt(a, rig, t) };
    const refs = { before: { pose: s0, next: stand.poseAt(1 / 60) }, after: kneel };
    let prev = null;
    for (let i = 0; i <= 205; i++) {
      const p = linkedPose(rig, take, i / 60, refs) ?? take.poseAt(i / 60), { pos } = rig.world(p.fk);
      if (prev) for (const b of Object.keys(PARENT)) if (/Leg|Foot/.test(b) || i <= 25 || i > 101) assert.ok(angle(p.fk.r[b], prev.fk.r[b]) < 0.27, `${b} image ${i / 5} : ${angle(p.fk.r[b], prev.fk.r[b]).toFixed(2)} rad`);
      if (i > 100) for (const b of ['leftLowerLeg', 'rightLowerLeg', 'leftFoot', 'rightFoot', 'leftToes', 'rightToes']) assert.ok(pos[b].y > -0.03, `${b} image ${i / 5} : ${pos[b].y.toFixed(3)} m`);
      prev = p;
    }
    // Start identical to the first key: the body does not move before it.
    if (known) assert.ok(gap(linkedPose(rig, take, 0.3, refs), s0) < 0.05);
  }
});

// three.js only writes a value if it changes from one frame to the next: putting
// the skeleton back to rest between two reads left a T pose in its place.
test('fichier relu : un départ immobile garde sa pose, sans pose en T', () => {
  const scene = new THREE.Group(), nodes = {}, face = { weight: 0 };
  for (const b of rig.order) { const n = nodes[b] = new THREE.Object3D(); n.name = b; n.position.copy(rig.offset[b]); (nodes[rig.parent[b]] ?? scene).add(n); }
  scene.add(Object.assign(new THREE.Object3D(), { name: 'face' })); Object.defineProperty(scene.children.at(-1), 'weight', { get: () => face.weight, set: v => { face.weight = v; } });
  const vrm = { scene, humanoid: { getNormalizedBoneNode: b => nodes[b], resetNormalizedPose() { for (const b of rig.order) { nodes[b].quaternion.identity(); nodes[b].position.copy(rig.offset[b]); } } }, expressionManager: { resetValues() { face.weight = 0; }, getExpression: () => face } };
  const down = [0, 0, -0.6, 0.8], up = [0, 0, 0.6, 0.8], T = [0, 0.5, 1];
  const clip = new THREE.AnimationClip('x', 1, [
    new THREE.QuaternionKeyframeTrack('leftUpperArm.quaternion', T, [...down, ...down, ...up]), new THREE.VectorKeyframeTrack('hips.position', T, [0, 0.8, 0, 0, 0.8, 0, 0, 0.4, 0]),
    new THREE.NumberKeyframeTrack('face.weight', T, [0.7, 0.7, 0.2])]);
  const k = clipTake(clip, vrm, rig, ['happy']);
  for (const t of [0, 0.1, 0.25, 0.4, 0.5]) { const p = k.poseAt(t); assert.ok(angle(p.fk.r.leftUpperArm, down) < 0.01, `bras à ${t} s`); assert.ok(Math.abs(p.fk.hp[1] - 0.8) < 0.01, `hanches à ${t} s`); assert.ok(Math.abs(p.expr.happy - 0.7) < 0.01, `visage à ${t} s`); }
  assert.ok(angle(k.poseAt(1).fk.r.leftUpperArm, up) < 0.01);
  assert.ok(angle(nodes.leftUpperArm.quaternion.toArray(), [0, 0, 0, 1]) < 1e-6, 'squelette rendu au repos');
});

test('geste fait debout, rejoué assise : jambes en place, bras au repos sur les genoux', () => {
  const stand = poseTake('stand', rig), rest = stand.poseAt(0), up = structuredClone(rest);
  up.fk.r.rightUpperArm = [0, 0, -0.38, 0.92]; up.fk.r.hips = [0.17, 0, 0, 0.985]; up.fk.r.leftUpperLeg = [-0.17, 0, 0, 0.985];
  const wave = { duration: 2, loops: false, leadIn: 0, leadOut: 0, upper: true, poseAt: t => mixPose(rig, rest, up, Math.sin(Math.PI * t / 2)) };
  assert.equal(layerTake(wave, stand, { rig }), wave, 'debout : le geste entier');
  for (const id of ['kneel', 'sit', 'kneelUp', 'sitSide', 'sitCross']) {
    const base = poseTake(id, rig), l = layerTake(wave, base, { rig }), b = base.poseAt(1), p = l.poseAt(1);
    for (const k of ['hips', 'leftUpperLeg', 'leftLowerLeg', 'rightFoot']) assert.ok(angle(p.fk.r[k], b.fk.r[k]) < 1e-3, `${id} ${k}`);
    assert.deepEqual(p.fk.hp, b.fk.hp);
    assert.ok(angle(p.fk.r.leftUpperArm, b.fk.r.leftUpperArm) < 1e-3, `${id} : le bras immobile garde la posture`);
    assert.ok(angle(p.fk.r.rightUpperArm, up.fk.r.rightUpperArm) < 1e-3, `${id} : le bras du geste`);
    assert.ok(angle(p.fk.r.spine, b.fk.r.spine) > 0.2, `${id} : l’élan des hanches passe dans le dos`);
    assert.ok(gap({ fk: l.poseAt(0).fk }, { fk: base.poseAt(0).fk }) < 0.35, `${id} : départ proche de la posture`);
  }
  // Pack stance: the left hand stays on the hip in the file, and rests on the knees here.
  const hip = structuredClone(rest); hip.fk.r.leftUpperArm = [0, 0.4, -0.2, 0.894];
  const both = structuredClone(up); both.fk.r.leftUpperArm = hip.fk.r.leftUpperArm;
  const sit = poseTake('sit', rig), g = layerTake({ ...wave, poseAt: t => mixPose(rig, hip, both, Math.sin(Math.PI * t / 2)) }, sit, { rig });
  assert.ok(angle(g.poseAt(1).fk.r.leftUpperArm, sit.poseAt(1).fk.r.leftUpperArm) < 1e-3, 'main sur la hanche : elle suit la posture');
  assert.ok(angle(g.poseAt(1).fk.r.rightUpperArm, both.fk.r.rightUpperArm) < 1e-3);
  const plain = { ...wave, upper: false };
  assert.equal(layerTake(plain, poseTake('sit', rig), { rig }), plain, 'fichier non marqué : inchangé');
});
