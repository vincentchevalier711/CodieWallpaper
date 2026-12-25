// La page OBS ne charge que ce que son serveur accepte de servir.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ObsCharacter } from '../src/main/obs-character.mjs';

const root = path.resolve(import.meta.dirname, '..');
const obs = new ObsCharacter({ root, settings: () => ({ obsCharacter: { enabled: true } }), animations: () => [], alive: () => ({ version: 3 }), i18n: () => ({}), port: () => 7827 });
const get = p => new Promise(done => {
  const res = { writeHead(code) { this.code = code; return this; }, end(body) { done({ code: this.code, body }); } };
  obs.handle({ headers: { host: '127.0.0.1:7827' }, on() {} }, res, new URL(p, 'http://127.0.0.1:7827'));
});

test('tous les modules importés par le rendu sont servis', async () => {
  const seen = new Set(), todo = ['src/renderer/wallpaper.mjs'];
  while (todo.length) {
    const f = todo.pop();
    if (seen.has(f)) continue;
    seen.add(f);
    assert.equal((await get(`/app/${f}`)).code, 200, f);
    for (const m of fs.readFileSync(path.join(root, f), 'utf8').matchAll(/from '(\.[^']+)'/g)) todo.push(path.posix.join(path.posix.dirname(f), m[1]));
  }
  assert.ok(seen.has('src/shared/alive.mjs'));
});

test('le reste du code n’est pas servi, le diagramme oui', async () => {
  for (const f of ['src/main/main.mjs', 'src/main/vault.mjs', 'src/studio/mcp-server.mjs', 'src/shared/device.mjs', 'package.json']) assert.equal((await get(`/app/${f}`)).code, 403, f);
  assert.deepEqual(JSON.parse((await get('/codie/alive')).body), { version: 3 });
});
