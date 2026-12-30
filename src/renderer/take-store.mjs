// Takes ready to play, read once then kept as long as the file and the model do not
// change. Identifiers: see shared/alive.mjs.
import { loadExternalClip } from './motion.mjs';
import { clipTake, poseTake, stillTake, variantTake } from './takes.mjs';
import { propsAt } from './props.mjs';
import { INCLUDED, includedBytes } from './included.mjs';
import { EXPRESSIONS } from '../studio/anim.mjs';
import { t } from './i18n.mjs';

export class TakeStore {
  // clip(id): library clip already loaded for this model, if there is one.
  constructor({ model, read, clip = () => null }) { this.model = model; this.read = read; this.clip = clip; this.cache = new Map(); this.items = []; this.builtin = []; }
  setLibrary({ items, builtin }) { this.items = items; this.builtin = builtin; }
  // Library sorted for the lists: [title, animations]; own ones first, then one group per
  // pack, or several when the pack sorts its animations (joy, rests…).
  groups() {
    const own = t('Mes animations'), out = new Map([[own, []]]);
    for (const a of this.items) {
      const g = !a.packName ? own : a.group ? `${a.packName} · ${a.group}` : a.packName;
      if (!out.has(g)) out.set(g, []);
      out.get(g).push(a);
    }
    return [...out].filter(([, list]) => list.length);
  }
  clear() { this.cache.clear(); } // other model: other proportions
  label(id) {
    const [kind, ...rest] = String(id).split(':'), key = rest.join(':');
    const it = (kind === 'lib' ? this.items : this.builtin).find(a => a.id === key);
    return it?.label ?? null;
  }
  // Returns a promise; errors (file removed, unreadable) are rejected.
  load(id) {
    const [kind, ...rest] = String(id).split(':'), key = rest.join(':');
    const file = kind === 'lib' ? this.items.find(a => a.id === key) : null;
    if (kind === 'lib' && !file) return Promise.reject(new Error(t('animation absente de la bibliothèque : {name}', { name: key })));
    const at = `${id}@${file?.stamp ?? ''}`;
    if (!this.cache.has(at)) this.cache.set(at, this.#make(kind, key, file).catch(e => { this.cache.delete(at); throw e; }));
    return this.cache.get(at);
  }
  async #make(kind, key, file) {
    const { vrm, rig } = this.model();
    if (kind === 'pose') return poseTake(key, rig);
    if (kind === 'builtin' && !Object.hasOwn(INCLUDED, key)) return variantTake(key, rig);
    const clip = kind === 'builtin' ? await loadExternalClip(`${key}.vrma`, includedBytes(key), vrm)
      : this.clip(key) ?? await loadExternalClip(file.file, await this.read(file.file), vrm);
    if (this.model().vrm !== vrm) throw new Error('modèle changé pendant le chargement');
    return clipTake(clip, vrm, rig, EXPRESSIONS);
  }
  // Base pose: the looping animation, or one of its frames frozen and breathing.
  async stance(s) {
    const k = await this.load(s.pose.id);
    if (s.pose.at === null) return k.duration < 0.1 ? stillTake(k.poseAt(0), this.model().rig) : k;
    const at = `still:${s.pose.id}@${s.pose.at}`;
    if (this.cache.get(at)?.source !== k) this.cache.set(at, stillTake(k.poseAt(Math.min(s.pose.at, k.duration)), this.model().rig, { source: k, props: propsAt(k.props, Math.min(s.pose.at, k.duration)).map(p => ({ ...p, from: 0, to: Infinity })) }));
    return this.cache.get(at);
  }
}
