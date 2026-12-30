// Built-in movements, reading of animation files, and engine of the scene poses
// (Motion), with crossfades. The spontaneous life of the character is in
// alive-player.mjs. Clips come from two sources:
//  - built-in keyframes, written on the normalized VRM skeleton;
//  - files dropped by the user: .vrma (VRM Animation), .fbx (Mixamo) and .vmd
//    (MikuMikuDance, converted by vmd.mjs).
//
// Frame of the normalized skeleton (VRM 1, model facing +Z, T pose): the left of the
// character is +X. Left arm lowered: leftUpperArm.z < 0; right arm lowered:
// rightUpperArm.z > 0. Head down: head.x > 0.
import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { vmdToClip } from './vmd.mjs';
import { cleanProps, propsAt } from './props.mjs';
import { VRMAnimationLoaderPlugin, createVRMAnimationClip } from '@pixiv/three-vrm-animation';

// ---- Rest pose ----------------------------------------------------------
export const REST = {
  hips: [0, 0, 0], spine: [0, 0, 0], chest: [0, 0, 0], upperChest: [0, 0, 0], neck: [0, 0, 0], head: [0, 0, 0],
  leftShoulder: [0, 0, 0], rightShoulder: [0, 0, 0],
  leftUpperArm: [0.05, 0, -1.22], rightUpperArm: [0.05, 0, 1.22],
  leftLowerArm: [0, -0.28, 0], rightLowerArm: [0, 0.28, 0],
  leftHand: [0, 0, -0.1], rightHand: [0, 0, 0.1],
  leftUpperLeg: [0, 0, 0], rightUpperLeg: [0, 0, 0], leftLowerLeg: [0, 0, 0], rightLowerLeg: [0, 0, 0],
};
const BONES = Object.keys(REST);

// A variant: duration, draw weight, and for each bone a list of [time, dx, dy, dz]
// (offset from rest, in radians). Absent bones stay at rest. `face` animates
// expressions: [time, value].
export const IDLE_LOOP = {
  duration: 6,
  bones: {
    hips: [[0, 0, 0, 0], [3, 0, 0.03, 0.015], [6, 0, 0, 0]],
    spine: [[0, 0, 0, 0], [1.5, 0.015, 0, -0.01], [3, 0, -0.02, -0.012], [4.5, 0.015, 0, 0], [6, 0, 0, 0]],
    chest: [[0, 0, 0, 0], [1.5, 0.02, 0, 0], [3, 0, 0, 0], [4.5, 0.02, 0, 0], [6, 0, 0, 0]],
    neck: [[0, 0, 0, 0], [3, 0, 0.02, 0.02], [6, 0, 0, 0]],
    head: [[0, 0, 0, 0], [2, 0.02, -0.03, 0], [4, -0.01, 0.03, 0.02], [6, 0, 0, 0]],
    leftUpperArm: [[0, 0, 0, 0], [1.5, 0, 0, 0.025], [3, 0, 0, 0], [4.5, 0, 0, 0.025], [6, 0, 0, 0]],
    rightUpperArm: [[0, 0, 0, 0], [1.5, 0, 0, -0.025], [3, 0, 0, 0], [4.5, 0, 0, -0.025], [6, 0, 0, 0]],
    leftLowerArm: [[0, 0, 0, 0], [3, 0, -0.05, 0], [6, 0, 0, 0]],
    rightLowerArm: [[0, 0, 0, 0], [3, 0, 0.05, 0], [6, 0, 0, 0]],
  },
};

export const VARIANTS = {
  lookAround: {
    label: 'Regarder autour', duration: 6.5, weight: 3,
    bones: {
      neck: [[0, 0, 0, 0], [1.2, 0, 0.18, 0], [2.6, 0, 0.18, 0], [3.8, 0, -0.2, 0], [5.2, 0, -0.2, 0], [6.5, 0, 0, 0]],
      head: [[0, 0, 0, 0], [1.2, 0.05, 0.32, 0.04], [2.6, 0.08, 0.3, 0.04], [3.8, 0.02, -0.35, -0.03], [5.2, 0.04, -0.33, -0.03], [6.5, 0, 0, 0]],
      spine: [[0, 0, 0, 0], [1.4, 0, 0.08, 0], [3.8, 0, -0.08, 0], [6.5, 0, 0, 0]],
    },
  },
  headTilt: {
    label: 'Pencher la tête', duration: 5, weight: 3,
    bones: {
      neck: [[0, 0, 0, 0], [1, 0, 0, 0.12], [3.8, 0, 0, 0.12], [5, 0, 0, 0]],
      head: [[0, 0, 0, 0], [1, -0.04, 0.08, 0.2], [3.8, -0.04, 0.08, 0.2], [5, 0, 0, 0]],
      spine: [[0, 0, 0, 0], [1.2, 0, 0, -0.03], [3.8, 0, 0, -0.03], [5, 0, 0, 0]],
    },
    face: { happy: [[0, 0], [1, 0.55], [3.8, 0.55], [5, 0]] },
  },
  stretch: {
    label: 'S’étirer', duration: 6, weight: 1.5,
    bones: {
      leftUpperArm: [[0, 0, 0, 0], [1.6, -0.1, 0, 2.1], [3.4, -0.1, 0, 2.2], [5, 0, 0, 0]],
      rightUpperArm: [[0, 0, 0, 0], [1.6, -0.1, 0, -2.1], [3.4, -0.1, 0, -2.2], [5, 0, 0, 0]],
      leftLowerArm: [[0, 0, 0, 0], [1.6, 0, 0.28, 0.3], [3.4, 0, 0.28, 0.3], [5, 0, 0, 0]],
      rightLowerArm: [[0, 0, 0, 0], [1.6, 0, -0.28, -0.3], [3.4, 0, -0.28, -0.3], [5, 0, 0, 0]],
      chest: [[0, 0, 0, 0], [1.8, -0.12, 0, 0], [3.4, -0.14, 0, 0], [5, 0, 0, 0]],
      head: [[0, 0, 0, 0], [1.8, -0.18, 0, 0], [3.4, -0.2, 0, 0], [5, 0, 0, 0], [6, 0, 0, 0]],
      spine: [[0, 0, 0, 0], [2.6, 0, 0, 0.06], [3.4, 0, 0, -0.06], [5, 0, 0, 0]],
    },
    face: { relaxed: [[0, 0], [1.8, 0.8], [3.4, 0.8], [5, 0]] },
    closeEyes: [[1.8, 3.4]],
  },
  handsBehindBack: {
    label: 'Mains dans le dos', duration: 8, weight: 2,
    bones: {
      leftUpperArm: [[0, 0, 0, 0], [1.2, 0.45, 0.1, 0.02], [6.8, 0.45, 0.1, 0.02], [8, 0, 0, 0]],
      rightUpperArm: [[0, 0, 0, 0], [1.2, 0.45, -0.1, -0.02], [6.8, 0.45, -0.1, -0.02], [8, 0, 0, 0]],
      leftLowerArm: [[0, 0, 0, 0], [1.2, 0, 0.75, 0], [6.8, 0, 0.75, 0], [8, 0, 0, 0]],
      rightLowerArm: [[0, 0, 0, 0], [1.2, 0, -0.75, 0], [6.8, 0, -0.75, 0], [8, 0, 0, 0]],
      chest: [[0, 0, 0, 0], [1.2, -0.05, 0, 0], [6.8, -0.05, 0, 0], [8, 0, 0, 0]],
      spine: [[0, 0, 0, 0], [2.5, 0, 0.06, 0.03], [4.5, 0, -0.06, -0.03], [6.5, 0, 0.04, 0.02], [8, 0, 0, 0]],
      head: [[0, 0, 0, 0], [2.5, -0.04, -0.08, 0.06], [4.5, -0.04, 0.08, -0.06], [6.5, 0, 0, 0], [8, 0, 0, 0]],
    },
    face: { happy: [[0, 0], [2, 0.3], [6.5, 0.3], [8, 0]] },
  },
  weightShift: {
    label: 'Changer d’appui', duration: 7, weight: 2.5,
    bones: {
      hips: [[0, 0, 0, 0], [1.5, 0, 0.04, 0.06], [5.5, 0, 0.04, 0.06], [7, 0, 0, 0]],
      spine: [[0, 0, 0, 0], [1.5, 0, 0, -0.05], [5.5, 0, 0, -0.05], [7, 0, 0, 0]],
      chest: [[0, 0, 0, 0], [1.5, 0, -0.03, -0.03], [5.5, 0, -0.03, -0.03], [7, 0, 0, 0]],
      leftUpperLeg: [[0, 0, 0, 0], [1.5, 0, 0, -0.06], [5.5, 0, 0, -0.06], [7, 0, 0, 0]],
      rightUpperLeg: [[0, 0, 0, 0], [1.5, -0.1, 0, -0.06], [5.5, -0.1, 0, -0.06], [7, 0, 0, 0]],
      rightLowerLeg: [[0, 0, 0, 0], [1.5, 0.18, 0, 0], [5.5, 0.18, 0, 0], [7, 0, 0, 0]],
      head: [[0, 0, 0, 0], [1.5, 0, 0, 0.06], [5.5, 0, 0, 0.06], [7, 0, 0, 0]],
      leftUpperArm: [[0, 0, 0, 0], [1.5, 0, 0, 0.08], [5.5, 0, 0, 0.08], [7, 0, 0, 0]],
    },
  },
  wave: {
    label: 'Faire coucou', duration: 4.2, weight: 0.6,
    bones: {
      rightUpperArm: [[0, 0, 0, 0], [0.7, -0.15, 0.3, -2.25], [3.4, -0.15, 0.3, -2.25], [4.2, 0, 0, 0]],
      rightLowerArm: [[0, 0, 0, 0], [0.7, 0, -0.2, -0.9], [1.1, 0, -0.2, -0.5], [1.5, 0, -0.2, -0.95], [1.9, 0, -0.2, -0.5], [2.3, 0, -0.2, -0.95], [2.7, 0, -0.2, -0.5], [3.4, 0, -0.2, -0.8], [4.2, 0, 0, 0]],
      rightHand: [[0, 0, 0, 0], [0.7, 0, 0, -0.1], [3.4, 0, 0, -0.1], [4.2, 0, 0, 0]],
      head: [[0, 0, 0, 0], [0.8, -0.03, 0.05, 0.12], [3.4, -0.03, 0.05, 0.12], [4.2, 0, 0, 0]],
      spine: [[0, 0, 0, 0], [0.8, 0, 0, 0.04], [3.4, 0, 0, 0.04], [4.2, 0, 0, 0]],
    },
    face: { happy: [[0, 0], [0.6, 0.85], [3.4, 0.85], [4.2, 0]] },
  },
  yawn: {
    label: 'Bâiller', duration: 5.5, weight: 0, sleepy: 3,
    bones: {
      head: [[0, 0, 0, 0], [1.4, -0.28, 0, 0.05], [3, -0.28, 0, 0.05], [4.2, 0.05, 0, 0], [5.5, 0, 0, 0]],
      chest: [[0, 0, 0, 0], [1.4, -0.08, 0, 0], [3, -0.08, 0, 0], [4.2, 0.03, 0, 0], [5.5, 0, 0, 0]],
      rightUpperArm: [[0, 0, 0, 0], [1.3, -1.05, 0.35, -0.55], [3, -1.05, 0.35, -0.55], [4.2, 0, 0, 0]],
      rightLowerArm: [[0, 0, 0, 0], [1.3, 0, 2.0, 0], [3, 0, 2.0, 0], [4.2, 0, 0, 0]],
    },
    face: { aa: [[0, 0], [1.4, 0.8], [3, 0.8], [3.6, 0]] },
    closeEyes: [[1.3, 3.4]],
  },
  doze: {
    label: 'Somnoler', duration: 7, weight: 0, sleepy: 2,
    bones: {
      head: [[0, 0, 0, 0], [2.5, 0.3, 0, 0.08], [4.2, 0.34, 0, 0.08], [4.6, 0.05, 0, 0], [7, 0, 0, 0]],
      neck: [[0, 0, 0, 0], [2.5, 0.12, 0, 0], [4.2, 0.14, 0, 0], [4.6, 0, 0, 0], [7, 0, 0, 0]],
      spine: [[0, 0, 0, 0], [2.5, 0.05, 0, 0], [4.2, 0.06, 0, 0], [4.6, 0, 0, 0]],
    },
    face: { surprised: [[4.3, 0], [4.6, 0.5], [5.6, 0]] },
    closeEyes: [[1.5, 4.4]],
  },
  happyBounce: {
    label: 'Petit sourire', duration: 4, weight: 2,
    bones: {
      spine: [[0, 0, 0, 0], [0.8, 0.04, 0, 0], [1.6, -0.02, 0, 0], [2.4, 0.03, 0, 0], [4, 0, 0, 0]],
      head: [[0, 0, 0, 0], [0.8, 0.08, 0, -0.08], [1.6, -0.04, 0, 0.08], [2.4, 0.06, 0, -0.04], [4, 0, 0, 0]],
      leftUpperArm: [[0, 0, 0, 0], [1, 0.25, 0, 0.1], [3, 0.25, 0, 0.1], [4, 0, 0, 0]],
      rightUpperArm: [[0, 0, 0, 0], [1, 0.25, 0, -0.1], [3, 0.25, 0, -0.1], [4, 0, 0, 0]],
      leftLowerArm: [[0, 0, 0, 0], [1, 0, 0.6, 0], [3, 0, 0.6, 0], [4, 0, 0, 0]],
      rightLowerArm: [[0, 0, 0, 0], [1, 0, -0.6, 0], [3, 0, -0.6, 0], [4, 0, 0, 0]],
    },
    face: { happy: [[0, 0], [0.6, 1], [3, 1], [4, 0]] },
    closeEyes: [[0.7, 2.8]],
  },
};

const _e = new THREE.Euler(), _q = new THREE.Quaternion();

export function sample(keys, t) {
  if (!keys?.length) return [0, 0, 0];
  if (t <= keys[0][0]) return keys[0].slice(1);
  for (let i = 1; i < keys.length; i++) {
    if (t <= keys[i][0]) {
      const [t0, ...a] = keys[i - 1], [t1, ...b] = keys[i];
      const k = (t - t0) / (t1 - t0), s = k * k * (3 - 2 * k); // smoothing
      return a.map((v, j) => v + (b[j] - v) * s);
    }
  }
  return keys[keys.length - 1].slice(1);
}

// Builds an AnimationClip on the normalized bones of the VRM. The angles are written
// for a model facing +Z (VRM 1). A VRM 0.x looks towards -Z: its X and Z axes are
// inverted, otherwise the rotation that lowers the arms raises them.
export function buildClip(name, def, vrm) {
  const fps = 30, n = Math.ceil(def.duration * fps) + 1;
  const m = vrm.meta?.metaVersion === '0' ? -1 : 1;
  const tracks = [];
  for (const bone of BONES) {
    const node = vrm.humanoid.getNormalizedBoneNode(bone);
    if (!node) continue;
    const times = new Float32Array(n), values = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      const t = Math.min(i / fps, def.duration);
      const d = sample(def.bones[bone], t), r = REST[bone];
      _q.setFromEuler(_e.set(r[0] + d[0], r[1] + d[1], r[2] + d[2]));
      _q.set(_q.x * m, _q.y, _q.z * m, _q.w);
      times[i] = t;
      _q.toArray(values, i * 4);
    }
    tracks.push(new THREE.QuaternionKeyframeTrack(`${node.name}.quaternion`, times, values));
  }
  return new THREE.AnimationClip(name, def.duration, tracks);
}

// ---- External files ------------------------------------------------------
const MIXAMO = {
  Hips: 'hips', Spine: 'spine', Spine1: 'chest', Spine2: 'upperChest', Neck: 'neck', Head: 'head',
  LeftShoulder: 'leftShoulder', LeftArm: 'leftUpperArm', LeftForeArm: 'leftLowerArm', LeftHand: 'leftHand',
  RightShoulder: 'rightShoulder', RightArm: 'rightUpperArm', RightForeArm: 'rightLowerArm', RightHand: 'rightHand',
  LeftUpLeg: 'leftUpperLeg', LeftLeg: 'leftLowerLeg', LeftFoot: 'leftFoot', LeftToeBase: 'leftToes',
  RightUpLeg: 'rightUpperLeg', RightLeg: 'rightLowerLeg', RightFoot: 'rightFoot', RightToeBase: 'rightToes',
};
for (const side of ['Left', 'Right']) {
  const s = side.toLowerCase();
  for (const [mx, vr] of [['Thumb', 'Thumb'], ['Index', 'Index'], ['Middle', 'Middle'], ['Ring', 'Ring'], ['Pinky', 'Little']]) {
    const parts = vr === 'Thumb' ? ['Metacarpal', 'Proximal', 'Distal'] : ['Proximal', 'Intermediate', 'Distal'];
    parts.forEach((p, i) => { MIXAMO[`${side}Hand${mx}${i + 1}`] = `${s}${vr}${p}`; });
  }
}

// Mixamo -> VRM retargeting (method of the official three-vrm example).
function mixamoClip(asset, vrm, name) {
  const src = THREE.AnimationClip.findByName(asset.animations, 'mixamo.com') ?? asset.animations[0];
  if (!src) throw new Error('aucune animation dans ce FBX');
  const hipsNode = asset.getObjectByName('mixamorigHips') ?? asset.getObjectByName('mixamorig:Hips');
  const prefix = hipsNode?.name.startsWith('mixamorig:') ? 'mixamorig:' : 'mixamorig';
  const v = new THREE.Vector3();
  const vrmHips = vrm.humanoid.getNormalizedBoneNode('hips').getWorldPosition(v).y - vrm.scene.getWorldPosition(new THREE.Vector3()).y;
  const scale = hipsNode ? vrmHips / hipsNode.position.y : 1;
  const restInv = new THREE.Quaternion(), parentRest = new THREE.Quaternion(), q = new THREE.Quaternion();
  const vrm0 = vrm.meta?.metaVersion === '0';
  const tracks = [];
  for (const track of src.tracks) {
    const [rig, prop] = track.name.split('.');
    const bone = MIXAMO[rig.replace(prefix, '')];
    const node = bone && vrm.humanoid.getNormalizedBoneNode(bone);
    const rigNode = asset.getObjectByName(rig);
    if (!node || !rigNode) continue;
    rigNode.getWorldQuaternion(restInv).invert();
    rigNode.parent.getWorldQuaternion(parentRest);
    if (track instanceof THREE.QuaternionKeyframeTrack) {
      const values = track.values.slice();
      for (let i = 0; i < values.length; i += 4) {
        q.fromArray(values, i).premultiply(parentRest).multiply(restInv).toArray(values, i);
      }
      tracks.push(new THREE.QuaternionKeyframeTrack(`${node.name}.${prop}`, track.times, values.map((x, i) => (vrm0 && i % 2 === 0 ? -x : x))));
    } else if (track instanceof THREE.VectorKeyframeTrack && bone === 'hips') {
      // No movement on the ground: the height is kept, the X/Z drift removed.
      const x0 = track.values[0], z0 = track.values[2];
      const values = track.values.map((x, i) => {
        const c = i % 3;
        const base = c === 0 ? x - x0 : c === 2 ? x - z0 : x;
        return (vrm0 && c !== 1 ? -base : base) * scale;
      });
      tracks.push(new THREE.VectorKeyframeTrack(`${node.name}.${prop}`, track.times, values));
    }
  }
  return new THREE.AnimationClip(name, src.duration, tracks);
}

export async function loadExternalClip(file, buffer, vrm) {
  const name = file.split(/[\\/]/).pop();
  if (/\.vmd$/i.test(name)) return vmdToClip(buffer, vrm, name);
  if (/\.fbx$/i.test(name)) {
    const asset = new FBXLoader().parse(buffer, '');
    return mixamoClip(asset, vrm, name);
  }
  const loader = new GLTFLoader();
  loader.register(p => new VRMAnimationLoaderPlugin(p));
  const gltf = await loader.parseAsync(buffer, '');
  const anim = gltf.userData.vrmAnimations?.[0];
  if (!anim) throw new Error('aucune animation VRM dans ce fichier');
  const clip = createVRMAnimationClip(anim, vrm);
  clip.name = name;
  // The studio notes in the file whether the animation loops.
  const loop = gltf.parser.json.animations?.[0]?.extras?.loop;
  if (typeof loop === 'boolean') clip.userData = { ...clip.userData, loop };
  // Gesture that also suits sitting and kneeling postures, with its upper body alone.
  if (gltf.parser.json.animations?.[0]?.extras?.upper === true) clip.userData = { ...clip.userData, upper: true };
  // Objects held in the hand (props.mjs).
  const held = cleanProps(gltf.parser.json.animations?.[0]?.extras?.props, clip.duration);
  if (held.length) clip.userData = { ...clip.userData, props: held };
  // Free entry and exit (seconds before the first key, after the last one).
  const lead = gltf.parser.json.animations?.[0]?.extras?.lead;
  if (lead) clip.userData = { ...clip.userData, lead: { in: Math.min(clip.duration, Math.max(0, Number(lead.in) || 0)), out: Math.min(clip.duration, Math.max(0, Number(lead.out) || 0)) } };
  return clip;
}

// Duration of the blend between two poses (seconds).
export const BLEND = 0.6;

// True if the movement connects back to its beginning: the last frame is close to
// the first, within the speed of the movement. A walk cycle loops; a victory pose,
// which ends with raised arms, does not.
export function clipLoops(clip) {
  if (typeof clip.userData?.loop === 'boolean') return clip.userData.loop;
  if (clip.duration <= 0.05) return true; // single-frame pose
  const angle = (v, i, j) => 2 * Math.acos(Math.min(1, Math.abs(v[i] * v[j] + v[i + 1] * v[j + 1] + v[i + 2] * v[j + 2] + v[i + 3] * v[j + 3])));
  const dist = (v, i, j) => Math.hypot(v[i] - v[j], v[i + 1] - v[j + 1], v[i + 2] - v[j + 2]);
  return clip.tracks.every(track => {
    const rot = track.name.endsWith('.quaternion'), pos = track.name.endsWith('.position');
    const size = rot ? 4 : 3, v = track.values, last = v.length - size;
    if ((!rot && !pos) || last < size) return true;
    const gap = rot ? angle : dist;
    // Step between two neighbouring frames, at the beginning and end (irrelevant if the keys are spaced).
    const t = track.times, n = t.length;
    const step = Math.max(t[1] - t[0] < 0.06 ? gap(v, 0, size) : 0, t[n - 1] - t[n - 2] < 0.06 ? gap(v, last - size, last) : 0);
    return gap(v, 0, last) <= Math.max(rot ? 0.12 : 0.03, step * 2);
  });
}

// ---- Player ----------------------------------------------------------------
export class Motion {
  constructor(vrm, { log = () => {} } = {}) {
    this.vrm = vrm;
    this.log = log;
    this.mixer = new THREE.AnimationMixer(vrm.scene);
    this.base = this.mixer.clipAction(buildClip('idle', IDLE_LOOP, vrm));
    this.base.play();
    this.variants = Object.entries(VARIANTS).map(([id, def]) => ({
      id, def, label: def.label,
      action: this.mixer.clipAction(buildClip(id, def, vrm)),
    }));
    this.external = [];
    this.current = null;      // current variant
    this.elapsed = 0;          // time within the variant
    this.hold = null;          // debugging: { id, t }
    this.fixed = null;         // pose imposed by a scene (see setFixed)
    this.reactive = null;      // gestures during a scene: yes, no, or null (except during a pose)
    this.faceKeys = new Set(Object.values(VARIANTS).flatMap(v => Object.keys(v.face ?? {})));
  }

  // meta: { id, label }
  addExternal(clip, meta = {}) {
    this.external.push({ id: meta.id ?? clip.name, label: meta.label ?? clip.name, def: null, action: this.mixer.clipAction(clip) });
  }

  // Playable entry from a clip (animation provided by a scene).
  entryFor(clip) { return { id: clip.name, label: clip.name, def: null, action: this.mixer.clipAction(clip) }; }
  find(id) { return [...this.variants, ...this.external].find(x => x.id === id) ?? null; }

  // Animation displayed right now: reaction, otherwise scene pose, otherwise rest.
  #active() { return this.current?.action ?? this.fixed?.action ?? this.base; }

  // Goes from one action to another: crossfade, or sharp cut (fade = 0).
  #blend(from, to, fade) {
    if (fade > 0) {
      if (from !== to) from.fadeOut(fade);
      to.reset();
      if (from !== to) to.fadeIn(fade);
      to.play();
      return;
    }
    this.mixer.stopAllAction();
    to.reset().setEffectiveWeight(1).play();
  }

  // Sets the action of the scene pose: frozen, once or looped.
  #enterFixed(from, fade) {
    const f = this.fixed, a = f.action;
    this.#blend(from, a, fade);
    if (f.once) a.setLoop(THREE.LoopOnce, 1); else a.setLoop(THREE.LoopRepeat, Infinity);
    a.clampWhenFinished = f.once; // keeps the last frame until what follows
    a.timeScale = f.hold === null ? 1 : 0;
    if (f.hold !== null) a.time = Math.min(f.hold, a.getClip().duration);
    f.elapsed = 0;
  }

  // Pose imposed by a scene; null gives back to the rest animations.
  //  hold     : frozen at this instant (seconds)
  //  playback : 'loop', 'once', or 'auto' (according to the movement, see clipLoops)
  //  onEnd    : called once, `lead` seconds before the end of an animation played
  //             once; without it, back to rest
  //  cut      : without blending (scene change)
  setFixed(entry, { hold = null, playback = 'auto', lead = BLEND, onEnd = null, cut = false } = {}) {
    const from = this.#active(), fade = cut ? 0 : BLEND;
    if (!entry) {
      if (!this.fixed) return;
      this.fixed = null;
      // A reaction in progress finishes by itself, then returns to rest.
      if (!this.current || cut) { this.current = null; this.#blend(from, this.base, fade); }
      return;
    }
    const clip = entry.action.getClip();
    const seamless = clipLoops(clip);
    const once = hold === null && clip.duration > 0.05 && (playback === 'once' || (playback === 'auto' && !seamless));
    this.current = null;
    this.fixed = { entry, action: entry.action, hold, once, onEnd, ended: false, elapsed: 0, lead: Math.min(lead, clip.duration / 2), seam: null };
    // Loop requested on a movement that does not connect: a second copy takes over
    // with a blend, instead of a jump at each cycle.
    if (hold === null && !once && !seamless) {
      entry.twin ??= this.mixer.clipAction(clip.clone());
      this.fixed.seam = Math.min(BLEND, clip.duration / 3);
    }
    this.#enterFixed(from, fade);
  }

  #updateFixed(dt) {
    const f = this.fixed, duration = f.action.getClip().duration;
    f.elapsed += dt;
    if (f.once) {
      if (!f.ended && f.elapsed >= duration - f.lead) this.#endFixed();
    } else if (f.seam && f.elapsed >= duration - f.seam) {
      const from = f.action.setLoop(THREE.LoopOnce, 1);
      from.clampWhenFinished = true;
      f.action = from === f.entry.action ? f.entry.twin : f.entry.action;
      this.#enterFixed(from, f.seam);
    }
  }
  #endFixed() {
    const f = this.fixed;
    f.ended = true;
    if (f.onEnd) f.onEnd(); else this.setFixed(null);
  }

  clearExternal() {
    if (this.fixed && this.external.includes(this.fixed.entry)) this.setFixed(null);
    if (this.external.includes(this.current)) this.#finish();
    for (const e of this.external) {
      for (const a of [e.action, e.twin]) if (a) { a.stop(); this.mixer.uncacheClip(a.getClip()); }
    }
    this.external = [];
  }

  // Objects held at this moment by the displayed animation.
  props() { const a = this.#active(); return propsAt(a.getClip().userData?.props, a.time); }

  // An external animation in progress that closes the eyelids ("Eyes closed" key of
  // the studio, .vrma…): the automatic blink must leave it alone.
  animatesBlink() {
    for (const a of [this.current?.action, this.fixed?.action]) {
      if (!a || !a.isRunning() || a.getEffectiveWeight() < 0.5) continue;
      const clip = a.getClip();
      clip.userData ??= {};
      clip.userData.blink ??= clip.tracks.some(tr => /blink[^.]*\.weight$/i.test(tr.name) && tr.values.some(v => v > 0.01));
      if (clip.userData.blink) return true;
    }
    return false;
  }

  list() {
    return [...this.variants, ...this.external].map(v => ({ id: v.id, label: v.label, external: !v.def }));
  }

  // Plays an animation once, then returns to the scene pose or to rest.
  play(id) {
    const v = [...this.variants, ...this.external].find(x => x.id === id);
    if (!v) return false;
    // Already on screen as the scene pose: nothing to interrupt.
    if (this.fixed && !this.current && this.fixed.entry === v) return false;
    this.#blend(this.#active(), v.action, Math.min(0.8, v.action.getClip().duration / 3));
    v.action.setLoop(THREE.LoopOnce, 1);
    v.action.clampWhenFinished = true; // otherwise a sudden return to the T pose if the blend is late
    v.action.timeScale = 1;            // the same animation may have served as a frozen pose
    this.current = v;
    this.elapsed = 0;
    this.log(`animation : ${v.label}`);
    return true;
  }

  // Without an explicit choice, a scene pose (sitting, leaning…) is not interrupted.
  get mayReact() { return this.reactive ?? !this.fixed; }

  // Fade-out of a reaction; shorter for brief animations.
  #outro() { return Math.min(0.9, this.current.action.getClip().duration / 3); }

  #finish() {
    const from = this.current.action, fade = this.#outro();
    this.current = null;
    // A pose played once and interrupted does not restart: we move on.
    if (this.fixed?.once) { this.fixed.action = from; if (!this.fixed.ended) this.#endFixed(); }
    else if (this.fixed) this.#enterFixed(from, fade);
    else this.#blend(from, this.base, fade);
  }

  // Expressions and closed eyes requested by the current variant.
  face() {
    const out = {};
    const def = this.current?.def;
    for (const k of this.faceKeys) out[k] = 0;
    let closeEyes = false;
    if (def) {
      const t = this.elapsed;
      for (const [k, keys] of Object.entries(def.face ?? {})) out[k] = sample(keys.map(([tt, v]) => [tt, v, 0, 0]), t)[0];
      closeEyes = (def.closeEyes ?? []).some(([a, b]) => t >= a && t <= b);
    }
    return { expressions: out, closeEyes };
  }

  update(dt) {
    if (this.hold) {
      // Frozen pose for control captures.
      if (this.current?.id !== this.hold.id && !this.play(this.hold.id)) { this.hold = null; return; }
      for (const v of [...this.variants, ...this.external]) {
        if (v !== this.current) v.action.stopFading().setEffectiveWeight(0);
      }
      this.base.stopFading().setEffectiveWeight(0);
      this.current.action.stopFading().setEffectiveWeight(1);
      this.current.action.time = this.hold.t;
      this.elapsed = this.hold.t;
      this.mixer.update(0);
      return;
    }
    this.mixer.update(dt);
    if (this.current) {
      this.elapsed += dt;
      if (this.elapsed >= this.current.action.getClip().duration - this.#outro()) this.#finish();
    } else if (this.fixed) {
      this.#updateFixed(dt);
    }
  }

  dispose() { this.mixer.stopAllAction(); this.mixer.uncacheRoot(this.vrm.scene); }
}
