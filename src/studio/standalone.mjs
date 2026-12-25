// Studio d'animation seul, sans le fond d'écran (développement, pilotage MCP).
//   npm run studio
// Variables utiles :
//   CODIE_AE_MODEL   fichier .vrm à ouvrir (sinon le modèle du fond d'écran)
//   CODIE_AE_HIDDEN  1 = fenêtre cachée, rendu hors écran (tests, pilotage MCP)
//   CODIE_WALLPAPER_HOME  dossier de l'app (comme le fond d'écran)
import { app } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { appHome } from '../shared/device.mjs';
import { registerStudioScheme, setupStudio, openStudio, stopBridge } from '../main/studio.mjs';
import { getDictionary, getLanguage, resolveLanguage, setLanguage, t } from '../shared/i18n.mjs';

const HIDDEN = process.env.CODIE_AE_HIDDEN === '1';
const settings = () => { try { return JSON.parse(fs.readFileSync(path.join(appHome(), 'settings.json'), 'utf8')); } catch { return {}; } };
fs.mkdirSync(path.join(appHome(), 'anim-editor'), { recursive: true });
app.setPath('userData', path.join(appHome(), 'anim-editor', 'electron'));
if (HIDDEN) app.commandLine.appendSwitch('force-device-scale-factor', '1');
registerStudioScheme();

app.whenReady().then(() => {
  setLanguage(resolveLanguage(settings().language, app.getLocale()));
  setupStudio({ t, i18n: () => ({ lang: getLanguage(), dict: getDictionary() }), model: () => settings().model?.vrm ?? null, emotions: () => settings().emotions?.map ?? {}, hidden: HIDDEN });
  openStudio();
});
app.on('window-all-closed', () => app.quit());
app.on('will-quit', stopBridge);
