// "What's new" window, shown once after an update.
// One entry per version worth announcing, the newest first. The texts are in French and
// serve as translation keys, like the rest of the interface. Keep an entry short: the
// full list of changes is in the release notes.
//   items: { icon, title, text, packs?: show the covers of the shipped packs,
//            action?: { label, settings: page } or { label, studio: true } }
export const NEWS = [
  {
    version: '2.5.0',
    items: [
      {
        icon: '🎭', title: 'Trois packs d’animations', packs: true,
        text: 'Donne une personnalité à ton personnage : ses poses, ses petits gestes et ses réactions changent selon le pack. Prends seulement les animations, ou tout le mode Vivant. Rien ne change tant que tu n’as pas choisi.',
        action: { label: 'Choisir un pack', settings: 'animations' },
      },
      { icon: '📦', title: 'Crée et partage tes packs', text: 'Exporte tes animations et ton mode Vivant dans un seul fichier, avec un nom et une image, et importe ceux des autres.' },
      { icon: '🪑', title: 'Ton personnage peut s’asseoir', text: 'De nouvelles postures au sol, avec de vrais mouvements pour s’y installer et se relever. Il sort même parfois son téléphone.' },
      { icon: '🎬', title: 'Un studio plus pratique', text: 'Ouvre une animation de ta bibliothèque pour la retoucher, et fais apparaître un téléphone dans sa main.', action: { label: 'Ouvrir le studio d’animation', studio: true } },
    ],
  },
];

// Last version without this window: what comes after it is new for someone who has never seen it.
const BEFORE = '2.4.0';
const parts = v => String(v ?? '').split('-')[0].split('.').map(n => Number(n) || 0);
export function compareVersions(a, b) {
  const x = parts(a), y = parts(b);
  for (let i = 0; i < 3; i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) < (y[i] ?? 0) ? -1 : 1;
  return 0;
}

// What to announce at startup. seen: last version announced on this PC.
// Nothing on a new installation: everything is new there.
export function newsToShow({ seen, current, firstLaunch, news = NEWS }) {
  if (firstLaunch) return [];
  return news.filter(n => compareVersions(n.version, seen || BEFORE) > 0 && compareVersions(n.version, current) <= 0);
}
// On request (settings): the last announcement, whatever has already been seen.
export const latestNews = (current, news = NEWS) => news.filter(n => compareVersions(n.version, current) <= 0).slice(0, 1);
