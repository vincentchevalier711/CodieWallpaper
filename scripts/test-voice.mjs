// Test de la voix sur le PC : un tour silencieux (retention none), on vérifie
// que les segments audio arrivent et on les enregistre dans un fichier.
//   npx electron scripts/test-voice.mjs <dossier-de-sortie>
import { app, safeStorage } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { Device, API, appHome, setProtector } from '../src/shared/device.mjs';
import * as vault from '../src/main/vault.mjs';
import { ChatService } from '../src/main/chat.mjs';

app.disableHardwareAcceleration();
app.setPath('userData', appHome());
const out = process.argv[process.argv.length - 1];
app.whenReady().then(async () => {
  if (await vault.init(safeStorage, appHome())) setProtector(vault);
  const dev = Device.fromSaved();
  const slot = (await dev.get(`${API}/slot`)).slot_number;
  const segs = [];
  let done;
  const finished = new Promise(r => { done = r; });
  const chat = new ChatService({ dev: () => dev, log: m => console.log('log', m), emit: (ch, d) => {
    if (ch === 'voice:segment') { segs.push(d); console.log('segment', d.segment, d.format, d.data.length, 'octets'); }
    if (ch === 'voice:end') console.log('voice:end', d.error ?? '');
    if (ch === 'chat:turn') { console.log('turn', d.state, JSON.stringify(d.text), d.error ?? '', d.errorCode ?? ''); if (['completed', 'failed', 'cancelled'].includes(d.state)) done(); }
  } });
  await chat.send({ slot, text: 'Test technique audio : réponds en une phrase courte que le son fonctionne.', speech: 'client', retention: 'none' });
  await Promise.race([finished, new Promise(r => setTimeout(r, 60000))]);
  await new Promise(r => setTimeout(r, 1500));
  segs.forEach((s, i) => fs.writeFileSync(path.join(out, `seg${i + 1}.${s.format === 'opus' ? 'ogg' : s.format}`), s.data));
  console.log('segments enregistrés', segs.length);
  app.quit();
});
