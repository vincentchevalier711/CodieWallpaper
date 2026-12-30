// Gathers the French texts of the interface (HTML pages and scripts) into
// src/locales/_source.json: the list of sentences to translate.
//   node scripts/i18n-extract.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const files = dir => fs.readdirSync(path.join(root, dir)).map(f => path.join(root, dir, f));
const keys = new Set();
const add = s => {
  const k = String(s).replace(/\\n/g, '\n').replace(/\\'/g, "'").trim();
  if (k && /\p{L}/u.test(k) && k.length < 900) keys.add(k);
};

// Text that looks like interface text (and not like code).
function looksLikeText(s) {
  if (!/\p{L}/u.test(s)) return false;
  if (!/[A-Za-zÀ-ÿ]/.test(s)) return false;                      // MMD bone names (センター…)
  if (/[\u3040-\u30ff\u4e00-\u9fff]/.test(s) && !/\s/.test(s)) return false;   // 右肩P…
  if (/^[\w-]+:[\w:-]+$/.test(s)) return false;                // IPC channels, ids
  if (/^[.#/[]|^https?:|\.(m?js|css|html|json|png|jpe?g|vrm)$|=>|^--|^\w+\(|[{}]\s*$/.test(s) && !/\{\w+\}/.test(s)) return false;
  if (/#(include|pragma)\b|\buniform \w|\[data-|^cover blank$/.test(s)) return false;   // shaders, selectors, class names
  if (/^[a-z0-9_-]+$/.test(s)) return false;                      // lowercase identifiers
  if (/^[A-Z0-9_]+$/.test(s)) return false;                       // constants
  if (/^[A-Z][a-z]+[A-Z]\w*$/.test(s)) return false;              // camelCase
  if (/^(Idle|Thinking|Talking|Recording|Working|Error|Offline|SUCCESS|FAILED|Thumb|Index|Middle|Ring|Little|Left|Right|Shoulder|Toes|Foot|Enter|Escape)$/.test(s)) return false;
  return /\s|[^\x00-\x7f]/u.test(s) || /^[A-ZÉÀ][a-zà-ÿ]+(-[a-zà-ÿ]+)*$/.test(s);
}

// Pages
for (const f of [...files('src/renderer'), ...files('src/studio')].filter(f => f.endsWith('.html'))) {
  const html = fs.readFileSync(f, 'utf8').replace(/<script[\s\S]*?<\/script>/g, '').replace(/<style[\s\S]*?<\/style>/g, '');
  for (const m of html.matchAll(/>([^<>]+)</g)) {
    const txt = m[1].replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
    if (txt && /\p{L}/u.test(txt)) add(txt);
  }
  for (const m of html.matchAll(/\s(?:title|placeholder|aria-label)="([^"]+)"/g)) add(m[1]);
  const title = /<title>([^<]+)<\/title>/.exec(html);
  if (title) add(title[1]);
}

// Scripts: arguments of t()/tn() and single-quoted strings that look like text.
const scripts = [...files('src/renderer'), ...files('src/main'), ...files('src/shared'), ...files('src/studio'), path.join(root, 'scripts', 'make-example-scene.mjs')].filter(f => /\.m?js$/.test(f) && !/(i18n|desktop|mcp-server|standalone|emotions|desktop-watch)\.mjs$/.test(f)); // emotions: keywords in every language; desktop-watch: log only
for (const f of scripts) {
  const code = fs.readFileSync(f, 'utf8').split('\n').filter(l => !/^\s*\/\//.test(l) && !/console\.(log|error|warn)|this\.log\(|log\(`/.test(l)).join('\n');
  for (const m of code.matchAll(/'((?:[^'\\\n]|\\.)*)'/g)) {
    const v = m[1].trim();
    // HTML fragment: the text between the tags is kept.
    if (/<\w[^>]*>/.test(v)) { for (const x of v.split(/<[^>]+>/)) if (looksLikeText(x.trim())) add(x); continue; }
    if (looksLikeText(v)) add(v);
  }
  // Same thing in `…<tag>…</tag>…` templates without variables.
  for (const m of code.matchAll(/`([^`$]*<\w[^`$]*)`/g)) for (const x of m[1].split(/<[^>]+>/)) if (looksLikeText(x.trim())) add(x);
  // Concatenated multi-line strings ('…' + '…'): the default instructions.
  for (const m of code.matchAll(/=\s*((?:'(?:[^'\\\n]|\\.)*'\s*\+\s*)+'(?:[^'\\\n]|\\.)*')/g)) {
    add(m[1].split(/'\s*\+\s*'/).map(x => x.replace(/^'|'$/g, '')).join(''));
  }
}

// Packs shipped with the app: their texts are translated when the pack is used.
// The pack names (Young Lady, Glamour, Handsome) stay as they are.
for (const dir of files('src/packs')) {
  const pack = JSON.parse(fs.readFileSync(path.join(dir, 'pack.json'), 'utf8'));
  add(pack.description);
  for (const a of pack.animations) { add(a.label); add(a.group); }
  for (const n of pack.alive?.nodes ?? []) if (n.name) add(n.name);
}

// Displayed texts that the rules above miss (lowercase words, skipped files, errors shown as is).
[
  'erreur', 'aucun', 'ce fichier ne contient pas de scene.json',
  'partage refusé : choisis de nouveau la fenêtre dans les réglages',
  'Progman introuvable : Explorer ne tourne pas ?', 'SetParent a échoué',
].forEach(add);

const out = [...keys].sort((a, b) => a.localeCompare(b, 'fr'));
fs.mkdirSync(path.join(root, 'src/locales'), { recursive: true });
fs.writeFileSync(path.join(root, 'src/locales/_source.json'), JSON.stringify(out, null, 2));
console.log(`${out.length} phrases`);
