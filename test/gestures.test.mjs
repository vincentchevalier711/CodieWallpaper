import test from 'node:test';
import assert from 'node:assert/strict';
import { gesturesFor, pickGesture, animationId, DEFAULT_GESTURES } from '../src/shared/gestures.mjs';
import { EMOTIONS } from '../src/shared/emotions.mjs';
import { VARIANTS } from '../src/renderer/motion.mjs';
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

test('tirage : disponibles seulement, selon la fréquence, sans répéter', () => {
  const g = [{ id: 'lib:a.vrma', weight: 0.5 }, { id: 'lib:pack/b.vrma', weight: 2 }, { id: 'builtin:wave' }];
  const all = new Set(ids(g));
  assert.equal(pickGesture(g, new Set()), null);
  assert.equal(pickGesture([], all), null);
  assert.equal(pickGesture(g, new Set(['lib:pack/b.vrma']), { last: 'pack/b.vrma' }), 'pack/b.vrma', 'un seul : il peut revenir');
  assert.equal(pickGesture(g, all, { random: () => 0 }), 'a.vrma');
  assert.equal(pickGesture(g, all, { random: () => 0.5 }), 'pack/b.vrma');
  assert.equal(pickGesture(g, all, { random: () => 0.999 }), 'wave');
  assert.notEqual(pickGesture(g, all, { last: 'a.vrma', random: () => 0 }), 'a.vrma');
  assert.equal(animationId('lib:x:y.vrma'), 'x:y.vrma');
});

test('catégorie Geste reconnue par la bibliothèque', () => assert.ok(CATEGORIES.includes('gesture')));
