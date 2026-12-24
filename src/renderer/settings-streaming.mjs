// Réglages › Streaming : écran commenté, chat Twitch, sous-titres et personnage
// pour OBS. (Auparavant dans le panneau de la discussion.)
import { t } from './i18n.mjs';

const $ = id => document.getElementById(id);
const api = window.codie;

let shareCfg = {};
let obsSettings = {};
let shareStatus = { enabled: false };
let defaults = null;
let sourcesLoaded = false;
const TW_TEXT = { connecting: 'connexion…', reconnecting: 'reconnexion…', connected: 'connecté', error: 'erreur', off: '' };
const SHARE_TEXT = { watching: 'En direct', waiting: 'En direct : en attente que tu aies fini de parler', commenting: 'Réagit…' };

function saveShare(patch) {
  shareCfg = { ...shareCfg, ...patch };
  return api.setSettings({ screenShare: shareCfg });
}
const tw = () => shareCfg.twitch ?? {};
const saveTw = patch => saveShare({ twitch: { ...tw(), ...patch } });

function sections() {
  $('shareScreenOn').closest('.sect').classList.toggle('off', shareCfg.watchScreen === false);
  $('twOn').closest('.sect').classList.toggle('off', !tw().enabled);
  $('ovOn').closest('.sect').classList.toggle('off', !shareCfg.overlay?.enabled);
  $('obsOn').closest('.sect').classList.toggle('off', !obsCfg().enabled);
}

function renderShare() {
  const on = !!shareStatus.enabled;
  const tws = shareStatus.twitch ?? {};
  $('shareStartBtn').textContent = on ? t('Arrêter') : t('Démarrer');
  const st = $('twState');
  st.textContent = on ? (tws.state === 'error' ? tws.error : t(TW_TEXT[tws.state] ?? '')) : '';
  st.className = `tw-state ${tws.state === 'connected' ? 'ok' : tws.state === 'error' ? 'err' : ''}`;
  $('streamStatus').classList.toggle('on', on);
  const parts = [shareStatus.watchScreen !== false && t('écran'), tws.state === 'connected' && t('chat de {channel}', { channel: tws.channel })].filter(Boolean);
  $('streamText').textContent = !on ? (shareStatus.error ? t('Mode streaming : {error}', { error: shareStatus.error }) : t('Arrêté'))
    : `${t(SHARE_TEXT[shareStatus.state] ?? SHARE_TEXT.watching)}${parts.length ? ` · ${parts.join(' + ')}` : ''}`;
}

async function refreshOverlay() {
  const r = await api.overlaySync().catch(e => ({ error: e.message }));
  $('ovUrl').textContent = r.url ?? (r.error ? t('Indisponible : {error}', { error: r.error }) : '…');
  $('obsUrl').textContent = r.characterUrl ?? (r.error ? t('Indisponible : {error}', { error: r.error }) : '…');
}

// Personnage pour OBS : réglages hors du mode streaming (settings.obsCharacter).
const OBS_SLIDERS = { obsX: 'x', obsY: 'y', obsZoom: 'zoom', obsRot: 'rotation' };
const obsCfg = () => ({ enabled: false, x: 0, y: 0, zoom: 1, rotation: 0, voice: false, ...obsSettings });
const saveObs = patch => api.setSettings({ obsCharacter: { ...obsCfg(), ...patch } });
function renderObs() {
  const c = obsCfg();
  $('obsOn').checked = !!c.enabled;
  $('obsVoice').checked = !!c.voice;
  for (const [id, k] of Object.entries(OBS_SLIDERS)) if (document.activeElement !== $(id)) $(id).value = c[k];
}

api.screenPortal?.().then(on => { $('sharePick').hidden = $('gaPickRow').hidden = !on; }).catch(() => {});
$('sharePick').onclick = () => api.screenRepick('share').catch(() => {}).then(loadSources);
$('gaPick').onclick = () => api.screenRepick('game').catch(() => {});

async function loadSources() {
  const box = $('sources');
  sourcesLoaded = true;
  box.innerHTML = `<div class="loading">${t('Recherche des écrans et des fenêtres…')}</div>`;
  try {
    const list = await api.screenSources();
    box.replaceChildren(...list.map(s => {
      const b = document.createElement('button');
      b.className = 'source' + (s.id === shareCfg.sourceId ? ' sel' : '');
      b.title = s.name;
      b.innerHTML = '<img alt=""><span></span>';
      b.querySelector('img').src = s.thumb;
      b.querySelector('span').textContent = s.kind === 'screen' ? `🖥 ${s.name}` : s.name;
      b.onclick = () => { saveShare({ sourceId: s.id }); box.querySelectorAll('.source').forEach(x => x.classList.toggle('sel', x === b)); };
      return b;
    }));
    if (!shareCfg.sourceId && list[0]) { saveShare({ sourceId: list[0].id }); box.firstChild.classList.add('sel'); }
  } catch (e) { box.innerHTML = ''; box.append(Object.assign(document.createElement('div'), { className: 'loading', textContent: t('Impossible de lister les sources : {error}', { error: e.message }) })); }
}

function fill() {
  const c = tw();
  $('shareScreenOn').checked = shareCfg.watchScreen !== false;
  $('shareInterval').value = String(shareCfg.interval ?? 25);
  $('shareSensitivity').value = String(shareCfg.sensitivity ?? 8);
  $('shareKeep').checked = !!shareCfg.keepHistory;
  $('sharePrompt').value = shareCfg.prompt || defaults.prompt;
  $('twOn').checked = !!c.enabled;
  $('twChannel').value = c.channel ?? '';
  $('twCooldown').value = String(c.cooldown ?? 20);
  $('twRole').value = c.minRole ?? 'all';
  $('twMentions').checked = !!c.onlyMentions;
  $('twEvents').checked = c.events !== false;
  $('twAttach').checked = c.attachScreen !== false;
  $('twCommands').checked = c.ignoreCommands !== false;
  $('twNick').value = c.nicknames ?? '';
  $('twBlock').value = (c.blockWords ?? '').split(',').map(x => x.trim()).filter(Boolean).join('\n');
  $('twBots').value = c.ignoreUsers ?? defaults.bots;
  $('twPrompt').value = c.prompt || defaults.twitchPrompt;
  $('ovOn').checked = !!shareCfg.overlay?.enabled;
  renderObs();
  sections();
}

// Appelé par control.mjs quand la page Streaming s'affiche (les vignettes des
// fenêtres ne sont calculées qu'à ce moment-là).
export function showStreaming() {
  if (shareCfg.watchScreen !== false && !sourcesLoaded) loadSources();
  if (shareCfg.overlay?.enabled || obsCfg().enabled) refreshOverlay();
}

export async function initStreaming(settings) {
  shareCfg = settings.screenShare ?? {};
  obsSettings = settings.obsCharacter ?? {};
  defaults = await api.screenDefaults();
  shareStatus = await api.screenStatus().catch(() => ({ enabled: false }));
  fill();
  renderShare();
}
export function updateStreamingSettings(settings) {
  obsSettings = settings.obsCharacter ?? {};
  renderObs();
}

$('shareScreenOn').onchange = e => { saveShare({ watchScreen: e.target.checked }); sections(); if (e.target.checked) loadSources(); };
$('shareInterval').onchange = e => saveShare({ interval: Number(e.target.value) });
$('shareSensitivity').onchange = e => saveShare({ sensitivity: Number(e.target.value) });
$('shareKeep').onchange = e => saveShare({ keepHistory: e.target.checked });
$('sharePrompt').onchange = e => saveShare({ prompt: e.target.value.trim() === defaults.prompt ? '' : e.target.value.trim() });
$('twOn').onchange = e => { saveTw({ enabled: e.target.checked }); sections(); if (e.target.checked && !$('twChannel').value) $('twChannel').focus(); };
$('twChannel').onchange = e => {
  const v = e.target.value.trim().replace(/^#/, '').replace(/^https?:\/\/(www\.)?twitch\.tv\//i, '').split(/[/?#]/)[0].toLowerCase();
  e.target.value = v;
  saveTw({ channel: v });
};
$('twCooldown').onchange = e => saveTw({ cooldown: Number(e.target.value) });
$('twRole').onchange = e => saveTw({ minRole: e.target.value });
$('twMentions').onchange = e => saveTw({ onlyMentions: e.target.checked });
$('twEvents').onchange = e => saveTw({ events: e.target.checked });
$('twAttach').onchange = e => saveTw({ attachScreen: e.target.checked });
$('twCommands').onchange = e => saveTw({ ignoreCommands: e.target.checked });
$('twNick').onchange = e => saveTw({ nicknames: e.target.value.trim() });
$('twBlock').onchange = e => saveTw({ blockWords: e.target.value.split(/\n|,/).map(x => x.trim()).filter(Boolean).join(', ') });
$('twBots').onchange = e => saveTw({ ignoreUsers: e.target.value.trim() });
$('twPrompt').onchange = e => saveTw({ prompt: e.target.value.trim() === defaults.twitchPrompt ? '' : e.target.value.trim() });
$('ovOn').onchange = async e => {
  await saveShare({ overlay: { ...(shareCfg.overlay ?? {}), enabled: e.target.checked } });
  sections();
  refreshOverlay();
};
const copier = (btn, code) => () => { navigator.clipboard.writeText($(code).textContent); $(btn).textContent = t('Copié'); setTimeout(() => { $(btn).textContent = t('Copier'); }, 1500); };
$('ovCopy').onclick = copier('ovCopy', 'ovUrl');
$('obsCopy').onclick = copier('obsCopy', 'obsUrl');
for (const [id, k] of Object.entries(OBS_SLIDERS)) $(id).addEventListener('input', e => saveObs({ [k]: Number(e.target.value) }));
$('obsVoice').onchange = e => saveObs({ voice: e.target.checked });
$('obsOn').onchange = async e => {
  await saveObs({ enabled: e.target.checked });
  obsSettings = { ...obsCfg(), enabled: e.target.checked };
  sections();
  refreshOverlay();
};

$('shareStartBtn').onclick = async () => {
  if (!shareStatus.enabled && tw().enabled && !tw().channel) { $('twChannel').focus(); return; }
  shareStatus = await api.screenToggle(!shareStatus.enabled).catch(e => ({ ...shareStatus, enabled: false, error: e.message }));
  renderShare();
};
$('shareTestBtn').onclick = () => api.screenNow().catch(e => { shareStatus = { ...shareStatus, error: e.message }; renderShare(); });
api.on('screen:status', s => { shareStatus = s; renderShare(); });

// Aperçu du chat en direct (grisé : filtré).
api.on('twitch:message', m => {
  const feed = $('twFeed');
  feed.hidden = false;
  const line = document.createElement('div');
  line.dataset.login = m.login;
  if (!m.kept) { line.className = 'skip'; line.title = t('Ignoré (filtre)'); }
  const b = document.createElement('b');
  b.textContent = m.kind === 'event' ? '⭐ ' : `${m.user} `;
  if (m.color) b.style.color = m.color;
  line.append(b, m.text);
  feed.append(line);
  while (feed.children.length > 60) feed.firstChild.remove();
  feed.scrollTop = feed.scrollHeight;
});
api.on('twitch:purge', ({ login }) => $('twFeed').querySelectorAll(`[data-login="${CSS.escape(login)}"]`).forEach(n => { n.className = 'skip'; }));
