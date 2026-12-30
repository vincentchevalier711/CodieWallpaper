// Working skeleton of the editor, independent of three-vrm.
//
// Everything is expressed in the "canonical frame" (that of VRM 1): character facing
// +Z, its left at +X, feet at the origin, T pose at rest with identity local
// rotations. A VRM 0 model (rotated 180° by VRMUtils.rotateVRM0) is converted when
// applying (see applyToVRM).
//
// Two representations of a body pose:
//  - FK (skeleton): { hp: [x,y,z] hips position, r: { bone: local quaternion } }
//  - IK: targets (hands, feet, elbows, knees, hips, chest, head) + FK extras
//    (shoulders, toes). Fingers are always in FK, apart.
// IK -> FK is exact (we solve). FK -> IK loses the distribution of the curvature
// between spine / chest / upperChest (the belly) and the twist of the forearm: this
// is expected.
import * as THREE from 'three';

export const PARENT = {
  hips: null, spine: 'hips', chest: 'spine', upperChest: 'chest', neck: 'upperChest', head: 'neck',
  leftShoulder: 'upperChest', leftUpperArm: 'leftShoulder', leftLowerArm: 'leftUpperArm', leftHand: 'leftLowerArm',
  rightShoulder: 'upperChest', rightUpperArm: 'rightShoulder', rightLowerArm: 'rightUpperArm', rightHand: 'rightLowerArm',
  leftUpperLeg: 'hips', leftLowerLeg: 'leftUpperLeg', leftFoot: 'leftLowerLeg', leftToes: 'leftFoot',
  rightUpperLeg: 'hips', rightLowerLeg: 'rightUpperLeg', rightFoot: 'rightLowerLeg', rightToes: 'rightFoot',
};
export const FINGERS = ['Thumb', 'Index', 'Middle', 'Ring', 'Little'];
export const FINGER_BONES = [];
for (const side of ['left', 'right']) {
  for (const f of FINGERS) {
    const parts = f === 'Thumb' ? ['Metacarpal', 'Proximal', 'Distal'] : ['Proximal', 'Intermediate', 'Distal'];
    parts.forEach((p, i) => {
      const name = `${side}${f}${p}`;
      PARENT[name] = i === 0 ? `${side}Hand` : `${side}${f}${parts[i - 1]}`;
      FINGER_BONES.push(name);
    });
  }
}
export const isFinger = b => FINGER_BONES.includes(b);
export const BODY_BONES = Object.keys(PARENT).filter(b => !isFinger(b));

// French labels (display and MCP).
export const BONE_LABEL = {
  hips: 'Hanches', spine: 'Bas du dos', chest: 'Poitrine', upperChest: 'Haut du buste', neck: 'Cou', head: 'Tête',
  leftShoulder: 'Épaule G', leftUpperArm: 'Bras G', leftLowerArm: 'Avant-bras G', leftHand: 'Main G',
  rightShoulder: 'Épaule D', rightUpperArm: 'Bras D', rightLowerArm: 'Avant-bras D', rightHand: 'Main D',
  leftUpperLeg: 'Cuisse G', leftLowerLeg: 'Jambe G', leftFoot: 'Pied G', leftToes: 'Orteils G',
  rightUpperLeg: 'Cuisse D', rightLowerLeg: 'Jambe D', rightFoot: 'Pied D', rightToes: 'Orteils D',
};
const FR_FINGER = { Thumb: 'Pouce', Index: 'Index', Middle: 'Majeur', Ring: 'Annulaire', Little: 'Auriculaire' };
for (const b of FINGER_BONES) {
  const m = b.match(/^(left|right)(Thumb|Index|Middle|Ring|Little)(\w+)$/);
  const j = { Metacarpal: '1', Proximal: m[2] === 'Thumb' ? '2' : '1', Intermediate: '2', Distal: m[2] === 'Thumb' ? '3' : '3' }[m[3]];
  BONE_LABEL[b] = `${FR_FINGER[m[2]]} ${j} ${m[1] === 'left' ? 'G' : 'D'}`;
}

// Effectors of the IK mode.
export const EFFECTORS = {
  hips: { label: 'Hanches', pos: true, rot: true },
  chest: { label: 'Buste', pos: false, rot: true },
  head: { label: 'Tête', pos: false, rot: true },
  leftHand: { label: 'Main G', pos: true, rot: true },
  rightHand: { label: 'Main D', pos: true, rot: true },
  leftElbow: { label: 'Coude G (orientation)', pos: true, rot: false },
  rightElbow: { label: 'Coude D (orientation)', pos: true, rot: false },
  leftFoot: { label: 'Pied G', pos: true, rot: true },
  rightFoot: { label: 'Pied D', pos: true, rot: true },
  leftKnee: { label: 'Genou G (orientation)', pos: true, rot: false },
  rightKnee: { label: 'Genou D (orientation)', pos: true, rot: false },
};
const EXTRA = ['leftShoulder', 'rightShoulder', 'leftToes', 'rightToes'];

const Q = () => new THREE.Quaternion();
const V = () => new THREE.Vector3();
const qa = a => (a ? new THREE.Quaternion(a[0], a[1], a[2], a[3]).normalize() : Q());
const va = a => (a ? new THREE.Vector3(a[0], a[1], a[2]) : V());
const arr = x => x.toArray().map(n => Math.round(n * 1e6) / 1e6);

// Power of a quaternion: the fraction w of the rotation.
function qpow(q, w) {
  const s = q.w < 0 ? new THREE.Quaternion(-q.x, -q.y, -q.z, -q.w) : q.clone();
  return new THREE.Quaternion().slerpQuaternions(Q(), s, w);
}

// Rotation that brings (dir0, sec0) onto (dir1, sec1): dir is exact, sec is used to
// set the twist around dir.
export function aim(dir0, sec0, dir1, sec1) {
  const basis = (d, s) => {
    const x = d.clone().normalize();
    let y = s.clone().addScaledVector(x, -s.dot(x));
    if (y.lengthSq() < 1e-10) y = Math.abs(x.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0), y.addScaledVector(x, -y.dot(x));
    y.normalize();
    const z = new THREE.Vector3().crossVectors(x, y);
    return new THREE.Matrix4().makeBasis(x, y, z);
  };
  const m0 = basis(dir0, sec0), m1 = basis(dir1, sec1);
  return new THREE.Quaternion().setFromRotationMatrix(m1.multiply(m0.invert()));
}

const ARM = side => ({ root: `${side}UpperArm`, mid: `${side}LowerArm`, end: `${side}Hand`, pole: new THREE.Vector3(0, 0, -1) });
const LEG = side => ({ root: `${side}UpperLeg`, mid: `${side}LowerLeg`, end: `${side}Foot`, pole: new THREE.Vector3(0, 0, 1) });

export class Rig {
  // rest: { bone: [x,y,z] world position at rest (canonical frame) }
  constructor(rest) {
    this.rest = rest;
    this.has = new Set(Object.keys(rest));
    this.parent = {};
    this.offset = {};
    this.order = Object.keys(PARENT).filter(b => this.has.has(b));
    for (const b of this.order) {
      let p = PARENT[b];
      while (p && !this.has.has(p)) p = PARENT[p];
      this.parent[b] = p;
      this.offset[b] = p ? va(rest[b]).sub(va(rest[p])) : va(rest[b]);
    }
    this.children = {};
    for (const b of this.order) if (this.parent[b]) (this.children[this.parent[b]] ??= []).push(b);
    this.spine = ['spine', 'chest', 'upperChest'].filter(b => this.has.has(b));
    this.neck = ['neck', 'head'].filter(b => this.has.has(b));
    this.restHips = rest.hips.slice();
    const len = (a, b) => (this.has.has(a) && this.has.has(b) ? this.offset[b].length() : 0);
    this.armLength = len('leftUpperArm', 'leftLowerArm') + len('leftLowerArm', 'leftHand');
    this.legLength = len('leftUpperLeg', 'leftLowerLeg') + len('leftLowerLeg', 'leftFoot');
  }

  // Rest positions read on the model (normalized skeleton reset to zero).
  static fromVRM(vrm) {
    vrm.humanoid.resetNormalizedPose();
    vrm.scene.updateMatrixWorld(true);
    const rest = {};
    for (const b of Object.keys(PARENT)) {
      const n = vrm.humanoid.getNormalizedBoneNode(b);
      if (n) rest[b] = arr(n.getWorldPosition(V()));
    }
    const rig = new Rig(rest);
    rig.sceneQ = vrm.scene.quaternion.clone();
    return rig;
  }

  // End of the bone (to draw it): the main child, otherwise an extension.
  tipOffset(b) {
    const MAIN = { hips: 'spine', upperChest: 'neck', chest: 'upperChest', spine: 'chest', leftHand: 'leftMiddleProximal', rightHand: 'rightMiddleProximal' };
    const c = this.children[b] ?? [];
    let child = MAIN[b] && this.has.has(MAIN[b]) ? MAIN[b] : null;
    if (!child && b === 'spine') child = c.find(x => x === 'neck' || x === 'upperChest' || x === 'chest');
    if (!child && b === 'hips') child = c.find(x => !x.includes('Leg'));
    if (!child && c.length === 1) child = c[0];
    if (child) return this.offset[child].clone();
    if (b === 'head') return new THREE.Vector3(0, 0.16, 0);
    if (b.endsWith('Foot')) return new THREE.Vector3(0, -0.05, 0.12);
    const p = this.offset[b];
    return p.clone().normalize().multiplyScalar(Math.max(0.015, p.length() * 0.75));
  }

  // ---- FK ---------------------------------------------------------------------
  // fk: { hp, r }; fingers: { bone: quat } -> world { pos, rot }.
  world(fk, fingers = {}) {
    const pos = {}, rot = {};
    for (const b of this.order) {
      const local = qa(fk.r?.[b] ?? fingers[b]);
      const p = this.parent[b];
      if (!p) {
        pos[b] = fk.hp ? va(fk.hp) : va(this.restHips);
        rot[b] = local;
      } else {
        pos[b] = this.offset[b].clone().applyQuaternion(rot[p]).add(pos[p]);
        rot[b] = rot[p].clone().multiply(local);
      }
    }
    return { pos, rot };
  }

  restFk() { return { hp: this.restHips.slice(), r: {} }; }

  // World rotations -> local (for the listed bones; the others keep fk).
  setWorldRotations(fk, worldRot, fingers = {}) {
    const out = { hp: fk.hp.slice(), r: { ...fk.r } };
    const cur = this.world(out, fingers).rot;
    for (const b of this.order) {
      if (isFinger(b)) continue;
      const p = this.parent[b];
      const parentW = p ? cur[p] : Q();
      if (worldRot[b]) out.r[b] = arr(parentW.clone().invert().multiply(worldRot[b]));
      cur[b] = parentW.clone().multiply(qa(out.r[b]));
    }
    return out;
  }

  // ---- FK -> IK ---------------------------------------------------------------
  ikFromFk(fk) {
    const { pos, rot } = this.world(fk);
    const ik = { hips: { p: arr(pos.hips), q: arr(rot.hips) }, extra: {} };
    const top = this.spine.at(-1) ?? 'hips';
    ik.chest = arr(rot.hips.clone().invert().multiply(rot[top]));
    const headB = this.neck.at(-1);
    ik.head = headB ? arr(rot[top].clone().invert().multiply(rot[headB])) : [0, 0, 0, 1];
    for (const side of ['left', 'right']) {
      for (const [chain, end, mid] of [[ARM(side), `${side}Hand`, `${side}Elbow`], [LEG(side), `${side}Foot`, `${side}Knee`]]) {
        if (!this.has.has(chain.end)) continue;
        ik[end] = { p: arr(pos[chain.end]), q: arr(rot[chain.end]) };
        ik[mid] = arr(this.#poleFrom(chain, pos, rot));
      }
    }
    for (const b of EXTRA) if (this.has.has(b) && fk.r?.[b]) ik.extra[b] = fk.r[b].slice();
    return ik;
  }

  #poleFrom(c, pos, rot) {
    const a = pos[c.root], e = pos[c.mid], t = pos[c.end];
    const d = t.clone().sub(a);
    const dl = d.length() || 1;
    d.divideScalar(dl);
    const n = e.clone().sub(a);
    n.addScaledVector(d, -n.dot(d));
    if (n.length() < 0.01 * dl) n.copy(c.pole).applyQuaternion(rot[c.root]);
    n.normalize();
    return e.clone().addScaledVector(n, Math.max(0.25, dl * 0.6));
  }

  // ---- IK -> FK ---------------------------------------------------------------
  solve(ik) {
    const fk = { hp: (ik.hips?.p ?? this.restHips).slice(), r: {} };
    const hipsQ = qa(ik.hips?.q);
    fk.r.hips = arr(hipsQ);
    const n = this.spine.length;
    if (n) { const part = arr(qpow(qa(ik.chest), 1 / n)); for (const b of this.spine) fk.r[b] = part.slice(); }
    if (this.neck.length === 2) { fk.r.neck = arr(qpow(qa(ik.head), 0.4)); fk.r.head = arr(qpow(qa(ik.head), 0.6)); }
    else if (this.neck.length === 1) fk.r[this.neck[0]] = (ik.head ?? [0, 0, 0, 1]).slice();
    for (const [b, q] of Object.entries(ik.extra ?? {})) if (this.has.has(b)) fk.r[b] = q.slice();
    for (const side of ['left', 'right']) {
      this.#solveChain(fk, ARM(side), ik[`${side}Hand`], ik[`${side}Elbow`]);
      this.#solveChain(fk, LEG(side), ik[`${side}Foot`], ik[`${side}Knee`]);
    }
    return fk;
  }

  // Analytic two-bone IK, flexion plane given by the pole.
  #solveChain(fk, c, target, pole) {
    if (!target || !this.has.has(c.end) || !this.has.has(c.mid)) return;
    const w = this.world(fk);
    const A = w.pos[c.root];
    const l1 = this.offset[c.mid].length(), l2 = this.offset[c.end].length();
    const T = va(target.p);
    const d = T.clone().sub(A);
    const dist = THREE.MathUtils.clamp(d.length(), Math.abs(l1 - l2) + 1e-4, l1 + l2 - 1e-4);
    d.normalize();
    let n = (pole ? va(pole) : A.clone().add(c.pole)).sub(A);
    n.addScaledVector(d, -n.dot(d));
    if (n.lengthSq() < 1e-10) n = c.pole.clone().addScaledVector(d, -c.pole.dot(d));
    n.normalize();
    const cosA = THREE.MathUtils.clamp((l1 * l1 + dist * dist - l2 * l2) / (2 * l1 * dist), -1, 1);
    const E = A.clone().addScaledVector(d, l1 * cosA).addScaledVector(n, l1 * Math.sqrt(1 - cosA * cosA));
    const End = A.clone().addScaledVector(d, dist);
    // Front of each bone in the flexion plane, from the angle and not from n: on a limb
    // folded past 90° from the root-target line, n would turn the bone around.
    const front = v => { const u = v.clone().normalize(); return n.clone().multiplyScalar(u.dot(d)).addScaledVector(d, -u.dot(n)); };
    const Wroot = aim(this.offset[c.mid], c.pole, E.clone().sub(A), front(E.clone().sub(A)));
    const Wmid = aim(this.offset[c.end], c.pole, End.clone().sub(E), front(End.clone().sub(E)));
    const parentW = w.rot[this.parent[c.root]];
    fk.r[c.root] = arr(parentW.clone().invert().multiply(Wroot));
    fk.r[c.mid] = arr(Wroot.clone().invert().multiply(Wmid));
    fk.r[c.end] = arr(Wmid.clone().invert().multiply(qa(target.q)));
  }

  // ---- Application on the model -----------------------------------------------
  // VRM 0: rotations conjugated by the rotation of the scene (180° around Y).
  applyToVRM(vrm, fk, fingers = {}) {
    const S = this.sceneQ ?? Q(), Si = S.clone().invert();
    const h = vrm.humanoid, back = this.#canonical(vrm);
    for (const b of this.order) {
      const node = h.getNormalizedBoneNode(b);
      if (!node) continue;
      const qc = qa(fk.r?.[b] ?? fingers[b]);
      node.quaternion.copy(Si.clone().multiply(qc).multiply(S));
      if (b === 'hips') {
        node.parent.updateWorldMatrix(true, false);
        node.position.copy(node.parent.worldToLocal(va(fk.hp ?? this.restHips)));
      }
    }
    back();
  }

  // The wallpaper rotates and moves the model: it is put back in the canonical frame
  // while reading or writing the hips position.
  #canonical(vrm) {
    const s = vrm.scene, p = s.position.clone(), q = s.quaternion.clone(), home = this.sceneQ ?? Q();
    if (p.lengthSq() === 0 && q.equals(home)) return () => {};
    s.position.set(0, 0, 0); s.quaternion.copy(home);
    return () => { s.position.copy(p); s.quaternion.copy(q); vrm.humanoid.getNormalizedBoneNode('hips')?.updateWorldMatrix(true, false); };
  }

  // Reverse reading (import of an animation played by a mixer).
  readFromVRM(vrm) {
    const S = this.sceneQ ?? Q(), Si = S.clone().invert();
    const fk = { hp: null, r: {} }, fingers = {}, back = this.#canonical(vrm);
    for (const b of this.order) {
      const node = vrm.humanoid.getNormalizedBoneNode(b);
      if (!node) continue;
      const q = arr(S.clone().multiply(node.quaternion).multiply(Si));
      if (isFinger(b)) fingers[b] = q; else fk.r[b] = q;
      if (b === 'hips') fk.hp = arr(node.getWorldPosition(V())); // updates its parents
    }
    back();
    return { fk, fingers };
  }
}

// ---- Left / right mirror -------------------------------------------------
export const mirrorName = b => (b.startsWith('left') ? 'right' + b.slice(4) : b.startsWith('right') ? 'left' + b.slice(5) : b);
const mq = q => [q[0], -q[1], -q[2], q[3]];
const mp = p => [-p[0], p[1], p[2]];
export function mirrorFk(fk) {
  const r = {};
  for (const [b, q] of Object.entries(fk.r ?? {})) r[mirrorName(b)] = mq(q);
  return { hp: mp(fk.hp), r };
}
export function mirrorFingers(f) {
  const out = {};
  for (const [b, q] of Object.entries(f ?? {})) out[mirrorName(b)] = mq(q);
  return out;
}
export const mirrorQuat = mq;

export const util = { qa, va, arr, qpow };
