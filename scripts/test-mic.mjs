// Test du micro du PC : une phrase enregistrée (WAV 16 kHz mono 16 bits) est
// envoyée comme si elle venait du micro, en tour silencieux (pas de voix, rien
// n'est gardé dans l'historique). On vérifie la transcription du Pod.
//   npx electron scripts/test-mic.mjs <fichier.wav>
import { app, safeStorage } from 'electron';
import fs from 'node:fs';
import { Device, API, appHome, setProtector } from '../src/shared/device.mjs';
import * as vault from '../src/main/vault.mjs';
import { ChatService } from '../src/main/chat.mjs';

app.disableHardwareAcceleration();
app.setPath('userData', appHome());
const wav = process.argv[process.argv.length - 1];
app.whenReady().then(async () => {
  if (await vault.init(safeStorage, appHome())) setProtector(vault);
  try {
    const dev = Device.fromSaved();
    const slot = (await dev.get(`${API}/slot`)).slot_number;
    const buf = fs.readFileSync(wav);
    const pcm = buf.subarray(buf.indexOf('data') + 8); // en-tête WAV simple
    let done;
    const finished = new Promise(r => { done = r; });
    const chat = new ChatService({ dev: () => dev, log: m => console.log('log', m), emit: (ch, d) => {
      if (ch === 'chat:turn') { console.log('tour', d.state, 'transcription:', JSON.stringify(d.transcript), 'réponse:', JSON.stringify((d.text ?? '').slice(0, 120)), d.error ?? ''); if (['completed', 'failed', 'cancelled'].includes(d.state)) done(); }
    } });
    const r = await chat.send({ slot, audio: true, speech: 'none', retention: 'none', source: 'mic' });
    // Envoi au rythme réel : 20 ms par bloc de 640 octets.
    for (let o = 0; o < pcm.length; o += 640) { r.input.push(pcm.subarray(o, o + 640)); await new Promise(res => setTimeout(res, 20)); }
    r.input.complete();
    await Promise.race([finished, new Promise(res => setTimeout(res, 60000))]);
  } catch (e) { console.error('ERREUR', e.status ?? '', e.code ?? '', e.message); process.exitCode = 1; }
  app.quit();
});
