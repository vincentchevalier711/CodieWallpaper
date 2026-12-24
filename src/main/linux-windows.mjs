// Fenêtres ouvertes sous Linux : sous Wayland, seul le compositeur les connaît.
// Le script KWin les envoie ici chaque seconde ; ailleurs la liste reste vide.
let windows = [], at = 0;
export function setWindows(list) { windows = Array.isArray(list) ? list : []; at = Date.now(); }
export const openWindows = () => (Date.now() - at < 5000 ? windows : []);
