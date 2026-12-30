// Plays the diagram of the Alive mode on a model: the Director chooses, the
// PosePlayer chains. Shared by the studio, the wallpaper, the scene preview and the
// OBS page.
import { Director, loopsOf, nodeOf } from '../shared/alive.mjs';
import { PosePlayer, autoMove, layerTake, reverseTake } from './takes.mjs';

export class AlivePlayer {
  // onStep(): the displayed step changed; onError(error): unreadable animation.
  constructor(store, alive, { onStep = () => {}, onError = () => {} } = {}) {
    this.store = store; this.onStep = onStep; this.onError = onError;
    this.director = new Director(alive);
    this.player = null; this.token = 0;
    this.broken = new Set();
  }
  get resting() { const s = this.director.step; return !s || s.type === 'rest'; }
  get props() { return this.player?.props ?? []; } // objects held at this moment
  loop(id) { const n = nodeOf(this.director.alive, id); return n?.kind === 'loop' ? n : null; }
  keyOf(l) { return JSON.stringify([l.id, l.pose]); }

  // Restarts at the beginning of a loop, from the displayed pose (null: without blending).
  start(rig, { loop = null, pose = null } = {}) {
    this.rig = rig;
    this.player = new PosePlayer(rig);
    this.player.pose = pose;
    return this.apply(this.director.begin(this.loop(loop)?.id ?? this.director.alive.start));
  }
  // Diagram changed: the displayed loop only restarts if its animation changed.
  setAlive(alive) {
    const before = this.restKey;
    this.director.setAlive(alive);
    if (this.player && this.resting && before !== this.keyOf(this.director.current)) this.apply(this.director.rest());
  }

  // Files load in the background: the pose continues meanwhile.
  async apply(step) {
    if (!step || !this.player) return;
    const token = ++this.token, { store, rig, player } = this;
    try {
      let take, opts = { blend: player.take ? player.tail || 0.3 : 0.5 };
      if (step.type === 'move') {
        const to = await this.#stance(this.loop(step.to));
        if (token !== this.token) return;
        const prev = player.take, pose = player.pose ?? to.poseAt(0);
        // An animation that already ends in the arrival pose, or that leaves a free
        // output, does not need one more transition.
        if (step.settle && (this.near(pose, to.poseAt(0)) || (this.travelled && prev?.leadOut > 0))) { this.travelled = false; return this.apply(this.director.finished()); }
        take = autoMove(rig, { poseAt: () => pose }, to, step.duration); opts.blend = 0.3;
      } else {
        const l = this.loop(step.loop), base = await this.#stance(l);
        if (step.type === 'rest') {
          take = base; opts.loop = true; this.restKey = this.keyOf(l);
          // Animation seen on its own that ends elsewhere (on her knees): time to get up.
          if (player.pose && !this.near(player.pose, base.poseAt(0))) opts.blend = Math.max(opts.blend, 1);
        }
        else { take = await store.load(step.id); if (step.reversed) take = reverseTake(take); take = layerTake(take, base, { upper: step.upper, rig }); }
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
  // Pose of a loop; standing if its animation disappeared.
  #stance(l) {
    return this.store.stance(l).catch(e => { if (!this.broken.has(l.pose.id)) { this.broken.add(l.pose.id); this.onError(e); } return this.store.load('pose:stand'); });
  }
  near(a, b) {
    if (Math.hypot(...a.fk.hp.map((v, i) => v - b.fk.hp[i])) > 0.06) return false;
    return ['UpperLeg', 'LowerLeg'].every(k => ['left', 'right'].every(s => { const p = a.fk.r[s + k], q = b.fk.r[s + k]; return !p || !q || 2 * Math.acos(Math.min(1, Math.abs(p.reduce((n, v, i) => n + v * q[i], 0)))) < 0.4; }));
  }
  // Advances and returns the pose. idle: time counted for spontaneous life (liveliness).
  tick(dt, idle = dt) {
    if (!this.player?.take) return null;
    if (this.player.update(dt)) this.apply(this.director.finished());
    else { const s = this.director.tick(idle); if (s) this.apply(s); }
    return this.player.pose;
  }
  // Reaction: emotion, greeting or speech. polite: only if she is doing nothing.
  react(port, { polite = false } = {}) {
    if (polite && !this.resting) return null;
    const s = this.director.emotion(port);
    if (s) this.apply(s);
    return s;
  }
  goTo(id) { const s = this.director.goTo(id); if (s) this.apply(s); }
  preview(id, upper = false) { return this.apply(this.director.preview(id, upper)); }

  // Height of the head in each loop (m), to know whether it stays on screen.
  async heads() {
    const out = new Map();
    for (const l of loopsOf(this.director.alive)) {
      try { const p = this.rig.world((await this.store.stance(l)).poseAt(0).fk).pos; if (p.head) out.set(l.id, p.head.y); } catch { /* unreadable */ }
    }
    return out;
  }
}
