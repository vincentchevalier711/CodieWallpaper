// Moteur d'animation du personnage : une boucle de repos permanente et des
// variantes (regarder autour, s'étirer, saluer…) choisies au hasard, avec
// des fondus enchaînés. Les clips viennent de deux sources :
//  - des poses-clés intégrées, écrites sur le squelette VRM normalisé ;
//  - des fichiers déposés par l'utilisateur : .vrma (VRM Animation), .fbx (Mixamo)
//    et .vmd (MikuMikuDance, converti par vmd.mjs).
//
// Repère du squelette normalisé (VRM 1, modèle tourné vers +Z, pose en T) :
// la gauche du personnage est +X. Bras gauche baissé : leftUpperArm.z < 0 ;
// bras droit baissé : rightUpperArm.z > 0. Tête vers le bas : head.x > 0.
import * as THREE from 'three';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { vmdToClip } from './vmd.mjs';
import { VRMAnimationLoaderPlugin, createVRMAnimationClip } from '@pixiv/three-vrm-animation';

// ---- Pose de repos ----------------------------------------------------------
export const REST = {
  hips: [0, 0, 0], spine: [0, 0, 0], chest: [0, 0, 0], upperChest: [0, 0, 0], neck: [0, 0, 0], head: [0, 0, 0],
  leftShoulder: [0, 0, 0], rightShoulder: [0, 0, 0],
  leftUpperArm: [0.05, 0, -1.22], rightUpperArm: [0.05, 0, 1.22],
  leftLowerArm: [0, -0.28, 0], rightLowerArm: [0, 0.28, 0],
  leftHand: [0, 0, -0.1], rightHand: [0, 0, 0.1],
  leftUpperLeg: [0, 0, 0], rightUpperLeg: [0, 0, 0], leftLowerLeg: [0, 0, 0], rightLowerLeg: [0, 0, 0],
};
const BONES = Object.keys(REST);

// Une variante : durée, poids de tirage, et pour chaque os une liste de
// [temps, dx, dy, dz] (décalage par rapport au repos, en radians). Les os
// absents restent au repos. `face` anime des expressions : [temps, valeur].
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
      const k = (t - t0) / (t1 - t0), s = k * k * (3 - 2 * k); // lissage
      return a.map((v, j) => v + (b[j] - v) * s);
    }
  }
  return keys[keys.length - 1].slice(1);
}

// Construit un AnimationClip sur les os normalisés du VRM.
function buildClip(name, def, vrm) {
  const fps = 30, n = Math.ceil(def.duration * fps) + 1;
  const tracks = [];
  for (const bone of BONES) {
    const node = vrm.humanoid.getNormalizedBoneNode(bone);
    if (!node) continue;
    const times = new Float32Array(n), values = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) {
      const t = Math.min(i / fps, def.duration);
      const d = sample(def.bones[bone], t), r = REST[bone];
      _q.setFromEuler(_e.set(r[0] + d[0], r[1] + d[1], r[2] + d[2]));
      times[i] = t;
      _q.toArray(values, i * 4);
    }
    tracks.push(new THREE.QuaternionKeyframeTrack(`${node.name}.quaternion`, times, values));
  }
  return new THREE.AnimationClip(name, def.duration, tracks);
}

// ---- Fichiers externes ------------------------------------------------------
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

// Reciblage Mixamo -> VRM (méthode de l'exemple officiel three-vrm).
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
      // Pas de déplacement au sol : on garde la hauteur, on retire la dérive X/Z.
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
  // Le studio note dans le fichier si l'animation boucle.
  const loop = gltf.parser.json.animations?.[0]?.extras?.loop;
  if (typeof loop === 'boolean') clip.userData = { ...clip.userData, loop };
  // Entrée et sortie libres (secondes avant la première clé, après la dernière).
  const lead = gltf.parser.json.animations?.[0]?.extras?.lead;
  if (lead) clip.userData = { ...clip.userData, lead: { in: Math.min(clip.duration, Math.max(0, Number(lead.in) || 0)), out: Math.min(clip.duration, Math.max(0, Number(lead.out) || 0)) } };
  return clip;
}

// Durée du fondu entre deux poses (secondes).
export const BLEND = 0.6;

// Vrai si le mouvement se raccorde à son début : la dernière image est proche
// de la première, à la vitesse du mouvement près. Un cycle de marche boucle ;
// une pose de victoire, qui finit bras levés, non.
export function clipLoops(clip) {
  if (typeof clip.userData?.loop === 'boolean') return clip.userData.loop;
  if (clip.duration <= 0.05) return true; // pose d'une seule image
  const angle = (v, i, j) => 2 * Math.acos(Math.min(1, Math.abs(v[i] * v[j] + v[i + 1] * v[j + 1] + v[i + 2] * v[j + 2] + v[i + 3] * v[j + 3])));
  const dist = (v, i, j) => Math.hypot(v[i] - v[j], v[i + 1] - v[j + 1], v[i + 2] - v[j + 2]);
  return clip.tracks.every(track => {
    const rot = track.name.endsWith('.quaternion'), pos = track.name.endsWith('.position');
    const size = rot ? 4 : 3, v = track.values, last = v.length - size;
    if ((!rot && !pos) || last < size) return true;
    const gap = rot ? angle : dist;
    // Pas entre deux images voisines, au début et à la fin (sans objet si les clés sont espacées).
    const t = track.times, n = t.length;
    const step = Math.max(t[1] - t[0] < 0.06 ? gap(v, 0, size) : 0, t[n - 1] - t[n - 2] < 0.06 ? gap(v, last - size, last) : 0);
    return gap(v, 0, last) <= Math.max(rot ? 0.12 : 0.03, step * 2);
  });
}

// ---- Lecteur ----------------------------------------------------------------
export class Motion {
  constructor(vrm, { log = () => {} } = {}) {
    this.vrm = vrm;
    this.log = log;
    this.mixer = new THREE.AnimationMixer(vrm.scene);
    this.base = this.mixer.clipAction(buildClip('idle', IDLE_LOOP, vrm));
    this.base.play();
    this.variants = Object.entries(VARIANTS).map(([id, def]) => ({
      id, def, label: def.label, weight: def.weight, sleepy: def.sleepy ?? 0,
      category: id === 'wave' ? 'greeting' : def.sleepy ? 'sleepy' : 'idle',
      action: this.mixer.clipAction(buildClip(id, def, vrm)),
    }));
    this.external = [];
    this.current = null;      // variante en cours
    this.elapsed = 0;          // temps dans la variante
    this.wait = 4 + Math.random() * 4;
    this.liveliness = 1;       // 0.5 calme … 2 vif
    this.useBuiltin = true;
    this.hold = null;          // débogage : { id, t }
    this.fixed = null;         // pose imposée par une scène (voir setFixed)
    this.calm = false;         // scène : respiration seule, sans variantes
    this.reactive = null;      // gestes de parole et de salut : oui, non, ou null (sauf pendant une pose)
    this.faceKeys = new Set(Object.values(VARIANTS).flatMap(v => Object.keys(v.face ?? {})));
  }

  setOptions({ liveliness, useBuiltin } = {}) {
    if (liveliness !== undefined) this.liveliness = liveliness;
    if (useBuiltin !== undefined) this.useBuiltin = useBuiltin;
  }

  // meta : { id, label, category: idle|greeting|sleepy|talk|gesture, weight: 0.5..3 }
  addExternal(clip, meta = {}) {
    const action = this.mixer.clipAction(clip);
    const category = meta.category ?? 'idle';
    const w = meta.weight ?? 1.5;
    this.external.push({
      id: meta.id ?? clip.name, label: meta.label ?? clip.name, category, def: null, action,
      weight: category === 'idle' ? w : category === 'greeting' ? w * 0.2 : 0,
      sleepy: category === 'sleepy' ? w * 1.5 : 0,
    });
  }

  // Entrée jouable à partir d'un clip (animation fournie par une scène).
  entryFor(clip) { return { id: clip.name, label: clip.name, def: null, action: this.mixer.clipAction(clip) }; }
  find(id) { return [...this.variants, ...this.external].find(x => x.id === id) ?? null; }

  // Animation affichée en ce moment : réaction, sinon pose de la scène, sinon repos.
  #active() { return this.current?.action ?? this.fixed?.action ?? this.base; }

  // Passe d'une action à une autre : fondu enchaîné, ou coupure nette (fade = 0).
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

  // Règle l'action de la pose de la scène : figée, une seule fois ou en boucle.
  #enterFixed(from, fade) {
    const f = this.fixed, a = f.action;
    this.#blend(from, a, fade);
    if (f.once) a.setLoop(THREE.LoopOnce, 1); else a.setLoop(THREE.LoopRepeat, Infinity);
    a.clampWhenFinished = f.once; // garde la dernière image jusqu'à la suite
    a.timeScale = f.hold === null ? 1 : 0;
    if (f.hold !== null) a.time = Math.min(f.hold, a.getClip().duration);
    f.elapsed = 0;
  }

  // Pose imposée par une scène ; null rend la main aux animations de repos.
  //  hold     : figée à cet instant (secondes)
  //  playback : 'loop', 'once', ou 'auto' (selon le mouvement, voir clipLoops)
  //  onEnd    : appelé une fois, `lead` secondes avant la fin d'une animation
  //             jouée une fois ; sans lui, retour au repos
  //  cut      : sans fondu (changement de scène)
  setFixed(entry, { hold = null, playback = 'auto', lead = BLEND, onEnd = null, cut = false } = {}) {
    const from = this.#active(), fade = cut ? 0 : BLEND;
    if (!entry) {
      if (!this.fixed) return;
      this.fixed = null;
      // Une réaction en cours se termine d'elle-même, puis retourne au repos.
      if (!this.current || cut) { this.current = null; this.#blend(from, this.base, fade); }
      this.wait = 3;
      return;
    }
    const clip = entry.action.getClip();
    const seamless = clipLoops(clip);
    const once = hold === null && clip.duration > 0.05 && (playback === 'once' || (playback === 'auto' && !seamless));
    this.current = null;
    this.fixed = { entry, action: entry.action, hold, once, onEnd, ended: false, elapsed: 0, lead: Math.min(lead, clip.duration / 2), seam: null };
    // Boucle demandée sur un mouvement qui ne se raccorde pas : une seconde
    // copie prend le relais en fondu, au lieu d'un saut à chaque tour.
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

  // Une animation externe en cours qui ferme les paupières (clé « Yeux fermés »
  // du studio, .vrma…) : le clignement automatique doit la laisser faire.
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
    return [...this.variants, ...this.external].map(v => ({ id: v.id, label: v.label, category: v.category, external: !v.def }));
  }

  #pool() {
    const night = (() => { const h = new Date().getHours(); return h >= 23 || h < 6; })();
    const all = [...(this.useBuiltin ? this.variants : []), ...this.external];
    return all.map(v => ({ v, w: v.weight + (night ? v.sleepy : 0) })).filter(x => x.w > 0 && x.v !== this.current && (all.length < 2 || x.v.id !== this.lastId));
  }

  // Joue une animation une fois, puis revient à la pose de la scène ou au repos.
  play(id) {
    const v = [...this.variants, ...this.external].find(x => x.id === id);
    if (!v) return false;
    // Déjà à l'écran comme pose de la scène : rien à interrompre.
    if (this.fixed && !this.current && this.fixed.entry === v) return false;
    this.#blend(this.#active(), v.action, Math.min(0.8, v.action.getClip().duration / 3));
    v.action.setLoop(THREE.LoopOnce, 1);
    v.action.clampWhenFinished = true; // sinon retour brusque à la pose en T si le fondu tarde
    v.action.timeScale = 1;            // la même animation a pu servir de pose figée
    this.current = v;
    this.lastId = v.id;
    this.elapsed = 0;
    this.log(`animation : ${v.label}`);
    return true;
  }

  // Sans choix explicite, une pose de scène (assise, appuyée…) n'est pas interrompue.
  get mayReact() { return this.reactive ?? !this.fixed; }

  // Salut quand l'utilisateur revient : une animation de la catégorie « greeting ».
  greet() {
    if (!this.mayReact) return false;
    const all = [...(this.useBuiltin ? this.variants : []), ...this.external].filter(v => v.category === 'greeting');
    if (!all.length) return false;
    return this.play(all[Math.floor(Math.random() * all.length)].id);
  }

  // Animation pendant que le personnage parle (fenêtre de discussion).
  talk() {
    const all = this.external.filter(v => v.category === 'talk');
    if (!all.length || this.current || !this.mayReact) return false;
    return this.play(all[Math.floor(Math.random() * all.length)].id);
  }

  #pick() {
    const pool = this.#pool();
    const total = pool.reduce((s, x) => s + x.w, 0);
    let r = Math.random() * total;
    for (const x of pool) { if ((r -= x.w) <= 0) return this.play(x.v.id); }
  }

  // Fondu de sortie d'une réaction ; plus court pour les animations brèves.
  #outro() { return Math.min(0.9, this.current.action.getClip().duration / 3); }

  #finish() {
    const from = this.current.action, fade = this.#outro();
    this.current = null;
    // Une pose jouée une seule fois et interrompue ne recommence pas : on passe à la suite.
    if (this.fixed?.once) { this.fixed.action = from; if (!this.fixed.ended) this.#endFixed(); }
    else if (this.fixed) this.#enterFixed(from, fade);
    else this.#blend(from, this.base, fade);
    this.wait = (5 + Math.random() * 10) / this.liveliness;
  }

  // Expressions et yeux fermés demandés par la variante en cours.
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
      // Pose figée pour les captures de contrôle.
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
    } else if (!this.calm && (this.wait -= dt) <= 0) {
      this.#pick();
    }
  }

  dispose() { this.mixer.stopAllAction(); this.mixer.uncacheRoot(this.vrm.scene); }
}
