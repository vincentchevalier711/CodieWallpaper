// Met des animations créées au studio dans l'application (src/renderer/included.mjs).
//   node scripts/include-animations.mjs kneelDown=<fichier.vrma> standUp=<fichier.vrma>
// Les fichiers sont intégrés en base64 dans un module : le même code les lit dans
// le fond d'écran (file://), le studio (cae://) et la page OBS (http://).
// Les noms affichés sont dans src/shared/gestures.mjs (INCLUDED_LABELS).
// Seulement des animations créées pour l'application, jamais de pack tiers.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const out = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'renderer', 'included.mjs');
const { INCLUDED } = fs.existsSync(out) ? await import(`file://${out.replace(/\\/g, '/')}`) : { INCLUDED: {} };
const all = { ...INCLUDED };
for (const arg of process.argv.slice(2)) {
  const [, id, file] = /^(\w+)=(.+)$/.exec(arg) ?? [];
  if (!id) throw new Error(`argument attendu : id=fichier.vrma (reçu : ${arg})`);
  const buf = fs.readFileSync(file);
  if (buf.toString('latin1', 0, 4) !== 'glTF') throw new Error(`${file} n’est pas un .vrma`);
  all[id] = buf.toString('base64');
}
fs.writeFileSync(out, `// Animations fournies avec l'application, créées avec son studio (.vrma en base64).
// Fichier généré par scripts/include-animations.mjs : ne pas modifier à la main.
export const INCLUDED = {
${Object.entries(all).map(([id, data]) => `  ${id}: '${data}',`).join('\n')}
};
export const includedBytes = id => Uint8Array.from(atob(INCLUDED[id]), c => c.charCodeAt(0)).buffer;
`);
console.log(Object.entries(all).map(([id, d]) => `${id} : ${Math.round(d.length / 1024)} Ko`).join(', '));
