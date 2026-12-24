// Appel signé ponctuel, exécuté dans Electron pour lire l'identifiant chiffré.
//   npx electron scripts/electron-cli.mjs GET /character/model/animation-bindings [json] [--out fichier]
import { app, safeStorage } from 'electron';
import fs from 'node:fs';
import { Device, API, setProtector, appHome } from '../src/shared/device.mjs';
import * as vault from '../src/main/vault.mjs';

app.disableHardwareAcceleration();
// Même dossier que l'app : la clé de safeStorage y est stockée.
app.setPath('userData', (await import('../src/shared/device.mjs')).appHome());
const args = process.argv.slice(process.argv.findIndex(a => a.endsWith('electron-cli.mjs')) + 1);
const outIdx = args.indexOf('--out');
const out = outIdx >= 0 ? args.splice(outIdx, 2)[1] : null;
const [method = 'GET', sub = '/system', body] = args;

app.whenReady().then(async () => {
  if (await vault.init(safeStorage, appHome())) setProtector(vault);
  try {
    const dev = Device.fromSaved();
    if (!dev) throw new Error('Pas appairé');
    const p = sub.startsWith('/v1/') ? sub : API + sub;
    const isBinary = /\/resources\/|download\/result/.test(p);
    const r = isBinary ? await dev.getBinary(p) : await dev.request(method, p, body ? JSON.parse(body) : undefined);
    if (out) fs.writeFileSync(out, Buffer.isBuffer(r) ? r : JSON.stringify(r, null, 2));
    else process.stdout.write(Buffer.isBuffer(r) ? `<${r.length} octets>\n` : JSON.stringify(r, null, 2) + '\n');
  } catch (e) {
    process.stderr.write(`ERREUR ${e.status ?? ''} ${e.code ?? ''} ${e.message}\n`);
    process.exitCode = 1;
  }
  app.quit();
});
