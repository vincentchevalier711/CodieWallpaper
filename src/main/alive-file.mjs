// Diagramme du mode Vivant (<appHome>/alive.json), lu par le studio, le fond
// d'écran et la page OBS. Sans fichier, il est créé une fois à partir des choix
// faits dans les réglages avant la 2.2 (catégories, gestes des émotions).
import fs from 'node:fs';
import { defaultAlive, normalizeAlive } from '../shared/alive.mjs';

export class AliveFile {
  constructor(file, { library, settings, t = s => s }) { Object.assign(this, { file, library, settings, t }); }
  defaults() {
    const s = this.settings() ?? {};
    return defaultAlive({ library: this.library(), emotions: s.emotions?.map ?? {}, builtin: s.animBuiltin !== false, t: this.t });
  }
  load() {
    if (fs.existsSync(this.file)) {
      let saved = null;
      try { saved = normalizeAlive(JSON.parse(fs.readFileSync(this.file, 'utf8'))); } catch { /* illisible */ }
      if (saved) return saved;
      fs.copyFileSync(this.file, `${this.file}.illisible`); // gardé, au lieu d'être écrasé
    }
    return this.save(this.defaults());
  }
  save(data) {
    const a = normalizeAlive(data);
    if (!a) throw new Error('il faut au moins une boucle');
    fs.writeFileSync(`${this.file}.tmp`, JSON.stringify(a, null, 2));
    fs.renameSync(`${this.file}.tmp`, this.file);
    return a;
  }
}
