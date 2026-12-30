// Objects held in the hand during an animation (phone). The animation only says which
// object, in which hand, and when it is out: { id, hand, from, to, look }. The object is
// drawn here, in code: no 3D file to ship or to download.
import * as THREE from 'three';

const APPEAR = 0.16;             // seconds to appear or disappear
const PHONE = { w: 0.07, h: 0.145, d: 0.008, r: 0.011 };

function roundedRect(w, h, r) {
  const s = new THREE.Shape(), x = w / 2, y = h / 2;
  s.moveTo(-x + r, -y).lineTo(x - r, -y).absarc(x - r, -y + r, r, -Math.PI / 2, 0).lineTo(x, y - r).absarc(x - r, y - r, r, 0, Math.PI / 2)
    .lineTo(-x + r, y).absarc(-x + r, y - r, r, Math.PI / 2, Math.PI).lineTo(-x, -y + r).absarc(-x + r, -y + r, r, Math.PI, Math.PI * 1.5);
  return s;
}
// Feed of coloured cards; it wraps around, so it can scroll forever.
function feedTexture() {
  const W = 64, H = 256, px = new Uint8Array(W * H * 4), cards = [[255, 176, 200], [150, 200, 255], [255, 220, 150], [180, 230, 190]];
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const v = y % 64, card = cards[Math.floor(y / 64)], inside = x > 5 && x < 58;
    const c = inside && v > 22 && v < 58 ? card : inside && ((v > 13 && v < 17 && x < 48) || (v > 6 && v < 10 && x < 36)) ? [170, 172, 190] : [246, 246, 252];
    px.set([...c, 255], (y * W + x) * 4);
  }
  const t = new THREE.DataTexture(px, W, H);
  t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = t.minFilter = THREE.LinearFilter; t.repeat.set(1, 0.5); t.needsUpdate = true;
  return t;
}
// Phone standing up, screen towards +Z, in metres.
function buildPhone() {
  const { w, h, d, r } = PHONE, g = new THREE.Group(), bevel = 0.0016;
  const add = (geo, mat, x = 0, y = 0, z = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.frustumCulled = false; g.add(m); return m; };
  const shell = new THREE.MeshLambertMaterial({ color: 0x57508a }), dark = new THREE.MeshLambertMaterial({ color: 0x14131c }), ring = new THREE.MeshLambertMaterial({ color: 0xb9b5d6 });
  const body = new THREE.ExtrudeGeometry(roundedRect(w - 2 * bevel, h - 2 * bevel, r), { depth: d - 2 * bevel, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 3, curveSegments: 8 });
  add(body.translate(0, 0, -d / 2 + bevel), shell);
  add(new THREE.ShapeGeometry(roundedRect(w - 0.003, h - 0.003, r - 0.001), 8), dark, 0, 0, d / 2 + 0.0002);
  const sw = w - 0.007, sh = h - 0.007, screen = new THREE.ShapeGeometry(roundedRect(sw, sh, r - 0.003), 8), p = screen.attributes.position, uv = screen.attributes.uv;
  for (let i = 0; i < p.count; i++) uv.setXY(i, p.getX(i) / sw + 0.5, p.getY(i) / sh + 0.5);
  const map = feedTexture();
  add(screen, new THREE.MeshBasicMaterial({ map, toneMapped: false }), 0, 0, d / 2 + 0.0004);
  // Camera island and its three lenses, on the back.
  const cx = w / 2 - 0.0175, cy = h / 2 - 0.0185, back = -d / 2;
  add(new THREE.ExtrudeGeometry(roundedRect(0.026, 0.028, 0.007), { depth: 0.0012, bevelEnabled: false, curveSegments: 6 }).translate(0, 0, -0.0012), shell, cx, cy, back);
  const lens = new THREE.CylinderGeometry(0.0048, 0.0048, 0.0022, 20).rotateX(Math.PI / 2), glass = new THREE.CylinderGeometry(0.0036, 0.0036, 0.0024, 20).rotateX(Math.PI / 2);
  for (const [x, y] of [[0.0062, 0.0068], [0.0062, -0.0068], [-0.0064, 0]]) { add(lens, ring, cx + x, cy + y, back - 0.0022); add(glass, dark, cx + x, cy + y, back - 0.0023); }
  g.userData.tick = dt => { map.offset.y = (map.offset.y - dt * 0.05 + 1) % 1; };
  return g;
}

// grip: place in the left hand (T pose: fingers +X, palm -Y, thumb +Z); mirrored for the
// right one. along/thumb/palm: metres from the wrist; lean: from the thumb to the fingers.
export const PROPS = { phone: { label: 'Téléphone', build: buildPhone, grip: { along: 0.085, thumb: 0.012, palm: 0.021, lean: 38 } } };

// Entries read from a file: unknown objects and absurd values are dropped.
export function cleanProps(list, duration = Infinity) {
  if (!Array.isArray(list)) return [];
  return list.slice(0, 4).flatMap(p => {
    const id = p?.id, from = Math.max(0, Number(p?.from) || 0), to = Math.min(duration, p?.to == null ? duration : Number(p.to));
    if (typeof id !== 'string' || !Object.hasOwn(PROPS, id) || !(to > from)) return [];
    return [{ id, hand: p.hand === 'left' ? 'left' : 'right', from, to, ...(p.look === false ? { look: false } : {}) }];
  });
}
export const propsAt = (list, t) => (list ?? []).filter(p => t >= p.from && t < p.to);
export const reverseProps = (list, duration) => list?.map(p => ({ ...p, from: duration - p.to, to: duration - p.from }));

// Position and rotation of an object in the frame of a hand.
export function gripOf(id, hand) {
  const { along, thumb, palm, lean } = PROPS[id].grip, m = hand === 'left' ? 1 : -1, a = lean * Math.PI / 180;
  const up = new THREE.Vector3(Math.sin(a) * m, 0, Math.cos(a)), face = new THREE.Vector3(0, -1, 0);
  return { position: new THREE.Vector3(along * m, -palm, thumb), quaternion: new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(up.clone().cross(face), up, face)) };
}

// Objects of one model. update() receives the entries that are out at this moment.
export class PropRack {
  // size: 1 for a character with legs of 0.76 m
  constructor(vrm, size = 1) { this.vrm = vrm; this.size = size; this.items = new Map(); }
  #make(id, hand) {
    const bone = this.vrm.humanoid.getNormalizedBoneNode(`${hand}Hand`);
    if (!bone) return null;
    const holder = new THREE.Group(), object = PROPS[id].build(), grip = gripOf(id, hand);
    if (this.vrm.meta?.metaVersion === '0') holder.rotation.y = Math.PI; // VRM 0.x faces -Z
    holder.scale.setScalar(this.size);
    object.position.copy(grip.position); object.quaternion.copy(grip.quaternion);
    holder.add(object); bone.add(holder);
    return { holder, object, show: 0 };
  }
  // dt = 0: at once (captures, moving on the timeline).
  update(active, dt) {
    for (const p of active) { const k = `${p.id}:${p.hand}`; if (!this.items.has(k)) this.items.set(k, this.#make(p.id, p.hand)); }
    for (const [k, it] of this.items) {
      if (!it) continue;
      const want = active.some(p => `${p.id}:${p.hand}` === k) ? 1 : 0, step = dt > 0 ? dt / APPEAR : 1;
      it.show += Math.max(-step, Math.min(step, want - it.show));
      it.object.visible = it.show > 0.01;
      it.object.scale.setScalar(Math.max(0.01, it.show * it.show * (3 - 2 * it.show)));
      if (it.object.visible) it.object.userData.tick?.(dt);
    }
  }
  // Object she looks at: world position, or null.
  focus(active, out = new THREE.Vector3()) {
    const p = active.find(x => x.look !== false), it = p && this.items.get(`${p.id}:${p.hand}`);
    return it ? it.object.getWorldPosition(out) : null;
  }
  dispose() {
    for (const it of this.items.values()) {
      if (!it) continue;
      it.holder.removeFromParent();
      it.object.traverse(o => { o.geometry?.dispose(); o.material?.map?.dispose(); o.material?.dispose(); });
    }
    this.items.clear();
  }
}
