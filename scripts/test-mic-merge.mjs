// Test de la reprise de phrase avec le vrai Pod, en tour silencieux (pas de voix,
// rien dans l'historique) : la 1re partie est envoyée, puis, pendant la réflexion,
// la 2e partie relance un tour fusionné. On vérifie la transcription finale.
//   npx electron scripts/test-mic-merge.mjs <partie1.wav> <partie2.wav>
import { app, safeStorage } from 'electron';
import fs from 'node:fs';
import { Device, API, appHome, setProtector } from '../src/shared/device.mjs';
import * as vault from '../src/main/vault.mjs';
import { ChatService } from '../src/main/chat.mjs';
import { MicService } from '../src/main/mic.mjs';

app.disableHardwareAcceleration();
app.setPath('userData', appHome());
const [w1, w2] = process.argv.slice(-2);
const pcmOf = f => { const b = fs.readFileSync(f); return b.subarray(b.indexOf('data') + 8); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
app.whenReady().then(async () => {
  if (await vault.init(safeStorage, appHome())) setProtector(vault);
  try {
    const dev = Device.fromSaved();
    const slot = (await dev.get(`${API}/slot`)).slot_number;
    const states = new Map();
    let final = null, mic = null;
    const chat = new ChatService({ dev: () => dev, log: () => {}, emit: (ch, d) => {
      if (ch !== 'chat:turn') return;
      mic?.onTurn(d);
      if (states.get(d.turnId) !== d.state) console.log('tour', d.turnId.slice(0, 8), d.state, d.meta?.mergedFrom ? '(fusionné)' : '', d.transcript ? `« ${d.transcript} »` : '');
      states.set(d.turnId, d.state);
      if (d.meta?.mergedFrom !== undefined && d.meta?.mergedFrom !== null && ['completed', 'failed', 'cancelled'].includes(d.state)) final = d;
    } });
    mic = new MicService({ chat, config: () => ({ enabled: true, mode: 'handsfree', retention: 'none', resumeMerge: true }), slot: () => slot, speech: () => 'none',
      activeTurn: () => [...chat.active.keys()].pop() ?? null, stopVoice: () => {}, emit: (ch, d) => ch === 'mic:merged' && console.log('micro : reprise, tour annulé', String(d.from).slice(0, 8)), log: m => console.log(m) });
    const feed = async pcm => { for (let o = 0; o < pcm.length; o += 640) { mic.onChunk(pcm.subarray(o, o + 640)); await sleep(20); } };
    mic.startUtterance(); await feed(pcmOf(w1)); mic.endUtterance(true);
    // Elle réfléchit : on reprend la parole.
    for (let i = 0; i < 40 && !['thinking', 'responding'].includes([...states.values()].pop()); i++) await sleep(50);
    console.log('reprise après', [...states.values()].pop());
    mic.startUtterance(); await feed(pcmOf(w2)); mic.endUtterance(true);
    for (let i = 0; i < 120 && !final; i++) await sleep(500);
    console.log(final ? `RÉSULTAT : ${final.state}, transcription « ${final.transcript} »` : 'RÉSULTAT : pas de tour fusionné terminé');
  } catch (e) { console.error('ERREUR', e.status ?? '', e.code ?? '', e.message); process.exitCode = 1; }
  app.quit();
});
