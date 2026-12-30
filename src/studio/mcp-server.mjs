#!/usr/bin/env node
// MCP server (stdio) of the animation editor: lets Claude read and modify the open
// animation, look at the 3D view and analyse smoothness.
// It relays each call to the local HTTP bridge of the editor (bridge.json).
//   claude mcp add codie-anim -- node <path>/mcp-server.mjs
// No dependency: JSON-RPC 2.0, one message per line.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const appHome = () => process.env.CODIE_WALLPAPER_HOME || path.join(process.env.APPDATA || path.join(os.homedir(), '.config'), 'codie-wallpaper');
const BRIDGE = () => path.join(appHome(), 'anim-editor', 'bridge.json');

const frame = { type: 'integer', description: 'Image de la grille (à la cadence fps de l’animation). Facultatif : image courante.' };
const vec3 = d => ({ type: 'array', items: { type: 'number' }, minItems: 3, maxItems: 3, description: d });
const TOOLS = [
  { name: 'open_editor', description: 'Lance l’éditeur d’animations s’il n’est pas ouvert. hidden=true : sans fenêtre (pilotage seul, ne prend pas le focus).', inputSchema: { type: 'object', properties: { hidden: { type: 'boolean' }, model: { type: 'string', description: 'Fichier .vrm (sinon le modèle du fond d’écran)' } } } },
  { name: 'get_state', description: 'État de l’éditeur : nom, mode (ik|fk), fps de la grille, durée, image courante, images des clés, sélection, fichiers.', inputSchema: { type: 'object', properties: {} } },
  { name: 'list_bones', description: 'Os du modèle, cibles IK, expressions disponibles et conventions d’axes. À lire avant de poser des rotations.', inputSchema: { type: 'object', properties: {} } },
  { name: 'get_pose', description: 'Pose à une image : rotations locales (degrés), positions monde des extrémités, cibles IK, expressions, préréglages de mains.', inputSchema: { type: 'object', properties: { frame } } },
  { name: 'set_bones', description: 'Tourne des os (Euler XYZ en degrés, local, repère canonique). additive=true ajoute à la rotation actuelle. Crée/met à jour la clé de l’image. Marche aussi en mode IK (reconverti).', inputSchema: { type: 'object', properties: { frame, rotations: { type: 'object', additionalProperties: vec3('[x, y, z] degrés') }, additive: { type: 'boolean' }, hips_position: vec3('Position des hanches en mètres') }, required: [] } },
  { name: 'set_ik', description: 'Place des cibles IK (mètres, degrés). Cibles : hips, chest, head, leftHand, rightHand, leftElbow, rightElbow, leftFoot, rightFoot, leftKnee, rightKnee. En mode squelette, le résultat est reconverti en rotations.', inputSchema: { type: 'object', properties: { frame, targets: { type: 'object', additionalProperties: { type: 'object', properties: { position: vec3('mètres, monde'), rotation: vec3('degrés') } } } }, required: ['targets'] } },
  { name: 'list_hand_presets', description: 'Préréglages de doigts disponibles.', inputSchema: { type: 'object', properties: {} } },
  { name: 'hand_preset', description: 'Applique un préréglage de doigts (poing, V, cœur…) à une main ou aux deux, avec intensité et ajustements par doigt.', inputSchema: { type: 'object', properties: { frame, hand: { enum: ['left', 'right', 'both'] }, preset: { type: 'string' }, amount: { type: 'number', description: '0..1.2' }, adjust: { type: 'object', description: '{ Thumb, Index, Middle, Ring, Little, spread } en degrés ajoutés' } }, required: ['preset'] } },
  { name: 'set_expressions', description: 'Expressions du visage à une image (0..1) : happy, angry, sad, relaxed, surprised, aa, ih, ou, ee, oh, blink, blinkLeft, blinkRight.', inputSchema: { type: 'object', properties: { frame, values: { type: 'object', additionalProperties: { type: 'number' } } }, required: ['values'] } },
  { name: 'keys', description: 'Clés : list | add (image courante ou frame) | delete | move (frame -> to) | copy (pose de frame vers to).', inputSchema: { type: 'object', properties: { action: { enum: ['list', 'add', 'delete', 'move', 'copy'] }, frame: { type: 'integer' }, to: { type: 'integer' } } } },
  { name: 'set_timeline', description: 'Réglages : fps de la grille (lecture toujours à vitesse réelle), durée (s), boucle, interpolation (smooth|linear|step), nom, catégorie (idle|greeting|sleepy|talk|gesture), image courante. breath : respiration automatique ajoutée au rendu et à l’export sans clés (on, intensity 0…2, bpm respirations/min ; la durée est découpée en cycles égaux, leur nombre approche le rythme demandé ; chaque cycle revient au repos). En boucle, la dernière image reprend la première (clé fantôme) : la modifier modifie l’image 0. upper : le geste convient aussi assise ou à genoux (seul le haut du corps y est animé). props : objets tenus en main, [{ id: "phone", hand: left|right, from, to (s), look: false si le regard ne doit pas suivre l’objet }], [] pour les retirer (doigts : préréglages phone et phoneTap). audio : chemin d’un son de référence (mp3, wav…) joué pendant la lecture et affiché sous la frise, non exporté ; null pour le retirer.', inputSchema: { type: 'object', properties: { fps: { type: 'integer' }, duration: { type: 'number' }, loop: { type: 'boolean' }, upper: { type: 'boolean' }, props: { type: 'array', items: { type: 'object', properties: { id: { enum: ['phone'] }, hand: { enum: ['left', 'right'] }, from: { type: 'number' }, to: { type: 'number' }, look: { type: 'boolean' } }, required: ['id'] } }, breath: { type: 'object', properties: { on: { type: 'boolean' }, intensity: { type: 'number' }, bpm: { type: 'number' } } }, audio: { type: ['string', 'null'] }, interpolation: { enum: ['smooth', 'linear', 'step'] }, name: { type: 'string' }, category: { enum: ['idle', 'greeting', 'sleepy', 'talk', 'gesture'] }, frame: { type: 'integer' } } } },
  { name: 'set_mode', description: 'Mode du corps : ik (cibles) ou fk (squelette). FK -> IK redistribue la courbure du dos (petite perte au ventre, normal).', inputSchema: { type: 'object', properties: { mode: { enum: ['ik', 'fk'] } }, required: ['mode'] } },
  { name: 'mirror', description: 'Symétrie de la pose : swap (échange G/D), left_to_right, right_to_left.', inputSchema: { type: 'object', properties: { frame, kind: { enum: ['swap', 'left_to_right', 'right_to_left'] } } } },
  { name: 'reset_pose', description: 'Remet la pose de l’image au repos (bras le long du corps, mains détendues).', inputSchema: { type: 'object', properties: { frame } } },
  { name: 'playback', description: 'Lecture : play | pause | stop.', inputSchema: { type: 'object', properties: { action: { enum: ['play', 'pause', 'stop'] } }, required: ['action'] } },
  { name: 'analyze_motion', description: 'Analyse la fluidité à 60 Hz : vitesse / accélération des mains, pieds, tête, hanches ; signale les à-coups (temps, image) et les rotations trop rapides.', inputSchema: { type: 'object', properties: { from: { type: 'number' }, to: { type: 'number' } } } },
  { name: 'smooth_keys', description: 'Lisse les clés (filtre 1/4-1/2-1/4 sur les voisines, passes fois) pour atténuer le tremblement d’une capture. from / to en secondes pour une plage.', inputSchema: { type: 'object', properties: { passes: { type: 'integer' }, from: { type: 'number' }, to: { type: 'number' } } } },
  { name: 'reduce_keys', description: 'Simplifie : retire les clés que l’interpolation retrouve à tolerance_deg près.', inputSchema: { type: 'object', properties: { tolerance_deg: { type: 'number' } } } },
  { name: 'screenshot', description: 'Image de la vue 3D (PNG). view : current|front|three|side|back|top|hand_left|hand_right (gros plan). Avec frame pour une image précise, show_handles=false pour le personnage seul.', inputSchema: { type: 'object', properties: { view: { enum: ['current', 'front', 'three', 'side', 'back', 'top', 'hand_left', 'hand_right'] }, frame, width: { type: 'integer' }, show_handles: { type: 'boolean' }, camera_position: vec3('caméra libre (m)'), camera_target: vec3('point visé (m)') } } },
  { name: 'ui_screenshot', description: 'Capture de toute la fenêtre de l’éditeur (interface comprise), sans lui donner le focus.', inputSchema: { type: 'object', properties: { width: { type: 'integer' } } } },
  { name: 'set_view', description: 'Affichage : trails (arcs des 5 images avant / après, mode IK), fingers (articulations des doigts), camera, select ({kind:"eff"|"bone", name} ou null), auto_key, tab (hands|face|capture|assist), menu (ouvre le menu breath|audio|tools de la barre de la frise ; null le ferme), timeline ({from, to} en images pour zoomer la frise, "fit" pour tout voir), camera_lock (la souris ne bouge plus la vue), camera_slot ({save: 1-9} ou {recall: 1-9} : angles de caméra gardés dans le projet), backdrop ({path, on, opacity 0.1-1, offset s} : vidéo ou image affichée derrière le personnage ; une vidéo suit la frise, offset = instant de la vidéo à l’image 0).', inputSchema: { type: 'object', properties: { timeline: { type: ['object', 'string'] }, camera_lock: { type: 'boolean' }, camera_slot: { type: 'object', properties: { save: { type: 'integer', minimum: 1, maximum: 9 }, recall: { type: 'integer', minimum: 1, maximum: 9 } } }, backdrop: { type: 'object', properties: { path: { type: ['string', 'null'] }, on: { type: 'boolean' }, opacity: { type: 'number' }, offset: { type: 'number' } } }, tab: { enum: ['hands', 'face', 'capture', 'assist'] }, menu: { enum: ['breath', 'audio', 'tools', null] }, trails: { type: 'boolean' }, fingers: { type: 'boolean' }, camera: { type: 'string' }, select: { type: ['object', 'null'] }, auto_key: { type: 'boolean' } } } },
  { name: 'export_vrma', description: 'Exporte en .vrma : path=fichier, ou to_wallpaper=true pour l’ajouter à la bibliothèque du fond d’écran (name). Elle se joue une fois placée dans le mode Vivant (outil alive).', inputSchema: { type: 'object', properties: { path: { type: 'string' }, to_wallpaper: { type: 'boolean' }, name: { type: 'string' } } } },
  { name: 'project', description: 'Projet .codieanim : new (fps, duration, mode), save (path), load (path), edit (id « lib:… » d’une animation de la bibliothèque : l’enregistrement la met à jour).', inputSchema: { type: 'object', properties: { action: { enum: ['new', 'save', 'load', 'edit'] }, id: { type: 'string' }, path: { type: 'string' }, fps: { type: 'integer' }, duration: { type: 'number' }, mode: { enum: ['ik', 'fk'] } }, required: ['action'] } },
  { name: 'link', description: 'Enchaînement de l’animation avec ce qui la précède et la suit. start / end : { id } parmi « stance:<pose du mode Vivant> », « lib:<fichier> », « builtin:<mouvement> » ou null ; start.at (0..1) = instant de l’animation quittée (1 = sa fin). Entrée libre (free_entry) : pas de clé à l’image 0, la pose du moment rejoint la première clé ; free_exit : même principe après la dernière clé. test=true joue tout l’enchaînement.', inputSchema: { type: 'object', properties: { start: { type: ['object', 'null'] }, end: { type: ['object', 'null'] }, free_entry: { type: 'boolean' }, free_exit: { type: 'boolean' }, test: { type: 'boolean' } } } },
  { name: 'alive', description: 'Mode Vivant : diagramme de nœuds (loop : boucle où le personnage reste, avec ses sorties outs par émotion et « idle » ; play : animation jouée une fois puis next ; group : animations au hasard, wait [min, max] secondes). action : get | set (config complète, enregistrée) | open | close | emotion (joue la réaction) | go (va à la boucle stance) | play (joue l’animation id dans la boucle affichée) | run (joue la branche à partir du nœud id) | select (nœud id) | auto (vie spontanée on/off) | create (ajoute un nœud à la boucle stance et ouvre une nouvelle animation nommée name, placée à l’enregistrement : geste si emotion, passage si to, sinon repos).', inputSchema: { type: 'object', properties: { action: { enum: ['get', 'set', 'open', 'close', 'emotion', 'go', 'play', 'run', 'select', 'auto', 'create'] }, config: { type: 'object' }, emotion: { type: 'string' }, stance: { type: 'string' }, to: { type: 'string' }, id: { type: 'string' }, name: { type: 'string' }, on: { type: 'boolean' } } } },
  { name: 'import_animation', description: 'Importe un .vrma, .fbx (Mixamo) ou .vmd (MikuMikuDance, converti vers le squelette VRM : IK des jambes, pose A → T) pour le retoucher, et l’ajoute à la bibliothèque (to_library=false pour ne pas l’ajouter) : une clé par image, puis simplification (reduce_tolerance degrés, 0 = aucune).', inputSchema: { type: 'object', properties: { path: { type: 'string' }, reduce_tolerance: { type: 'number' }, to_library: { type: 'boolean' } }, required: ['path'] } },
  { name: 'capture_pose_from_image', description: 'Détecte la pose d’une personne sur une image (png/jpg) et l’applique à l’image courante. parts : torso, head, arms, hands, legs.', inputSchema: { type: 'object', properties: { path: { type: 'string' }, frame, parts: { type: 'array', items: { enum: ['torso', 'head', 'arms', 'hands', 'legs'] } }, mirror: { type: 'boolean' } }, required: ['path'] } },
  { name: 'capture_video', description: 'Capture une séquence depuis une vidéo : une clé par image de la grille, à partir de start (s), sur la durée de l’animation (duration la change). reduce_tolerance simplifie ensuite.', inputSchema: { type: 'object', properties: { path: { type: 'string' }, start: { type: 'number' }, duration: { type: 'number' }, parts: { type: 'array', items: { enum: ['torso', 'head', 'arms', 'hands', 'legs'] } }, mirror: { type: 'boolean' }, reduce_tolerance: { type: 'number' } }, required: ['path'] } },
  { name: 'history', description: 'Annuler / rétablir.', inputSchema: { type: 'object', properties: { action: { enum: ['undo', 'redo'] } }, required: ['action'] } },
  { name: 'load_model', description: 'Change le modèle d’édition (.vrm). Les clés sont reciblées.', inputSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] } },
];

function readBridge() {
  try {
    const b = JSON.parse(fs.readFileSync(BRIDGE(), 'utf8'));
    try { process.kill(b.pid, 0); } catch { return null; } // process gone
    return b;
  } catch { return null; }
}

async function callEditor(tool, args) {
  const b = readBridge();
  if (!b) throw new Error('L’éditeur d’animations n’est pas ouvert. Utilisez open_editor, ou lancez « npm run studio ».');
  const r = await fetch(`http://127.0.0.1:${b.port}/call`, {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-token': b.token },
    body: JSON.stringify({ tool, args }),
  });
  const j = await r.json();
  if (j.error) throw new Error(j.error);
  return j.result;
}

async function openEditor({ hidden = false, model } = {}) {
  if (readBridge()) return { already_open: true };
  const require = createRequire(import.meta.url);
  const electron = require('electron'); // path of the binary
  const env = { ...process.env };
  if (hidden) env.CODIE_AE_HIDDEN = '1';
  if (model) env.CODIE_AE_MODEL = model;
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(electron, [path.join(HERE, 'standalone.mjs')], { env, detached: true, stdio: 'ignore', windowsHide: hidden });
  child.unref();
  for (let i = 0; i < 80; i++) {
    await new Promise(r => setTimeout(r, 250));
    if (readBridge()) {
      // Waits until the model is loaded.
      for (let j = 0; j < 80; j++) {
        try { const s = await callEditor('get_state', {}); if (s?.model_file || j > 60) return { opened: true, hidden, state: s }; } catch { /* not ready */ }
        await new Promise(r => setTimeout(r, 250));
      }
    }
  }
  throw new Error('L’éditeur ne répond pas (voir anim-editor/editor.log)');
}

async function runTool(name, args) {
  if (name === 'open_editor') return text(await openEditor(args));
  const res = await callEditor(name, args);
  if (res?.image) {
    const { image, ...rest } = res;
    const content = [{ type: 'image', data: image, mimeType: 'image/png' }];
    if (Object.keys(rest).length) content.push({ type: 'text', text: JSON.stringify(rest) });
    return { content };
  }
  return text(res);
}
const text = v => ({ content: [{ type: 'text', text: typeof v === 'string' ? v : JSON.stringify(v, null, 1) }] });

// ---- JSON-RPC over stdio ------------------------------------------------------------
const send = msg => process.stdout.write(JSON.stringify(msg) + '\n');
async function handle(msg) {
  const { id, method, params } = msg;
  const reply = result => id !== undefined && send({ jsonrpc: '2.0', id, result });
  const fail = (code, message) => id !== undefined && send({ jsonrpc: '2.0', id, error: { code, message } });
  switch (method) {
    case 'initialize':
      return reply({
        protocolVersion: params?.protocolVersion ?? '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: { name: 'codie-anim-editor', version: '0.1.0' },
        instructions: 'Éditeur d’animations de Codie Wallpaper. Commencez par get_state et list_bones (conventions d’axes). Les modifications créent des clés à l’image demandée. Vérifiez visuellement avec screenshot et la fluidité avec analyze_motion. Ne lancez pas open_editor sans hidden=true si l’utilisateur ne l’a pas demandé : la fenêtre prendrait le focus.',
      });
    case 'notifications/initialized': case 'notifications/cancelled': return;
    case 'ping': return reply({});
    case 'tools/list': return reply({ tools: TOOLS });
    case 'tools/call': {
      const { name, arguments: args } = params ?? {};
      if (!TOOLS.some(t => t.name === name)) return fail(-32602, `unknown tool: ${name}`);
      try { return reply(await runTool(name, args ?? {})); }
      catch (e) { return reply({ content: [{ type: 'text', text: `Erreur : ${e.message}` }], isError: true }); }
    }
    default:
      if (id !== undefined) fail(-32601, `unknown method: ${method}`);
  }
}

let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => {
  buf += chunk;
  let i;
  while ((i = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, i).trim();
    buf = buf.slice(i + 1);
    if (!line) continue;
    let msg;
    try { msg = JSON.parse(line); } catch { send({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'JSON invalide' } }); continue; }
    handle(msg).catch(e => process.stderr.write(`${e.stack}\n`));
  }
});
// End of stdin: we let the loop drain (process.exit here crashes libuv on Windows).
process.stdin.on('end', () => { process.exitCode = 0; });
