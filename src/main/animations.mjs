// Bibliothèque d'animations de la communauté.
//
// Dossier : <appHome>/animations. Un fichier seul (.vrma, .fbx, .vmd) ou un pack
// (.zip) importé y est copié ; un pack est extrait dans son propre sous-dossier.
// Les réglages de chaque animation (activée, catégorie, fréquence) sont dans
// library.json, indexés par chemin relatif.
//
// Format d'un pack (.zip) :
//   pack.json      (facultatif)
//   *.vrma / *.fbx / *.vmd (n'importe où dans l'archive)
// pack.json :
//   { "name": "Idles de Machin", "author": "Machin", "license": "CC-BY 4.0",
//     "url": "https://…",
//     "animations": [ { "file": "idle_01.fbx", "label": "Se gratter la tête",
//                       "category": "idle", "weight": 1.5 } ] }
// Catégories : idle (repos, au hasard), greeting (quand la souris revient),
// sleepy (la nuit), talk (pendant que le personnage parle), gesture (seulement
// comme geste d'une émotion, jamais au hasard).
import fs from 'node:fs';
import path from 'node:path';
import { unzipSync } from 'fflate';

export const CATEGORIES = ['idle', 'greeting', 'sleepy', 'talk', 'gesture'];
const EXT = /\.(vrma|fbx|vmd)$/i;

export class AnimationLibrary {
  constructor(dir) {
    this.dir = dir;
    this.file = path.join(dir, 'library.json');
    fs.mkdirSync(dir, { recursive: true });
    this.status = {}; // id -> { ok, error } signalé par le rendu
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

  // Liste complète, avec les valeurs par défaut pour les fichiers nouveaux.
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
    // Entrées dont le fichier a disparu.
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
    if (patch.project) it.project = String(patch.project); // projet du studio, pour la rouvrir
    if (patch.label !== undefined) it.label = String(patch.label).slice(0, 80);
    this.#write(db);
  }

  remove(id) {
    const file = path.join(this.dir, ...id.split('/'));
    if (!file.startsWith(this.dir + path.sep)) throw new Error('chemin invalide');
    fs.rmSync(file, { force: true });
    // Dossier de pack vide : on le retire.
    const pack = id.includes('/') ? path.join(this.dir, id.split('/')[0]) : null;
    if (pack && !this.#scan(pack).length) {
      fs.rmSync(pack, { recursive: true, force: true });
      const db = this.#read();
      delete db.packs?.[id.split('/')[0]];
      this.#write(db);
    }
    this.list();
  }

  removePack(pack) {
    const dir = path.join(this.dir, pack);
    if (!dir.startsWith(this.dir + path.sep) || pack.includes('/') || pack.includes('\\')) throw new Error('pack invalide');
    fs.rmSync(dir, { recursive: true, force: true });
    const db = this.#read();
    delete db.packs?.[pack];
    this.#write(db);
    this.list();
  }

  // Importe des fichiers .vrma / .fbx / .vmd / .zip. Renvoie un résumé.
  import(files) {
    const added = [], skipped = [];
    for (const src of files) {
      const name = path.basename(src);
      if (/\.zip$/i.test(name)) {
        try { added.push(...this.#importPack(src)); } catch (e) { skipped.push(`${name} : ${e.message}`); }
      } else if (EXT.test(name)) {
        const target = uniquePath(path.join(this.dir, name));
        fs.copyFileSync(src, target);
        added.push(path.basename(target));
      } else {
        skipped.push(`${name} : format non pris en charge`);
      }
    }
    this.list();
    return { added, skipped };
  }

  #importPack(zipFile) {
    const entries = unzipSync(new Uint8Array(fs.readFileSync(zipFile)));
    const names = Object.keys(entries).filter(n => !n.endsWith('/'));
    const anims = names.filter(n => EXT.test(n));
    if (!anims.length) throw new Error('aucune animation .vrma, .fbx ou .vmd dans l’archive');
    let info = {};
    const manifest = names.find(n => /(^|\/)pack\.json$/i.test(n));
    if (manifest) {
      try { info = JSON.parse(new TextDecoder().decode(entries[manifest])); } catch { throw new Error('pack.json illisible'); }
    }
    const folder = safeName(info.name || path.basename(zipFile, path.extname(zipFile)));
    const dir = uniquePath(path.join(this.dir, folder));
    fs.mkdirSync(dir, { recursive: true });
    const packId = path.basename(dir);
    const db = this.#read();
    db.items ??= {}; db.packs ??= {};
    const meta = new Map((info.animations ?? []).map(a => [String(a.file).replace(/\\/g, '/'), a]));
    const out = [];
    for (const n of anims) {
      const base = path.basename(n);
      const target = path.join(dir, base);
      if (!target.startsWith(dir + path.sep)) continue;
      fs.writeFileSync(target, entries[n]);
      const m = meta.get(n) ?? meta.get(base) ?? {};
      const id = `${packId}/${base}`;
      db.items[id] = {
        enabled: true,
        category: CATEGORIES.includes(m.category) ? m.category : guessCategory(base),
        weight: Math.min(3, Math.max(0.2, Number(m.weight) || 1.5)),
        label: String(m.label || prettyName(base)).slice(0, 80),
      };
      out.push(id);
    }
    db.packs[packId] = {
      name: String(info.name || packId).slice(0, 80),
      author: info.author ? String(info.author).slice(0, 80) : null,
      license: info.license ? String(info.license).slice(0, 80) : null,
      url: typeof info.url === 'string' && /^https:\/\//.test(info.url) ? info.url : null,
      importedAt: Date.now(),
    };
    this.#write(db);
    return out;
  }
}

function prettyName(id) {
  return path.basename(id).replace(EXT, '').replace(/[_-]+/g, ' ').trim();
}

// Devine la catégorie d'après le nom de fichier (en anglais ou en français).
function guessCategory(id) {
  const n = id.toLowerCase();
  if (/(wave|greet|hello|salut|coucou|bonjour)/.test(n)) return 'greeting';
  if (/(sleep|yawn|tired|doze|dormir|bailler|bâiller|fatigu)/.test(n)) return 'sleepy';
  if (/(talk|speak|explain|parler|discut)/.test(n)) return 'talk';
  return 'idle';
}

function safeName(s) {
  return String(s).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/^\.+/, '').slice(0, 60).trim() || 'pack';
}

function uniquePath(p) {
  if (!fs.existsSync(p)) return p;
  const ext = path.extname(p), base = p.slice(0, p.length - ext.length);
  for (let i = 2; ; i++) { const c = `${base} (${i})${ext}`; if (!fs.existsSync(c)) return c; }
}
