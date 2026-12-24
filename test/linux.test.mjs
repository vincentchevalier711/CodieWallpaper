import test from 'node:test';
import assert from 'node:assert/strict';
import { exeName, parseFdinfo, coverage } from '../src/main/perf-linux.mjs';
import { setWindows } from '../src/main/linux-windows.mjs';

test('nom du programme : Linux et Wine', () => {
  assert.equal(exeName('/usr/bin/Blender\0-b\0'), 'blender');
  assert.equal(exeName('Z:\\Jeux\\EldenRing.exe\0'), 'eldenring.exe');
});

test('fdinfo DRM : temps par moteur', () => {
  const c = parseFdinfo('drm-client-id:\t7\ndrm-pdev:\t0000:0d:00.0\ndrm-engine-gfx:\t1200 ns\ndrm-engine-capacity-gfx:\t2\n');
  assert.deepEqual(c, { client: '7', pdev: '0000:0d:00.0', engines: { gfx: 1200 } });
});

test('plein écran : seulement sur l’écran du fond', () => {
  const win = (x, over) => ({ pid: 1, rect: { x, y: 0, width: 1920, height: 1080 }, ...over });
  const monitor = { x: 1920, y: 0, width: 2560, height: 1440 };
  setWindows([win(0, { fullscreen: true })]);
  assert.equal(coverage(monitor).fullscreen, false);
  setWindows([win(2000, { maximized: true })]);
  assert.deepEqual([coverage(monitor).fullscreen, coverage(monitor).covered], [false, true]);
  setWindows([]);
});
