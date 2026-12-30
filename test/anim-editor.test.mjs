// Tests of the animation editor prototype (skeleton, IK, interpolation, .vrma export).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { VRMAnimationLoaderPlugin } from '@pixiv/three-vrm-animation';
import { Rig, util, mirrorFk } from '../src/studio/rig.mjs';
import { newAnimation, evaluate, fkAt, convertMode, analyze, reduceKeys } from '../src/studio/anim.mjs';
import { buildVrma } from '../src/studio/vrma.mjs';
import { handRotations, PRESETS } from '../src/studio/hands.mjs';

// Simplified humanoid skeleton (metres, canonical frame, T pose).
const REST = {
  hips: [0, 0.95, 0], spine: [0, 1.05, 0], chest: [0, 1.18, 0], upperChest: [0, 1.3, 0], neck: [0, 1.42, 0], head: [0, 1.5, 0],
  leftShoulder: [0.04, 1.38, 0], leftUpperArm: [0.15, 1.38, 0], leftLowerArm: [0.42, 1.38, 0], leftHand: [0.66, 1.38, 0],
  rightShoulder: [-0.04, 1.38, 0], rightUpperArm: [-0.15, 1.38, 0], rightLowerArm: [-0.42, 1.38, 0], rightHand: [-0.66, 1.38, 0],
  leftUpperLeg: [0.09, 0.9, 0], leftLowerLeg: [0.09, 0.5, 0], leftFoot: [0.09, 0.08, 0], leftToes: [0.09, 0.02, 0.12],
  rightUpperLeg: [-0.09, 0.9, 0], rightLowerLeg: [-0.09, 0.5, 0], rightFoot: [-0.09, 0.08, 0], rightToes: [-0.09, 0.02, 0.12],
  leftThumbMetacarpal: [0.68, 1.37, 0.03], leftThumbProximal: [0.71, 1.37, 0.05], leftThumbDistal: [0.74, 1.37, 0.07],
  leftIndexProximal: [0.74, 1.38, 0.02], leftIndexIntermediate: [0.78, 1.38, 0.02], leftIndexDistal: [0.8, 1.38, 0.02],
};
const rig = new Rig(REST);
const q = (x, y, z) => util.arr(new THREE.Quaternion().setFromEuler(new THREE.Euler(x, y, z)));
const angle = (a, b) => util.qa(a).angleTo(util.qa(b));

function samplePose() {
  const fk = rig.restFk();
  fk.hp = [0.02, 0.93, 0.01];
  Object.assign(fk.r, {
    hips: q(0.05, 0.2, 0), spine: q(0.1, 0, 0.05), chest: q(0.1, 0.05, 0), upperChest: q(0.05, 0, 0),
    leftUpperArm: q(0.2, 0.3, -1.0), leftLowerArm: q(0, -0.9, 0), leftHand: q(0.2, 0, 0.1),
    rightUpperArm: q(-0.1, -0.2, 1.1), rightLowerArm: q(0, 0.6, 0),
    leftUpperLeg: q(-0.4, 0, 0.05), leftLowerLeg: q(0.6, 0, 0), leftFoot: q(-0.2, 0, 0),
    rightUpperLeg: q(-0.1, 0, -0.03), rightLowerLeg: q(0.2, 0, 0), neck: q(0.1, 0.2, 0), head: q(0.1, 0.1, 0),
  });
  return fk;
}

test('FK -> IK -> FK garde les extrémités en place', () => {
  const fk = samplePose();
  const back = rig.solve(rig.ikFromFk(fk));
  const a = rig.world(fk), b = rig.world(back);
  for (const e of ['leftHand', 'rightHand', 'leftFoot', 'rightFoot', 'head', 'hips']) {
    assert.ok(a.rot[e].angleTo(b.rot[e]) < 1e-3, `${e} tourné`);
    // The head moves a bit: the curvature of the back is redistributed (expected degradation).
    assert.ok(a.pos[e].distanceTo(b.pos[e]) < (e === 'head' ? 0.03 : 2e-3), `${e} déplacé de ${a.pos[e].distanceTo(b.pos[e])}`);
  }
  // Elbows / knees stay on the same side.
  // Elbows follow the shoulders (which move with the back), knees stay exact.
  for (const j of ['leftLowerArm', 'rightLowerArm']) assert.ok(a.pos[j].distanceTo(b.pos[j]) < 0.03, j);
  for (const j of ['leftLowerLeg', 'rightLowerLeg']) assert.ok(a.pos[j].distanceTo(b.pos[j]) < 2e-3, j);
});

test('IK -> FK -> IK est exact', () => {
  const ik = rig.ikFromFk(samplePose());
  const fk = rig.solve(ik);
  const ik2 = rig.ikFromFk(fk);
  const w1 = rig.world(fk), w2 = rig.world(rig.solve(ik2));
  for (const b of rig.order) assert.ok(w1.pos[b].distanceTo(w2.pos[b]) < 1e-3, b);
});

test('cible hors de portée : le bras est tendu vers elle', () => {
  const ik = rig.ikFromFk(rig.restFk());
  ik.leftHand.p = [2, 1.38, 0];
  const w = rig.world(rig.solve(ik));
  const dir = w.pos.leftHand.clone().sub(w.pos.leftUpperArm).normalize();
  assert.ok(dir.x > 0.99);
});

test('interpolation lisse et boucle', () => {
  const anim = newAnimation(rig, { fps: 10, duration: 2, mode: 'fk' });
  const k1 = structuredClone(anim.keys[0]);
  k1.t = 1; k1.body.r.head = q(0.5, 0, 0);
  anim.keys.push(k1);
  const mid = evaluate(anim, 0.5).body.r.head;
  const a = angle(mid, [0, 0, 0, 1]);
  assert.ok(a > 0.2 && a < 0.3, `milieu : ${a}`);
  // Loop: at 1.5 s we come back towards key 0; at 2 s equal to key 0.
  assert.ok(angle(evaluate(anim, 2).body.r.head, [0, 0, 0, 1]) < 1e-6);
  assert.ok(angle(evaluate(anim, 1.5).body.r.head, [0, 0, 0, 1]) < 0.3);
  anim.interpolation = 'step';
  assert.ok(angle(evaluate(anim, 0.9).body.r.head, [0, 0, 0, 1]) < 1e-6);
});

test('conversion de mode et analyse', () => {
  const anim = newAnimation(rig, { fps: 12, duration: 1, mode: 'fk' });
  const k = structuredClone(anim.keys[0]); k.t = 0.5; k.body = samplePose(); anim.keys.push(k);
  const before = rig.world(fkAt(anim, rig, 0.5).fk).pos.leftHand;
  convertMode(anim, rig, 'ik');
  assert.equal(anim.mode, 'ik');
  const after = rig.world(fkAt(anim, rig, 0.5).fk).pos.leftHand;
  assert.ok(before.distanceTo(after) < 2e-3);
  const r = analyze(anim, rig);
  assert.ok(r.effectors.leftHand.maxSpeed > 0);
  assert.equal(typeof r.summary, 'string');
});

test('réduction des clés', () => {
  const anim = newAnimation(rig, { fps: 10, duration: 2, mode: 'fk' });
  anim.loop = false;
  anim.keys = [];
  for (let i = 0; i <= 20; i++) { const fk = rig.restFk(); fk.r.head = q(0.4 * i / 20, 0, 0); anim.keys.push({ t: i / 10, body: fk, fingers: {}, expr: {} }); }
  const removed = reduceKeys(anim, rig, 1);
  assert.ok(removed > 10, `${removed} clés retirées`);
});

test('miroir', () => {
  const fk = samplePose();
  const m = mirrorFk(fk);
  const a = rig.world(fk), b = rig.world(m);
  const p = a.pos.leftHand, pm = b.pos.rightHand;
  assert.ok(Math.abs(p.x + pm.x) < 1e-3 && Math.abs(p.y - pm.y) < 1e-3 && Math.abs(p.z - pm.z) < 1e-3);
});

test('préréglages de mains : rotations valides, main droite en miroir', () => {
  for (const [id, def] of Object.entries(PRESETS)) {
    const l = handRotations(rig, 'left', def), r = handRotations(rig, 'right', def);
    assert.ok(Object.keys(l).length >= 3, id);
    assert.deepEqual(r.rightIndexProximal, [l.leftIndexProximal[0], -l.leftIndexProximal[1], -l.leftIndexProximal[2], l.leftIndexProximal[3]]);
  }
  // Fist: the index folds towards the palm (-Y).
  const fist = handRotations(rig, 'left', PRESETS.fist);
  const fk = rig.restFk();
  const w = rig.world(fk, fist);
  assert.ok(w.pos.leftIndexDistal.y < REST.leftIndexDistal[1] - 0.02);
});

test('export .vrma relu par three-vrm-animation', async () => {
  const anim = newAnimation(rig, { fps: 12, duration: 1.5, mode: 'ik' });
  const k = structuredClone(anim.keys[0]); k.t = 0.75; k.body = rig.ikFromFk(samplePose()); k.expr = { happy: 0.8 };
  k.fingers = handRotations(rig, 'left', PRESETS.peace);
  anim.keys.push(k);
  const glb = buildVrma(anim, rig, { rate: 30 });
  const loader = new GLTFLoader();
  loader.register(p => new VRMAnimationLoaderPlugin(p));
  const gltf = await loader.parseAsync(glb.buffer.slice(glb.byteOffset, glb.byteOffset + glb.byteLength), '');
  const va = gltf.userData.vrmAnimations?.[0];
  assert.ok(va, 'animation VRM lue');
  assert.ok(Math.abs(va.duration - 1.5) < 1e-6);
  assert.ok(va.humanoidTracks.rotation.has('leftUpperArm'));
  assert.ok(va.humanoidTracks.translation.has('hips'));
  assert.ok(va.expressionTracks.preset.has('happy'));
  // The quaternion read at t = 0.75 matches the edited pose.
  const tr = va.humanoidTracks.rotation.get('leftLowerArm');
  const i = 24;
  const got = Array.from(tr.values.slice(i * 4, i * 4 + 4));
  const want = fkAt(anim, rig, i / 30).fk.r.leftLowerArm;
  assert.ok(angle(got, want) < 1e-3, `écart ${angle(got, want)} : ${got} / ${want}`);
  assert.ok(va.humanoidTracks.rotation.has('leftIndexProximal'));
});

test('boucle : une clé à t = durée ne crée pas de démarrage brusque', () => {
  const anim = newAnimation(rig, { fps: 12, duration: 2, mode: 'fk' });
  const k = structuredClone(anim.keys[0]); k.t = 1; k.body.r.head = q(0.6, 0, 0); anim.keys.push(k);
  const end = structuredClone(anim.keys[0]); end.t = 2; anim.keys.push(end);
  // Angular speed at the start ≈ the one just before the end (continuous loop).
  const v = (t0, t1) => angle(evaluate(anim, t0).body.r.head, evaluate(anim, t1).body.r.head) / (t1 - t0);
  const start = v(0, 1 / 60), before = v(2 - 1 / 60, 2);
  assert.ok(Math.abs(start - before) < 0.05, `départ ${start} / fin ${before}`);
});

// The missing neighbour of the first and last keys was read as a T pose: with one key
// per frame, the arms jumped by several degrees at the first frame.
test('première et dernière clés : aucun sursaut vers la pose en T', () => {
  const anim = { ...newAnimation(rig, { fps: 30, duration: 1, mode: 'fk' }), loop: false };
  const arm = [0, 0, -0.573, 0.819];
  anim.keys = Array.from({ length: 31 }, (_, i) => ({ t: i / 30, body: { hp: rig.restHips.slice(), r: { leftUpperArm: arm.slice() } }, fingers: { leftIndexProximal: [0, 0, -0.3, 0.954] }, expr: {} }));
  for (const t of [1 / 60, 0.01, 0.5, 1 - 1 / 60]) {
    const p = evaluate(anim, t);
    assert.ok(angle(p.body.r.leftUpperArm, arm) < 0.01, `bras à ${t} s : ${angle(p.body.r.leftUpperArm, arm)}`);
    assert.ok(angle(p.fingers.leftIndexProximal, [0, 0, -0.3, 0.954]) < 0.01, `doigt à ${t} s`);
  }
  // A bone missing from a neighbouring key that exists is still at rest.
  delete anim.keys[4].body.r.leftUpperArm;
  assert.ok(angle(evaluate(anim, 4 / 30).body.r.leftUpperArm ?? [0, 0, 0, 1], [0, 0, 0, 1]) < 0.01);
});

test('export allégé : même mouvement, moins de données, geste valable assise signalé', async () => {
  const anim = { ...newAnimation(rig, { fps: 30, duration: 2, mode: 'fk' }), loop: false, upper: true };
  const k = structuredClone(anim.keys[0]); k.t = 1; k.body.r.rightUpperArm = q(0, 0, -1.1); anim.keys.push(k, { ...structuredClone(anim.keys[0]), t: 2 });
  const full = buildVrma(anim, rig), light = buildVrma(anim, rig, { tolerance: 0.004 });
  assert.ok(light.length < full.length * 0.5, `${light.length} / ${full.length}`);
  const loader = new GLTFLoader(); loader.register(p => new VRMAnimationLoaderPlugin(p));
  const gltf = await loader.parseAsync(light.buffer.slice(light.byteOffset, light.byteOffset + light.byteLength), '');
  assert.equal(gltf.parser.json.animations[0].extras.upper, true);
  const tr = gltf.userData.vrmAnimations[0].humanoidTracks.rotation.get('rightUpperArm'), read = tr.createInterpolant ? tr.createInterpolant(new Float32Array(4)) : new THREE.QuaternionLinearInterpolant(tr.times, tr.values, 4, new Float32Array(4));
  for (let t = 0; t <= 2; t += 0.05) assert.ok(angle(Array.from(read.evaluate(t)), fkAt(anim, rig, t).fk.r.rightUpperArm) < 0.012, `t=${t.toFixed(2)}`);
});

test('key reduction: every original frame stays within the tolerance, expressions included', () => {
  const a = newAnimation(rig, { fps: 30, duration: 2, mode: 'fk' });
  a.loop = false;
  // Slow drift with a small tremble: removing keys one by one used to add up the errors.
  a.keys = Array.from({ length: 61 }, (_, f) => {
    const x = f / 30, fk = rig.restFk();
    fk.r.head = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.4 * Math.sin(3 * x) + 0.03 * Math.sin(17 * x), 0.5 * x, 0)).toArray();
    return { t: x, body: fk, fingers: {}, expr: f === 30 ? { blink: 1 } : {} };
  });
  const before = structuredClone(a.keys), removed = reduceKeys(a, rig, 3);
  assert.ok(removed > 20, `${removed} keys removed`);
  for (const k of before) {
    const got = fkAt(a, rig, k.t), e = new THREE.Quaternion(...k.body.r.head).angleTo(new THREE.Quaternion(...(got.fk.r.head.toArray?.() ?? got.fk.r.head)));
    assert.ok(THREE.MathUtils.radToDeg(e) <= 3.01, `${THREE.MathUtils.radToDeg(e)}° at ${k.t}`);
  }
  assert.ok(a.keys.some(k => k.expr.blink === 1), 'the blink is kept');
});

test('IK: a leg folding all the way does not turn around', () => {
  const ik = rig.ikFromFk(rig.restFk()), hip = rig.world(rig.restFk()).pos.leftUpperLeg;
  let last = null;
  for (let d = 0.4; d >= 0.05; d -= 0.005) { // the ankle comes up to the hip
    ik.leftFoot.p = [hip.x, hip.y - d, hip.z]; ik.leftKnee = [hip.x, hip.y, hip.z + 1];
    const { rot } = rig.world(rig.solve(ik));
    for (const b of ['leftUpperLeg', 'leftLowerLeg']) if (last) assert.ok(rot[b].angleTo(last[b]) < 0.2, `${b} turns by ${rot[b].angleTo(last[b])} at ${d}`);
    last = rot;
  }
});
