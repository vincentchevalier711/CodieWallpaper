// What's new after an update: texts in src/shared/whats-new.mjs.
import { t } from './i18n.mjs';

const $ = id => document.getElementById(id);
const api = window.codie;
api.windowEnv().then(env => { if (!env.mica) document.body.classList.add('solid'); });

const el = (tag, props = {}, ...children) => { const n = Object.assign(document.createElement(tag), props); n.append(...children); return n; };

function item({ icon, title, text, packs, action }, covers) {
  const box = el('section', { className: 'item' }, el('span', { className: 'icon', textContent: icon, ariaHidden: 'true' }), el('h3', { textContent: t(title) }), el('p', { textContent: t(text) }));
  if (packs && covers.length) box.append(el('div', { className: 'packs' }, ...covers.map(c => el('figure', { translate: false }, el('img', { src: c.image, alt: '' }), el('figcaption', { textContent: c.name })))));
  if (action) {
    const b = el('button', { className: `act ${action.studio ? 'ghost' : 'primary'}`, textContent: t(action.label) });
    b.onclick = async () => { await (action.studio ? api.openStudio() : api.openSettings(action.settings)); window.close(); };
    box.append(b);
  }
  return box;
}

const { version, news, covers } = await api.news();
$('version').textContent = t('Codie Wallpaper {v}', { v: version });
$('news').replaceChildren(...news.flatMap(n => [
  ...(news.length > 1 ? [el('h2', { className: 'release', textContent: t('Version {v}', { v: n.version }) })] : []),
  ...n.items.map(i => item(i, covers)),
]));
$('notesBtn').onclick = () => api.openExternal(`https://github.com/vincentchevalier711/CodieWallpaper/releases/tag/v${version}`);
$('closeBtn').onclick = () => window.close();
$('closeBtn').focus();
