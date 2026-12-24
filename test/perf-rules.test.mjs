import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluate, newPerfState, perfConfig, needs, normalizeExe, GPU_ENTER_MS, GPU_RESUME_MS } from '../src/main/perf-rules.mjs';
import { aggregate } from '../src/main/perf-native.mjs';

const base = (over = {}) => ({ now: 0, locked: false, suspended: false, onBattery: false, coverage: null, foreground: '', processes: new Map(), gpu: { load: 0, byPid: new Map() }, ...over });

test('normalise les noms d’exécutables', () => {
  assert.equal(normalizeExe('C:\\Program Files\\Blender\\Blender.exe'), 'blender.exe');
  assert.equal(normalizeExe('"ollama"'), process.platform === 'win32' ? 'ollama.exe' : 'ollama');
  assert.equal(normalizeExe('  '), '');
});

test('configuration : seuil borné, applications nettoyées', () => {
  const c = perfConfig({ gpuThreshold: 5, apps: [{ exe: 'Code' }, { exe: '' }, { exe: 'x.exe', when: 'bogus' }] });
  assert.equal(c.gpuThreshold, 20);
  assert.deepEqual(c.apps, [{ exe: process.platform === 'win32' ? 'code.exe' : 'code', when: 'running' }, { exe: 'x.exe', when: 'running' }]);
  assert.deepEqual(needs(perfConfig({ enabled: false })), { windows: false, processes: false, foreground: false, gpu: false, power: false });
});

test('plein écran et fenêtre agrandie : pause immédiate, reprise immédiate', () => {
  const cfg = perfConfig(), st = newPerfState();
  let r = evaluate(cfg, base({ coverage: { fullscreen: true, covered: true, window: { exe: 'game.exe' } } }), st);
  assert.deepEqual(r, { paused: true, reason: 'fullscreen', detail: 'game.exe' });
  r = evaluate(cfg, base({ now: 1000, coverage: { fullscreen: false, covered: true, window: { exe: 'chrome.exe' } } }), st);
  assert.equal(r.reason, 'covered');
  r = evaluate(cfg, base({ now: 2000, coverage: { fullscreen: false, covered: false } }), st);
  assert.equal(r.paused, false);
  r = evaluate(perfConfig({ covered: false }), base({ coverage: { fullscreen: false, covered: true } }), st);
  assert.equal(r.paused, false);
});

test('charge GPU : délai d’entrée puis reprise retardée sous un seuil plus bas', () => {
  const cfg = perfConfig({ gpuThreshold: 75 }), st = newPerfState();
  const at = (now, load) => evaluate(cfg, base({ now, gpu: { load, byPid: new Map() } }), st);
  assert.equal(at(0, 90).paused, false);
  assert.equal(at(GPU_ENTER_MS - 1, 90).paused, false);
  assert.equal(at(GPU_ENTER_MS, 90).reason, 'gpu');
  // Creux à 60 % (au-dessus du seuil de reprise, 50 %) : toujours en pause.
  assert.equal(at(10000, 60).paused, true);
  // Sous 50 % mais pas assez longtemps.
  assert.equal(at(11000, 20).paused, true);
  assert.equal(at(11000 + GPU_RESUME_MS - 1, 20).paused, true);
  assert.equal(at(11000 + GPU_RESUME_MS, 20).paused, false);
});

test('pic bref de charge GPU : pas de pause', () => {
  const cfg = perfConfig(), st = newPerfState();
  evaluate(cfg, base({ now: 0, gpu: { load: 99, byPid: new Map() } }), st);
  evaluate(cfg, base({ now: 1000, gpu: { load: 10, byPid: new Map() } }), st);
  assert.equal(evaluate(cfg, base({ now: 5000, gpu: { load: 99, byPid: new Map() } }), st).paused, false);
});

test('application en cours ou au premier plan', () => {
  const cfg = perfConfig({ gpu: false, apps: [{ exe: 'blender.exe', when: 'running' }, { exe: 'code.exe', when: 'foreground' }] });
  const st = newPerfState();
  assert.deepEqual(evaluate(cfg, base({ processes: new Map([[1, 'blender.exe']]) }), st), { paused: true, reason: 'app', detail: 'blender.exe' });
  assert.equal(evaluate(cfg, base({ processes: new Map([[2, 'code.exe']]) }), st).paused, false);
  assert.equal(evaluate(cfg, base({ foreground: 'Code.exe' }), st).detail, 'code.exe');
});

test('application « quand elle utilise le GPU » : Ollama ouvert mais inactif ne compte pas', () => {
  const cfg = perfConfig({ gpu: false, apps: [{ exe: 'ollama.exe', when: 'gpu' }] }), st = newPerfState();
  const procs = new Map([[42, 'ollama.exe'], [7, 'game.exe']]);
  const at = (now, ollama, game = 0) => evaluate(cfg, base({ now, processes: procs, gpu: { load: Math.max(ollama, game), byPid: new Map([[42, ollama], [7, game]]) } }), st);
  assert.equal(at(0, 0, 90).paused, false);
  assert.equal(at(10000, 0, 90).paused, false);
  at(20000, 60);
  assert.deepEqual(at(20000 + GPU_ENTER_MS, 60), { paused: true, reason: 'appGpu', detail: 'ollama.exe' });
  assert.equal(at(30000, 0).paused, true);
  assert.equal(at(30000 + GPU_RESUME_MS, 0).paused, false);
});

test('session verrouillée et batterie', () => {
  const st = newPerfState();
  assert.equal(evaluate(perfConfig(), base({ locked: true }), st).reason, 'locked');
  assert.equal(evaluate(perfConfig(), base({ onBattery: true }), st).paused, false);
  assert.equal(evaluate(perfConfig({ battery: true }), base({ onBattery: true }), st).reason, 'battery');
  assert.equal(evaluate(perfConfig({ enabled: false }), base({ locked: true }), st).paused, false);
});

test('compteurs GPU : moteur le plus chargé par carte, sans le fond d’écran', () => {
  const n = (pid, luid, eng, type) => `pid_${pid}_luid_0x00000000_${luid}_phys_0_eng_${eng}_engtype_${type}`;
  const items = [
    { name: n(10, '0x1', 0, '3D'), status: 0, value: 30 },
    { name: n(11, '0x1', 0, '3D'), status: 0, value: 25 },
    { name: n(12, '0x1', 5, 'Compute_0'), status: 0, value: 70 },
    { name: n(99, '0x1', 0, '3D'), status: 0, value: 40 },   // le fond d'écran lui-même
    { name: n(13, '0x2', 0, '3D'), status: 0, value: 10 },
    { name: n(14, '0x1', 1, 'Copy'), status: 3, value: 100 }, // mesure invalide
  ];
  const r = aggregate(items, new Set([99]));
  assert.equal(r.load, 70);
  assert.equal(r.adapters.get('0x00000000_0x1'), 70);
  assert.equal(r.adapters.get('0x00000000_0x2'), 10);
  assert.equal(r.byPid.get(12), 70);
  assert.equal(r.byPid.has(99), false);
});
