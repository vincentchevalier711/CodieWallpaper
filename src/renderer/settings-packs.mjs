// Settings › Animations: packs. Shipped or received ones are chosen with their picture;
// a personal one is made from the library and the diagram of the Alive mode.
import { t, tn } from './i18n.mjs';

const $ = id => document.getElementById(id), api = window.codie;
const make = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids.filter(Boolean)); return e; };
const COVER = { w: 480, h: 600 };
let report = () => {}, refresh = () => {}, statusOf = null, seq = 0;

// Picture of the pack, or its initial when it has none.
const cover = p => (p.image ? make('img', { className: 'cover', src: p.image, alt: '', draggable: false }) : make('span', { className: 'cover blank', textContent: [...p.name][0]?.toUpperCase() ?? '?', translate: false }));

export async function renderPacks(alive = null) {
  if (alive) statusOf = alive;
  const run = ++seq, list = await api.packs();
  if (run !== seq) return; // a more recent read is in progress
  $('packList').replaceChildren(...list.map(p => {
    const on = statusOf?.kind === 'pack' && statusOf.pack === p.name;
    const card = make('button', { className: `pack-card${on ? ' on' : ''}${p.update ? ' update' : ''}`, title: p.description ?? p.name, onclick: () => choose(p) },
      cover(p), make('b', { textContent: p.name, translate: false }), p.description ? make('span', { textContent: p.description, translate: false }) : null,
      make('small', { textContent: [p.update ? t('Nouvelle version') : on ? t('Mode Vivant actuel') : p.pack ? t('Dans ta bibliothèque') : null, tn(p.count, '{n} animation', '{n} animations')].filter(Boolean).join(' · ') }));
    return card;
  }));
}

// Animations only, or with the Alive mode? p: shipped pack, imported one or .zip (file).
// The promise resolves once the dialog is closed.
export function choose(p) {
  const dlg = $('packDlg'), which = p.file ? { file: p.file } : p.shipped ? { source: p.source } : { pack: p.pack }, busy = on => { for (const b of dlg.querySelectorAll('button')) b.disabled = on; };
  $('packCover').replaceChildren(cover(p));
  $('packName').textContent = p.name;
  $('packInfo').textContent = [p.author && t('par {author}', { author: p.author }), p.license, tn(p.count, '{n} animation', '{n} animations')].filter(Boolean).join(' · ');
  $('packDesc').textContent = p.description ?? '';
  $('packCredits').textContent = p.credits?.length ? t('Avec des animations de : {list}', { list: p.credits.map(c => [c.name, c.license].filter(Boolean).join(', ')).join(' ; ') }) : '';
  const mine = !p.file && !p.shipped; // already imported: only its diagram is left to choose
  $('packUpdate').hidden = !p.update;
  // Diagram of this pack never changed: it follows the new version, so there is one choice only.
  const follows = p.update && statusOf?.kind === 'pack' && statusOf.pack === p.name;
  $('packAnims').hidden = mine || follows;
  $('packAlive').hidden = !p.hasAlive;
  $('packNoAlive').hidden = !mine || p.hasAlive;
  $('packAliveTitle').textContent = follows ? t('Mettre à jour les animations et le mode Vivant') : mine ? t('Utiliser son mode Vivant') : t('Animations et mode Vivant');
  $('packAliveHelp').textContent = statusOf?.kind === 'own' ? t('Le personnage vit tout de suite avec ce pack. Ton diagramme actuel est mis de côté : tu pourras le reprendre sur cette page.') : t('Le personnage vit tout de suite avec ce pack : poses, petits gestes et réactions.');
  const use = async alive => {
    busy(true);
    try {
      const r = await api.usePack(which, { alive });
      const parts = [r.alive ? t('« {name} » est en place.', { name: r.name }) : null, r.added ? tn(r.added, '{n} animation ajoutée', '{n} animations ajoutées') : null,
        r.updated ? tn(r.updated, '{n} animation mise à jour', '{n} animations mises à jour') : null, r.removed ? tn(r.removed, '{n} ancienne animation retirée', '{n} anciennes animations retirées') : null,
        !r.alive && !r.added && !r.updated && !r.removed ? t('Ce pack était déjà dans ta bibliothèque.') : null,
        r.kept ? tn(r.kept, '{n} animation que tu as modifiée est gardée', '{n} animations que tu as modifiées sont gardées') : null];
      report(parts.filter(Boolean).join(' · '));
      dlg.close();
      refresh();
    } catch (e) { report(e.message, true); dlg.close(); } finally { busy(false); }
  };
  $('packAnims').onclick = () => use(false);
  $('packAlive').onclick = () => use(true);
  dlg.showModal();
  return new Promise(done => { dlg.onclose = () => done(); });
}

// Files chosen or dropped: a real pack is shown first, the rest goes straight in.
export async function importFiles(files, importPlain) {
  const plain = [], packs = [], failed = [];
  for (const file of files) {
    if (!/\.zip$/i.test(file)) { plain.push(file); continue; }
    try { const p = await api.inspectPack(file); (p.plain ? plain : packs).push(p.plain ? file : p); } catch (e) { failed.push(`${file.split(/[\\/]/).pop()} : ${e.message}`); }
  }
  if (plain.length) await importPlain(plain);
  if (failed.length) report(t('ignoré : {list}', { list: failed.join(' ; ') }), true);
  for (const p of packs) await choose(p);
}

// ---- Personal pack -----------------------------------------------------------------
let image = null; // { bytes, url }
// Cropped to the format of the cards and written again: the file stays light and nothing
// of the original photo (place, device) goes with it.
async function readImage(file) {
  const src = await createImageBitmap(file), c = make('canvas', { width: COVER.w, height: COVER.h }), k = Math.max(COVER.w / src.width, COVER.h / src.height);
  const w = src.width * k, h = src.height * k;
  c.getContext('2d').drawImage(src, (COVER.w - w) / 2, (COVER.h - h) * 0.3, w, h);
  src.close();
  const url = c.toDataURL('image/webp', 0.88);
  return { url, bytes: Uint8Array.from(atob(url.split(',')[1]), x => x.charCodeAt(0)) };
}
const showImage = () => { $('expImage').replaceChildren(image ? make('img', { className: 'cover', src: image.url, alt: '' }) : make('span', { className: 'cover blank', textContent: t('Choisir une image…') })); $('expNoImage').hidden = !image; };

async function openExport() {
  const info = await api.packExportInfo(), dlg = $('exportDlg');
  image = null; showImage();
  $('expScope').replaceChildren(new Option(tn(info.placed, 'Celle de mon mode Vivant ({n})', 'Celles de mon mode Vivant ({n})'), 'placed'), new Option(tn(info.all, 'Toute ma bibliothèque ({n})', 'Toute ma bibliothèque ({n})'), 'all'));
  $('expScope').value = info.placed ? 'placed' : 'all';
  const check = () => {
    const placed = $('expScope').value === 'placed', from = placed ? info.fromPlaced : info.fromAll;
    $('expFrom').textContent = from.length ? t('Ton pack contiendra aussi des animations de : {list}. Vérifie que leur licence permet de les partager ; les auteurs seront cités.', { list: from.join(', ') }) : '';
    $('expGo').disabled = !$('expName').value.trim() || !(placed ? info.placed : info.all);
    $('expEmpty').hidden = !!(placed ? info.placed : info.all);
  };
  $('expName').oninput = $('expScope').onchange = check;
  check();
  $('expGo').onclick = async () => {
    $('expGo').disabled = true;
    try {
      const r = await api.exportPack({ name: $('expName').value, description: $('expDesc').value, author: $('expAuthor').value, license: $('expLicense').value, withAlive: $('expAlive').checked, scope: $('expScope').value, image: image?.bytes ?? null });
      if (r) { dlg.close(); report(t('Pack enregistré : {file}', { file: r.file })); }
    } catch (e) { $('expFrom').textContent = t('Erreur : {error}', { error: e.message }); } finally { $('expGo').disabled = false; }
  };
  dlg.showModal();
}

export function initPacks({ status, changed }) {
  report = status; refresh = changed;
  $('packExport').onclick = () => openExport().catch(e => status(e.message, true));
  $('expImage').onclick = () => $('expFile').click();
  $('expNoImage').onclick = () => { image = null; showImage(); };
  $('expFile').onchange = async e => {
    const f = e.target.files[0]; e.target.value = '';
    if (!f) return;
    try { image = await readImage(f); showImage(); } catch { status(t('Image illisible.'), true); }
  };
  for (const b of document.querySelectorAll('dialog [data-close]')) b.onclick = () => b.closest('dialog').close();
}
