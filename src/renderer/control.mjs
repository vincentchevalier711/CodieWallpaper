import { animsOf, usesOf } from '../shared/alive.mjs';
import { t, tn } from './i18n.mjs';
import { initStreaming, showStreaming, updateStreamingSettings } from './settings-streaming.mjs';
import { loadPod, reloadPod } from './settings-pod.mjs';
import { loadIntegrations } from './settings-integrations.mjs';
import { importFiles, initPacks, renderPacks } from './settings-packs.mjs';

const $ = id => document.getElementById(id);
// Preview features (storybook): pages and sections marked data-preview.
const PREVIEW = new URLSearchParams(location.search).has('preview');
document.body.classList.toggle('show-preview', PREVIEW);
const api = window.codie;
api.windowEnv().then(env => { if (!env.mica) document.body.classList.add('solid'); });
document.getElementById('chatBtn').onclick = () => api.openChat();
let state = null, challengeId = null;

function status(text, error = false) {
  $('status').textContent = text;
  $('status').className = error ? 'error' : 'muted';
  clearTimeout(status.t);
  if (!error) status.t = setTimeout(() => { $('status').textContent = ''; }, 6000);
}

const SLIDERS = ['offsetX', 'offsetY', 'zoom', 'rotationY', 'gazeDistance', 'fps', 'animLiveliness', 'voiceVolume'];
function fmt(id, v) { return id === 'rotationY' ? `${v}°` : id === 'fps' ? v : id === 'animLiveliness' ? `×${Number(v).toFixed(1)}` : id === 'voiceVolume' || id === 'gazeDistance' ? `${Math.round(v * 100)} %` : Number(v).toFixed(2); }

function render() {
  const { settings, device, desktopMode } = state;
  $('mode').textContent = !desktopMode ? '' : desktopMode.startsWith('erreur') ? t('⚠ Fond d’écran inactif ({error})', { error: t(desktopMode.slice(8)) }) : t('● Fond d’écran actif');
  $('mode').title = desktopMode ?? '';
  $('pairState').textContent = device.paired ? t('Pod actif : {name} ({host})', { name: device.name ?? device.deviceId ?? '', host: device.host }) : t('Pas encore appairé : ajoute un Pod ci-dessous.');
  $('podChipName').textContent = device.paired ? device.name ?? device.host : t('Aucun Pod');
  $('podChip').className = `pod-chip ${device.paired ? 'ok' : 'off'}`;
  for (const id of SLIDERS) {
    const el = $(id);
    if (document.activeElement !== el) el.value = settings[id];
    el.nextElementSibling.textContent = fmt(id, el.value);
  }
  $('followPod').checked = settings.followPod !== false;
  $('lookAtCursor').checked = !!settings.lookAtCursor;
  $('turnHead').checked = settings.turnHead !== false;
  $('gazeDistanceRow').hidden = $('turnHeadRow').hidden = !settings.lookAtCursor;
  $('floating').checked = !!settings.floating;
  const sc = screensCfg();
  $('screensRow').hidden = !navigator.platform.startsWith('Win') || displays.length < 2 || !!settings.floating;
  $('screensMode').value = sc.mode;
  $('screensMore').hidden = sc.mode === 'single';
  $('screensCharacter').value = sc.character;
  $('screensEveryRow').hidden = sc.character !== 'alternate';
  if (document.activeElement !== $('screensEvery')) $('screensEvery').value = sc.every;
  $('screensEvery').nextElementSibling.textContent = fmtTime($('screensEvery').value);
  $('startAtLogin').checked = !!settings.startAtLogin;
  $('updateMode').value = settings.updates ?? 'auto';
  $('speech').value = settings.speech ?? 'client';
  $('animGreet').checked = !!settings.animGreet;
  $('bgType').value = settings.background?.type ?? 'wallpaper';
  $('bgColor').value = settings.background?.type === 'color' ? settings.background.value : '#1b1d2a';
  const isVideo = settings.background?.type === 'video';
  $('bgRateRow').hidden = !isVideo;
  $('bgRate').value = settings.background?.rate ?? 1;
  $('bgRate').nextElementSibling.textContent = `×${Number($('bgRate').value).toFixed(2)}`;
  $('displayId').value = String(settings.displayId ?? '');
}

const fmtTime = v => (v >= 60 ? `${Math.floor(v / 60)} min${v % 60 ? ` ${v % 60} s` : ''}` : `${v} s`);
let displays = [];
const screensCfg = () => ({ mode: 'single', character: 'alternate', every: 60, scenes: {}, ...state.settings.screens });
const setScreens = patch => set({ screens: { ...screensCfg(), ...patch } });
const set = patch => api.setSettings(patch).catch(e => status(e.message, true));

for (const id of SLIDERS) {
  $(id).addEventListener('input', e => {
    e.target.nextElementSibling.textContent = fmt(id, e.target.value);
    set({ [id]: Number(e.target.value) });
  });
}
$('followPod').onchange = e => set({ followPod: e.target.checked });
// Linux is always floating: the choice only exists on Windows.
$('floatingRow').hidden = !navigator.platform.startsWith('Win');
$('floating').onchange = e => set({ floating: e.target.checked });
$('screensMode').onchange = e => setScreens({ mode: e.target.value })?.then(loadScenes);
$('screensCharacter').onchange = e => setScreens({ character: e.target.value });
$('screensEvery').oninput = e => { e.target.nextElementSibling.textContent = fmtTime(e.target.value); setScreens({ every: Number(e.target.value) }); };
$('lookAtCursor').onchange = e => set({ lookAtCursor: e.target.checked });
$('turnHead').onchange = e => set({ turnHead: e.target.checked });
$('startAtLogin').onchange = e => set({ startAtLogin: e.target.checked });
$('updateMode').onchange = e => set({ updates: e.target.value });
$('speech').onchange = e => set({ speech: e.target.value });
$('animGreet').onchange = e => set({ animGreet: e.target.checked });
$('studioBtn').onclick = () => api.openStudio().catch(e => status(e.message, true));
// Diagram of the Alive mode: basic, from a pack or personal. A personal one is set aside
// when it is replaced, never lost.
function showAlive(s) {
  $('aliveState').textContent = s.kind === 'pack' ? t('Mode Vivant actuel : le pack « {name} ».', { name: s.pack }) : s.kind === 'default' ? t('Mode Vivant actuel : le diagramme de base de l’application.') : t('Mode Vivant actuel : ton propre diagramme. Si tu en choisis un autre, il est mis de côté et tu peux le reprendre ici.');
  $('aliveReset').hidden = s.kind === 'default';
  $('aliveRestore').hidden = !s.backup;
  if (s.backup) $('aliveRestore').title = t('Mis de côté le {date}', { date: new Date(s.backup).toLocaleString() });
  return renderPacks(s);
}
const failed = e => status(e.message, true);
const refreshAlive = () => api.aliveStatus().then(showAlive).catch(failed);
$('aliveReset').onclick = () => api.aliveReset().then(showAlive).catch(failed);
$('aliveRestore').onclick = () => api.aliveRestore().then(showAlive).catch(failed);
initPacks({ status, changed: () => { refreshAlive(); refreshLibrary(); } });
refreshAlive();
$('animFolder').onclick = () => api.openAnimationsFolder();
$('animImport').onclick = async () => {
  const files = await api.pickAnimations().catch(failed);
  if (files) importAll(files);
};
const importAll = files => importFiles(files, async list => { const r = await api.importAnimations(list).catch(failed); if (r) reportImport(r); }).catch(failed);

// ---- Library ----
const unfolded = new Set(); // packs unfolded in the list
let alive = null; // studio diagram, to tell where each animation is placed

function reportImport({ added, skipped }) {
  const parts = [];
  if (added.length) parts.push(tn(added.length, '{n} animation ajoutée', '{n} animations ajoutées'));
  if (skipped.length) parts.push(t('ignoré : {list}', { list: skipped.join(' ; ') }));
  status(parts.join(' — ') || 'Rien à importer.', skipped.length > 0 && !added.length);
}

function select(options, value, onChange) {
  const el = document.createElement('select');
  for (const [v, t] of options) el.append(new Option(t, String(v)));
  el.value = String(value);
  el.onchange = () => onChange(el.value);
  return el;
}

function animRow(a) {
  const row = document.createElement('div');
  row.className = 'anim';
  const cb = document.createElement('input');
  cb.type = 'checkbox'; cb.checked = a.enabled;
  cb.onchange = () => api.updateAnimation(a.id, { enabled: cb.checked });
  const lbl = document.createElement('span');
  lbl.className = 'lbl' + (a.status && !a.status.ok ? ' err' : '');
  lbl.textContent = a.label;
  lbl.title = a.status && !a.status.ok ? t('Illisible : {error}', { error: a.status.error }) : a.id;
  const uses = alive ? [...new Set(usesOf(alive, `lib:${a.id}`).filter(Boolean))] : [];
  const where = document.createElement('span');
  where.className = 'muted small where';
  where.textContent = uses.length ? t('Dans : {list}', { list: uses.join(', ') }) : t('Pas encore placée');
  where.title = where.textContent;
  const play = document.createElement('button');
  play.textContent = '▶'; play.title = 'Jouer maintenant';
  play.onclick = () => api.playAnimation(a.id);
  const del = document.createElement('button');
  del.textContent = '✕'; del.title = 'Supprimer';
  del.onclick = () => { if (confirm(t('Supprimer « {name} » ?', { name: a.label }))) api.removeAnimation(a.id); };
  row.append(cb, lbl, where, play, del);
  return row;
}

function renderLibrary(items) {
  const box = $('animList');
  box.replaceChildren();
  if (!items.length) { box.innerHTML = '<p class="muted">Aucune animation ajoutée pour l’instant.</p>'; return; }
  const groups = new Map();
  for (const a of items) {
    const k = a.pack ?? '';
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(a);
  }
  for (const [pack, list] of groups) {
    // A pack stays folded: it can hold more than a hundred animations.
    const g = document.createElement(pack ? 'details' : 'div');
    g.className = 'pack';
    const head = document.createElement(pack ? 'summary' : 'div');
    head.className = 'pack-head';
    const info = list[0].packInfo;
    const name = document.createElement('span');
    name.className = 'name';
    name.textContent = pack ? (info?.name ?? pack) : 'Fichiers seuls';
    if (pack) name.translate = false;
    head.append(name);
    if (pack) {
      const m = document.createElement('span');
      m.className = 'muted';
      m.textContent = [info?.author && t('par {author}', { author: info.author }), info?.license, tn(list.length, '{n} animation', '{n} animations')].filter(Boolean).join(' · ');
      const del = document.createElement('button');
      del.className = 'ghost'; del.textContent = 'Retirer le pack';
      del.onclick = e => {
        e.preventDefault(); // does not unfold
        const used = alive && [...animsOf(alive)].some(id => id.startsWith(`lib:${pack}/`));
        const ask = [t('Retirer le pack « {name} » ?', { name: name.textContent }), used && t('Le mode Vivant actuel s’en sert : ces gestes ne se joueront plus.')].filter(Boolean).join('\n\n');
        if (confirm(ask)) api.removePack(pack).then(refreshAlive).catch(failed);
      };
      head.append(m, del);
      g.open = unfolded.has(pack);
      g.ontoggle = () => { if (g.open) unfolded.add(pack); else unfolded.delete(pack); };
    }
    g.append(head, ...list.map(animRow));
    box.append(g);
  }
}
async function refreshLibrary() {
  alive = await api.alive().catch(() => null);
  renderLibrary(await api.listAnimations());
}
api.on('animations:library', renderLibrary);
api.on('alive:changed', () => { refreshLibrary(); refreshAlive(); });
refreshLibrary();

// Drag and drop over the whole window.
document.addEventListener('dragover', e => { e.preventDefault(); $('library').classList.add('drop'); });
document.addEventListener('dragleave', e => { if (!e.relatedTarget) $('library').classList.remove('drop'); });
document.addEventListener('drop', async e => {
  e.preventDefault();
  $('library').classList.remove('drop');
  const files = [...e.dataTransfer.files].map(f => api.pathForFile(f)).filter(Boolean);
  if (!files.length) return;
  importAll(files);
});
$('reset').onclick = () => set({ offsetX: 0.25, offsetY: 0, zoom: 1, rotationY: 0 });
$('displayId').onchange = e => set({ displayId: e.target.value ? Number(e.target.value) : null });
$('bgType').onchange = async e => {
  const type = e.target.value;
  if (type === 'image') return $('bgPick').click();
  if (type === 'video') return $('bgVideoPick').click();
  set({ background: { type, value: type === 'color' ? $('bgColor').value : null } });
};
$('bgColor').oninput = e => set({ background: { type: 'color', value: e.target.value } });
$('bgVideoPick').onclick = async () => {
  const file = await api.pickBackground('video');
  if (file) set({ background: { type: 'video', value: file, rate: 1 } });
  else render();
};
$('bgRate').oninput = e => {
  e.target.nextElementSibling.textContent = `×${Number(e.target.value).toFixed(2)}`;
  set({ background: { ...state.settings.background, rate: Number(e.target.value) } });
};
$('bgPick').onclick = async () => {
  const file = await api.pickBackground('image');
  if (file) set({ background: { type: 'image', value: file } });
  else render();
};

// ---- Pairing ----
async function scan() {
  $('scanBtn').disabled = true;
  status('Recherche des Pods sur le réseau…');
  try {
    const pods = await api.scanPods();
    $('podList').replaceChildren(new Option(pods.length ? 'Choisir un Pod…' : 'Aucun Pod trouvé', ''), ...pods.map(p => new Option(p.label, p.host)));
    if (pods.length === 1) { $('podList').value = pods[0].host; $('host').value = pods[0].host; }
    status(pods.length ? tn(pods.length, '{n} Pod trouvé.', '{n} Pods trouvés.') : t('Aucun Pod trouvé : saisis son adresse IP (visible dans les réglages réseau du Pod).'));
  } catch (e) { status(e.message, true); }
  $('scanBtn').disabled = false;
}
$('scanBtn').onclick = scan;
$('podList').onchange = e => { if (e.target.value) $('host').value = e.target.value; };
$('pairBtn').onclick = async () => {
  try {
    status('Demande d’appairage…');
    const r = await api.pairRequest($('host').value.trim());
    challengeId = r.challenge_id;
    $('codeForm').classList.remove('hidden');
    $('code').focus();
    status('Saisis le code affiché sur l’écran du Codie (valable 5 minutes).');
  } catch (e) { status(t('Codie injoignable : {error}', { error: e.message }), true); }
};
$('codeBtn').onclick = async () => {
  try {
    const r = await api.pairConfirm(challengeId, $('code').value);
    $('codeForm').classList.add('hidden');
    status(t('Appairé avec {name}.', { name: r.name ?? r.host }));
    loadModels();
    loadPods();
  } catch (e) { status(t('Appairage refusé : {error}', { error: e.message }), true); }
};

// ---- Displayed character ----
// The character and its outfit are chosen in the chat; here, only the local VRM
// files.
function renderCurrentModel() {
  const m = state.settings.model;
  $('currentModel').textContent = m ? `${m.character} · ${m.outfit} ${m.slot ? t('(emplacement {n})', { n: m.slot }) : t('(fichier local)')}` : t('Aucun modèle : choisis un personnage dans la discussion.');
}
function localItem(m) {
  const li = document.createElement('li');
  if (state.settings.model?.vrm === m.vrm) li.className = 'current';
  const info = document.createElement('div');
  info.className = 'info';
  info.innerHTML = '<div class="name"></div><div class="muted">Fichier local</div>';
  info.firstChild.textContent = m.character;
  const use = document.createElement('button');
  use.textContent = 'Afficher';
  use.onclick = () => set({ model: m }).then(loadModels);
  li.append(info, use);
  return li;
}
async function loadModels() {
  renderCurrentModel();
  try {
    const { local } = await api.listModels();
    $('models').replaceChildren(...local.map(localItem));
    if (!local.length) $('models').innerHTML = '<li class="muted">Aucun fichier local.</li>';
  } catch (e) { status(e.message, true); }
}
$('pickChar').onclick = () => api.openChat();
$('charSettings').onclick = () => api.charOpen(state.settings.model?.slot || null);
$('import').onclick = async () => {
  const m = await api.importModel().catch(e => status(e.message, true));
  if (m) { await set({ model: m }); loadModels(); }
};
api.on('character:progress', p => { if (p.step !== 'done') status(p.step === 'download' ? 'Téléchargement du modèle…' : 'Changement de personnage…'); });

// ---- Staging ----
async function loadScenes() {
  const { list, active, mode, screens } = await api.scenesList().catch(() => ({ list: [], active: null }));
  renderOtherScenes(list, mode === 'different' ? screens : []);
  $('scenePick').replaceChildren(new Option('Aucune : arrière-plan simple', ''), ...list.map(x => new Option(x.name, x.id)));
  $('scenePick').value = active ?? '';
  renderSceneMode(active);
}
// One scene per screen: the usual list is for the main screen, one more for each other.
function renderOtherScenes(list, screens) {
  $('sceneLabel').textContent = screens.length ? t('Mise en scène : {screen}', { screen: screens[0].label }) : t('Mise en scène');
  $('otherScenes').replaceChildren(...screens.slice(1).map(sc => {
    const lab = document.createElement('label'), pick = document.createElement('select');
    pick.append(new Option('Aucune : arrière-plan simple', ''), ...list.map(x => new Option(x.name, x.id)));
    pick.value = sc.scene ?? '';
    pick.onchange = () => api.sceneApply(pick.value || null, sc.id).then(() => status('Scène appliquée.')).catch(e => status(e.message, true));
    const name = document.createElement('span');
    name.textContent = t('Mise en scène : {screen}', { screen: sc.label });
    lab.append(name, pick);
    return lab;
  }));
}
function renderSceneMode(active) {
  $('sceneNote').hidden = !active;
  $('simpleBg').classList.toggle('hidden', !!active);
  for (const id of ['offsetX', 'offsetY', 'zoom', 'rotationY']) $(id)?.closest('label')?.classList.toggle('dim', !!active);
}
$('scenePick').onchange = async e => {
  try { await api.sceneApply(e.target.value || null); renderSceneMode(e.target.value || null); status(e.target.value ? 'Scène appliquée.' : 'Arrière-plan simple rétabli.'); }
  catch (err) { status(err.message, true); }
};
$('sceneEdit').onclick = () => api.editorOpen($('scenePick').value || null);
$('sceneImport').onclick = async () => {
  try { const id = await api.sceneImport(); if (id) { await api.sceneApply(id); await loadScenes(); status('Scène importée et appliquée.'); } }
  catch (err) { status(t('Import impossible : {error}', { error: err.message }), true); }
};
window.addEventListener('focus', loadScenes);
loadScenes();

// ---- Language ----
api.i18n().then(({ languages, preference }) => {
  const sel = $('language');
  sel.replaceChildren(new Option(t('Langue du système'), 'auto'), ...languages.map(l => new Option(l.name, l.code)));
  sel.value = preference;
  sel.onchange = () => set({ language: sel.value });
});

api.on('state', s => { state = s; render(); renderCurrentModel(); if (($('scenePick').value || null) !== (s.settings.scene ?? null)) loadScenes(); });
displays = await api.displays();
$('displayId').replaceChildren(new Option('Écran principal', ''), ...displays.map(d => new Option(d.label, String(d.id))));
state = await api.state();
render();
if (state.device.paired) loadModels(); else scan();

// ---- Performance ----
const PERF_WHEN = [['running', 'quand elle est ouverte'], ['foreground', 'quand elle est au premier plan'], ['gpu', 'quand elle utilise le GPU']];
const PERF_REASON = {
  locked: () => t('session verrouillée'),
  fullscreen: d => d ? t('plein écran ({app})', { app: d }) : t('plein écran'),
  covered: d => d ? t('fenêtre agrandie ({app})', { app: d }) : t('fenêtre agrandie'),
  app: d => t('{app} est ouverte', { app: d }),
  appGpu: d => t('{app} utilise le GPU', { app: d }),
  battery: () => t('sur batterie'),
  gpu: () => t('carte graphique occupée'),
};
const perfCfg = () => ({ enabled: true, fullscreen: true, covered: true, gpu: true, gpuThreshold: 75, apps: [], locked: true, battery: false, action: 'pause', ...state.settings.performance });
const setPerf = patch => set({ performance: { ...perfCfg(), ...patch } });

function renderPerf() {
  const c = perfCfg();
  $('perfSect').classList.toggle('off', !c.enabled);
  $('perfOn').checked = c.enabled;
  for (const [id, k] of [['perfFullscreen', 'fullscreen'], ['perfCovered', 'covered'], ['perfLocked', 'locked'], ['perfBattery', 'battery'], ['perfGpu', 'gpu']]) $(id).checked = !!c[k];
  $('perfGpuRow').classList.toggle('dim', !c.gpu);
  if (document.activeElement !== $('perfGpuThreshold')) $('perfGpuThreshold').value = c.gpuThreshold;
  $('perfGpuThreshold').nextElementSibling.textContent = `${$('perfGpuThreshold').value} %`;
  $('perfAction').value = c.action;
  const box = $('perfApps');
  box.replaceChildren();
  c.apps.forEach((a, i) => {
    const row = document.createElement('div');
    row.className = 'perf-app';
    const exe = document.createElement('span');
    exe.className = 'exe'; exe.textContent = a.exe; exe.translate = false;
    const when = select(PERF_WHEN.map(([v, l]) => [v, t(l)]), a.when, v => setPerf({ apps: c.apps.map((x, j) => j === i ? { ...x, when: v } : x) }));
    const del = document.createElement('button');
    del.textContent = '✕'; del.title = t('Retirer');
    del.onclick = () => setPerf({ apps: c.apps.filter((_, j) => j !== i) });
    row.append(exe, when, del);
    box.append(row);
  });
}
function addPerfApp(exe, when = 'running') {
  exe = String(exe ?? '').trim().split(/[\\/]/).pop().toLowerCase();
  if (!exe) return;
  if (!exe.includes('.') && navigator.platform.startsWith('Win')) exe += '.exe';
  const c = perfCfg();
  if (c.apps.some(a => a.exe === exe)) return status(t('{app} est déjà dans la liste.', { app: exe }));
  setPerf({ apps: [...c.apps, { exe, when }] });
  $('perfAppName').value = '';
}
$('perfOn').onchange = e => setPerf({ enabled: e.target.checked });
for (const [id, k] of [['perfFullscreen', 'fullscreen'], ['perfCovered', 'covered'], ['perfLocked', 'locked'], ['perfBattery', 'battery'], ['perfGpu', 'gpu']]) $(id).onchange = e => setPerf({ [k]: e.target.checked });
$('perfGpuThreshold').addEventListener('input', e => { e.target.nextElementSibling.textContent = `${e.target.value} %`; });
$('perfGpuThreshold').addEventListener('change', e => setPerf({ gpuThreshold: Number(e.target.value) }));
$('perfAction').onchange = e => setPerf({ action: e.target.value });
$('perfAppAdd').onclick = () => addPerfApp($('perfAppName').value);
$('perfAppName').onkeydown = e => { if (e.key === 'Enter') addPerfApp($('perfAppName').value); };
$('perfAppPick').onclick = async () => { const exe = await api.perfPickApp().catch(e => status(e.message, true)); if (exe) addPerfApp(exe); };

// Live state, once per second while the window is visible.
async function refreshPerf() {
  if (document.hidden || !state || !perfCfg().enabled) return;
  const s = await api.perfStatus().catch(() => null);
  if (!s) return;
  const now = $('perfNow');
  now.classList.toggle('paused', !!s.paused);
  now.textContent = s.paused
    ? t('⏸ En pause : {reason}', { reason: PERF_REASON[s.reason]?.(s.detail) ?? s.reason }) + (s.action === 'slow' ? ` ${t('(ralenti)')}` : '')
    : t('● Animation active');
  const info = $('perfGpuInfo');
  info.replaceChildren();
  if (!s.gpu) return;
  if (!s.gpu.available) { info.textContent = s.gpu.error ? t('Mesure GPU indisponible sur ce PC ({error}). Les autres règles restent actives.', { error: s.gpu.error }) : t('Mesure GPU en cours…'); return; }
  info.append(t('Autres programmes : {load} % du GPU. Reprise sous {resume} % pendant 15 s.', { load: s.gpu.load, resume: s.gpu.resume }));
  const known = new Set(perfCfg().apps.map(a => a.exe));
  if (s.gpu.top.length) info.append(document.createElement('br'));
  for (const p of s.gpu.top) {
    const chip = document.createElement('span');
    chip.className = 'perf-top';
    const name = document.createElement('span');
    name.translate = false;
    name.textContent = `${p.exe} ${p.value} %`;
    chip.append(name);
    if ((p.exe.endsWith('.exe') || !navigator.platform.startsWith('Win')) && !known.has(p.exe)) {
      const add = document.createElement('button');
      add.textContent = '+'; add.title = t('Mettre en pause quand cette application utilise le GPU');
      add.onclick = () => addPerfApp(p.exe, 'gpu');
      chip.append(add);
    }
    info.append(chip);
  }
}
setInterval(refreshPerf, 1000);
api.on('state', () => renderPerf());
renderPerf();
refreshPerf();


// ---- Navigation between pages ----
const PAGES = [...document.querySelectorAll('.page')].filter(p => PREVIEW || !p.hasAttribute('data-preview')).map(p => p.dataset.page);
const shown = new Set();
function showPage(page) {
  if (!PAGES.includes(page)) page = PAGES[0];
  for (const p of document.querySelectorAll('.page')) p.classList.toggle('on', p.dataset.page === page);
  for (const b of document.querySelectorAll('.nav-item')) b.classList.toggle('on', b.dataset.page === page);
  $('content').scrollTop = 0;
  try { localStorage.setItem('settings.page', page); } catch { /* storage unavailable */ }
  if (page === 'streaming') showStreaming();
  if (page === 'pod') loadPod(state.device);
  if (page === 'integrations' && !shown.has(page)) loadIntegrations(state.device);
  if (page === 'connexion') loadPods();
  shown.add(page);
}
for (const b of document.querySelectorAll('.nav-item')) b.onclick = () => showPage(b.dataset.page);
api.on('settings:page', showPage);
window.addEventListener('settings:status', e => status(e.detail.text, e.detail.err));
window.addEventListener('settings:reload-integrations', () => loadIntegrations(state.device));
// Tools redeclared to the Pod: the list updates without flickering.
window.codie.on('tools:changed', () => { if (shown.has('integrations')) loadIntegrations(state.device, { quiet: true }); });

// ---- Paired Pods ----
async function loadPods() {
  const box = $('podsList');
  let pods = [];
  try { pods = await api.listPods(); } catch (e) { status(e.message, true); }
  box.replaceChildren(...pods.map(p => {
    const li = document.createElement('li');
    if (p.active) li.className = 'active';
    const ico = document.createElement('div');
    ico.className = 'pod-ico'; ico.textContent = '◉';
    const info = document.createElement('div');
    info.className = 'info';
    info.innerHTML = '<div class="name"></div><div class="muted state"></div>';
    info.querySelector('.name').textContent = p.label;
    info.querySelector('.name').translate = false;
    if (p.active) info.querySelector('.name').insertAdjacentHTML('beforeend', `<span class="tag">${t('actif')}</span>`);
    info.querySelector('.state').textContent = `${p.host}:${p.port ?? 8081}`;
    li.append(ico, info);
    if (!p.active) {
      const use = document.createElement('button');
      use.textContent = t('Utiliser');
      use.onclick = async () => { try { await api.activatePod(p.deviceId); reloadPod(); shown.delete('integrations'); status(t('{name} est maintenant le Pod actif.', { name: p.label })); loadPods(); loadModels(); } catch (e) { status(e.message, true); } };
      li.append(use);
    }
    const ren = document.createElement('button');
    ren.className = 'ghost'; ren.textContent = t('Renommer');
    ren.onclick = async () => {
      const name = prompt(t('Nom de ce Pod :'), p.label);
      if (name == null) return;
      try { await api.renamePod(p.deviceId, name); loadPods(); } catch (e) { status(e.message, true); }
    };
    const del = document.createElement('button');
    del.className = 'ghost'; del.textContent = t('Oublier');
    del.onclick = async () => {
      if (!confirm(t('Oublier « {name} » ? Il faudra l’appairer de nouveau pour l’utiliser.', { name: p.label }))) return;
      try { await api.forgetPod(p.deviceId); reloadPod(); status(t('{name} oublié.', { name: p.label })); loadPods(); } catch (e) { status(e.message, true); }
    };
    li.append(ren, del);
    return li;
  }));
  if (!pods.length) box.innerHTML = `<li class="muted">${t('Aucun Pod appairé.')}</li>`;
}

// ---- General ----
api.appInfo().then(i => {
  const box = $('aboutInfo');
  box.replaceChildren(...[['Version', i.version], ['Electron', i.electron], ['Données', i.home]].flatMap(([k, v]) => {
    const dt = document.createElement('dt'); dt.textContent = t(k);
    const dd = document.createElement('dd'); dd.textContent = v;
    return [dt, dd];
  }));
}).catch(() => {});
$('newsBtn').onclick = () => api.openNews();
$('openFolder').onclick = () => api.openAppFolder();

// ---- Updates ----
let update = null;
function renderUpdate(s) {
  update = s;
  const v = { v: s.version };
  const ready = ['available', 'ready'].includes(s.state);
  $('updateBtn').textContent = ready ? t('Installer la version {v} et redémarrer', v) : t('Rechercher une mise à jour');
  $('updateBtn').disabled = !s.supported || ['checking', 'downloading'].includes(s.state);
  $('updateState').textContent = !s.supported ? t('Disponible seulement dans l’application installée.')
    : s.state === 'checking' ? t('Recherche…')
    : s.state === 'downloading' ? t('Téléchargement de la version {v}…', v)
    : s.state === 'error' ? t('Vérification impossible : {e}', { e: s.error })
    : s.state === 'none' ? t('Codie Wallpaper est à jour.')
    : !ready && s.lastCheck ? t('Dernière vérification : {d}', { d: new Date(s.lastCheck).toLocaleString() }) : '';
}
$('updateBtn').onclick = () => (['available', 'ready'].includes(update?.state) ? api.updateInstall() : api.updateCheck()).catch(e => status(e.message, true));
api.on('updates', renderUpdate);
api.updateStatus().then(renderUpdate).catch(() => {});

// Start page: ?page=…, otherwise the last one opened (Connection if no Pod).
const wanted = new URLSearchParams(location.search).get('page');
let last = null;
try { last = localStorage.getItem('settings.page'); } catch { /* none */ }
await initStreaming(state.settings).catch(e => status(e.message, true));
api.on('state', s => updateStreamingSettings(s.settings));
showPage(wanted || (!state.device.paired ? 'connexion' : last) || 'connexion');
