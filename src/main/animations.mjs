// Library of community animations.
//
// Folder: <appHome>/animations. A single file (.vrma, .fbx, .vmd) or a pack (.zip)
// that is imported is copied there; a pack is extracted into its own subfolder.
// The settings of each animation (enabled, category, frequency) are in
// library.json, indexed by relative path.
//
// Format of a pack (.zip):
//   pack.json      (optional)
//   cover.webp     (optional; .png, .jpg or .webp)
//   *.vrma / *.fbx / *.vmd (anywhere in the archive)
// pack.json, everything optional:
//   { "id": "<uuid>", "version": 1, "name": "Someone's idles", "description": "…", "image": "cover.webp",
//     "author": "Someone", "license": "CC-BY 4.0", "url": "https://…",
//     "credits": [ { "name": "Other pack", "author": "…", "license": "…" } ],
//     "animations": [ { "file": "idle_01.fbx", "label": "Scratch head", "group": "Rest",
//                       "category": "idle", "weight": 1.5 } ],
//     "alive": { diagram of the Alive mode, see shared/alive.mjs } }
// id: the same pack imported again is updated in place, without touching the animations
// changed in the meantime. group: title under which the studio sorts the animation.
// alive: the animations of the pack are written "pack:<file>".
// Categories: idle (rest, at random), greeting (when the mouse comes back),
// sleepy (at night), talk (while the character speaks), gesture (only as the
// gesture of an emotion, never at random).
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { t } from '../shared/i18n.mjs';
import { animsOf, mapAnims } from '../shared/alive.mjs';
import { EXT, bind, cut, imageType, readZip, safeName, writeZip } from './packs.mjs';

export const CATEGORIES = ['idle', 'greeting', 'sleepy', 'talk', 'gesture'];
const hash = b => createHash('sha256').update(b).digest('hex').slice(0, 20);

export class AnimationLibrary {
  constructor(dir) {
    this.dir = dir;
    this.file = path.join(dir, 'library.json');
    fs.mkdirSync(dir, { recursive: true });
    this.status = {}; // id -> { ok, error } reported by the renderer
  }

  #read() {
    try { return JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch { return { items: {}, packs: {} }; }
  }
  #write(db) { fs.writeFileSync(this.file, JSON.stringify(db, null, 2)); }

  #scan(dir = this.dir, acc = []) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) this.#scan(p, acc);
      else if (EXT.test(e.name)) acc.push(p);
    }
    return acc;
  }

  // Full list, with default values for new files.
  list() {
    const db = this.#read();
    db.items ??= {}; db.packs ??= {};
    let changed = false;
    const out = [];
    for (const file of this.#scan().sort()) {
      const id = path.relative(this.dir, file).split(path.sep).join('/');
      let it = db.items[id];
      if (!it) {
        it = { enabled: true, category: guessCategory(id), weight: 1.5, label: prettyName(id) };
        db.items[id] = it; changed = true;
      }
      const pack = id.includes('/') ? id.split('/')[0] : null;
      out.push({ id, file, ...it, pack, packInfo: pack ? db.packs[pack] ?? null : null, status: this.status[id] ?? null });
    }
    // Entries whose file has disappeared.
    for (const id of Object.keys(db.items)) {
      if (!out.some(a => a.id === id)) { delete db.items[id]; changed = true; }
    }
    if (changed) this.#write(db);
    return out;
  }

  update(id, patch) {
    const db = this.#read();
    if (!db.items?.[id]) throw new Error(`animation inconnue : ${id}`);
    const it = db.items[id];
    if (patch.enabled !== undefined) it.enabled = !!patch.enabled;
    if (patch.category !== undefined) {
      if (!CATEGORIES.includes(patch.category)) throw new Error('catégorie invalide');
      it.category = patch.category;
    }
    if (patch.weight !== undefined) it.weight = Math.min(3, Math.max(0.2, Number(patch.weight) || 1));
    if (patch.project) it.project = String(patch.project); // studio project, to reopen it
    if (patch.label !== undefined) it.label = String(patch.label).slice(0, 80);
    this.#write(db);
  }

  remove(id) {
    const file = path.join(this.dir, ...id.split('/'));
    if (!file.startsWith(this.dir + path.sep)) throw new Error('chemin invalide');
    fs.rmSync(file, { force: true });
    // Empty pack folder: it is removed.
    const pack = id.includes('/') ? path.join(this.dir, id.split('/')[0]) : null;
    if (pack && !this.#scan(pack).length) {
      fs.rmSync(pack, { recursive: true, force: true });
      const db = this.#read();
      delete db.packs?.[id.split('/')[0]];
      this.#write(db);
    }
    this.list();
  }

  #packDir(pack) {
    const dir = path.join(this.dir, String(pack));
    if (path.dirname(dir) !== this.dir) throw new Error('pack invalide');
    return dir;
  }
  removePack(pack) {
    const dir = this.#packDir(pack);
    fs.rmSync(dir, { recursive: true, force: true });
    const db = this.#read();
    delete db.packs?.[pack];
    this.#write(db);
    this.list();
  }

  // Imports .vrma / .fbx / .vmd / .zip files. Returns a summary.
  import(files) {
    const added = [], skipped = [];
    for (const src of files) {
      const name = path.basename(src);
      if (/\.zip$/i.test(name)) {
        try { added.push(...this.install(readZip(src)).added); } catch (e) { skipped.push(`${name} : ${e.message}`); }
      } else if (EXT.test(name)) {
        const target = uniquePath(path.join(this.dir, name));
        fs.copyFileSync(src, target);
        added.push(path.basename(target));
      } else {
        skipped.push(t('{name} : format non pris en charge', { name }));
      }
    }
    this.list();
    return { added, skipped };
  }

  // ---- Packs -------------------------------------------------------------------------
  // Puts a pack read by packs.mjs in the library. Already there (same source): missing
  // animations come back and those never changed are updated, like the names and settings
  // the user left alone; the others stay as they are (kept).
  // old: animations of the previous version that a shipped pack no longer has, see prune().
  install({ source, info, files, image, alive }) {
    const db = this.#read();
    db.items ??= {}; db.packs ??= {};
    const known = source ? Object.keys(db.packs).find(p => db.packs[p].source === source && fs.existsSync(path.join(this.dir, p))) : null;
    const dir = known ? this.#packDir(known) : uniquePath(path.join(this.dir, safeName(info.name)));
    fs.mkdirSync(dir, { recursive: true });
    const pack = path.basename(dir), added = [], updated = [], kept = [];
    for (const { name, bytes, meta } of files) {
      const id = `${pack}/${name}`, file = path.join(dir, name), old = db.items[id], sum = hash(bytes);
      const given = {
        category: CATEGORIES.includes(meta.category) ? meta.category : guessCategory(name),
        weight: Math.min(3, Math.max(0.2, Number(meta.weight) || 1.5)),
        label: cut(meta.label, 80) || prettyName(name),
        ...(cut(meta.group, 40) && { group: cut(meta.group, 40) }),
      };
      if (old && fs.existsSync(file)) {
        for (const k of ['category', 'weight', 'label', 'group']) if (old.given && old[k] === old.given[k]) { if (given[k] === undefined) delete old[k]; else old[k] = given[k]; }
        old.given = given;
        const now = hash(fs.readFileSync(file));
        if (now === sum) old.from = sum;
        else if (now === old.from) { fs.writeFileSync(file, bytes); old.from = sum; updated.push(id); }
        else kept.push(id);
        continue;
      }
      fs.writeFileSync(file, bytes);
      db.items[id] = { enabled: true, ...given, from: sum, given };
      added.push(id);
    }
    const has = new Set(files.map(f => `${pack}/${f.name}`));
    const old = known && source.startsWith('app:') ? Object.keys(db.items).filter(id => id.startsWith(`${pack}/`) && db.items[id].from && !has.has(id)) : [];
    const cover = image ? `cover.${imageType(image)}` : null;
    if (cover) fs.writeFileSync(path.join(dir, cover), image);
    if (alive) fs.writeFileSync(path.join(dir, 'alive.json'), JSON.stringify(alive));
    db.packs[pack] = { ...info, source, image: cover, hasAlive: !!alive, importedAt: Date.now() };
    this.#write(db);
    this.list();
    return { pack, name: info.name, added, updated, kept, old };
  }
  // Removes those of ids that nobody changed or uses. used: identifiers of the diagrams.
  prune(ids, used) {
    const items = this.#read().items ?? {}, gone = ids.filter(id => {
      const file = path.join(this.dir, ...id.split('/'));
      return items[id]?.from && !used.has(`lib:${id}`) && fs.existsSync(file) && hash(fs.readFileSync(file)) === items[id].from;
    });
    for (const id of gone) this.remove(id);
    return gone;
  }
  // Packs in the library: [{ pack, source, name, …, image: file or null, count }].
  packs() {
    const db = this.#read(), all = this.list();
    return Object.entries(db.packs ?? {}).map(([pack, p]) => ({ ...p, pack, image: p.image ? path.join(this.dir, pack, path.basename(p.image)) : null, count: all.filter(a => a.pack === pack).length })).filter(p => p.count);
  }
  // Diagram of an imported pack, ready to be used; null without one.
  packAlive(pack) {
    const file = path.join(this.#packDir(pack), 'alive.json'), have = new Set(this.list().map(a => a.id));
    if (!fs.existsSync(file)) return null;
    const lib = id => { const f = `${pack}/${id.slice(5)}`; return have.has(f) ? `lib:${f}` : null; };
    return bind(JSON.parse(fs.readFileSync(file, 'utf8')), lib);
  }

  // What an export would hold: animations placed in the diagram, whole library, and the
  // packs of other people they come from.
  exportInfo(alive) {
    const all = this.list(), used = animsOf(alive), placed = all.filter(a => used.has(`lib:${a.id}`));
    const from = list => [...new Set(list.filter(a => a.pack).map(a => a.packInfo?.name ?? a.pack))];
    return { placed: placed.length, all: all.length, fromPlaced: from(placed), fromAll: from(all) };
  }
  // The .zip of a personal pack. scope: 'placed' (animations of the diagram) or 'all'.
  exportPack({ name, description, author, license, image = null, withAlive = true, scope = 'placed' }, alive) {
    name = cut(name, 80);
    if (!name) throw new Error('donne un nom à ton pack');
    const type = image ? imageType(image) : null;
    if (image && !type) throw new Error('image illisible ou trop lourde');
    const used = animsOf(alive), list = this.list().filter(a => scope === 'all' || used.has(`lib:${a.id}`));
    if (!list.length) throw new Error('aucune animation à exporter');
    const taken = new Set(), names = new Map(), files = list.map(a => {
      const ext = path.extname(a.file), stem = path.basename(a.file, ext);
      let file = stem + ext;
      for (let i = 2; taken.has(file.toLowerCase()); i++) file = `${stem} (${i})${ext}`;
      taken.add(file.toLowerCase()); names.set(`lib:${a.id}`, file);
      return { name: file, bytes: new Uint8Array(fs.readFileSync(a.file)) };
    });
    // Same name, same pack: whoever already has it updates it.
    const db = this.#read(), id = (db.exported ??= {})[name] ??= randomUUID();
    this.#write(db);
    const credits = new Map();
    for (const a of list) if (a.packInfo) for (const c of [a.packInfo, ...a.packInfo.credits ?? []]) credits.set(c.name, { name: c.name, author: c.author ?? undefined, license: c.license ?? undefined, url: c.url ?? undefined });
    const manifest = {
      id, name, description: cut(description, 300) || undefined, author: cut(author, 80) || undefined, license: cut(license, 80) || undefined,
      image: type ? `cover.${type}` : undefined, credits: credits.size ? [...credits.values()] : undefined,
      animations: list.map(a => ({ file: names.get(`lib:${a.id}`), label: a.label, group: a.group, category: a.category, weight: a.weight })),
      alive: withAlive ? mapAnims(alive, x => (x?.startsWith('lib:') ? (names.has(x) ? `pack:${names.get(x)}` : null) : x ?? null)) : undefined,
    };
    return { bytes: writeZip({ manifest, files, image }), count: list.length };
  }
}

function prettyName(id) {
  return path.basename(id).replace(EXT, '').replace(/[_-]+/g, ' ').trim();
}

// Guesses the category from the file name (in English or French).
function guessCategory(id) {
  const n = id.toLowerCase();
  if (/(wave|greet|hello|salut|coucou|bonjour)/.test(n)) return 'greeting';
  if (/(sleep|yawn|tired|doze|dormir|bailler|bâiller|fatigu)/.test(n)) return 'sleepy';
  if (/(talk|speak|explain|parler|discut)/.test(n)) return 'talk';
  return 'idle';
}

function uniquePath(p) {
  if (!fs.existsSync(p)) return p;
  const ext = path.extname(p), base = p.slice(0, p.length - ext.length);
  for (let i = 2; ; i++) { const c = `${base} (${i})${ext}`; if (!fs.existsSync(c)) return c; }
}
