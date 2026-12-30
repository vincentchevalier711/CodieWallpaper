import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { PropRack, cleanProps, gripOf, propsAt } from '../src/renderer/props.mjs';
import { PosePlayer, layerTake, reverseTake } from '../src/renderer/takes.mjs';
import { buildVrma } from '../src/studio/vrma.mjs';
import { newAnimation } from '../src/studio/anim.mjs';
import { Rig } from '../src/studio/rig.mjs';

const model = (metaVersion = '1') => {
  const bones = { leftHand: new THREE.Object3D(), rightHand: new THREE.Object3D() };
  return { bones, meta: { metaVersion }, humanoid: { getNormalizedBoneNode: b => bones[b] ?? null } };
};
const phone = { id: 'phone', hand: 'right', from: 1, to: 3 };

test('accessoires : les valeurs d’un fichier sont vérifiées', () => {
  assert.deepEqual(cleanProps([{ id: 'phone', from: -4, to: 99, url: 'http://x' }], 5), [{ id: 'phone', hand: 'right', from: 0, to: 5 }]);
  assert.deepEqual(cleanProps([{ id: 'phone', hand: 'left', from: 1, look: false }], 5), [{ id: 'phone', hand: 'left', from: 1, to: 5, look: false }]);
  for (const bad of [null, 'phone', {}, [null], [{ id: 'constructor' }], [{ id: 'inconnu' }], [{ id: 'phone', from: 3, to: 2 }], [{ id: 'phone', from: 9 }], [{ id: 'phone', to: 'x' }]]) assert.deepEqual(cleanProps(bad, 5), []);
  assert.equal(cleanProps(Array(50).fill(phone), 5).length, 4);
});

test('accessoires : sortis au bon moment, aussi à l’envers et dans une autre posture', () => {
  const take = { duration: 5, loops: false, leadIn: 0, leadOut: 0, props: [phone], poseAt: () => ({ fk: { hp: [0, 0, 0], r: {} }, fingers: {}, expr: {} }) };
  assert.deepEqual([0.9, 1, 2.9, 3].map(t => propsAt(take.props, t).length), [0, 1, 1, 0]);
  assert.deepEqual(reverseTake(take).props, [{ ...phone, from: 2, to: 4 }]);
  assert.equal(layerTake(take, take, { upper: true }).props, take.props);
  const p = new PosePlayer(null); assert.deepEqual(p.props, []);
  p.play(take); p.t = 2; assert.equal(p.props.length, 1);
});

test('accessoires : apparition et disparition progressives, puis libération', () => {
  const vrm = model(), rack = new PropRack(vrm);
  rack.update([], 0.1); assert.equal(vrm.bones.rightHand.children.length, 0);
  rack.update([phone], 0.05);
  const o = vrm.bones.rightHand.children[0].children[0];
  assert.ok(o.visible && o.scale.x < 0.5);
  for (let i = 0; i < 5; i++) rack.update([phone], 0.05);
  assert.equal(o.scale.x, 1);
  assert.ok(rack.focus([phone]).isVector3); assert.equal(rack.focus([{ ...phone, look: false }]), null);
  rack.update([], 0.05); assert.ok(o.visible);
  rack.update([], 0); assert.equal(o.visible, false);
  rack.dispose(); assert.equal(vrm.bones.rightHand.children.length, 0);
  const zero = model('0'); new PropRack(zero).update([phone], 0); assert.equal(zero.bones.rightHand.children[0].rotation.y, Math.PI);
  new PropRack({ humanoid: { getNormalizedBoneNode: () => null } }).update([phone], 0.1); // model without hands
});

test('accessoires : l’écran tourne le dos à la paume, dans les deux mains en miroir', () => {
  const l = gripOf('phone', 'left'), r = gripOf('phone', 'right');
  for (const g of [l, r]) { assert.ok(g.position.y < 0); assert.ok(new THREE.Vector3(0, 0, 1).applyQuaternion(g.quaternion).distanceTo(new THREE.Vector3(0, -1, 0)) < 1e-6); }
  assert.equal(l.position.x, -r.position.x);
});

test('accessoires : écrits dans le .vrma seulement s’il y en a', () => {
  const rest = { hips: [0, 1, 0], leftUpperLeg: [0.1, 0.9, 0], leftLowerLeg: [0.1, 0.5, 0], leftFoot: [0.1, 0.1, 0], rightUpperLeg: [-0.1, 0.9, 0], rightLowerLeg: [-0.1, 0.5, 0], rightFoot: [-0.1, 0.1, 0] };
  const rig = new Rig(rest), a = { ...newAnimation(rig, { duration: 4, mode: 'fk' }), loop: false };
  const extras = x => { const b = buildVrma(x, rig), n = new DataView(b.buffer).getUint32(12, true); return JSON.parse(new TextDecoder().decode(b.subarray(20, 20 + n))).animations[0].extras; };
  assert.equal(extras(a).props, undefined);
  assert.deepEqual(extras({ ...a, props: [phone] }).props, [phone]);
});
