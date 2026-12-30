// Version of the animation packs shipped with the app: to be run after any change in
// src/packs. A pack that differs from the one on main gets the next number, so that people
// who already have it are offered the update.   node scripts/pack-version.mjs [id…]
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { packDigest, shippedPacks } from '../src/main/packs.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..'), only = process.argv.slice(2);
const published = id => {
  for (const ref of ['origin/main', 'main']) try { return JSON.parse(execFileSync('git', ['show', `${ref}:src/packs/${id}/pack.json`], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 1e8 })); } catch { /* not there */ }
  return null;
};
for (const { source } of shippedPacks()) {
  const id = source.slice(4);
  if (only.length && !only.includes(id)) continue;
  const file = path.join(root, 'src', 'packs', id, 'pack.json'), { version, digest, ...m } = JSON.parse(fs.readFileSync(file, 'utf8')), now = packDigest(id), old = published(id);
  const next = !old ? 1 : old.digest === now ? old.version : old.version + 1;
  fs.writeFileSync(file, `${JSON.stringify({ name: m.name, version: next, digest: now, ...m }, null, 1)}\n`);
  console.log(`${m.name} : version ${next}`);
}
