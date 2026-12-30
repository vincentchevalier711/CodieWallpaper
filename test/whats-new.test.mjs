import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { NEWS, compareVersions, latestNews, newsToShow } from '../src/shared/whats-new.mjs';

const news = [{ version: '2.7.0' }, { version: '2.5.0' }];
const show = o => newsToShow({ news, ...o }).map(n => n.version);

test('versions comparées comme des nombres', () => {
  assert.equal(compareVersions('2.10.0', '2.9.3'), 1);
  assert.equal(compareVersions('2.5', '2.5.0'), 0);
  assert.equal(compareVersions('2.4.9', '2.5.0'), -1);
});
test('nouveautés : après une mise à jour, une seule fois, jamais à la première installation', () => {
  assert.deepEqual(show({ current: '2.5.0', firstLaunch: true }), []);
  assert.deepEqual(show({ current: '2.5.0' }), ['2.5.0'], 'version précédente sans cette fenêtre');
  assert.deepEqual(show({ seen: '2.5.0', current: '2.5.0' }), []);
  assert.deepEqual(show({ seen: '2.5.0', current: '2.5.1' }), [], 'correctif sans annonce');
  assert.deepEqual(show({ seen: '2.4.0', current: '2.7.1' }), ['2.7.0', '2.5.0'], 'versions sautées');
  assert.deepEqual(show({ seen: '2.7.0', current: '2.5.0' }), [], 'retour en arrière');
  assert.deepEqual(show({ current: '2.4.0' }), []);
});
test('nouveautés à la demande : la dernière annonce', () => {
  assert.deepEqual(latestNews('2.6.0', news).map(n => n.version), ['2.5.0']);
});
test('annonces : complètes et de la plus récente à la plus ancienne', () => {
  NEWS.forEach((n, i) => { if (i) assert.equal(compareVersions(NEWS[i - 1].version, n.version), 1); });
  for (const { items } of NEWS) for (const i of items) {
    assert.ok(i.icon && i.title && i.text);
    if (i.action) assert.ok(i.action.label && (i.action.studio || i.action.settings));
  }
  const page = fs.readFileSync(new URL('../src/renderer/control.html', import.meta.url), 'utf8');
  for (const { items } of NEWS) for (const i of items) if (i.action?.settings) assert.match(page, new RegExp(`data-page="${i.action.settings}"`));
});
