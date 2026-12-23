// Intégration Linux hors rendu : démarrage automatique
// et capture d'écran sous Wayland.
import { desktopCapturer, nativeImage, app } from 'electron';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const LINUX = process.platform === 'linux';
const WAYLAND = LINUX && !!process.env.WAYLAND_DISPLAY;
const onPath = cmd => (process.env.PATH ?? '').split(':').some(d => d && fs.existsSync(path.join(d, cmd)));
// Les programmes du système ne doivent pas charger les bibliothèques de l'AppImage.
const hostEnv = () => { const env = { ...process.env }; if (env.APPIMAGE) delete env.LD_LIBRARY_PATH; return env; };

const autostartFile = () => path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'autostart', 'codie-wallpaper.desktop');
const quote = s => `"${s.replace(/(["`$\\])/g, '\\$1')}"`;
export const linuxStartsAtLogin = () => fs.existsSync(autostartFile());
export function linuxSetStartAtLogin(on) {
  const file = autostartFile();
  if (!on) { fs.rmSync(file, { force: true }); return; }
  const cmd = process.env.APPIMAGE ? [process.env.APPIMAGE] : app.isPackaged ? [process.execPath] : [process.execPath, app.getAppPath()];
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `[Desktop Entry]\nType=Application\nName=Codie Wallpaper\nExec=${cmd.map(quote).join(' ')} --autostart\nTerminal=false\n`);
}

// Sous Wayland, desktopCapturer ouvre la fenêtre de partage du système à chaque
// appel : on préfère l'outil de capture du bureau (Spectacle, grim), silencieux.
const tool = !WAYLAND ? null : onPath('spectacle') && /KDE/i.test(process.env.XDG_CURRENT_DESKTOP ?? '') ? 'spectacle' : onPath('grim') ? 'grim' : null;
const SOURCES = {
  spectacle: [['screen:current:0', 'Current screen', ['-m']], ['screen:all:0', 'All screens', ['-f']], ['window:active:0', 'Active window', ['-a']]],
  grim: [['screen:all:0', 'All screens', []]],
};
function shoot(args) {
  const file = path.join(app.getPath('temp'), `codie-shot-${process.pid}-${Math.random().toString(36).slice(2)}.png`);
  return new Promise(resolve => {
    execFile(tool, tool === 'spectacle' ? ['-b', '-n', ...args, '-o', file] : [...args, file], { env: hostEnv(), timeout: 10000 }, () => {
      const img = nativeImage.createFromPath(file);
      fs.rm(file, { force: true }, () => {});
      resolve(img);
    });
  });
}

// Même forme que desktopCapturer.getSources. only : identifiants à capturer.
export async function getSources(opts, only = null) {
  if (!tool) return desktopCapturer.getSources(opts);
  const max = opts.thumbnailSize?.width ?? 1920;
  const out = [];
  for (const [id, name, args] of SOURCES[tool]) {
    if (only && !only(id)) continue;
    let img = await shoot(args);
    if (!img.isEmpty() && img.getSize().width > max) img = img.resize({ width: max, quality: 'good' });
    out.push({ id, name, display_id: '', thumbnail: img });
  }
  return out;
}
export const hasCaptureTool = () => !!tool;
// Identifiants que l'outil sait capturer.
export const toolSourceIds = () => (tool ? SOURCES[tool].map(([id]) => id) : []);
