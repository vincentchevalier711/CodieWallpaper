import test from 'node:test';
import assert from 'node:assert/strict';
import { gameSource, shareSource, ACTIVE_WINDOW, CURRENT_SCREEN, ALL_SCREENS } from '../src/shared/capture-source.mjs';

const SPECTACLE = [CURRENT_SCREEN, ALL_SCREENS, ACTIVE_WINDOW], GRIM = [ALL_SCREENS];

test('jeu : la fenêtre active, seulement si le jeu est au premier plan', () => {
  assert.equal(gameSource(SPECTACLE, { foreground: true }), ACTIVE_WINDOW);
  assert.equal(gameSource(SPECTACLE, { foreground: false }), null);
  assert.equal(gameSource(SPECTACLE, undefined), null);
});

test('jeu : jamais un écran entier, même sans capture de fenêtre (grim)', () => {
  assert.equal(gameSource(GRIM, { foreground: true }), null);
  assert.equal(gameSource(GRIM, { foreground: false }), null);
});

test('partage : la source choisie est respectée', () => {
  for (const id of SPECTACLE) assert.equal(shareSource(SPECTACLE, id), id);
});

test('partage : une source indisponible n’est jamais élargie', () => {
  assert.equal(shareSource(GRIM, ACTIVE_WINDOW), null);
  assert.equal(shareSource(GRIM, CURRENT_SCREEN), null);
  assert.equal(shareSource(SPECTACLE, 'window:1234:0'), null);
});

test('partage : sans choix, ou écran d’un autre système de capture', () => {
  assert.equal(shareSource(SPECTACLE, null), CURRENT_SCREEN);
  assert.equal(shareSource(GRIM, undefined), ALL_SCREENS);
  assert.equal(shareSource(SPECTACLE, 'screen:0:0'), CURRENT_SCREEN);
  assert.equal(shareSource([], null), null);
});
