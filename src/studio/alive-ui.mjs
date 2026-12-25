// Mode Vivant du studio : poses de base, schéma des passages, animations de
// repos, expressions, et simulation en direct sur le personnage.
import { t } from '../renderer/i18n.mjs';
import { Director, MODES, findRoute, newStance, usesOf } from '../shared/alive.mjs';
import { EMOTIONS } from '../shared/emotions.mjs';
import { POSES, PosePlayer, autoMove, layerTake, reverseTake } from '../renderer/takes.mjs';

const $ = id => document.getElementById(id);
export const EMO = {
  joy: ['😊', 'Joie'], laugh: ['😆', 'Rire'], excited: ['🤩', 'Excitation'], surprised: ['😲', 'Surprise'], shy: ['😳', 'Gêne, timidité'], proud: ['😌', 'Fierté'],
  think: ['🤔', 'Réflexion'], sad: ['😢', 'Tristesse'], upset: ['😠', 'Contrariété'], nervous: ['😰', 'Inquiétude'], tired: ['😴', 'Fatigue'],
};
const FACE = { joy: 'happy', laugh: 'happy', excited: 'happy', surprised: 'surprised', shy: 'relaxed', proud: 'happy', sad: 'sad', upset: 'angry', nervous: 'surprised', tired: 'relaxed' };
const FREQ = [[0.4, 'rare'], [1, 'normale'], [2.5, 'souvent']];
const nearest = w => FREQ.reduce((a, b) => (Math.abs(b[0] - w) < Math.abs(a[0] - w) ? b : a))[0];

function el(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) k in n ? n[k] = v : n.setAttribute(k, v);
  n.append(...kids.filter(k => k != null));
  return n;
}
const svg = (tag, attrs = {}, ...kids) => {
  const n = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  n.append(...kids);
  return n;
};
function select(options, value, onchange, props = {}) {
  const s = el('select', props);
  for (const [v, label] of options) s.append(el('option', { value: v, textContent: label }));
  s.value = value; s.onchange = () => onchange(s.value);
  return s;
}

// ctx : { store, model(), toast, create(infos), edit(item), refresh() }
export class AliveUI {
  constructor(ctx) {
    this.ctx = ctx;
    this.alive = null; this.sel = null; this.undoStack = []; this.redoStack = [];
    this.face = null; // expression simulée { name, until }
    this.clock = 0;
    this.buildStatic();
  }
  get stances() { return this.alive.stances; }
  stance(id) { return this.stances.find(s => s.id === id); }
  name(id) { return this.stance(id)?.name ?? '?'; }
  labelOf(id) {
    if (id?.startsWith('pose:')) return t(POSES[id.slice(5)]?.label ?? id);
    const l = this.ctx.store.label(id);
    return l ? (id.startsWith('builtin:') ? t(l) : l) : `⚠ ${id.replace(/^\w+:/, '')}`;
  }

  async load() {
    this.alive = await window.ae.alive();
    this.sel = { stance: this.alive.start };
    this.director = new Director(this.alive);
  }
  // Nouveau modèle ou ouverture du mode : la simulation repart de zéro.
  async reset() {
    if (!this.alive || !this.ctx.model().rig) return;
    this.player = new PosePlayer(this.ctx.model().rig);
    await this.apply(this.director.begin(this.stance(this.sel?.stance)?.id ?? this.alive.start));
    this.render();
  }

  // ---- Modifications ----------------------------------------------------------
  change(fn) {
    this.undoStack.push(JSON.stringify(this.alive)); if (this.undoStack.length > 100) this.undoStack.shift();
    this.redoStack = [];
    fn(this.alive);
    this.changed();
  }
  history(back) {
    const [a, b] = back ? [this.undoStack, this.redoStack] : [this.redoStack, this.undoStack];
    if (!a.length) return false;
    b.push(JSON.stringify(this.alive)); this.alive = JSON.parse(a.pop());
    this.changed(); return true;
  }
  changed() {
    const before = this.restKey;
    this.director.setAlive(this.alive);
    if (this.sel?.stance && !this.stance(this.sel.stance)) this.sel = { stance: this.alive.start };
    if (this.sel?.edge && !this.edge(...this.sel.edge)) this.sel = { stance: this.sel.edge[0] };
    if (this.player && (!this.director.step || this.director.step.type === 'rest') && before !== this.keyOf(this.director.current)) this.apply(this.director.rest());
    this.render();
    $('aliveSaved').textContent = t('Enregistrement…');
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.save(), 350);
  }
  async save() {
    clearTimeout(this.saveTimer);
    try { await window.ae.saveAlive(this.alive); $('aliveSaved').textContent = t('Enregistré'); }
    catch (e) { $('aliveSaved').textContent = t('Non enregistré'); this.ctx.toast(t('Erreur : {error}', { error: e.message }), 5000); }
  }
  keyOf(s) { return JSON.stringify([s.id, s.pose]); }
  edge(a, b) { return this.alive.transitions.find(x => x.from === a && x.to === b); }

  // ---- Lecture ------------------------------------------------------------------
  // Les fichiers se chargent en arrière-plan : la pose continue pendant ce temps.
  async apply(step) {
    if (!step || !this.player) return;
    const token = this.token = (this.token ?? 0) + 1, { store } = this.ctx, { rig } = this.ctx.model();
    try {
      const tail = this.player.take ? this.player.tail || 0.3 : 0.5;
      let take, opts = { blend: tail };
      if (step.type === 'move') {
        const [a, b] = await Promise.all([store.stance(this.stance(step.from)), store.stance(this.stance(step.to))]);
        if (step.id) { take = await store.load(step.id); if (step.reversed) take = reverseTake(take); } else { take = autoMove(rig, a, b, step.duration); opts.blend = 0.3; }
      } else {
        const s = this.stance(step.stance), base = await store.stance(s);
        if (step.type === 'rest') { take = base; opts.loop = true; this.restKey = this.keyOf(s); } else take = layerTake(await store.load(step.id), base, { upper: step.upper });
      }
      if (token !== this.token) return;
      this.player.play(take, opts);
    } catch (e) {
      if (token !== this.token) return;
      this.ctx.toast(t('Erreur : {error}', { error: e.message }), 5000);
      if (step.type !== 'rest') this.apply(this.director.finished());
    }
    this.showNow();
  }
  tick(dt) {
    if (!this.player?.take) return null;
    this.clock += dt;
    if (this.player.update(dt)) this.apply(this.director.finished());
    else { const s = this.director.tick(dt); if (s) this.apply(s); }
    const p = this.player.pose;
    if (this.face && p) {
      const k = Math.min(1, this.face.t += dt * 3) * Math.min(1, Math.max(0, (this.face.until - this.clock) * 2));
      if (this.clock > this.face.until) this.face = null;
      else return { ...p, expr: { ...p.expr, [this.face.name]: Math.max(p.expr?.[this.face.name] ?? 0, 0.8 * k) } };
    }
    return p;
  }
  emotion(e) {
    this.face = FACE[e] ? { name: FACE[e], t: 0, until: this.clock + 4 } : null;
    const s = this.director.emotion(e);
    if (s) this.apply(s);
    else if (this.director.pending) this.ctx.toast(t('Réaction gardée pour la fin du déplacement.'));
    else this.ctx.toast(t('{emotion} : visage seul dans la pose « {stance} ».', { emotion: t(EMO[e][1]), stance: this.director.current.name }));
    return s;
  }
  goTo(id) {
    if (id === this.director.stance && this.director.step?.type !== 'move') return;
    const s = this.director.goTo(id);
    if (s) this.apply(s);
    else if (this.director.step?.type !== 'move') {
      // Pas de passage : on y va directement, pour pouvoir quand même régler la pose.
      this.ctx.toast(t('Aucun passage vers « {stance} » : relie les deux poses dans le schéma.', { stance: this.name(id) }), 4000);
      this.apply(this.director.begin(id));
    }
  }
  preview(id, upper = false) { this.director.queue = []; this.director.step = { type: 'gesture', stance: this.director.stance, id, upper }; return this.apply(this.director.step); }
  showNow() {
    const s = this.director.step;
    const what = !s || s.type === 'rest' ? t('au repos') : s.type === 'move' ? `→ ${this.name(s.to)}` : this.labelOf(s.id);
    $('nowLabel').textContent = `${s?.type === 'move' ? this.name(s.from) : this.director.current.name} · ${what}`;
    for (const c of document.querySelectorAll('.stance, #graph .node')) c.classList.toggle('here', s?.type !== 'move' && c.dataset.id === this.director.stance);
    for (const g of document.querySelectorAll('#graph .edge')) g.classList.toggle('here', s?.type === 'move' && g.dataset.id === `${s.from}>${s.to}`);
  }

  // ---- Interface ------------------------------------------------------------------
  buildStatic() {
    for (const e of EMOTIONS) $('emoBar').append(el('button', { textContent: EMO[e][0], title: t(EMO[e][1]), onclick: () => this.emotion(e) }));
    $('simBtn').onclick = () => { this.director.auto = !this.director.auto; this.renderSim(); };
    $('addStance').onclick = () => this.addStance();
    $('libSearch').oninput = () => this.renderLibrary();
    new ResizeObserver(() => this.renderGraph()).observe($('graph'));
  }
  renderSim() { $('simBtn').textContent = this.director.auto ? t('⏸ Vie spontanée') : t('▶ Vie spontanée'); $('simBtn').classList.toggle('on', this.director.auto); }
  render() { if (!this.alive) return; this.renderSim(); this.renderStances(); this.renderLibrary(); this.renderInspector(); this.renderGraph(); this.showNow(); }
  selectStance(id, go = true) { this.sel = { stance: id }; this.render(); if (go) this.goTo(id); }
  selectEdge(from, to) { this.sel = { edge: [from, to] }; this.render(); }
  addStance() {
    const n = this.stances.length, s = newStance(t('Nouvelle pose'), 'pose:stand', { x: 0.12 + (n * 0.19) % 0.76, y: 0.5 });
    this.sel = { stance: s.id };
    this.change(a => {
      a.stances.push(s);
      const from = this.director.stance;
      a.transitions.push({ from, to: s.id, id: null, reversed: false, duration: 1.4, weight: 0 }, { from: s.id, to: from, id: null, reversed: false, duration: 1.4, weight: 1 });
    });
    return s;
  }
  renderStances() {
    $('stanceList').replaceChildren(...this.stances.map(s => {
      const c = el('div', { className: `stance${this.sel?.stance === s.id ? ' on' : ''}`, onclick: () => this.selectStance(s.id) },
        el('i', { className: 'live' }), el('b', { textContent: s.name, translate: false }),
        el('small', { textContent: t('{n} repos', { n: s.idles.length }) }));
      c.dataset.id = s.id;
      return c;
    }));
  }
  renderLibrary() {
    const q = $('libSearch').value.trim().toLowerCase(), { store } = this.ctx;
    const rows = [...store.items.map(a => ({ id: `lib:${a.id}`, label: a.label, item: a })), ...store.builtin.map(a => ({ id: `builtin:${a.id}`, label: t(a.label) }))]
      .filter(r => !q || r.label.toLowerCase().includes(q));
    const list = [];
    let group = null;
    for (const r of rows) {
      const g = r.item ? t('Mes animations') : t('Mouvements intégrés');
      if (g !== group) { group = g; list.push(el('div', { className: 'group-title', textContent: g })); }
      const used = usesOf(this.alive, r.id);
      const row = el('div', { className: 'item', draggable: true, title: used.length ? t('Utilisée : {list}', { list: used.join(', ') }) : t('Pas encore placée') },
        el('span', { textContent: r.label, translate: false }), used.length ? el('small', { className: 'muted', textContent: used.length }) : null,
        r.item ? el('button', { textContent: '✎', title: t('Modifier dans le mode Animation'), onclick: () => this.ctx.edit(r.item) }) : null,
        el('button', { textContent: '▶', title: t('Voir dans la pose affichée'), onclick: () => this.preview(r.id) }));
      row.ondragstart = e => { e.dataTransfer.setData('text/codie-anim', r.id); e.dataTransfer.effectAllowed = 'copy'; };
      list.push(row);
    }
    $('libList').replaceChildren(...list);
  }
  // Zone où déposer une animation de la bibliothèque.
  drop(node, add) {
    node.classList.add('drop');
    node.ondragover = e => { if (e.dataTransfer.types.includes('text/codie-anim')) { e.preventDefault(); node.classList.add('over'); } };
    node.ondragleave = () => node.classList.remove('over');
    node.ondrop = e => { e.preventDefault(); node.classList.remove('over'); const id = e.dataTransfer.getData('text/codie-anim'); if (id) add(id); };
    return node;
  }
  animOptions({ poses = false } = {}) {
    const { store } = this.ctx;
    return [
      ...(poses ? Object.entries(POSES).map(([id, p]) => [`pose:${id}`, t(p.label)]) : []),
      ...store.items.map(a => [`lib:${a.id}`, a.label]), ...store.builtin.map(a => [`builtin:${a.id}`, t(a.label)]),
    ];
  }
  // Liste d'animations avec fréquence, ajout par liste ou par glisser-déposer.
  animList(get, place, create) {
    const box = el('div');
    const standing = this.stance(place.stance)?.pose.id === 'pose:stand';
    get(this.alive).forEach((x, i) => {
      const chip = el('div', { className: 'chip' },
        el('button', { textContent: '▶', title: t('Voir'), onclick: async () => { if (this.director.stance !== place.stance) await this.apply(this.director.begin(place.stance)); this.preview(x.id, x.upper); } }),
        el('span', { textContent: this.labelOf(x.id), title: this.labelOf(x.id), translate: false }),
        select(FREQ.map(([v, l]) => [v, t(l)]), nearest(x.weight), v => this.change(a => { get(a)[i].weight = Number(v); }), { title: t('Fréquence') }),
        el('button', { textContent: '×', title: t('Retirer'), onclick: () => this.change(a => { get(a).splice(i, 1); }) }));
      if (!standing && x.id.startsWith('lib:')) {
        const c = el('input', { type: 'checkbox', checked: x.upper, onchange: () => this.change(a => { get(a)[i].upper = c.checked; }) });
        chip.append(el('label', { className: 'legs check', title: t('Les hanches et les jambes gardent la pose de base') }, c, t('Haut du corps seulement')));
      }
      box.append(chip);
    });
    const add = id => { if (!get(this.alive).some(x => x.id === id)) this.change(a => { get(a).push({ id, weight: 1, upper: !standing && id.startsWith('lib:') }); }); };
    box.append(select([['', t('＋ Ajouter…')], ['new', t('✎ Créer une animation…')], ...this.animOptions()], '', v => { if (v === 'new') create(); else if (v) add(v); }, { className: 'add' }));
    return this.drop(box, add);
  }
  renderInspector() {
    const box = $('inspector'), top = box.scrollTop;
    box.replaceChildren(...(this.sel?.edge ? this.edgePanel(...this.sel.edge) : this.stancePanel(this.stance(this.sel?.stance) ?? this.stances[0])));
    box.scrollTop = top;
  }
  pair(get, set, unit) {
    const f = i => { const n = el('input', { type: 'number', min: 1, step: 1, value: get(this.alive)[i], onchange: () => this.change(a => { const v = [...get(a)]; v[i] = Math.max(1, Number(n.value) || 1); if (v[0] > v[1]) v[1 - i] = v[i]; set(a, v); }) }); return n; };
    return el('div', { className: 'pair' }, f(0), t('à'), f(1), unit);
  }
  stancePanel(s) {
    const at = a => a.stances.find(x => x.id === s.id);
    const name = el('input', { type: 'text', value: s.name, maxLength: 40, translate: false, onchange: () => this.change(a => { at(a).name = name.value.trim() || s.name; }) });
    const frozen = s.pose.at !== null, moment = el('input', { type: 'number', min: 0, step: 0.1, value: s.pose.at ?? 0, disabled: !frozen, onchange: () => this.change(a => { at(a).pose.at = Math.max(0, Number(moment.value) || 0); }) });
    const freeze = el('input', { type: 'checkbox', checked: frozen, onchange: () => this.change(a => { at(a).pose.at = freeze.checked ? 0 : null; }) });
    const setPose = id => this.change(a => { at(a).pose = { id, at: null }; });
    const base = this.drop(el('section', {}, el('h3', { textContent: t('Pose de base') }), el('div', { className: 'fields' },
      el('span', { textContent: t('Nom') }), name,
      el('span', { textContent: t('Animation') }), select([...this.animOptions({ poses: true }), ...(this.ctx.store.label(s.pose.id) || s.pose.id.startsWith('pose:') ? [] : [[s.pose.id, this.labelOf(s.pose.id)]])], s.pose.id, setPose),
      ...(s.pose.id.startsWith('pose:') ? [] : [el('span', { textContent: t('Figer') }), el('label', { className: 'pair' }, freeze, t('à l’instant'), moment, 's')]))), setPose);
    base.append(el('div', { className: 'row wrap' },
      el('button', { textContent: t('✎ Créer ma pose…'), title: t('Ouvre le mode Animation à partir de cette pose'), onclick: () => this.ctx.create({ start: `stance:${s.id}`, name: s.name, place: { kind: 'pose', stance: s.id }, loop: true }) }),
      el('button', { textContent: t('Supprimer'), disabled: this.stances.length < 2, onclick: () => this.change(a => { a.stances = a.stances.filter(x => x.id !== s.id); a.transitions = a.transitions.filter(x => x.from !== s.id && x.to !== s.id); for (const o of a.stances) for (const r of Object.values(o.emotions)) if (r.to === s.id) { r.mode = 'face'; r.to = null; } if (a.start === s.id) a.start = a.stances[0].id; }) })));

    const idles = el('section', {}, el('h3', { textContent: t('Au repos') }),
      this.animList(a => at(a).idles, { stance: s.id }, () => this.ctx.create({ start: `stance:${s.id}`, end: `stance:${s.id}`, name: `${s.name} - repos`, place: { kind: 'idle', stance: s.id } })),
      el('div', { className: 'fields', style: 'margin-top:8px' },
        el('span', { textContent: t('Toutes les') }), this.pair(a => at(a).wait, (a, v) => { at(a).wait = v; }, 's'),
        el('span', { textContent: t('Reste') }), this.pair(a => at(a).stay, (a, v) => { at(a).stay = v; }, 's')));

    const emos = el('section', {}, el('h3', { textContent: t('Expressions') }));
    for (const e of EMOTIONS) emos.append(this.emotionRow(s, e, at));
    return [base, idles, emos];
  }
  emotionRow(s, e, at) {
    const r = s.emotions[e] ?? { mode: 'face', to: null, back: true, gestures: [] };
    const rule = a => (at(a).emotions[e] ??= { mode: 'face', to: null, back: true, gestures: [] });
    const others = this.stances.filter(x => x.id !== s.id);
    const value = r.mode === 'via' ? `via:${r.to}` : r.mode;
    const row = el('div', { className: 'emo' }, el('div', { className: 'head' },
      el('button', { textContent: EMO[e][0], title: t('Simuler'), style: 'padding:0;border:0;background:none', onclick: () => { if (this.director.stance !== s.id && this.director.step?.type !== 'move') this.apply(this.director.begin(s.id)); this.emotion(e); } }),
      el('span', { textContent: t(EMO[e][1]) }),
      select([['face', t('Visage seul')], ['play', t('Joue un geste')], ...others.map(o => [`via:${o.id}`, `${t('Passe par')} « ${o.name} »`])], value,
        v => this.change(a => { const x = rule(a); x.mode = MODES.find(m => v.startsWith(m)); x.to = v.startsWith('via:') ? v.slice(4) : null; }))));
    const list = () => this.animList(a => a.stances.find(x => x.id === s.id).emotions[e]?.gestures ?? [], { stance: s.id },
      () => this.ctx.create({ start: `stance:${s.id}`, end: `stance:${s.id}`, name: `${s.name} - ${t(EMO[e][1])}`, place: { kind: 'emotion', stance: s.id, emotion: e } }));
    if (r.mode === 'play') {
      const sub = el('div', { className: 'sub' }, list());
      if (!r.gestures.length) sub.append(el('p', { className: 'warn', textContent: t('Aucun geste : le visage réagit seul.') }));
      row.append(sub);
    } else if (r.mode === 'via') {
      const back = el('input', { type: 'checkbox', checked: r.back, onchange: () => this.change(a => { rule(a).back = back.checked; }) });
      const there = this.stance(r.to)?.emotions[e], sub = el('div', { className: 'sub' }, el('label', { className: 'check' }, back, t('Puis revient à « {stance} »', { stance: s.name })));
      if (!findRoute(this.alive, s.id, r.to)) sub.append(el('p', { className: 'warn', textContent: t('Aucun passage vers cette pose : le visage réagit seul.') }));
      else if (there?.mode !== 'play' || !there.gestures.length) sub.append(el('p', { className: 'warn', textContent: t('« {stance} » n’a pas de geste pour cette émotion : le visage réagit seul.', { stance: this.name(r.to) }) }));
      row.append(sub);
    }
    return row;
  }
  edgePanel(from, to) {
    const x = this.edge(from, to), at = a => a.transitions.find(y => y.from === from && y.to === to);
    const create = () => this.ctx.create({ start: `stance:${from}`, end: `stance:${to}`, name: `${this.name(from)} → ${this.name(to)}`, place: { kind: 'transition', from, to }, duration: 1.6 });
    const fields = el('div', { className: 'fields' },
      el('span', { textContent: t('Mouvement') }), select([['', t('Automatique')], ...this.animOptions().filter(([v]) => !v.startsWith('builtin:')), ...(x.id && !this.ctx.store.label(x.id) ? [[x.id, this.labelOf(x.id)]] : [])], x.id ?? '', v => this.change(a => { at(a).id = v || null; })));
    if (x.id) {
      const rev = el('input', { type: 'checkbox', checked: x.reversed, onchange: () => this.change(a => { at(a).reversed = rev.checked; }) });
      fields.append(el('span', { textContent: t('Sens') }), el('label', { className: 'pair' }, rev, t('joué à l’envers')));
    } else {
      const d = el('input', { type: 'number', min: 0.2, max: 10, step: 0.1, value: x.duration, onchange: () => this.change(a => { at(a).duration = Math.min(10, Math.max(0.2, Number(d.value) || 1.4)); }) });
      fields.append(el('span', { textContent: t('Durée') }), el('div', { className: 'pair' }, d, 's'));
    }
    fields.append(el('span', { textContent: t('Spontané') }), select([[0, t('jamais')], ...FREQ.map(([v, l]) => [v, t(l)])], x.weight ? nearest(x.weight) : 0, v => this.change(a => { at(a).weight = Number(v); })));
    return [this.drop(el('section', {}, el('h3', { textContent: t('Passage') }), el('p', { translate: false, style: 'margin:0 0 8px' }, el('b', { textContent: `${this.name(from)} → ${this.name(to)}` })), fields,
      el('div', { className: 'row wrap' },
        el('button', { textContent: t('▶ Voir'), className: 'accent', onclick: () => this.playEdge(from, to) }),
        el('button', { textContent: t('✎ Créer l’animation…'), onclick: create }),
        this.edge(to, from) ? null : el('button', { textContent: t('＋ Retour'), title: t('Ajoute le passage inverse'), onclick: () => this.change(a => { a.transitions.push({ ...structuredClone(x), from: to, to: from, reversed: !!x.id && !x.reversed }); }) }),
        el('button', { textContent: t('Supprimer'), onclick: () => this.change(a => { a.transitions = a.transitions.filter(y => y.from !== from || y.to !== to); }) })),
      el('p', { className: 'hint', textContent: t('« Spontané » : fréquence à laquelle le personnage prend ce passage de lui-même. « Jamais » le garde pour les expressions.') })), id => { if (id.startsWith('lib:')) this.change(a => { at(a).id = id; }); })];
  }
  async playEdge(from, to) {
    await this.apply(this.director.begin(from));
    const go = () => { this.director.queue = []; this.director.step = { type: 'move', ...this.edge(from, to) }; this.apply(this.director.step); };
    clearTimeout(this.edgeTimer); this.edgeTimer = setTimeout(go, 700);
  }

  // ---- Schéma ------------------------------------------------------------------------
  renderGraph() {
    const g = $('graph'), W = g.clientWidth, H = g.clientHeight;
    if (!this.alive || !W) return;
    const NW = 116, NH = 34, px = s => ({ x: NW / 2 + 12 + s.x * (W - NW - 48), y: NH / 2 + 10 + s.y * (H - NH - 20) });
    g.replaceChildren(svg('defs', {}, ...[['a', '#7d7f94'], ['b', '#8a7dff'], ['c', '#7fe0c0']].map(([id, fill]) => svg('marker', { id: `arrow-${id}`, viewBox: '0 0 8 8', refX: 7, refY: 4, markerWidth: 8, markerHeight: 8, markerUnits: 'userSpaceOnUse', orient: 'auto' }, svg('path', { d: 'M0 0 8 4 0 8z', fill })))));
    const box = (c, dx, dy) => { const k = Math.min(NW / 2 / Math.abs(dx || 1e-6), NH / 2 / Math.abs(dy || 1e-6)); return { x: c.x + dx * k, y: c.y + dy * k }; };
    for (const x of this.alive.transitions) {
      const a = px(this.stance(x.from)), b = px(this.stance(x.to)), dx = b.x - a.x, dy = b.y - a.y, l = Math.hypot(dx, dy) || 1;
      const off = this.edge(x.to, x.from) ? 9 : 0, ox = -dy / l * off, oy = dx / l * off; // aller et retour côte à côte
      const p = box(a, dx, dy), q = box(b, -dx, -dy), d = `M${p.x + ox} ${p.y + oy}L${q.x + ox} ${q.y + oy}`;
      const on = this.sel?.edge?.[0] === x.from && this.sel.edge[1] === x.to;
      const e = svg('g', { class: `edge${on ? ' on' : ''}${x.id ? '' : ' auto'}`, 'data-id': `${x.from}>${x.to}` }, svg('path', { d, class: 'hit' }), svg('path', { d, class: 'line', 'marker-end': `url(#arrow-${on ? 'b' : 'a'})` }));
      e.onclick = () => this.selectEdge(x.from, x.to);
      g.append(e);
    }
    const at = ev => { const r = g.getBoundingClientRect(); return { x: ev.clientX - r.left, y: ev.clientY - r.top }; };
    for (const s of this.stances) {
      const c = px(s), n = svg('g', { class: `node${this.sel?.stance === s.id ? ' on' : ''}`, 'data-id': s.id, transform: `translate(${c.x} ${c.y})` },
        svg('rect', { x: -NW / 2, y: -NH / 2, width: NW, height: NH, rx: 9 }));
      const label = svg('text', { y: 4 }); label.textContent = s.name.length > 15 ? `${s.name.slice(0, 14)}…` : s.name;
      const port = svg('circle', { class: 'port', cx: NW / 2, cy: 0, r: 6 }), tip = svg('title'); tip.textContent = t('Tire vers une autre pose pour créer un passage'); port.append(tip);
      n.append(label, port);
      n.firstChild.onpointerdown = ev => {
        const p0 = at(ev); let moved = false, pos = null;
        n.firstChild.setPointerCapture(ev.pointerId);
        n.firstChild.onpointermove = m => { const p = at(m); if (!moved && Math.hypot(p.x - p0.x, p.y - p0.y) < 4) return; moved = true; const f = v => Math.min(1, Math.max(0, v)); pos = { x: f(s.x + (p.x - p0.x) / (W - NW - 48)), y: f(s.y + (p.y - p0.y) / (H - NH - 20)) }; const c2 = px(pos); n.setAttribute('transform', `translate(${c2.x} ${c2.y})`); };
        n.firstChild.onpointerup = () => { n.firstChild.onpointermove = null; if (moved) this.change(a => Object.assign(a.stances.find(y => y.id === s.id), pos)); else this.selectStance(s.id); };
      };
      port.onpointerdown = ev => {
        ev.stopPropagation(); port.setPointerCapture(ev.pointerId);
        const line = svg('path', { stroke: '#8a7dff', 'stroke-width': 2, fill: 'none', 'pointer-events': 'none' }); g.append(line);
        port.onpointermove = m => { const p = at(m); line.setAttribute('d', `M${c.x + NW / 2} ${c.y}L${p.x} ${p.y}`); };
        port.onpointerup = m => { port.onpointermove = null; line.remove(); const p = at(m), o = this.stances.find(y => { const k = px(y); return Math.abs(k.x - p.x) < NW / 2 && Math.abs(k.y - p.y) < NH / 2; }); if (o && o.id !== s.id) this.link(s.id, o.id); };
      };
      g.append(n);
    }
    this.showNow();
  }
  link(from, to) { this.sel = { edge: [from, to] }; if (this.edge(from, to)) this.render(); else this.change(a => { a.transitions.push({ from, to, id: null, reversed: false, duration: 1.4, weight: 1 }); }); }

  // Animation créée depuis le mode Vivant : mise à la place demandée.
  put(id, place) {
    const s = this.stance(place.stance);
    if (place.kind === 'transition' ? !this.edge(place.from, place.to) : !s) return false;
    this.change(a => {
      const st = a.stances.find(x => x.id === place.stance);
      if (place.kind === 'transition') Object.assign(a.transitions.find(x => x.from === place.from && x.to === place.to), { id, reversed: false });
      else if (place.kind === 'pose') st.pose = { id, at: null };
      else {
        const list = place.kind === 'idle' ? st.idles : (st.emotions[place.emotion] ??= { mode: 'play', to: null, back: true, gestures: [] }).gestures;
        if (place.kind === 'emotion') st.emotions[place.emotion].mode = 'play';
        if (!list.some(x => x.id === id)) list.push({ id, weight: 1, upper: false });
      }
    });
    return true;
  }
}
