// Secrets sur le disque. Depuis Electron 46, safeStorage n'est plus qu'asynchrone :
// il protège une clé, lue au démarrage, et le reste est chiffré avec elle (AES-256-GCM).
// Les secrets écrits par les versions précédentes sont lus au démarrage, sans être réécrits.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const PREFIX = 'k1:';
let key = null, locked = false;
const legacy = new Map(); // ancien chiffré (base64) -> texte clair

export const ready = () => !!key;
// La clé existe mais le système ne la rend pas : rien ne doit être enregistré en clair à sa place.
export const isLocked = () => locked;
export const LOCKED_MESSAGE = 'Les secrets de l’application sont illisibles : déverrouille le trousseau du système, puis relance Codie Wallpaper. Si le problème persiste, supprime le fichier vault.key du dossier des données ; il faudra réappairer le Pod et ressaisir tes clés.';
export function encrypt(text) {
  if (!key) throw new Error(locked ? LOCKED_MESSAGE : 'chiffrement indisponible');
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return PREFIX + Buffer.concat([iv, c.getAuthTag(), body]).toString('base64');
}
export function decrypt(sealed) {
  if (legacy.has(sealed)) return legacy.get(sealed);
  if (!key || !sealed.startsWith(PREFIX)) throw new Error('secret illisible');
  const b = Buffer.from(sealed.slice(PREFIX.length), 'base64');
  const d = crypto.createDecipheriv('aes-256-gcm', key, b.subarray(0, 12), { authTagLength: 16 });
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString('utf8');
}

// Chiffrés enregistrés par l'application dans son dossier.
function stored(dir) {
  const read = f => { try { return JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch { return null; } };
  const s = read('settings.json') ?? {}, pods = read('pods.json');
  const list = [read('device.json'), ...(Array.isArray(pods) ? pods : [])].map(d => d?.secretEnc);
  for (const k of ['mcpSecrets', 'mcpOAuth', 'platformSecrets']) list.push(...Object.values(s[k] ?? {}));
  try { // l'historique hors mémoire est un fichier binaire
    const f = fs.readFileSync(path.join(dir, 'offline-chat.bin'));
    list.push(f.toString('utf8', 0, 3) === PREFIX ? null : f.toString('base64'));
  } catch { /* aucun */ }
  return list.filter(v => typeof v === 'string' && !v.startsWith(PREFIX));
}

// store : safeStorage ; dir : dossier de l'application. À attendre avant de lire un secret.
export async function init(store, dir) {
  key = null;
  locked = false;
  legacy.clear();
  const file = path.join(dir, 'vault.key');
  if (!await store.isAsyncEncryptionAvailable()) { locked = fs.existsSync(file); return false; }
  for (const v of stored(dir)) {
    try { legacy.set(v, (await store.decryptStringAsync(Buffer.from(v, 'base64'))).result); } catch { /* illisible : laissé tel quel */ }
  }
  let saved = null;
  try { saved = fs.readFileSync(file); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  if (saved) {
    // Trousseau verrouillé ou clé illisible : ne jamais la remplacer, les secrets seraient perdus.
    try { key = Buffer.from((await store.decryptStringAsync(saved)).result, 'base64'); } catch { locked = true; return false; }
  } else {
    const fresh = crypto.randomBytes(32);
    const sealed = await store.encryptStringAsync(fresh.toString('base64'));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file, sealed, { mode: 0o600 });
    key = fresh;
  }
  return true;
}
