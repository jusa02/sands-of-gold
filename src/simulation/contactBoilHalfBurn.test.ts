import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { canWaterBoilInContact, getPressureAdjustedBoilTempC } from './waterBoiling.ts';
import {
  BURN_HEAT_MULTIPLIER,
  FUEL_PROFILES,
  createFuelBurnInstance,
  stepFuelBurnInstance,
} from '../game/crafting.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '../..');

test('1. No airborne boiling: water in air without hot material contact never boils into steam', () => {
  // Even at 120°C or 250°C, airborne water without solid/material contact cannot boil
  assert.equal(canWaterBoilInContact(120, false, 250, 0), false);
  assert.equal(canWaterBoilInContact(100, false, 100, 0), false);
  assert.equal(canWaterBoilInContact(Number.NaN, true, 150, 0), false);

  const engineSrc = fs.readFileSync(path.join(rootDir, 'src/simulation/engine.ts'), 'utf8');
  const fieldsSrc = fs.readFileSync(path.join(rootDir, 'src/simulation/fields.ts'), 'utf8');
  assert.match(engineSrc, /canWaterBoilInContact\(pTemp,\s*hasHotContact,\s*maxContactTempC,\s*localPressureKpa\)/);
  assert.match(fieldsSrc, /if \(hasHotMaterialContact && this\.cellTempGrid\[ti\] >= boilC && tC > boilC\)/);
});

test('2. Contact boiling works: water touching a hot solid at or above boiling threshold boils cleanly', () => {
  // Ambient 1 bar (0 kPa): boil point is 100°C
  assert.equal(getPressureAdjustedBoilTempC(0), 100);
  assert.equal(canWaterBoilInContact(98, true, 105, 0), true);
  assert.equal(canWaterBoilInContact(98, true, 90, 0), false);

  // Elevated pressure raises boiling point (e.g. +100 kPa = 2 bar -> ~119.8°C)
  const highBoil = getPressureAdjustedBoilTempC(100);
  assert.ok(highBoil > 115);
  assert.equal(canWaterBoilInContact(105, true, 105, 100), false);
  assert.equal(canWaterBoilInContact(highBoil, true, highBoil + 5, 100), true);
});

test('3. 0.5x combustion heat: burning fuel outputs 50% baseline heat with no NaN or negative values', () => {
  assert.equal(BURN_HEAT_MULTIPLIER, 0.5);
  assert.equal(FUEL_PROFILES.wood_log.burnHeatW, 8_000);
  assert.equal(FUEL_PROFILES.wood_block.burnHeatW, 7_500);
  assert.equal(FUEL_PROFILES.leaves.burnHeatW, 11_000);
  assert.equal(FUEL_PROFILES.COAL.burnHeatW, 6_000);

  const burn = createFuelBurnInstance('leaves', 1.0, 1.0);
  const res = stepFuelBurnInstance(burn, 1.0);
  assert.equal(res.heatW, 11_000);
  assert.ok(Number.isFinite(res.heatW) && res.heatW >= 0);

  const fieldsSrc = fs.readFileSync(path.join(rootDir, 'src/simulation/fields.ts'), 'utf8');
  assert.match(fieldsSrc, /export const DEFAULT_BURN_HEAT_MULTIPLIER = 0\.5;/);
});
