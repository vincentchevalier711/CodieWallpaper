import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as vault from '../src/main/vault.mjs';
import { saveDevice, setProtector } from '../src/shared/device.mjs';

// Faux safeStorage : préfixe « v1 » ; locked imite un trousseau verrouillé.
const store = (locked = false) => ({
  isAsyncEncryptionAvailable: async () => true,
  encryptStringAsync: async s => Buffer.from(`v1${s}`),
  decryptStringAsync: async b => { if (locked) throw new Error('verrouillé'); return { result: b.toString().slice(2) }; },
});

test('coffre : aller-retour, anciens secrets, clé jamais écrasée', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codie-vault-'));
  const old = Buffer.from('v1ancien').toString('base64');
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ mcpSecrets: { a: old } }));
  fs.writeFileSync(path.join(dir, 'offline-chat.bin'), 'v1[]');
  assert.equal(await vault.init(store(), dir), true);
  assert.equal(vault.decrypt(old), 'ancien');
  assert.equal(vault.decrypt(Buffer.from('v1[]').toString('base64')), '[]');
  const sealed = vault.encrypt('é secret');
  assert.doesNotMatch(sealed, /secret/);
  assert.equal(await vault.init(store(), dir), true); // redémarrage
  assert.equal(vault.decrypt(sealed), 'é secret');
  const before = fs.readFileSync(path.join(dir, 'vault.key'));
  assert.equal(await vault.init(store(true), dir), false);
  assert.deepEqual(fs.readFileSync(path.join(dir, 'vault.key')), before);
  assert.throws(() => vault.encrypt('x'));
  assert.equal(vault.isLocked(), true);
  assert.equal(await vault.init({ ...store(), isAsyncEncryptionAvailable: async () => false }, dir), false);
  assert.equal(vault.isLocked(), true, 'trousseau absent mais clé existante');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('coffre verrouillé : le secret du Pod n’est jamais écrit en clair', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'codie-vault-'));
  const home = process.env.CODIE_WALLPAPER_HOME;
  process.env.CODIE_WALLPAPER_HOME = dir;
  try {
    await vault.init(store(), dir);
    await vault.init(store(true), dir);
    setProtector(vault);
    assert.throws(() => saveDevice({ deviceId: 'd', secret: 'tres-secret' }), /illisibles/);
    assert.deepEqual(fs.readdirSync(dir), ['vault.key']);
  } finally {
    setProtector(null);
    if (home === undefined) delete process.env.CODIE_WALLPAPER_HOME; else process.env.CODIE_WALLPAPER_HOME = home;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
