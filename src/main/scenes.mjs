// Mises en scène : calques (arrière-plan / avant-plan), positions et poses du
// personnage, éclairage. Une scène est un dossier { scene.json, assets/ } ;
// elle se partage en un seul fichier .codiescene (ZIP). Une scène ne contient
// que des données (aucun script) : l'import vérifie les chemins, les types de
// fichiers et les valeurs.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { unzipSync, zipSync } from 'fflate';

export const FORMAT = 'codie-scene';
export const VERSION = 1;
export const SCENE_EXT = 'codiescene';
const IMAGE = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif', 'bmp'];
const VIDEO = ['mp4', 'webm', 'm4v', 'mov'];
const ANIM = ['vrma', 'fbx', 'vmd'];
const ALLOWED = new Set([...IMAGE, ...VIDEO, ...ANIM]);
const MAX_IMPORT = 600 * 1024 * 1024;
const LAYER_TYPES = ['image', 'video', 'color', 'gradient', 'character'];
const FITS = ['cover', 'contain', 'fill', 'none'];
const BLENDS = ['normal', 'screen', 'multiply', 'overlay', 'lighten', 'darken', 'soft-light'];
const PLAYBACKS = ['auto', 'loop', 'once'];
const POSES = ['idle', 'calm', 'builtin', 'library', 'asset'];

const ext = f => path.extname(f).slice(1).toLowerCase();
export const kindOf = f => (IMAGE.includes(ext(f)) ? 'image' : VIDEO.includes(ext(f)) ? 'video' : ANIM.includes(ext(f)) ? 'animation' : null);
const uid = () => crypto.randomBytes(4).toString('hex');

// ---- Validation ---------------------------------------------------------------
const num = (v, min, max, def) => { const n = Number(v); return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def; };
const str = (v, max, def = '') => (typeof v === 'string' ? v.slice(0, max) : def);
const color = (v, def) => (typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v.toLowerCase() : def);
// Couleur avec transparence facultative (#rrggbbaa), pour les dégradés.
const colorA = (v, def) => (typeof v === 'string' && /^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(v) ? v.toLowerCase() : def);
const oneOf = (v, list, def) => (list.includes(v) ? v : def);
// Chemin d'asset relatif, sans remontée ni chemin absolu.
export function assetPath(v) {
  if (typeof v !== 'string') return null;
  const p = v.replace(/\\/g, '/');
  if (!/^assets\/[^/]+$/.test(p) || p.includes('..') || !ALLOWED.has(ext(p))) return null;
  return p;
}

function cleanLayer(l, i) {
  const type = oneOf(l?.type, LAYER_TYPES, null);
  if (!type) return null;
  const out = {
    id: str(l.id, 24) || `l${i}${uid()}`, type, name: str(l.name, 60),
    hidden: !!l.hidden, opacity: num(l.opacity, 0, 1, 1),
  };
  if (type === 'character') return out;
  Object.assign(out, {
    x: num(l.x, -2, 2, 0), y: num(l.y, -2, 2, 0), scale: num(l.scale, 0.05, 8, 1),
    blur: num(l.blur, 0, 40, 0), brightness: num(l.brightness, 0, 3, 1), saturate: num(l.saturate, 0, 3, 1),
    parallax: num(l.parallax, 0, 1, 0), blend: oneOf(l.blend, BLENDS, 'normal'),
  });
  if (type === 'image' || type === 'video') {
    out.src = assetPath(l.src);
    out.fit = oneOf(l.fit, FITS, 'cover');
    if (type === 'video') out.rate = num(l.rate, 0.1, 4, 1);
  }
  if (type === 'color') out.color = color(l.color, '#1b1d2a');
  if (type === 'gradient') {
    out.colors = (Array.isArray(l.colors) ? l.colors : []).slice(0, 4).map(c => colorA(c, '#000000'));
    if (out.colors.length < 2) out.colors = ['#1b1d2a', '#000000'];
    out.angle = num(l.angle, 0, 360, 180);
    out.radial = !!l.radial;
  }
  return out;
}

function cleanPose(p) {
  const type = oneOf(p?.type, POSES, 'idle');
  const out = { type };
  if (type === 'builtin' || type === 'library') out.id = str(p.id, 80);
  if (type === 'asset') out.src = assetPath(p.src);
  if (type !== 'idle' && type !== 'calm') out.hold = p.hold === null || p.hold === undefined || p.hold === '' ? null : num(p.hold, 0, 600, 0);
  // Lecture : en boucle, une seule fois, ou selon le mouvement (scènes d'avant la 2.1.2).
  if (type !== 'idle' && type !== 'calm') out.playback = oneOf(p.playback, PLAYBACKS, 'auto');
  if ((type === 'asset' && !out.src) || ((type === 'builtin' || type === 'library') && !out.id)) return { type: 'idle' };
  return out;
}

function cleanSpot(s, i) {
  const pose = cleanPose(s?.pose);
  return {
    id: str(s?.id, 24) || `s${i}${uid()}`, name: str(s?.name, 40) || `Position ${i + 1}`,
    x: num(s?.x, -1.5, 1.5, 0.25), y: num(s?.y, -1.5, 1.5, 0), zoom: num(s?.zoom, 0.2, 6, 1),
    rotation: num(s?.rotation, -180, 180, 0), tilt: num(s?.tilt, -60, 75, 0), duration: num(s?.duration, 3, 3600, 30),
    // Rester ici sans limite de temps, même si la scène a d'autres positions.
    stay: s?.stay === true,
    // Gestes de parole et de salut ; par défaut, une animation choisie n'est pas interrompue.
    react: typeof s?.react === 'boolean' ? s.react : pose.type === 'idle' || pose.type === 'calm',
    pose, lookAtCursor: s?.lookAtCursor !== false,
    // Regard quand il ne suit pas la souris : vers l'écran, droit devant, ou un point fixe (fractions de l'écran).
    gaze: oneOf(s?.gaze, ['screen', 'neutral', 'point'], 'screen'),
    gazePoint: { x: num(s?.gazePoint?.x, 0, 1, 0.5), y: num(s?.gazePoint?.y, 0, 1, 0.4) },
  };
}

function cleanLight(l, def) {
  return { color: color(l?.color, def.color), intensity: num(l?.intensity, 0, 10, def.intensity), azimuth: num(l?.azimuth, -180, 180, def.azimuth ?? 0), elevation: num(l?.elevation, -90, 90, def.elevation ?? 30) };
}
export const DEFAULT_LIGHTING = {
  ambient: { color: '#ffffff', intensity: 0.9 },
  key: { color: '#ffffff', intensity: 1.6, azimuth: 17, elevation: 35 },
  rim: { color: '#ffffff', intensity: 0, azimuth: 180, elevation: 20 },
};

// Renvoie une scène valide (valeurs bornées, chemins sûrs, un seul calque personnage).
export function sanitizeScene(raw) {
  const s = raw && typeof raw === 'object' ? raw : {};
  let layers = (Array.isArray(s.layers) ? s.layers : []).slice(0, 40).map(cleanLayer).filter(Boolean);
  const chars = layers.filter(l => l.type === 'character');
  if (chars.length !== 1) {
    layers = layers.filter(l => l.type !== 'character');
    layers.splice(Math.min(layers.length, 1), 0, { id: 'character', type: 'character', name: 'Personnage', hidden: false, opacity: 1 });
  }
  const c = s.character ?? {};
  let spots = (Array.isArray(c.spots) ? c.spots : []).slice(0, 20).map(cleanSpot);
  if (!spots.length) spots = [cleanSpot({}, 0)];
  const L = s.lighting ?? {};
  return {
    format: FORMAT, version: VERSION,
    name: str(s.name, 80) || 'Scène sans nom', author: str(s.author, 60), description: str(s.description, 600),
    aspect: num(s.aspect, 0.3, 5, 16 / 9),
    layers,
    character: {
      spots, cycle: oneOf(c.cycle, ['fixed', 'sequence', 'random'], 'fixed'),
      transition: num(c.transition, 0, 5, 1), greet: c.greet !== false,
    },
    lighting: {
      ambient: cleanLight(L.ambient, DEFAULT_LIGHTING.ambient),
      key: cleanLight(L.key, DEFAULT_LIGHTING.key),
      rim: cleanLight(L.rim, DEFAULT_LIGHTING.rim),
    },
  };
}

// Fichiers d'assets utilisés par une scène.
export function usedAssets(scene) {
  const out = new Set();
  for (const l of scene.layers) if (l.src) out.add(l.src);
  for (const s of scene.character.spots) if (s.pose?.src) out.add(s.pose.src);
  return [...out];
}

// ---- Stockage --------------------------------------------------------------------
export class SceneStore {
  constructor(root) {
    this.root = root;
    fs.mkdirSync(root, { recursive: true });
  }

  dir(id) {
    if (!/^[a-z0-9-]{1,40}$/.test(String(id))) throw new Error('scène invalide');
    return path.join(this.root, id);
  }

  list() {
    const out = [];
    for (const id of fs.readdirSync(this.root)) {
      try {
        const s = sanitizeScene(JSON.parse(fs.readFileSync(path.join(this.dir(id), 'scene.json'), 'utf8')));
        const thumb = path.join(this.dir(id), 'thumbnail.jpg');
        out.push({ id, name: s.name, author: s.author, description: s.description, thumb: fs.existsSync(thumb) ? `${pathToFileURL(thumb).href}?v=${fs.statSync(thumb).mtimeMs}` : null });
      } catch { /* dossier étranger */ }
    }
    return out.sort((a, b) => a.name.localeCompare(b.name));
  }

  get(id) { return sanitizeScene(JSON.parse(fs.readFileSync(path.join(this.dir(id), 'scene.json'), 'utf8'))); }

  save(id, scene) {
    const clean = sanitizeScene(scene);
    fs.mkdirSync(path.join(this.dir(id), 'assets'), { recursive: true });
    fs.writeFileSync(path.join(this.dir(id), 'scene.json'), JSON.stringify(clean, null, 2));
    return clean;
  }

  create(scene = {}) {
    let id;
    do { id = `scene-${uid()}`; } while (fs.existsSync(path.join(this.root, id)));
    this.save(id, scene);
    return id;
  }

  remove(id) { fs.rmSync(this.dir(id), { recursive: true, force: true }); }

  duplicate(id) {
    const s = this.get(id);
    const copy = this.create({ ...s, name: `${s.name} (copie)` });
    fs.cpSync(path.join(this.dir(id), 'assets'), path.join(this.dir(copy), 'assets'), { recursive: true });
    const th = path.join(this.dir(id), 'thumbnail.jpg');
    if (fs.existsSync(th)) fs.copyFileSync(th, path.join(this.dir(copy), 'thumbnail.jpg'));
    return copy;
  }

  // Copie un fichier dans les assets de la scène ; renvoie son chemin relatif.
  addAsset(id, file) {
    if (!ALLOWED.has(ext(file))) throw new Error(`type de fichier non pris en charge : .${ext(file)}`);
    const dir = path.join(this.dir(id), 'assets');
    fs.mkdirSync(dir, { recursive: true });
    const base = path.basename(file, path.extname(file)).replace(/[^\w.-]+/g, '_').slice(0, 60) || 'fichier';
    let name = `${base}.${ext(file)}`;
    for (let i = 2; fs.existsSync(path.join(dir, name)); i++) name = `${base}-${i}.${ext(file)}`;
    fs.copyFileSync(file, path.join(dir, name));
    return `assets/${name}`;
  }

  setThumbnail(id, jpeg) { fs.writeFileSync(path.join(this.dir(id), 'thumbnail.jpg'), jpeg); }

  // Supprime les assets qui ne sont plus utilisés.
  prune(id) {
    const used = new Set(usedAssets(this.get(id)).map(p => p.slice('assets/'.length)));
    const dir = path.join(this.dir(id), 'assets');
    for (const f of fs.existsSync(dir) ? fs.readdirSync(dir) : []) if (!used.has(f)) fs.rmSync(path.join(dir, f), { force: true });
  }

  // Scène prête pour le rendu : URL file:// des images et vidéos, chemins des animations.
  resolve(id, scene = this.get(id)) {
    const dir = this.dir(id);
    const abs = p => (p ? path.join(dir, ...p.split('/')) : null);
    const s = sanitizeScene(scene);
    return {
      ...s, id,
      layers: s.layers.map(l => (l.src ? { ...l, url: fs.existsSync(abs(l.src)) ? pathToFileURL(abs(l.src)).href : null } : l)),
      character: { ...s.character, spots: s.character.spots.map(sp => (sp.pose.src ? { ...sp, pose: { ...sp.pose, file: abs(sp.pose.src) } } : sp)) },
    };
  }

  exportTo(id, dest) {
    this.prune(id);
    const s = this.get(id);
    const files = { 'scene.json': new TextEncoder().encode(JSON.stringify(s, null, 2)) };
    const th = path.join(this.dir(id), 'thumbnail.jpg');
    if (fs.existsSync(th)) files['thumbnail.jpg'] = fs.readFileSync(th);
    for (const a of usedAssets(s)) {
      const f = path.join(this.dir(id), ...a.split('/'));
      if (fs.existsSync(f)) files[a] = [fs.readFileSync(f), { level: VIDEO.includes(ext(f)) || IMAGE.includes(ext(f)) ? 0 : 6 }];
    }
    fs.writeFileSync(dest, zipSync(files));
    return dest;
  }

  importFrom(file) {
    if (fs.statSync(file).size > MAX_IMPORT) throw new Error('fichier trop lourd (600 Mo au plus)');
    const entries = unzipSync(new Uint8Array(fs.readFileSync(file)));
    const json = entries['scene.json'];
    if (!json) throw new Error('ce fichier ne contient pas de scene.json');
    const raw = JSON.parse(new TextDecoder().decode(json));
    if (raw.format !== FORMAT) throw new Error('ce n’est pas une scène Codie Wallpaper');
    if (raw.version > VERSION) throw new Error('scène créée avec une version plus récente de l’application');
    const id = this.create(raw);
    let total = 0;
    for (const [name, data] of Object.entries(entries)) {
      if (name === 'thumbnail.jpg') { this.setThumbnail(id, data); continue; }
      const rel = assetPath(name);
      if (!rel) continue; // tout le reste est ignoré
      total += data.length;
      if (total > MAX_IMPORT) { this.remove(id); throw new Error('contenu trop lourd'); }
      fs.writeFileSync(path.join(this.dir(id), ...rel.split('/')), data);
    }
    return id;
  }
}
