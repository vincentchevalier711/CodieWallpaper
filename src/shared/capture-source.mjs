// Choix de la source pour l'outil de capture du système (Linux, Wayland).
// Règle : ne jamais capturer plus large que ce qui est demandé. Une fenêtre
// introuvable donne null (donc une erreur), jamais l'écran entier, qui peut
// montrer des messages ou des mots de passe. Fonctions pures, testées
// (test/capture-source.test.mjs).
export const ACTIVE_WINDOW = 'window:active:0';
export const CURRENT_SCREEN = 'screen:current:0';
export const ALL_SCREENS = 'screen:all:0';

// « Regarder le jeu » : seulement la fenêtre active, et seulement si c'est le jeu.
export function gameSource(available, win) {
  return win?.foreground && available.includes(ACTIVE_WINDOW) ? ACTIVE_WINDOW : null;
}

// Partage d'écran : la source choisie. Sans choix, ou avec un écran choisi sous un
// autre système de capture, la première source proposée (toujours un écran).
export function shareSource(available, wanted) {
  if (wanted && available.includes(wanted)) return wanted;
  if (wanted?.startsWith('window:') || wanted === CURRENT_SCREEN || wanted === ALL_SCREENS) return null;
  return available[0] ?? null;
}
