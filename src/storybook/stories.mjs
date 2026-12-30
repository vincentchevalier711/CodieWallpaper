// Storybook stories: a real page of the application + a fictional state.
// No real data: demo Pod (Lilya), invented settings and figures.

const DEMO_SCREENS = [{ id: 1, main: true, label: 'Écran 1', scene: 'demo-scene' }, { id: 2, main: false, label: 'Écran 2', scene: 'demo-2' }];

export const BASE_SETTINGS = {
  model: { slot: 1, cloth: 1, character: 'Lilya', outfit: 'Lilya', vrm: 'C:\\demo\\Lilya.vrm', filename: 'Lilya.vrm' },
  followPod: true, displayId: null, startAtLogin: true, offsetX: 0.25, offsetY: 0, zoom: 1, rotationY: 0, lookAtCursor: true, turnHead: true, gazeDistance: 0.5,
  background: { type: 'wallpaper', value: null }, fps: 30, animLiveliness: 1, animGreet: true,
  speech: 'client', scene: null, language: 'auto', voiceVolume: 1, welcomeDone: true,
  performance: { enabled: true, fullscreen: true, covered: true, gpu: true, gpuThreshold: 75, apps: [{ exe: 'ollama.exe', when: 'gpu' }, { exe: 'blender.exe', when: 'running' }], locked: true, battery: false, action: 'pause' },
  obsCharacter: { enabled: false, x: 0, y: 0, zoom: 1, rotation: 0, voice: false, fps: 60 },
  // Example data of the preview pages (fictional).
  voiceInput: { enabled: true, device: 'default', mode: 'ptt', hotkey: 'Ctrl+Alt+Espace', wakeName: 'Lilya', silenceMs: 800, muteWhileSpeaking: true, interrupt: 'cancel', streamSafe: true, retention: 'full' },
  companion: {
    mode: 'private', enabled: true, listenOnly: false,
    awareness: { enabled: true, foregroundOnly: true, podTool: true, followUp: true, goal: 'advice', auto: true, quiet: 60 },
    profiles: [
      { exe: 'eldenring.exe', name: 'Elden Ring', genre: 'rpg', mode: 'private', persona: 'Une chevalière qui me guide dans l’Entre-terre et me prévient des embuscades.', launch: ['Fextralife (navigateur)', 'Discord'], running: true },
      { exe: 'FarmingSimulator2025.exe', name: 'Farming Simulator 25', genre: 'sim', mode: 'stream', persona: '', launch: ['OBS Studio', 'Streamer.bot'], running: false },
      { exe: 'VALORANT.exe', name: 'Valorant', genre: 'shooter', mode: 'stream', persona: 'Coach tactique, phrases très courtes pendant les manches.', launch: [], running: false, enabled: false },
    ],
  },
  promptStudio: {
    private: { on: true, tone: 'taquine', text: 'Tutoie-moi, encourage-moi quand je meurs, et ne me spoile jamais l’histoire.' },
    stream: { on: true, tone: 'animatrice', text: 'Salue les nouveaux viewers par leur pseudo, reste courte, pas plus d’une blague par réponse.' },
    game: { on: false, tone: 'coach', text: '' },
  },
  chatRules: { mode: 'addressed', trigger: 'Lilya', cooldown: 15, replyAs: 'voice', streamerFirst: true, interject: true, interjectPct: 10, publicReplies: false },
  platforms: { kick: { enabled: true, connected: false }, youtube: { enabled: false }, tiktok: { enabled: false }, streamerbot: { enabled: true, connected: true, host: '127.0.0.1', port: 8080 }, twitchBot: { connected: false } },
  integrations: {
    mcp: [
      { name: 'ComfyUI', kind: 'stdio', command: 'comfyui-mcp --port 8188', state: 'online', open: true, note: 'Génère des images sur ce PC (Qwen-Image).', tools: [
        { name: 'generate_image', description: 'Créer une image à partir d’une description', risk: 'reversible', perm: 'allow' },
        { name: 'list_workflows', description: 'Lister les workflows disponibles', risk: 'read', perm: 'allow' },
        { name: 'delete_output', description: 'Supprimer une image générée', risk: 'consequential', perm: 'hidden' },
      ] },
      { name: 'Mails', kind: 'stdio', command: 'mail-hub-mcp', state: 'online', tools: [
        { name: 'search_mail', description: 'Chercher dans tes mails', risk: 'read', perm: 'ask' },
        { name: 'send_mail', description: 'Envoyer un mail', risk: 'consequential', perm: 'hidden' },
      ] },
      { name: 'Jira', kind: 'http', url: 'https://mcp.atlassian.com/v1/mcp', state: 'off', tools: [
        { name: 'search_issues', description: 'Chercher des tickets', risk: 'read', perm: 'allow' },
        { name: 'create_issue', description: 'Créer un ticket', risk: 'consequential', perm: 'ask' },
      ] },
    ],
    agents: { enabled: false, kind: 'claude', folders: ['D:\\Projets\\mon-jeu'], confirm: 'always' },
  },
  otherToolSlots: 2,
  liveMix: { balance: 40, order: ['events', 'named', 'gameHighlights', 'gameComments', 'chat'], queueMax: 20, quietIntense: true, annoyed: true, threshold: 3, window: 120, style: 'teasing', phrases: '', liveOnly: true },
  emotions: { enabled: true, detect: 'keywords', intensity: 'normal', cooldown: 10, reactUser: true, reactEvents: true, map: { tired: { on: false, face: 'relaxed' }, laugh: { on: true, face: 'happy' } } },
  screenShare: {
    watchScreen: true, sourceId: 'screen:1', interval: 25, sensitivity: 8, keepHistory: false, prompt: '',
    twitch: { enabled: false, channel: '', cooldown: 20, batch: 3, minRole: 'all', onlyMentions: false, ignoreCommands: true, ignoreUsers: 'nightbot, streamelements', blockWords: '', userCooldown: 60, attachScreen: true, events: true, nicknames: '', prompt: '' },
    overlay: { enabled: false, port: 7827 },
  },
};

const PAIRED = { paired: true, host: '192.168.1.42', name: 'Pod du salon', deviceId: 'demo-1', count: 2 };
const PODS = [
  { deviceId: 'demo-1', host: '192.168.1.42', port: 8081, label: 'Pod du salon', active: true },
  { deviceId: 'demo-2', host: '192.168.1.57', port: 8081, label: 'Pod du bureau', active: false },
];
const PERF_ACTIVE = { paused: false, reason: null, detail: null, action: 'pause', gpu: { available: true, error: null, load: 12, top: [{ exe: 'chrome.exe', value: 6 }, { exe: 'obs64.exe', value: 4 }], resume: 50 } };
const PERF_GPU = { paused: true, reason: 'appGpu', detail: 'python.exe', action: 'pause', gpu: { available: true, error: null, load: 91, top: [{ exe: 'python.exe', value: 88 }, { exe: 'chrome.exe', value: 3 }], resume: 50 } };
const SHARE_OFF = { enabled: false, watchScreen: true, twitch: { state: 'off' } };
const SHARE_LIVE = { enabled: true, state: 'watching', watchScreen: true, pending: 2, twitch: { state: 'connected', channel: 'ma_chaine' } };

const settingsPage = (page, extra = {}) => ({ page: 'control.html', query: { page }, ...extra });

const previewPage = (page, extra = {}) => ({ page: 'control.html', query: { page, preview: '1' }, ...extra });

const FOOL = { width: 1180, height: 820 };
export const STORIES = [
  { id: 'preview-accueil', group: 'Aperçu : nouvelles pages', title: 'Tableau de bord', ...previewPage('accueil') },
  { id: 'preview-accueil-stream', group: 'Aperçu : nouvelles pages', title: 'Tableau de bord : en live', ...previewPage('accueil'), share: { enabled: true, state: 'watching', watchScreen: true, twitch: { state: 'connected', channel: 'ma_chaine' } }, settings: { companion: { mode: 'stream' } } },
  { id: 'preview-animations', group: 'Aperçu : nouvelles pages', title: 'Animations : visage des émotions', ...previewPage('animations'), scrollTo: '#emoTable' },
  { id: 'preview-chat-mic', group: 'Aperçu : nouvelles pages', title: 'Discussion : micro (maintenir pour parler)', page: 'chat.html', query: { preview: '1' }, size: { width: 460, height: 760 } },
  { id: 'preview-chat-mic-menu', group: 'Aperçu : nouvelles pages', title: 'Discussion : choix du mode du micro', page: 'chat.html', query: { preview: '1', mic: 'menu' }, size: { width: 460, height: 760 }, wait: 2800 },
  { id: 'preview-chat-mic-listening', group: 'Aperçu : nouvelles pages', title: 'Discussion : en train d’écouter', page: 'chat.html', query: { preview: '1', mic: 'listening' }, size: { width: 460, height: 760 }, wait: 2800 },
  { id: 'preview-chat-mic-sent', group: 'Aperçu : nouvelles pages', title: 'Discussion : message vocal envoyé', page: 'chat.html', query: { preview: '1', mic: 'sent' }, size: { width: 460, height: 760 }, wait: 6000 },
  { id: 'chat-offline', group: 'Aperçu : nouvelles pages', title: 'Discussion : conversation hors mémoire (jeu)', page: 'chat.html', size: { width: 460, height: 760 }, wait: 3000, memory: { mode: 'off', reason: 'game', game: 'Cristal Quest' } },
  { id: 'preview-jeu-memoire', group: 'Aperçu : nouvelles pages', title: 'Compagnon de jeu : mémoire de la conversation', ...previewPage('jeu'), scrollTo: '#gaRemember', wait: 2600 },
  { id: 'chat-tool-confirm', group: 'Aperçu : nouvelles pages', title: 'Discussion : autoriser un outil (navigateur)', page: 'chat.html', query: { preview: '1', confirm: '1' }, size: { width: 460, height: 760 }, wait: 4000 },
  { id: 'preview-chat-mic-wake', group: 'Aperçu : nouvelles pages', title: 'Discussion : nom d’appel', page: 'chat.html', query: { preview: '1' }, size: { width: 460, height: 760 }, settings: { voiceInput: { mode: 'wake' } } },
  { id: 'preview-live', group: 'Aperçu : nouvelles pages', title: 'Streaming : live gaming et interruptions', ...previewPage('streaming'), scrollTo: '#liveMix', wait: 2600, settings: { companion: { mode: 'live' } } },
  { id: 'preview-live-annoyed', group: 'Aperçu : nouvelles pages', title: 'Streaming : interruptions et mauvaise humeur', ...previewPage('streaming'), scrollTo: '#lmInterrupt', wait: 2600, settings: { liveMix: { style: 'dramatic' } } },
  { id: 'preview-events', group: 'Aperçu : nouvelles pages', title: 'Streaming : remerciements (subs, dons, raids)', ...previewPage('streaming'), scrollTo: '#streamEvents', wait: 2600 },
  { id: 'preview-accueil-live', group: 'Aperçu : nouvelles pages', title: 'Tableau de bord : mode live gaming', ...previewPage('accueil'), settings: { companion: { mode: 'live' } }, share: { enabled: true, state: 'watching', watchScreen: true, twitch: { state: 'connected', channel: 'ma_chaine' } } },
  { id: 'preview-lights', group: 'Aperçu : nouvelles pages', title: 'Lumières : éditeur (Noël)', page: 'lights.html', query: { pause: '2500' }, size: { width: 1180, height: 820 }, wait: 2400 },
  { id: 'preview-lights-paint', group: 'Aperçu : nouvelles pages', title: 'Lumières : images peintes', page: 'lights.html', query: { paint: '1', pause: '1200' }, size: { width: 1180, height: 820 }, wait: 2400 },
  { id: 'preview-pod-ai', group: 'Aperçu : nouvelles pages', title: 'Pod : intelligence et à propos de toi', ...previewPage('pod'), scrollTo: '#aiProfiles', wait: 2600 },
  { id: 'preview-pod-proactive', group: 'Aperçu : nouvelles pages', title: 'Pod : proactivité et alarmes', ...previewPage('pod'), scrollTo: '#proTriggers', wait: 2600 },
  { id: 'preview-pod-lights', group: 'Aperçu : nouvelles pages', title: 'Pod : lumières', ...previewPage('pod'), scrollTo: '#lightProjects', wait: 2600 },
  { id: 'preview-accueil-memoire', group: 'Aperçu : nouvelles pages', title: 'Tableau de bord : ce qu’elle a retenu', ...previewPage('accueil'), scrollTo: '#dashMemories', wait: 2600 },
  { id: 'preview-micro', group: 'Aperçu : nouvelles pages', title: 'Micro : maintenir pour parler', ...previewPage('micro') },
  { id: 'preview-micro-wake', group: 'Aperçu : nouvelles pages', title: 'Micro : nom d’appel', ...previewPage('micro'), settings: { voiceInput: { mode: 'wake' } } },
  { id: 'preview-accueil-pause', group: 'Aperçu : nouvelles pages', title: 'Tableau de bord : commentaires en pause', ...previewPage('accueil'), settings: { companion: { mode: 'private', paused: true } } },
  { id: 'preview-jeu', group: 'Aperçu : nouvelles pages', title: 'Compagnon de jeu', ...previewPage('jeu') },
  { id: 'preview-prompt', group: 'Aperçu : nouvelles pages', title: 'Prompt Studio', ...previewPage('prompt') },
  { id: 'preview-streaming', group: 'Aperçu : nouvelles pages', title: 'Streaming : plateformes et règles', ...previewPage('streaming'), settings: { screenShare: { twitch: { enabled: true, channel: 'ma_chaine' } } } },
  { id: 'preview-integrations', group: 'Aperçu : nouvelles pages', title: 'Intégrations : MCP et agents', ...previewPage('integrations') },

  { id: 'settings-connexion', group: 'Réglages', title: 'Connexion : deux Pods', ...settingsPage('connexion') },
  { id: 'settings-connexion-none', group: 'Réglages', title: 'Connexion : aucun Pod', ...settingsPage('connexion'), device: { paired: false, count: 0 }, pods: [] },
  { id: 'settings-personnage', group: 'Réglages', title: 'Personnage', ...settingsPage('personnage') },
  { id: 'settings-wallpaper', group: 'Réglages', title: 'Fond d’écran', ...settingsPage('wallpaper') },
  { id: 'settings-wallpaper-screens', group: 'Réglages', title: 'Fond d’écran : une scène par écran', ...settingsPage('wallpaper'), size: { width: 980, height: 1160 }, settings: { scene: 'demo-scene', screens: { mode: 'different', character: 'alternate', every: 90, scenes: {} } }, screens: DEMO_SCREENS },
  { id: 'settings-wallpaper-scene', group: 'Réglages', title: 'Fond d’écran : scène active', ...settingsPage('wallpaper'), settings: { scene: 'demo-scene' } },
  { id: 'settings-animations', group: 'Réglages', title: 'Animations', ...settingsPage('animations') },
  { id: 'settings-animations-own', group: 'Réglages', title: 'Animations : pack en place, diagramme personnel mis de côté', ...settingsPage('animations'), alive: { kind: 'pack', pack: 'Glamour', backup: Date.UTC(2026, 11, 29, 18) } },
  { id: 'settings-animations-pack', group: 'Réglages', title: 'Animations : choisir un pack', ...settingsPage('animations'), alive: { kind: 'own', pack: null, backup: null }, actions: [['click', '.pack-card:nth-child(2)']], wait: 2200 },
  { id: 'settings-animations-update', group: 'Réglages', title: 'Animations : nouvelle version d’un pack', ...settingsPage('animations'), alive: { kind: 'pack', pack: 'Glamour', backup: null }, packUpdate: 'Glamour', actions: [['click', '.pack-card:nth-child(2)']], wait: 2200 },
  { id: 'settings-animations-update-list', group: 'Réglages', title: 'Animations : pack à mettre à jour dans la liste', ...settingsPage('animations'), alive: { kind: 'pack', pack: 'Glamour', backup: null }, packUpdate: 'Glamour', wait: 1800 },
  { id: 'settings-animations-export', group: 'Réglages', title: 'Animations : exporter son pack', ...settingsPage('animations'), actions: [['click', '#packExport'], ['type', '#expName', 'Mes soirées'], ['type', '#expScope', 'all']], wait: 2600 },
  { id: 'settings-animations-emo', group: 'Réglages', title: 'Animations : visage des émotions', ...settingsPage('animations'), scrollTo: '#emoTable', wait: 2600 },
  { id: 'settings-animations-library', group: 'Réglages', title: 'Animations : bibliothèque (placées ou non)', ...settingsPage('animations'), scrollTo: '#library', wait: 2600 },
  { id: 'settings-streaming-mix', group: 'Réglages', title: 'Streaming : live gaming', ...settingsPage('streaming'), scrollTo: '#liveMix', wait: 2600 },
  { id: 'settings-streaming-interrupt', group: 'Réglages', title: 'Streaming : quand tu lui coupes la parole', ...settingsPage('streaming'), scrollTo: '#lmInterrupt', wait: 2600, settings: { voiceInput: { enabled: true, interrupt: 'cancel', eventsWait: true } } },
  { id: 'settings-streaming-events', group: 'Réglages', title: 'Streaming : remerciements', ...settingsPage('streaming'), scrollTo: '#streamEvents', wait: 2600 },
  { id: 'settings-micro', group: 'Réglages', title: 'Micro', ...settingsPage('micro') },
  { id: 'settings-micro-resume', group: 'Réglages', title: 'Micro : reprise de phrase', ...settingsPage('micro'), scrollTo: '#micResume', wait: 2600, settings: { voiceInput: { enabled: true, mode: 'handsfree', resumeMerge: true } } },
  { id: 'settings-voix', group: 'Réglages', title: 'Voix', ...settingsPage('voix') },
  { id: 'settings-streaming', group: 'Réglages', title: 'Streaming : arrêté', ...settingsPage('streaming') },
  { id: 'settings-streaming-live', group: 'Réglages', title: 'Streaming : en direct, Twitch et OBS', ...settingsPage('streaming'), share: SHARE_LIVE,
    settings: { screenShare: { ...BASE_SETTINGS.screenShare, twitch: { ...BASE_SETTINGS.screenShare.twitch, enabled: true, channel: 'ma_chaine' }, overlay: { enabled: true, port: 7827 } }, obsCharacter: { ...BASE_SETTINGS.obsCharacter, enabled: true } },
    events: [['twitch:message', { login: 'alice', user: 'Alice', text: 'Coucou Lilya !', kept: true, color: '#ff7eb6' }], ['twitch:message', { login: 'bot', user: 'Nightbot', text: '!discord', kept: false }]] },
  { id: 'settings-performances', group: 'Réglages', title: 'Performances : active', ...settingsPage('performances') },
  { id: 'settings-performances-gpu', group: 'Réglages', title: 'Performances : pause (GPU)', ...settingsPage('performances'), perf: PERF_GPU },
  { id: 'settings-integrations', group: 'Réglages', title: 'Intégrations', ...settingsPage('integrations') },
  { id: 'settings-integrations-paste', group: 'Réglages', title: 'Intégrations : coller une configuration', ...settingsPage('integrations'), scrollTo: '#mcpServers', wait: 2800,
    actions: [['click', '#mcpPaste'], ['input', '#mcpServers textarea', '{\n  "mcpServers": {\n    "comfyui": { "command": "uvx", "args": ["comfyui-mcp"], "env": { "COMFY_URL": "http://127.0.0.1:8188" } }\n  }\n}']] },
  { id: 'settings-integrations-test', group: 'Réglages', title: 'Intégrations : test avant l’enregistrement', ...settingsPage('integrations'), scrollTo: '#mcpServers .test-result', wait: 3600,
    actions: [['click', '#mcpPaste'], ['input', '#mcpServers textarea', '{"mcpServers":{"comfyui":{"command":"uvx","args":["comfyui-mcp"],"env":{"COMFY_URL":"http://127.0.0.1:8188"}}}}'], ['click', '#mcpServers .game-form .row button:last-child'], ['click', '#mcpServers .game-form .row button:nth-last-child(1)']] },
  { id: 'settings-integrations-suggest', group: 'Réglages', title: 'Intégrations : suggestions (navigateur, Atlassian)', ...settingsPage('integrations'), scrollTo: '#mcpSuggest', wait: 2600 },
  { id: 'settings-integrations-old', group: 'Réglages', title: 'Intégrations : Pod trop ancien', ...settingsPage('integrations'), api: { '/tool-integrations': { error: 'Capability required', code: 'CAPABILITY_REQUIRED' } } },
  { id: 'settings-accueil', group: 'Réglages', title: 'Tableau de bord', ...settingsPage('accueil'), wait: 2600 },
  { id: 'settings-prompt', group: 'Réglages', title: 'Prompt Studio', ...settingsPage('prompt') },
  { id: 'settings-pod', group: 'Réglages', title: 'Pod', ...settingsPage('pod'), wait: 2600 },
  { id: 'settings-pod-ai', group: 'Réglages', title: 'Pod : intelligence', ...settingsPage('pod'), scrollTo: '#aiProfiles', wait: 2800 },
  { id: 'settings-pod-proactive', group: 'Réglages', title: 'Pod : proactivité et alarmes', ...settingsPage('pod'), scrollTo: '#proOn', wait: 2800 },
  { id: 'settings-pod-lights', group: 'Réglages', title: 'Pod : lumières', ...settingsPage('pod'), scrollTo: '#lightsOn', wait: 2800 },
  { id: 'settings-pod-offline', group: 'Réglages', title: 'Pod : injoignable', ...settingsPage('pod'), api: { '*': { error: 'connect ETIMEDOUT 192.168.1.42:8081' } } },
  { id: 'settings-general', group: 'Réglages', title: 'Général', ...settingsPage('general') },
  { id: 'settings-general-maj', group: 'Réglages', title: 'Général : mise à jour prête', ...settingsPage('general', { updates: { supported: true, state: 'ready', version: '2.2.0', error: null, lastCheck: 0 } }) },
  { id: 'chat', group: 'Discussion', title: 'Conversation', page: 'chat.html', size: { width: 460, height: 760 } },
  { id: 'chat-live', group: 'Discussion', title: 'Mode streaming en direct', page: 'chat.html', size: { width: 460, height: 760 }, share: SHARE_LIVE },
  { id: 'fool', group: 'Jeu du Fou', title: 'Début de partie', page: 'fool.html', query: { seed: '12' }, size: FOOL },
  { id: 'fool-placing', group: 'Jeu du Fou', title: 'Poser ses cartes (round 3)', page: 'fool.html', query: { seed: '12', until: 'placing' }, size: FOOL },
  { id: 'fool-score', group: 'Jeu du Fou', title: 'Fin de manche, réaction du personnage', page: 'fool.html', query: { seed: '12', until: 'score' }, size: FOOL, events: [['fool:say', { text: 'Hé ! Tu as gardé ce full jusqu’au dernier round, c’est très sournois.' }]] },
  { id: 'fool-perk', group: 'Jeu du Fou', title: 'Choix d’une faculté', page: 'fool.html', query: { seed: '12', until: 'perk' }, size: FOOL },
  { id: 'fool-effects', group: 'Jeu du Fou', title: 'Cartes piégées, attaques et soins', page: 'fool.html', query: { seed: '12', until: 'placing', perks: 'heartHit,balm,spadeHit', foe: 'diamond,faces' }, size: FOOL, wait: 4200,
    actions: [['click', '.card.pending'], ['click', '[data-key="H13"]'], ['click', '.group.can .side.mine'], ['click', '[data-key="D8"]'], ['click', '.group.can .side.mine']] },
  { id: 'fool-joker', group: 'Jeu du Fou', title: 'Joker en main et posé', page: 'fool.html', query: { seed: '12', until: 'placing', joker: '1', foe: 'diamond' }, size: FOOL, wait: 3600,
    actions: [['click', '.card.pending'], ['click', '[data-key="J1"]'], ['click', '.group.can .side.mine']] },
  { id: 'fool-aids', group: 'Jeu du Fou', title: 'Aides : carte copiée, universelle et ±1', page: 'fool.html', query: { seed: '12', until: 'placing' }, size: FOOL, wait: 4600,
    actions: [['click', '#hand [data-key="H14"]'], ['click', '[data-key="aid-copy"]'], ['click', '[data-key="aid-suit"]']] },
  { id: 'fool-perk-rare', group: 'Jeu du Fou', title: 'Faculté rare', page: 'fool.html', query: { seed: '12', until: 'perk', offers: 'spade,joker,rest' }, size: FOOL },
  { id: 'fool-perk-once', group: 'Jeu du Fou', title: 'Faculté d’une seule manche, facultés cumulées', page: 'fool.html', query: { seed: '12', until: 'perk', perks: 'spade,spade,red,balm,sevens,quick', offers: 'double,spade,potion' }, size: FOOL },
  { id: 'fool-sabotage', group: 'Jeu du Fou', title: 'Main leste', page: 'fool.html', query: { seed: '12', until: 'sabotage' }, size: FOOL },
  { id: 'fool-over', group: 'Jeu du Fou', title: 'Fin de partie', page: 'fool.html', query: { seed: '12', until: 'over' }, size: FOOL },
  { id: 'fool-rules', group: 'Jeu du Fou', title: 'Règles (petite fenêtre)', page: 'fool.html', query: { seed: '12', until: 'rules' }, size: { width: 960, height: 720 } },
  { id: 'fool-small', group: 'Jeu du Fou', title: 'Petite fenêtre', page: 'fool.html', query: { seed: '5', until: 'placing' }, size: { width: 960, height: 720 } },
  { id: 'settings-fool', group: 'Réglages', title: 'Jeu du Fou', ...settingsPage('jeu'), scrollTo: '#foolSection', wait: 2600 },
  { id: 'welcome', group: 'Accueil', title: 'Premier démarrage', page: 'welcome.html', size: { width: 760, height: 620 }, settings: { welcomeDone: false } },
  { id: 'whats-new', group: 'Accueil', title: 'Quoi de neuf, après une mise à jour', page: 'whats-new.html', size: { width: 720, height: 780 } },
  { id: 'scene-editor-pose', group: 'Scènes', title: 'Éditeur : lecture d’une pose', page: 'scene-editor.html', query: { id: 'demo-scene' }, size: { width: 1280, height: 900 }, settings: { scene: 'demo-scene' }, actions: [['click', 'button[data-tab="character"]']], wait: 2500,
    scene: { name: 'Coucher de soleil', character: { cycle: 'sequence', spots: [{ id: 'a', name: 'Victoire', pose: { type: 'builtin', id: 'wave', playback: 'once' } }, { id: 'b', name: 'Repos', pose: { type: 'idle' } }] } } },
  { id: 'scene-editor-screens', group: 'Scènes', title: 'Éditeur : une scène par écran', page: 'scene-editor.html', query: { id: 'demo-scene' }, size: { width: 1280, height: 900 }, settings: { scene: 'demo-scene', screens: { mode: 'different' } }, screens: DEMO_SCREENS, wait: 2500,
    scene: { name: 'Coucher de soleil', character: { spots: [{ id: 'a', name: 'Fenêtre', pose: { type: 'idle' } }] } } },
  { id: 'scene-editor-gaze', group: 'Scènes', title: 'Éditeur : regard sur un point fixe', page: 'scene-editor.html', query: { id: 'demo-scene' }, size: { width: 1280, height: 900 }, settings: { scene: 'demo-scene' }, actions: [['click', 'button[data-tab="character"]']], wait: 2500,
    scene: { name: 'Coucher de soleil', character: { spots: [{ id: 'a', name: 'Fenêtre', pose: { type: 'idle' }, lookAtCursor: false, gaze: 'point', gazePoint: { x: 0.2, y: 0.3 } }] } } },
  { id: 'character', group: 'Personnage', title: 'Fiche du personnage', page: 'character.html', size: { width: 980, height: 760 } },
  { id: 'components', group: 'Composants', title: 'Galerie', page: '../storybook/components.html' },
];

export const DEFAULTS = { device: PAIRED, pods: PODS, perf: PERF_ACTIVE, share: SHARE_OFF, size: { width: 980, height: 760 } };
