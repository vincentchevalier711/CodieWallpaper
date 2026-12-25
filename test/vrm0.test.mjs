// Mouvements intégrés sur un modèle VRM 0.x, tourné vers -Z (retour d'un
// utilisateur : personnage bloqué les bras en l'air).
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { buildClip, IDLE_LOOP, VARIANTS } from '../src/renderer/motion.mjs';

const model = metaVersion => ({ meta: { metaVersion }, humanoid: { getNormalizedBoneNode: b => ({ name: b }) } });
const turn = new THREE.Quaternion(0, 1, 0, 0); // demi-tour entre les deux formats

test('un VRM 0.x fait les mêmes mouvements qu’un VRM 1, au demi-tour près', () => {
  for (const [id, def] of [['idle', IDLE_LOOP], ...Object.entries(VARIANTS)]) {
    const v0 = buildClip(id, def, model('0')), v1 = buildClip(id, def, model('1'));
    assert.equal(v0.tracks.length, v1.tracks.length);
    v0.tracks.forEach((track, i) => {
      for (let k = 0; k < track.values.length; k += 4) {
        const a = turn.clone().multiply(new THREE.Quaternion().fromArray(track.values, k)).multiply(turn.clone().invert());
        const b = new THREE.Quaternion().fromArray(v1.tracks[i].values, k);
        assert.ok(a.angleTo(b) < 1e-3, `${id} ${track.name}`);
      }
    });
  }
});

test('au repos, les bras sont baissés dans les deux formats', () => {
  for (const [version, side] of [['0', -1], ['1', 1]]) {
    const clip = buildClip('idle', IDLE_LOOP, model(version));
    for (const [bone, x] of [['leftUpperArm', side], ['rightUpperArm', -side]]) {
      const q = new THREE.Quaternion().fromArray(clip.tracks.find(t => t.name === `${bone}.quaternion`).values);
      assert.ok(new THREE.Vector3(x, 0, 0).applyQuaternion(q).y < -0.8, `${bone}, VRM ${version}`);
    }
  }
});
