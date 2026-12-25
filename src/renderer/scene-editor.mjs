import { t, tn } from './i18n.mjs';

const $ = id => document.getElementById(id);
const api = window.codie;

let id = null;          // scène ouverte
let doc = null;         // scène en cours d'édition
let base = '';          // URL du dossier de la scène (miniatures des calques)
let saved = '';         // JSON enregistré, pour savoir s'il y a des changements
let selLayer = null;    // id du calque choisi
let spot = 0;           // position choisie
let playing = false;
let aspect = 16 / 9;
let anims = [];         // animations connues (intégrées + bibliothèque)
const undo = [], redo = [];

// ---- Utilitaires ----------------------------------------------------------------
let toastTimer = null;
function toast(text, err = false) {
  const t = $('toast');
  t.textContent = text;
  t.className = `toast${err ? ' err' : ''}`;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, err ? 6000 : 2500);
}
const fail = e => toast(e?.message || String(e), true);
function el(tag, cls, text) { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; }
const uid = p => `${p}${Math.random().toString(36).slice(2, 8)}`;
const clone = o => JSON.parse(JSON.stringify(o));

// ---- Modifications, annulation, aperçu en direct ------------------------------------------
let draftTimer = null;
function pushDraft() {
  clearTimeout(draftTimer);
  draftTimer = setTimeout(() => api.editorDraft({ id, scene: doc, spot, play: playing, pick: pickMode }).catch(() => {}), 40);
}
// Choix d'un point dans l'aperçu (regard fixe) : le prochain clic gauche dans l'aperçu le définit.
let pickMode = null;
function setPick(mode) {
  if (pickMode === mode) return;
  pickMode = mode;
  pushDraft();
}
let lastSnap = null, snapTimer = null;
// Appelé après chaque modification ; regroupe les retouches rapprochées en une étape d'annulation.
function changed({ rerender = false } = {}) {
  if (!snapTimer) { undo.push(lastSnap); if (undo.length > 100) undo.shift(); redo.length = 0; }
  clearTimeout(snapTimer);
  snapTimer = setTimeout(() => { snapTimer = null; lastSnap = JSON.stringify(doc); }, 500);
  markDirty();
  pushDraft();
  if (rerender) renderAll();
}
function markDirty() { $('dirty').hidden = JSON.stringify(doc) === saved; }
function restore(json) {
  doc = JSON.parse(json);
  lastSnap = json;
  spot = Math.min(spot, doc.character.spots.length - 1);
  if (selLayer && !doc.layers.some(l => l.id === selLayer)) selLayer = null;
  markDirty();
  pushDraft();
  renderAll();
}
document.addEventListener('keydown', e => {
  if (!(e.ctrlKey || e.metaKey) || ['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName) && document.activeElement.type !== 'range') return;
  if (e.key.toLowerCase() === 'z' && !e.shiftKey && undo.length) { e.preventDefault(); clearTimeout(snapTimer); snapTimer = null; redo.push(JSON.stringify(doc)); restore(undo.pop()); }
  else if ((e.key.toLowerCase() === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey)) && redo.length) { e.preventDefault(); undo.push(JSON.stringify(doc)); restore(redo.pop()); }
  else if (e.key.toLowerCase() === 's') { e.preventDefault(); save(); }
});

// ---- Champs de propriétés ------------------------------------------------------------------
function range(label, get, set, { min, max, step = 0.01, fmt = v => v.toFixed(2), rerender = false } = {}) {
  const lab = el('label', '', label);
  const wrap = el('span', 'rng');
  const input = el('input');
  Object.assign(input, { type: 'range', min, max, step, value: get() });
  const out = el('output', '', fmt(Number(get())));
  input.oninput = () => { set(Number(input.value)); out.textContent = fmt(Number(input.value)); changed({ rerender }); };
  wrap.append(input, out);
  lab.append(wrap);
  return lab;
}
function select(label, options, get, set, { rerender = true } = {}) {
  const lab = el('label', '', label);
  const s = el('select');
  for (const [v, t] of options) s.append(new Option(t, v));
  s.value = get();
  s.onchange = () => { set(s.value); changed({ rerender }); };
  lab.append(s);
  return lab;
}
function check(label, get, set, { rerender = false } = {}) {
  const lab = el('label', 'check');
  const c = el('input');
  c.type = 'checkbox';
  c.checked = !!get();
  c.onchange = () => { set(c.checked); changed({ rerender }); };
  lab.append(c, label);
  return lab;
}
function colorInput(get, set) {
  const c = el('input');
  c.type = 'color';
  c.value = get();
  c.oninput = () => { set(c.value); changed(); };
  return c;
}
function text(label, get, set, { rerender = false } = {}) {
  const lab = el('label', '', label);
  const i = el('input');
  i.value = get() ?? '';
  i.oninput = () => { set(i.value); changed({ rerender }); };
  lab.append(i);
  return lab;
}
const pct = v => `${Math.round(v * 100)} %`;

// ---- Calques ---------------------------------------------------------------------------------
const ICON = { image: '🖼', video: '🎞', color: '🎨', gradient: '🌈', character: '🧍' };
const TYPE = { image: 'Image', video: 'Vidéo', color: 'Couleur', gradient: 'Dégradé', character: 'Personnage' };
function swatch(l) {
  const s = el('div', 'sw');
  if (l.type === 'image' && l.src) s.style.backgroundImage = `url("${base}${l.src}")`;
  else if (l.type === 'color') s.style.background = l.color;
  else if (l.type === 'gradient') s.style.background = l.radial ? `radial-gradient(circle closest-side, ${l.colors.join(', ')}), #000` : `linear-gradient(${l.angle ?? 180}deg, ${l.colors.join(', ')})`;
  else s.textContent = ICON[l.type];
  return s;
}
function renderLayers() {
  const box = $('layerList');
  box.replaceChildren();
  const ci = doc.layers.findIndex(l => l.type === 'character');
  // Affichage du haut (avant-plan) vers le bas (arrière-plan).
  const order = doc.layers.map((l, i) => [l, i]).reverse();
  let section = null;
  for (const [l, i] of order) {
    const sec = i > ci ? 'Avant-plan' : i < ci ? 'Arrière-plan' : null;
    if (sec && sec !== section) { section = sec; box.append(el('div', 'depth', sec)); }
    if (!sec) section = null;
    const row = el('div', `lrow${l.id === selLayer ? ' sel' : ''}${l.type === 'character' ? ' char' : ''}${l.hidden ? ' hiddenl' : ''}`);
    const eye = el('button', 'icon-btn', l.hidden ? '◌' : '👁');
    eye.title = l.hidden ? 'Afficher' : 'Masquer';
    eye.onclick = e => { e.stopPropagation(); l.hidden = !l.hidden; changed({ rerender: true }); };
    const n = el('div', 'n', l.name || TYPE[l.type]);
    if (l.name) n.append(el('small', '', TYPE[l.type]));
    const up = el('button', 'icon-btn', '▲');
    up.title = 'Vers l’avant';
    up.disabled = i === doc.layers.length - 1;
    up.onclick = e => { e.stopPropagation(); move(i, 1); };
    const down = el('button', 'icon-btn', '▼');
    down.title = 'Vers l’arrière';
    down.disabled = i === 0;
    down.onclick = e => { e.stopPropagation(); move(i, -1); };
    row.append(eye, swatch(l), n, up, down);
    row.onclick = () => { selLayer = l.id; renderLayers(); renderLayerProps(); };
    box.append(row);
  }
}
function move(i, d) {
  const j = i + d;
  if (j < 0 || j >= doc.layers.length) return;
  [doc.layers[i], doc.layers[j]] = [doc.layers[j], doc.layers[i]];
  changed({ rerender: true });
}
async function addLayer(type) {
  const l = { id: uid('l'), type, name: '', hidden: false, opacity: 1, x: 0, y: 0, scale: 1, blur: 0, brightness: 1, saturate: 1, parallax: 0, blend: 'normal' };
  if (type === 'image' || type === 'video') {
    const files = await api.sceneAddAsset(id, type).catch(fail);
    if (!files?.length) return;
    for (const f of files) addAssetLayer(f);
    return;
  }
  if (type === 'color') l.color = '#1b1d2a';
  if (type === 'gradient') { l.colors = ['#2b2f77', '#0b0b16']; l.angle = 180; l.radial = false; }
  insertLayer(l, false);
}
// Les fonds se placent sous le personnage, sauf demande contraire.
function insertLayer(l, front) {
  const ci = doc.layers.findIndex(x => x.type === 'character');
  doc.layers.splice(front ? doc.layers.length : ci, 0, l);
  selLayer = l.id;
  changed({ rerender: true });
}
function addAssetLayer(f, front = false) {
  insertLayer({ id: uid('l'), type: f.kind, name: f.name, src: f.src, fit: 'cover', hidden: false, opacity: 1, x: 0, y: 0, scale: 1, blur: 0, brightness: 1, saturate: 1, parallax: 0, blend: 'normal', ...(f.kind === 'video' ? { rate: 1 } : {}) }, front);
}
for (const b of document.querySelectorAll('[data-add]')) b.onclick = () => addLayer(b.dataset.add);

function renderLayerProps() {
  const box = $('layerProps');
  box.replaceChildren();
  const l = doc.layers.find(x => x.id === selLayer);
  if (!l) return;
  const head = el('h4', '', `${ICON[l.type]} ${t(TYPE[l.type])}`);
  box.append(head);
  if (l.type === 'character') {
    box.append(range('Opacité', () => l.opacity, v => { l.opacity = v; }, { min: 0, max: 1, fmt: pct }));
    box.append(el('p', 'note', 'Place les calques au-dessus du personnage (▲) pour un avant-plan : feuillage, fenêtre, brume, particules… La position et la pose se règlent dans l’onglet Personnage.'));
    return;
  }
  const del = el('button', 'ghost danger', 'Supprimer');
  del.style.marginLeft = 'auto';
  del.onclick = () => { doc.layers = doc.layers.filter(x => x !== l); selLayer = null; changed({ rerender: true }); };
  head.append(del);
  box.append(text('Nom', () => l.name, v => { l.name = v; renderLayers(); }));
  if (l.type === 'image' || l.type === 'video') {
    const f = el('div', 'file');
    f.append(el('span', '', l.src ? l.src.replace('assets/', '') : 'Aucun fichier'));
    const rep = el('button', 'ghost', 'Remplacer…');
    rep.onclick = async () => {
      const files = await api.sceneAddAsset(id, l.type).catch(fail);
      if (files?.[0]) { l.src = files[0].src; changed({ rerender: true }); }
    };
    f.append(rep);
    box.append(f);
    box.append(select('Ajustement', [['cover', 'Remplir l’écran'], ['contain', 'Image entière'], ['fill', 'Étirer'], ['none', 'Taille réelle']], () => l.fit ?? 'cover', v => { l.fit = v; }));
    if (l.type === 'video') box.append(range('Vitesse', () => l.rate ?? 1, v => { l.rate = v; }, { min: 0.1, max: 3, step: 0.05, fmt: v => `× ${v.toFixed(2)}` }));
  }
  if (l.type === 'color') {
    const lab = el('label', '', 'Couleur');
    lab.append(colorInput(() => l.color, v => { l.color = v; renderLayers(); }));
    box.append(lab);
  }
  if (l.type === 'gradient') {
    const lab = el('label', '', 'Couleurs');
    const row = el('div', 'colors');
    const draw = () => {
      // Chaque couleur : teinte + opacité (#rrggbbaa).
      row.replaceChildren(...l.colors.map((c, k) => {
        const g = el('span', 'stop');
        const hex = () => l.colors[k].slice(0, 7);
        const alpha = () => (l.colors[k].length === 9 ? parseInt(l.colors[k].slice(7), 16) / 255 : 1);
        const write = (h, a) => { l.colors[k] = a >= 0.999 ? h : `${h}${Math.round(a * 255).toString(16).padStart(2, '0')}`; renderLayers(); changed(); };
        const ci = el('input');
        ci.type = 'color';
        ci.value = hex();
        ci.oninput = () => write(ci.value, alpha());
        const ai = el('input');
        Object.assign(ai, { type: 'range', min: 0, max: 1, step: 0.05, value: alpha(), title: 'Opacité de cette couleur' });
        ai.oninput = () => write(hex(), Number(ai.value));
        g.append(ci, ai);
        return g;
      }));
      if (l.colors.length < 4) { const add = el('button', 'ghost', '＋'); add.onclick = () => { l.colors.push('#ffffff'); changed(); draw(); }; row.append(add); }
      if (l.colors.length > 2) { const rm = el('button', 'ghost', '－'); rm.onclick = () => { l.colors.pop(); changed(); draw(); }; row.append(rm); }
    };
    draw();
    lab.append(row);
    box.append(lab);
    box.append(range('Angle', () => l.angle ?? 180, v => { l.angle = v; renderLayers(); }, { min: 0, max: 360, step: 1, fmt: v => `${v}°` }));
    box.append(check('Dégradé circulaire', () => l.radial, v => { l.radial = v; }));
  }
  const two = el('div', 'two');
  two.append(
    range('Horizontal', () => l.x, v => { l.x = v; }, { min: -1, max: 1 }),
    range('Vertical', () => l.y, v => { l.y = v; }, { min: -1, max: 1 }),
  );
  box.append(two);
  box.append(range('Taille', () => l.scale, v => { l.scale = v; }, { min: 0.1, max: 4, fmt: v => `× ${v.toFixed(2)}` }));
  box.append(range('Opacité', () => l.opacity, v => { l.opacity = v; }, { min: 0, max: 1, fmt: pct }));
  box.append(range('Flou', () => l.blur, v => { l.blur = v; }, { min: 0, max: 40, step: 0.5, fmt: v => `${v} px` }));
  const two2 = el('div', 'two');
  two2.append(
    range('Luminosité', () => l.brightness, v => { l.brightness = v; }, { min: 0, max: 2, fmt: pct }),
    range('Saturation', () => l.saturate, v => { l.saturate = v; }, { min: 0, max: 2, fmt: pct }),
  );
  box.append(two2);
  box.append(range('Parallaxe (suit la souris)', () => l.parallax, v => { l.parallax = v; }, { min: 0, max: 1, fmt: pct }));
  box.append(select('Fusion', [['normal', 'Normale'], ['screen', 'Superposition claire (lumière, brume)'], ['multiply', 'Produit (ombres)'], ['overlay', 'Incrustation'], ['soft-light', 'Lumière douce'], ['lighten', 'Éclaircir'], ['darken', 'Assombrir']], () => l.blend ?? 'normal', v => { l.blend = v; }, { rerender: false }));
}

// ---- Personnage : positions et poses -------------------------------------------------------------
function poseOptions() {
  const opts = [['idle', 'Vivante (animations de repos variées)'], ['calm', 'Calme (respiration seule)']];
  for (const a of anims.filter(a => !a.external)) opts.push([`builtin:${a.id}`, t('Intégrée : {name}', { name: t(a.label) })]);
  for (const a of anims.filter(a => a.external)) opts.push([`library:${a.id}`, t('Bibliothèque : {name}', { name: a.label })]);
  const assets = new Set(doc.character.spots.map(s => s.pose?.src).filter(Boolean));
  for (const src of assets) opts.push([`asset:${src}`, t('Scène : {name}', { name: src.replace('assets/', '') })]);
  opts.push(['add', '＋ Ajouter une animation à la scène (.vrma, .fbx, .vmd)…']);
  return opts;
}
const poseValue = p => (p.type === 'idle' || p.type === 'calm' ? p.type : p.type === 'asset' ? `asset:${p.src}` : `${p.type}:${p.id}`);
function renderSpots() {
  const mk = (cls, onSel) => doc.character.spots.map((s, i) => {
    const b = el('button', `${cls}${i === spot ? ' sel' : ''}`, s.name || t('Position {n}', { n: i + 1 }));
    b.onclick = () => onSel(i);
    return b;
  });
  const pick = i => { spot = i; playing = false; renderPlay(); renderSpots(); renderSpotProps(); pushDraft(); };
  $('spotList').replaceChildren(...mk('spot', pick));
  $('spotChips').replaceChildren(...mk('', pick));
  $('spotDel').disabled = doc.character.spots.length < 2;
}
const restPose = p => p.type === 'idle' || p.type === 'calm';
// Deux positions ou plus : elles s'enchaînent, sauf choix contraire ensuite.
function startCycle() {
  if (doc.character.spots.length === 2 && doc.character.cycle === 'fixed') doc.character.cycle = 'sequence';
}
function renderSpotProps() {
  const s = doc.character.spots[spot];
  const box = $('spotProps');
  box.replaceChildren();
  if (!s) return;
  box.append(text('Nom', () => s.name, v => { s.name = v; renderSpots(); }));
  // Position, rotation et inclinaison se règlent à la souris dans l'aperçu.
  const place = el('div', 'note', 'Dans l’aperçu : clic gauche pour déplacer, clic droit pour tourner (gauche-droite) et incliner la vue (haut-bas), molette pour zoomer.');
  const reset = el('button', 'ghost', 'Redresser la vue');
  reset.title = 'Remet la rotation et l’inclinaison à zéro';
  reset.onclick = () => { s.rotation = 0; s.tilt = 0; changed(); };
  box.append(place, reset);
  const lab = el('label', '', 'Pose');
  const sel = el('select');
  for (const [v, t] of poseOptions()) sel.append(new Option(t, v));
  sel.value = poseValue(s.pose);
  sel.onchange = async () => {
    const v = sel.value;
    if (v === 'add') {
      const files = await api.sceneAddAsset(id, 'animation').catch(fail);
      if (files?.[0]) { s.pose = { type: 'asset', src: files[0].src, hold: null }; s.react = false; }
      changed({ rerender: true });
      return;
    }
    const [type, ...rest] = v.split(':');
    s.react = type === 'idle' || type === 'calm'; // valeur de départ pour cette sorte de pose
    s.pose = type === 'idle' || type === 'calm' ? { type } : type === 'asset' ? { type, src: rest.join(':'), hold: s.pose.hold ?? null } : { type, id: rest.join(':'), hold: s.pose.hold ?? null };
    changed({ rerender: true });
  };
  lab.append(sel);
  box.append(lab);
  if (s.pose.type !== 'idle' && s.pose.type !== 'calm') {
    box.append(check('Figer la pose (image arrêtée)', () => s.pose.hold !== null && s.pose.hold !== undefined, v => { s.pose.hold = v ? 0.5 : null; }, { rerender: true }));
    if (s.pose.hold !== null && s.pose.hold !== undefined) {
      box.append(range('Instant de la pose', () => s.pose.hold, v => { s.pose.hold = v; }, { min: 0, max: 15, step: 0.05, fmt: v => `${v.toFixed(2)} s` }));
    } else {
      box.append(select('Lecture', [['auto', 'Automatique (selon l’animation)'], ['once', 'Une seule fois'], ['loop', 'En boucle']], () => s.pose.playback ?? 'auto', v => { s.pose.playback = v; }));
      box.append(el('p', 'note', 'Une animation jouée une seule fois passe à la position suivante dès qu’elle est finie. Sans position suivante, le personnage disparaît en fondu, réapparaît et l’animation recommence. Appuie sur ▶ Lecture pour voir l’enchaînement.'));
    }
  }
  box.append(check('Réagit avec des gestes (émotions, parole, salut)', () => s.react ?? restPose(s.pose), v => { s.react = v; }));
  box.append(el('p', 'note', 'Elle joue les gestes choisis pour ses émotions (Réglages › Animations) et ceux de la catégorie « Parole » de ta bibliothèque, puis reprend sa pose. L’expression du visage réagit toujours.'));
  box.append(check('Suit la souris du regard', () => s.lookAtCursor, v => { s.lookAtCursor = v; if (v) setPick(null); }, { rerender: true }));
  if (!s.lookAtCursor) {
    box.append(select('Regard', [['screen', 'Vers l’écran'], ['neutral', 'Droit devant (position neutre)'], ['point', 'Fixe un point de l’écran']], () => s.gaze ?? 'screen', v => { s.gaze = v; if (v !== 'point') setPick(null); }));
    if (s.gaze === 'point') {
      s.gazePoint ??= { x: 0.5, y: 0.4 };
      const pick = el('button', pickMode === 'gaze' ? 'primary' : 'ghost', pickMode === 'gaze' ? 'Cliquez dans l’aperçu…' : 'Choisir le point dans l’aperçu');
      pick.title = 'Cliquez ensuite à l’endroit de l’écran que le personnage doit regarder. Le point est marqué d’une croix rose dans l’aperçu.';
      pick.onclick = () => setPick(pickMode === 'gaze' ? null : 'gaze');
      box.append(pick);
      box.append(range('Point : horizontal', () => s.gazePoint.x, v => { s.gazePoint.x = v; }, { min: 0, max: 1, step: 0.005, fmt: v => `${Math.round(v * 100)} %` }));
      box.append(range('Point : vertical', () => s.gazePoint.y, v => { s.gazePoint.y = v; }, { min: 0, max: 1, step: 0.005, fmt: v => `${Math.round(v * 100)} %` }));
    }
  }
  box.append(check('Rester en permanence sur cette position', () => s.stay, v => { s.stay = v; }, { rerender: true }));
  if (!s.stay) box.append(range('Durée sur cette position', () => s.duration, v => { s.duration = v; }, { min: 5, max: 600, step: 5, fmt: v => (v >= 60 ? `${Math.floor(v / 60)} min ${v % 60 ? `${v % 60} s` : ''}` : `${v} s`) }));
}
$('spotAdd').onclick = () => {
  const cur = doc.character.spots[spot];
  doc.character.spots.push({ id: uid('s'), name: t('Position {n}', { n: doc.character.spots.length + 1 }), x: -(cur?.x ?? 0.25), y: cur?.y ?? 0, zoom: cur?.zoom ?? 1, rotation: 0, tilt: 0, duration: 30, pose: { type: 'idle' }, lookAtCursor: true });
  spot = doc.character.spots.length - 1;
  startCycle();
  changed({ rerender: true });
};
$('spotDup').onclick = () => {
  const c = clone(doc.character.spots[spot]);
  c.id = uid('s');
  c.name = t('{name} (copie)', { name: c.name });
  doc.character.spots.splice(spot + 1, 0, c);
  startCycle();
  spot += 1;
  changed({ rerender: true });
};
$('spotDel').onclick = () => {
  if (doc.character.spots.length < 2) return;
  doc.character.spots.splice(spot, 1);
  spot = Math.max(0, spot - 1);
  changed({ rerender: true });
};
$('cycle').onchange = e => { doc.character.cycle = e.target.value; changed(); };
$('transition').oninput = e => { doc.character.transition = Number(e.target.value); e.target.nextElementSibling.textContent = `${Number(e.target.value).toFixed(1)} s`; changed(); };
$('greet').onchange = e => { doc.character.greet = e.target.checked; changed(); };
function renderPlay() { $('playBtn').setAttribute('aria-pressed', String(playing)); $('playBtn').textContent = playing ? '⏸ Pause' : '▶ Lecture'; }
$('playBtn').onclick = () => { playing = !playing; renderPlay(); pushDraft(); };

// L'aperçu renvoie les déplacements faits à la souris.
api.on('editor:previewEdit', p => {
  const s = doc?.character.spots[p.spot];
  if (!s) return;
  for (const k of ['x', 'y', 'zoom', 'rotation', 'tilt']) if (p[k] !== undefined) s[k] = Math.round(p[k] * 1000) / 1000;
  if (p.gazePoint) { s.gazePoint = { x: p.gazePoint.x, y: p.gazePoint.y }; pickMode = null; changed({ rerender: true }); return; }
  changed();
});

// ---- Éclairage ----------------------------------------------------------------------------------------
const PRESETS = {
  'Jour': { bg: 'linear-gradient(#8ec5ff,#fff3c4)', l: { ambient: { color: '#ffffff', intensity: 0.9 }, key: { color: '#ffffff', intensity: 1.6, azimuth: 17, elevation: 35 }, rim: { color: '#ffffff', intensity: 0, azimuth: 180, elevation: 20 } } },
  'Coucher de soleil': { bg: 'linear-gradient(#ff7a59,#5b2a86)', l: { ambient: { color: '#ffb48a', intensity: 0.6 }, key: { color: '#ff9a5c', intensity: 1.8, azimuth: 60, elevation: 12 }, rim: { color: '#ffd27a', intensity: 1.2, azimuth: -150, elevation: 15 } } },
  'Nuit': { bg: 'linear-gradient(#1a2350,#05060f)', l: { ambient: { color: '#6f7fd6', intensity: 0.45 }, key: { color: '#a9b8ff', intensity: 0.9, azimuth: -40, elevation: 45 }, rim: { color: '#7ad7ff', intensity: 0.8, azimuth: 170, elevation: 25 } } },
  'Néon': { bg: 'linear-gradient(90deg,#ff2fb2,#2f7bff)', l: { ambient: { color: '#b38cff', intensity: 0.55 }, key: { color: '#ff4fc1', intensity: 1.5, azimuth: 70, elevation: 10 }, rim: { color: '#3fb6ff', intensity: 1.8, azimuth: -110, elevation: 5 } } },
  'Feu de camp': { bg: 'linear-gradient(#ffb347,#3b1d0e)', l: { ambient: { color: '#7a4a2a', intensity: 0.4 }, key: { color: '#ff9b3d', intensity: 2, azimuth: 30, elevation: -10 }, rim: { color: '#ffcf6b', intensity: 0.6, azimuth: 160, elevation: 10 } } },
  'Studio': { bg: 'linear-gradient(#eeeeee,#9a9a9a)', l: { ambient: { color: '#ffffff', intensity: 1.1 }, key: { color: '#ffffff', intensity: 1.3, azimuth: 35, elevation: 40 }, rim: { color: '#ffffff', intensity: 1, azimuth: 180, elevation: 30 } } },
};
function renderLights() {
  $('presets').replaceChildren(...Object.entries(PRESETS).map(([name, p]) => {
    const b = el('button', '', name);
    b.style.background = p.bg;
    b.onclick = () => { doc.lighting = clone(p.l); changed({ rerender: true }); };
    return b;
  }));
  const L = doc.lighting;
  const block = (title, l, dir) => {
    const box = el('div', 'props');
    const h = el('h4', '', title);
    h.append(colorInput(() => l.color, v => { l.color = v; }));
    box.append(h, range('Intensité', () => l.intensity, v => { l.intensity = v; }, { min: 0, max: 4, step: 0.05 }));
    if (dir) {
      box.append(range('Direction', () => l.azimuth, v => { l.azimuth = v; }, { min: -180, max: 180, step: 1, fmt: v => `${v}°` }));
      box.append(range('Hauteur', () => l.elevation, v => { l.elevation = v; }, { min: -60, max: 90, step: 1, fmt: v => `${v}°` }));
    }
    return box;
  };
  $('lights').replaceChildren(
    block('Lumière ambiante', L.ambient, false),
    block('Lumière principale', L.key, true),
    block('Contre-jour (lumière de bord)', L.rim, true),
    el('p', 'note', 'Direction 0° : de face ; 90° : depuis sa gauche ; 180° : de dos. La hauteur négative éclaire par en dessous (feu, écran).'),
  );
}

// ---- Infos ---------------------------------------------------------------------------------------------
function renderInfo() {
  $('sName').value = doc.name;
  $('sAuthor').value = doc.author ?? '';
  $('sDesc').value = doc.description ?? '';
}
$('sName').oninput = e => { doc.name = e.target.value; changed(); };
$('sAuthor').oninput = e => { doc.author = e.target.value; changed(); };
$('sDesc').oninput = e => { doc.description = e.target.value; changed(); };

// ---- Onglets ---------------------------------------------------------------------------------------------
let tab = 'layers';
$('tabs').onclick = e => {
  const b = e.target.closest('button[data-tab]');
  if (!b) return;
  tab = b.dataset.tab;
  for (const x of $('tabs').querySelectorAll('button')) x.classList.toggle('sel', x === b);
  for (const s of document.querySelectorAll('.tab')) s.hidden = s.id !== `tab-${tab}`;
};
function renderAll() {
  renderLayers();
  renderLayerProps();
  renderSpots();
  renderSpotProps();
  renderLights();
  renderInfo();
  $('cycle').value = doc.character.cycle;
  $('transition').value = doc.character.transition;
  $('transition').nextElementSibling.textContent = `${Number(doc.character.transition).toFixed(1)} s`;
  $('greet').checked = doc.character.greet !== false;
}

// ---- Scènes : ouvrir, enregistrer, partager -------------------------------------------------------------------
let active = null;
async function refreshPicker() {
  const { list, active: a } = await api.scenesList();
  active = a;
  $('scenePick').replaceChildren(...list.map(s => new Option(`${s.name}${s.id === a ? ' ✓' : ''}`, s.id)));
  if (id) $('scenePick').value = id;
  $('appliedBadge').hidden = id !== a;
  return list;
}
function confirmDiscard() { return JSON.stringify(doc) === saved || confirm('La scène a des modifications non enregistrées. Les abandonner ?'); }
async function open(sceneId) {
  const r = await api.sceneGet(sceneId);
  id = sceneId;
  doc = r.scene;
  base = r.base;
  saved = JSON.stringify(doc);
  lastSnap = saved;
  undo.length = 0; redo.length = 0;
  spot = 0; playing = false; renderPlay();
  selLayer = doc.layers.find(l => l.type !== 'character')?.id ?? null;
  renderAll();
  markDirty();
  pushDraft();
  await refreshPicker();
}
$('scenePick').onchange = e => {
  if (!confirmDiscard()) { e.target.value = id; return; }
  open(e.target.value).catch(fail);
};
async function save() {
  doc = await api.sceneSave(id, doc);
  saved = JSON.stringify(doc);
  lastSnap = saved;
  markDirty();
  renderAll();
  // Miniature : capture de l'aperçu, après un court instant pour le rendu.
  setTimeout(() => api.editorThumbnail(id).catch(() => {}), 400);
  await refreshPicker();
  toast('Scène enregistrée.');
}
$('saveBtn').onclick = () => save().catch(fail);
$('applyBtn').onclick = async () => {
  try { await save(); await api.sceneApply(id); await refreshPicker(); toast('Scène appliquée au fond d’écran.'); } catch (e) { fail(e); }
};
function blankScene(name = 'Nouvelle scène') {
  return {
    name: t(name), author: '', description: '',
    layers: [
      { id: uid('l'), type: 'gradient', name: t('Ciel'), colors: ['#2b2f77', '#0b0b16'], angle: 180, radial: false },
      { id: 'character', type: 'character', name: t('Personnage') },
    ],
    character: { spots: [{ id: uid('s'), name: t('Position {n}', { n: 1 }), x: 0.25, y: 0, zoom: 1, rotation: 0, duration: 30, pose: { type: 'idle' }, lookAtCursor: true }], cycle: 'fixed', transition: 1, greet: true },
  };
}
$('newBtn').onclick = async () => {
  if (!confirmDiscard()) return;
  try { await open(await api.sceneCreate(blankScene())); toast('Nouvelle scène créée.'); } catch (e) { fail(e); }
};
$('importBtn').onclick = async () => {
  if (!confirmDiscard()) return;
  try { const nid = await api.sceneImport(); if (nid) { await open(nid); toast('Scène importée.'); } } catch (e) { fail(e); }
};
$('exportBtn').onclick = async () => {
  try {
    if (JSON.stringify(doc) !== saved) await save();
    const r = await api.sceneExport(id);
    if (r.embedded) await open(id); // la scène contient maintenant ses animations
    if (r.missing?.length) toast(t('Animation introuvable, non incluse : {list}', { list: r.missing.join(', ') }), true);
    else if (r.file) toast(`${t('Scène partagée : {name}', { name: r.file.split(/[\\/]/).pop() })}${r.embedded ? ` (${tn(r.embedded, '{n} animation incluse', '{n} animations incluses')})` : ''}`);
  } catch (e) { fail(e); }
};
$('moreBtn').onclick = e => {
  const m = $('moreMenu');
  m.hidden = !m.hidden;
  const r = e.currentTarget.getBoundingClientRect();
  m.style.left = `${r.left}px`;
};
document.addEventListener('mousedown', e => { if (!e.target.closest('#moreMenu') && !e.target.closest('#moreBtn')) $('moreMenu').hidden = true; });
const menu = fn => async () => { $('moreMenu').hidden = true; try { await fn(); } catch (e) { fail(e); } };
$('dupBtn').onclick = menu(async () => { if (!confirmDiscard()) return; await open(await api.sceneDuplicate(id)); toast('Scène dupliquée.'); });
$('folderBtn').onclick = menu(() => api.sceneReveal(id));
$('thumbBtn').onclick = menu(async () => { await api.editorThumbnail(id); toast('Miniature mise à jour.'); });
$('delBtn').onclick = menu(async () => {
  if (!confirm(t('Supprimer la scène « {name} » et ses fichiers ?', { name: doc.name }))) return;
  await api.sceneRemove(id);
  const list = await refreshPicker();
  saved = JSON.stringify(doc);
  if (list[0]) await open(list[0].id);
  else await open(await api.sceneCreate(blankScene('Ma première scène')));
  toast('Scène supprimée.');
});
api.on('editor:open', sid => { if (sid && sid !== id && confirmDiscard()) open(sid).catch(fail); });

// ---- Glisser-déposer de fichiers ---------------------------------------------------------------------------------
let dragDepth = 0;
document.addEventListener('dragenter', e => { e.preventDefault(); dragDepth++; $('dropHint').hidden = false; });
document.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; $('dropHint').hidden = true; } });
document.addEventListener('dragover', e => e.preventDefault());
document.addEventListener('drop', async e => {
  e.preventDefault();
  dragDepth = 0;
  $('dropHint').hidden = true;
  for (const f of e.dataTransfer.files) {
    const p = api.pathForFile(f);
    try {
      if (/\.(codiescene|zip)$/i.test(p)) { if (confirmDiscard()) { await open(await api.sceneImport(p)); toast('Scène importée.'); } continue; }
      const a = await api.sceneAddAssetPath(id, p);
      if (a.kind === 'animation') {
        Object.assign(doc.character.spots[spot], { pose: { type: 'asset', src: a.src, hold: null }, react: false });
        changed({ rerender: true });
        toast('Animation ajoutée à la position choisie.');
      } else addAssetLayer(a, e.shiftKey);
    } catch (err) { fail(err); }
  }
});

// ---- Aperçu : taille et position de la vue intégrée ---------------------------------------------------------------
function layoutStage() {
  const wrap = $('stageWrap').getBoundingClientRect();
  const maxW = wrap.width - 32, maxH = wrap.height - 32;
  let w = maxW, h = w / aspect;
  if (h > maxH) { h = maxH; w = h * aspect; }
  const st = $('stage');
  st.style.width = `${w}px`;
  st.style.height = `${h}px`;
  const r = st.getBoundingClientRect();
  api.editorBounds({ x: r.left, y: r.top, width: r.width, height: r.height }).catch(() => {});
}
new ResizeObserver(layoutStage).observe($('stageWrap'));
window.addEventListener('beforeunload', e => { if (doc && JSON.stringify(doc) !== saved) { e.returnValue = ''; } });

// ---- Démarrage ----------------------------------------------------------------------------------------------------------
(async () => {
  const env = await api.windowEnv();
  if (!env.mica) document.body.classList.add('solid');
  const ed = await api.editorEnv();
  aspect = ed.aspect || 16 / 9;
  layoutStage();
  anims = await api.getAnimations().catch(() => []);
  const want = new URLSearchParams(location.search).get('id');
  const list = await refreshPicker();
  const first = want && list.some(s => s.id === want) ? want : active && list.some(s => s.id === active) ? active : list[0]?.id;
  await open(first ?? await api.sceneCreate(blankScene('Ma première scène')));
  $('stageEmpty').hidden = true;
})().catch(fail);
