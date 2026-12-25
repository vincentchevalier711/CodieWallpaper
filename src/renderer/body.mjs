// Corps du personnage : le mode Vivant (AlivePlayer) quand rien ne lui est
// imposé, sinon le moteur des poses de scène (Motion). Passe de l'un à l'autre
// en fondu, ou net au changement de scène.
import { BLEND } from './motion.mjs';
import { restore, snapshot } from './takes.mjs';

export class Body {
  constructor(vrm, rig, motion, live) {
    Object.assign(this, { vrm, rig, motion, live });
    this.alive = false;  // le mode Vivant tient le corps
    this.mixer = null;   // ce que le moteur des scènes avait laissé sur le squelette
    this.from = null;    // pose quittée, pendant le fondu vers une pose de scène
    this.cut = false;    // prochain passage sans fondu
  }
  get wanted() { return !this.motion.fixed && !this.motion.hold && !!this.live; }

  // Avance le corps. Renvoie les expressions du mode Vivant, ou null si Motion joue.
  update(dt, idle = dt) {
    if (this.wanted !== this.alive) this.#swap();
    if (this.alive) {
      const pose = this.live.tick(dt, idle);
      if (pose) { this.rig.applyToVRM(this.vrm, pose.fk, pose.fingers); return pose.expr ?? {}; }
      return {}; // premier chargement : la pose affichée reste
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
