// Animation packs: reading and writing of the .zip files, and the packs shipped with the
// app (src/packs/<id>/, same content as a .zip). Format: see animations.mjs.
//
// A .zip comes from anyone: sizes are bounded before anything is unpacked, names are
// cleaned, the image is recognized from its first bytes and never from its name.
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { unzipSync, zipSync } from 'fflate';
import { normalizeAlive, mapAnims } from '../shared/alive.mjs';

export const EXT = /\.(vrma|fbx|vmd)$/i;
export const LIMITS = { files: 3000, total: 500e6, json: 4e6, image: 4e6 };
const SHIPPED = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'packs');

export const cut = (s, n) => (typeof s === 'string' || typeof s === 'number' ? String(s).trim().slice(0, n) : '');
export function safeName(s) {
  return String(s).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/^\.+/, '').slice(0, 60).replace(/[. ]+$/, '').trim() || 'pack';
}
// Extension of a picture, from its content: png, jpg or webp; otherwise null.
export function imageType(b) {
  if (!b || b.length < 12 || b.length > LIMITS.image) return null;
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'png';
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  const s = i => String.fromCharCode(...b.subarray(i, i + 4));
  return s(0) === 'RIFF' && s(8) === 'WEBP' ? 'webp' : null;
}
export const dataUrl = b => { const type = imageType(b); return type ? `data:image/${type === 'jpg' ? 'jpeg' : type};base64,${Buffer.from(b).toString('base64')}` : null; };

// Number of the content of a pack: 1, 2, 3… (0: unknown).
const versionOf = v => (Number.isInteger(v) && v > 0 && v < 1e6 ? v : 0);
const link = u => (typeof u === 'string' && /^https:\/\//.test(u) ? u.slice(0, 300) : null);
const credit = c => ({ name: cut(c?.name, 80), author: cut(c?.author, 80) || null, license: cut(c?.license, 80) || null, url: link(c?.url) });

// entries: { path: Uint8Array }. Returns the pack, everything checked:
// { source, info, files: [{ name, bytes, meta }], image, alive }. In alive, the animations
// of the pack are "pack:<name of the file>".
export function readPack(entries, fallback, source = null) {
  const names = Object.keys(entries).filter(n => !n.endsWith('/')), anims = names.filter(n => EXT.test(n));
  if (!anims.length) throw new Error('aucune animation .vrma, .fbx ou .vmd dans l’archive');
  let raw = {};
  const manifest = names.find(n => /(^|\/)pack\.json$/i.test(n));
  if (manifest) {
    try { raw = JSON.parse(new TextDecoder().decode(entries[manifest])) ?? {}; } catch { throw new Error('pack.json illisible'); }
  }
  const slash = p => String(p ?? '').replace(/\\/g, '/'), base = p => slash(p).split('/').pop();
  const meta = new Map((Array.isArray(raw.animations) ? raw.animations : []).map(a => [slash(a?.file), a]));
  const used = new Set(), byPath = new Map(), files = anims.map(n => {
    const ext = path.extname(n), stem = safeName(base(n).slice(0, -ext.length));
    let name = stem + ext;
    for (let i = 2; used.has(name.toLowerCase()); i++) name = `${stem} (${i})${ext}`;
    used.add(name.toLowerCase());
    byPath.set(n, name);
    if (!byPath.has(base(n))) byPath.set(base(n), name);
    return { name, bytes: entries[n], meta: meta.get(n) ?? meta.get(base(n)) ?? {} };
  });
  const image = names.find(n => raw.image ? n === slash(raw.image) || base(n) === slash(raw.image) : /(^|\/)(cover|image)\.(png|jpe?g|webp)$/i.test(n));
  const own = id => { const m = /^pack:(.+)$/.exec(id ?? ''); if (m) { const f = byPath.get(slash(m[1])); return f ? `pack:${f}` : null; } return /^(pose|builtin):./.test(id ?? '') ? id : null; };
  return {
    source: source ?? (/^[\w-]{8,64}$/.test(raw.id ?? '') ? `zip:${raw.id}` : null),
    info: {
      name: cut(raw.name, 80) || fallback, description: cut(raw.description, 300) || null,
      author: cut(raw.author, 80) || null, license: cut(raw.license, 80) || null, url: link(raw.url), version: versionOf(raw.version),
      credits: (Array.isArray(raw.credits) ? raw.credits : []).slice(0, 30).map(credit).filter(c => c.name),
    },
    files, image: image && imageType(entries[image]) ? entries[image] : null,
    alive: raw.alive ? bind(mapAnims(raw.alive, own), id => id) : null,
  };
}
// Diagram of a pack with its final identifiers: fn('pack:…') gives "lib:…" or null.
// "pack:" does not exist in a real diagram: checked under the name of a library file.
export function bind(alive, fn) {
  const swap = (a, from, to) => mapAnims(a, id => (id?.startsWith(from) ? to + id.slice(from.length) : id));
  const a = normalizeAlive(swap(mapAnims(alive, id => (id?.startsWith('pack:') ? fn(id) : id)), 'pack:', 'lib:\u0000'));
  return a && swap(a, 'lib:\u0000', 'pack:');
}

export function readZip(file) {
  if (fs.statSync(file).size > LIMITS.total) throw new Error('archive trop volumineuse');
  let count = 0, total = 0;
  const entries = unzipSync(new Uint8Array(fs.readFileSync(file)), {
    filter: f => {
      const json = /(^|\/)pack\.json$/i.test(f.name), image = /\.(png|jpe?g|webp)$/i.test(f.name);
      if (!json && !image && !EXT.test(f.name)) return false;
      if ((json && f.originalSize > LIMITS.json) || (image && f.originalSize > LIMITS.image)) { if (json) throw new Error('pack.json illisible'); return false; }
      if (++count > LIMITS.files || (total += f.originalSize) > LIMITS.total) throw new Error('archive trop volumineuse');
      return true;
    },
  });
  return readPack(entries, cut(path.basename(file, path.extname(file)), 80));
}
export function writeZip({ manifest, files, image }) {
  const out = { 'pack.json': new TextEncoder().encode(JSON.stringify(manifest, null, 1)) };
  if (image) out[manifest.image] = image;
  for (const f of files) out[f.name] = f.bytes;
  return zipSync(out);
}

// ---- Packs shipped with the app ----------------------------------------------------
const manifestOf = (id, dir) => JSON.parse(fs.readFileSync(path.join(dir, id, 'pack.json'), 'utf8'));
// Fingerprint of the content, kept in pack.json next to the version: a change without a new
// version would never reach those who already have the pack (scripts/pack-version.mjs).
export function packDigest(id, dir = SHIPPED) {
  const { version, digest, ...m } = manifestOf(id, dir), h = createHash('sha256').update(JSON.stringify(m));
  for (const f of [...m.animations.map(a => a.file), m.image].sort()) h.update(`\0${f}\0`).update(fs.readFileSync(path.join(dir, id, f)));
  return h.digest('hex').slice(0, 20);
}
// Names in French in the files: t() gives those of the language of the interface.
export function shippedPacks({ t = s => s, dir = SHIPPED } = {}) {
  const ids = fs.existsSync(dir) ? fs.readdirSync(dir).filter(id => fs.existsSync(path.join(dir, id, 'pack.json'))) : [];
  return ids.map(id => ({ id, m: manifestOf(id, dir) })).sort((a, b) => a.m.order - b.m.order)
    .map(({ id, m }) => ({ source: `app:${id}`, name: m.name, description: t(m.description), author: m.author ?? null, license: m.license, version: versionOf(m.version), count: m.animations.length, hasAlive: !!m.alive, image: path.join(dir, id, m.image) }));
}
export function readShipped(source, { t = s => s, dir = SHIPPED } = {}) {
  const id = /^app:([\w-]+)$/.exec(source)?.[1];
  if (!id || !fs.existsSync(path.join(dir, id, 'pack.json'))) throw new Error('pack introuvable');
  const m = manifestOf(id, dir), read = f => new Uint8Array(fs.readFileSync(path.join(dir, id, f)));
  m.description = t(m.description);
  for (const a of m.animations) { a.label = t(a.label); a.group = t(a.group); }
  for (const n of m.alive.nodes) if (n.name) n.name = t(n.name);
  const entries = Object.fromEntries([...m.animations.map(a => a.file), m.image].map(f => [f, read(f)]));
  entries['pack.json'] = new TextEncoder().encode(JSON.stringify(m));
  return readPack(entries, id, source);
}
