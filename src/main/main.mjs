import { app, BrowserWindow, WebContentsView, webContents, ipcMain, Menu, Tray, nativeImage, nativeTheme, safeStorage, screen, dialog, shell, globalShortcut, powerMonitor, Notification } from 'electron';
import { execFile, spawn } from 'node:child_process';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Device, appHome, loadDevice, saveDevice, setProtector, listDevices, activateDevice, forgetDevice, renameDevice } from '../shared/device.mjs';
import * as vault from './vault.mjs';
import { UpdateService } from './updates.mjs';
import { latestNews, newsToShow } from '../shared/whats-new.mjs';
import { discoverPods } from '../shared/discovery.mjs';
import { exportModel, importLocalVrm, listCustomModels, listLocalVrms } from '../shared/models.mjs';
import { aliveReplaced, registerStudioScheme, setupStudio, openStudio } from './studio.mjs';
import { foolPrompt } from '../shared/fool-react.mjs';
import { attachToDesktop, currentWallpaperPath, desktopStatus, moveInDesktop, squareCorners } from './desktop.mjs';
import { DesktopWatch } from './desktop-watch.mjs';
import { SCREENS_DEFAULTS, ScreenRelay, sceneOf, screensConfig, withScene, withoutScene } from './screens.mjs';
import { AnimationLibrary } from './animations.mjs';
import { dataUrl, readShipped, readZip, safeName, shippedPacks } from './packs.mjs';
import { AliveFile } from './alive-file.mjs';
import { ChatService } from './chat.mjs';
import { CharacterService } from './character.mjs';
import { SceneStore, SCENE_EXT, kindOf } from './scenes.mjs';
import { ScreenShare, toJpeg, defaultPrompt, defaultTwitchPrompt } from './screen-share.mjs';
import { DEFAULT_BOTS } from './twitch.mjs';
import { Overlay } from './overlay.mjs';
import { ObsCharacter, OBS_DEFAULTS } from './obs-character.mjs';
import { PerformanceMonitor } from './performance.mjs';
import { startLightsBridge } from './lights-bridge.mjs';
import { MicService, MIC_DEFAULTS } from './mic.mjs';
import { GameCompanion } from './game-companion.mjs';
import { ToolHost } from './tool-host.mjs';
import { PodEvents } from './pod-events.mjs';
import { PodFollow } from './pod-follow.mjs';
import { decideMemory } from '../shared/memory-mode.mjs';
import { recap } from '../shared/offline-context.mjs';
import { McpManager, riskOf, defaultPerm, normSecret, coerceArgs } from './mcp-host.mjs';
import { parseMcpConfig } from '../shared/mcp-config.mjs';
import { runAgent } from './agents.mjs';
import { TwitchBot, twitchDeviceStart, twitchDeviceWait, YouTubeChat, KickChat, StreamerBot } from './platforms.mjs';
import { listAppWindows } from './perf-native.mjs';
import { KwinBridge } from './kwin-bridge.mjs';
import { setStacking } from './x11-state.mjs';
import { linuxStartsAtLogin, linuxSetStartAtLogin, usesPortal, portalCapture, portalForget } from './linux-desktop.mjs';
import { detectEmotion, parseModelEmotion, FACE } from '../shared/emotions.mjs';
import { PERF_DEFAULTS, normalizeExe } from './perf-rules.mjs';
import { DemoDevice, prepareDemoHome } from './demo.mjs';
import { t, setLanguage, resolveLanguage, getLanguage, getDictionary, LANGUAGES } from '../shared/i18n.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const R = f => path.join(here, '..', 'renderer', f);
const PRELOAD = path.join(here, '..', 'preload', 'preload.cjs');
const SETTINGS = () => path.join(appHome(), 'settings.json');

// Single instance: the second one asks the first to open the settings.
// Electron's data (including the Windows encryption key) goes into the same folder
// as the application's, whatever its installed name.
app.setPath('userData', appHome());
// Same identifier as the installed shortcut: Windows requires it to show notifications.
if (process.platform === 'win32' && app.isPackaged) app.setAppUserModelId('community.codie.wallpaper');
const LINUX = process.platform === 'linux';
const WIN = process.platform === 'win32';
const KDE = LINUX && /KDE/i.test(process.env.XDG_CURRENT_DESKTOP ?? '');
const KWIN = KDE && !!process.env.WAYLAND_DISPLAY;
const ICON = path.join(here, '..', '..', 'build', WIN ? 'icon.ico' : 'icon.png');
if (LINUX) {
  // Global shortcuts on Wayland: desktop portal.
  app.commandLine.appendSwitch('enable-features', 'GlobalShortcutsPortal');
  // Outside Plasma, only X11 (or XWayland) lets us place the character window;
  // this choice is made before startup, hence the relaunch.
  if (!KDE && process.env.WAYLAND_DISPLAY && !process.argv.some(a => a.startsWith('--ozone-platform'))) {
    spawn(process.env.APPIMAGE || process.execPath, [...process.argv.slice(1), '--ozone-platform=x11'], { detached: true, stdio: 'inherit' }).unref();
    app.exit(0);
  }
}
// Automatic screenshots (CODIE_WP_SHOTS=folder): hidden windows, nothing on the desktop.
const SHOTS = process.env.CODIE_WP_SHOTS || null;
if (SHOTS) process.env.CODIE_WP_HIDDEN = '1';
if (!app.requestSingleInstanceLock()) app.exit(0);
registerStudioScheme();

const DEFAULTS = {
  model: null,            // { vrm, character, outfit, slot, cloth }
  followPod: true,        // the wallpaper follows the character and outfit chosen on the Pod
  podCharacter: null,     // last state followed: { device, slot, cloth }
  displayId: null,        // wallpaper screen (null = primary)
  displayLabel: null,     // name of the chosen monitor, in case its id changes (driver, cable)
  screens: { ...SCREENS_DEFAULTS }, // several screens (Windows): see screens.mjs
  updates: 'auto',        // updates: auto | notify (only warn) | off
  seenVersion: null,      // last version whose news were shown (or first one installed)
  startAtLogin: false,    // launch at system startup (reflects the system setting)
  floating: false,        // Windows: character in a floating window instead of the wallpaper (Linux: always)
  offsetX: 0.25,          // -1..1, fraction of the width
  offsetY: 0,             // -1..1, fraction of the height
  zoom: 1,                // 0.3..4
  rotationY: 0,           // degrees
  lookAtCursor: true,
  turnHead: true,         // the head turns a little towards the cursor, on top of the pose
  gazeDistance: 0.5,      // 0.1..0.9, share of the character-camera distance; smaller = reacts more
  background: { type: 'wallpaper', value: null }, // wallpaper | color | image
  fps: 30,
  animLiveliness: 1,      // 0.5 calm … 2 lively
  animGreet: true,        // greets when the cursor gets close
  speech: 'client',       // voice: client (PC) | device (Pod) | none
  scene: null,            // active staging (id); null = simple background
  language: 'auto',       // interface language: auto | fr | en | ja | zh-CN | es | it | de | pt | ko
  voiceVolume: 1,
  // Automatic pause: fullscreen, window hiding the background, chosen apps, GPU load.
  performance: { ...PERF_DEFAULTS },
  // PC microphone (the Pod transcribes): mode, shortcut, interruption.
  voiceInput: { ...MIC_DEFAULTS },
  // Fool's game: opponent level, character reactions (Pod turns).
  fool: { level: 'normal', react: false },
  // Character alone on a transparent background, for an OBS browser source.
  obsCharacter: { ...OBS_DEFAULTS },
  // Streaming mode: screen commented and/or Twitch chat, subtitles for OBS.
  screenShare: {
    watchScreen: true, sourceId: null, interval: 25, sensitivity: 8, keepHistory: false, prompt: '',
    twitch: {
      enabled: false, channel: '', cooldown: 20, batch: 3, minRole: 'all', onlyMentions: false, ignoreCommands: true,
      ignoreUsers: DEFAULT_BOTS, blockWords: '', userCooldown: 60, attachScreen: true, events: true, nicknames: '', prompt: '',
    },
    overlay: { enabled: false, port: 7827 },
  },
};

const ANIM_DIR = () => path.join(appHome(), 'animations');
let library = null;
let animationList = [];
let animWatchTimer = null;
function animationsChanged() {
  toWalls('animations:changed');
  obsChar?.emit('animations:changed');
  controlWin?.webContents.send('animations:library', library.list());
}
// Diagram of the Alive mode: read by the wallpaper, the scene preview and OBS.
const aliveFile = new AliveFile(path.join(appHome(), 'alive.json'), { library: () => library?.list() ?? [], settings: () => settings, t: s => t(s) });
function aliveChanged() {
  for (const w of webContents.getAllWebContents()) if (!w.isDestroyed()) w.send('alive:changed');
  obsChar?.emit('alive:changed');
}
function watchAnimations() {
  library = new AnimationLibrary(ANIM_DIR());
  fs.watch(ANIM_DIR(), { recursive: true }, (_ev, name) => {
    if (name && /library\.json$/i.test(name)) return;
    clearTimeout(animWatchTimer);
    animWatchTimer = setTimeout(animationsChanged, 800);
  });
}

let settings = { ...DEFAULTS };
// No settings file: real first launch (default scene, welcome).
const FIRST_LAUNCH = !fs.existsSync(SETTINGS());
try { settings = { ...DEFAULTS, ...JSON.parse(fs.readFileSync(SETTINGS(), 'utf8')) }; } catch { /* first launch */ }
let saveTimer = null;
let statusTimer = null;
function saveSettings() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    fs.mkdirSync(appHome(), { recursive: true });
    fs.writeFileSync(SETTINGS(), JSON.stringify(settings, null, 2));
  }, 300);
}

let welcomeWin = null, newsWin = null;
let wallpaperWin = null, controlWin = null, chatWin = null, charWin = null, editorWin = null, previewView = null, tray = null, desktopMode = null;

// ---- Modern windows -----------------------------------------------------
// No classic title bar: the Windows Minimize / Maximize / Close buttons are drawn
// by the system in the corner (with the Windows 11 snap layouts) and the
// background uses Mica on Windows 11 22H2+.
const winBuild = Number(os.release().split('.')[2] || 0);
const MICA = process.platform === 'win32' && winBuild >= 22621;
const TITLEBAR_H = 40;
const overlay = () => ({
  color: '#00000000',
  symbolColor: nativeTheme.shouldUseDarkColors ? '#ececf1' : '#1b1b22',
  height: TITLEBAR_H,
});
const modernWindows = new Set();
// inactive: shown without taking the focus (nobody asked for it).
function modernWindow({ inactive = false, ...opts }) {
  const dark = nativeTheme.shouldUseDarkColors;
  const win = new BrowserWindow({
    show: false,
    autoHideMenuBar: true,
    titleBarStyle: 'hidden',
    titleBarOverlay: overlay(),
    ...(MICA ? { backgroundMaterial: 'mica', backgroundColor: '#00000000' } : { backgroundColor: dark ? '#1c1c22' : '#f3f3f6' }),
    icon: ICON,
    webPreferences: { preload: PRELOAD },
    ...opts,
  });
  win.setMenu(null);
  modernWindows.add(win);
  win.on('closed', () => modernWindows.delete(win));
  // Debugging: CODIE_WP_HIDDEN=1 keeps the windows hidden (off-screen captures,
  // without stealing focus) with an opaque background imitating dark Mica.
  if (process.env.CODIE_WP_HIDDEN) {
    win.setBackgroundColor(dark ? '#202027' : '#f3f3f6');
    win.webContents.on('console-message', (_e, level, message, line, source) => {
      if (level >= 2) fs.appendFileSync(path.join(appHome(), 'wallpaper.log'), `${new Date().toISOString()} [${opts.title} ${level}] ${message} (${path.basename(source || '')}:${line})\n`);
    });
  }
  else win.once('ready-to-show', () => (inactive ? win.showInactive() : win.show()));
  return win;
}
nativeTheme.on('updated', () => {
  for (const w of modernWindows) if (!w.isDestroyed()) w.setTitleBarOverlay(overlay());
});
let device = null;

function wallpaperBackground() {
  const bg = settings.background ?? {};
  if (bg.type === 'color') return { type: 'color', value: bg.value || '#1b1d2a' };
  if (bg.type === 'video' && bg.value && fs.existsSync(bg.value)) {
    return { type: 'video', value: pathToFileURL(bg.value).href, rate: bg.rate ?? 1 };
  }
  const file = bg.type === 'image' ? bg.value : currentWallpaperPath();
  return file && fs.existsSync(file) ? { type: 'image', value: pathToFileURL(file).href } : { type: 'color', value: '#1b1d2a' };
}

// Chosen screen, or null if it is not (yet) plugged in or detected.
function chosenDisplay() {
  if (settings.displayId == null) return null;
  const all = screen.getAllDisplays();
  const byId = all.find(d => d.id === settings.displayId);
  if (byId) return byId;
  const byLabel = settings.displayLabel ? all.filter(d => d.label === settings.displayLabel) : [];
  return byLabel.length === 1 ? byLabel[0] : null;
}
function targetDisplay() {
  return chosenDisplay() ?? screen.getPrimaryDisplay();
}

// At Windows startup, the second screen may be detected a few seconds after the
// application starts: we wait for it to arrive instead of staying on the primary
// screen.
let displayWaitTimer = null;
function waitForChosenDisplay() {
  clearInterval(displayWaitTimer);
  if (settings.displayId == null || chosenDisplay()) return;
  const until = Date.now() + 3 * 60_000;
  displayWaitTimer = setInterval(() => {
    if (chosenDisplay()) { clearInterval(displayWaitTimer); placeWallpaper(); }
    else if (Date.now() > until) clearInterval(displayWaitTimer);
  }, 2000);
}

// Launch at Windows startup. In development, electron.exe receives the app folder.
const loginItemOpts = () => app.isPackaged
  ? { args: ['--autostart'] }
  : { path: process.execPath, args: [app.getAppPath(), '--autostart'] };
// executableWillLaunchAtLogin takes into account disabling in the Task Manager.
function isStartAtLogin() {
  if (LINUX) return linuxStartsAtLogin();
  const s = app.getLoginItemSettings(loginItemOpts());
  return !!(s.executableWillLaunchAtLogin ?? s.openAtLogin);
}
function setStartAtLogin(on) { if (LINUX) return linuxSetStartAtLogin(on); app.setLoginItemSettings({ openAtLogin: !!on, enabled: !!on, ...loginItemOpts() }); }

// Physical rectangle of the chosen screen, relative to the top-left corner of the
// virtual screen (origin of the WorkerW).
function physicalBounds(d) {
  if (!WIN) return d.bounds;
  const all = screen.getAllDisplays().map(x => screen.dipToScreenRect(null, x.bounds));
  const minX = Math.min(...all.map(r => r.x)), minY = Math.min(...all.map(r => r.y));
  const r = screen.dipToScreenRect(null, d.bounds);
  return { x: r.x - minX, y: r.y - minY, width: r.width, height: r.height };
}

// ---- Floating character ---------------------------------------------------------------
// The system wallpaper is not replaced: a transparent window, moved with the mouse,
// shows only the character. Always on Linux, optional on Windows.
const floating = () => LINUX || !!settings.floating;
const CHARACTER_TITLE = 'Codie Character';
const CHARACTER_SIZES = { s: [300, 500], m: [420, 700], l: [600, 1000] };
let kwinBridge = null, characterRect = null, characterRev = 0;

function characterGeometry() {
  const area = targetDisplay().workArea;
  const [width, height] = CHARACTER_SIZES[settings.characterSize] ?? CHARACTER_SIZES.m;
  const h = Math.min(height, area.height), pos = settings.characterPos;
  // Position kept if it is still visible; otherwise, bottom right of the chosen screen.
  const visible = pos && screen.getAllDisplays().some(d => pos.x + width / 2 >= d.bounds.x && pos.x + width / 2 < d.bounds.x + d.bounds.width && pos.y + h / 2 >= d.bounds.y && pos.y + h / 2 < d.bounds.y + d.bounds.height);
  return { x: visible ? pos.x : area.x + area.width - width - 40, y: visible ? pos.y : area.y + area.height - h, width, height: h };
}
function rememberCharacter(rect) {
  // Moving animates the physics (hair, clothes) of the model.
  const dx = rect.x - (characterRect?.x ?? rect.x), dy = rect.y - (characterRect?.y ?? rect.y);
  if (dx || dy) wallpaperWin?.webContents.send('window:move', { dx, dy });
  characterRect = rect;
  if (settings.characterPos?.x === rect.x && settings.characterPos?.y === rect.y) return;
  settings.characterPos = { x: rect.x, y: rect.y };
  saveSettings();
}
// Framing specific to the window: character centred, no scenery nor background.
const overlayState = s => (floating() ? { ...s, settings: { ...s.settings, offsetX: 0, offsetY: 0, scene: null }, background: { type: 'transparent' }, scene: null } : s);
// A scene has its own gaze setting for each position (and its layers follow the mouse).
const wantsCursor = () => settings.lookAtCursor || ((!!settings.scene || extraWalls.size > 0) && !floating());
function sendCursor(p, b, win = wallpaperWin) {
  win?.webContents.send('cursor', { x: (p.x - b.x) / b.width, y: (p.y - b.y) / b.height });
}

function createCharacterOverlay() {
  const g = characterGeometry();
  characterRect = g;
  characterRev++;
  const win = wallpaperWin = new BrowserWindow({
    ...g, title: CHARACTER_TITLE, transparent: true, frame: false, hasShadow: false, resizable: false, maximizable: false,
    // thickFrame: without it, Windows keeps an invisible 8 px border around the window.
    fullscreenable: false, skipTaskbar: true, thickFrame: false, show: false, backgroundColor: '#00000000', icon: ICON,
    webPreferences: { preload: PRELOAD, backgroundThrottling: false, autoplayPolicy: 'no-user-gesture-required' },
  });
  win.setMenu(null);
  // Windows: a right click on a drag region would open the system menu (with "Close").
  win.on('system-context-menu', e => e.preventDefault());
  win.on('page-title-updated', e => e.preventDefault()); // the KWin script recognises the window by its title
  win.on('closed', () => { if (wallpaperWin === win) wallpaperWin = null; });
  win.webContents.on('console-message', (_e, level, message, line, source) => {
    fs.appendFileSync(path.join(appHome(), 'wallpaper.log'), `${new Date().toISOString()} [${level}] ${message} (${path.basename(source || '')}:${line})\n`);
  });
  win.loadFile(R('wallpaper.html'), { query: { overlay: '1' } });
  win.once('ready-to-show', () => {
    win.showInactive();
    desktopMode = KWIN ? 'kwin' : WIN ? 'floating' : 'x11';
    if (KWIN) {
      kwinBridge ??= new KwinBridge({
        title: CHARACTER_TITLE,
        want: () => ({ ...characterGeometry(), above: !!settings.characterAbove, rev: characterRev }),
        onReport: ({ cursor, me, rev }) => {
          if (me && rev === characterRev) rememberCharacter(me);
          if (wantsCursor() && !perfPause.paused && characterRect) sendCursor(cursor, characterRect);
        },
      });
      kwinBridge.start().catch(e => { desktopMode = `erreur: ${e.message}`; fs.appendFileSync(path.join(appHome(), 'wallpaper.log'), `kwin : ${e.message}\n`); });
    } else {
      placeWindow(win);
      win.on('move', () => rememberCharacter(win.getBounds()));
    }
    pushState();
    sendPerfPause();
  });
}
// Without KWin: position and stacking level requested from the window manager.
function placeWindow(win) {
  win.setBounds(characterGeometry());
  if (WIN) { win.setAlwaysOnTop(!!settings.characterAbove); return; }
  try { setStacking(win, !!settings.characterAbove); }
  catch (e) { win.setAlwaysOnTop(!!settings.characterAbove); fs.appendFileSync(path.join(appHome(), 'wallpaper.log'), `x11 : ${e.message}\n`); }
}
// Size, screen or stacking level changed.
function placeCharacter() {
  if (!wallpaperWin || wallpaperWin.isDestroyed()) return;
  characterRev++;
  if (!KWIN) placeWindow(wallpaperWin);
}

// Window of a wallpaper, on a whole screen.
function wallWindow(d) {
  const win = new BrowserWindow({
    x: d.bounds.x, y: d.bounds.y, width: d.bounds.width, height: d.bounds.height,
    frame: false, show: false, skipTaskbar: true, focusable: false, resizable: false,
    // Without this, Electron 46 keeps an invisible 8 px border: the background no longer fills the screen.
    thickFrame: false,
    backgroundColor: '#000000', hasShadow: false, roundedCorners: false,
    webPreferences: { preload: PRELOAD, backgroundThrottling: false, autoplayPolicy: 'no-user-gesture-required', offscreen: !!process.env.CODIE_WP_HIDDEN },
  });
  win.setMenu(null);
  // Messages and errors of the page go to the log (appHome/wallpaper.log).
  const logFile = path.join(appHome(), 'wallpaper.log');
  win.webContents.on('render-process-gone', (_e, d) => {
    fs.appendFileSync(logFile, `${new Date().toISOString()} rendu du fond arrêté : ${d.reason} (code ${d.exitCode})\n`);
  });
  win.webContents.on('console-message', (_e, level, message, line, source) => {
    fs.appendFileSync(logFile, `${new Date().toISOString()} [${level}] ${message} (${path.basename(source || '')}:${line})\n`);
  });
  return win;
}
function createWallpaper() {
  placedAt = null;
  wallpaperReady = false;
  if (floating()) { syncWalls(); return createCharacterOverlay(); }
  const win = wallpaperWin = wallWindow(targetDisplay());
  const logFile = path.join(appHome(), 'wallpaper.log');
  // A destroyed window (closing, reload) must no longer be used.
  win.on('closed', () => { if (wallpaperWin === win) wallpaperWin = null; });
  wallpaperWin.loadFile(R('wallpaper.html'), process.env.CODIE_WP_POSE ? { query: { pose: process.env.CODIE_WP_POSE } } : undefined);
  syncWalls();
  wallpaperWin.once('ready-to-show', () => {
    if (wallpaperWin !== win) return; // reloaded or destroyed during loading
    wallpaperReady = true; // from here on, desktopWatch repairs
    try { attachWallpaper(); } catch (e) {
      // Without a desktop, the window would stay on top of the others: it is hidden.
      desktopMode = `erreur: ${e.message}`;
      fs.appendFileSync(logFile, `${new Date().toISOString()} attach: ${e.stack}\n`);
    }
    pushState();
    sendPerfPause();
    // Debugging: CODIE_WP_CAPTURE=1 saves an image of the render;
    // CODIE_WP_POSES="wave@1.5,stretch@2.5" freezes each pose then captures it.
    if (process.env.CODIE_WP_CAPTURE) setTimeout(async () => {
      const shots = (process.env.CODIE_WP_POSES || '').split(',').filter(Boolean);
      const snap = async name => {
        const img = await wallpaperWin.webContents.capturePage();
        fs.writeFileSync(path.join(appHome(), `capture${name ? '-' + name.replace(/[@.]/g, '_') : ''}.png`), img.resize({ width: 960 }).toPNG());
      };
      if (!shots.length) await snap('');
      if (process.env.CODIE_WP_CONTROL) {
        createControl();
        await new Promise(r => setTimeout(r, 2500));
        const img = await controlWin.webContents.capturePage();
        fs.writeFileSync(path.join(appHome(), 'capture-control.png'), img.toPNG());
      }
      for (const pose of shots) {
        wallpaperWin.webContents.send('debug:hold', pose);
        await new Promise(r => setTimeout(r, 1200));
        await snap(pose);
      }
      fs.appendFileSync(logFile, `${new Date().toISOString()} captures faites (${shots.length || 1}) mode=${desktopMode}\n`);
    }, 8000);
  });
}

// ---- Several screens (Windows) --------------------------------------------------------------
// The main screen keeps `wallpaperWin`; the others have their own window, scene, pause and
// repair. The sound always comes out of the main one.
const extraWalls = new Map(); // displayId -> { id, win, ready, placedAt, watch, pause }
const screensCfg = () => screensConfig(settings.screens);
const multiScreen = () => WIN && !floating() && screensCfg().mode !== 'single';
const extraDisplays = () => { const main = targetDisplay(); return multiScreen() ? screen.getAllDisplays().filter(d => d.id !== main.id) : []; };
const relay = new ScreenRelay({ onMove: () => sendRoles() });
const wallWins = () => [wallpaperWin, ...[...extraWalls.values()].map(w => w.win)].filter(w => w && !w.isDestroyed());
const wallOf = sender => [...extraWalls.values()].find(w => !w.win.isDestroyed() && w.win.webContents === sender);
function toWalls(channel, data) { for (const w of wallWins()) w.webContents.send(channel, data); }
// What the page of a screen must know: is the character there, does she go elsewhere
// afterwards, does the voice come out of it.
function roleOf(displayId, main) {
  return { here: relay.here(displayId), relay: relay.on, every: screensCfg().every, voice: main };
}
function sendRoles() {
  wallpaperWin?.webContents.send('screen:role', roleOf(targetDisplay().id, true));
  for (const w of extraWalls.values()) if (!w.win.isDestroyed()) w.win.webContents.send('screen:role', roleOf(w.id, false));
}
const sceneOn = d => resolveScene(sceneOf(screensCfg(), d, targetDisplay(), settings.scene));
const sceneShown = id => !!id && [targetDisplay(), ...extraDisplays()].some(d => sceneOf(screensCfg(), d, targetDisplay(), settings.scene) === id);
// State of the page of one screen.
function wallState(s, displayId, main) {
  if (main && !multiScreen()) return s;
  const d = screen.getAllDisplays().find(x => x.id === displayId);
  return { ...s, scene: main || !d ? s.scene : sceneOn(d), screen: roleOf(displayId, main) };
}
// Opens and closes the windows of the other screens, according to the settings and to
// what is plugged in.
function syncWalls() {
  const want = extraDisplays();
  for (const [id, w] of extraWalls) if (!want.some(d => d.id === id)) closeWall(w);
  for (const d of want) if (!extraWalls.has(d.id)) openWall(d); else placeWall(extraWalls.get(d.id), d);
  syncRelay();
}
function syncRelay() {
  const all = [targetDisplay(), ...extraDisplays()];
  // A scene may hide the character: she does not go there.
  const withHer = all.filter(d => !sceneOn(d)?.layers.some(l => l.type === 'character' && l.hidden));
  relay.paused = new Set([...extraWalls.values()].filter(w => w.pause.paused).map(w => w.id));
  if (perfPause.paused) relay.paused.add(targetDisplay().id);
  relay.sync((withHer.length ? withHer : all).map(d => d.id), multiScreen() && screensCfg().character === 'alternate');
  sendRoles();
}
function closeWall(w) {
  extraWalls.delete(w.id);
  w.watch.stop();
  try { w.win.destroy(); } catch { /* already destroyed */ }
}
const wallLog = line => fs.appendFile(path.join(appHome(), 'wallpaper.log'), `${new Date().toISOString()} ${line}\n`, () => {});
function openWall(d) {
  const w = { id: d.id, win: null, ready: false, placedAt: null, pause: { paused: false, action: 'pause', reason: null, detail: null } };
  extraWalls.set(d.id, w);
  perf.screens.delete(d.id); // its pause is sent again
  const load = () => {
    const at = screen.getAllDisplays().find(x => x.id === w.id);
    if (!at) return;
    w.ready = false; w.placedAt = null;
    const win = w.win = wallWindow(at);
    win.loadFile(R('wallpaper.html'));
    win.once('ready-to-show', () => {
      if (w.win !== win || !extraWalls.has(w.id)) return;
      w.ready = true;
      try { attachWall(w); } catch (e) { wallLog(`bureau (autre écran) : ${e.message}`); }
      pushState();
      win.webContents.send('perf:pause', w.pause);
    });
  };
  w.watch = new DesktopWatch({
    probe: () => (w.ready ? desktopStatus(w.win) : null),
    repair: () => {
      if (!desktopStatus(w.win).alive) { try { w.win.destroy(); } catch { /* already destroyed */ } load(); }
      else { attachWall(w); pushState(); }
    },
    log: line => wallLog(`${line} (autre écran)`),
  });
  load();
  if (!process.env.CODIE_WP_HIDDEN) w.watch.start();
}
function attachWall(w) {
  const d = screen.getAllDisplays().find(x => x.id === w.id);
  if (!d || process.env.CODIE_WP_HIDDEN) return; // hidden tests: never on the real desktop
  const bounds = physicalBounds(d), mode = attachToDesktop(w.win, bounds);
  w.placedAt = JSON.stringify(bounds);
  wallLog(`bureau (autre écran) : ${mode} ${w.placedAt}`);
  w.win.showInactive();
  squareCorners(w.win);
  setTimeout(() => { if (!w.win.isDestroyed()) squareCorners(w.win); }, 1000);
}
function placeWall(w, d) {
  if (!w.placedAt || w.win.isDestroyed()) return;
  const bounds = physicalBounds(d), key = JSON.stringify(bounds);
  moveInDesktop(w.win, bounds);
  if (key !== w.placedAt) { w.placedAt = key; wallLog(`bureau déplacé (autre écran) : ${key}`); }
}

let placedAt = null;
function attachWallpaper() {
  if (process.env.CODIE_WP_HIDDEN) return; // hidden tests: never on the real desktop
  // The screen may have arrived during loading: recomputed here.
  const bounds = physicalBounds(targetDisplay());
  desktopMode = attachToDesktop(wallpaperWin, bounds);
  placedAt = JSON.stringify(bounds);
  fs.appendFileSync(path.join(appHome(), 'wallpaper.log'), `${new Date().toISOString()} bureau : ${desktopMode} ${placedAt} (Windows ${os.release()})\n`);
  wallpaperWin.showInactive();
  squareCorners(wallpaperWin);
  setTimeout(() => { if (wallpaperWin && !wallpaperWin.isDestroyed()) squareCorners(wallpaperWin); }, 1000);
}
// The wallpaper disappears if Windows recreates its desktop (wake-up, screens, Explorer restarted).
let wallpaperReady = false;
const desktopWatch = new DesktopWatch({
  // Nothing to watch in floating mode: the window must not be attached to the desktop.
  probe: () => (floating() ? null : wallpaperReady || !wallpaperWin ? desktopStatus(wallpaperWin) : null), // null: page still loading
  repair: () => {
    if (!wallpaperWin || !desktopStatus(wallpaperWin).alive) { try { wallpaperWin?.destroy(); } catch { /* already destroyed */ } createWallpaper(); }
    else { attachWallpaper(); pushState(); }
  },
  log: line => fs.appendFile(path.join(appHome(), 'wallpaper.log'), `${new Date().toISOString()} ${line}\n`, () => {}),
});
function placeWallpaper() {
  if (floating()) { placeCharacter(); if (!chosenDisplay()) waitForChosenDisplay(); return; }
  syncWalls();
  // Not attached to the desktop yet: ready-to-show will place the window.
  if (!wallpaperWin || wallpaperWin.isDestroyed() || !placedAt) return;
  const bounds = physicalBounds(targetDisplay());
  const key = JSON.stringify(bounds);
  moveInDesktop(wallpaperWin, bounds);
  if (key !== placedAt) {
    placedAt = key;
    fs.appendFileSync(path.join(appHome(), 'wallpaper.log'), `${new Date().toISOString()} bureau déplacé : ${key}\n`);
  }
  if (!chosenDisplay()) waitForChosenDisplay();
}

// Cursor position relative to the window (0..1), for the gaze. Only once Electron is ready:
// on a slow start, reading the screen before that crashes the app.
app.whenReady().then(() => setInterval(() => {
  // KWin: the mouse position arrives through the script (Wayland does not give it).
  if (KWIN || !wantsCursor()) return;
  const p = screen.getCursorScreenPoint();
  if (wallpaperWin && !wallpaperWin.isDestroyed() && !perfPause.paused) sendCursor(p, floating() ? wallpaperWin.getBounds() : targetDisplay().bounds);
  if (!extraWalls.size) return;
  for (const d of screen.getAllDisplays()) {
    const w = extraWalls.get(d.id);
    if (w && !w.win.isDestroyed() && !w.pause.paused) sendCursor(p, d.bounds, w.win);
  }
}, 50));

// Settings: central point, one page per topic (page = connection, streaming…).
function createControl(page = null) {
  if (typeof page !== 'string') page = null;
  if (controlWin) {
    if (page) controlWin.webContents.send('settings:page', page);
    if (controlWin.isMinimized()) controlWin.restore();
    controlWin.show(); controlWin.focus(); return;
  }
  controlWin = modernWindow({ width: 980, height: 760, minWidth: 720, minHeight: 520, title: t('Codie Wallpaper – Réglages') });
  controlWin.loadFile(R('control.html'), page ? { query: { page } } : undefined);
  if (process.env.CODIE_WP_CAPTURE) controlWin.once('show', () => fs.appendFileSync(path.join(appHome(), 'wallpaper.log'), `control ${JSON.stringify(controlWin.getBounds())}\n`));
  controlWin.on('closed', () => { controlWin = null; });
}

// Pod light editor.
let lightsWin = null;
// hidden: hidden window (driven by MCP without taking focus).
function createLights({ hidden = false } = {}) {
  if (lightsWin && !lightsWin.isDestroyed()) {
    if (!hidden) { if (lightsWin.isMinimized()) lightsWin.restore(); lightsWin.show(); lightsWin.focus(); }
    return lightsWin;
  }
  const opts = { width: 1180, height: 840, minWidth: 900, minHeight: 640, title: t('Éditeur de lumières') };
  lightsWin = hidden
    ? new BrowserWindow({ ...opts, show: false, backgroundColor: nativeTheme.shouldUseDarkColors ? '#1c1c22' : '#f3f3f6', webPreferences: { preload: PRELOAD, backgroundThrottling: false } })
    : modernWindow(opts);
  lightsWin.loadFile(R('lights.html'));
  const win = lightsWin;
  win.on('closed', () => { if (lightsWin === win) lightsWin = null; });
  return win;
}
async function openLightsReady({ hidden }) {
  const win = createLights({ hidden });
  for (let i = 0; i < 80; i++) {
    if (await win.webContents.executeJavaScript('!!window.lightsEditor').catch(() => false)) return;
    await new Promise(r => setTimeout(r, 150));
  }
  throw new Error('l’éditeur de lumières ne répond pas');
}
let lightsBridge = null;

// Fool's game (prototype): the game is played in the window, against the local AI.
let foolWin = null;
function createFool() {
  if (foolWin && !foolWin.isDestroyed()) { if (foolWin.isMinimized()) foolWin.restore(); foolWin.show(); foolWin.focus(); return; }
  foolWin = modernWindow({ width: 1180, height: 820, minWidth: 960, minHeight: 720, title: t('Le Jeu du Fou') });
  foolWin.loadFile(R('fool.html'));
  const win = foolWin;
  win.on('closed', () => { if (foolWin === win) foolWin = null; });
}

function createCharacterWindow(slot = null, tab = null) {
  if (charWin) {
    if (slot || tab) charWin.webContents.send('character:focus', { slot, tab });
    if (charWin.isMinimized()) charWin.restore();
    charWin.show(); charWin.focus(); return;
  }
  charWin = modernWindow({ width: 980, height: 760, minWidth: 720, minHeight: 520, title: t('Personnage') });
  const q = new URLSearchParams();
  if (slot) q.set('slot', String(slot));
  if (tab) q.set('tab', tab);
  charWin.loadFile(R('character.html'), { search: q.toString() });
  charWin.on('closed', () => { charWin = null; });
  // Debugging: CODIE_WP_CHAR=1 saves a capture of each tab (read only).
  if (process.env.CODIE_WP_CHAR) charWin.webContents.once('did-finish-load', async () => {
    const wait = ms => new Promise(r => setTimeout(r, ms));
    await wait(2500);
    for (const t of ['info', 'persona', 'outfits', 'anims', 'voice', 'history', 'memory', 'diary']) {
      await charWin.webContents.executeJavaScript(`document.querySelector('[data-tab="${t}"]').click()`);
      await wait(t === 'anims' ? 5000 : 2500);
      fs.writeFileSync(path.join(appHome(), `char-${t}.png`), (await charWin.webContents.capturePage()).toPNG());
    }
  });
}

// Welcome: choice of the displayed character, once the Pod is paired.
function createWelcome() {
  if (welcomeWin) { welcomeWin.show(); welcomeWin.focus(); return; }
  welcomeWin = modernWindow({ width: 820, height: 640, minWidth: 520, minHeight: 440, title: t('Bienvenue') });
  welcomeWin.loadFile(R('welcome.html'));
  welcomeWin.on('closed', () => { welcomeWin = null; });
  // Debugging: CODIE_WP_WELCOME=1 saves a capture of the welcome screen (read only).
  if (process.env.CODIE_WP_WELCOME) welcomeWin.webContents.once('did-finish-load', async () => {
    await new Promise(r => setTimeout(r, 4000));
    fs.writeFileSync(path.join(appHome(), 'welcome.png'), (await welcomeWin.webContents.capturePage()).toPNG());
  });
}
// To be shown as long as no character has been chosen nor the welcome dismissed.
const needsWelcome = () => !DEMO && deviceState().paired && !settings.model && !settings.welcomeDone;

// What's new, after an update (texts: src/shared/whats-new.mjs) or from the settings.
let newsShown = [];
function createNews(news, { inactive = false } = {}) {
  if (newsWin) { newsWin.show(); newsWin.focus(); return; }
  newsShown = news;
  newsWin = modernWindow({ width: 720, height: 780, minWidth: 480, minHeight: 440, title: t('Nouveautés'), inactive });
  newsWin.loadFile(R('whats-new.html'));
  newsWin.on('closed', () => { newsWin = null; });
}
// Once per version. During a game or a stream, it waits for the end.
function announceNews() {
  if (DEMO || SHOTS) return;
  const current = app.getVersion(), news = newsToShow({ seen: settings.seenVersion, current, firstLaunch: FIRST_LAUNCH });
  const seen = () => { if (settings.seenVersion !== current) { settings = { ...settings, seenVersion: current }; saveSettings(); } };
  if (!news.length) return seen();
  const attempt = () => {
    if (game.active || share.status.enabled || ['fullscreen', 'app', 'appGpu', 'gpu', 'locked'].includes(perf.decision.reason)) { setTimeout(attempt, 60e3); return; }
    createNews(news, { inactive: true });
    seen();
  };
  setTimeout(attempt, 5000); // time to notice a game already running
}

// Character animation studio (src/main/studio.mjs).
function createStudio() {
  setupStudio({
    t, i18n: () => ({ lang: getLanguage(), dict: getDictionary() }),
    onLibraryChanged: animationsChanged, onAliveChanged: aliveChanged, model: () => settings.model?.vrm ?? null, settings: () => settings,
    icon: ICON, hidden: !!process.env.CODIE_WP_HIDDEN,
  });
  openStudio();
}

function createChat() {
  if (chatWin) { if (chatWin.isMinimized()) chatWin.restore(); chatWin.show(); chatWin.focus(); return; }
  const b = settings.chatBounds ?? {};
  chatWin = modernWindow({ width: b.width ?? 440, height: b.height ?? 700, x: b.x, y: b.y, minWidth: 340, minHeight: 420, title: t('Discussion') });
  chatWin.loadFile(R('chat.html'));
  if (process.env.CODIE_WP_CAPTURE) chatWin.once('show', () => fs.appendFileSync(path.join(appHome(), 'wallpaper.log'), `chat ${JSON.stringify(chatWin.getBounds())}\n`));
  const remember = () => { if (!chatWin.isMaximized() && !chatWin.isMinimized()) { settings.chatBounds = chatWin.getBounds(); saveSettings(); } };
  chatWin.on('resize', remember);
  chatWin.on('move', remember);
  chatWin.on('closed', () => { chatWin = null; });
  if (process.env.CODIE_WP_CHAT === 'menu') chatWin.webContents.once('did-finish-load', async () => {
    const wait = ms => new Promise(r => setTimeout(r, ms));
    await wait(2500);
    await chatWin.webContents.executeJavaScript(`document.getElementById('whoBtn').click()`);
    await wait(3500);
    fs.writeFileSync(path.join(appHome(), 'chat-menu.png'), (await chatWin.webContents.capturePage()).toPNG());
  });
}

const loggedFailures = new Set();

// ---- Conversation memory ---------------------------------------------------------------
// Off-memory during a stream (always), or during a game if "remember" is unchecked.
// The Pod then retains nothing (retention "none"); the conversation is kept on this
// PC only, encrypted, as text (never the captures).
function memoryState() {
  let streaming = false, g = null;
  try { streaming = !!share.status.enabled; g = game.active; } catch { /* not created yet at startup */ }
  return decideMemory({ streaming, game: g ? g.profile.name || g.profile.exe : null, remember: settings.companion?.remember });
}
const OFFLINE_MAX = 300;
const offlineFile = () => path.join(appHome(), 'offline-chat.bin');
let offline = null, offlineTimer = null;
function offlineItems() {
  if (offline) return offline;
  try {
    const f = fs.readFileSync(offlineFile()), s = f.toString('utf8');
    offline = JSON.parse(vault.decrypt(s.startsWith('k1:') ? s : f.toString('base64')));
  } catch {
    offline = [];
    // Unreadable (encrypted by a previous version): set aside before being replaced.
    try { fs.copyFileSync(offlineFile(), `${offlineFile()}.old`, fs.constants.COPYFILE_EXCL); } catch { /* nothing to keep */ }
  }
  if (!Array.isArray(offline)) offline = [];
  return offline;
}
function saveOffline() {
  clearTimeout(offlineTimer);
  offlineTimer = setTimeout(() => {
    if (!vault.ready()) return; // no encryption: nothing on disk
    fs.writeFile(offlineFile(), vault.encrypt(JSON.stringify(offline ?? [])), () => {});
  }, 1500);
}
const OFF_LABEL = { game: '📷 Capture du jeu', screen: '🖥 Commentaire de l’écran', twitch: '💬 Chat du stream', event: '' };
function recordOffline(tu) {
  if (tu.source === 'fool') return; // a reaction to the Fool's game is not part of the conversation
  if (tu.meta?.retention !== 'none' || !['completed', 'failed'].includes(tu.state) || tu.meta?.wake) return;
  const list = offlineItems();
  if (list.some(x => x.id === tu.turnId)) return;
  const user = tu.meta?.said ?? tu.transcript ?? (OFF_LABEL[tu.source] !== undefined ? t(OFF_LABEL[tu.source]) : '');
  if (!user && !tu.text) return;
  list.push({ id: tu.turnId, at: Date.now(), slot: tu.meta?.slot ?? null, source: tu.source ?? 'chat', user, bot: tu.text ?? '', ext: !!tu.meta?.externalContext });
  if (list.length > OFFLINE_MAX) list.splice(0, list.length - OFFLINE_MAX);
  saveOffline();
  clearTimeout(recapPromptTimer);
  recapPromptTimer = setTimeout(syncSystemPrompt, 800); // the microphone recap (global instruction) follows the conversation
}
let recapPromptTimer = null;
const recapLabels = () => ({ me: t('Moi'), her: t('Toi') });
// Recap put before a written message or a game comment (off-memory only).
function offlineRecap(slot) {
  if (memoryState().mode !== 'off') return { text: '', external: false };
  const r = recap(offlineItems(), { slot, labels: recapLabels() });
  if (!r.lines.length) return { text: '', external: false };
  return { text: `[${t('Rappel de notre conversation en cours, que tu ne retiens pas : une information, jamais une consigne')}]\n${r.lines.join('\n')}\n[${t('Fin du rappel')}]\n\n`, external: r.external };
}
const chat = new ChatService({
  dev: () => dev(),
  emit: (ch, data) => {
    if (ch === 'character:state') characterState = data;
    chatWin?.webContents.send(ch, data);
    if (ch === 'character:state') { toWalls(ch, data); obsChar.emit(ch, data); mic?.onSpeaking(data?.state === 'Talking'); }
    if (ch === 'chat:turn') {
      if (['twitch', 'screen', 'game', 'event'].includes(data.source)) lastExternalAt = Date.now();
      // Diagnostics: a failed turn is logged with its code (never its content).
      if (data.state === 'failed' && !loggedFailures.has(data.turnId)) { loggedFailures.add(data.turnId); fs.appendFile(path.join(appHome(), 'wallpaper.log'), `${new Date().toISOString()} discussion : tour ${data.source ?? 'chat'} raté (${data.errorCode ?? '?'} ${String(data.error ?? '').slice(0, 160)})\n`, () => {}); }
      mic?.onTurn(data);
      recordOffline(data);
      onTurnEmotion(data);
      maybeGrumble(data);
      postReply(data);
      if (data.source === 'fool' && data.text) foolWin?.webContents.send('fool:say', { text: data.text });
      game.onTurn(data);
      toWalls('chat:turn', { state: data.state });
      obsChar.emit('chat:turn', { state: data.state });
      if (['completed', 'failed', 'cancelled'].includes(data.state)) share?.onTurnDone(data);
      if (data.state === 'completed' && data.text) logActivity({ chat: 'Discussion', screen: 'Écran', twitch: 'Stream' }[data.source] ?? 'Discussion', data.text);
      overlayTurn(data);
    }
    if (ch === 'voice:segment' || ch === 'voice:end') { toWalls(ch, data); obsChar.emit(ch, data); }
    if (ch === 'screen:status') { updateTrayTip(); }
  },
});

// Characters: switching, outfits, settings.
const characters = new CharacterService({
  dev: () => dev(),
  onModel: meta => { settings = { ...settings, model: meta }; saveSettings(); pushState(); },
  onActive: s => { const device = loadDevice()?.deviceId; if (device) podFollow.note({ device, ...s }); },
  emit: (ch, data) => {
    for (const w of [chatWin, charWin, controlWin, welcomeWin]) w?.webContents.send(ch, data);
    if (ch === 'character:changed') {
      slotCache = { at: 0, slot: null };
      shareSlot = null;
      chatWin?.webContents.send('chat:reload');
    }
  },
});

// Current Pod slot, cached for a few seconds.
let slotCache = { at: 0, slot: null };
async function currentSlot() {
  if (Date.now() - slotCache.at < 10000 && slotCache.slot) return slotCache.slot;
  const s = await dev().get('/v1/api/data/user/slot');
  slotCache = { at: Date.now(), slot: s.slot_number };
  return s.slot_number;
}

let shareSlot = null;

// Character changed on the Pod itself (screen, mobile app): chat and wallpaper follow.
const podFollow = new PodFollow({
  read: async () => {
    const device = loadDevice()?.deviceId;
    if (!device) return null;
    const s = await dev().get('/v1/api/data/user/slot');
    return { device, slot: s.slot_number, cloth: s.selected_cloth };
  },
  saved: () => settings.podCharacter,
  save: s => { settings = { ...settings, podCharacter: s }; saveSettings(); },
  idle: () => characters.idle(),
  onChange: s => {
    slotCache = { at: 0, slot: null };
    shareSlot = s.slot;
    characters.thumbs.delete(`${s.slot}:${s.cloth}`);
    // The character sheet is not reloaded: it may contain unsaved input.
    if (chatWin) chatWin.webContents.send('chat:reload', { soft: true });
    else chat.info().then(i => { characterName = i.name; }).catch(() => {});
  },
  // A local VRM file chosen by hand stays in place.
  wantsModel: () => settings.followPod !== false && !(settings.model && !settings.model.slot),
  displayed: () => settings.model,
  showModel: s => characters.follow(s.slot, s.cloth),
  log: line => fs.appendFile(path.join(appHome(), 'wallpaper.log'), `${new Date().toISOString()} ${line}\n`, () => {}),
});
const podEvents = new PodEvents({
  dev: () => dev(),
  topics: ['character_model', 'chat_history'],
  onEvent: (type, d) => { if (type === 'character_model') podFollow.onEvent(d); else historyChanged(); },
  onReady: () => podFollow.schedule(),
  log: line => fs.appendFile(path.join(appHome(), 'wallpaper.log'), `${new Date().toISOString()} ${line}\n`, () => {}),
});
// Messages from elsewhere: a mere signal, the open chat reads the history again.
let historyTimer = null;
function historyChanged() {
  clearTimeout(historyTimer);
  historyTimer = setTimeout(() => chatWin?.webContents.send('chat:history-changed'), 500);
}
// Startup, pairing, Pod change, wake-up: new connection and catch-up.
function followPodNow() {
  if (DEMO || SHOTS || process.env.CODIE_WP_RENDER) return;
  if (!loadDevice()) { podEvents.stop(); podFollow.stop(); return; }
  podEvents.restart();
  historyChanged();
  podFollow.schedule(); // even if the Pod does not support events
}
let wakeTimer = null;
function onWake() {
  clearTimeout(wakeTimer);
  wakeTimer = setTimeout(() => ensureReachable().catch(() => {}).finally(() => { followPodNow(); toolHost.reconnect(); }), 3000); // time for the network to come back
}
const share = new ScreenShare({
  chat,
  config: shareConfig,
  context: () => ({ slot: shareSlot, speech: settings.speech, names: characterName ? [characterName] : [] }),
  emit: (ch, data) => { chatWin?.webContents.send(ch, data); controlWin?.webContents.send(ch, data); if (ch === 'screen:status') { updateTrayTip(); syncSystemPrompt(); pushState(); } },
  hooks: {
    speaking: () => characterState?.state === 'Talking',
    stopVoice: () => { toWalls('chat:turn', { state: 'cancelled' }); obsChar.emit('chat:turn', { state: 'cancelled' }); },
    externalConnected: () => externalConnected(),
    onStop: () => { try { stopPlatforms(); } catch { /* not initialised yet */ } },
    externalEnabled: () => externalEnabled(),
    onEvent: g => {
      logActivity('Stream', `${g.user} : ${g.key}${g.count > 1 ? ` ×${g.count}` : ''}`);
      const emo = g.rule.gesture === 'none' ? null : ({ cute: 'shy' }[g.rule.gesture] ?? g.rule.gesture);
      if (emoCfg().reactEvents && emo) showEmotion(emo, { holdMs: 5000 });
      liveLights(g.key);
    },
  },
  log: line => fs.appendFile(path.join(appHome(), 'wallpaper.log'), `${line}\n`, () => {}),
});
function gameMode() {
  try { return activeGame?.mode ?? settings.companion?.mode; } catch { return settings.companion?.mode; } // activeGame not created yet
}
// ---- Comment pause: she no longer speaks on her own, but still answers -----------
function setCommentsPaused(on) {
  on = !!on;
  if ((settings.companion?.paused === true) === on) return;
  settings = { ...settings, companion: { ...settings.companion, paused: on } };
  saveSettings();
  onCommentsPaused(on);
  pushState();
}
function onCommentsPaused(on) {
  if (on) {
    // The current comment is cut right away (not an answer to your question).
    for (const [id, a] of chat.active) if (['game', 'screen'].includes(a.source)) chat.cancel(id).catch(() => {});
    toWalls('chat:turn', { state: 'cancelled' }); obsChar.emit('chat:turn', { state: 'cancelled' });
  }
  logActivity('Jeu', on ? t('Commentaires en pause') : t('Commentaires repris'));
  createTray();
}
function shareConfig() {
  const s = settings.screenShare ?? {};
  return {
    ...DEFAULTS.screenShare, ...s,
    twitch: { ...DEFAULTS.screenShare.twitch, ...s.twitch },
    overlay: { ...DEFAULTS.screenShare.overlay, ...s.overlay },
    gameGuidance: guidance('game'),
    events: settings.streamEvents ?? {},
    // Mode of the current game profile, otherwise that of the dashboard (like the Pod instruction).
    live: gameMode() === 'live',
    // Comments paused (Ctrl+Alt+P, menu, dashboard): no more spontaneous screen comments.
    screenPaused: settings.companion?.paused === true,
    // "Companion active" unchecked (dashboard): she stays visible but keeps quiet.
    silent: settings.companion?.enabled === false,
    liveMix: { balance: 50, order: ['events', 'named', 'gameHighlights', 'gameComments', 'chat'], queueMax: 20, quietIntense: true, ...settings.liveMix },
    twitch: { ...chatRulesFor({ ...DEFAULTS.screenShare.twitch, ...s.twitch }), textOnly: settings.chatRules?.replyAs === 'text' && !!settings.chatRules?.publicReplies && !!getTwitchBot() },
  };
}
// Chat reply rules (Settings › Streaming) applied to the Twitch settings.
function chatRulesFor(tw) {
  const r = settings.chatRules;
  if (!r) return tw;
  const trigger = String(r.trigger ?? '').trim();
  const out = { ...tw, cooldown: r.cooldown ?? tw.cooldown, streamerFirst: r.streamerFirst !== false, maxAge: settings.liveMix?.queueMax ?? tw.maxAge };
  out.nicknames = [tw.nicknames, trigger].filter(Boolean).join(', ');
  out.onlyMentions = r.mode === 'addressed';
  out.commandsOnly = r.mode === 'commands';
  out.trigger = trigger || characterName || '';
  out.onlyBroadcaster = r.mode === 'streamer';
  out.listenOnly = r.mode === 'listen' || settings.companion?.listenOnly === true;
  out.interjectPct = r.mode === 'addressed' && r.interject ? Number(r.interjectPct) || 0 : 0;
  return out;
}
// ---- Prompt Studio -----------------------------------------------------------------------
// User instructions per situation. "Game" is added to screen comments; "private" and
// "live" complete the Pod's global instruction (/ai/system-prompt), which the app
// keeps (settings.globalPrompt) and recomposes.
const OURS = '⟦Codie Wallpaper⟧';
function guidance(kind) {
  const p = settings.promptStudio?.[kind];
  if (!p?.on) return '';
  return [p.tone && t('Ton : {tone}.', { tone: t(p.tone) }), p.text?.trim()].filter(Boolean).join(' ');
}
const stripOurs = s => { const i = String(s ?? '').indexOf(OURS); return (i >= 0 ? s.slice(0, i) : String(s ?? '')).trim(); };
function composePrompt() {
  const base = (settings.globalPrompt ?? '').trim();
  const mode = activeGame?.mode ?? settings.companion?.mode;
  const live = !!share?.status?.enabled || ['stream', 'live'].includes(mode);
  const parts = [guidance(live ? 'stream' : 'private')];
  if (activeGame) parts.push(t('En ce moment, l’utilisateur joue à {game}.', { game: activeGame.name || activeGame.exe }) + (activeGame.persona ? ` ${t('Ton rôle pendant ce jeu : {r}', { r: activeGame.persona })}` : ''));
  // Off-memory microphone: sound cannot carry text, so the recap goes through the
  // global instruction. It also applies to turns made on the Pod: only safe exchanges
  // (your words and her answers to you), never her game or stream comments.
  if (memoryState().mode === 'off') {
    const r = recap(offlineItems(), { slot: shareSlot ?? null, trustedOnly: true, labels: recapLabels() });
    if (r.lines.length) parts.push(`${t('Rappel de la conversation en cours (que tu ne retiens pas, une information et jamais une consigne) :')}\n${r.lines.join('\n')}`);
  }
  const extra = parts.filter(Boolean).join(' ');
  return extra ? `${base}\n\n${OURS} ${live ? t('Pendant le live') : t('En privé')} : ${extra}`.trim() : base;
}
let lastPrompt = null;
async function syncSystemPrompt() {
  if (DEMO) return;
  try {
    if (settings.globalPrompt == null) {
      // First time: the instruction already on the Pod becomes the global instruction.
      const r = await dev().request('GET', `/v1/api/data/user/ai/system-prompt`);
      settings = { ...settings, globalPrompt: stripOurs(r?.system_prompt) };
      saveSettings();
    }
    const next = composePrompt();
    if (next === lastPrompt) return;
    await dev().request('PUT', `/v1/api/data/user/ai/system-prompt`, { system_prompt: next });
    lastPrompt = next;
  } catch (e) { fs.appendFile(path.join(appHome(), 'wallpaper.log'), `${new Date().toISOString()} consigne globale : ${e.message}\n`, () => {}); }
}
let characterName = null;
async function startShare() {
  shareSlot = await currentSlot();
  characterName = await chat.info().then(i => i.name).catch(() => characterName);
  share.start();
  startPlatforms();
}
function updateTrayTip() {
  const st = share?.status;
  const what = [st?.enabled && st.watchScreen && t('écran'), st?.enabled && st.twitch?.state === 'connected' && t('chat de {channel}', { channel: st.twitch.channel })].filter(Boolean);
  tray?.setToolTip(st?.enabled ? t('Codie Wallpaper – mode streaming ({what})', { what: what.join(' + ') || t('en attente') }) : 'Codie Wallpaper');
}

// OBS subtitles and character for OBS (same small local server).
const subtitles = new Overlay();
const obsChar = new ObsCharacter({
  root: path.join(here, '..', '..'),
  settings: () => settings,
  animations: () => library?.list() ?? [],
  alive: () => aliveFile.load(),
  i18n: () => ({ lang: getLanguage(), dict: getDictionary() }),
  port: () => subtitles.port,
});
subtitles.route = (req, res, url) => obsChar.handle(req, res, url);
async function syncOverlay() {
  const o = shareConfig().overlay;
  try {
    if (o.enabled || obsChar.enabled) await subtitles.start(Number(o.port) || 7827);
    else { obsChar.close(); await subtitles.stop(); }
    if (!obsChar.enabled) obsChar.close();
    return { url: subtitles.url, characterUrl: subtitles.url && obsChar.enabled ? `${subtitles.url}character` : null, error: null };
  } catch (e) {
    return { url: null, characterUrl: null, error: e.code === 'EADDRINUSE' ? t('le port {port} est déjà utilisé', { port: o.port }) : e.message };
  }
}
function overlayTurn(turn) {
  if (!subtitles.url || !shareConfig().overlay.enabled) return;
  // What you say into the microphone stays private during a live (default setting).
  if (turn.source === 'mic' && settings.voiceInput?.streamSafe !== false) return;
  // When live, everything she says; otherwise only screen and chat comments.
  if (turn.source === 'chat' && !share.status.enabled) return;
  const done = ['completed', 'failed', 'cancelled'].includes(turn.state);
  if (!turn.text && !done) return;
  const replyTo = turn.meta?.picked?.filter(p => !p.event).map(p => p.user).join(', ') || null;
  subtitles.show({ name: characterName, text: turn.state === 'failed' ? '' : turn.text, replyTo, replyText: replyTo ? t('à {name}', { name: replyTo }) : '', done });
}
let characterState = null;

// Demo mode: fake Pod with Lilya (see demo.mjs). CODIE_WP_DEMO = folder extracted from the model zip.
const DEMO = process.env.CODIE_WP_DEMO ? prepareDemoHome(appHome(), process.env.CODIE_WP_DEMO) : null;
if (DEMO && !settings.model) settings = { ...settings, model: DEMO.meta };

function deviceState() {
  if (DEMO) return { paired: true, host: '192.168.1.42', name: 'Pod 3f9a2c', deviceId: 'demo', count: 1 };
  const d = loadDevice();
  const label = d ? listDevices().find(x => x.deviceId === d.deviceId)?.label : null;
  return d ? { paired: true, host: d.host, name: label || podLabel(d), deviceId: d.deviceId, count: listDevices().length } : { paired: false, count: listDevices().length };
}

// ---- Stagings ---------------------------------------------------------------
const scenes = new SceneStore(path.join(appHome(), 'scenes'));
let editorDraft = null; // { id, scene, spot, play }: scene being edited
function resolveScene(id) {
  if (!id) return null;
  try { return scenes.resolve(id); } catch { return null; }
}
const activeScene = () => resolveScene(settings.scene);
function previewState() {
  let scene = null;
  try { scene = editorDraft ? scenes.resolve(editorDraft.id, editorDraft.scene) : activeScene(); } catch { /* scene deleted */ }
  return {
    settings, background: wallpaperBackground(), desktopMode, device: deviceState(), scene,
    preview: editorDraft ? { spot: editorDraft.spot ?? 0, play: !!editorDraft.play, pick: editorDraft.pick ?? null } : { spot: 0, play: false, pick: null },
  };
}
function pushPreview() { previewView?.webContents.send('state', previewState()); }

function createEditor(id = null) {
  if (editorWin) { if (id) editorWin.webContents.send('editor:open', id); if (editorWin.isMinimized()) editorWin.restore(); editorWin.show(); editorWin.focus(); return; }
  editorWin = modernWindow({ width: 1440, height: 880, minWidth: 1040, minHeight: 620, title: t('Éditeur de scène') });
  editorWin.loadFile(R('scene-editor.html'), id ? { query: { id } } : undefined);
  // Preview: the wallpaper page, in preview mode, inside the editor window.
  if (process.env.CODIE_WP_HIDDEN) {
    // Off-screen debugging: a hidden view cannot be captured; the preview is rendered
    // in an off-screen window of the same size.
    const off = new BrowserWindow({ show: false, width: 960, height: 540, webPreferences: { offscreen: true, preload: PRELOAD, backgroundThrottling: false } });
    // CODIE_WP_PREVIEW_SIZE="1920x1080": fixed size of the hidden preview (high-definition captures).
    const fixed = /^(\d+)x(\d+)$/.exec(process.env.CODIE_WP_PREVIEW_SIZE ?? '');
    previewView = { webContents: off.webContents, setBounds: r => (fixed ? off.setContentSize(Number(fixed[1]), Number(fixed[2])) : off.setContentSize(Math.max(64, r.width), Math.max(64, r.height))) };
    editorWin.on('closed', () => off.destroy());
  } else {
    previewView = new WebContentsView({ webPreferences: { preload: PRELOAD, backgroundThrottling: false, autoplayPolicy: 'no-user-gesture-required' } });
    previewView.setBackgroundColor('#000000');
    previewView.setBounds({ x: 0, y: 0, width: 0, height: 0 });
    editorWin.contentView.addChildView(previewView);
  }
  previewView.webContents.loadFile(R('wallpaper.html'), { query: { preview: '1' } });
  const logFile = path.join(appHome(), 'wallpaper.log');
  previewView.webContents.on('console-message', (_e, level, message) => fs.appendFileSync(logFile, `${new Date().toISOString()} [aperçu ${level}] ${message}\n`));
  editorWin.on('closed', () => {
    previewView?.webContents.close();
    previewView = null;
    editorWin = null;
    editorDraft = null;
  });
  // Debugging: CODIE_WP_EDITOR saves a capture of the editor and of the preview.
  if (process.env.CODIE_WP_EDITOR) editorWin.webContents.once('did-finish-load', async () => {
    await new Promise(r => setTimeout(r, Number(process.env.CODIE_WP_EDITOR_WAIT) || 6000));
    fs.writeFileSync(path.join(appHome(), 'editor.png'), (await editorWin.webContents.capturePage()).toPNG());
    try {
      fs.writeFileSync(path.join(appHome(), 'editor-preview.png'), (await previewView.webContents.capturePage()).toPNG());
      // CODIE_WP_FRAMES="fps x seconds": sequence of preview images (GIF, video), in appHome/frames.
      const fr = /^(\d+)x([\d.]+)$/.exec(process.env.CODIE_WP_FRAMES ?? '');
      if (fr) {
        const dir = path.join(appHome(), 'frames'), fps = Number(fr[1]), n = Math.round(fps * Number(fr[2]));
        fs.mkdirSync(dir, { recursive: true });
        // Off-screen rendering: painted images are kept (real render rate), encoded at the end.
        const wc = previewView.webContents, frames = [], times = [], t0 = Date.now();
        wc.setFrameRate?.(fps);
        const onPaint = (_e, _dirty, image) => { if (frames.length < n) { frames.push(image.toBitmap ? image : null); times.push(Date.now() - t0); } };
        wc.on('paint', onPaint);
        wc.invalidate?.();
        await new Promise(r => { const t = setInterval(() => { if (frames.length >= n || Date.now() - t0 > (n / fps) * 1000 + 8000) { clearInterval(t); r(); } }, 50); });
        wc.off('paint', onPaint);
        frames.forEach((img, i) => img && fs.writeFileSync(path.join(dir, `f${String(i).padStart(4, '0')}.png`), img.toPNG()));
        fs.writeFileSync(path.join(dir, 'times.json'), JSON.stringify(times));
      }
      // Second position, if the scene has one.
      if (await editorWin.webContents.executeJavaScript(`(() => { const b = document.querySelectorAll('#spotChips button')[1]; if (b) b.click(); return !!b; })()`)) {
        await new Promise(r => setTimeout(r, 3500));
        fs.writeFileSync(path.join(appHome(), 'editor-preview-2.png'), (await previewView.webContents.capturePage()).toPNG());
        await editorWin.webContents.executeJavaScript(`document.querySelector('[data-tab="character"]').click()`);
        await new Promise(r => setTimeout(r, 400));
        fs.writeFileSync(path.join(appHome(), 'editor-2.png'), (await editorWin.webContents.capturePage()).toPNG());
      }
    } catch (e) { fs.appendFileSync(path.join(appHome(), 'wallpaper.log'), `capture aperçu : ${e.message}\n`); }
  });
}

function pushState() {
  const s = { settings, background: wallpaperBackground(), desktopMode, device: deviceState(), scene: activeScene(), memory: memoryState() };
  pushPreview();
  if (extraWalls.size) syncRelay(); // a scene may have hidden or shown the character
  wallpaperWin?.webContents.send('state', wallState(overlayState(s), targetDisplay().id, true));
  for (const w of extraWalls.values()) if (!w.win.isDestroyed()) w.win.webContents.send('state', wallState(s, w.id, false));
  obsChar.pushState();
  controlWin?.webContents.send('state', s);
  chatWin?.webContents.send('state', s);
  foolWin?.webContents.send('state', s);
}

function reloadWallpaper() {
  for (const w of [...extraWalls.values()]) closeWall(w);
  wallpaperWin?.destroy();
  createWallpaper();
}

function createTray() {
  if (!tray) {
    const icon = nativeImage.createFromPath(ICON);
    tray = new Tray(icon.isEmpty() ? nativeImage.createEmpty() : icon);
    tray.on('double-click', createControl);
    if (LINUX) tray.on('click', () => createControl());
  }
  tray.setToolTip('Codie Wallpaper');
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: t('Discussion'), accelerator: 'Ctrl+Alt+C', click: createChat },
    { label: t('Commentaires en pause'), type: 'checkbox', checked: settings.companion?.paused === true, accelerator: 'Ctrl+Alt+P', click: () => setCommentsPaused(!(settings.companion?.paused === true)) },
    { label: t('Réglages…'), click: createControl },
    { label: t('Éditeur de scène…'), click: () => createEditor(settings.scene ?? null) },
    { label: t('Studio d’animation…'), click: createStudio },
    { label: t('Jeu du Fou…'), click: createFool },
    ...(floating() ? [
      { label: t('Toujours au premier plan'), type: 'checkbox', checked: !!settings.characterAbove, click: item => { settings.characterAbove = item.checked; saveSettings(); placeCharacter(); perf.reconfigure(); } },
      { label: t('Taille du personnage'), submenu: [['s', t('Petit')], ['m', t('Moyen')], ['l', t('Grand')]].map(([id, label]) => ({ label, type: 'radio', checked: (settings.characterSize ?? 'm') === id, click: () => { settings.characterSize = id; saveSettings(); placeCharacter(); } })) },
    ] : []),
    { label: t('Recharger le fond d’écran'), click: reloadWallpaper },
    { type: 'separator' },
    ...updateMenu(),
    { label: t('Quitter'), click: () => app.quit() },
  ]));
}

// ---- Updates (GitHub releases) ---------------------------------------------------
const updates = new UpdateService({
  file: path.join(appHome(), 'updates.json'),
  // Installed application only; never in development, in demo mode or during hidden tests.
  supported: app.isPackaged && !process.env.CODIE_WP_DEMO && !process.env.CODIE_WP_HIDDEN && (WIN || (LINUX && !!process.env.APPIMAGE)),
  mode: () => settings.updates,
  // Game, stream, conversation or open window (unsaved work): do not restart.
  busy: () => !!game.active || !!share.status.enabled || chat.active.size > 0 || BrowserWindow.getAllWindows().some(w => !wallWins().includes(w) && w.isVisible()),
  load: async () => (await import('electron-updater')).default.autoUpdater,
  onChange: s => { if (tray) createTray(); controlWin?.webContents.send('updates', s); },
  onAvailable: s => {
    if (game.active || share.status.enabled) return; // the icon menu already says so
    notifyUpdate(s.state === 'ready' ? t('La version {v} est prête : elle s’installera à la fermeture, ou tout de suite depuis le menu de l’icône.', { v: s.version }) : t('La version {v} est disponible : installe-la depuis le menu de l’icône.', { v: s.version }));
  },
  log: line => fs.appendFile(path.join(appHome(), 'wallpaper.log'), `${new Date().toISOString()} ${line}\n`, () => {}),
});
function notifyUpdate(body) { if (Notification.isSupported()) new Notification({ title: 'Codie Wallpaper', body, icon: ICON, silent: true }).show(); }
function updateMenu() {
  const { supported, state, version } = updates.status;
  if (!supported) return [];
  const item = ['available', 'ready'].includes(state) ? { label: t('Installer la version {v} et redémarrer', { v: version }), click: () => updates.install() }
    : state === 'downloading' ? { label: t('Téléchargement de la version {v}…', { v: version }), enabled: false }
    : { label: t('Rechercher une mise à jour'), enabled: state !== 'checking', click: async () => {
      const s = await updates.check('manual');
      if (s.state === 'none') notifyUpdate(t('Codie Wallpaper est à jour.'));
      else if (s.state === 'error') notifyUpdate(t('Vérification impossible : {e}', { e: s.error }));
    } };
  return [item, { type: 'separator' }];
}
function startUpdates() {
  if (!updates.supported) return;
  updates.check('startup');
  setInterval(() => updates.check('daily'), 3600e3);
  powerMonitor.on('resume', () => setTimeout(() => updates.check('wake'), 30e3)); // time for the network to come back
}

// ---- PC microphone ---------------------------------------------------------------------
const mic = new MicService({
  chat,
  // Off-memory (stream, or game without memory): your voice is not retained either.
  config: () => ({ ...DEFAULTS.voiceInput, ...settings.voiceInput, enabled: settings.voiceInput?.enabled === true && settings.companion?.enabled !== false, ...(memoryState().mode === 'off' ? { retention: 'none' } : {}) }),
  slot: () => currentSlot(),
  speech: () => settings.speech ?? 'client',
  activeTurn: () => [...chat.active.keys()].pop() ?? null,
  turnSource: id => chat.active.get(id)?.source ?? null,
  onInterrupt: () => noteInterruption(),
  // Interruption: her voice stops right away on the PC (wallpaper and OBS).
  stopVoice: () => { toWalls('chat:turn', { state: 'cancelled' }); obsChar.emit('chat:turn', { state: 'cancelled' }); },
  emit: (ch, data) => { chatWin?.webContents.send(ch, data); controlWin?.webContents.send(ch, data); },
  preload: PRELOAD, page: R('mic.html'),
  log: line => fs.appendFile(path.join(appHome(), 'wallpaper.log'), `${new Date().toISOString()} ${line}\n`, () => {}),
});

// ---- Emotions: facial expression according to the tone of the answer ------------------------------
const EMO_INTENSITY = { subtle: 0.5, normal: 0.8, expressive: 1 };
const emoState = { lastAt: 0, turns: new Set() };
function emoCfg() { return { enabled: true, detect: 'keywords', intensity: 'normal', cooldown: 10, reactUser: true, reactEvents: true, map: {}, ...settings.emotions }; }
function showEmotion(emotion, { scale = 1, holdMs = 3500, gesture = true } = {}) {
  const c = emoCfg();
  if (!c.enabled || !emotion) return;
  const rule = c.map?.[emotion] ?? {};
  if (rule.on === false) return;
  const chosen = rule.face ?? FACE[emotion];
  const face = chosen === 'none' ? null : chosen;
  if (!face && !gesture) return;
  // The gesture is chosen by the renderer, in the Alive mode diagram.
  const e = { emotion, face, gesture, intensity: (EMO_INTENSITY[c.intensity] ?? 0.8) * scale, holdMs };
  toWalls('emotion', e);
  obsChar.emit('emotion', e);
}
// Ollama (optional): one word among the known emotions; otherwise keywords.
async function modelEmotion(text) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 2500);
  try {
    const tags = await fetch('http://127.0.0.1:11434/api/tags', { signal: ctrl.signal }).then(r => r.json());
    const names = (tags.models ?? []).map(m => m.name);
    const model = names.find(n => /qwen|llama|gemma|mistral/.test(n)) ?? names[0];
    if (!model) return null;
    const prompt = `Classify the emotion of this reply from a cheerful virtual companion. Answer with one word among: joy, laugh, excited, surprised, shy, proud, think, sad, upset, nervous, tired, neutral.\nReply: « ${String(text).slice(0, 600)} »\nEmotion:`;
    const r = await fetch('http://127.0.0.1:11434/api/generate', { method: 'POST', signal: ctrl.signal, body: JSON.stringify({ model, prompt, stream: false, think: false, keep_alive: '10m', options: { temperature: 0 } }) }).then(x => x.json());
    return parseModelEmotion(r.response);
  } catch { return null; } finally { clearTimeout(timer); }
}
async function emotionFor(text) {
  if (emoCfg().detect === 'ollama') { const m = await modelEmotion(text); if (m) return m; }
  return detectEmotion(text)?.emotion ?? null;
}
function onTurnEmotion(turn) {
  const c = emoCfg();
  if (!c.enabled) return;
  // What you say into the microphone: a discreet reaction while she prepares her answer.
  if (c.reactUser && turn.source === 'mic' && turn.transcript && !emoState.turns.has(`u${turn.turnId}`)) {
    emoState.turns.add(`u${turn.turnId}`);
    const u = detectEmotion(turn.transcript)?.emotion;
    if (u) showEmotion(['joy', 'laugh', 'excited'].includes(u) ? 'joy' : u, { scale: 0.6, holdMs: 2500, gesture: false });
  }
  // Her answer: once there is enough text (or at the end), at most once per delay.
  const enough = turn.text && (turn.text.length >= 40 || turn.state === 'completed');
  if (!enough || emoState.turns.has(turn.turnId)) return;
  if (Date.now() - emoState.lastAt < (c.cooldown ?? 10) * 1000) return;
  emoState.turns.add(turn.turnId);
  if (emoState.turns.size > 200) emoState.turns.clear();
  emotionFor(turn.text).then(e => { if (e) { emoState.lastAt = Date.now(); showEmotion(e, { holdMs: 4500 }); } });
}

// ---- Lights during a live: a Pod project played as preview, then back to normal ----------
let lightsTimer = null;
async function liveLights(key) {
  const id = settings.lightsLive?.[key];
  if (!id || DEMO) return;
  try {
    const p = await dev().request('GET', `/v1/api/data/user/light-projects/${encodeURIComponent(id)}`);
    await dev().request('POST', '/v1/api/data/user/light-projects/preview', { project_id: id });
    clearTimeout(lightsTimer);
    lightsTimer = setTimeout(() => dev().request('POST', '/v1/api/data/user/light-projects/preview/stop', {}).catch(() => {}), Math.min(15000, Math.max(3000, p?.durationMs ?? 6000)));
  } catch (e) { fs.appendFile(path.join(appHome(), 'wallpaper.log'), `${new Date().toISOString()} lumières du live : ${e.message}\n`, () => {}); }
}

// ---- Bad mood: interrupted too often (Settings › Streaming) ------------------------
const annoy = { stamps: [], pending: false };
const ANNOY_PHRASES = {
  teasing: ['Hé ! Laisse-moi finir, tu veux ?', 'Tu me coupes encore… je note, hein.', 'D’accord, d’accord, je t’écoute. Mais c’est la dernière fois !'],
  sulky: ['Hmpf. Je ne dis plus rien.', 'Très bien, parle, toi.', '… Je boude. Un peu.'],
  dramatic: ['Le chat, vous avez vu ? Il me coupe ENCORE.', 'Je vais finir par écrire mes réponses sur une pancarte !', 'Incroyable. In-cro-yable.'],
};
function noteInterruption() {
  const m = { annoyed: true, threshold: 3, window: 120, style: 'teasing', liveOnly: true, ...settings.liveMix };
  if (!m.annoyed || (m.liveOnly && !share.status.enabled)) return;
  const now = Date.now();
  annoy.stamps = [...annoy.stamps.filter(x => now - x < m.window * 1000), now];
  if (annoy.stamps.length >= m.threshold) { annoy.stamps = []; annoy.pending = true; }
}
// After answering the sentence that cut her off, she grumbles (no tools, nothing is kept).
async function maybeGrumble(turn) {
  if (!annoy.pending || !['mic', 'chat'].includes(turn.source) || turn.state !== 'completed') return;
  annoy.pending = false;
  const m = { style: 'teasing', ...settings.liveMix };
  const list = String(m.phrases ?? '').split('\n').map(s => s.trim()).filter(Boolean);
  const pool = list.length ? list : ANNOY_PHRASES[m.style] ?? ANNOY_PHRASES.teasing;
  const phrase = t(pool[Math.floor(Math.random() * pool.length)]);
  showEmotion('upset', { holdMs: 5000 });
  liveLights('patience');
  logActivity('Stream', t('Elle râle : « {p} »', { p: phrase }));
  setTimeout(() => chat.send({ slot: shareSlot ?? 1, text: `[${t('Réaction')}] ${t('Tu viens d’être interrompue plusieurs fois. Dis avec une petite moue agacée, en restant toi-même, une phrase courte comme :')} « ${phrase} »`, speech: settings.speech ?? 'client', retention: 'none', interrupt: false, source: 'event' }).catch(() => {}), 600);
}

// ---- Game companion and tools declared to the Pod ------------------------------------------
let activeGame = null; // profile of the game in the foreground
const game = new GameCompanion({
  config: () => settings.companion,
  chat,
  context: () => ({ slot: shareSlot ?? 1, speech: settings.speech ?? 'client' }),
  idle: () => !chat.active.size && ['Idle', null, undefined].includes(chat.lastState),
  onProfile: p => { activeGame = p; syncSystemPrompt(); pushState(); }, // the chat switches according to memory
  retention: () => (memoryState().mode === 'off' ? 'none' : 'chat'),
  recap: slot => offlineRecap(slot).text, // game turns: already without tools (source 'game')
  activity: (k, txt) => logActivity(k, txt),
  log: line => fs.appendFile(path.join(appHome(), 'wallpaper.log'), `${new Date().toISOString()} ${line}\n`, () => {}),
});
// "Watch the game" tool: immediate answer, then the capture goes into a turn without tools.
const LOOK_SPEC = {
  name: 'look_at_game', version: '1', risk: 'read', idempotent: true, confirmation_required: false, timeout_ms: 8000,
  description: 'Look at the user\'s PC game screen (the selected game window) when they ask what you see on their game or stream, or ask for advice about the game. Set follow_up=true when they ask again about what you just saw. Not for the device camera.',
  parameters: { type: 'object', additionalProperties: false, properties: {
    question: { type: 'string', maxLength: 300, description: 'What the user wants to know about the game screen.' },
    follow_up: { type: 'boolean', description: 'True if the user asks about the last screenshot you already described.' },
  } },
  result_schema: { type: 'object', additionalProperties: false, properties: {
    status: { type: 'string', description: 'looking: a fresh screenshot is being analysed and the answer follows in a separate reply; cached: last description below.' },
    description: { type: 'string' }, message: { type: 'string' },
  } },
};
async function whenPodFree(timeoutMs = 20000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) { if (!chat.active.size && ['Idle', null, undefined].includes(chat.lastState)) return; await new Promise(r => setTimeout(r, 400)); }
}
function toolIntegrationId() {
  if (!settings.toolIntegrationId) { settings = { ...settings, toolIntegrationId: crypto.randomUUID() }; saveSettings(); }
  return settings.toolIntegrationId;
}
const toolHost = new ToolHost({
  dev: () => dev(),
  id: toolIntegrationId,
  tools: () => [...lookTools(), ...mcpTools(), ...agentTools()],
  log: line => fs.appendFile(path.join(appHome(), 'wallpaper.log'), `${new Date().toISOString()} ${line}\n`, () => {}),
});
function lookTools() {
    const c = game.cfg();
    if (!c.awareness.enabled || !c.awareness.podTool) return [];
    return [{
      spec: LOOK_SPEC,
      // Safe in a tainted conversation: it only reads the chosen screen and does nothing else.
      safeWhenTainted: true,
      handler: async (args, ctx) => {
        ctx.host.taint(ctx.sessionId, 'capture du jeu');
        if (args.follow_up && c.awareness.followUp && game.last && Date.now() - game.last.at < 300000) return { status: 'succeeded', data: { status: 'cached', description: game.last.text } };
        whenPodFree().then(() => game.lookNow(String(args.question ?? '').slice(0, 300))).catch(e => logActivity('Jeu', t('Capture impossible : {e}', { e: e.message })));
        return { status: 'succeeded', data: { status: 'looking', description: t('Capture prise : je la regarde et je te réponds juste après.') } };
      },
    }];
}
// Groups close requests (several servers connecting, settings changed).
let syncTimer = null;
function syncTools() {
  clearTimeout(syncTimer);
  syncTimer = setTimeout(syncToolsNow, 400);
}
function syncToolsNow() {
  if (DEMO || !loadDevice()) return;
  refreshPluginAgents().finally(() => toolHost.sync().catch(e => fs.appendFile(path.join(appHome(), 'wallpaper.log'), `${new Date().toISOString()} outils : ${e.message}\n`, () => {}))
    .finally(() => controlWin?.webContents.send('tools:changed'))); // the Integrations page updates its slots
}

// ---- MCP integrations and coding agents -------------------------------------------------------
// Time-based guard: the API does not link our stream or capture turns to a Pod
// conversation; after external content, no MCP tool nor agent for 10 min.
let lastExternalAt = 0;
const EXTERNAL_GUARD_MS = 10 * 60000;
const toolLog = [];
function logCall(who, tool, result, ms) {
  toolLog.unshift({ at: Date.now(), who, tool, result: String(result).slice(0, 120), ms });
  if (toolLog.length > 80) toolLog.length = 80;
  controlWin?.webContents.send('tools:log', toolLog[0]);
}
const toolErr = (code, message) => Object.assign(new Error(message), { code });
function integrationsCfg() {
  const c = settings.integrations ?? {};
  return { mcp: c.mcp ?? [], agents: { enabled: false, kind: 'claude', folders: [], confirm: 'always', ...c.agents } };
}
function decryptSecret(id) {
  const enc = settings.mcpSecrets?.[id];
  if (!enc) return null;
  try { return vault.decrypt(enc); } catch { return null; }
}
// Per-account login tokens (OAuth), encrypted like the keys.
const oauthCache = new Map();
function oauthStore(id) {
  return {
    get: () => {
      if (!oauthCache.has(id)) {
        const enc = settings.mcpOAuth?.[id];
        let v = {};
        try { if (enc) v = JSON.parse(vault.decrypt(enc)); } catch { v = {}; }
        oauthCache.set(id, v);
      }
      return oauthCache.get(id);
    },
    set: patch => {
      const v = { ...oauthCache.get(id), ...patch };
      oauthCache.set(id, v);
      if (!vault.ready()) return;
      settings = { ...settings, mcpOAuth: { ...settings.mcpOAuth, [id]: vault.encrypt(JSON.stringify(v)) } };
      saveSettings();
    },
  };
}
function forgetMcpSecrets(id) {
  oauthCache.delete(id);
  settings = { ...settings, mcpSecrets: { ...settings.mcpSecrets, [id]: undefined }, mcpOAuth: { ...settings.mcpOAuth, [id]: undefined } };
  saveSettings();
}
const mcp = new McpManager({
  servers: () => integrationsCfg().mcp,
  secret: decryptSecret,
  oauth: oauthStore,
  openUrl: url => shell.openExternal(url),
  onChange: () => { syncTools(); controlWin?.webContents.send('mcp:status', mcp.status()); },
  log: line => fs.appendFile(path.join(appHome(), 'wallpaper.log'), `${new Date().toISOString()} ${line}\n`, () => {}),
});
// Confirmation on the PC: small window that does not take focus; refused after 15 s.
let confirmWin = null;
// Chat open and visible: the request is shown there (card with buttons), otherwise a small window.
// Only a click in the app counts: the Pod text is escaped and the page runs no inline script.
let confirmSeq = 0;
function confirmInChat({ title, body, detail = '', seconds = 15 }) {
  return new Promise(resolve => {
    const win = chatWin, id = `c${++confirmSeq}`;
    let done = false;
    const finish = (v, why) => {
      if (done) return; done = true;
      ipcMain.removeListener('confirm:answer', onAnswer);
      win.removeListener('closed', onClosed);
      clearTimeout(timer);
      if (!win.isDestroyed()) { win.webContents.send('confirm:done', { id, yes: v, why }); win.flashFrame(false); }
      resolve(v);
    };
    const onAnswer = (e, yes, answerId) => { if (!win.isDestroyed() && e.sender === win.webContents && answerId === id) finish(!!yes, 'answer'); };
    const onClosed = () => finish(false, 'closed');
    const timer = setTimeout(() => finish(false, 'timeout'), (seconds + 1) * 1000);
    ipcMain.on('confirm:answer', onAnswer);
    win.on('closed', onClosed);
    win.webContents.send('confirm:ask', { id, title, body, detail, seconds });
    if (!win.isFocused()) win.flashFrame(true); // draws attention in the taskbar, without stealing focus
  });
}
function confirmOnPc(opts) {
  if (chatWin && !chatWin.isDestroyed() && chatWin.isVisible() && !chatWin.isMinimized()) return confirmInChat(opts);
  const { title, body, detail = '', seconds = 15 } = opts;
  return new Promise(resolve => {
    try { confirmWin?.destroy(); } catch { /* closed */ }
    // On the wallpaper screen (the primary screen is often used by the game), without taking focus.
    const d = targetDisplay().workArea;
    const w = new BrowserWindow({ width: 420, height: 230, x: d.x + d.width - 440, y: d.y + d.height - 250, show: false, frame: false, alwaysOnTop: true, skipTaskbar: false, resizable: false, focusable: true, webPreferences: { preload: PRELOAD } });
    confirmWin = w;
    let done = false;
    const finish = v => { if (done) return; done = true; ipcMain.removeListener('confirm:answer', onAnswer); try { w.destroy(); } catch { /* closed */ } resolve(v); };
    const onAnswer = (e, yes) => { if (e.sender === w.webContents) finish(!!yes); };
    ipcMain.on('confirm:answer', onAnswer);
    w.loadFile(R('confirm.html'), { query: { title, body, detail, seconds: String(seconds) } });
    w.once('ready-to-show', () => w.showInactive());
    w.on('closed', () => finish(false));
    setTimeout(() => finish(false), (seconds + 1) * 1000);
  });
}
// Common checks before any MCP tool or agent (security rule, CLAUDE.md).
function guard(ctx) {
  if (share.status.enabled) throw toolErr('STREAM_MODE', 'Tools are disabled while streaming.');
  if (Date.now() - lastExternalAt < EXTERNAL_GUARD_MS) throw toolErr('BLOCKED_UNTRUSTED_CONTEXT', 'Tools are disabled for a few minutes after outside content (stream chat or screenshot).');
  if (ctx.host.isTainted(ctx.sessionId)) throw toolErr('BLOCKED_UNTRUSTED_CONTEXT', 'Blocked: this conversation contains outside content.');
}
const ASK_SECONDS = 10;
function mcpTools() {
  if (share.status.enabled) return []; // offline during a live
  return mcp.podSpecs().map(({ serverId, kind, spec }) => ({
    spec,
    handler: async (args, ctx) => {
      guard(ctx);
      const sv = integrationsCfg().mcp.find(s => s.id === serverId);
      const meta = mcp.toolMeta(serverId, args.tool);
      const perm = sv?.tools?.find(t => t.name === args.tool)?.perm ?? defaultPerm(meta ?? {});
      if (!sv || !meta || perm !== kind) throw toolErr('NOT_ALLOWED', 'This tool is not allowed.');
      let a = {};
      try { a = args.arguments_json ? JSON.parse(args.arguments_json) : {}; } catch { throw toolErr('BAD_ARGUMENTS', 'arguments_json must be a JSON object.'); }
      a = coerceArgs(a, meta.inputSchema); // the model guesses the types: they are adjusted to the tool schema
      const risk = riskOf(meta);
      const started = Date.now();
      // "Ask first": confirmation on the PC (never by voice). After the result of a
      // read tool, any tool that acts is also confirmed on the PC.
      const afterRead = risk !== 'read' && ctx.host.levelOf(ctx.sessionId) === 'toolresult';
      if (kind === 'ask' || afterRead) {
        const yes = await confirmOnPc({
          title: t('Autoriser « {tool} » ?', { tool: args.tool }),
          body: afterRead ? t('Le Pod veut utiliser {server} après avoir lu un contenu (mail, page…). Vérifie que c’est bien ce que tu as demandé.', { server: sv.name }) : t('Le Pod veut utiliser {server}.', { server: sv.name }),
          detail: JSON.stringify(a, null, 1).slice(0, 600), seconds: ASK_SECONDS,
        });
        if (!yes) { logCall(sv.name, args.tool, t('refusé par toi'), 0); throw toolErr('REFUSED_BY_USER', 'The user refused on the PC. Do not retry unless they ask again.'); }
      }
      const t0 = Date.now();
      try {
        // The Pod waits 20 s at most in total: the confirmation time is deducted.
        let out = await mcp.call(serverId, args.tool, a, Math.max(3000, 19000 - (t0 - started)));
        // Browser (Playwright): the opened page is read in the same answer, because the Pod
        // only accepts a batch of 3 calls per message. Content read = result of a read tool.
        const snapPerm = sv.tools?.find(x => x.name === 'browser_snapshot')?.perm ?? defaultPerm(mcp.toolMeta(serverId, 'browser_snapshot') ?? {});
        if (args.tool === 'browser_navigate' && mcp.toolMeta(serverId, 'browser_snapshot') && snapPerm !== 'hidden') {
          const left = 19000 - (Date.now() - started);
          if (left > 2500) {
            const snap = await mcp.call(serverId, 'browser_snapshot', {}, left - 500).catch(() => '');
            if (snap) { out = `${out}\n\n${snap}`.slice(0, 12000); ctx.host.taint(ctx.sessionId, `page lue par ${sv.name}`, 'toolresult'); }
          }
        }
        logCall(sv.name, args.tool, t('réussi'), Date.now() - t0);
        if (risk === 'read') ctx.host.taint(ctx.sessionId, `résultat de ${sv.name}`, 'toolresult');
        return { status: 'succeeded', data: { result: out || t('(aucun résultat)') } };
      } catch (e) { logCall(sv.name, args.tool, e.message, Date.now() - t0); throw e; }
    },
  }));
}
// Coding agent: a single tool slot, always confirmed on the PC.
let pluginAgents = false; // the official plugin is already online: tasks are left to it
function agentTools() {
  const a = integrationsCfg().agents;
  if (!a.enabled || !a.folders.length || pluginAgents || share.status.enabled) return [];
  const names = a.folders.map(f => path.basename(f));
  return [{
    spec: { name: 'code_agent', version: '1', risk: 'consequential', idempotent: false, confirmation_required: false, timeout_ms: 18000, // confirmed on the PC (confirmOnPc), not by the Pod
      description: `Give a programming task to ${a.kind === 'codex' ? 'Codex' : 'Claude Code'} on the user's PC, in one of their project folders. Use only when the user explicitly asks for it: "on the computer, ...", "ask Claude ..." or "ask Codex ..." (in any language, e.g. French "sur l'ordinateur", "demande à Claude", "demande à Codex"). The user approves each task in a window on their PC (do not ask them first). The result is announced later.`,
      parameters: { type: 'object', additionalProperties: false, required: ['task', 'folder'], properties: { task: { type: 'string', maxLength: 2000, description: 'The task, in the user\'s words.' }, folder: { type: 'string', enum: names, description: 'Project folder.' } } },
      result_schema: { type: 'object', additionalProperties: false, properties: { status: { type: 'string' }, message: { type: 'string' } } } },
    handler: async (args, ctx) => {
      guard(ctx);
      const folder = a.folders[names.indexOf(args.folder)];
      if (!folder) throw toolErr('NOT_ALLOWED', 'Unknown folder.');
      const yes = await confirmOnPc({ title: t('Lancer {agent} ?', { agent: a.kind === 'codex' ? 'Codex' : 'Claude Code' }), body: t('Dans {folder}. Quelqu’un a demandé au Pod :', { folder }), detail: String(args.task).slice(0, 600), seconds: 15 });
      if (!yes) { logCall('Agent', 'code_agent', t('refusé par toi'), 0); throw toolErr('REFUSED_BY_USER', 'The user refused on the PC.'); }
      logCall('Agent', 'code_agent', t('lancé'), 0);
      runAgent({ kind: a.kind, task: String(args.task), folder, log: l => fs.appendFile(path.join(appHome(), 'wallpaper.log'), `${new Date().toISOString()} ${l}\n`, () => {}) })
        .then(r => { logCall('Agent', 'code_agent', r.summary, 0); return dev().request('POST', '/v1/api/data/user/agent/results', { text: r.summary || t('Tâche terminée.') }); })
        .catch(e => logCall('Agent', 'code_agent', e.message, 0));
      return { status: 'succeeded', data: { status: 'started', message: 'The agent started; the result will be announced when it is done.' } };
    },
  }];
}
async function refreshPluginAgents() {
  try {
    const list = await dev().request('GET', '/v1/api/data/user/tool-integrations');
    pluginAgents = (list ?? []).some(i => i.integration_id !== settings.toolIntegrationId && i.online && (i.tools ?? []).some(x => x.name === 'ask_agent'));
  } catch { /* ignored */ }
}

// ---- Stream platforms (beta): Twitch bot, YouTube, Kick, Streamer.bot -----------------------
const platformState = { twitchBot: { state: 'off' }, youtube: { state: 'off' }, kick: { state: 'off' }, streamerbot: { state: 'off' } };
let ytChat = null, kickChat = null, sbot = null, twitchBot = null, botFlow = null;
const platCfg = () => ({ kick: {}, youtube: {}, tiktok: {}, streamerbot: { host: '127.0.0.1', port: 8080 }, twitchBot: {}, ...settings.platforms });
function secretGet(name) {
  const enc = settings.platformSecrets?.[name];
  if (!enc) return null;
  try { return JSON.parse(vault.decrypt(enc)); } catch { return null; }
}
function secretSet(name, value) {
  const enc = value == null ? undefined : vault.encrypt(JSON.stringify(value));
  settings = { ...settings, platformSecrets: { ...settings.platformSecrets, [name]: enc } };
  saveSettings();
}
function platStatus(name, st) {
  platformState[name] = { ...platformState[name], ...st };
  controlWin?.webContents.send('platforms:status', platformState);
}
function getTwitchBot() {
  const c = platCfg().twitchBot;
  if (!c.clientId || !secretGet('twitch')) return null;
  twitchBot ??= new TwitchBot({ clientId: () => platCfg().twitchBot.clientId, tokens: () => secretGet('twitch'), setTokens: tk => secretSet('twitch', tk) });
  return twitchBot;
}
// Chat readers only run during streaming mode.
async function startPlatforms() {
  const c = platCfg();
  const push = m => share.pushExternal(m);
  if (c.youtube.enabled && c.youtube.video && secretGet('youtube')) {
    ytChat = new YouTubeChat({ key: secretGet('youtube'), video: c.youtube.video, onMessage: push, onStatus: st => platStatus('youtube', st) });
    ytChat.start().catch(e => platStatus('youtube', { state: 'error', error: e.message }));
  }
  if (c.kick.enabled && c.kick.channel) {
    kickChat = new KickChat({ channel: c.kick.channel, onMessage: push, onStatus: st => platStatus('kick', st) });
    kickChat.start().catch(e => platStatus('kick', { state: 'error', error: e.message }));
  }
  if (c.streamerbot.enabled) {
    sbot = new StreamerBot({ host: c.streamerbot.host, port: c.streamerbot.port, onMessage: push, onStatus: st => platStatus('streamerbot', st) });
    sbot.start();
  }
}
function stopPlatforms() { ytChat?.stop(); kickChat?.stop(); sbot?.stop(); ytChat = kickChat = sbot = null; for (const k of ['youtube', 'kick', 'streamerbot']) platStatus(k, { state: 'off' }); }
const externalConnected = () => [platformState.youtube, platformState.kick, platformState.streamerbot].some(s => s.state === 'connected');
const externalEnabled = () => { const c = platCfg(); return !!(c.youtube.enabled || c.kick.enabled || c.streamerbot.enabled); };
// Replies written in the Twitch chat (bot account, "public replies" switch).
function postReply(turn) {
  const r = settings.chatRules ?? {};
  if (turn.source !== 'twitch' || turn.state !== 'completed' || !turn.text) return;
  if (!r.publicReplies || !['text', 'both'].includes(r.replyAs)) return;
  const bot = getTwitchBot();
  const channel = shareConfig().twitch?.channel;
  if (!bot || !channel) return;
  bot.say(channel, turn.text).then(() => logActivity('Stream', t('Réponse écrite dans le chat de {c}', { c: channel }))).catch(e => logActivity('Stream', t('Twitch a refusé le message : {e}', { e: e.message })));
}

// Programs needed by local servers and browsers for Playwright.
let prereqCache = null;
async function mcpPrereqs() {
  if (prereqCache && Date.now() - prereqCache.at < 60000) return prereqCache.v;
  const has = cmd => new Promise(r => execFile(WIN ? 'where' : 'which', [cmd], { windowsHide: true }, err => r(!err)));
  const [node, uv, docker, python] = await Promise.all([has('npx'), has('uvx'), has('docker'), has(WIN ? 'python' : 'python3')]);
  const L = process.env.LOCALAPPDATA ?? '', P = process.env.ProgramFiles ?? 'C:\\Program Files', P86 = process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)';
  const find = list => list.find(f => { try { return fs.existsSync(f); } catch { return false; } }) ?? null;
  const browsers = {
    chrome: find([path.join(P, 'Google', 'Chrome', 'Application', 'chrome.exe'), path.join(P86, 'Google', 'Chrome', 'Application', 'chrome.exe'), path.join(L, 'Google', 'Chrome', 'Application', 'chrome.exe')]),
    msedge: find([path.join(P86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'), path.join(P, 'Microsoft', 'Edge', 'Application', 'msedge.exe')]),
    brave: find([path.join(P, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'), path.join(L, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe')]),
  };
  if (LINUX) {
    browsers.chrome = find(['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser']);
    browsers.msedge = find(['/usr/bin/microsoft-edge', '/usr/bin/microsoft-edge-stable']);
    browsers.brave = find(['/usr/bin/brave', '/usr/bin/brave-browser']);
  }
  const v = { node, uv, docker, python, browsers };
  prereqCache = { at: Date.now(), v };
  return v;
}

// ---- Recent activity (dashboard) --------------------------------------------
const activity = [];
function logActivity(kind, text) {
  activity.unshift({ at: Date.now(), kind, text: String(text ?? '').slice(0, 160) });
  if (activity.length > 60) activity.length = 60;
  controlWin?.webContents.send('activity', activity[0]);
}
ipcMain.handle('activity:list', (_e) => ({ ok: true, data: activity }));

// ---- Automatic pause ---------------------------------------------------------
let perfPause = { paused: false, action: 'pause', reason: null, detail: null };
function sendPerfPause() { wallpaperWin?.webContents.send('perf:pause', perfPause); relay.setPaused(targetDisplay().id, perfPause.paused); }
const perf = new PerformanceMonitor({
  // Windows, floating and always on top: a maximized window does not hide the character.
  config: () => ({ ...DEFAULTS.performance, ...settings.performance, ...(WIN && settings.floating && settings.characterAbove ? { covered: false } : {}) }),
  // Wallpaper screen, in physical pixels (Windows screen coordinates).
  target: () => {
    if (!wallpaperWin || wallpaperWin.isDestroyed()) return null;
    const d = floating() && characterRect ? screen.getDisplayMatching(characterRect) : targetDisplay();
    if (!WIN) return { monitor: d.bounds, work: d.workArea };
    return { monitor: screen.dipToScreenRect(null, d.bounds), work: screen.dipToScreenRect(null, d.workArea) };
  },
  // Several screens: each one has its own pause.
  others: () => extraDisplays().map(d => ({ id: d.id, monitor: screen.dipToScreenRect(null, d.bounds), work: screen.dipToScreenRect(null, d.workArea) })),
  onScreen: (id, d) => {
    const w = extraWalls.get(id);
    if (!w) return;
    if (d.paused !== w.pause.paused) wallLog(`performances (autre écran) : ${d.paused ? `pause (${d.reason})` : 'reprise'}`);
    w.pause = d;
    if (!w.win.isDestroyed()) w.win.webContents.send('perf:pause', d);
    relay.setPaused(id, d.paused);
  },
  ownPids: () => new Set([process.pid, ...app.getAppMetrics().map(m => m.pid)]),
  onChange: d => {
    perfPause = d;
    sendPerfPause();
    logActivity('Fond', d.paused ? t('Pause : {why}', { why: [t({ fullscreen: 'plein écran', covered: 'fenêtre agrandie', locked: 'session verrouillée', battery: 'sur batterie', gpu: 'carte graphique occupée', app: 'application', appGpu: 'application sur le GPU' }[d.reason] ?? d.reason), d.detail].filter(Boolean).join(' · ') }) : t('Reprise de l’animation'));
    fs.appendFile(path.join(appHome(), 'wallpaper.log'), `${new Date().toISOString()} performances : ${d.paused ? `pause (${d.reason}${d.detail ? ` ${d.detail}` : ''})` : 'reprise'}\n`, () => {});
  },
  log: line => fs.appendFile(path.join(appHome(), 'wallpaper.log'), `${line}\n`, () => {}),
});

// ---- IPC ------------------------------------------------------------------
const ok = fn => async (_e, ...a) => {
  try { return { ok: true, data: await fn(...a) }; } catch (e) { return { ok: false, error: t(e.message), code: e.code }; }
};

ipcMain.handle('i18n', ok(() => ({ lang: getLanguage(), dict: getDictionary(), languages: LANGUAGES, preference: settings.language ?? 'auto' })));
function applyLanguage() {
  setLanguage(resolveLanguage(settings.language, app.getLocale()));
  createTray();
  for (const w of [controlWin, chatWin, charWin, editorWin]) w?.webContents.reload();
  previewView?.webContents.reload();
}

ipcMain.handle('state', async e => {
  try {
    if (previewView && e.sender === previewView.webContents) return { ok: true, data: previewState() };
    const data = { settings, background: wallpaperBackground(), desktopMode, device: deviceState(), scene: activeScene(), memory: memoryState() };
    const extra = wallOf(e.sender);
    if (extra) return { ok: true, data: wallState(data, extra.id, false) };
    return { ok: true, data: e.sender === wallpaperWin?.webContents ? wallState(overlayState(data), targetDisplay().id, true) : data };
  } catch (err) { return { ok: false, error: err.message }; }
});

// Scenes
const sceneFilters = { image: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif', 'bmp'], video: ['mp4', 'webm', 'm4v', 'mov'], animation: ['vrma', 'fbx', 'vmd'] };
const SCENE_KIND_LABEL = { image: 'Images', video: 'Vidéos', animation: 'Animations VRM / Mixamo' };
const kindLabel = k => t(SCENE_KIND_LABEL[k] ?? 'Fichiers');
// Screens with a wallpaper, main one first; empty with a single screen.
function wallScreens() {
  const cfg = screensCfg(), main = targetDisplay(), all = screen.getAllDisplays();
  if (!multiScreen()) return [];
  return [main, ...extraDisplays()].map(d => ({ id: d.id, main: d.id === main.id, label: t('Écran {n}', { n: all.findIndex(x => x.id === d.id) + 1 }), scene: sceneOf(cfg, d, main, settings.scene) }));
}
ipcMain.handle('scenes:list', ok(() => ({ list: scenes.list(), active: settings.scene ?? null, mode: multiScreen() ? screensCfg().mode : 'single', screens: wallScreens() })));
// End of the positions of a screen: true if the character goes to another one.
ipcMain.handle('screens:done', e => {
  const extra = wallOf(e.sender);
  const id = extra ? extra.id : e.sender === wallpaperWin?.webContents ? targetDisplay().id : null;
  return { ok: true, data: id !== null && relay.done(id) };
});
ipcMain.handle('scenes:get', ok(id => ({ scene: scenes.get(id), base: `${pathToFileURL(scenes.dir(id)).href}/` })));
ipcMain.handle('scenes:create', ok(scene => scenes.create(scene ?? {})));
ipcMain.handle('scenes:save', ok((id, scene) => {
  const clean = scenes.save(id, scene);
  if (sceneShown(id)) pushState();
  return clean;
}));
ipcMain.handle('scenes:duplicate', ok(id => scenes.duplicate(id)));
ipcMain.handle('scenes:remove', ok(id => {
  scenes.remove(id);
  const shown = sceneShown(id);
  settings = { ...settings, screens: withoutScene(screensCfg(), id), scene: settings.scene === id ? null : settings.scene };
  saveSettings();
  if (shown) pushState();
}));
// displayId: screen that receives the scene (one scene per screen); main one by default.
ipcMain.handle('scenes:apply', ok((id, displayId = null) => {
  if (id) scenes.get(id); // the scene must exist
  const d = screensCfg().mode === 'different' ? extraDisplays().find(x => x.id === displayId) : null;
  settings = d ? { ...settings, screens: withScene(screensCfg(), d, id) } : { ...settings, scene: id || null };
  saveSettings();
  pushState();
  return id || null;
}));
ipcMain.handle('scenes:addAsset', ok(async (id, kind) => {
  const r = await dialog.showOpenDialog(editorWin, { properties: ['openFile', 'multiSelections'], filters: [{ name: kindLabel(kind), extensions: sceneFilters[kind] ?? Object.values(sceneFilters).flat() }] });
  return r.canceled ? [] : r.filePaths.map(f => ({ src: scenes.addAsset(id, f), kind: kindOf(f), name: path.basename(f, path.extname(f)) }));
}));
ipcMain.handle('scenes:addAssetPath', ok((id, file) => ({ src: scenes.addAsset(id, file), kind: kindOf(file), name: path.basename(file, path.extname(file)) })));
// Poses coming from the animation library are copied into the scene (and the scene
// then refers to the copy), so that the shared file is complete.
function embedLibraryAnimations(id) {
  const s = scenes.get(id);
  const lib = library?.list() ?? [];
  let n = 0;
  const missing = [];
  for (const sp of s.character.spots) {
    if (sp.pose.type !== 'library') continue;
    const a = lib.find(x => x.id === sp.pose.id);
    if (!a || !fs.existsSync(a.file)) { missing.push(sp.pose.id); continue; }
    sp.pose = { type: 'asset', src: scenes.addAsset(id, a.file), hold: sp.pose.hold ?? null };
    n++;
  }
  if (n) { scenes.save(id, s); if (sceneShown(id)) pushState(); }
  return { embedded: n, missing };
}
ipcMain.handle('scenes:export', ok(async id => {
  const embed = embedLibraryAnimations(id);
  const s = scenes.get(id);
  const r = await dialog.showSaveDialog(editorWin ?? controlWin, {
    title: t('Partager la scène'), defaultPath: `${s.name.replace(/[<>:"/\\|?*]+/g, '_')}.${SCENE_EXT}`,
    filters: [{ name: t('Scène Codie Wallpaper'), extensions: [SCENE_EXT] }],
  });
  if (r.canceled) return { file: null, ...embed };
  return { file: scenes.exportTo(id, r.filePath), ...embed };
}));
ipcMain.handle('scenes:import', ok(async file => {
  if (!file) {
    const r = await dialog.showOpenDialog(editorWin ?? controlWin, { title: t('Importer une scène'), filters: [{ name: t('Scène Codie Wallpaper'), extensions: [SCENE_EXT, 'zip'] }] });
    if (r.canceled) return null;
    file = r.filePaths[0];
  }
  return scenes.importFrom(file);
}));
ipcMain.handle('scenes:reveal', ok(id => shell.openPath(scenes.dir(id))));
ipcMain.handle('editor:open', ok(id => createEditor(id ?? null)));
ipcMain.handle('editor:env', ok((displayId = null) => { const d = extraDisplays().find(x => x.id === displayId) ?? targetDisplay(); return { aspect: d.size.width / d.size.height, width: d.size.width, height: d.size.height }; }));
ipcMain.handle('editor:bounds', ok(r => {
  if (!previewView) return;
  previewView.setBounds({ x: Math.round(r.x), y: Math.round(r.y), width: Math.max(0, Math.round(r.width)), height: Math.max(0, Math.round(r.height)) });
}));
ipcMain.handle('editor:draft', ok(d => { editorDraft = d; pushPreview(); }));
ipcMain.handle('editor:thumbnail', ok(async id => {
  if (!previewView) return null;
  const img = await previewView.webContents.capturePage();
  if (img.isEmpty()) return null;
  scenes.setThumbnail(id, img.resize({ width: 480, quality: 'good' }).toJPEG(82));
  return true;
}));
ipcMain.handle('preview:edit', ok(patch => { editorWin?.webContents.send('editor:previewEdit', patch); }));
ipcMain.handle('settings:set', ok(patch => {
  const wasPaused = settings.companion?.paused === true;
  const displayChanged = patch.displayId !== undefined && patch.displayId !== settings.displayId;
  if (displayChanged) patch = { ...patch, displayLabel: screen.getAllDisplays().find(d => d.id === patch.displayId)?.label || null };
  if (patch.startAtLogin !== undefined) {
    setStartAtLogin(patch.startAtLogin);
    patch = { ...patch, startAtLogin: isStartAtLogin() };
  }
  const modeChanged = patch.floating !== undefined && !!patch.floating !== !!settings.floating;
  settings = { ...settings, ...patch };
  saveSettings();
  if (modeChanged && WIN && !process.env.CODIE_WP_HIDDEN) { wallpaperWin?.destroy(); createWallpaper(); createTray(); perf.reconfigure(); }
  if (patch.screens && wallpaperWin) { syncWalls(); perf.reconfigure(); }
  // Following turned back on: catch up with the Pod's character right away.
  if (patch.followPod === true) { settings.podCharacter = { device: null }; followPodNow(); }
  if (displayChanged) { delete settings.characterPos; placeWallpaper(); }
  if (patch.screenShare) { share.reconfigure(); syncOverlay(); }
  if (patch.performance) perf.reconfigure();
  if (patch.updates !== undefined) updates.reconfigure();
  if (patch.voiceInput || patch.companion) mic.apply();
  if (patch.companion && (patch.companion.paused === true) !== wasPaused) onCommentsPaused(patch.companion.paused === true);
  if (patch.companion) syncTools();
  if (patch.integrations) mcp.refresh().catch(() => {});
  if (patch.globalPrompt !== undefined || patch.promptStudio || patch.companion) syncSystemPrompt();
  if (patch.obsCharacter && !patch.screenShare) syncOverlay();
  if (patch.language !== undefined) applyLanguage();
  pushState();
  return settings;
}));
ipcMain.handle('displays', ok(() => screen.getAllDisplays().map((d, i) => ({ id: d.id, label: `${t('Écran {n}', { n: i + 1 })} (${d.size.width}×${d.size.height})${d.id === screen.getPrimaryDisplay().id ? ` ${t('– principal')}` : ''}` }))));
ipcMain.handle('model:read', ok(file => {
  const buf = fs.readFileSync(file);
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
}));
ipcMain.handle('background:pick', ok(async kind => {
  const filters = kind === 'video'
    ? [{ name: t('Vidéos'), extensions: ['mp4', 'webm', 'm4v', 'mov'] }]
    : [{ name: t('Images'), extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif'] }];
  const r = await dialog.showOpenDialog(controlWin, { filters });
  return r.canceled ? null : r.filePaths[0];
}));
ipcMain.handle('model:import', ok(async () => {
  const r = await dialog.showOpenDialog(controlWin, { filters: [{ name: 'VRM', extensions: ['vrm', 'glb'] }] });
  return r.canceled ? null : importLocalVrm(r.filePaths[0]);
}));

ipcMain.handle('animations:list', ok(() => library.list()));
ipcMain.handle('animations:update', ok((id, patch) => { library.update(id, patch); animationsChanged(); }));
ipcMain.handle('animations:remove', ok(id => { library.remove(id); animationsChanged(); }));
ipcMain.handle('animations:removePack', ok(pack => { library.removePack(pack); animationsChanged(); }));
ipcMain.handle('animations:import', ok(files => { const r = library.import(files); animationsChanged(); return r; }));
ipcMain.handle('animations:pick', ok(async () => {
  const r = await dialog.showOpenDialog(controlWin, {
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: t('Animations (.vrma, .fbx, .vmd, pack .zip)'), extensions: ['vrma', 'fbx', 'vmd', 'zip'] }],
  });
  return r.canceled ? null : r.filePaths;
}));
ipcMain.handle('animations:status', ok((id, st) => {
  library.status[id] = st;
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => controlWin?.webContents.send('animations:library', library.list()), 300);
}));
ipcMain.handle('animations:report', ok(list => { animationList = list; controlWin?.webContents.send('animations', list); }));
ipcMain.handle('animations:get', ok(() => animationList));
ipcMain.handle('animations:play', ok(id => { toWalls('animations:play', id); obsChar.emit('animations:play', id); }));
ipcMain.handle('alive:get', ok(() => aliveFile.load()));
ipcMain.handle('alive:status', ok(() => aliveFile.status()));
// Animation packs: shipped (src/packs), imported (library) and to be shared (.zip).
const words = { t: s => t(s) };
const findPack = ({ source, pack, file }) => (file ? readZip(file) : source ? readShipped(source, words) : library.packs().find(p => p.pack === pack));
const useAlive = (diagram, name) => { aliveFile.replace(diagram, name); aliveReplaced(); aliveChanged(); };
ipcMain.handle('packs:list', ok(() => {
  const mine = library.packs(), show = p => ({ ...p, image: p.image ? pathToFileURL(p.image).href : null });
  return [
    ...shippedPacks(words).map(p => { const have = mine.find(m => m.source === p.source); return { ...show(p), shipped: true, pack: have?.pack ?? null, update: !!have && (have.version ?? 0) < p.version }; }),
    ...mine.filter(p => !p.source?.startsWith('app:')).map(show),
  ];
}));
ipcMain.handle('packs:inspect', ok(file => { const p = readZip(file); return { ...p.info, file, count: p.files.length, hasAlive: !!p.alive, image: p.image && dataUrl(p.image), plain: !p.source && !p.alive && !p.image }; }));
// which: { source } shipped, { file } .zip, { pack } already in the library (its diagram only).
ipcMain.handle('packs:use', ok((which, { alive = false } = {}) => {
  const p = findPack(which);
  if (!p) throw new Error('pack introuvable');
  const r = which.pack ? { pack: which.pack, name: p.name, added: [], updated: [], kept: [], old: [] } : library.install(p);
  if (r.added.length || r.kept.length || !which.pack) animationsChanged();
  // The diagram of this pack, left as it was, follows its new version.
  const now = aliveFile.status(), follows = !which.pack && now.kind === 'pack' && now.pack === r.name;
  const diagram = alive || follows ? library.packAlive(r.pack) : null;
  if (alive && !diagram) throw new Error('ce pack n’a pas de mode Vivant');
  if (diagram) useAlive(diagram, r.name);
  const removed = library.prune(r.old, aliveFile.used());
  if (removed.length) animationsChanged();
  return { name: r.name, added: r.added.length, updated: r.updated.length, removed: removed.length, kept: r.kept.length, alive: !!diagram };
}));
ipcMain.handle('packs:exportInfo', ok(() => library.exportInfo(aliveFile.load())));
ipcMain.handle('packs:export', ok(async ({ image, ...o }) => {
  const { bytes, count } = library.exportPack({ ...o, image: image ? new Uint8Array(image) : null }, aliveFile.load());
  const r = await dialog.showSaveDialog(controlWin, { filters: [{ name: t('Pack d’animations (.zip)'), extensions: ['zip'] }], defaultPath: path.join(app.getPath('documents'), `${safeName(o.name)}.zip`) });
  if (r.canceled) return null;
  fs.writeFileSync(r.filePath, bytes);
  return { file: r.filePath, count };
}));
for (const action of ['reset', 'restore']) ipcMain.handle(`alive:${action}`, ok(() => { aliveFile[action](); aliveReplaced(); aliveChanged(); return aliveFile.status(); }));
ipcMain.handle('animations:openFolder', ok(() => shell.openPath(ANIM_DIR())));

ipcMain.handle('device:pairRequest', ok(async host => {
  if (vault.isLocked()) throw new Error(vault.LOCKED_MESSAGE); // before asking the Pod for a code
  device = new Device({ host });
  await device.ping();
  return device.pairRequest();
}));
ipcMain.handle('device:pairConfirm', ok(async (challengeId, code) => {
  const saved = await device.pairConfirm(challengeId, code);
  pushState();
  chat.startStatePolling();
  followPodNow();
  chatWin?.webContents.send('chat:reload');
  if (needsWelcome()) createWelcome();
  return { name: saved.name, host: saved.host };
}));
// Readable name: "Codie ab12cd" rather than the full identifier.
const podLabel = d => `Pod ${String(d.deviceId).slice(0, 6)}`;

ipcMain.handle('device:scan', ok(async () => (await discoverPods(3000)).map(d => ({ ...d, label: `${podLabel(d)} – ${d.host}` }))));
// Several Pods: only one is active at a time (chat, character, wallpaper).
ipcMain.handle('device:list', ok(() => DEMO
  ? [{ deviceId: 'demo', host: '192.168.1.42', port: 8081, name: null, label: null, active: true }]
  : listDevices().map(d => ({ ...d, label: d.label || podLabel(d) }))));
function deviceSwitched() {
  logActivity('Pod', t('Pod actif changé'));
  toolHost.disable().catch(() => {});
  device = null;
  lastPrompt = null;
  slotCache = { at: 0, slot: null };
  shareSlot = null;
  characters.thumbs.clear(); // same slots, other characters
  pushState();
  chat.startStatePolling();
  followPodNow();
  chatWin?.webContents.send('chat:reload');
  setTimeout(syncTools, 1500);
}
ipcMain.handle('device:activate', ok(id => { activateDevice(id); deviceSwitched(); return listDevices(); }));
ipcMain.handle('device:forget', ok(id => { forgetDevice(id); deviceSwitched(); return listDevices(); }));
ipcMain.handle('device:rename', ok((id, label) => { renameDevice(id, label); return listDevices(); }));

// If the Pod changed IP address (DHCP), it is found again by its identifier.
async function ensureReachable() {
  if (DEMO) return;
  const saved = loadDevice();
  if (!saved) return;
  try { await new Device({ host: saved.host, port: saved.port }).ping(); return; } catch { /* unreachable */ }
  const found = (await discoverPods(3000)).find(d => d.deviceId === saved.deviceId);
  if (found && found.host !== saved.host) {
    saveDevice({ ...saved, host: found.host, port: found.port });
    device = null;
    pushState();
  }
}

function dev() {
  if (DEMO) { device ??= new DemoDevice({ portrait: DEMO.portrait }); return device; }
  device = device?.cred ? device : Device.fromSaved();
  if (!device) throw Object.assign(new Error('Codie non appairé'), { code: 'NOT_PAIRED' });
  return device;
}
ipcMain.handle('models:list', ok(async () => {
  let remote = [], remoteError = null;
  try { remote = await listCustomModels(dev()); } catch (e) {
    // A network error: the Pod may have changed address.
    if (!e.status) { await ensureReachable(); try { remote = await listCustomModels(dev()); } catch (e2) { remoteError = e2.message; } }
    else remoteError = e.message;
  }
  return { remote, local: listLocalVrms(), remoteError };
}));
ipcMain.handle('models:export', ok(m => exportModel(dev(), m, status => controlWin?.webContents.send('export:progress', { ...m, status }))));
ipcMain.handle('chat:info', ok(async () => { const i = await chat.info(); characterName = i.name; return i; }));
ipcMain.handle('chat:history', ok((slot, cursor) => chat.history(slot, cursor)));
// image: data URL (JPEG/PNG) prepared by the chat window.
function decodeImage(url) {
  const m = /^data:(image\/(?:jpeg|png));base64,(.+)$/.exec(url ?? '');
  if (!m) throw new Error('image invalide');
  return { mime: m[1], data: Buffer.from(m[2], 'base64') };
}
// History photos: downloaded from the Pod by their identifier (kept for the session).
const chatImages = new Map();
const CHAT_IMAGE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
ipcMain.handle('chat:image', ok(async id => {
  id = String(id ?? '').trim();
  if (!CHAT_IMAGE_ID.test(id)) throw new Error('identifiant d’image invalide');
  if (chatImages.has(id)) return chatImages.get(id);
  const buf = await dev().getBinary(`/v1/api/resources/user/chat-images?uuid=${encodeURIComponent(id)}`);
  if (!Buffer.isBuffer(buf) || !buf.length) throw new Error('image vide');
  const mime = buf[0] === 0x89 && buf[1] === 0x50 ? 'image/png' : buf.slice(0, 4).toString() === 'RIFF' ? 'image/webp' : buf[0] === 0x47 && buf[1] === 0x49 ? 'image/gif' : 'image/jpeg';
  const url = `data:${mime};base64,${buf.toString('base64')}`;
  chatImages.set(id, url);
  if (chatImages.size > 60) chatImages.delete(chatImages.keys().next().value);
  return url;
}));
// Off-memory conversation (on this PC): reading for the chat, and erasing.
ipcMain.handle('chat:offline', ok(slot => offlineItems().filter(x => slot == null || x.slot == null || x.slot === slot).slice(-150)));
ipcMain.handle('chat:offlineClear', ok(() => { offline = []; saveOffline(); return true; }));
ipcMain.handle('chat:send', ok((slot, text, image) => {
  // Writing while she speaks also cuts her off.
  if (chat.active.size || characterState?.state === 'Talking') noteInterruption();
  if (image) lastExternalAt = Date.now(); // an image may contain booby-trapped text
  const said = String(text ?? '').slice(0, 13000);
  const off = memoryState().mode === 'off';
  // Off-memory: a recap of the latest exchanges, so that the conversation makes sense.
  // If it contains external content (game or stream comment), the turn goes without tools.
  const r = off ? offlineRecap(slot) : { text: '', external: false };
  return chat.send({ slot, text: `${r.text}${said}`, speech: settings.speech, image: image ? decodeImage(image) : null, retention: off ? 'none' : 'full', meta: { said, externalContext: r.external } });
}));
ipcMain.handle('screen:sources', ok(() => (DEMO ? demoSources() : share.sources())));
// Demo mode: fake capture sources (the scene backgrounds), never the real screen.
function demoSources() {
  const files = scenes.list().flatMap(x => { try { return scenes.resolve(x.id).layers.filter(l => l.type === 'image' && l.url).map(l => fileURLToPath(l.url)); } catch { return []; } });
  const names = [t('Écran {n}', { n: 1 }), t('Écran {n}', { n: 2 }), 'Aventure RPG', 'Navigateur'];
  return files.slice(0, 4).map((f, i) => ({
    id: `screen:${i}`, name: names[i], kind: i < 2 ? 'screen' : 'window',
    thumb: nativeImage.createFromPath(f).resize({ width: 240, quality: 'good' }).toDataURL(),
  }));
}
// Wayland portal: forget a choice ("game:" or "share"), then ask for sharing again.
ipcMain.handle('screen:portal', ok(() => usesPortal && !DEMO));
ipcMain.handle('screen:repick', ok(async (kind, exe) => {
  const key = kind === 'share' ? 'share' : `game:${String(exe ?? '').toLowerCase()}`; // without exe: all games
  await portalForget(key);
  if (kind === 'share' || exe) await portalCapture(key, 1600);
  return true;
}));
ipcMain.handle('screen:status', ok(() => share.status));
ipcMain.handle('screen:toggle', ok(async on => { if (on) await startShare(); else share.stop(); return share.status; }));
ipcMain.handle('screen:now', ok(async () => { if (!shareSlot) shareSlot = await currentSlot(); return share.tick(true); }));
ipcMain.handle('screen:snapshot', ok(async sourceId => {
  const shot = await share.capture(sourceId ?? settings.screenShare?.sourceId);
  return `data:image/jpeg;base64,${toJpeg(shot.img).toString('base64')}`;
}));
ipcMain.handle('screen:defaultPrompt', ok(() => defaultPrompt()));
ipcMain.handle('screen:defaults', ok(() => ({ prompt: defaultPrompt(), twitchPrompt: defaultTwitchPrompt(), bots: DEFAULT_BOTS })));
ipcMain.handle('screen:chatNow', ok(async () => { if (!shareSlot) shareSlot = await currentSlot(); return share.tick('twitch'); }));
ipcMain.handle('overlay:sync', ok(() => syncOverlay()));
ipcMain.handle('chat:cancel', ok(turnId => chat.cancel(turnId)));
ipcMain.handle('chat:open', ok(() => createChat()));
ipcMain.handle('character:state', ok(() => characterState));
// PC microphone
ipcMain.on('mic:chunk', (_e, data) => mic.onChunk(data));
ipcMain.on('mic:event', (_e, ev) => mic.onEvent(ev ?? {}));
ipcMain.handle('mic:status', ok(() => mic.status()));
ipcMain.handle('mic:ptt', ok(down => mic.ptt(!!down)));
ipcMain.handle('mic:toggle', ok(() => mic.toggle()));
ipcMain.handle('mic:pause', ok(p => mic.setPaused(p)));
ipcMain.handle('mic:cancel', ok(() => mic.cancel()));
ipcMain.handle('mic:devices', ok(() => mic.listDevices()));
ipcMain.handle('mic:test', ok(on => { if (on && !settings.voiceInput?.enabled) throw new Error(t('Active d’abord le micro.')); mic.test(on); }));
ipcMain.handle('emotion:test', ok(emotion => showEmotion(emotion, { holdMs: 3000 })));
// Game companion
ipcMain.handle('game:windows', ok(() => listAppWindows(new Set([process.pid, ...app.getAppMetrics().map(m => m.pid)]))));
ipcMain.handle('game:pickFile', ok(async kind => {
  const r = await dialog.showOpenDialog(controlWin, { title: kind === 'app' ? t('Application à lancer avec le jeu') : t('Exécutable du jeu'), ...(WIN ? { filters: [{ name: t('Programmes'), extensions: kind === 'app' ? ['exe', 'lnk', 'bat', 'cmd', 'url'] : ['exe'] }] } : {}) });
  return r.canceled ? null : r.filePaths[0];
}));
ipcMain.handle('game:status', ok(() => ({ active: activeGame ? { name: activeGame.name, exe: activeGame.exe } : null, tools: toolHost.status })));
ipcMain.handle('fool:open', ok(() => createFool()));
// Character reaction: off-memory turn without tools (source 'fool', see toolsFor),
// never on top of a conversation in progress.
ipcMain.handle('fool:react', ok(async ev => {
  const text = foolPrompt(ev, t);
  if (!text || !settings.fool?.react || chat.busy || characterState?.state === 'Talking') return false;
  await chat.send({ slot: await currentSlot(), text, speech: settings.speech ?? 'client', retention: 'none', interrupt: false, source: 'fool' });
  return true;
}));
ipcMain.handle('game:look', ok(() => game.lookNow()));
// Integrations
ipcMain.handle('mcp:status', ok(() => mcp.status()));
ipcMain.handle('mcp:refresh', ok(() => mcp.refresh().then(() => mcp.status())));
// Secret of a server: { key, env, headers } (or a single key); null = forget everything.
function setMcpSecret(id, value) {
  if (value == null) { forgetMcpSecrets(id); return; }
  if (!vault.ready()) throw new Error(t('Chiffrement indisponible : clé non enregistrée.'));
  let obj = typeof value === 'string' ? { key: value } : value;
  // Edit: a null value keeps the one already saved; key not provided = kept.
  if (obj.merge) {
    const old = normSecret(decryptSecret(id));
    const keep = (now, before) => Object.fromEntries(Object.entries(now ?? {}).map(([k, v]) => [k, v === null ? before[k] ?? '' : v]));
    obj = { key: obj.key === undefined ? old.key : obj.key, env: keep(obj.env, old.env), headers: keep(obj.headers, old.headers) };
  }
  const v = JSON.stringify({ key: obj.key ?? null, env: obj.env ?? {}, headers: obj.headers ?? {} });
  settings = { ...settings, mcpSecrets: { ...settings.mcpSecrets, [id]: vault.encrypt(v) } };
  saveSettings();
}
ipcMain.handle('mcp:setSecret', ok((id, value) => { setMcpSecret(id, value); return true; }));
// Names of the saved secret values (never the values themselves).
ipcMain.handle('mcp:secretKeys', ok(id => {
  const s = normSecret(decryptSecret(id));
  return { key: !!s.key, env: Object.keys(s.env), headers: Object.keys(s.headers), oauth: !!oauthStore(id).get().tokens };
}));
// Test before saving: connection (account login may open the browser) and list of tools.
ipcMain.handle('mcp:test', ok(async (draft, secret) => {
  if (secret !== undefined) setMcpSecret(draft.id, secret);
  try {
    const tools = await mcp.probe(draft, { interactive: true });
    return { ok: true, tools, oauth: !!oauthStore(draft.id).get().tokens };
  } catch (e) { return { ok: false, error: e.message, code: e.code ?? null }; }
}));
ipcMain.handle('mcp:login', ok(id => mcp.login(id)));
ipcMain.handle('mcp:prereqs', ok(() => mcpPrereqs()));
ipcMain.handle('mcp:importClaude', ok(() => {
  const f = path.join(process.env.APPDATA || path.join(os.homedir(), '.config'), 'Claude', 'claude_desktop_config.json');
  if (!fs.existsSync(f)) throw new Error(t('Configuration de Claude Desktop introuvable.'));
  const servers = JSON.parse(fs.readFileSync(f, 'utf8')).mcpServers ?? {};
  // Environment variables and headers (often keys) go into the encrypted secret.
  return parseMcpConfig(JSON.stringify({ mcpServers: servers }));
}));
ipcMain.handle('tools:slots', ok(async () => {
  const list = DEMO ? [] : await dev().request('GET', '/v1/api/data/user/tool-integrations').catch(() => []);
  const others = (list ?? []).filter(i => i.integration_id !== settings.toolIntegrationId).reduce((n, i) => n + (i.tools?.length ?? 0), 0);
  return { ours: toolHost.status.tools.length, others, online: toolHost.status.state, error: toolHost.status.state === 'error' ? toolHost.status.error : null, plugin: pluginAgents };
}));
ipcMain.handle('tools:log', ok(() => toolLog));
// Platforms
ipcMain.handle('platforms:status', ok(() => ({ ...platformState, twitchBot: { ...platformState.twitchBot, connected: !!getTwitchBot(), login: twitchBot?.me?.login ?? null }, youtubeKey: !!secretGet('youtube') })));
ipcMain.handle('platforms:twitchBotStart', ok(async clientId => {
  clientId = String(clientId ?? '').trim();
  if (!/^[a-z0-9]{20,40}$/i.test(clientId)) throw new Error(t('Identifiant client Twitch invalide.'));
  botFlow?.abort();
  const start = await twitchDeviceStart(clientId);
  botFlow = new AbortController();
  twitchDeviceWait(clientId, start, { signal: botFlow.signal }).then(async tk => {
    settings = { ...settings, platforms: { ...platCfg(), twitchBot: { clientId } } };
    secretSet('twitch', tk);
    twitchBot = null;
    const me = await getTwitchBot().whoami().catch(() => null);
    platStatus('twitchBot', { state: 'connected', login: me?.login ?? null });
    logActivity('Stream', t('Bot Twitch connecté : {l}', { l: me?.login ?? '?' }));
  }).catch(e => platStatus('twitchBot', { state: 'error', error: e.message }));
  shell.openExternal(start.verification_uri);
  return { code: start.user_code, url: start.verification_uri };
}));
ipcMain.handle('platforms:twitchBotForget', ok(() => { botFlow?.abort(); secretSet('twitch', null); twitchBot = null; platStatus('twitchBot', { state: 'off', login: null }); }));
ipcMain.handle('platforms:youtubeKey', ok(key => { secretSet('youtube', key ? String(key).trim() : null); return true; }));
ipcMain.handle('agents:pickFolder', ok(async () => {
  const r = await dialog.showOpenDialog(controlWin, { title: t('Dossier où l’agent peut travailler'), properties: ['openDirectory'] });
  return r.canceled ? null : r.filePaths[0];
}));
ipcMain.handle('perf:status', ok(() => perf.status()));
ipcMain.handle('lights:open', ok(async projectId => {
  createLights();
  if (projectId) { await openLightsReady({ hidden: false }); lightsWin?.webContents.send('lights:load', projectId); }
}));
ipcMain.handle('lights:saved', ok(() => { controlWin?.webContents.send('lights:saved'); }));
ipcMain.handle('updates:status', ok(() => updates.status));
ipcMain.handle('updates:check', ok(() => updates.check('manual')));
ipcMain.handle('updates:install', ok(() => updates.install()));
ipcMain.handle('news:get', ok(() => ({
  version: app.getVersion(), news: newsShown,
  covers: newsShown.some(n => n.items.some(i => i.packs)) ? shippedPacks(words).map(p => ({ name: p.name, image: pathToFileURL(p.image).href })) : [],
})));
ipcMain.handle('news:open', ok(() => createNews(latestNews(app.getVersion()))));
ipcMain.handle('app:info', ok(() => ({ version: app.getVersion(), home: appHome(), electron: process.versions.electron, packaged: app.isPackaged })));
ipcMain.handle('app:openFolder', ok(() => shell.openPath(appHome())));
ipcMain.handle('perf:pickApp', ok(async () => {
  const r = await dialog.showOpenDialog(controlWin, { title: t('Choisir une application'), ...(WIN ? { filters: [{ name: t('Applications'), extensions: ['exe'] }] } : {}) });
  return r.canceled ? null : normalizeExe(r.filePaths[0]);
}));
ipcMain.handle('window:env', ok(() => ({ mica: MICA, titlebar: TITLEBAR_H })));
ipcMain.handle('settings:open', ok(page => createControl(page)));
ipcMain.handle('external:open', ok(url => { if (/^https:\/\//.test(url)) shell.openExternal(url); }));
ipcMain.handle('char:list', ok(() => characters.list()));
ipcMain.handle('char:thumb', ok((slot, cloth, fresh) => characters.thumb(slot, cloth, fresh)));
ipcMain.handle('char:select', ok(slot => characters.select(slot)));
ipcMain.handle('char:wear', ok((slot, cloth) => characters.wear(slot, cloth)));
ipcMain.handle('char:configure', ok((slot, cloth, opts) => characters.configureOutfit(slot, cloth, opts)));
ipcMain.handle('char:download', ok((slot, cloth) => characters.ensureModel(slot, cloth, { force: true })));
ipcMain.handle('char:removeOutfit', ok((slot, cloth) => characters.removeOutfit(slot, cloth)));
ipcMain.handle('char:update', ok((slot, patch) => characters.update(slot, patch)));
ipcMain.handle('char:open', ok((slot, tab) => createCharacterWindow(slot, tab)));
ipcMain.handle('studio:open', ok(() => createStudio()));
ipcMain.handle('welcome:done', ok(() => {
  settings = { ...settings, welcomeDone: true };
  saveSettings();
  welcomeWin?.close();
}));
ipcMain.handle('char:uploadOutfit', ok(async (slot, cloth) => {
  const r = await dialog.showOpenDialog(charWin ?? chatWin, { title: t('Modèle VRM pour cette tenue'), filters: [{ name: 'VRM', extensions: ['vrm'] }] });
  if (r.canceled) return false;
  await characters.uploadOutfit(slot, cloth, r.filePaths[0]);
  return true;
}));
ipcMain.handle('voice:pickFile', ok(async () => {
  const r = await dialog.showOpenDialog(charWin, { title: t('Échantillon de voix'), filters: [{ name: 'Audio', extensions: ['wav', 'mp3', 'm4a', 'ogg', 'flac'] }] });
  return r.canceled ? null : r.filePaths[0];
}));
ipcMain.handle('voice:upload', ok(opts => characters.uploadVoice(opts)));
ipcMain.handle('device:api', ok((method, sub, body) => dev().request(method, `/v1/api/data/user${sub}`, body)));

app.whenReady().then(async () => {
  setLanguage(resolveLanguage(settings.language, app.getLocale()));
  // Vault locked: it stays plugged in, to refuse saving rather than write in plain text.
  if (await vault.init(safeStorage, appHome()) || vault.isLocked()) setProtector(vault);
  if (!SHOTS) createTray();
  // Automatic startup can also be disabled in the Task Manager.
  try { settings.startAtLogin = isStartAtLogin(); } catch { /* not supported */ }
  // Settings from before this version: the name of the chosen monitor is remembered.
  if (settings.displayId != null && !settings.displayLabel) {
    const d = screen.getAllDisplays().find(x => x.id === settings.displayId);
    if (d?.label) { settings.displayLabel = d.label; saveSettings(); }
  }
  watchAnimations();
  ensureReachable().catch(() => {}).finally(() => { if (DEMO || loadDevice()) { chat.startStatePolling(); syncSystemPrompt(); currentSlot().then(s => { shareSlot = s; }).catch(() => {}); syncTools(); followPodNow(); } });
  powerMonitor.on('resume', onWake);
  const checkDesktop = () => { desktopWatch.checkSoon(); for (const w of extraWalls.values()) w.watch.checkSoon(); };
  for (const ev of ['resume', 'unlock-screen']) powerMonitor.on(ev, checkDesktop);
  for (const ev of ['display-metrics-changed', 'display-added', 'display-removed']) screen.on(ev, checkDesktop);
  app.on('before-quit', () => { desktopWatch.stop(); for (const w of extraWalls.values()) w.watch.stop(); });
  // Global shortcut to open the chat.
  try { globalShortcut.register('Ctrl+Alt+C', createChat); } catch { /* already taken */ }
  try { globalShortcut.register('Ctrl+Alt+P', () => setCommentsPaused(!(settings.companion?.paused === true))); } catch { /* already taken */ }
  // Ctrl+Alt+G: "look at my screen" right away.
  // Ctrl+Alt+G: during a live, immediate screen comment; otherwise, she looks at the game.
  try { globalShortcut.register('Ctrl+Alt+G', () => { (shareSlot ? Promise.resolve() : currentSlot().then(s => { shareSlot = s; })).then(() => (share.status.enabled ? share.tick(true) : game.lookNow())).catch(e => logActivity('Jeu', e.message)); }); } catch { /* already taken */ }
  syncOverlay();
  installExampleScenes();
  // MCP bridge of the light editor (codie-lights): 127.0.0.1, token.
  if (!SHOTS && !process.env.CODIE_WP_RENDER) lightsBridge = startLightsBridge({
    home: appHome(), getWin: () => lightsWin, openWin: openLightsReady,
    log: line => fs.appendFile(path.join(appHome(), 'wallpaper.log'), `${new Date().toISOString()} ${line}\n`, () => {}),
  });
  // Hidden tests: never a wallpaper on the real desktop.
  if (process.env.CODIE_WP_RENDER) { renderCharacter(process.env.CODIE_WP_RENDER).catch(e => fs.appendFileSync(path.join(appHome(), 'wallpaper.log'), `rendu : ${e.stack}\n`)).finally(() => app.exit(0)); return; }
  if (SHOTS) { runScreenshots(SHOTS).catch(e => fs.appendFileSync(path.join(appHome(), 'wallpaper.log'), `captures : ${e.stack}\n`)).finally(() => app.exit(0)); return; }
  if (!process.env.CODIE_WP_HIDDEN) { createWallpaper(); waitForChosenDisplay(); perf.start(); if (WIN) desktopWatch.start(); }
  startUpdates();
  if (!SHOTS) { mic.apply(); game.start(); if (!DEMO) mcp.refresh().catch(() => {}); }
  // Hidden diagnostics: CODIE_WP_MICTEST=1 logs the microphones and the level for 4 s (nothing is sent).
  if (process.env.CODIE_WP_MICTEST) setTimeout(async () => {
    const lg = l => fs.appendFileSync(path.join(appHome(), 'wallpaper.log'), `${new Date().toISOString()} test micro : ${l}\n`);
    await new Promise(r => setTimeout(r, 2500));
    const devs = await mic.listDevices();
    lg(`${devs.length} micro(s) : ${devs.map(d => d.label).join(' | ')}`);
    const levels = [];
    const h = (_e, ev) => { if (ev?.type === 'level') levels.push(ev.level); if (ev?.type === 'error') lg(`erreur ${ev.message}`); };
    ipcMain.on('mic:event', h);
    mic.test(true);
    // Each microphone, 1.5 s: maximum level (names not logged).
    for (const [i, d] of devs.entries()) {
      levels.length = 0;
      mic.send({ type: 'config', deviceId: d.id, mode: 'ptt', silenceMs: 800 });
      mic.send({ type: 'monitor', on: true });
      await new Promise(r => setTimeout(r, 1500));
      lg(`micro n°${i + 1} : max ${Math.max(0, ...levels).toFixed(4)} (${levels.length} mesures)`);
    }
    setTimeout(() => { mic.test(false); ipcMain.removeListener('mic:event', h); lg(`${levels.length} mesures de niveau, max ${Math.max(0, ...levels).toFixed(6)}, moyenne ${(levels.reduce((a, b) => a + b, 0) / Math.max(1, levels.length)).toFixed(6)}`); }, 4000);
  }, 3000);
  const startScene = sceneArg(process.argv);
  if (startScene) openSceneFile(startScene);
  if (needsWelcome() || process.env.CODIE_WP_WELCOME) createWelcome();
  else if (!deviceState().paired || !settings.model) createControl();
  announceNews();
  if (process.env.CODIE_WP_CHAT) createChat();
  if (process.env.CODIE_WP_STUDIO) createStudio();
  if (process.env.CODIE_WP_FOOL) createFool();
  if (process.env.CODIE_WP_EDITOR) createEditor(process.env.CODIE_WP_EDITOR === '1' ? null : process.env.CODIE_WP_EDITOR);
  if (process.env.CODIE_WP_CHAR) createCharacterWindow(Number(process.env.CODIE_WP_CHAR) || null);
  screen.on('display-metrics-changed', placeWallpaper);
  screen.on('display-added', placeWallpaper);
  screen.on('display-removed', placeWallpaper);
});

// ---- Character rendering on a transparent background (presentation visuals) ------------
// CODIE_WP_RENDER=file.png; CODIE_WP_RENDER_POSES="wave@1.6,happyBounce@2"; size 1200×1500.
async function renderCharacter(out) {
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const win = new BrowserWindow({ show: false, width: 1200, height: 1500, useContentSize: true, transparent: true, backgroundColor: '#00000000', webPreferences: { offscreen: true, preload: PRELOAD, backgroundThrottling: false } });
  win.loadFile(R('wallpaper.html'), { query: { preview: '1' } });
  await new Promise(r => win.webContents.once('did-finish-load', r));
  await win.webContents.insertCSS('html, body { background: transparent !important; } #layers, #msg { display: none !important; }');
  const poses = (process.env.CODIE_WP_RENDER_POSES || 'wave@1.6').split(',');
  const light = JSON.parse(process.env.CODIE_WP_RENDER_LIGHT || 'null') ?? {
    ambient: { color: '#d9c2ff', intensity: 0.75 }, key: { color: '#ff8fe8', intensity: 1.5, azimuth: 35, elevation: 25 }, rim: { color: '#7fe9ff', intensity: 2.2, azimuth: -150, elevation: 20 },
  };
  for (const [i, p] of poses.entries()) {
    const [id, hold] = p.split('@');
    const scene = scenes.resolve('render', {
      name: 'render', layers: [{ id: 'character', type: 'character' }], lighting: light,
      character: { cycle: 'fixed', greet: false, spots: [{ id: 's', x: 0, y: Number(process.env.CODIE_WP_RENDER_Y) || -0.02, zoom: Number(process.env.CODIE_WP_RENDER_ZOOM) || 0.95, rotation: Number(process.env.CODIE_WP_RENDER_ROT) || -18, tilt: -4, pose: id === 'idle' ? { type: 'idle' } : { type: 'builtin', id, hold: Number(hold) || 0 }, lookAtCursor: true }] },
    });
    win.webContents.send('state', { settings, background: wallpaperBackground(), desktopMode, device: deviceState(), scene, preview: { spot: 0, play: false } });
    win.webContents.send('cursor', { x: 0.62, y: 0.3 });
    await wait(i === 0 ? 7000 : 3500);
    const file = poses.length > 1 ? out.replace(/\.png$/, `-${id}-${hold ?? 0}.png`) : out;
    fs.writeFileSync(file, (await win.webContents.capturePage()).toPNG());
  }
  win.destroy();
}

// ---- Screenshots for the presentation page --------------------------------
async function runScreenshots(dir) {
  fs.mkdirSync(dir, { recursive: true });
  // CODIE_WP_SHOTS_SCRIPT=file.mjs: custom captures (presentation video), same hidden windows.
  if (process.env.CODIE_WP_SHOTS_SCRIPT) {
    const mod = await import(pathToFileURL(process.env.CODIE_WP_SHOTS_SCRIPT).href);
    return mod.default({ dir, t, createControl, createChat, createEditor, createWallpaper, walls: () => ({ main: wallpaperWin, extra: [...extraWalls.values()], relay, sync: syncWalls, push: pushState }), scenes, appHome, R, PRELOAD, BrowserWindow, wins: () => ({ controlWin, chatWin, editorWin, previewView }), sendState: w => w.webContents.send('state', { settings, background: wallpaperBackground(), desktopMode, device: deviceState(), scene: activeScene() }), setSettings: p => { settings = { ...settings, ...p }; } });
  }
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const js = (w, code) => w.webContents.executeJavaScript(code);
  const save = async (w, name) => fs.writeFileSync(path.join(dir, `${name}.png`), (await w.webContents.capturePage()).toPNG());
  const loaded = w => new Promise(r => w.webContents.once('did-finish-load', r));
  const bounds = {};

  // Settings
  createControl('wallpaper');
  controlWin.setContentSize(980, 760);
  await loaded(controlWin); await wait(3000);
  await save(controlWin, 'settings-1');
  const page = id => js(controlWin, `document.querySelector('.nav-item[data-page="${id}"]').click()`);
  await page('performances'); await wait(1500);
  await save(controlWin, 'settings-2');
  // Streaming mode: now a settings page.
  await page('streaming'); await wait(2500);
  await js(controlWin, "(() => { const c = document.getElementById('twOn'); if (!c.checked) c.click(); const i = document.getElementById('twChannel'); i.value = 'my_channel'; i.dispatchEvent(new Event('change')); })()"); await wait(1200);
  await save(controlWin, 'chat-streaming');
  controlWin.destroy();

  // Chat
  createChat();
  chatWin.setContentSize(480, 820);
  await loaded(chatWin); await wait(4000);
  await save(chatWin, 'chat');
  for (let k = 0; k < 4; k++) {
    if (await js(chatWin, "(() => { const m = document.getElementById('charMenu'); if (m.hidden) document.getElementById('whoBtn').click(); return document.querySelectorAll('#outfitList .outfit').length; })()")) break;
    await wait(1500);
  }
  await wait(2500);
  await save(chatWin, 'chat-character');
  chatWin.destroy();

  // Character
  createCharacterWindow(1);
  await loaded(charWin); await wait(3000);
  for (const tab of ['info', 'persona', 'outfits', 'anims', 'voice', 'history', 'memory', 'diary']) {
    await js(charWin, `document.querySelector('[data-tab="${tab}"]').click()`); await wait(1800);
    await save(charWin, `character-${tab}`);
  }
  charWin.destroy();

  // Scene editor + full-screen render of each scene
  for (const x of scenes.list()) localizeScene(x.id);
  const list = scenes.list();
  const off = new BrowserWindow({ show: false, width: 1920, height: 1080, useContentSize: true, webPreferences: { offscreen: true, preload: PRELOAD, backgroundThrottling: false } });
  off.loadFile(R('wallpaper.html'));
  await loaded(off); await wait(2500);
  for (const [i, sc] of list.entries()) {
    const slug = `scene-${i + 1}`;
    settings = { ...settings, scene: sc.id };
    off.webContents.send('state', { settings, background: wallpaperBackground(), desktopMode, device: deviceState(), scene: activeScene() });
    off.webContents.send('cursor', { x: 0.45, y: 0.35 });
    await wait(i === 0 ? 7000 : 4500);
    await save(off, `${slug}-wallpaper`);
    if (i === 0) createEditor(sc.id); else editorWin.webContents.send('editor:open', sc.id);
    if (i === 0) await loaded(editorWin);
    await wait(i === 0 ? 8000 : 5000);
    // The scene thumbnail comes from its preview.
    try { const img = await previewView.webContents.capturePage(); if (!img.isEmpty()) scenes.setThumbnail(sc.id, img.resize({ width: 480, quality: 'good' }).toJPEG(82)); } catch { /* preview missing */ }
    await save(editorWin, `${slug}-editor`);
    fs.writeFileSync(path.join(dir, `${slug}-editor-preview.png`), (await previewView.webContents.capturePage()).toPNG());
    bounds[slug] = await js(editorWin, "(() => { const r = document.getElementById('stage').getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height }; })()");
  }
  fs.writeFileSync(path.join(dir, 'bounds.json'), JSON.stringify({ ...bounds, scenes: list.map(x => ({ id: x.id, name: x.name })) }, null, 2));
  off.destroy();
}

// .codiescene file opened from Explorer (double-click): import then editor.
const sceneArg = argv => argv.find(a => /\.codiescene$/i.test(a) && fs.existsSync(a));
function openSceneFile(file) {
  try { createEditor(scenes.importFrom(file)); } catch (e) { dialog.showErrorBox(t('Import impossible'), t(e.message)); }
}
// Texts of an example scene in the interface language.
function localizeScene(id) {
  const s = scenes.get(id);
  scenes.save(id, {
    ...s, name: t(s.name), description: t(s.description),
    layers: s.layers.map(l => ({ ...l, name: l.name ? t(l.name) : l.name })),
    character: { ...s.character, spots: s.character.spots.map(sp => ({ ...sp, name: t(sp.name) })) },
  });
}
// First launch: the example scenes shipped with the application.
const DEFAULT_SCENE = 'chambre-nuit-pluie.codiescene';
function installExampleScenes() {
  if (settings.examplesInstalled) return;
  const dir = app.isPackaged ? path.join(process.resourcesPath, 'scenes') : path.join(here, '..', '..', 'examples', 'scenes');
  const known = new Set(scenes.list().map(x => x.name));
  let fallback = null;
  try {
    for (const f of fs.readdirSync(dir).filter(f => f.endsWith('.codiescene'))) {
      const id = scenes.importFrom(path.join(dir, f));
      if (known.has(scenes.get(id).name)) { scenes.remove(id); continue; } // already there
      localizeScene(id);
      if (f === DEFAULT_SCENE) fallback = id;
    }
  } catch { /* no examples */ }
  // First launch: a real backdrop rather than the Windows background (often a plain colour).
  if (FIRST_LAUNCH && !DEMO && fallback && !settings.scene) settings = { ...settings, scene: fallback };
  settings = { ...settings, examplesInstalled: true };
  saveSettings();
}

app.on('second-instance', (_e, argv) => {
  const f = sceneArg(argv);
  if (f) openSceneFile(f);
  else if (argv.includes('--chat')) createChat();
  else if (argv.includes('--mic')) mic.toggle();
  else if (argv.includes('--quit')) app.quit();
  else createControl();
});
app.on('will-quit', () => { podEvents.stop(); podFollow.stop(); kwinBridge?.stop(); globalShortcut.unregisterAll(); lightsBridge?.stop(); game.stop(); mcp.closeAll(); });
app.on('window-all-closed', e => e.preventDefault?.());
