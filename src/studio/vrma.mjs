// Export VRM Animation (.vrma) : glTF binaire + extension VRMC_vrm_animation 1.0.
//
// Les nœuds reprennent le squelette du modèle d'édition en pose en T avec des
// rotations identité : les quaternions canoniques de l'éditeur sont donc
// écrits tels quels, et three-vrm-animation les reconvertit pour les modèles
// VRM 0 à la lecture. L'animation est cuite à `rate` images/s (vitesse réelle).
import { fkAt, leadOf } from './anim.mjs';
import { EXPRESSIONS } from './anim.mjs';
import { withBreath } from './breath.mjs';

export function buildVrma(anim, rig, { rate = 30 } = {}) {
  const n = Math.max(2, Math.round(anim.duration * rate) + 1);
  const times = new Float32Array(n);
  for (let i = 0; i < n; i++) times[i] = Math.min(anim.duration, i / rate);
  const frames = [], lead = leadOf(anim);
  for (let i = 0; i < n; i++) {
    // Le dernier échantillon d'une boucle reprend exactement le premier.
    const t = anim.loop && i === n - 1 ? 0 : times[i];
    const f = fkAt(anim, rig, t);
    // Respiration automatique : ajoutée à l'export, absente des clés.
    if (f) f.fk = withBreath(anim, f.fk, t, rig.order);
    frames.push(f);
  }

  // Nœuds : un par os humanoïde, dans l'ordre du squelette.
  const nodes = [], index = {};
  for (const b of rig.order) {
    index[b] = nodes.length;
    const o = rig.offset[b];
    nodes.push({ name: b, translation: [o.x, o.y, o.z] });
  }
  for (const b of rig.order) {
    const p = rig.parent[b];
    if (p) (nodes[index[p]].children ??= []).push(index[b]);
  }
  // Expressions animées : nœuds dont translation.x porte le poids.
  const usedExpr = EXPRESSIONS.filter(e => frames.some(f => (f.expr?.[e] ?? 0) > 1e-3));
  const exprIndex = {};
  for (const e of usedExpr) { exprIndex[e] = nodes.length; nodes.push({ name: `expression_${e}` }); }

  // Données binaires.
  const chunks = [];
  let byteLength = 0;
  const bufferViews = [], accessors = [];
  const addAccessor = (arr, type, minmax = false) => {
    const bytes = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
    const pad = (4 - (byteLength % 4)) % 4;
    if (pad) { chunks.push(new Uint8Array(pad)); byteLength += pad; }
    bufferViews.push({ buffer: 0, byteOffset: byteLength, byteLength: bytes.byteLength });
    chunks.push(bytes); byteLength += bytes.byteLength;
    const comps = { SCALAR: 1, VEC3: 3, VEC4: 4 }[type];
    const acc = { bufferView: bufferViews.length - 1, componentType: 5126, count: arr.length / comps, type };
    if (minmax) { acc.min = [arr[0]]; acc.max = [arr[arr.length - 1]]; }
    accessors.push(acc);
    return accessors.length - 1;
  };
  const timeAcc = addAccessor(times, 'SCALAR', true);
  const channels = [], samplers = [];
  const addChannel = (node, path, values, type) => {
    samplers.push({ input: timeAcc, output: addAccessor(values, type), interpolation: 'LINEAR' });
    channels.push({ sampler: samplers.length - 1, target: { node, path } });
  };

  const hipsT = new Float32Array(n * 3);
  frames.forEach((f, i) => hipsT.set(f.fk.hp ?? rig.restHips, i * 3));
  addChannel(index.hips, 'translation', hipsT, 'VEC3');
  for (const b of rig.order) {
    const v = new Float32Array(n * 4);
    let prev = null;
    frames.forEach((f, i) => {
      let q = f.fk.r?.[b] ?? f.fingers?.[b] ?? [0, 0, 0, 1];
      if (prev && q[0] * prev[0] + q[1] * prev[1] + q[2] * prev[2] + q[3] * prev[3] < 0) q = q.map(x => -x);
      v.set(q, i * 4);
      prev = q;
    });
    addChannel(index[b], 'rotation', v, 'VEC4');
  }
  for (const e of usedExpr) {
    const v = new Float32Array(n * 3);
    frames.forEach((f, i) => { v[i * 3] = Math.min(1, Math.max(0, f.expr?.[e] ?? 0)); });
    addChannel(exprIndex[e], 'translation', v, 'VEC3');
  }

  const humanBones = {};
  for (const b of rig.order) humanBones[b] = { node: index[b] };
  const ext = { specVersion: '1.0', humanoid: { humanBones } };
  if (usedExpr.length) ext.expressions = { preset: Object.fromEntries(usedExpr.map(e => [e, { node: exprIndex[e] }])) };

  const json = {
    asset: { version: '2.0', generator: `Codie Wallpaper Animation Studio` },
    extensionsUsed: ['VRMC_vrm_animation'],
    extensions: { VRMC_vrm_animation: ext },
    scene: 0,
    scenes: [{ nodes: [index.hips, ...usedExpr.map(e => exprIndex[e])] }],
    nodes,
    // extras.loop : le fond d'écran sait s'il doit boucler ou passer à la suite.
    // extras.lead : entrée et sortie libres, raccordées à la pose du moment.
    animations: [{ name: anim.name || 'animation', channels, samplers, extras: { loop: !!anim.loop, ...(lead.in || lead.out ? { lead } : {}) } }],
    accessors, bufferViews,
    buffers: [{ byteLength }],
  };
  return packGlb(json, chunks, byteLength);
}

function packGlb(json, chunks, binLength) {
  const enc = new TextEncoder();
  let jsonBytes = enc.encode(JSON.stringify(json));
  const jsonPad = (4 - (jsonBytes.length % 4)) % 4;
  const binPad = (4 - (binLength % 4)) % 4;
  const total = 12 + 8 + jsonBytes.length + jsonPad + 8 + binLength + binPad;
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true); // glTF
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  let o = 12;
  dv.setUint32(o, jsonBytes.length + jsonPad, true); dv.setUint32(o + 4, 0x4e4f534a, true); o += 8;
  out.set(jsonBytes, o); o += jsonBytes.length;
  out.fill(0x20, o, o + jsonPad); o += jsonPad;
  dv.setUint32(o, binLength + binPad, true); dv.setUint32(o + 4, 0x004e4942, true); o += 8;
  for (const c of chunks) { out.set(c, o); o += c.byteLength; }
  return out;
}
