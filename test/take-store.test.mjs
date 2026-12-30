import test from 'node:test';
import assert from 'node:assert/strict';
import { KEEP, TakeCache } from '../src/renderer/take-cache.mjs';

const setup = (keep = 10) => { const c = new TakeCache(keep), reads = []; return { c, reads, get: (key, seconds = 4) => c.get(key, async () => { reads.push(key); return { duration: seconds }; }) }; };

test('animations en mémoire : les plus anciennes partent, relues si besoin', async () => {
  const { reads, get, c } = setup();
  await get('a'); await get('b'); await get('a'); // a: used again, so b goes first
  await get('c'); await Promise.resolve();
  assert.deepEqual([...c.map.keys()], ['a', 'c']);
  await get('a'); assert.deepEqual(reads, ['a', 'b', 'c']);
  await get('b'); assert.deepEqual(reads, ['a', 'b', 'c', 'b']);
});
test('animations en mémoire : une pose reste, une très longue aussi tant qu’elle est la dernière', async () => {
  const { c, get } = setup();
  c.pin('pose'); await get('pose'); await get('danse', 200);
  assert.deepEqual([...c.map.keys()], ['pose', 'danse']);
  await get('b'); await Promise.resolve(); assert.deepEqual([...c.map.keys()], ['pose', 'b']);
  for (let i = 0; i < 300; i++) await get(`x${i}`, 3);
  assert.ok(c.map.has('pose')); assert.ok(c.map.size <= 5); assert.ok(KEEP >= 30);
});
test('animations en mémoire : une lecture ratée est retentée, une lecture partagée n’a lieu qu’une fois', async () => {
  const { c, reads, get } = setup();
  await assert.rejects(c.get('z', () => Promise.reject(new Error('illisible')))); await Promise.resolve();
  await get('z'); await Promise.all([get('y'), get('y')]); assert.deepEqual(reads, ['z', 'y']);
  // Other model while a file is being read: what arrives late does not come back.
  let end; const late = c.get('lent', () => new Promise(r => { end = r; })); c.clear(); end({ duration: 1 }); await late;
  assert.equal(c.map.size, 0);
});
