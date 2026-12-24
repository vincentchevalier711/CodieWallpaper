// Test d'envoi d'image : tour silencieux (retention none, sans voix).
//   npx electron scripts/test-image.mjs <image.png|jpg>
import { app, safeStorage } from 'electron';
import fs from 'node:fs';
import { Device, API, appHome, setProtector } from '../src/shared/device.mjs';
import * as vault from '../src/main/vault.mjs';
import { ChatService } from '../src/main/chat.mjs';

app.disableHardwareAcceleration();
app.setPath('userData', appHome());
const file = process.argv[process.argv.length - 1];
app.whenReady().then(async () => {
  if (await vault.init(safeStorage, appHome())) setProtector(vault);
  const dev = Device.fromSaved();
  const slot = (await dev.get(`${API}/slot`)).slot_number;
  let done;
  const finished = new Promise(r => { done = r; });
  const chat = new ChatService({ dev: () => dev, emit: (ch, d) => {
    if (ch === 'chat:turn') { console.log('turn', d.state, JSON.stringify(d.text), d.error ?? ''); if (['completed', 'failed', 'cancelled'].includes(d.state)) done(); }
  } });
  try {
    await chat.send({ slot, text: 'Test technique : décris cette image en dix mots maximum.', speech: 'none', retention: 'none',
      image: { data: fs.readFileSync(file), mime: file.endsWith('.png') ? 'image/png' : 'image/jpeg' } });
    await Promise.race([finished, new Promise(r => setTimeout(r, 60000))]);
  } catch (e) { console.log('ERREUR', e.status, e.code, e.message); }
  app.quit();
});
