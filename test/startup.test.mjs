import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

// On a slow start, a timer started while main.mjs is loading fires before the 'ready' event
// of Electron, when `screen` cannot be used yet: the app crashed (2.5.0).
test('démarrage : aucune minuterie lancée avant qu’Electron soit prêt', () => {
  const src = fs.readFileSync(new URL('../src/main/main.mjs', import.meta.url), 'utf8');
  assert.deepEqual(src.split(/\r?\n/).filter(l => /^(const \w+ = |let \w+ = )?set(Interval|Timeout)\(/.test(l)), []);
});
