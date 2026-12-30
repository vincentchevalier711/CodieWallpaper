// Translates the sentences of src/locales/_source.json with a local model (Ollama).
// Only translates what is missing: running it again completes the new sentences.
//   node scripts/i18n-translate.mjs [en ja zh-CN es it de pt ko] [--model qwen3.6:latest] [--redo]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args.splice(i, 2)[1] : d; };
const MODEL = opt('--model', 'qwen3.6:latest');
const OLLAMA = opt('--host', 'http://127.0.0.1:11434');
const redo = args.includes('--redo') ? (args.splice(args.indexOf('--redo'), 1), true) : false;
const langs = args.length ? args : ['en', 'ja', 'zh-CN', 'es', 'it', 'de', 'pt', 'ko'];

const NAMES = { en: 'English', ja: 'Japanese', 'zh-CN': 'Simplified Chinese', es: 'Spanish', it: 'Italian', de: 'German', pt: 'Brazilian Portuguese', ko: 'Korean' };
const STYLE = {
  en: 'Friendly, concise app English (address the user as "you").',
  ja: 'Natural Japanese app UI wording: short noun phrases for labels and buttons, plain polite form for sentences. Use full-width Japanese punctuation where natural.',
  'zh-CN': 'Natural Simplified Chinese app UI wording, concise. Use Chinese punctuation where natural.',
  es: 'Neutral Latin-American friendly Spanish, addressing the user with "tú".',
  it: 'Natural Italian app UI wording, addressing the user with "tu".',
  de: 'Natural German app UI wording, addressing the user with "du".',
  pt: 'Natural Brazilian Portuguese app UI wording, addressing the user with "você".',
  ko: 'Natural Korean app UI wording, concise, polite form for the user.',
};
// "Mode Vivant" as already written in the interface of each language.
const ALIVE = { en: 'Alive mode', ja: 'ライブモード', 'zh-CN': '生动模式', es: 'modo Vivo', it: 'modalità Vivo', de: 'Lebendig-Modus', pt: 'modo Vivo', ko: '생동 모드' };
const glossary = lang => `Glossary (French → meaning): "Pod" = the user's CODE27 device, never translate; "Codie" = brand, never translate;
"appairer/appairé" = pair/paired (Bluetooth-like pairing); "fond d’écran" = desktop wallpaper; "personnage" = the AI character;
"tenue" = outfit; "scène / mise en scène" = wallpaper scene (staging); "calque" = layer; "avant-plan / arrière-plan" = foreground / background;
"discussion" = chat window; "souvenir / mémoire" = the character's memories; "journal" = the character's diary; "pose" = body pose;
"position" = a place on screen where the character stands; "animation de repos" = idle animation; "modo" = Twitch moderator; "bits", "raid", "sub" are Twitch terms.
Card game "Le Jeu du Fou" (= "The Fool's Game", fou = jester): "partie" = game, "manche" = duel, "round" = round, "PV" = HP, "pioche/piocher" = draw,
"faculté" = ability, "pique" = the spades suit, "défausse" = discard pile; poker hands: "Carte haute" = High card, "Paire" = Pair, "Double paire" = Two pair,
"Brelan" = Three of a kind, "Suite" = Straight, "Flush" = Flush, "Full" = Full house, "Carré" = Four of a kind, "Quinte flush" = Straight flush.
"pack" = a set of animations to import; "mode Vivant" = "${ALIVE[lang]}" (always this exact term); "diagramme" = the diagram (graph) of that mode. Short infinitive phrases such as "Bâiller", "Croiser les bras" or "Main sur la hanche" are names of character animations: translate them as short names, without a subject.
Keep unchanged: Pod, Codie, CODE27, Twitch, OBS, VRM, Mixamo, CodieHub, Windows, Ctrl+Alt+C, file extensions (.vrma, .fbx, .zip, .codiescene), emojis and symbols (▶ ⏹ ✓ ● ⚙ 🔊 …).`;

// English is translated first: the other languages get it as a reference, because many labels are ambiguous on their own.
const enFile = path.join(root, 'src/locales/en.json');
const reference = () => (fs.existsSync(enFile) ? JSON.parse(fs.readFileSync(enFile, 'utf8')) : {});

const placeholders = s => (s.match(/\{\w+\}/g) ?? []).sort().join(',');

async function ask(items, lang) {
  const en = lang === 'en' ? {} : reference();
  const r = await fetch(`${OLLAMA}/api/chat`, {
    method: 'POST',
    body: JSON.stringify({
      model: MODEL, stream: false, think: false, format: 'json', keep_alive: '30m',
      options: { temperature: 0.2, num_ctx: 16384 },
      messages: [
        {
          role: 'system',
          content: `You translate the user interface of "Codie Wallpaper", a Windows desktop app that shows a 3D AI companion character as an animated wallpaper and lets the user chat with it through their "Pod" device. Translate each French string into ${NAMES[lang]}. ${STYLE[lang]}
${glossary(lang)}
Rules: keep every {placeholder} exactly as written (same name, braces included); keep line breaks (\\n), leading/trailing punctuation, ellipses (…) and quotes style appropriate to the language; translate labels as labels (no added words). Some strings are fragments of a longer sentence split around bold text: translate them as fragments.
The input is a JSON object {"items": [...]} with numbered strings. When a string is followed by [meaning in English: …], use it to understand the French and never copy that bracket. Answer ONLY with a JSON object {"translations": [...]} containing exactly one translation per input item, in the same order.`,
        },
        { role: 'user', content: JSON.stringify({ items: items.map((s, i) => `${i + 1}. ${s}${en[s] ? `  [meaning in English: ${en[s]}]` : ''}`) }, null, 1) },
      ],
    }),
  });
  if (!r.ok) throw new Error(`Ollama ${r.status}: ${await r.text()}`);
  const j = await r.json();
  const list = JSON.parse(j.message.content).translations;
  if (!Array.isArray(list) || list.length !== items.length) throw new Error(`réponse incomplète (${list?.length ?? 0}/${items.length})`);
  // The model sometimes copies the numbering: it is removed.
  return Object.fromEntries(items.map((k, i) => [k, String(list[i] ?? '').replace(/^\s*\d+[.)]\s*/, '').replace(/\s*\[meaning in English:.*\]\s*$/s, '')]));
}

const source = JSON.parse(fs.readFileSync(path.join(root, 'src/locales/_source.json'), 'utf8'));
for (const lang of langs) {
  const file = path.join(root, 'src/locales', `${lang}.json`);
  const dict = !redo && fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  const todo = source.filter(k => !dict[k]);
  console.log(`${lang} : ${todo.length} phrases à traduire`);
  const t0 = Date.now();
  const failed = [];
  for (let i = 0; i < todo.length; i += 30) {
    const batch = todo.slice(i, i + 30);
    let res = {};
    try { res = await ask(batch, lang); } catch (e) { console.log(`  lot ${i}: ${e.message}`); }
    for (const k of batch) {
      const v = typeof res[k] === 'string' ? res[k].trim() : '';
      if (v && placeholders(v) === placeholders(k)) dict[k] = v;
      else failed.push(k);
    }
    fs.writeFileSync(file, JSON.stringify(Object.fromEntries(source.filter(k => dict[k]).map(k => [k, dict[k]])), null, 2));
    process.stdout.write(`  ${Math.min(i + 30, todo.length)}/${todo.length}\r`);
  }
  // Second chance, one sentence at a time, for those that failed.
  for (const k of failed) {
    try {
      const v = (await ask([k], lang))[k];
      if (typeof v === 'string' && v.trim() && placeholders(v) === placeholders(k)) dict[k] = v.trim();
      else console.log(`  non traduite : ${k.slice(0, 70)}`);
    } catch (e) { console.log(`  erreur : ${k.slice(0, 50)} : ${e.message}`); }
  }
  fs.writeFileSync(file, JSON.stringify(Object.fromEntries(source.filter(k => dict[k]).map(k => [k, dict[k]])), null, 2));
  console.log(`${lang} : ${Object.keys(dict).length}/${source.length} en ${Math.round((Date.now() - t0) / 1000)} s`);
}
