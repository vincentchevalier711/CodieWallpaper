// Diagram of the Alive mode (<appHome>/alive.json), read by the studio, the
// wallpaper and the OBS page. Without a file, the default one is created, with the
// choices made in the settings before 2.2 (categories, emotion gestures).
//
// A diagram the user has worked on is only replaced when asked (pack, default diagram),
// and it is then kept in <appHome>/alive-sauvegardes. alive-origine.json tells where the
// current one comes from: a pack diagram left as it was is not worth keeping.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { animsOf, defaultAlive, normalizeAlive } from '../shared/alive.mjs';

// Diagram without what comes from its display.
const content = a => createHash('sha256').update(JSON.stringify([a.start, a.nodes.map(({ x, y, ex, folded, ...n }) => n)])).digest('hex');

export class AliveFile {
  constructor(file, { library, settings, t = s => s }) {
    const dir = path.dirname(file);
    Object.assign(this, { file, library, settings, t, dir: path.join(dir, 'alive-sauvegardes'), originFile: path.join(dir, 'alive-origine.json') });
  }
  // Diagram shipped with the app, without anything personal.
  defaults() { return defaultAlive({ t: this.t }); }
  #first() {
    const s = this.settings() ?? {};
    return defaultAlive({ library: this.library(), emotions: s.emotions?.map ?? {}, builtin: s.animBuiltin !== false, t: this.t });
  }
  load() {
    if (fs.existsSync(this.file)) {
      let saved = null;
      try { saved = normalizeAlive(JSON.parse(fs.readFileSync(this.file, 'utf8'))); } catch { /* unreadable */ }
      if (saved) return saved;
      fs.copyFileSync(this.file, `${this.file}.illisible`); // kept, instead of being overwritten
    }
    return this.save(this.#first());
  }
  save(data) {
    const a = normalizeAlive(data);
    if (!a) throw new Error('il faut au moins une boucle');
    fs.writeFileSync(`${this.file}.tmp`, JSON.stringify(a, null, 2));
    fs.renameSync(`${this.file}.tmp`, this.file);
    return a;
  }

  // ---- Replacement and way back -----------------------------------------------------
  #backups() { try { return fs.readdirSync(this.dir).filter(f => /^alive-\d+\.json$/.test(f)).sort(); } catch { return []; } }
  #keep() {
    fs.mkdirSync(this.dir, { recursive: true });
    let at = Date.now();
    while (fs.existsSync(path.join(this.dir, `alive-${at}.json`))) at++;
    fs.copyFileSync(this.file, path.join(this.dir, `alive-${at}.json`));
  }
  #origin() { try { return JSON.parse(fs.readFileSync(this.originFile, 'utf8')); } catch { return null; } }
  // kind: 'default', 'pack' (pack: its name) or 'own'; backup: date of the last diagram
  // set aside.
  status() {
    const now = content(this.load()), from = this.#origin(), last = this.#backups().at(-1);
    const kind = now === content(this.defaults()) ? 'default' : from?.content === now ? 'pack' : 'own';
    return { kind, pack: kind === 'pack' ? String(from.pack) : null, backup: last ? Number(/\d+/.exec(last)[0]) : null };
  }
  // Another diagram takes its place. pack: name of the pack it comes from.
  replace(next, pack = null) {
    const a = normalizeAlive(next);
    if (!a) throw new Error('il faut au moins une boucle');
    if (this.status().kind === 'own') this.#keep();
    if (pack) fs.writeFileSync(this.originFile, JSON.stringify({ pack, content: content(a) })); else fs.rmSync(this.originFile, { force: true });
    return this.save(a);
  }
  // Animations of the current diagram and of those set aside.
  used() {
    const out = new Set(animsOf(this.load()));
    for (const f of this.#backups()) try { for (const id of animsOf(JSON.parse(fs.readFileSync(path.join(this.dir, f), 'utf8')))) out.add(id); } catch { /* unreadable */ }
    return out;
  }
  reset() { return this.replace(this.defaults()); }
  // Puts back the last diagram set aside; the current one takes its place there if it
  // was changed.
  restore() {
    const last = this.#backups().at(-1);
    if (!last) throw new Error('aucun diagramme mis de côté');
    const file = path.join(this.dir, last), a = this.replace(JSON.parse(fs.readFileSync(file, 'utf8')));
    fs.rmSync(file);
    return a;
  }
}
