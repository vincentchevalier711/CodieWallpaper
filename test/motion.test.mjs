// Moteur d'animation : animations sans boucle, réactions, fondus.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { Motion, clipLoops } from '../src/renderer/motion.mjs';
import { sanitizeScene } from '../src/main/scenes.mjs';

const DT = 1 / 30;
function setup() {
  const scene = new THREE.Object3D(), nodes = {};
  for (const b of ['hips', 'spine', 'head', 'leftUpperArm', 'rightUpperArm']) { nodes[b] = new THREE.Object3D(); nodes[b].name = b; scene.add(nodes[b]); }
  const m = new Motion({ scene, humanoid: { getNormalizedBoneNode: b => nodes[b] ?? null } });
  m.calm = true; // pas de variantes au hasard pendant les tests
  const run = s => { for (let t = 0; t < s; t += DT) m.update(DT); };
  return { m, nodes, run };
}
// Tête tournée de `from` à `to` radians autour de X.
function clip(name, from, to, duration = 3, fps = 30) {
  const n = Math.round(duration * fps) + 1, times = [], values = [];
  for (let i = 0; i < n; i++) {
    times.push(i / fps);
    values.push(...new THREE.Quaternion().setFromEuler(new THREE.Euler(from + (to - from) * i / (n - 1), 0, 0)).toArray());
  }
  return new THREE.AnimationClip(name, duration, [new THREE.QuaternionKeyframeTrack('head.quaternion', times, values)]);
}
const weight = a => (a.isScheduled() ? a.getEffectiveWeight() : 0);

test('clipLoops : raccord, victoire, clés espacées et indication du studio', () => {
  assert.equal(clipLoops(clip('immobile', 0.2, 0.2)), true);
  assert.equal(clipLoops(clip('victoire', 0, 1.5)), false);
  assert.equal(clipLoops(clip('deux clés', 0, 1.5, 3, 1 / 3)), false);
  const c = clip('studio', 0, 1.5); c.userData = { loop: true };
  assert.equal(clipLoops(c), true);
});

test('une animation sans boucle dans une scène se joue une fois puis rend la main au repos', () => {
  const { m, run } = setup();
  const e = m.entryFor(clip('victoire', 0, 1.5));
  m.setFixed(e);
  assert.equal(m.fixed.once, true);
  run(2);
  assert.ok(m.fixed);
  run(2);
  assert.equal(m.fixed, null);
  assert.equal(weight(e.action), 0);
  assert.equal(weight(m.base), 1);
  assert.equal(m.play('wave'), true, 'les animations intégrées rejouent');
});

test('onEnd : appelé une seule fois, et la dernière image tient jusqu’à la suite', () => {
  const { m, nodes, run } = setup();
  let ends = 0;
  m.setFixed(m.entryFor(clip('victoire', 0, 1.5)), { cut: true, onEnd: () => ends++ });
  run(6);
  assert.equal(ends, 1);
  assert.ok(Math.abs(nodes.head.rotation.x - 1.5) < 0.01, `tête à ${nodes.head.rotation.x}`);
});

test('pose en boucle : elle tourne sans fin et reprend après une réaction', () => {
  const { m, run } = setup();
  const e = m.entryFor(clip('repos', 0.2, 0.2));
  m.setFixed(e);
  run(20);
  assert.equal(m.fixed.entry, e);
  assert.equal(m.greet(), false, 'pas de salut automatique pendant une pose');
  assert.equal(m.play('wave'), true);
  run(1.5);
  assert.equal(m.current.id, 'wave');
  assert.equal(weight(e.action), 0);
  run(4);
  assert.equal(m.current, null);
  assert.equal(weight(e.action), 1);
});

test('pose figée : reste à son instant, même après une réaction', () => {
  const { m, nodes, run } = setup();
  m.setFixed(m.entryFor(clip('victoire', 0, 1.5)), { hold: 1 });
  run(5);
  assert.ok(Math.abs(nodes.head.rotation.x - 0.5) < 0.01);
  m.play('wave'); run(6);
  assert.ok(Math.abs(nodes.head.rotation.x - 0.5) < 0.01);
});

test('réaction pendant une animation sans boucle : on passe à la suite', () => {
  const { m, run } = setup();
  let ends = 0;
  m.setFixed(m.entryFor(clip('victoire', 0, 1.5, 10)), { onEnd: () => { ends++; m.setFixed(null); } });
  run(1); m.play('wave'); run(6);
  assert.equal(ends, 1);
  assert.equal(m.current, null);
  assert.equal(weight(m.base), 1);
});

test('fondu : aucun saut entre deux poses, à la fin, ni au raccord d’une boucle forcée', () => {
  const { m, nodes } = setup();
  m.update(DT);
  let prev = nodes.head.rotation.x, max = 0;
  const run = s => { for (let t = 0; t < s; t += DT) { m.update(DT); max = Math.max(max, Math.abs(nodes.head.rotation.x - prev)); prev = nodes.head.rotation.x; } };
  m.setFixed(m.entryFor(clip('a', 0, 1.5)), { playback: 'loop' }); run(10);
  m.setFixed(m.entryFor(clip('b', -0.5, -0.5))); run(3);
  m.setFixed(m.entryFor(clip('c', 0, 1.5))); run(6);
  m.addExternal(clip('excited', 0, 1.5), { id: 'excited' });
  m.play('excited'); run(6);
  assert.equal(m.current, null);
  assert.ok(max < 0.16, `saut de ${max.toFixed(3)} rad en une image`);
});

test('coupure : au changement de scène, l’ancienne pose disparaît aussitôt', () => {
  const { m, nodes } = setup();
  m.setFixed(m.entryFor(clip('a', 1, 1)), { cut: true }); m.update(DT);
  m.setFixed(m.entryFor(clip('b', -0.5, -0.5)), { cut: true }); m.update(DT);
  assert.ok(Math.abs(nodes.head.rotation.x + 0.5) < 0.001);
});

test('animation très brève : elle est vraiment jouée', () => {
  const { m, nodes, run } = setup();
  m.addExternal(clip('bref', 0, 0.6, 0.6), { id: 'bref' });
  m.play('bref'); run(0.35);
  assert.equal(m.current?.id, 'bref');
  assert.ok(nodes.head.rotation.x > 0.2);
});

test('scène : le mode de lecture est conservé, et automatique pour les anciennes scènes', () => {
  const pose = p => sanitizeScene({ character: { spots: [{ pose: p }] } }).character.spots[0].pose;
  assert.equal(pose({ type: 'builtin', id: 'wave', playback: 'once' }).playback, 'once');
  assert.equal(pose({ type: 'builtin', id: 'wave' }).playback, 'auto');
  assert.equal(pose({ type: 'builtin', id: 'wave', playback: 'x' }).playback, 'auto');
  assert.equal(pose({ type: 'idle' }).playback, undefined);
});

test('gestes : une pose choisie peut réagir à la parole et au salut, puis reprend', () => {
  const { m, run } = setup();
  m.addExternal(clip('parle', 0, 0.5, 2), { id: 'parle', category: 'talk' });
  const e = m.entryFor(clip('repos', 0.2, 0.2));
  m.setFixed(e);
  assert.equal(m.talk(), false, 'par défaut, la pose n’est pas interrompue');
  m.reactive = true;
  assert.equal(m.talk(), true);
  run(3);
  assert.equal(m.current, null);
  assert.equal(weight(e.action), 1);
  assert.equal(m.greet(), true);
  run(6); m.setFixed(null); m.reactive = false;
  assert.equal(m.talk(), false, 'désactivé aussi au repos');
});

test('scène : gestes et position permanente, valeurs des anciennes scènes', () => {
  const spot = s => sanitizeScene({ character: { spots: [s] } }).character.spots[0];
  assert.equal(spot({ pose: { type: 'idle' } }).react, true);
  assert.equal(spot({ pose: { type: 'builtin', id: 'wave' } }).react, false);
  assert.equal(spot({ pose: { type: 'builtin', id: 'wave' }, react: true }).react, true);
  assert.equal(spot({}).stay, false);
  assert.equal(spot({ stay: true }).stay, true);
});
