// Mode Vivant du studio : diagramme de nœuds (boucles, expressions, lectures
// seules, groupes aléatoires), réglages du nœud choisi et simulation en direct.
import { t } from '../renderer/i18n.mjs';
import { Director, GRID, PORTS, branchOf, connect, disconnect, edgeId, edgesOf, exHeight, hiddenNodes, layout, loopsOf, newGroup, newLoop, newPlay, nodeOf, ownerOf, portsOf, removeNode, usesOf } from '../shared/alive.mjs';
import { EMOTIONS } from '../shared/emotions.mjs';
import { POSES, PosePlayer, autoMove, layerTake, reverseTake } from '../renderer/takes.mjs';

const $ = id => document.getElementById(id);
export const EMO = {
  idle: ['🕒', 'Au repos'],
  joy: ['😊', 'Joie'], laugh: ['😆', 'Rire'], excited: ['🤩', 'Excitation'], surprised: ['😲', 'Surprise'], shy: ['😳', 'Gêne, timidité'], proud: ['😌', 'Fierté'],
  think: ['🤔', 'Réflexion'], sad: ['😢', 'Tristesse'], upset: ['😠', 'Contrariété'], nervous: ['😰', 'Inquiétude'], tired: ['😴', 'Fatigue'],
};
const FACE = { joy: 'happy', laugh: 'happy', excited: 'happy', surprised: 'surprised', shy: 'relaxed', proud: 'happy', sad: 'sad', upset: 'angry', nervous: 'surprised', tired: 'relaxed' };
const FREQ = [[0.4, 'rare'], [1, 'normale'], [2.5, 'souvent']];
const nearest = w => FREQ.reduce((a, b) => (Math.abs(b[0] - w) < Math.abs(a[0] - w) ? b : a))[0];
const DRAG = 'text/codie-anim';
const { W, H, HEAD, LINE } = GRID;
const short = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const sec = v => String(Math.round(v * 10) / 10).replace('.', ',');

function el(tag, props = {}, ...kids) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) k in n ? n[k] = v : n.setAttribute(k, v);
  n.append(...kids.filter(k => k != null));
  return n;
}
const svg = (tag, attrs = {}, ...kids) => {
  const n = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  n.append(...kids.filter(k => k != null));
  return n;
};
const text = (s, x, y, cls = '') => svg('text', { x, y, class: cls }, s);
function select(options, value, onchange, props = {}) {
  const s = el('select', props);
  for (const [v, label] of options) s.append(el('option', { value: v, textContent: label }));
  s.value = value; s.onchange = () => onchange(s.value);
  return s;
}

// ctx : { store, model(), toast, create(infos), edit(item) }
export class AliveUI {
  constructor(ctx) {
    this.ctx = ctx;
    this.alive = null; this.undoStack = []; this.redoStack = [];
    this.sel = null;  // { id } un nœud, { id, ex: true } ses expressions, { edge: { from, port, to } } un lien
    this.face = null; // expression simulée { name, until }
    this.clock = 0;
    this.view = null; // { x, y, k } : déplacement et zoom du diagramme
    this.ghost = new Map(); // places pendant un déplacement
    this.buildStatic();
  }
  get loops() { return this.alive ? loopsOf(this.alive) : []; }
  node(id) { return this.alive && id ? nodeOf(this.alive, id) : null; }
  loop(id) { const n = this.node(id); return n?.kind === 'loop' ? n : null; }
  name(id) { return this.nameOf(this.node(id)); }
  nameOf(n) {
    if (!n) return '?';
    if (n.kind === 'loop') return n.name;
    if (n.kind === 'group') return n.name ? t(n.name) : n.items.length ? t('Groupe aléatoire') : t('Minuteur');
    return n.anim ? this.labelOf(n.anim) : t('Passage');
  }
  labelOf(id) {
    if (id?.startsWith('pose:')) return t(POSES[id.slice(5)]?.label ?? id);
    const l = this.ctx.store.label(id);
    return l ? (id.startsWith('builtin:') ? t(l) : l) : `⚠ ${String(id).replace(/^\w+:/, '')}`;
  }
  owner(n) { return (n.kind !== 'loop' && this.loop(n.base)) || ownerOf(this.alive, n.id) || this.loop(this.alive.start); }

  async load() {
    this.alive = await window.ae.alive();
    this.sel = { id: this.alive.start };
    this.director = new Director(this.alive);
  }
  // Nouveau modèle ou ouverture du mode : la simulation repart de zéro.
  async reset() {
    if (!this.alive || !this.ctx.model().rig) return;
    this.player = new PosePlayer(this.ctx.model().rig);
    await this.apply(this.director.begin(this.loop(this.director.loop)?.id ?? this.alive.start));
    this.render();
  }

  // ---- Modifications ----------------------------------------------------------
  // Tant que rien n'a été déplacé à la main, le diagramme se range tout seul.
  change(fn) {
    this.undoStack.push(JSON.stringify(this.alive)); if (this.undoStack.length > 100) this.undoStack.shift();
    this.redoStack = [];
    fn(this.alive);
    if (!this.alive.free) layout(this.alive);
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
    const e = this.sel?.edge;
    if (e ? !edgesOf(this.alive).some(x => edgeId(x.from, x.port, x.to) === edgeId(e.from, e.port, e.to)) : !this.node(this.sel?.id)) this.sel = { id: this.node(e?.from) ? e.from : this.alive.start };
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
  keyOf(l) { return JSON.stringify([l.id, l.pose]); }
  // Ajoute un nœud, relié à une sortie si `link` = { from, port }.
  add(kind, { link = null, at = null, extra = {} } = {}) {
    const n = kind === 'loop' ? newLoop(t('Nouvelle boucle'), extra) : kind === 'group' ? newGroup(extra) : newPlay(extra);
    if (at) { n.x = at.x; n.y = at.y; if (n.ex) n.ex = { x: at.x + GRID.COL, y: at.y }; }
    this.sel = { id: n.id };
    this.change(a => { a.nodes.push(n); if (link) connect(a, link.from, link.port, n.id); if (at) a.free = true; });
    this.reveal(n.id);
    return n;
  }
  link(from, port, to) {
    let ok = null;
    this.change(a => { ok = connect(a, from, port, to); });
    if (!ok) { this.history(true); this.redoStack.pop(); return; }
    this.select({ edge: { from, port, to: port === 'next' ? to : ok.id } });
  }
  removeSelection() {
    const e = this.sel?.edge;
    if (e) { this.change(a => disconnect(a, e.from, e.port, e.to)); return; }
    if (this.sel?.ex) return;
    const n = this.node(this.sel?.id);
    if (!n) return;
    if (n.kind === 'loop' && this.loops.length < 2) { this.ctx.toast(t('Il faut garder au moins une boucle.')); return; }
    const from = ownerOf(this.alive, n.id);
    this.sel = { id: from && from !== n ? from.id : this.alive.start };
    this.change(a => removeNode(a, n.id));
  }

  // ---- Lecture ------------------------------------------------------------------
  // Les fichiers se chargent en arrière-plan : la pose continue pendant ce temps.
  async apply(step) {
    if (!step || !this.player) return;
    const token = this.token = (this.token ?? 0) + 1, { store } = this.ctx, { rig } = this.ctx.model();
    try {
      let take, opts = { blend: this.player.take ? this.player.tail || 0.3 : 0.5 };
      if (step.type === 'move') {
        const to = await store.stance(this.loop(step.to));
        if (token !== this.token) return;
        const prev = this.player.take, pose = this.player.pose ?? to.poseAt(0);
        // Une animation qui finit déjà dans la pose d'arrivée, ou qui laisse une
        // sortie libre, n'a pas besoin d'un passage de plus.
        if (step.settle && (this.near(pose, to.poseAt(0)) || (this.travelled && prev?.leadOut > 0))) { this.travelled = false; return this.apply(this.director.finished()); }
        take = autoMove(rig, { poseAt: () => pose }, to, step.duration); opts.blend = 0.3;
      } else {
        const l = this.loop(step.loop), base = await store.stance(l);
        if (step.type === 'rest') { take = base; opts.loop = true; this.restKey = this.keyOf(l); }
        else { take = await store.load(step.id); if (step.reversed) take = reverseTake(take); take = layerTake(take, base, { upper: step.upper }); }
      }
      if (token !== this.token) return;
      this.travelled = !!step.travel;
      this.player.play(take, opts);
    } catch (e) {
      if (token !== this.token) return;
      this.ctx.toast(t('Erreur : {error}', { error: e.message }), 5000);
      if (step.type !== 'rest') this.apply(this.director.finished());
    }
    this.showNow();
  }
  near(a, b) {
    if (Math.hypot(...a.fk.hp.map((v, i) => v - b.fk.hp[i])) > 0.06) return false;
    return ['UpperLeg', 'LowerLeg'].every(k => ['left', 'right'].every(s => { const p = a.fk.r[s + k], q = b.fk.r[s + k]; return !p || !q || 2 * Math.acos(Math.min(1, Math.abs(p.reduce((n, v, i) => n + v * q[i], 0)))) < 0.4; }));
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
    else this.ctx.toast(t('{emotion} : visage seul dans la boucle « {loop} ».', { emotion: t(EMO[e][1]), loop: this.director.current.name }));
    return s;
  }
  goTo(id) { const s = this.director.goTo(id); if (s) this.apply(s); }
  preview(id, upper = false) { return this.apply(this.director.preview(id, upper)); }
  // Joue une branche depuis sa boucle, après un court instant dans la pose de départ.
  async run(id) {
    const n = this.node(id);
    if (!n) return;
    const from = ownerOf(this.alive, id)?.id ?? this.alive.start;
    clearTimeout(this.runTimer);
    if (this.director.loop === from && !this.director.moving) { this.apply(this.director.run(id)); return; }
    await this.apply(this.director.begin(from));
    this.runTimer = setTimeout(() => this.apply(this.director.run(id)), 700);
  }
  showNow() {
    const s = this.director.step, d = this.director;
    $('nowLabel').textContent = `${this.name(d.loop)} · ${!s || s.type === 'rest' ? t('au repos') : s.type === 'move' ? `→ ${this.name(s.to)}` : this.labelOf(s.id)}`;
    // Branche repliée : c'est sa boucle qui s'allume.
    const at = s?.node && hiddenNodes(this.alive).has(s.node) ? ownerOf(this.alive, s.node)?.id : s?.node;
    for (const c of document.querySelectorAll('.stance, #graph .node')) {
      c.classList.toggle('here', c.dataset.id === d.loop);
      c.classList.toggle('now', !!at && c.dataset.id === at);
    }
    for (const g of document.querySelectorAll('#graph .edge, #graph .tag')) g.classList.toggle('now', !!s?.edge && g.dataset.id === s.edge);
  }

  // ---- Interface ------------------------------------------------------------------
  buildStatic() {
    for (const e of EMOTIONS) $('emoBar').append(el('button', { textContent: EMO[e][0], title: t(EMO[e][1]), onclick: () => this.emotion(e) }));
    $('simBtn').onclick = () => { this.director.auto = !this.director.auto; this.renderSim(); };
    $('addStance').onclick = () => this.add('loop');
    $('libSearch').oninput = () => this.renderLibrary();
    for (const b of document.querySelectorAll('.graph-tools [data-add]')) b.onclick = () => this.add(b.dataset.add);
    $('gTidy').onclick = () => { this.change(a => layout(a)); this.fit(); };
    $('gFit').onclick = () => this.fit();
    $('gIn').onclick = () => this.zoom(1.25);
    $('gOut').onclick = () => this.zoom(0.8);
    this.buildGraph();
  }
  renderSim() { $('simBtn').textContent = this.director.auto ? t('⏸ Vie spontanée') : t('▶ Vie spontanée'); $('simBtn').classList.toggle('on', this.director.auto); }
  render() { if (!this.alive) return; this.renderSim(); this.renderStances(); this.renderLibrary(); this.renderInspector(); this.renderGraph(); this.showNow(); }
  select(sel, go = false) { this.sel = sel; this.render(); if (go) this.goTo(sel.id); }
  renderStances() {
    $('stanceList').replaceChildren(...this.loops.map(l => {
      const c = el('div', { className: `stance${this.sel?.id === l.id ? ' on' : ''}`, onclick: () => { this.select({ id: l.id }, true); this.reveal(l.id); } },
        el('i', { className: 'live' }), el('b', { textContent: l.name, translate: false }),
        l.id === this.alive.start ? el('small', { textContent: t('départ') }) : null);
      c.dataset.id = l.id;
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
      const used = usesOf(this.alive, r.id), where = [...new Set(used.map(x => x ?? t('nœud non relié')))];
      const row = el('div', { className: 'item', draggable: true, title: used.length ? t('Utilisée : {list}', { list: where.join(', ') }) : t('Pas encore placée') },
        el('span', { textContent: r.label, translate: false }), used.length ? el('small', { className: 'muted', textContent: used.length }) : null,
        r.item ? el('button', { textContent: '✎', title: t('Modifier dans le mode Animation'), onclick: () => this.ctx.edit(r.item) }) : null,
        el('button', { textContent: '▶', title: t('Voir dans la pose affichée'), onclick: () => this.preview(r.id) }));
      row.ondragstart = e => { e.dataTransfer.setData(DRAG, r.id); e.dataTransfer.effectAllowed = 'copy'; };
      list.push(row);
    }
    $('libList').replaceChildren(...list);
  }
  // Zone où déposer une animation de la bibliothèque.
  drop(node, add) {
    if (node.id !== 'graph') node.classList.add('drop');
    node.ondragover = e => { if (e.dataTransfer.types.includes(DRAG)) { e.preventDefault(); node.classList.add('over'); } };
    node.ondragleave = () => node.classList.remove('over');
    node.ondrop = e => { e.preventDefault(); node.classList.remove('over'); const id = e.dataTransfer.getData(DRAG); if (id) add(id, e); };
    return node;
  }
  animOptions({ poses = false, keep = null } = {}) {
    const { store } = this.ctx, list = [
      ...(poses ? Object.entries(POSES).map(([id, p]) => [`pose:${id}`, t(p.label)]) : []),
      ...store.items.map(a => [`lib:${a.id}`, a.label]), ...store.builtin.map(a => [`builtin:${a.id}`, t(a.label)]),
    ];
    return keep && !list.some(([v]) => v === keep) ? [...list, [keep, this.labelOf(keep)]] : list;
  }
  field(label, ...kids) { return [el('span', { textContent: label }), ...kids]; }
  check(value, label, set, title = '') { const c = el('input', { type: 'checkbox', checked: value, onchange: () => set(c.checked) }); return el('label', { className: 'check', title }, c, label); }
  // Animations d'un groupe : fréquence, ajout par liste ou par glisser-déposer.
  animList(n) {
    const box = el('div'), get = a => nodeOf(a, n.id).items, l = this.owner(n), standing = l.pose.id === 'pose:stand';
    n.items.forEach((x, i) => {
      const chip = el('div', { className: 'chip' },
        el('button', { textContent: '▶', title: t('Voir'), onclick: async () => { if (this.director.loop !== l.id) await this.apply(this.director.begin(l.id)); this.preview(x.id, x.upper); } }),
        el('span', { textContent: this.labelOf(x.id), title: this.labelOf(x.id), translate: false }),
        select(FREQ.map(([v, f]) => [v, t(f)]), nearest(x.weight), v => this.change(a => { get(a)[i].weight = Number(v); }), { title: t('Fréquence') }),
        el('button', { textContent: '×', title: t('Retirer'), onclick: () => this.change(a => { get(a).splice(i, 1); }) }));
      if (!standing && x.id.startsWith('lib:')) {
        const c = this.check(x.upper, t('Haut du corps seulement'), v => this.change(a => { get(a)[i].upper = v; }), t('Les hanches et les jambes gardent la pose de la boucle'));
        c.classList.add('legs'); chip.append(c);
      }
      box.append(chip);
    });
    box.append(select([['', t('＋ Ajouter…')], ['new', t('✎ Créer une animation…')], ...this.animOptions()], '', v => { if (v === 'new') this.create(n.id); else if (v) this.addItem(n.id, v); }, { className: 'add' }));
    return this.drop(box, id => this.addItem(n.id, id));
  }
  addItem(node, id) {
    const n = this.node(node), upper = id.startsWith('lib:') && this.owner(n).pose.id !== 'pose:stand';
    if (!n.items.some(x => x.id === id)) this.change(a => { nodeOf(a, node).items.push({ id, weight: 1, upper }); });
  }
  pair(get, set) {
    const f = i => { const n = el('input', { type: 'number', min: 1, step: 1, value: get(this.alive)[i], onchange: () => this.change(a => { const v = [...get(a)]; v[i] = Math.min(3600, Math.max(1, Number(n.value) || 1)); if (v[0] > v[1]) v[1 - i] = v[i]; set(a, v); }) }); return n; };
    return el('div', { className: 'pair' }, f(0), t('à'), f(1), 's');
  }

  // ---- Panneau de droite ------------------------------------------------------------
  renderInspector() {
    const box = $('inspector'), top = box.scrollTop, e = this.sel?.edge, n = this.node(this.sel?.id) ?? this.loop(this.alive.start);
    box.replaceChildren(...(e ? this.edgePanel(e) : n.kind === 'loop' ? (this.sel.ex ? [this.exPanel(n)] : [this.loopPanel(n), this.exPanel(n)]) : n.kind === 'play' ? [this.playPanel(n)] : [this.groupPanel(n)]));
    box.scrollTop = top;
  }
  removeButton() { return el('button', { textContent: t('Supprimer'), title: t('Suppr'), onclick: () => this.removeSelection() }); }
  loopPanel(l) {
    const at = a => nodeOf(a, l.id), frozen = l.pose.at !== null;
    const name = el('input', { type: 'text', value: l.name, maxLength: 40, translate: false, onchange: () => this.change(a => { at(a).name = name.value.trim() || l.name; }) });
    const moment = el('input', { type: 'number', min: 0, step: 0.1, value: l.pose.at ?? 0, disabled: !frozen, onchange: () => this.change(a => { at(a).pose.at = Math.max(0, Number(moment.value) || 0); }) });
    const freeze = el('input', { type: 'checkbox', checked: frozen, onchange: () => this.change(a => { at(a).pose.at = freeze.checked ? 0 : null; }) });
    const setPose = id => this.change(a => { at(a).pose = { id, at: null }; });
    return this.drop(el('section', {}, el('h3', { textContent: t('Boucle') }), el('div', { className: 'fields' },
      ...this.field(t('Nom'), name),
      ...this.field(t('Animation'), select(this.animOptions({ poses: true, keep: l.pose.id }), l.pose.id, setPose)),
      ...(l.pose.id.startsWith('pose:') ? [] : this.field(t('Figer'), el('label', { className: 'pair' }, freeze, t('à l’instant'), moment, 's')))),
    this.check(this.alive.start === l.id, t('Boucle de départ'), v => { if (v) this.change(a => { a.start = l.id; }); else this.renderInspector(); }),
    el('div', { className: 'row wrap' },
      el('button', { textContent: t('✎ Créer ma pose…'), title: t('Ouvre le mode Animation à partir de cette pose'), onclick: () => this.create(l.id) }),
      this.removeButton())), setPose);
  }
  exPanel(l) {
    const box = el('section', {}, el('h3', { textContent: t('Expressions') }));
    for (const p of PORTS) {
      const idle = p === 'idle', linked = l.outs[p] ?? [];
      const others = this.alive.nodes.filter(n => n.id !== l.id && !linked.includes(n.id));
      const add = v => {
        if (v === 'play' || v === 'group') this.add(v, { link: { from: l.id, port: p } });
        else if (v) this.link(l.id, p, v);
      };
      const row = el('div', { className: 'emo' }, el('div', { className: 'head' },
        el('button', { textContent: EMO[p][0], title: idle ? '' : t('Simuler'), disabled: idle, style: 'padding:0;border:0;background:none;opacity:1', onclick: async () => { if (this.director.loop !== l.id) await this.apply(this.director.begin(l.id)); this.emotion(p); } }),
        el('span', { textContent: t(EMO[p][1]) }),
        select([['', t('＋ Ajouter…')], ...(idle ? [] : [['play', t('Lecture seule')]]), ['group', t('Groupe aléatoire')],
          ...others.filter(n => n.kind === 'loop').map(n => [n.id, `→ ${n.name}`]), ...others.filter(n => (idle ? n.kind === 'group' : n.kind !== 'loop')).map(n => [n.id, `${t('Relier')} : ${this.nameOf(n)}`])], '', add)));
      for (const id of linked) row.append(el('div', { className: 'chip' },
        el('span', { textContent: `→ ${this.name(id)}`, translate: false, onclick: () => { this.select({ id }); this.reveal(id); } }),
        el('button', { textContent: '×', title: t('Retirer le lien'), onclick: () => this.change(a => disconnect(a, l.id, p, id)) })));
      if (!linked.length && !idle) row.append(el('span', { className: 'muted', style: 'padding-left:24px', textContent: t('visage seul') }));
      box.append(row);
    }
    box.append(el('p', { className: 'hint', textContent: t('Plusieurs liens sur une émotion : un est tiré au hasard. Sur « Au repos », chaque groupe suit son propre rythme.') }));
    return box;
  }
  // Suite et pose de départ, communs aux lectures seules et aux groupes.
  flowFields(n) {
    const at = a => nodeOf(a, n.id), back = ownerOf(this.alive, n.id);
    return [
      ...this.field(t('Ensuite'), select([['', back ? `↩ ${t('Retour')} : ${back.name}` : `↩ ${t('Retour')}`], ...this.loops.map(l => [l.id, `⟳ ${l.name}`]), ...this.alive.nodes.filter(x => x.kind !== 'loop' && x.id !== n.id).map(x => [x.id, this.nameOf(x)])], n.next ?? '', v => this.change(a => { at(a).next = v || null; }))),
      ...this.field(t('Se joue'), select([['', t('Sur place')], ...this.loops.map(l => [l.id, `${t('D’abord')} : ${l.name}`])], n.base ?? '', v => this.change(a => { at(a).base = v || null; }), { title: t('Rejoint d’abord cette boucle, par exemple se lever avant de saluer') })),
    ];
  }
  orphan(n) { return ownerOf(this.alive, n.id) ? null : el('p', { className: 'warn', textContent: t('Relié à aucune expression : ce nœud ne se joue jamais.') }); }
  playPanel(n) {
    const at = a => nodeOf(a, n.id), setAnim = id => this.change(a => { at(a).anim = id || null; at(a).reversed = false; });
    const d = el('input', { type: 'number', min: 0.2, max: 10, step: 0.1, value: n.duration, onchange: () => this.change(a => { at(a).duration = Math.min(10, Math.max(0.2, Number(d.value) || 1.4)); }) });
    const nowhere = !n.anim && (!n.next || this.node(n.next) === this.owner(n));
    const file = n.anim?.startsWith('lib:') ? this.ctx.store.items.find(x => `lib:${x.id}` === n.anim) : null;
    return this.drop(el('section', {}, el('h3', { textContent: t('Lecture seule') }), el('div', { className: 'fields' },
      ...this.field(t('Animation'), select([['', t('Passage automatique')], ...this.animOptions({ keep: n.anim })], n.anim ?? '', setAnim)),
      ...(n.anim ? [] : this.field(t('Durée'), el('div', { className: 'pair' }, d, 's'))),
      ...this.flowFields(n)),
    n.anim ? this.check(n.reversed, t('Jouée à l’envers'), v => this.change(a => { at(a).reversed = v; })) : null,
    n.anim?.startsWith('lib:') ? this.check(n.upper, t('Haut du corps seulement'), v => this.change(a => { at(a).upper = v; }), t('Les hanches et les jambes gardent la pose de la boucle')) : null,
    nowhere ? el('p', { className: 'warn', textContent: t('Choisis une animation, ou une autre boucle dans « Ensuite » : sinon rien ne se passe.') }) : null, this.orphan(n),
    el('div', { className: 'row wrap' },
      el('button', { textContent: t('▶ Voir'), className: 'accent', onclick: () => this.run(n.id) }),
      file ? el('button', { textContent: t('✎ Modifier'), onclick: () => this.ctx.edit(file) }) : null,
      el('button', { textContent: t('✎ Créer l’animation…'), onclick: () => this.create(n.id) }), this.removeButton()),
    el('p', { className: 'hint', textContent: t('Jouée une fois, puis « Ensuite ». Vers une autre boucle, c’est un passage : le personnage y reste.') })), setAnim);
  }
  groupPanel(n) {
    const at = a => nodeOf(a, n.id), idle = this.loops.some(l => l.outs.idle?.includes(n.id));
    const name = el('input', { type: 'text', value: n.name, placeholder: this.nameOf({ ...n, name: '' }), maxLength: 40, translate: false, onchange: () => this.change(a => { at(a).name = name.value.trim(); }) });
    return el('section', {}, el('h3', { textContent: t('Groupe aléatoire') }), el('div', { className: 'fields' },
      ...this.field(t('Nom'), name),
      ...(idle ? this.field(t('Toutes les'), this.pair(a => at(a).wait, (a, v) => { at(a).wait = v; })) : []),
      ...this.flowFields(n)),
    idle ? el('p', { className: 'hint', textContent: t('Un nouveau délai est tiré au hasard entre ces deux valeurs à chaque fois : jamais de rythme régulier.') }) : null,
    el('h4', { textContent: t('Animations') }), this.animList(n),
    n.items.length ? null : n.next && idle ? el('p', { className: 'hint', textContent: t('Sans animation, ce groupe sert de minuteur : il passe directement à « Ensuite ».') }) : n.next ? null : el('p', { className: 'warn', textContent: t('Ajoute une animation ou une suite : sinon rien ne se passe.') }),
    this.orphan(n),
    el('div', { className: 'row wrap' }, el('button', { textContent: t('▶ Voir'), className: 'accent', onclick: () => this.run(n.id) }), this.removeButton()));
  }
  edgePanel({ from, port, to }) {
    const a = this.node(from), title = port === 'next' ? this.nameOf(a) : `${a.name} · ${EMO[port][0]} ${t(EMO[port][1])}`;
    const go = (id, label) => el('button', { textContent: label, onclick: () => { this.select({ id }); this.reveal(id); } });
    return [el('section', {}, el('h3', { textContent: t('Lien') }), el('p', { translate: false, style: 'margin:0 0 8px' }, el('b', { textContent: `${title} → ${this.name(to)}` })),
      el('div', { className: 'row wrap' }, go(from, t('Régler le début')), go(to, t('Régler la suite')), this.removeButton()))];
  }

  // ---- Création d'une animation --------------------------------------------------------
  // Ouvre le mode Animation, déjà relié aux boucles qui entourent le nœud.
  create(id, name) {
    const n = this.node(id), l = this.owner(n);
    if (n.kind === 'loop') return this.ctx.create({ start: `stance:${l.id}`, name: name ?? l.name, place: { node: id, stance: l.id }, loop: true });
    const next = this.loop(n.next), to = next && next !== l ? next : null;
    const emotion = EMOTIONS.find(e => l.outs[e]?.includes(id));
    return this.ctx.create({ start: `stance:${l.id}`, end: `stance:${(to ?? l).id}`, name: name ?? (to ? `${l.name} → ${to.name}` : `${l.name} - ${emotion ? t(EMO[emotion][1]) : n.name || t('repos')}`), place: { node: id, stance: l.id, to: to?.id }, duration: to ? 1.6 : 2 });
  }
  // Nœud qui recevra une animation demandée par le pont MCP.
  prepare({ stance, to, emotion }) {
    const l = this.loop(stance);
    if (!l) throw new Error(`boucle inconnue : ${stance}`);
    if (to && !this.loop(to)) throw new Error(`boucle inconnue : ${to}`);
    if (emotion && !EMOTIONS.includes(emotion)) throw new Error(`émotion inconnue : ${emotion}`);
    if (!to && !emotion) return (l.outs.idle ?? []).find(id => this.node(id).items.length) ?? this.add('group', { link: { from: stance, port: 'idle' } }).id;
    return this.add('play', { link: { from: stance, port: emotion ?? 'idle' }, extra: { next: to ?? null } }).id;
  }
  // Animation enregistrée depuis le mode Animation : mise dans le nœud demandé.
  put(id, place) {
    const n = this.node(place.node);
    if (!n) return false;
    this.change(a => {
      const x = nodeOf(a, n.id);
      if (x.kind === 'loop') x.pose = { id, at: null };
      else if (x.kind === 'play') Object.assign(x, { anim: id, reversed: false, upper: false });
      else if (!x.items.some(y => y.id === id)) x.items.push({ id, weight: 1, upper: false });
    });
    return true;
  }

  // ---- Diagramme ------------------------------------------------------------------------
  pos(n) { return this.ghost.get(n.id) ?? n; }
  exPos(l) { return this.ghost.get(`${l.id}:ex`) ?? l.ex; }
  world(ev) { const r = $('graph').getBoundingClientRect(), v = this.view; return { x: (ev.clientX - r.left - v.x) / v.k, y: (ev.clientY - r.top - v.y) / v.k }; }
  // Suit la souris jusqu'au relâchement. Sans déplacement, c'est un clic.
  follow(ev, { move, up, click }) {
    if (ev.button) return;
    ev.preventDefault(); ev.stopPropagation(); this.closeMenu();
    if (document.activeElement !== document.body) document.activeElement?.blur(); // les champs gardent leur valeur
    let moved = false;
    const m = e => { if (!moved && Math.hypot(e.clientX - ev.clientX, e.clientY - ev.clientY) < 4) return; moved = true; move?.(e); };
    const end = e => { removeEventListener('pointermove', m); removeEventListener('pointerup', end); removeEventListener('pointercancel', end); if (!moved) click?.(e); else up?.(e); };
    addEventListener('pointermove', m); addEventListener('pointerup', end); addEventListener('pointercancel', end);
  }
  buildGraph() {
    const g = $('graph');
    new ResizeObserver(() => this.renderGraph()).observe(g);
    g.addEventListener('wheel', e => { e.preventDefault(); this.zoom(Math.exp(-e.deltaY * 0.0012), e); }, { passive: false });
    g.onpointerdown = ev => { const v = { ...this.view }; this.follow(ev, { move: e => { this.view.x = v.x + e.clientX - ev.clientX; this.view.y = v.y + e.clientY - ev.clientY; this.moveView(); } }); };
    addEventListener('pointerdown', e => { if (!e.target.closest('#nodeMenu')) this.closeMenu(); }, true);
    this.drop(g, (id, e) => {
      const p = this.world(e), hit = this.hit(p), n = hit?.node;
      if (!hit) this.add('play', { at: { x: Math.round(p.x - W / 2), y: Math.round(p.y - H / 2) }, extra: { anim: id } });
      else if (hit.ex) { if (!hit.port) return; const link = { from: n.id, port: hit.port }; if (hit.port === 'idle') this.add('group', { link, extra: { items: [{ id, weight: 1, upper: false }] } }); else this.add('play', { link, extra: { anim: id } }); }
      else if (n.kind === 'group') { this.sel = { id: n.id }; this.addItem(n.id, id); this.render(); }
      else { this.sel = { id: n.id }; this.change(a => { const x = nodeOf(a, n.id); if (x.kind === 'play') Object.assign(x, { anim: id, reversed: false }); else x.pose = { id, at: null }; }); }
    });
  }
  shown() { const hidden = hiddenNodes(this.alive); return this.alive.nodes.filter(n => !hidden.has(n.id)); }
  // Nœud, ou ligne d'un nœud d'expressions, sous un point.
  hit(p) {
    const inside = (o, h) => p.x >= o.x && p.x <= o.x + W && p.y >= o.y && p.y <= o.y + h;
    for (const n of this.shown().reverse()) {
      if (inside(this.pos(n), H)) return { node: n };
      if (n.kind === 'loop' && !n.folded && inside(this.exPos(n), exHeight(n))) return { node: n, ex: true, port: portsOf(n)[Math.floor((p.y - this.exPos(n).y - HEAD) / LINE)] ?? null };
    }
    return null;
  }
  moveView() { const v = this.view; $('graph').querySelector('.world')?.setAttribute('transform', `translate(${v.x} ${v.y}) scale(${v.k})`); }
  zoom(f, ev) {
    const r = $('graph').getBoundingClientRect(), v = this.view, k = Math.min(2, Math.max(0.2, v.k * f)), x = ev ? ev.clientX - r.left : r.width / 2, y = ev ? ev.clientY - r.top : r.height / 2;
    v.x = x - (x - v.x) * k / v.k; v.y = y - (y - v.y) * k / v.k; v.k = k; this.moveView();
  }
  bounds() {
    const boxes = this.shown().flatMap(n => [[n.x, n.y, W + (n.kind === 'loop' ? 0 : 130), H], ...(n.kind === 'loop' && !n.folded ? [[n.ex.x, n.ex.y, W, exHeight(n)]] : [])]);
    return { x0: Math.min(...boxes.map(b => b[0])), y0: Math.min(...boxes.map(b => b[1])), x1: Math.max(...boxes.map(b => b[0] + b[2])), y1: Math.max(...boxes.map(b => b[1] + b[3])) };
  }
  fit() {
    const g = $('graph'), b = this.bounds(), k = Math.min(1, Math.max(0.2, Math.min((g.clientWidth - 30) / (b.x1 - b.x0), (g.clientHeight - 60) / (b.y1 - b.y0))));
    this.view = { k, x: (g.clientWidth - (b.x1 - b.x0) * k) / 2 - b.x0 * k, y: 14 - b.y0 * k };
    this.renderGraph();
  }
  // Amène un nœud dans la partie visible, sans bouger s'il y est déjà.
  reveal(id) {
    const n = this.node(id), g = $('graph'), v = this.view;
    if (!n || !v || !g.clientWidth) return;
    const owner = hiddenNodes(this.alive).has(id) ? this.loops.find(l => l.folded && branchOf(this.alive, l).has(id)) : null;
    if (owner) this.change(a => { nodeOf(a, owner.id).folded = false; });
    const p = this.node(id), x = p.x * v.k + v.x, y = p.y * v.k + v.y;
    if (x < 10 || x + W * v.k > g.clientWidth - 10) v.x += g.clientWidth / 2 - x - W * v.k / 2;
    if (y < 10 || y + H * v.k > g.clientHeight - 44) v.y += g.clientHeight / 2 - y - H * v.k / 2;
    this.moveView();
  }
  closeMenu() { $('nodeMenu').hidden = true; }
  // Petit menu à l'endroit de la souris : [libellé, action].
  menu(ev, list) {
    const m = $('nodeMenu'), r = $('graphWrap').getBoundingClientRect();
    m.replaceChildren(...list.map(([label, run]) => el('button', { textContent: label, onclick: () => { this.closeMenu(); run(); } })));
    m.hidden = false;
    m.style.maxHeight = `${Math.max(90, r.height - 12)}px`;
    m.style.left = `${Math.max(4, Math.min(ev.clientX - r.left, r.width - m.offsetWidth - 6))}px`;
    m.style.top = `${Math.max(4, Math.min(ev.clientY - r.top, r.height - m.offsetHeight - 6))}px`;
  }
  // Ce qu'on peut placer au bout d'une sortie.
  linkMenu(ev, from, port) {
    const link = { from, port }, idle = port === 'idle', at = this.alive.free ? (({ x, y }) => ({ x: Math.round(x), y: Math.round(y - H / 2) }))(this.world(ev)) : null;
    this.menu(ev, [
      ...(idle ? [] : [[`＋ ${t('Lecture seule')}`, () => this.add('play', { link, at })]]),
      [`＋ ${t('Groupe aléatoire')}`, () => this.add('group', { link, at })],
      [`＋ ${t('Nouvelle boucle')}`, () => this.add('loop', { link, at })],
      ...this.loops.filter(l => l.id !== from).map(l => [`→ ${l.name}`, () => this.link(from, port, l.id)]),
    ]);
  }
  startLink(ev, from, port, p0) {
    const line = svg('path', { class: 'draft' });
    this.follow(ev, {
      move: e => { if (!line.isConnected) $('graph').querySelector('.world').append(line); line.setAttribute('d', this.curve(p0, this.world(e))); },
      up: e => { line.remove(); const h = this.hit(this.world(e)); if (h && !h.ex && h.node.id !== from) this.link(from, port, h.node.id); else if (!h) this.linkMenu(e, from, port); },
      click: e => this.linkMenu(e, from, port),
    });
  }
  // Déplacer une boucle emmène son nœud d'expressions et toute sa branche.
  startDrag(ev, n, ex) {
    const from = this.world(ev), parts = new Map(ex ? [[`${n.id}:ex`, { ...n.ex }]] : [[n.id, { x: n.x, y: n.y }]]);
    if (!ex && n.kind === 'loop') { parts.set(`${n.id}:ex`, { ...n.ex }); for (const id of branchOf(this.alive, n)) { const b = this.node(id); parts.set(id, { x: b.x, y: b.y }); } }
    this.follow(ev, {
      move: e => { const p = this.world(e); this.ghost = new Map([...parts].map(([k, o]) => [k, { x: Math.round(o.x + p.x - from.x), y: Math.round(o.y + p.y - from.y) }])); this.renderGraph(); },
      up: () => { const g = this.ghost; this.ghost = new Map(); this.change(a => { a.free = true; for (const [k, p] of g) if (k.endsWith(':ex')) nodeOf(a, k.slice(0, -3)).ex = p; else Object.assign(nodeOf(a, k), p); }); },
      click: () => this.select({ id: n.id, ex }, !ex && n.kind === 'loop'),
    });
  }
  curve(p, q) { const d = Math.max(28, Math.min(90, Math.abs(q.x - p.x) / 2)); return `M${p.x} ${p.y}C${p.x + d} ${p.y} ${q.x - d} ${q.y} ${q.x} ${q.y}`; }
  subtitle(n) {
    if (n.kind === 'loop') return n.folded ? t('{n} expressions · replié', { n: portsOf(n).filter(p => p !== 'idle').length }) : `⟳ ${this.labelOf(n.pose.id)}`;
    const base = this.loop(n.base), from = base ? ` · ${t('depuis')} ${base.name}` : '';
    if (n.kind === 'play') return (n.anim ? t('1 fois') : `${t('automatique')}, ${sec(n.duration)} s`) + from;
    const idle = this.loops.some(l => l.outs.idle?.includes(n.id)), wait = `${sec(n.wait[0])} ${t('à')} ${sec(n.wait[1])} s`;
    return (idle ? (n.items.length ? `${wait} · ${t('{n} au choix', { n: n.items.length })}` : wait) : t('{n} au choix', { n: n.items.length })) + from;
  }
  renderGraph() {
    const g = $('graph');
    if (!this.alive || !g.clientWidth || !g.clientHeight) return;
    if (!this.view) this.view = { x: 16, y: 14, k: 0.85 };
    const shown = this.shown(), visible = new Set(shown.map(n => n.id)), world = svg('g', { class: 'world' }), nodes = [], tags = [];
    const exOpen = l => l.kind === 'loop' && !l.folded;
    const marker = (id, fill) => svg('marker', { id, viewBox: '0 0 8 8', refX: 7, refY: 4, markerWidth: 9, markerHeight: 9, markerUnits: 'userSpaceOnUse', orient: 'auto' }, svg('path', { d: 'M0 0 8 4 0 8z', fill, stroke: 'none' }));
    world.append(svg('defs', {}, marker('arrow', '#a5a7bd')));
    const line = (p, q, e) => {
      const id = e ? edgeId(e.from, e.port, e.to) : null, s = this.sel?.edge, d = this.curve(p, q);
      const n = svg('g', { class: `edge${!e ? ' fixed' : ''}${s && id === edgeId(s.from, s.port, s.to) ? ' on' : ''}`, 'data-id': id ?? '' }, svg('path', { d, class: 'hit' }), svg('path', { d, class: 'line', 'marker-end': 'url(#arrow)' }));
      if (e) n.onpointerdown = ev => this.follow(ev, { click: () => this.select({ edge: e }) });
      world.append(n);
    };
    const tag = (p, label, id, to) => {
      const w = 16 + label.length * 6.2, n = svg('g', { class: `tag${to ? '' : ' back'}`, 'data-id': id, transform: `translate(${p.x + 12} ${p.y - 10})` }, svg('rect', { width: w, height: 20, rx: 10 }), text(label, 8, 14));
      if (to) n.onpointerdown = ev => this.follow(ev, { click: () => { this.select({ id: to }); this.reveal(to); } });
      tags.push(n);
    };
    for (const n of shown) {
      const p = this.pos(n);
      if (n.kind === 'loop') {
        if (!exOpen(n)) continue;
        const x = this.exPos(n);
        line({ x: p.x + W, y: p.y + H / 2 }, { x: x.x, y: x.y + HEAD / 2 });
        portsOf(n).forEach((port, i) => { for (const to of n.outs[port]) if (visible.has(to)) { const q = this.pos(this.node(to)); line({ x: x.x + W, y: x.y + HEAD + LINE * (i + 0.5) }, { x: q.x, y: q.y + H / 2 }, { from: n.id, port, to }); } });
        continue;
      }
      const out = { x: p.x + W, y: p.y + H / 2 }, to = this.node(n.next), id = edgeId(n.id, 'next', n.next);
      if (!to) { const back = ownerOf(this.alive, n.id); if (back) tag(out, `↩ ${short(back.name, 16)}`, id, null); }
      // Vers la droite : un trait. Vers l'arrière : une étiquette, pour que le diagramme reste lisible.
      else if (visible.has(to.id) && this.pos(to).x >= out.x + 10) { const q = this.pos(to); line(out, { x: q.x, y: q.y + H / 2 }, { from: n.id, port: 'next', to: to.id }); } else tag(out, `→ ${short(this.nameOf(to), 18)}`, id, to.id);
    }
    const port = (x, y, from, name) => {
      const c = svg('circle', { class: 'port', cx: x, cy: y, r: 6.5, 'data-port': name }, svg('title', {}, t('Tire vers un autre nœud, ou dans le vide pour en créer un')));
      c.onpointerdown = ev => { const o = ev.currentTarget.parentNode.transform.baseVal.consolidate().matrix; this.startLink(ev, from, name, { x: o.e + x, y: o.f + y }); };
      return c;
    };
    // Émotions qui mènent à chaque nœud : rappelées sur le nœud, loin de leur ligne.
    const faces = new Map();
    for (const l of this.loops) for (const p of portsOf(l)) if (p !== 'idle') for (const to of l.outs[p]) if (this.node(to).kind !== 'loop') faces.set(to, (faces.get(to) ?? new Set()).add(EMO[p][0]));
    const frame = (n, p, h, cls, on) => svg('g', { class: `node ${cls}${on ? ' on' : ''}`, 'data-id': cls === 'ex' ? `${n.id}:ex` : n.id, transform: `translate(${p.x} ${p.y})` },
      svg('rect', { class: 'box', width: W, height: h, rx: 8 }), svg('rect', { class: 'stripe', x: 0, y: 8, width: 4, height: h - 16, rx: 2 }));
    for (const n of shown) {
      const on = this.sel?.id === n.id, title = this.nameOf(n), sub = this.subtitle(n), bad = n.kind === 'play' && n.anim && title.startsWith('⚠');
      const b = frame(n, this.pos(n), H, n.kind, on && !this.sel.ex);
      b.append(svg('title', {}, `${title}\n${sub}`), text(`${[...(faces.get(n.id) ?? [])].slice(0, 3).join('')} ${short(title, n.kind === 'loop' ? 17 : 21 - 3 * Math.min(3, faces.get(n.id)?.size ?? 0))}`.trim(), 13, 19, bad ? 'bad' : ''), text(short(sub, 28), 13, 34, 'sub'));
      b.onpointerdown = ev => this.startDrag(ev, n, false);
      if (n.kind === 'loop') {
        const f = svg('g', { class: 'fold' }, svg('rect', { class: 'btn', x: W - 30, y: 8, width: 26, height: 28, rx: 5 }, svg('title', {}, n.folded ? t('Déplier les expressions') : t('Replier les expressions'))), text(n.folded ? '▸' : '▾', W - 22, 26));
        f.onpointerdown = ev => this.follow(ev, { click: () => this.change(a => { nodeOf(a, n.id).folded = !n.folded; }) });
        b.append(f);
      } else b.append(port(W, H / 2, n.id, 'next'));
      nodes.push(b);
      if (!exOpen(n)) continue;
      const list = portsOf(n), x = frame(n, this.exPos(n), exHeight(n), 'ex', on && this.sel.ex);
      x.append(text(t('Expressions'), 13, 19, 'sub'));
      list.forEach((p, i) => { const y = HEAD + LINE * i; x.append(text(`${EMO[p][0]}  ${short(t(EMO[p][1]), 16)}`, 13, y + 16), port(W, y + LINE / 2, n.id, p)); });
      const y = HEAD + LINE * list.length, more = svg('g', { class: 'more' }, svg('rect', { class: 'btn', x: 6, y, width: W - 12, height: LINE - 4, rx: 5 }), text(t('＋ Expression'), 13, y + 15, 'sub'));
      more.onpointerdown = ev => this.follow(ev, { click: e => this.menu(e, PORTS.filter(p => !list.includes(p)).map(p => [`${EMO[p][0]}  ${t(EMO[p][1])}`, () => this.linkMenu(e, n.id, p)])) });
      x.append(more);
      x.onpointerdown = ev => this.startDrag(ev, n, true);
      nodes.push(x);
    }
    world.append(...tags, ...nodes);
    g.replaceChildren(world);
    this.moveView(); this.showNow();
  }
}
