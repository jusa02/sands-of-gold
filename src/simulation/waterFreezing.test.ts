import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ICE_MELT_TEMP_C,
  ICE_MELT_TEMP_K,
  WATER_FREEZE_TEMP_C,
  WATER_FREEZE_TEMP_K,
  resolveIcePhaseChange,
  resolveWaterFreezePhaseChange,
} from './waterBoiling.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '../..');

test('1. Freezes below 0 °C: water at -0.2 °C converts to ice cleanly with no NaN', () => {
  assert.equal(WATER_FREEZE_TEMP_C, 0.0);
  assert.equal(WATER_FREEZE_TEMP_K, 273.15);

  const res = resolveWaterFreezePhaseChange(-0.2);
  assert.equal(res.nextState, 'ICE');
  assert.ok(Math.abs(res.nextTempC - -0.2) < 1e-6);

  const nanSafe = resolveWaterFreezePhaseChange(Number.NaN);
  assert.equal(nanSafe.nextState, 'WATER');
  assert.ok(Number.isFinite(nanSafe.nextTempC));
});

test('2. No air-to-ice bug: only Material.WATER freezes and wakes on sub-zero cooling', () => {
  const engineSrc = fs.readFileSync(path.join(rootDir, 'src/simulation/engine.ts'), 'utf8');
  const fieldsSrc = fs.readFileSync(path.join(rootDir, 'src/simulation/fields.ts'), 'utf8');

  // Engine only evaluates resolveWaterFreezePhaseChange inside if (mat === Material.WATER)
  assert.match(engineSrc, /if \(mat === Material\.WATER\) \{[\s\S]*?resolveWaterFreezePhaseChange\(effectiveWaterTempC\)/);
  // Fields only wakes centerMat === Material.WATER on sub-zero temp, never EMPTY/air
  assert.match(fieldsSrc, /centerMat === Material\.WATER &&[\s\S]*?< WATER_FREEZE_TEMP_C[\s\S]*?onWakeTile\?\.\(tx, ty\)/);
  assert.equal(/centerMat === Material\.EMPTY[\s\S]{0,120}Material\.ICE/.test(fieldsSrc), false);
});

test('3. Hysteresis / no flicker: [0.0, 0.1] °C deadband prevents freeze/melt oscillation', () => {
  assert.equal(ICE_MELT_TEMP_C, 0.1);
  assert.equal(ICE_MELT_TEMP_K, 273.25);

  // At 0.0 °C and 0.05 °C: water stays water, ice stays ice
  assert.equal(resolveWaterFreezePhaseChange(0.0).nextState, 'WATER');
  assert.equal(resolveWaterFreezePhaseChange(0.05).nextState, 'WATER');
  assert.equal(resolveIcePhaseChange(0.0).nextState, 'ICE');
  assert.equal(resolveIcePhaseChange(0.05).nextState, 'ICE');

  // Below 0.0 °C -> freezes; above 0.1 °C -> melts
  assert.equal(resolveWaterFreezePhaseChange(-0.05).nextState, 'ICE');
  assert.equal(resolveIcePhaseChange(0.15).nextState, 'WATER');
});
