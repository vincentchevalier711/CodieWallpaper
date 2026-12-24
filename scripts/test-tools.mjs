// Test de l'hôte d'outils sur le Pod : déclare l'outil « regarder le jeu »,
// attend que la WebSocket exécutrice soit prête, puis retire l'intégration.
// Aucune conversation n'est lancée.   npx electron scripts/test-tools.mjs
import { app, safeStorage } from 'electron';
import { Device, appHome, setProtector } from '../src/shared/device.mjs';
import * as vault from '../src/main/vault.mjs';
import { ToolHost } from '../src/main/tool-host.mjs';

app.disableHardwareAcceleration();
app.setPath('userData', appHome());
const SPEC = { name: 'look_at_game', version: '1', risk: 'read', idempotent: true, confirmation_required: false, timeout_ms: 8000,
  description: 'Look at the user\'s PC game screen when they ask what you see on their game.',
  parameters: { type: 'object', additionalProperties: false, properties: { question: { type: 'string', maxLength: 300, description: 'What the user wants to know.' }, follow_up: { type: 'boolean', description: 'True for a question about the last screenshot.' } } },
  result_schema: { type: 'object', additionalProperties: false, properties: { status: { type: 'string', description: 'looking or cached' }, description: { type: 'string' }, message: { type: 'string' } } } };
app.whenReady().then(async () => {
  if (await vault.init(safeStorage, appHome())) setProtector(vault);
  const dev = Device.fromSaved();
  const id = '0b6f1c2e-8d4a-4c3b-9e71-5a2f6d8c4b19';
  const host = new ToolHost({ dev: () => dev, id: () => id, tools: () => [{ spec: SPEC, handler: async () => ({ status: 'succeeded', data: { status: 'cached', description: 'test' } }) }], log: m => console.log('hôte :', m) });
  try {
    await host.sync();
    for (let i = 0; i < 40 && host.status.state !== 'online'; i++) await new Promise(r => setTimeout(r, 250));
    console.log('état :', host.status.state, host.status.error ?? '');
    const list = await dev.request('GET', '/v1/api/data/user/tool-integrations');
    const mine = list.find(i => i.integration_id === id);
    console.log('sur le Pod :', mine ? `${mine.name}, en ligne=${mine.online}, outils=${mine.tools.map(t => t.name)}` : 'absente');
  } catch (e) { console.error('ERREUR', e.status ?? '', e.code ?? '', e.message); process.exitCode = 1; }
  await host.disable();
  const after = await dev.request('GET', '/v1/api/data/user/tool-integrations').catch(() => []);
  console.log('après retrait :', after.some(i => i.integration_id === id) ? 'ENCORE PRÉSENTE' : 'retirée');
  app.quit();
});
