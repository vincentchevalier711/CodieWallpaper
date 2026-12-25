// Gestes de départ de chaque émotion. Ils servent à créer le premier diagramme du
// mode Vivant (alive.mjs), qui reprend les choix faits dans les réglages avant la
// 2.2. Identifiants : « builtin:<id> » (intégrée) ou « lib:<id> » (bibliothèque).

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

// Animations fournies avec l'app, créées au studio (données : renderer/included.mjs).
export const INCLUDED_LABELS = { kneelDown: 'Se mettre à genoux', standUp: 'Se relever' };

export const animationId = id => String(id).replace(/^(builtin|lib):/, '');
