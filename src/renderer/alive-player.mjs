// Joue le diagramme du mode Vivant sur un modèle : le Director choisit, le
// PosePlayer enchaîne. Commun au studio, au fond d'écran, à l'aperçu des scènes
// et à la page OBS.
import { Director, loopsOf, nodeOf } from '../shared/alive.mjs';
import { PosePlayer, autoMove, layerTake, reverseTake } from './takes.mjs';

export class AlivePlayer {
  // onStep() : l'étape affichée a changé ; onError(erreur) : animation illisible.
  constructor(store, alive, { onStep = () => {}, onError = () => {} } = {}) {
    this.store = store; this.onStep = onStep; this.onError = onError;
    this.director = new Director(alive);
    this.player = null; this.token = 0;
    this.broken = new Set();
  }
  get resting() { const s = this.director.step; return !s || s.type === 'rest'; }
  loop(id) { const n = nodeOf(this.director.alive, id); return n?.kind === 'loop' ? n : null; }
  keyOf(l) { return JSON.stringify([l.id, l.pose]); }

  // Reprend au début d'une boucle, à partir de la pose affichée (null : sans fondu).
  start(rig, { loop = null, pose = null } = {}) {
    this.rig = rig;
    this.player = new PosePlayer(rig);
    this.player.pose = pose;
    return this.apply(this.director.begin(this.loop(loop)?.id ?? this.director.alive.start));
  }
  // Diagramme modifié : la boucle affichée ne repart que si son animation a changé.
  setAlive(alive) {
    const before = this.restKey;
    this.director.setAlive(alive);
    if (this.player && this.resting && before !== this.keyOf(this.director.current)) this.apply(this.director.rest());
  }

  // Les fichiers se chargent en arrière-plan : la pose continue pendant ce temps.
  async apply(step) {
    if (!step || !this.player) return;
    const token = ++this.token, { store, rig, player } = this;
    try {
      let take, opts = { blend: player.take ? player.tail || 0.3 : 0.5 };
      if (step.type === 'move') {
        const to = await this.#stance(this.loop(step.to));
        if (token !== this.token) return;
        const prev = player.take, pose = player.pose ?? to.poseAt(0);
        // Une animation qui finit déjà dans la pose d'arrivée, ou qui laisse une
        // sortie libre, n'a pas besoin d'un passage de plus.
        if (step.settle && (this.near(pose, to.poseAt(0)) || (this.travelled && prev?.leadOut > 0))) { this.travelled = false; return this.apply(this.director.finished()); }
        take = autoMove(rig, { poseAt: () => pose }, to, step.duration); opts.blend = 0.3;
      } else {
        const l = this.loop(step.loop), base = await this.#stance(l);
        if (step.type === 'rest') {
          take = base; opts.loop = true; this.restKey = this.keyOf(l);
          // Animation vue seule qui finit ailleurs (à genoux) : le temps de se relever.
          if (player.pose && !this.near(player.pose, base.poseAt(0))) opts.blend = Math.max(opts.blend, 1);
        }
        else { take = await store.load(step.id); if (step.reversed) take = reverseTake(take); take = layerTake(take, base, { upper: step.upper }); }
      }
      if (token !== this.token) return;
      this.travelled = !!step.travel;
      player.play(take, opts);
    } catch (e) {
      if (step.id) this.broken.add(step.id);
      if (token !== this.token) return;
      this.onError(e);
      if (step.type !== 'rest') this.apply(this.director.finished());
    }
    this.onStep();
  }
  // Pose d'une boucle ; debout si son animation a disparu.
  #stance(l) {
    return this.store.stance(l).catch(e => { if (!this.broken.has(l.pose.id)) { this.broken.add(l.pose.id); this.onError(e); } return this.store.load('pose:stand'); });
  }
  near(a, b) {
    if (Math.hypot(...a.fk.hp.map((v, i) => v - b.fk.hp[i])) > 0.06) return false;
    return ['UpperLeg', 'LowerLeg'].every(k => ['left', 'right'].every(s => { const p = a.fk.r[s + k], q = b.fk.r[s + k]; return !p || !q || 2 * Math.acos(Math.min(1, Math.abs(p.reduce((n, v, i) => n + v * q[i], 0)))) < 0.4; }));
  }
  // Avance et renvoie la pose. idle : temps compté pour la vie spontanée (vivacité).
  tick(dt, idle = dt) {
    if (!this.player?.take) return null;
    if (this.player.update(dt)) this.apply(this.director.finished());
    else { const s = this.director.tick(idle); if (s) this.apply(s); }
    return this.player.pose;
  }
  // Réaction : émotion, salut ou parole. polite : seulement si elle ne fait rien.
  react(port, { polite = false } = {}) {
    if (polite && !this.resting) return null;
    const s = this.director.emotion(port);
    if (s) this.apply(s);
    return s;
  }
  goTo(id) { const s = this.director.goTo(id); if (s) this.apply(s); }
  preview(id, upper = false) { return this.apply(this.director.preview(id, upper)); }

  // Hauteur de la tête dans chaque boucle (m), pour savoir si elle reste à l'écran.
  async heads() {
    const out = new Map();
    for (const l of loopsOf(this.director.alive)) {
      try { const p = this.rig.world((await this.store.stance(l)).poseAt(0).fk).pos; if (p.head) out.set(l.id, p.head.y); } catch { /* illisible */ }
    }
    return out;
  }
}
