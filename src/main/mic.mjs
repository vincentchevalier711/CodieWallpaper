// Micro du PC : on parle au personnage, le Pod transcrit et répond.
// La capture se fait dans une fenêtre invisible (renderer/mic.html) qui envoie
// des blocs PCM 16 kHz de 20 ms ; ce service crée le tour (`audio_stream`),
// lui transmet le son et gère les modes :
//   ptt       : maintenir le raccourci (touche relâchée = fin) ou le bouton ;
//   toggle    : un appui pour commencer, fin au silence ou au second appui ;
//   handsfree : écoute permanente, une phrase = un tour (détection de voix) ;
//   wake      : comme handsfree, mais la phrase doit commencer par le nom
//               d'appel (vérifié sur la transcription du Pod ; bêta).
import { BrowserWindow, globalShortcut } from 'electron';
import koffi from 'koffi';
import { toAccelerator, mainKeyVk, startsWithName, interruptPolicy, canMerge } from '../shared/vad.mjs';

let GetAsyncKeyState = null;
try { GetAsyncKeyState = koffi.load('user32.dll').func('int16 __stdcall GetAsyncKeyState(int vk)'); } catch { /* hors Windows */ }

export const MIC_DEFAULTS = { enabled: false, device: 'default', mode: 'ptt', hotkey: 'Ctrl+Alt+Espace', wakeName: '', silenceMs: 800, muteWhileSpeaking: true, interrupt: 'cancel', eventsWait: false, resumeMerge: true, streamSafe: true, retention: 'full' };
const MAX_MS = 29000;
// Appui bref sur « maintenir pour parler » : l'écoute reste ouverte jusqu'au silence (ou un second appui).
export const TAP_MS = 400;
const NO_SPEECH_MS = 8000; // écoute ouverte sans parole : annulée
const GAP = Buffer.alloc(16000 * 2 / 4); // 250 ms de silence entre deux segments fusionnés
const TERMINAL = new Set(['completed', 'failed', 'cancelled']);
export class MicService {
  // chat : ChatService ; config() : réglages voiceInput ; slot() : créneau courant ;
  // speech() : sortie de la voix ; speaking() : elle parle en ce moment ;
  // stopVoice() : coupe sa voix sur le PC ; activeTurn() : tour en cours (ou null) ;
  // emit(ch, data) : vers les fenêtres ; preload / page : fenêtre de capture.
  constructor({ chat, config, slot, speech, speaking, stopVoice, activeTurn, turnSource = () => null, onInterrupt, emit, preload, page, log = () => {} }) {
    Object.assign(this, { chat, config, slot, speech, speaking, stopVoice, activeTurn, turnSource, onInterrupt, emit, preload, page, log });
    this.win = null;
    this.state = 'off';
    this.turn = null;      // { turnId, input, startedAt, wake }
    this.paused = false;   // mains libres en pause
    this.hotkey = null;
    this.pollTimer = null;
    this.devices = [];
    this.testing = false;
  }

  cfg() { return { ...MIC_DEFAULTS, ...this.config() }; }
  setState(state) { this.state = state; this.emit('mic:state', this.status()); }
  status() { const c = this.cfg(); return { state: this.state, mode: c.mode, paused: this.paused, startedAt: this.turn?.startedAt ?? null, latched: !!this.turn?.latched, hotkey: c.hotkey, wakeName: c.wakeName, devices: this.devices }; }

  // ---- Fenêtre de capture et réglages ---------------------------------------------------
  apply() {
    const c = this.cfg();
    if (!c.enabled) { this.shutdown(); return; }
    if (!this.win || this.win.isDestroyed()) {
      this.ready = false;
      this.queue = [];
      this.win = new BrowserWindow({ show: false, width: 200, height: 100, webPreferences: { preload: this.preload, backgroundThrottling: false, autoplayPolicy: 'no-user-gesture-required' } });
      this.win.loadFile(this.page);
      this.win.webContents.on('console-message', (_e, level, message, line, source) => { if (level >= 2) this.log(`micro (page) : ${message} (${String(source).split('/').pop()}:${line})`); });
      this.win.webContents.on('render-process-gone', (_e, d) => this.log(`micro : page arrêtée (${d.reason})`));
      this.win.webContents.once('did-finish-load', () => {
        this.ready = true;
        const c2 = this.cfg();
        this.send({ type: 'config', deviceId: c2.device, mode: c2.mode, silenceMs: c2.silenceMs });
        for (const cmd of this.queue.splice(0)) this.send(cmd);
      });
      this.win.on('closed', () => { this.win = null; });
    } else this.send({ type: 'config', deviceId: c.device, mode: c.mode, silenceMs: c.silenceMs });
    this.registerHotkey(c);
    this.send({ type: 'handsfree', on: (c.mode === 'handsfree' || c.mode === 'wake') && !this.paused });
    if (this.state === 'off') this.setState('idle'); else this.emit('mic:state', this.status());
  }
  shutdown() {
    this.endUtterance(false);
    if (this.hotkey) { try { globalShortcut.unregister(this.hotkey); } catch { /* déjà libre */ } this.hotkey = null; }
    if (this.win && !this.win.isDestroyed()) this.win.destroy();
    this.win = null;
    this.setState('off');
  }
  // Avant le chargement de la page, les commandes attendent (sauf config, renvoyée au chargement).
  send(cmd) {
    if (!this.win || this.win.isDestroyed()) return;
    if (!this.ready) { if (cmd.type !== 'config') this.queue.push(cmd); return; }
    this.win.webContents.send('mic:cmd', cmd);
  }

  registerHotkey(c) {
    const accel = toAccelerator(c.hotkey);
    if (this.hotkey === accel) return;
    if (this.hotkey) { try { globalShortcut.unregister(this.hotkey); } catch { /* libre */ } }
    this.hotkey = null;
    if (!accel || c.mode === 'handsfree' || c.mode === 'wake') return;
    try {
      if (globalShortcut.register(accel, () => this.onHotkey())) this.hotkey = accel;
      else this.log(`micro : raccourci ${accel} déjà pris`);
    } catch (e) { this.log(`micro : raccourci ${accel} invalide (${e.message})`); }
  }
  onHotkey() {
    const c = this.cfg();
    if (c.mode === 'toggle') { if (this.turn) this.endUtterance(true); else this.startUtterance(); return; }
    // Maintenir : la touche est suivie jusqu'à son relâchement.
    if (this.turn?.latched) { this.endUtterance(true); return; } // second appui : envoi
    if (this.turn) return;
    this.startUtterance();
    // Linux : le relâchement d'un raccourci global n'est pas signalé ; l'appui
    // ouvre l'écoute jusqu'au silence ou à un second appui.
    if (!GetAsyncKeyState) { if (this.turn) this.latch(this.turn); return; }
    const vk = mainKeyVk(toAccelerator(c.hotkey));
    if (!vk || !GetAsyncKeyState) return;
    clearInterval(this.pollTimer);
    this.pollTimer = setInterval(() => {
      if (!(GetAsyncKeyState(vk) & 0x8000)) { clearInterval(this.pollTimer); this.release(); }
    }, 40);
  }

  // ---- Commandes de l'interface -----------------------------------------------------------
  ptt(down) {
    if (down) { if (this.turn?.latched) this.turn.stopOnUp = true; else this.startUtterance(); return; }
    if (this.turn?.latched) { if (this.turn.stopOnUp) this.endUtterance(true); return; }
    this.release();
  }
  // Fin de l'appui : appui bref = écoute jusqu'au silence, sinon envoi.
  release() {
    const turn = this.turn;
    if (!turn || turn.ended) return;
    if (Date.now() - turn.startedAt < TAP_MS) this.latch(turn); else this.endUtterance(true);
  }
  latch(turn) {
    turn.latched = true;
    this.send({ type: 'arm', on: true, waitSpeech: true });
    this.watchSpeech(turn);
    this.emit('mic:state', this.status());
  }
  // Écoute ouverte (clic) : sans parole au bout de quelques secondes, rien n'est envoyé.
  watchSpeech(turn) {
    clearTimeout(this.speechTimer);
    this.speechTimer = setTimeout(() => { if (this.turn === turn && !turn.heard) this.endUtterance(false); }, NO_SPEECH_MS);
  }
  toggle() { if (this.turn) this.endUtterance(true); else this.startUtterance(); }
  setPaused(p) { this.paused = !!p; this.apply(); }
  cancel() { this.endUtterance(false); }
  test(on) { this.testing = !!on; this.send({ type: 'monitor', on: this.testing }); }
  async listDevices() {
    this.send({ type: 'devices' });
    for (let i = 0; i < 20 && !this.devices.length; i++) await new Promise(r => setTimeout(r, 150));
    return this.devices;
  }

  // ---- Messages de la fenêtre de capture ---------------------------------------------------
  onChunk(bytes) {
    const turn = this.turn;
    if (!turn || turn.ended) return;
    const b = Buffer.from(bytes);
    turn.pcm.push(b);
    if (turn.input) turn.input.push(b); else turn.buffer.push(b);
    if (Date.now() - turn.startedAt > MAX_MS) this.endUtterance(true);
  }
  onEvent(e) {
    if (e.type === 'devices') { this.devices = e.list ?? []; this.emit('mic:state', this.status()); return; }
    if (e.type === 'level') { this.emit('mic:level', e.level); return; }
    if (e.type === 'error') { this.log(`micro : ${e.message}`); this.emit('mic:error', e.message); return; }
    const c = this.cfg();
    if (e.type === 'start' && (c.mode === 'handsfree' || c.mode === 'wake')) this.startUtterance({ wake: c.mode === 'wake' });
    if (e.type === 'speech' && this.turn) this.turn.heard = true;
    if (e.type === 'end' && this.turn && !this.turn.ended && (c.mode !== 'ptt' || this.turn.latched)) this.endUtterance(true);
  }
  // Elle parle : en mains libres, le micro s'arrête pour ne pas l'entendre.
  onSpeaking(on) {
    const c = this.cfg();
    if (c.muteWhileSpeaking && (c.mode === 'handsfree' || c.mode === 'wake')) this.send({ type: 'suppress', on });
  }

  // ---- Une phrase = un tour ------------------------------------------------------------------
  startUtterance({ wake = false } = {}) {
    const c = this.cfg();
    if (!c.enabled || this.turn) return;
    // Elle parle ou réfléchit encore : selon le réglage, on l'interrompt ou on attend.
    // Reprise : sa réflexion sur la phrase précédente est annulée, les deux phrases partent ensemble.
    const prev = this.lastSent;
    if (canMerge(prev, Date.now(), { enabled: c.resumeMerge, maxMs: MAX_MS })) return this.resumeUtterance(prev);
    const busy = this.activeTurn();
    const policy = busy ? interruptPolicy(c, this.turnSource(busy)) : 'cancel';
    if (busy && policy === 'cancel') { this.stopVoice(); this.chat.cancel(busy).catch(() => {}); this.onInterrupt?.(); }
    const turn = { turnId: null, input: null, buffer: [], pcm: [], startedAt: Date.now(), wake, ended: false, cancelled: false, waitFor: busy && policy !== 'cancel' ? busy : null, mergedFrom: null };
    this.turn = turn;
    const open = c.mode === 'toggle'; // écoute ouverte : la fin au silence attend d'abord la parole
    this.send({ type: 'arm', on: true, waitSpeech: open });
    if (open) this.watchSpeech(turn);
    this.setState('listening');
    if (!turn.waitFor) this.createTurn(turn);
  }
  resumeUtterance(prev) {
    const old = prev.turn;
    this.lastSent = null;
    old.cancelled = true; // si le tour n'existe pas encore, createTurn l'annulera
    if (old.turnId) { this.stopVoice(); this.chat.cancel(old.turnId).catch(() => {}); }
    this.emit('mic:merged', { from: old.turnId });
    const pcm = [...old.pcm, GAP];
    const turn = { turnId: null, input: null, buffer: [...pcm], pcm, startedAt: Date.now() - prev.ms, wake: old.wake, ended: false, cancelled: false, waitFor: null, mergedFrom: old.turnId };
    this.turn = turn;
    this.send({ type: 'arm', on: true });
    this.setState('listening');
    this.log(`micro : reprise de la phrase (${Math.round(prev.ms / 100) / 10} s déjà dits)`);
    this.createTurn(turn);
  }
  createTurn(turn) {
    const c = this.cfg();
    return Promise.resolve(this.slot()).then(slot => this.chat.send({ slot, audio: true, speech: this.speech(), retention: turn.wake ? 'none' : c.retention, interrupt: true, source: 'mic', meta: { wake: turn.wake ? c.wakeName : null, mergedFrom: turn.mergedFrom } }))
      .then(r => {
        if (turn.cancelled) { r.input.complete(); this.chat.cancel(r.turnId).catch(() => {}); return; }
        turn.turnId = r.turnId;
        turn.input = r.input;
        for (const b of turn.buffer.splice(0)) r.input.push(b);
        if (turn.ended) r.input.complete();
      })
      .catch(e => { this.log(`micro : ${e.message}`); this.emit('mic:error', e.message); if (this.turn === turn) { this.turn = null; this.setState('idle'); } });
  }
  endUtterance(send) {
    clearInterval(this.pollTimer);
    clearTimeout(this.speechTimer);
    const turn = this.turn;
    if (!turn || turn.ended) return;
    this.send({ type: 'arm', on: false });
    turn.ended = true;
    if (!send || (!turn.latched && Date.now() - turn.startedAt < 300) || (turn.latched && !turn.heard)) {
      // Annulé, ou appui trop bref : rien n'est envoyé.
      turn.cancelled = true;
      if (turn.turnId) this.chat.cancel(turn.turnId).catch(() => {});
      this.turn = null;
      this.setState('idle');
      return;
    }
    if (turn.waitFor) { this.setState('waiting'); this.flushWhenFree(turn); return; }
    turn.input?.complete(); // sinon createTurn terminera l'entrée dès que le tour existe
    this.lastSent = { turn, at: Date.now(), ms: turn.pcm.reduce((n, b) => n + b.length, 0) / 32, responded: false, done: false }; // 32 octets par ms
    this.turn = null;
    this.setState('idle');
  }
  // « Finir sa réponse » : la phrase enregistrée part quand elle a fini.
  flushWhenFree(turn) {
    const tick = () => {
      if (this.activeTurn()) return setTimeout(tick, 300);
      this.createTurn(turn).finally(() => { if (this.turn === turn) { this.turn = null; this.setState('idle'); } });
    };
    tick();
  }
  // Nom d'appel (bêta) : sans le nom en début de phrase, le tour est annulé.
  onTurn(t) {
    // Dès qu'elle répond (texte, voix) ou que le tour se termine, plus de reprise possible.
    const prev = this.lastSent;
    if (prev && t.turnId && t.turnId === prev.turn.turnId && (t.text || t.state === 'responding' || TERMINAL.has(t.state))) {
      prev.responded = !!t.text || t.state === 'responding';
      prev.done = TERMINAL.has(t.state);
      this.lastSent = null;
    }
    if (t.source !== 'mic' || !t.transcript || !t.meta?.wake) return;
    this.checked ??= new Set();
    if (this.checked.has(t.turnId)) return;
    this.checked.add(t.turnId);
    if (!startsWithName(t.transcript, t.meta.wake)) { this.stopVoice(); this.chat.cancel(t.turnId).catch(() => {}); this.emit('mic:ignored', { turnId: t.turnId }); }
  }
}
