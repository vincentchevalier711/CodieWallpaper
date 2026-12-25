// Prises prêtes à jouer, lues une fois puis gardées tant que le fichier et le
// modèle ne changent pas. Identifiants : voir shared/alive.mjs.
import { loadExternalClip } from '../renderer/motion.mjs';
import { clipTake, poseTake, stillTake, variantTake } from '../renderer/takes.mjs';
import { EXPRESSIONS } from './anim.mjs';

export class TakeStore {
  constructor({ model, read }) { this.model = model; this.read = read; this.cache = new Map(); this.items = []; this.builtin = []; }
  setLibrary({ items, builtin }) { this.items = items; this.builtin = builtin; }
  clear() { this.cache.clear(); } // autre modèle : autres proportions
  label(id) {
    const [kind, ...rest] = String(id).split(':'), key = rest.join(':');
    const it = (kind === 'lib' ? this.items : this.builtin).find(a => a.id === key);
    return it?.label ?? null;
  }
  // Renvoie une promesse ; les erreurs (fichier retiré, illisible) sont rejetées.
  load(id) {
    const [kind, ...rest] = String(id).split(':'), key = rest.join(':');
    const file = kind === 'lib' ? this.items.find(a => a.id === key) : null;
    if (kind === 'lib' && !file) return Promise.reject(new Error(`animation absente de la bibliothèque : ${key}`));
    const at = `${id}@${file?.stamp ?? ''}`;
    if (!this.cache.has(at)) this.cache.set(at, this.#make(kind, key, file).catch(e => { this.cache.delete(at); throw e; }));
    return this.cache.get(at);
  }
  async #make(kind, key, file) {
    const { vrm, rig } = this.model();
    if (kind === 'pose') return poseTake(key, rig);
    if (kind === 'builtin') return variantTake(key, rig);
    const clip = await loadExternalClip(file.file, await this.read(file.file), vrm);
    return clipTake(clip, vrm, rig, EXPRESSIONS);
  }
  // Pose de base : l'animation en boucle, ou une de ses images figée qui respire.
  async stance(s) {
    const k = await this.load(s.pose.id);
    if (s.pose.at === null) return k.duration < 0.1 ? stillTake(k.poseAt(0), this.model().rig) : k;
    const at = `still:${s.pose.id}@${s.pose.at}`;
    if (this.cache.get(at)?.source !== k) this.cache.set(at, stillTake(k.poseAt(Math.min(s.pose.at, k.duration)), this.model().rig, { source: k }));
    return this.cache.get(at);
  }
}
