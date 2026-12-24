// Vérifie les appels du service Personnage sans rien changer : lecture, puis
// écritures avec les valeurs déjà enregistrées.
//   npx electron scripts/test-character.mjs
import { app, safeStorage } from 'electron';
import { Device, API, appHome, setProtector } from '../src/shared/device.mjs';
import * as vault from '../src/main/vault.mjs';
import { CharacterService } from '../src/main/character.mjs';

app.disableHardwareAcceleration();
app.setPath('userData', appHome());
app.whenReady().then(async () => {
  if (await vault.init(safeStorage, appHome())) setProtector(vault);
  const dev = Device.fromSaved();
  const cs = new CharacterService({ dev: () => dev, onModel: m => console.log('onModel', m.vrm), emit: () => {} });
  try {
    const { current, characters } = await cs.list();
    console.log('actif', current);
    for (const c of characters) console.log(c.slot, c.name, c.outfits.map(o => `${o.cloth}:${o.kind}${o.selected ? '*' : ''}${o.available ? '' : '(masquée)'}`).join(' '));
    const t = await cs.thumb(current, characters.find(c => c.current).selectedCloth);
    console.log('miniature', t ? `${t.length} car.` : 'aucune');
    const c = characters.find(x => x.current);
    const after = await cs.update(c.slot, { tts_volume: c.ttsVolume, animation_intensity: c.animationIntensity });
    console.log('PUT character identique', after.ttsVolume === c.ttsVolume && after.animationIntensity === c.animationIntensity ? 'OK' : 'DIFFÉRENT');
    const mem = await dev.get(`${API}/memory/cards?characterId=${c.cloudId}&page=1&pageSize=1`);
    const card = mem.cards[0];
    await dev.request('PUT', `${API}/memory/cards/${card.id}`, { characterId: c.cloudId, content: card.content });
    const again = await dev.get(`${API}/memory/cards/${card.id}?characterId=${c.cloudId}`);
    console.log('PUT mémoire identique', again.content === card.content && again.isUserEdited === card.isUserEdited ? 'OK' : JSON.stringify(again).slice(0, 120));
  } catch (e) { console.log('ERREUR', e.status, e.code, e.message); }
  app.quit();
});
