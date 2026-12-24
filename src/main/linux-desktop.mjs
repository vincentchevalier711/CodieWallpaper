// Intégration Linux hors rendu : démarrage automatique
// et capture d'écran sous Wayland.
import { desktopCapturer, safeStorage, app } from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const LINUX = process.platform === 'linux';
const WAYLAND = LINUX && !!process.env.WAYLAND_DISPLAY;
const onPath = cmd => (process.env.PATH ?? '').split(':').some(d => d && fs.existsSync(path.join(d, cmd)));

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

// Sous Wayland, la capture passe par le portail (xdg-desktop-portal, PipeWire) :
// l'utilisateur choisit une fenêtre ou un écran dans la fenêtre du système, et
// l'application ne voit que cela. Le jeton rendu par le portail évite de redemander.
export const usesPortal = WAYLAND;
const tokenFile = () => path.join(app.getPath('userData'), 'screencast-tokens');
let tokens = null;
const pending = new Map(), refused = new Set();
async function loadTokens() {
  if (tokens) return tokens;
  let read = {};
  try { read = JSON.parse((await safeStorage.decryptStringAsync(fs.readFileSync(tokenFile()))).result); } catch { /* aucun choix enregistré */ }
  return (tokens ??= read);
}
async function saveTokens() {
  // Sans chiffrement, rien sur le disque : le choix vaut jusqu'à la fermeture.
  if (await safeStorage.isAsyncEncryptionAvailable()) fs.writeFileSync(tokenFile(), await safeStorage.encryptStringAsync(JSON.stringify(tokens)));
}
export const portalHas = async key => !!(await loadTokens())[key];
export async function portalForget(prefix) {
  for (const key of Object.keys(await loadTokens())) if (key.startsWith(prefix)) delete tokens[key];
  for (const key of refused) if (key.startsWith(prefix)) refused.delete(key);
  await saveTokens();
}
async function shoot(key, max) {
  // Après un refus, on ne rouvre pas la fenêtre à chaque capture automatique.
  if (refused.has(key)) throw new Error('partage refusé : choisis de nouveau la fenêtre dans les réglages');
  const saved = await loadTokens();
  let src;
  try {
    [src] = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: max, height: max }, fetchWindowIcons: false, persistMode: 'persistent', restoreToken: saved[key] });
  } catch { /* fenêtre du système fermée, ou jeton invalide */ }
  if (!src) { delete saved[key]; await saveTokens(); refused.add(key); throw new Error('partage refusé : choisis de nouveau la fenêtre dans les réglages'); }
  const token = desktopCapturer.getRestoreToken(src.id) || src.restoreToken;
  if (token) { saved[key] = token; await saveTokens(); }
  return src.thumbnail;
}
// Une seule demande à la fois par clé : les captures suivantes attendent le même choix.
export function portalCapture(key, max = 1920) {
  if (!pending.has(key)) pending.set(key, shoot(key, max).finally(() => pending.delete(key)));
  return pending.get(key);
}
