import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { unzipSync, zipSync, strToU8 } from 'fflate';
import { AnimationLibrary } from '../src/main/animations.mjs';
import { packDigest, imageType, readShipped, readZip, shippedPacks } from '../src/main/packs.mjs';
import { animsOf, defaultAlive, Director, mapAnims, nodeOf, normalizeAlive } from '../src/shared/alive.mjs';

function tmp() { return fs.mkdtempSync(path.join(os.tmpdir(), 'cwp-anim-')); }

test('importe un fichier seul et devine sa catégorie', () => {
  const root = tmp(), lib = new AnimationLibrary(path.join(root, 'lib'));
  const src = path.join(root, 'Happy_Wave.fbx');
  fs.writeFileSync(src, 'x');
  const r = lib.import([src]);
  assert.deepEqual(r.skipped, []);
  const [a] = lib.list();
  assert.equal(a.id, 'Happy_Wave.fbx');
  assert.equal(a.category, 'greeting');
  assert.equal(a.label, 'Happy Wave');
  assert.equal(a.enabled, true);
});

test('importe un pack avec pack.json', () => {
  const root = tmp(), lib = new AnimationLibrary(path.join(root, 'lib'));
  const zip = path.join(root, 'pack.zip');
  fs.writeFileSync(zip, zipSync({
    'pack.json': strToU8(JSON.stringify({
      name: 'Idles de test', author: 'Moi', license: 'CC0', url: 'https://example.org',
      animations: [{ file: 'anims/a.vrma', label: 'Regarder le ciel', category: 'idle', weight: 3 },
                   { file: 'b.fbx', category: 'sleepy' }],
    })),
    'anims/a.vrma': strToU8('a'),
    'b.fbx': strToU8('b'),
    'notes.txt': strToU8('ignoré'),
  }));
  lib.import([zip]);
  const list = lib.list();
  assert.equal(list.length, 2);
  const a = list.find(x => x.id === 'Idles de test/a.vrma');
  assert.equal(a.label, 'Regarder le ciel');
  assert.equal(a.weight, 3);
  assert.equal(a.packInfo.author, 'Moi');
  assert.equal(list.find(x => x.id === 'Idles de test/b.fbx').category, 'sleepy');
  lib.removePack('Idles de test');
  assert.equal(lib.list().length, 0);
});

test('refuse les formats inconnus et les packs vides', () => {
  const root = tmp(), lib = new AnimationLibrary(path.join(root, 'lib'));
  const txt = path.join(root, 'a.txt'); fs.writeFileSync(txt, 'x');
  const zip = path.join(root, 'vide.zip'); fs.writeFileSync(zip, zipSync({ 'a.txt': strToU8('x') }));
  const r = lib.import([txt, zip]);
  assert.equal(r.added.length, 0);
  assert.equal(r.skipped.length, 2);
});

test('met à jour, borne la fréquence et supprime', () => {
  const root = tmp(), lib = new AnimationLibrary(path.join(root, 'lib'));
  const src = path.join(root, 'idle.vrma'); fs.writeFileSync(src, 'x');
  lib.import([src]);
  lib.update('idle.vrma', { enabled: false, category: 'talk', weight: 99 });
  const [a] = lib.list();
  assert.equal(a.enabled, false);
  assert.equal(a.category, 'talk');
  assert.equal(a.weight, 3);
  assert.throws(() => lib.update('idle.vrma', { category: 'nope' }));
  lib.remove('idle.vrma');
  assert.equal(lib.list().length, 0);
});

test('un pack ne peut pas écrire hors de son dossier', () => {
  const root = tmp(), lib = new AnimationLibrary(path.join(root, 'lib'));
  const zip = path.join(root, 'evil.zip');
  fs.writeFileSync(zip, zipSync({ '../../evil.fbx': strToU8('x') }));
  lib.import([zip]);
  assert.equal(fs.existsSync(path.join(root, 'evil.fbx')), false);
  for (const a of lib.list()) assert.ok(a.file.startsWith(path.join(root, 'lib')));
});

const WEBP = Uint8Array.from([...Buffer.from('RIFF'), 4, 0, 0, 0, ...Buffer.from('WEBP'), 0, 0, 0, 0]);
const packed = (name, extra = {}, files = {}) => ({ 'pack.json': strToU8(JSON.stringify({ id: 'abcdefgh-1', name, image: 'cover.webp', animations: [{ file: 'a.vrma', label: 'Saluer', group: 'Joie' }], ...extra })), 'a.vrma': strToU8('a'), 'b.vrma': strToU8('b'), 'cover.webp': WEBP, ...files });
const zipped = (root, entries) => { const f = path.join(root, 'p.zip'); fs.writeFileSync(f, zipSync(entries)); return f; };

test('pack : image, mode Vivant et liens vers ses propres fichiers', () => {
  const root = tmp(), lib = new AnimationLibrary(path.join(root, 'lib'));
  const alive = { version: 3, start: 's', nodes: [
    { kind: 'loop', id: 's', name: 'Debout', pose: { id: 'pack:a.vrma', at: 0 }, outs: { joy: ['p'], idle: ['g'] } }, { kind: 'play', id: 'p', anim: 'pack:absente.vrma' },
    { kind: 'group', id: 'g', wait: [4, 9], items: [{ id: 'pack:b.vrma' }, { id: 'lib:autre.vrma' }, { id: 'builtin:wave' }] }] };
  const p = readZip(zipped(root, packed('Mon / pack', { alive })));
  assert.equal(p.source, 'zip:abcdefgh-1'); assert.ok(p.image);
  const r = lib.install(p), [card] = lib.packs(), a = lib.packAlive(r.pack);
  assert.deepEqual([card.name, card.count, card.hasAlive, path.basename(card.image)], ['Mon / pack', 2, true, 'cover.webp']);
  assert.equal(lib.list().find(x => x.id === `${r.pack}/a.vrma`).group, 'Joie');
  assert.deepEqual(nodeOf(a, 's').pose, { id: `lib:${r.pack}/a.vrma`, at: 0 });
  assert.equal(nodeOf(a, 'p').anim, null, 'fichier absent du pack');
  assert.deepEqual(nodeOf(a, 'g').items.map(x => x.id), [`lib:${r.pack}/b.vrma`, 'builtin:wave'], 'jamais un fichier de la bibliothèque');
  lib.remove(`${r.pack}/b.vrma`);
  assert.deepEqual(nodeOf(lib.packAlive(r.pack), 'g').items.map(x => x.id), ['builtin:wave']);
  assert.throws(() => lib.packAlive('../x')); assert.throws(() => lib.removePack('..'));
});

test('pack importé de nouveau : mis à jour sur place, sans toucher à ce qui a été modifié', () => {
  const root = tmp(), lib = new AnimationLibrary(path.join(root, 'lib')), read = id => fs.readFileSync(path.join(lib.dir, ...id.split('/')), 'utf8');
  const { pack } = lib.install(readZip(zipped(root, packed('P'))));
  fs.writeFileSync(path.join(lib.dir, pack, 'a.vrma'), 'retouchée'); lib.update(`${pack}/b.vrma`, { label: 'Mon nom' });
  const r = lib.install(readZip(zipped(root, packed('P', {}, { 'a.vrma': strToU8('a2'), 'b.vrma': strToU8('b2'), 'c.vrma': strToU8('c') }))));
  assert.deepEqual([r.pack, r.added, r.kept], [pack, [`${pack}/c.vrma`], [`${pack}/a.vrma`]]);
  assert.deepEqual([read(`${pack}/a.vrma`), read(`${pack}/b.vrma`)], ['retouchée', 'b2']);
  assert.equal(lib.list().find(a => a.id === `${pack}/b.vrma`).label, 'Mon nom');
  // Another pack of the same name does not mix with it.
  assert.notEqual(lib.install(readZip(zipped(root, packed('P', { id: 'abcdefgh-2' })))).pack, pack);
});

test('pack exporté puis importé ailleurs : noms, image, crédits et diagramme', () => {
  const root = tmp(), lib = new AnimationLibrary(path.join(root, 'lib'));
  const { pack } = lib.install(readZip(zipped(root, packed('Origine', { author: 'Ana', license: 'CC-BY 4.0' }))));
  fs.writeFileSync(path.join(lib.dir, 'a.vrma'), 'la mienne'); lib.list(); lib.update('a.vrma', { label: 'À moi', project: 'C:/Users/quelquun/projet.codieanim' });
  const alive = defaultAlive(); nodeOf(alive, 'stand-idle').items.push({ id: 'lib:a.vrma', weight: 1, upper: false }, { id: `lib:${pack}/a.vrma`, weight: 1, upper: false }, { id: 'lib:partie.vrma', weight: 1, upper: false });
  assert.deepEqual(lib.exportInfo(alive), { placed: 2, all: 3, fromPlaced: ['Origine'], fromAll: ['Origine'] });
  const { bytes, count } = lib.exportPack({ name: 'Le mien', image: WEBP }, alive), file = path.join(root, 'mien.zip');
  fs.writeFileSync(file, bytes);
  assert.equal(count, 2); assert.ok(!Buffer.from(unzipSync(bytes)['pack.json']).toString().includes('quelquun'), 'aucun chemin personnel');
  const other = new AnimationLibrary(path.join(root, 'ailleurs')), p = readZip(file), r = other.install(p), a = other.packAlive(r.pack);
  assert.deepEqual(p.info.credits, [{ name: 'Origine', author: 'Ana', license: 'CC-BY 4.0', url: null }]);
  assert.deepEqual(other.list().map(x => x.label).sort(), ['Saluer', 'À moi']);
  assert.equal([...animsOf(a)].filter(id => id.startsWith('lib:Le mien/')).length, 2); assert.ok(!animsOf(a).has('lib:partie.vrma'));
  // Same name: the next export updates the same pack; without the diagram, none arrives.
  fs.writeFileSync(file, lib.exportPack({ name: 'Le mien', withAlive: false, scope: 'all' }, alive).bytes);
  assert.equal(other.install(readZip(file)).pack, r.pack); assert.equal(readZip(file).alive, null);
  assert.throws(() => lib.exportPack({ name: ' ' }, alive)); assert.throws(() => lib.exportPack({ name: 'x', image: strToU8('<svg onload=1></svg>') }, alive));
});

test('image d’un pack : reconnue par son contenu', () => {
  assert.equal(imageType(WEBP), 'webp'); assert.equal(imageType(strToU8('<svg xmlns="x"></svg>')), null); assert.equal(imageType(null), null);
  const root = tmp();
  assert.equal(readZip(zipped(root, packed('P', {}, { 'cover.webp': strToU8('<html>pas une image</html>') }))).image, null);
});

test('packs fournis : complets, chaque animation placée, licence CC0', () => {
  const list = shippedPacks();
  assert.deepEqual(list.map(p => p.name), ['Young Lady', 'Glamour', 'Handsome']);
  for (const { source, license, image, count } of list) {
    assert.equal(license, 'CC0'); assert.equal(imageType(new Uint8Array(fs.readFileSync(image))), 'webp');
    const p = readShipped(source), files = p.files.map(f => f.name), used = animsOf(p.alive);
    assert.equal(files.length, count); assert.ok(p.files.every(f => f.meta.label && f.meta.group));
    for (const f of files) assert.ok(used.has(`pack:${f}`), `${source} : ${f} n’est pas placée`);
    for (const id of used) assert.ok(/^(pose|builtin):/.test(id) || files.includes(id.slice(5)), id);
  }
  assert.throws(() => readShipped('app:../../main'));
});

test('packs fournis : debout environ la moitié du temps, le reste partagé entre les autres postures', () => {
  for (const { source } of shippedPacks()) {
    const p = readShipped(source), bytes = new Map(p.files.map(f => [f.name, Buffer.from(f.bytes)])), known = new Map(), time = {};
    const duration = name => {
      if (!known.has(name)) { const b = bytes.get(name), j = JSON.parse(b.toString('utf8', 20, 20 + b.readUInt32LE(12))); known.set(name, Math.max(...j.animations[0].samplers.map(s => j.accessors[s.input].max[0]))); }
      return known.get(name);
    };
    const d = new Director(normalizeAlive(mapAnims(p.alive, id => id?.replace(/^pack:/, 'lib:') ?? null))); d.begin();
    let total = 0;
    while (total < 400 * 3600) {
      const s = d.step, dt = s.type === 'rest' ? 1 : s.type === 'play' ? duration(s.id.slice(4)) : 0;
      time[d.loop] = (time[d.loop] ?? 0) + dt; total += dt;
      if (s.type === 'rest') d.tick(dt); else d.finished();
    }
    const share = Object.fromEntries(Object.entries(time).map(([k, t]) => [k, t / total])), isUp = k => /^stand/.test(k); // a pack may have several standing poses
    const up = Object.entries(share).filter(([k]) => isUp(k)).reduce((sum, [, v]) => sum + v, 0), ground = Object.entries(share).filter(([k]) => !isUp(k)).map(([, v]) => v);
    assert.ok(up > 0.45 && up < 0.55, `${source} : ${JSON.stringify(share)}`);
    assert.ok(Math.max(...ground) < Math.min(...ground) * 1.4, `${source} : ${JSON.stringify(share)}`);
  }
});

// Two versions of a shipped pack, in a folder of their own.
const shippedV = (root, version, files, nodes = []) => {
  const dir = path.join(root, 'fournis'), at = path.join(dir, 'demo'); fs.rmSync(at, { recursive: true, force: true }); fs.mkdirSync(at, { recursive: true });
  for (const [f, { bytes }] of Object.entries(files)) fs.writeFileSync(path.join(at, f), bytes);
  fs.writeFileSync(path.join(at, 'cover.webp'), WEBP);
  fs.writeFileSync(path.join(at, 'pack.json'), JSON.stringify({ name: 'Démo', version, order: 1, image: 'cover.webp', description: 'd', license: 'CC0',
    animations: Object.entries(files).map(([file, { label }]) => ({ file, label, group: 'Joie', category: 'gesture' })), alive: { version: 3, start: 's', nodes: [{ kind: 'loop', id: 's', name: 'Debout', pose: { id: 'pack:a.vrma', at: 0 }, outs: {} }, ...nodes] } }));
  return readShipped('app:demo', { dir });
};
test('pack fourni, nouvelle version : ajoute, remplace, renomme et retire, sans toucher aux modifications', () => {
  const root = tmp(), lib = new AnimationLibrary(path.join(root, 'lib')), at = f => path.join(lib.dir, 'Démo', f), label = f => lib.list().find(a => a.id === `Démo/${f}`)?.label;
  const v1 = Object.fromEntries(['a', 'b', 'c', 'd', 'e', 'f'].map(x => [`${x}.vrma`, { bytes: x, label: `Nom ${x}` }]));
  lib.install(shippedV(root, 1, v1)); assert.equal(lib.packs()[0].version, 1);
  fs.writeFileSync(at('b.vrma'), 'à moi'); fs.writeFileSync(at('e.vrma'), 'à moi aussi'); lib.update('Démo/c.vrma', { label: 'Mon nom' });
  fs.writeFileSync(at('perso.vrma'), 'x'); lib.list(); // added by the user in the folder of the pack
  const v2 = Object.fromEntries(['a', 'b', 'c'].map(x => [`${x}.vrma`, { bytes: `${x}2`, label: `Nouveau ${x}` }])); v2['g.vrma'] = { bytes: 'g', label: 'Nom g' };
  const r = lib.install(shippedV(root, 2, v2));
  assert.deepEqual([r.added, r.updated, r.kept, r.old].map(l => l.map(x => x.slice(5))), [['g.vrma'], ['a.vrma', 'c.vrma'], ['b.vrma'], ['d.vrma', 'e.vrma', 'f.vrma']]);
  assert.equal(lib.packs()[0].version, 2);
  assert.deepEqual([label('a.vrma'), label('b.vrma'), label('c.vrma')], ['Nouveau a', 'Nouveau b', 'Mon nom']);
  assert.equal(fs.readFileSync(at('b.vrma'), 'utf8'), 'à moi');
  // Withdrawn from the pack: gone, except when changed (e) or placed in a diagram (f).
  assert.deepEqual(lib.prune(r.old, new Set(['lib:Démo/f.vrma'])), ['Démo/d.vrma']);
  assert.deepEqual(lib.list().map(a => a.id.slice(5)).sort(), ['a.vrma', 'b.vrma', 'c.vrma', 'e.vrma', 'f.vrma', 'g.vrma', 'perso.vrma']);
  // Same version again: nothing moves.
  const again = lib.install(shippedV(root, 2, v2)); assert.deepEqual([again.added, again.updated], [[], []]);
});
test('packs fournis : version à jour (sinon, lancer node scripts/pack-version.mjs)', () => {
  for (const { source, version } of shippedPacks()) {
    const id = source.slice(4), m = JSON.parse(fs.readFileSync(new URL(`../src/packs/${id}/pack.json`, import.meta.url), 'utf8'));
    assert.ok(version >= 1); assert.equal(m.digest, packDigest(id), `${id} a changé sans nouvelle version`);
  }
});
