import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {
  canWaterBoilInContact,
  getWaterColumnDepth,
  getWaterDepthBoilRateMultiplier,
} from './waterBoiling.ts';
import {
  clampSimTickRateHz,
  DEFAULT_SIM_TICK_RATE_HZ,
  FIXED_SIM_TICK_RATE_HZ,
  SimScheduler,
} from './scheduler.ts';
import { FLAME_TEMP_C, FLAME_TEMP_K } from './fireExtinguish.ts';

test('1. Contact boiling > 100 °C and vertical water-column depth slowdown', () => {
  // Water in direct contact with > 100 °C material boils immediately even if water itself is cool
  assert.equal(canWaterBoilInContact(25, true, 120, 0), true);
  // Open-air (no hot contact) still does not boil
  assert.equal(canWaterBoilInContact(150, false, 250, 0), false);

  // Measure vertical water stack depth above hot surface at (1, 4)
  const w = 3;
  const h = 6;
  const WATER = 3;
  const cells = new Uint8Array(w * h);
  cells[4 * w + 1] = WATER;
  assert.equal(getWaterColumnDepth(cells, w, 1, 4, WATER), 1);

  cells[3 * w + 1] = WATER;
  cells[2 * w + 1] = WATER;
  cells[1 * w + 1] = WATER;
  assert.equal(getWaterColumnDepth(cells, w, 1, 4, WATER), 4);

  const thinRate = getWaterDepthBoilRateMultiplier(1);
  const deepRate = getWaterDepthBoilRateMultiplier(4);
  const veryDeepRate = getWaterDepthBoilRateMultiplier(12);
  assert.ok(thinRate > deepRate * 10, `Thin film (${thinRate}) must boil much faster than 4-deep pool (${deepRate})`);
  assert.ok(deepRate > veryDeepRate, 'Deeper water must boil slower');
  assert.ok(Number.isFinite(getWaterDepthBoilRateMultiplier(Number.NaN)));
});

test('2. Simulation tick rate locked to 60 Hz with no Settings UI control', () => {
  assert.equal(FIXED_SIM_TICK_RATE_HZ, 60);
  assert.equal(DEFAULT_SIM_TICK_RATE_HZ, 60);
  assert.equal(clampSimTickRateHz(15), 60);
  assert.equal(clampSimTickRateHz(Number.NaN), 60);

  const sched = new SimScheduler();
  assert.equal(sched.simHz, 60);
  assert.equal(sched.setTickRateHz(20), 60);

  const hudSrc = fs.readFileSync(new URL('../ui/hud.ts', import.meta.url), 'utf8');
  assert.equal(hudSrc.includes('data-simhz='), false);
  assert.equal(hudSrc.includes('btn-reset-simhz'), false);
});

test('3. UI Scale setting presets, clamping, CSS --ui-scale, and persistence', () => {
  const stateSrc = fs.readFileSync(new URL('../game/state.ts', import.meta.url), 'utf8');
  const hudSrc = fs.readFileSync(new URL('../ui/hud.ts', import.meta.url), 'utf8');
  const cssSrc = fs.readFileSync(new URL('../style.css', import.meta.url), 'utf8');

  assert.ok(stateSrc.includes('UI_SCALE_PRESETS = [0.75, 1, 1.25, 1.5, 2]'));
  assert.ok(stateSrc.includes('clampUiScale'));
  assert.ok(stateSrc.includes('uiScale: clampUiScale(this.settings.uiScale)'));
  assert.ok(hudSrc.includes('data-uiscale='));
  assert.ok(hudSrc.includes('applyUiScale()'));
  assert.ok(cssSrc.includes('zoom: var(--ui-scale, 1);'));
});

test('4. Flame temperature set to 900 °C (1173.15 K) in simulation and Wiki', () => {
  assert.equal(FLAME_TEMP_C, 900);
  assert.equal(FLAME_TEMP_K, 1173.15);

  const engineSrc = fs.readFileSync(new URL('./engine.ts', import.meta.url), 'utf8');
  const wikiSrc = fs.readFileSync(new URL('../game/wiki.ts', import.meta.url), 'utf8');

  assert.ok(engineSrc.includes('this.temp[i] = FLAME_TEMP_C;'));
  assert.ok(wikiSrc.includes('900 °C (1173.15 K)'));
});
