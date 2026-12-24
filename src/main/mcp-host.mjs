// Serveurs MCP reliés au Pod : Codie Wallpaper est client MCP (programmes
// locaux en stdio, serveurs web en HTTP) et expose au Pod les outils que
// l'utilisateur autorise, regroupés par serveur (une ou deux places d'outil).
// Les décisions de sécurité (contamination, mode streaming, confirmation sur
// le PC) sont prises par l'appelant (main.mjs), voir CLAUDE.md.
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { UnauthorizedError } from '@modelcontextprotocol/sdk/client/auth.js';
import { OAuthProvider, waitForCode, freePort } from './mcp-auth.mjs';

export const riskOf = t => (t.annotations?.readOnlyHint ? 'read' : t.annotations?.destructiveHint ? 'consequential' : 'reversible');
// Permission par défaut d'un outil découvert : lecture « demander d'abord », le reste masqué.
export const defaultPerm = t => (riskOf(t) === 'read' ? 'ask' : 'hidden');
export function slugOf(name, used = new Set()) {
  let s = String(name ?? 'mcp').normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 14) || 'mcp';
  if (!/^[a-z]/.test(s)) s = `m${s}`.slice(0, 14);
  let k = s, n = 2;
  while (used.has(k)) k = `${s.slice(0, 12)}${n++}`;
  used.add(k);
  return k;
}
// Secret enregistré : ancienne forme (clé seule) ou { key, env, headers }.
// Arguments devinés par le modèle du Pod (« regex: false » pour un texte, « "5" » pour un nombre) :
// ajustés au schéma de l'outil. Une option facultative de mauvais type sans équivalent est retirée.
export function coerceArgs(args, schema) {
  const props = schema?.properties ?? {};
  const required = new Set(schema?.required ?? []);
  const out = { ...(args && typeof args === 'object' && !Array.isArray(args) ? args : {}) };
  for (const [k, v] of Object.entries(out)) {
    const p = props[k];
    const type = Array.isArray(p?.type) ? p.type.find(x => x !== 'null') : p?.type;
    if (!type || v === undefined) continue;
    const drop = () => { if (!required.has(k)) delete out[k]; };
    if (type === 'string' && typeof v !== 'string') {
      if (v === null || v === false) drop(); else if (typeof v === 'number' || v === true) out[k] = String(v); else if (typeof v === 'object') out[k] = JSON.stringify(v);
    } else if ((type === 'number' || type === 'integer') && typeof v !== 'number') {
      const n = Number(v);
      if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(n)) out[k] = type === 'integer' ? Math.round(n) : n; else drop();
    } else if (type === 'boolean' && typeof v !== 'boolean') {
      if (v === 'true' || v === 1) out[k] = true; else if (v === 'false' || v === 0) out[k] = false; else drop();
    } else if (type === 'array' && !Array.isArray(v)) {
      if (v === null) drop(); else out[k] = [v];
    }
  }
  return out;
}
// Ce qui demande de rouvrir la connexion (pas le nom, la note ni les permissions des outils).
export const connKey = sv => JSON.stringify([sv.kind, sv.command, sv.args, sv.env, sv.url, sv.auth, sv.headers]);
export function normSecret(v) {
  if (!v) return { key: null, env: {}, headers: {} };
  if (typeof v === 'string') { try { const j = JSON.parse(v); if (j && typeof j === 'object') v = j; else return { key: v, env: {}, headers: {} }; } catch { return { key: v, env: {}, headers: {} }; } }
  return { key: v.key ?? null, env: v.env ?? {}, headers: v.headers ?? {} };
}
const text = r => (r?.content ?? []).map(c => c.type === 'text' ? c.text : c.type === 'resource' ? c.resource?.text ?? '' : `[${c.type}]`).join('\n').trim();

export class McpManager {
  // servers() : liste des serveurs (réglages) ; secret(id) : { key, env, headers } déchiffrés ;
  // oauth(id) : { get, set } des jetons de connexion ; openUrl(url) : navigateur ; onChange() ; log
  constructor({ servers, secret, oauth = () => null, openUrl = () => {}, onChange = () => {}, log = () => {} }) {
    Object.assign(this, { servers, secret, oauth, openUrl, onChange, log });
    this.live = new Map(); // id -> { client, transport, tools, state, error }
  }

  status() {
    return this.servers().map(sv => {
      const l = this.live.get(sv.id);
      return { id: sv.id, state: !sv.enabled ? 'off' : l?.state ?? 'connecting', auth: sv.kind === 'http' ? (l?.oauth ? 'oauth' : sv.auth ?? 'auto') : null, error: l?.error ?? null, tools: (l?.tools ?? []).map(t => ({ name: t.name, description: t.description ?? '', risk: riskOf(t) })) };
    });
  }

  async refresh() {
    const want = new Map(this.servers().filter(s => s.enabled).map(s => [s.id, s]));
    for (const [id, l] of this.live) if (!want.has(id) || l.key !== connKey(want.get(id))) await this.close(id);
    await Promise.all([...want.values()].filter(s => !this.live.has(s.id)).map(s => this.connect(s)));
    this.onChange();
  }

  // Ouvre une connexion (sans l'enregistrer). interactive : la connexion par compte
  // peut ouvrir le navigateur ; sinon, un serveur qui la demande lève NEEDS_LOGIN.
  async open(sv, { interactive = false } = {}) {
    const sec = normSecret(this.secret(sv.id));
    const timeout = (p, ms, what) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(what)), ms))]);
    const client = () => new Client({ name: 'codie-wallpaper', version: '2.1.0' });
    if (sv.kind !== 'http') {
      const transport = new StdioClientTransport({ command: sv.command, args: sv.args ?? [], env: { ...process.env, ...(sv.env ?? {}), ...sec.env }, stderr: 'pipe' });
      let errText = '';
      transport.stderr?.on('data', d => { errText = (errText + d).slice(-600); });
      const c = client();
      try { await timeout(c.connect(transport), 30000, 'le serveur ne répond pas (30 s)'); } catch (e) {
        const hint = /ENOENT|not recognized|n’est pas reconnu|introuvable/i.test(`${e.message} ${errText}`) ? `programme « ${sv.command} » introuvable` : null;
        throw new Error(hint ?? (errText.trim().split('\n').pop() || e.message));
      }
      return { client: c, transport, oauth: false };
    }
    const headers = { ...sec.headers };
    if (sec.key) headers.Authorization = /^\w+ /.test(sec.key) ? sec.key : `Bearer ${sec.key}`;
    // Sans clé : connexion par compte si le serveur la demande.
    const store = !headers.Authorization && sv.auth !== 'none' ? this.oauth(sv.id) : null;
    const port = store ? await freePort(store.get().port) : null;
    const provider = store ? new OAuthProvider({ store, port }) : null;
    const make = () => new StreamableHTTPClientTransport(new URL(sv.url), { requestInit: { headers }, ...(provider ? { authProvider: provider } : {}) });
    let transport = make(), c = client();
    try {
      await timeout(c.connect(transport), 20000, 'le serveur ne répond pas (20 s)');
      return { client: c, transport, oauth: !!provider?.tokens() };
    } catch (e) {
      if (!(e instanceof UnauthorizedError) || !provider) throw e.message?.includes('401') ? Object.assign(new Error('accès refusé : vérifie la clé'), { code: 'AUTH' }) : e;
      if (!interactive || !provider.authUrl) throw Object.assign(new Error('connexion au compte nécessaire'), { code: 'NEEDS_LOGIN' });
    }
    // Connexion par compte : le navigateur s'ouvre, le code revient sur 127.0.0.1.
    const wait = waitForCode(port);
    await wait.listening;
    this.log(`MCP : ${sv.name} : connexion au compte dans le navigateur`);
    await this.openUrl(provider.authUrl.toString());
    try {
      const code = await wait.done;
      await transport.finishAuth(code);
    } finally { wait.close(); }
    transport = make(); c = client();
    await timeout(c.connect(transport), 20000, 'le serveur ne répond pas après la connexion');
    return { client: c, transport, oauth: true };
  }

  // Test avant d'enregistrer : connexion, liste des outils, déconnexion.
  async probe(sv, opts = {}) {
    const { client } = await this.open(sv, opts);
    try {
      const { tools } = await client.listTools();
      return (tools ?? []).map(t => ({ name: t.name, description: t.description ?? '', risk: riskOf(t) }));
    } finally { try { await client.close(); } catch { /* fermé */ } }
  }

  async connect(sv, opts = {}) {
    const entry = { key: connKey(sv), state: 'connecting', error: null, tools: [], client: null, transport: null, oauth: false };
    this.live.set(sv.id, entry);
    this.onChange();
    try {
      const { client, transport, oauth } = await this.open(sv, opts);
      const { tools } = await client.listTools();
      if (this.live.get(sv.id) !== entry) { client.close().catch(() => {}); return; }
      Object.assign(entry, { client, transport, oauth, tools: tools ?? [], state: 'online' });
      transport.onclose = () => { if (this.live.get(sv.id) === entry) { entry.state = 'error'; entry.error = 'connexion fermée'; this.onChange(); } };
      this.log(`MCP : ${sv.name} connecté (${entry.tools.length} outils)`);
    } catch (e) {
      Object.assign(entry, { state: e.code === 'NEEDS_LOGIN' ? 'login' : 'error', error: e.code === 'NEEDS_LOGIN' ? null : e.message });
      this.log(`MCP : ${sv.name} : ${e.message}`);
    }
    this.onChange();
  }
  async login(id) {
    const sv = this.servers().find(s => s.id === id);
    if (!sv) throw new Error('serveur inconnu');
    await this.close(id);
    await this.connect(sv, { interactive: true });
    return this.status().find(s => s.id === id);
  }

  async close(id) {
    const l = this.live.get(id);
    this.live.delete(id);
    try { await l?.client?.close(); } catch { /* fermé */ }
  }
  async closeAll() { for (const id of [...this.live.keys()]) await this.close(id); }

  toolMeta(serverId, tool) { return this.live.get(serverId)?.tools.find(t => t.name === tool) ?? null; }

  async call(serverId, tool, args, timeoutMs = 16000) {
    const l = this.live.get(serverId);
    if (l?.state !== 'online') throw new Error('serveur hors ligne');
    const r = await Promise.race([l.client.callTool({ name: tool, arguments: args ?? {} }), new Promise((_, rej) => setTimeout(() => rej(new Error('trop long (17 s au plus)')), timeoutMs))]);
    const out = text(r).slice(0, 12000);
    if (r?.isError) throw Object.assign(new Error(out || 'erreur de l’outil'), { code: 'MCP_TOOL_ERROR' });
    return out;
  }

  // Déclarations pour le Pod : pour chaque serveur en ligne, un outil « autorisé »
  // et un outil « demander d'abord » (confirmation du Pod), selon les permissions.
  podSpecs() {
    const used = new Set();
    const out = [];
    for (const sv of this.servers().filter(s => s.enabled)) {
      const l = this.live.get(sv.id);
      if (l?.state !== 'online') continue;
      const perm = name => sv.tools?.find(t => t.name === name)?.perm ?? defaultPerm(l.tools.find(t => t.name === name) ?? {});
      const slug = slugOf(sv.name, used);
      for (const [kind, confirm] of [['allow', false], ['ask', true]]) {
        const tools = l.tools.filter(t => perm(t.name) === kind);
        if (!tools.length) continue;
        // La liste détaillée va dans la description du paramètre « tool » : celle de l'outil
        // est limitée à 512 caractères par le Pod.
        // Chaque outil garde son nom et ses paramètres ; les descriptions se partagent la place.
        const room = Math.max(30, Math.min(120, Math.floor(3400 / tools.length) - 60));
        const list = tools.map(t => `${t.name}(${Object.keys(t.inputSchema?.properties ?? {}).join(', ')}): ${String(t.description ?? '').split('\n')[0].slice(0, room)}`).join(' | ').slice(0, 3800);
        out.push({
          serverId: sv.id, kind,
          spec: {
            // La confirmation est faite par Codie Wallpaper sur le PC (fenêtre), pas par le Pod :
            // celle du Pod n'apparaît nulle part de façon fiable.
            name: `mcp_${slug}${confirm ? '_ask' : ''}`.slice(0, 24), version: '1', idempotent: false, confirmation_required: false, timeout_ms: 20000,
            risk: tools.some(t => riskOf(t) === 'consequential') ? 'consequential' : tools.some(t => riskOf(t) === 'reversible') ? 'reversible' : 'read',
            // Le Pod n'accepte qu'un lot de 3 appels au plus par message : le modèle doit le savoir.
            description: `Tools of "${sv.name}"${sv.note ? ` (${sv.note.slice(0, 120)})` : ''} on the user's PC. Only ONE batch of at most 3 calls per user message: plan them together, then answer with what you got (no second round).${confirm ? ' The user approves each call on their PC; do not ask first.' : ''}${tools.some(t => t.name === 'browser_navigate') ? ' browser_navigate already returns the page text.' : ''} "tool": ${tools.map(t => t.name).join(', ')}`.slice(0, 500),
            parameters: { type: 'object', additionalProperties: false, required: ['tool'], properties: {
              tool: { type: 'string', enum: tools.map(t => t.name), description: `Tool to call. ${list}` },
              arguments_json: { type: 'string', maxLength: 8000, description: 'JSON object with the tool arguments, e.g. {"query":"…"}.' },
            } },
            result_schema: { type: 'object', additionalProperties: false, properties: { result: { type: 'string' }, message: { type: 'string' } } },
          },
        });
      }
    }
    return out;
  }
}
