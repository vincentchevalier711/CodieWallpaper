import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { UpdateService, shouldCheck, shouldInstallNow, updateMode, DAY, WAKE_GAP, STARTUP_WINDOW } from '../src/main/updates.mjs';

test('quand vérifier : démarrage, réveil, une fois par jour, à la demande', () => {
  const now = 10 * DAY;
  const c = (reason, ago, mode = 'auto') => shouldCheck({ reason, mode, lastCheck: now - ago, now });
  assert.equal(c('startup', 0), true);
  assert.equal(c('daily', DAY - 1), false);
  assert.equal(c('daily', DAY), true);
  assert.equal(c('wake', WAKE_GAP - 1), false);
  assert.equal(c('wake', WAKE_GAP), true);
  assert.equal(c('daily', -5000), true, 'horloge reculée');
  for (const r of ['startup', 'wake', 'daily']) assert.equal(c(r, 5 * DAY, 'off'), false);
  assert.equal(c('manual', 0, 'off'), true);
  assert.equal(updateMode('n’importe quoi'), 'auto');
});

test('installation immédiate : juste après le démarrage, jamais occupé, une fois par version', () => {
  const ok = { mode: 'auto', uptime: 1000, busy: false, version: '2.2.0', attempted: null };
  assert.equal(shouldInstallNow(ok), true);
  assert.equal(shouldInstallNow({ ...ok, busy: true }), false);
  assert.equal(shouldInstallNow({ ...ok, uptime: STARTUP_WINDOW }), false);
  assert.equal(shouldInstallNow({ ...ok, attempted: '2.2.0' }), false);
  assert.equal(shouldInstallNow({ ...ok, attempted: '2.1.0' }), true);
  assert.equal(shouldInstallNow({ ...ok, mode: 'notify' }), false);
});

function setup(t, { mode = 'auto', busy = false, found = '2.2.0', fail = null, supported = true } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codie-maj-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const calls = [];
  const cfg = { mode, busy, now: DAY };
  const updater = {
    on() {},
    checkForUpdates: async () => { calls.push('check'); if (fail) throw new Error(fail); return found ? { isUpdateAvailable: true, updateInfo: { version: found } } : { isUpdateAvailable: false, updateInfo: { version: '2.1.0' } }; },
    downloadUpdate: async () => { calls.push('download'); },
    quitAndInstall: (...a) => { calls.push(`install ${a}`); },
  };
  const make = () => new UpdateService({ file: path.join(dir, 'updates.json'), supported, mode: () => cfg.mode, busy: () => cfg.busy, load: async () => updater, onAvailable: s => calls.push(`avis ${s.state}`), now: () => cfg.now });
  return { make, calls, cfg, updater };
}

test('automatique : télécharge et installe au démarrage, sans boucle si l’installation échoue', async t => {
  const { make, calls } = setup(t);
  await make().check('startup');
  assert.deepEqual(calls, ['check', 'download', 'install true,true']);
  calls.length = 0;
  const s = await make().check('startup'); // relancée, toujours dans l'ancienne version
  assert.deepEqual(calls, ['check', 'download', 'avis ready']);
  assert.equal(s.state, 'ready');
});

test('automatique : pendant un jeu ou un stream, attend la fermeture', async t => {
  const { make, calls, updater, cfg } = setup(t, { busy: true });
  const u = make();
  await u.check('startup');
  assert.deepEqual(calls, ['check', 'download', 'avis ready']);
  assert.equal(updater.autoInstallOnAppQuit, true);
  cfg.mode = 'off'; u.reconfigure();
  assert.equal(updater.autoInstallOnAppQuit, false);
});

test('avertir seulement : rien n’est téléchargé avant la demande', async t => {
  const { make, calls, updater } = setup(t, { mode: 'notify' });
  const u = make();
  await u.check('startup');
  assert.deepEqual(calls, ['check', 'avis available']);
  assert.equal(updater.autoInstallOnAppQuit, false);
  await u.install();
  assert.deepEqual(calls.slice(2), ['download', 'install true,true']);
});

test('erreur réseau : pas comptée comme une vérification ; à jour ; version non installée', async t => {
  const ko = setup(t, { fail: 'net::ERR_INTERNET_DISCONNECTED' });
  const u = ko.make();
  assert.equal((await u.check('daily')).state, 'error');
  await u.check('daily');
  assert.equal(ko.calls.length, 2);
  const same = setup(t, { found: null });
  const v = same.make();
  assert.equal((await v.check('daily')).state, 'none');
  await v.check('daily');
  assert.deepEqual(same.calls, ['check']);
  await v.install();
  assert.deepEqual(same.calls, ['check']);
  const dev = setup(t, { supported: false });
  await dev.make().check('manual');
  assert.deepEqual(dev.calls, []);
});
