// Capture du jeu. Un jeu DirectX (modèle « flip », comme Zenless Zone Zero) donne en
// capture de fenêtre une image figée (la première prise) ou noire : quand le jeu est au
// premier plan, on capture l'écran qui l'affiche et on recadre sur sa fenêtre. La capture
// de fenêtre ne sert qu'en secours (jeu en arrière-plan).
import { desktopCapturer, screen } from 'electron';
import { getSources, hasCaptureTool, toolSourceIds } from './linux-desktop.mjs';
import { gameSource } from '../shared/capture-source.mjs';
import { cropPlan, scaleCrop } from '../shared/capture-crop.mjs';

// Image presque entièrement noire (capture refusée par le jeu ou la carte graphique).
export function isBlack(img) {
  const small = img.resize({ width: 32, height: 18 }).toBitmap();
  let lit = 0;
  for (let i = 0; i < small.length; i += 4) if (small[i] + small[i + 1] + small[i + 2] > 36) lit++;
  return lit < (small.length / 4) * 0.02;
}

async function fromScreen(rect) {
  const center = screen.screenToDipPoint({ x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 });
  const d = screen.getDisplayNearestPoint(center);
  const origin = screen.dipToScreenPoint({ x: d.bounds.x, y: d.bounds.y });
  const full = { width: Math.round(d.size.width * d.scaleFactor), height: Math.round(d.size.height * d.scaleFactor) };
  const plan = cropPlan(rect, origin, full);
  if (!plan) return null;
  const list = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: plan.request, fetchWindowIcons: false });
  const src = list.find(s => s.display_id === String(d.id)) ?? (list.length === 1 ? list[0] : null);
  if (!src || src.thumbnail.isEmpty()) return null;
  const img = src.thumbnail.crop(scaleCrop(plan, full, src.thumbnail.getSize()));
  return img.isEmpty() ? null : img;
}
async function fromWindow(win) {
  const list = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 1600, height: 1600 }, fetchWindowIcons: false });
  const src = (win?.hwnd && list.find(s => s.id.startsWith(`window:${win.hwnd}:`))) || (win?.title && list.find(s => s.name === win.title));
  return src && !src.thumbnail.isEmpty() ? src.thumbnail : null;
}

// win : { hwnd, title, rect, foreground } ; renvoie { img, how } ou lève une erreur parlante.
export async function captureGame(win) {
  // Wayland : Spectacle capture la fenêtre active, donc le jeu s'il est au premier plan.
  // Sinon, erreur : jamais l'écran entier (voir shared/capture-source.mjs).
  if (hasCaptureTool()) {
    const want = gameSource(toolSourceIds(), win);
    if (!want) throw new Error('fenêtre du jeu inaccessible (mets le jeu au premier plan ; sous Wayland, seul KDE permet cette capture)');
    const img = (await getSources({ thumbnailSize: { width: 1600 } }, id => id === want))[0]?.thumbnail;
    if (img && !img.isEmpty() && !isBlack(img)) return { img, how: 'fenêtre' };
    throw new Error('capture du jeu vide ou noire');
  }
  if (win?.foreground && win.rect) {
    const img = await fromScreen(win.rect);
    if (img && !isBlack(img)) return { img, how: 'écran' };
  }
  const img = await fromWindow(win);
  if (img && !isBlack(img)) return { img, how: 'fenêtre' };
  throw new Error(img ? 'image noire : le jeu refuse la capture (essaie le mode « fenêtre sans bordure »)' : 'fenêtre du jeu introuvable');
}
