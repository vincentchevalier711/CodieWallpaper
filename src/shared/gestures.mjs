// Geste joué avec une émotion : choix fait dans Réglages › Animations, sinon
// quelques animations intégrées. Les identifiants enregistrés portent leur
// provenance : « builtin:<id> » (intégrée) ou « lib:<id> » (bibliothèque).

// Seulement des animations écrites pour l'app. Sans geste qui convienne
// (surprise, tristesse, contrariété), le visage réagit seul.
export const DEFAULT_GESTURES = {
  joy: ['happyBounce', 'headTilt'], laugh: ['happyBounce'], excited: ['happyBounce'],
  shy: ['headTilt'], proud: ['handsBehindBack'], think: ['lookAround'],
  nervous: ['lookAround', 'weightShift'], tired: ['yawn', 'stretch'],
};

// Gestes d'une émotion : ceux de l'utilisateur (liste vide = aucun), sinon ceux par défaut.
export function gesturesFor(emotion, rule) {
  const defaults = (DEFAULT_GESTURES[emotion] ?? []).map(id => ({ id: `builtin:${id}`, weight: 1 }));
  if (!Array.isArray(rule?.anims)) return defaults;
  // Avant la 2.1.3, l'app enregistrait des gestes « react: » d'un pack jamais livré.
  const own = rule.anims.filter(a => typeof a?.id === 'string' && !a.id.startsWith('react:'));
  return own.length || !rule.anims.length ? own : defaults;
}

// Mouvements intégrés (définis dans renderer/motion.mjs), pour les listes.
export const VARIANT_LABELS = {
  lookAround: 'Regarder autour', headTilt: 'Pencher la tête', stretch: 'S’étirer', handsBehindBack: 'Mains dans le dos',
  weightShift: 'Changer d’appui', wave: 'Faire coucou', yawn: 'Bâiller', doze: 'Somnoler', happyBounce: 'Petit sourire',
};

export const animationId = id => String(id).replace(/^(builtin|lib):/, '');

// Tire un geste disponible selon sa fréquence, en évitant de répéter le dernier.
// available : ids préfixés jouables. Renvoie l'id pour le moteur d'animation, ou null.
export function pickGesture(gestures, available, { last = null, random = Math.random } = {}) {
  let pool = gestures.filter(g => available.has(g.id));
  if (pool.length > 1) pool = pool.filter(g => animationId(g.id) !== last);
  const w = g => (g.weight > 0 ? g.weight : 1);
  let r = random() * pool.reduce((s, g) => s + w(g), 0);
  for (const g of pool) if ((r -= w(g)) <= 0) return animationId(g.id);
  return pool.length ? animationId(pool.at(-1).id) : null;
}
