// Mesures Windows pour la gestion automatique des performances :
// fenêtres qui couvrent un écran, processus en cours, charge GPU par processus.
// Tout passe par koffi (Win32 + PDH) : aucun utilitaire externe, et rien de
// propre à un fabricant de carte graphique (compteurs WDDM « GPU Engine »).
import koffi from 'koffi';
import * as linux from './perf-linux.mjs';

const LINUX = process.platform === 'linux';
// Hors Windows, les fonctions Win32 sont remplacées par des coquilles jamais appelées.
const load = name => (process.platform === 'win32' ? koffi.load(name) : { func: () => () => 0 });
const user32 = load('user32.dll');
const kernel32 = load('kernel32.dll');

const RECT = koffi.struct('PERF_RECT', { left: 'int32', top: 'int32', right: 'int32', bottom: 'int32' });
const EnumProc = koffi.proto('bool __stdcall PerfEnumWindowsProc(intptr h, intptr l)');
const EnumWindows = user32.func('bool __stdcall EnumWindows(PerfEnumWindowsProc *cb, intptr l)');
const GetForegroundWindow = user32.func('intptr __stdcall GetForegroundWindow()');
const IsWindowVisible = user32.func('bool __stdcall IsWindowVisible(intptr h)');
const IsIconic = user32.func('bool __stdcall IsIconic(intptr h)');
const GetWindowRect = user32.func('bool __stdcall GetWindowRect(intptr h, _Out_ PERF_RECT *r)');
const GetWindowLongPtrW = user32.func('intptr __stdcall GetWindowLongPtrW(intptr h, int idx)');
const GetClassNameW = user32.func('int __stdcall GetClassNameW(intptr h, _Out_ uint16 *buf, int max)');
const GetWindowThreadProcessId = user32.func('uint32 __stdcall GetWindowThreadProcessId(intptr h, _Out_ uint32 *pid)');
const GetWindowTextW = user32.func('int __stdcall GetWindowTextW(intptr h, _Out_ uint16 *buf, int max)');
const OpenProcess = kernel32.func('intptr __stdcall OpenProcess(uint32 access, bool inherit, uint32 pid)');
const CloseHandle = kernel32.func('bool __stdcall CloseHandle(intptr h)');
const QueryFullProcessImageNameW = kernel32.func('bool __stdcall QueryFullProcessImageNameW(intptr h, uint32 flags, _Out_ uint16 *buf, _Inout_ uint32 *size)');
const K32EnumProcesses = kernel32.func('bool __stdcall K32EnumProcesses(_Out_ uint32 *pids, uint32 cb, _Out_ uint32 *needed)');

let DwmGetWindowAttribute = null;
try {
  DwmGetWindowAttribute = load('dwmapi.dll').func('int32 __stdcall DwmGetWindowAttribute(intptr h, uint32 attr, _Out_ uint32 *val, uint32 size)');
} catch { /* sans DWM : on ne détecte pas les fenêtres masquées (cloaked) */ }

const GWL_EXSTYLE = -20;
const WS_EX_TOOLWINDOW = 0x80n, WS_EX_TRANSPARENT = 0x20n, WS_EX_NOACTIVATE = 0x08000000n;
const DWMWA_CLOAKED = 14;
// Le bureau lui-même, la barre des tâches et les fenêtres système plein écran.
const IGNORED_CLASSES = new Set(['Progman', 'WorkerW', 'Shell_TrayWnd', 'Shell_SecondaryTrayWnd', 'Windows.UI.Core.CoreWindow', 'XamlExplorerHostIslandWindow', 'ForegroundStaging', 'MultitaskingViewFrame', 'TaskListThumbnailWnd']);

const wide = (buf, n) => String.fromCharCode(...buf.subarray(0, n));
function className(h) {
  const buf = new Uint16Array(128);
  return wide(buf, GetClassNameW(h, buf, buf.length));
}
function cloaked(h) {
  if (!DwmGetWindowAttribute) return false;
  const v = [0];
  return DwmGetWindowAttribute(h, DWMWA_CLOAKED, v, 4) === 0 && v[0] !== 0;
}
function pidOf(h) { const p = [0]; GetWindowThreadProcessId(h, p); return p[0]; }

// ---- Processus ----------------------------------------------------------------------
const nameCache = new Map(); // pid -> nom d'exécutable en minuscules (ou '')
function exeOf(pid) {
  if (nameCache.has(pid)) return nameCache.get(pid);
  let name = '';
  const h = OpenProcess(0x1000 /* PROCESS_QUERY_LIMITED_INFORMATION */, false, pid);
  if (h) {
    try {
      const buf = new Uint16Array(1024), size = [buf.length];
      if (QueryFullProcessImageNameW(h, 0, buf, size)) name = wide(buf, size[0]).split('\\').pop().toLowerCase();
    } finally { CloseHandle(h); }
  }
  nameCache.set(pid, name);
  return name;
}

// Noms (minuscules) des exécutables en cours ; le cache suit les PID vivants.
export function runningProcesses() {
  if (LINUX) return linux.runningProcesses();
  const pids = new Uint32Array(4096), needed = [0];
  if (!K32EnumProcesses(pids, pids.byteLength, needed)) return new Map();
  const alive = new Map();
  for (const pid of pids.subarray(0, needed[0] / 4)) if (pid) alive.set(pid, exeOf(pid));
  for (const pid of nameCache.keys()) if (!alive.has(pid)) nameCache.delete(pid);
  return alive; // pid -> exe
}

function titleOf(h) { const buf = new Uint16Array(256); return wide(buf, GetWindowTextW(h, buf, buf.length)); }

// Fenêtre au premier plan : { exe, title, pid } (profils de jeu).
export function foregroundWindow() {
  if (LINUX) return linux.foregroundWindow();
  const h = GetForegroundWindow();
  if (!h) return null;
  const pid = pidOf(h);
  const r = {};
  // Rectangle en pixels physiques (l'app est « per-monitor DPI aware ») : sert à recadrer la capture du jeu.
  const rect = GetWindowRect(h, r) ? { x: r.left, y: r.top, width: r.right - r.left, height: r.bottom - r.top } : null;
  return { exe: exeOf(pid), title: titleOf(h), pid, hwnd: Number(h), rect };
}

// Rectangle d'une fenêtre affichée (null si fermée, cachée ou réduite), en pixels physiques.
export function windowRect(hwnd) {
  if (LINUX) return linux.windowRect();
  if (!hwnd || !IsWindowVisible(hwnd) || IsIconic(hwnd)) return null;
  const r = {};
  return GetWindowRect(hwnd, r) ? { x: r.left, y: r.top, width: r.right - r.left, height: r.bottom - r.top } : null;
}

// Fenêtres d'applications visibles et titrées (choisir un jeu ouvert).
export function listAppWindows(ownPids = new Set()) {
  if (LINUX) return linux.listAppWindows(ownPids);
  const out = [];
  const r = {};
  const cb = koffi.register(h => {
    if (!IsWindowVisible(h) || cloaked(h)) return true;
    const ex = BigInt(GetWindowLongPtrW(h, GWL_EXSTYLE)) & 0xFFFFFFFFn;
    if (ex & WS_EX_TOOLWINDOW) return true;
    const title = titleOf(h);
    if (!title || IGNORED_CLASSES.has(className(h))) return true;
    if (GetWindowRect(h, r) && (r.right - r.left < 200 || r.bottom - r.top < 150)) return true;
    const pid = pidOf(h);
    if (ownPids.has(pid)) return true;
    out.push({ exe: exeOf(pid), title, pid });
    return true;
  }, koffi.pointer(EnumProc));
  try { EnumWindows(cb, 0); } finally { koffi.unregister(cb); }
  return out;
}

export function foregroundExe() {
  if (LINUX) return linux.foregroundExe();
  const h = GetForegroundWindow();
  return h ? exeOf(pidOf(h)) : '';
}

// ---- Fenêtres qui couvrent l'écran du fond d'écran -------------------------------------
// monitor / work : rectangles en pixels physiques { x, y, width, height }.
// Renvoie { fullscreen, covered, window } : une fenêtre visible couvre tout
// l'écran (plein écran) ou toute la zone de travail (fenêtre agrandie).
export function coverage(monitor, work, ownPids = new Set()) {
  if (LINUX) return linux.coverage(monitor, work, ownPids);
  const r = {};
  let fullscreen = null, covered = null;
  const covers = (a, b) => r.left <= b.x + 2 && r.top <= b.y + 2 && r.right >= b.x + b.width - 2 && r.bottom >= b.y + b.height - 2 && a;
  const cb = koffi.register(h => {
    if (!IsWindowVisible(h) || IsIconic(h)) return true;
    if (!GetWindowRect(h, r)) return true;
    if (r.right - r.left < 200 || r.bottom - r.top < 200) return true;
    const full = covers(true, monitor), maxed = !full && covers(true, work);
    if (!full && !maxed) return true;
    const ex = BigInt(GetWindowLongPtrW(h, GWL_EXSTYLE)) & 0xFFFFFFFFn;
    // Surcouches transparentes (GeForce, Steam, Discord…) et palettes d'outils.
    if (ex & (WS_EX_TOOLWINDOW | WS_EX_TRANSPARENT | WS_EX_NOACTIVATE)) return true;
    if (IGNORED_CLASSES.has(className(h)) || cloaked(h)) return true;
    const pid = pidOf(h);
    if (ownPids.has(pid)) return true;
    const info = { exe: exeOf(pid), cls: className(h) };
    if (full) { fullscreen ??= info; covered ??= info; } else covered ??= info;
    return !fullscreen; // on s'arrête dès qu'un plein écran est trouvé
  }, koffi.pointer(EnumProc));
  try { EnumWindows(cb, 0); } finally { koffi.unregister(cb); }
  return { fullscreen: !!fullscreen, covered: !!covered, window: fullscreen ?? covered };
}

// ---- Charge GPU (compteurs Windows « GPU Engine ») ---------------------------------------
// Instances : pid_1234_luid_0x…_0x…_phys_0_eng_3_engtype_3D. Les moteurs sont
// indépendants : la charge d'une carte est celle de son moteur le plus occupé.
let pdh = null;
function loadPdh() {
  if (pdh) return pdh;
  const lib = koffi.load('pdh.dll');
  const Item = koffi.struct('PERF_PDH_ITEM', { name: 'str16', status: 'uint32', value: 'double' });
  pdh = {
    Item,
    open: lib.func('uint32 __stdcall PdhOpenQueryW(str16 src, uintptr user, _Out_ intptr *q)'),
    add: lib.func('uint32 __stdcall PdhAddEnglishCounterW(intptr q, str16 path, uintptr user, _Out_ intptr *c)'),
    collect: lib.func('uint32 __stdcall PdhCollectQueryData(intptr q)'),
    array: lib.func('uint32 __stdcall PdhGetFormattedCounterArrayW(intptr c, uint32 fmt, _Inout_ uint32 *size, _Out_ uint32 *count, void *buf)'),
    close: lib.func('uint32 __stdcall PdhCloseQuery(intptr q)'),
  };
  return pdh;
}
const PDH_MORE_DATA = 0x800007D2;
const PDH_FMT_DOUBLE = 0x200, PDH_FMT_NOCAP100 = 0x8000;
const INSTANCE = /pid_(\d+)_luid_(0x[0-9a-f]+_0x[0-9a-f]+)_phys_\d+_eng_\d+_engtype_(.*)$/i;

export class GpuCounters {
  constructor() { this.q = null; this.c = null; this.error = null; this.linux = LINUX ? new linux.LinuxGpu() : null; }

  open() {
    if (this.q) return true;
    try {
      const p = loadPdh(), q = [0], c = [0];
      let st = p.open(null, 0, q);
      if (st) throw new Error(`PdhOpenQuery 0x${(st >>> 0).toString(16)}`);
      st = p.add(q[0], '\\GPU Engine(*)\\Utilization Percentage', 0, c);
      if (st) { p.close(q[0]); throw new Error(`compteurs GPU absents (0x${(st >>> 0).toString(16)})`); }
      this.q = q[0]; this.c = c[0];
      p.collect(this.q); // première mesure : référence pour la suivante
      this.error = null;
      return true;
    } catch (e) { this.error = e.message; return false; }
  }

  close() {
    this.linux?.reset();
    if (this.q) loadPdh().close(this.q);
    this.q = this.c = null;
  }

  // { load, adapters: Map(luid -> %), byPid: Map(pid -> %) }, sans les PID exclus ; null si indisponible.
  sample(excludePids = new Set()) {
    if (this.linux) return aggregate(this.linux.items(), excludePids);
    if (!this.open()) return null;
    const p = pdh;
    if (p.collect(this.q)) return null;
    const size = [0], count = [0];
    let st = p.array(this.c, PDH_FMT_DOUBLE | PDH_FMT_NOCAP100, size, count, null);
    if (st !== PDH_MORE_DATA || !size[0]) return { load: 0, adapters: new Map(), byPid: new Map() };
    const mem = koffi.alloc('uint8', size[0]);
    try {
      st = p.array(this.c, PDH_FMT_DOUBLE | PDH_FMT_NOCAP100, size, count, mem);
      if (st) return null;
      return aggregate(koffi.decode(mem, p.Item, count[0]), excludePids);
    } finally { koffi.free(mem); }
  }
}

// Exporté pour les tests : items = [{ name, status, value }].
export function aggregate(items, excludePids = new Set()) {
  const engines = new Map(); // luid|engtype -> %
  const perPid = new Map();  // pid -> Map(engtype -> %)
  for (const it of items) {
    if (it.status > 1 || !(it.value > 0)) continue;
    const m = INSTANCE.exec(it.name);
    if (!m) continue;
    const pid = Number(m[1]);
    if (excludePids.has(pid)) continue;
    const key = `${m[2]}|${m[3]}`;
    engines.set(key, (engines.get(key) ?? 0) + it.value);
    const pe = perPid.get(pid) ?? new Map();
    pe.set(key, (pe.get(key) ?? 0) + it.value);
    perPid.set(pid, pe);
  }
  const adapters = new Map();
  for (const [key, v] of engines) {
    const luid = key.split('|')[0];
    adapters.set(luid, Math.max(adapters.get(luid) ?? 0, Math.min(100, v)));
  }
  const byPid = new Map();
  for (const [pid, pe] of perPid) byPid.set(pid, Math.min(100, Math.max(...pe.values())));
  return { load: Math.max(0, ...adapters.values()), adapters, byPid };
}
