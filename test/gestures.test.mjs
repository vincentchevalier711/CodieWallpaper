import test from 'node:test';
import assert from 'node:assert/strict';
import { gesturesFor, animationId, DEFAULT_GESTURES, INCLUDED_LABELS } from '../src/shared/gestures.mjs';
import { EMOTIONS } from '../src/shared/emotions.mjs';
import { VARIANTS } from '../src/renderer/motion.mjs';
import { INCLUDED, includedBytes } from '../src/renderer/included.mjs';
import { CATEGORIES } from '../src/main/animations.mjs';

const ids = l => l.map(g => g.id);

test('gestes par défaut : seulement des animations intégrées qui existent', () => {
  for (const [emotion, list] of Object.entries(DEFAULT_GESTURES)) {
    assert.ok(EMOTIONS.includes(emotion));
    for (const id of list) assert.ok(VARIANTS[id], id);
  }
  assert.deepEqual(ids(gesturesFor('laugh', {})), ['builtin:happyBounce']);
  assert.deepEqual(gesturesFor('sad', undefined), []);
});

test('choix de l’utilisateur, liste vidée et anciens gestes « react: »', () => {
  assert.deepEqual(ids(gesturesFor('joy', { anims: [{ id: 'lib:saut.vrma', weight: 2 }] })), ['lib:saut.vrma']);
  assert.deepEqual(gesturesFor('joy', { anims: [] }), []);
  assert.deepEqual(gesturesFor('joy', { anims: [{ id: 'react:joy:0' }] }), gesturesFor('joy', {}));
  assert.deepEqual(ids(gesturesFor('joy', { anims: [{ id: 'react:joy:0' }, { id: 'lib:a.fbx' }] })), ['lib:a.fbx']);
});

test('animations fournies : un nom chacune, lisibles, sans boucle, avec entrée libre', () => {
  assert.deepEqual(Object.keys(INCLUDED).sort(), Object.keys(INCLUDED_LABELS).sort());
  for (const id of Object.keys(INCLUDED)) {
    assert.ok(!VARIANTS[id], 'identifiant distinct des mouvements intégrés');
    const v = new DataView(includedBytes(id)), json = JSON.parse(new TextDecoder().decode(new Uint8Array(v.buffer, 20, v.getUint32(12, true))));
    assert.ok(json.extensions.VRMC_vrm_animation);
    assert.equal(json.animations[0].extras.loop, false);
    assert.ok(json.animations[0].extras.lead.in > 0);
  }
  assert.equal(animationId('lib:x:y.vrma'), 'x:y.vrma');
});

test('catégorie Geste reconnue par la bibliothèque', () => assert.ok(CATEGORIES.includes('gesture')));
