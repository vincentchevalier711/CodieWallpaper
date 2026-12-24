// Équivalents Linux de perf-native.mjs : processus par /proc, fenêtres signalées
// par le script KWin, charge GPU par fdinfo (AMD, Intel) ou nvidia-smi.
import fs from 'node:fs';
import { execFile } from 'node:child_process';
import { openWindows } from './linux-windows.mjs';

const nameCache = new Map();
// Nom du programme (argv[0]), y compris « Z:\…\jeu.exe » sous Wine / Proton.
export function exeName(cmdline) {
  return (cmdline.split('\0')[0] ?? '').split(/[\\/]/).pop().toLowerCase();
}
function exeOf(pid) {
  if (!pid) return '';
  if (nameCache.has(pid)) return nameCache.get(pid);
  let name = '';
  try { name = exeName(fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8')); } catch { /* terminé */ }
  nameCache.set(pid, name);
  return name;
}
const pids = () => fs.readdirSync('/proc').filter(d => /^\d+$/.test(d)).map(Number);

export function runningProcesses() {
  const alive = new Map(pids().map(pid => [pid, exeOf(pid)]));
  for (const pid of nameCache.keys()) if (!alive.has(pid)) nameCache.delete(pid);
  return alive;
}

const info = w => ({ exe: exeOf(w.pid), title: w.title, pid: w.pid, hwnd: 0, rect: w.rect });
export function foregroundWindow() { const w = openWindows().find(x => x.active); return w ? info(w) : null; }
export function foregroundExe() { return foregroundWindow()?.exe ?? ''; }
export function windowRect() { return null; }
export function listAppWindows(ownPids = new Set()) { return openWindows().filter(w => !ownPids.has(w.pid) && w.title).map(info); }

export function coverage(monitor, _work, ownPids = new Set()) {
  let fullscreen = null, covered = null;
  for (const w of openWindows()) {
    if (ownPids.has(w.pid) || !(w.fullscreen || w.maximized)) continue;
    const x = w.rect.x + w.rect.width / 2, y = w.rect.y + w.rect.height / 2;
    if (x < monitor.x || x >= monitor.x + monitor.width || y < monitor.y || y >= monitor.y + monitor.height) continue;
    const hit = { exe: exeOf(w.pid), cls: w.app };
    if (w.fullscreen) fullscreen ??= hit; else covered ??= hit;
  }
  return { fullscreen: !!fullscreen, covered: !!(fullscreen || covered), window: fullscreen ?? covered };
}

// fdinfo d'un client DRM : temps cumulé (ns) par moteur.
export function parseFdinfo(text) {
  const out = { client: null, pdev: '', engines: {} };
  for (const line of text.split('\n')) {
    const [k, v] = line.split(/:\s+/);
    if (k === 'drm-client-id') out.client = v;
    else if (k === 'drm-pdev') out.pdev = v;
    else if (k?.startsWith('drm-engine-') && !k.startsWith('drm-engine-capacity-')) out.engines[k.slice(11)] = Number.parseInt(v, 10) || 0;
  }
  return out;
}
function readClients() {
  const clients = new Map(); // pdev|client -> { pid, pdev, engines }
  for (const pid of pids()) {
    let fds;
    try { fds = fs.readdirSync(`/proc/${pid}/fd`); } catch { continue; } // autre utilisateur
    for (const fd of fds) {
      try {
        if (!fs.readlinkSync(`/proc/${pid}/fd/${fd}`).startsWith('/dev/dri/')) continue;
        const c = parseFdinfo(fs.readFileSync(`/proc/${pid}/fdinfo/${fd}`, 'utf8'));
        if (c.client) clients.set(`${c.pdev}|${c.client}`, { pid, ...c });
      } catch { /* fermé entre-temps */ }
    }
  }
  return clients;
}

export class LinuxGpu {
  constructor() { this.prev = null; this.at = 0; this.nvidia = []; this.busy = false; this.noNvidia = false; }
  reset() { this.prev = null; }

  // Éléments au format des compteurs Windows, pour la même agrégation.
  items() {
    const now = process.hrtime.bigint(), clients = readClients(), out = [];
    if (this.prev) {
      const ns = Number(now - this.at);
      for (const [key, c] of clients) {
        const old = this.prev.get(key);
        if (!old) continue;
        const [, dom = '0', bus = '0'] = /^([0-9a-f]+):([0-9a-f]+)/i.exec(c.pdev) ?? [];
        for (const [engine, t] of Object.entries(c.engines)) {
          out.push(item(c.pid, `0x${dom}_0x${bus}`, engine, Math.max(0, t - (old.engines[engine] ?? t)) / ns * 100));
        }
      }
    }
    this.prev = clients; this.at = now;
    this.#pollNvidia();
    return out.concat(this.nvidia);
  }

  // Le pilote propriétaire NVIDIA ne remplit pas fdinfo.
  #pollNvidia() {
    if (this.busy || this.noNvidia) return;
    this.busy = true;
    execFile('nvidia-smi', ['pmon', '-c', '1', '-s', 'u'], { timeout: 5000 }, (e, stdout) => {
      this.busy = false;
      if (e) { this.noNvidia = e.code === 'ENOENT'; this.nvidia = []; return; }
      this.nvidia = String(stdout).split('\n').filter(l => /^\s*\d/.test(l)).map(l => {
        const [gpu, pid, , sm] = l.trim().split(/\s+/);
        return item(Number(pid), `0x0_0x${gpu}`, 'nvidia', Number(sm) || 0);
      });
    });
  }
}
const item = (pid, luid, engine, value) => ({ name: `pid_${pid}_luid_${luid}_phys_0_eng_0_engtype_${engine}`, status: 0, value });
