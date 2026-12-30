// Body of the character: the Alive mode (AlivePlayer) when nothing is imposed on
// it, otherwise the scene pose engine (Motion). Goes from one to the other with a
// blend, or sharply on scene change.
import { BLEND } from './motion.mjs';
import { restore, snapshot } from './takes.mjs';

export class Body {
  constructor(vrm, rig, motion, live) {
    Object.assign(this, { vrm, rig, motion, live });
    this.alive = false;  // the Alive mode holds the body
    this.mixer = null;   // what the scene engine had left on the skeleton
    this.from = null;    // pose being left, during the blend towards a scene pose
    this.cut = false;    // next transition without blending
  }
  get wanted() { return !this.motion.fixed && !this.motion.hold && !!this.live; }

  // Objects held at this moment.
  get props() { return this.alive ? this.live.props : this.motion.props(); }

  // Advances the body. Returns the expressions of the Alive mode, or null if Motion is playing.
  update(dt, idle = dt) {
    if (this.wanted !== this.alive) this.#swap();
    if (this.alive) {
      const pose = this.live.tick(dt, idle);
      if (pose) { this.rig.applyToVRM(this.vrm, pose.fk, pose.fingers); return pose.expr ?? {}; }
      return {}; // first loading: the displayed pose stays
    }
    if (!this.from) { this.motion.update(dt); return null; }
    restore(this.mixer);
    this.motion.update(dt);
    this.mixer = snapshot(this.vrm);
    this.t += dt;
    const x = Math.min(1, this.t / BLEND), w = x * x * (3 - 2 * x);
    if (x >= 1) { this.from = null; return null; }
    this.mixer.bones.forEach(({ n, q, p }, i) => { const f = this.from.bones[i]; n.quaternion.copy(f.q).slerp(q, w); n.position.copy(f.p).lerp(p, w); });
    return null;
  }
  #swap() {
    const cut = this.cut;
    this.cut = false;
    this.alive = !this.alive;
    if (this.alive) {
      const pose = this.rig.readFromVRM(this.vrm);
      if (!this.from) this.mixer = snapshot(this.vrm);
      this.from = null;
      this.motion.current = null;
      this.live.start(this.rig, { pose: cut ? null : { ...pose, expr: {} } });
      return;
    }
    this.from = cut ? null : snapshot(this.vrm);
    this.t = 0;
    restore(this.mixer);
  }
}
