import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultAlive, normalizeAlive, findRoute, Director } from '../src/shared/alive.mjs';
import { VARIANT_LABELS } from '../src/shared/gestures.mjs';
import { VARIANTS } from '../src/renderer/motion.mjs';
import { Rig, util, PARENT } from '../src/studio/rig.mjs';
import { newAnimation, leadOf } from '../src/studio/anim.mjs';
import { POSES, poseTake, variantTake, layerTake, autoMove, linkedPose, PosePlayer, reverseTake, mixPose } from '../src/renderer/takes.mjs';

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

test('configuration : liens morts retirés, valeurs bornées', () => {
  assert.equal(normalizeAlive({ stances: [] }), null);
  const a = normalizeAlive({ start: 'x', stances: [{ id: 'a', wait: [9, 2], idles: [{ id: '../x' }, { id: 'lib:b.vrma', weight: 99 }], emotions: { joy: { mode: 'via', to: 'zz' } } }, { id: 'a' }], transitions: [{ from: 'a', to: 'b' }, { from: 'a', to: 'a' }] });
  assert.equal(a.start, 'a'); assert.equal(a.stances.length, 1); assert.equal(a.transitions.length, 0);
  assert.deepEqual(a.stances[0].wait, [9, 9]);
  assert.deepEqual(a.stances[0].idles, [{ id: 'lib:b.vrma', weight: 5, upper: false }]);
  assert.equal(a.stances[0].emotions.joy.mode, 'face');
});

test('premier démarrage : reprend la bibliothèque et les gestes des réglages', () => {
  const a = defaultAlive({ library: [{ id: 'x.vrma', enabled: true, category: 'idle', weight: 2 }, { id: 'g.vrma', enabled: true, category: 'gesture' }], emotions: { sad: { anims: [{ id: 'lib:g.vrma', weight: 1 }] } } });
  assert.ok(a.stances[0].idles.some(x => x.id === 'lib:x.vrma'));
  assert.ok(!a.stances[0].idles.some(x => x.id === 'lib:g.vrma'));
  assert.equal(a.stances[0].emotions.sad.gestures[0].id, 'lib:g.vrma');
  assert.equal(findRoute(a, 'kneel', 'sit').length, 2, 'passe par debout');
});

test('à genoux : « via » se relève, joue le geste, puis revient', () => {
  const d = new Director(defaultAlive(), { random: () => 0.5 });
  d.begin('kneel');
  const s = [d.emotion('excited')];
  while (s.at(-1).type !== 'rest') s.push(d.finished());
  assert.deepEqual(s.map(x => x.type), ['move', 'gesture', 'move', 'rest']);
  assert.equal(s[1].stance, 'stand'); assert.equal(d.stance, 'kneel');
  assert.equal(d.emotion('tired'), null, 'visage seul'); assert.equal(d.step.type, 'rest');
});

test('une émotion reçue pendant un déplacement attend l’arrivée', () => {
  const d = new Director(defaultAlive(), { random: () => 0.5 });
  d.begin('kneel'); d.goTo('stand');
  assert.equal(d.emotion('laugh'), null);
  const next = d.finished();
  assert.equal(next.type, 'gesture'); assert.equal(next.stance, 'stand');
});

test('au repos : animations de la pose, puis changement de pose', () => {
  const d = new Director(defaultAlive(), { random: () => 0.5 });
  d.begin(); d.stay = 1e9;
  assert.equal(d.tick(0.1), null);
  assert.equal(d.tick(60).type, 'idle');
  d.finished(); d.stay = 0;
  assert.equal(d.tick(60).type, 'move');
  d.auto = false; d.finished();
  assert.equal(d.tick(1e6), null);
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
  assert.ok(gap(mixPose(rig, a, b, 1e-4), a) < 0.01); assert.ok(gap(mixPose(rig, a, b, 1 - 1e-4), b) < 0.01);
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
