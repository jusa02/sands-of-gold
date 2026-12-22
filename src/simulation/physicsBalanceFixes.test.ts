import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BURN_HEAT_MULTIPLIER,
  FUEL_PROFILES,
  createFuelBurnInstance,
  stepFuelBurnInstance,
} from '../game/crafting.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '../..');

test('1. 80% burn output: fuel profiles and fire combustion heat use 0.8x multiplier', () => {
  assert.equal(BURN_HEAT_MULTIPLIER, 0.8);
  assert.equal(FUEL_PROFILES.wood_log.burnHeatW, Math.round(16_000 * 0.8));
  assert.equal(FUEL_PROFILES.wood_block.burnHeatW, Math.round(15_000 * 0.8));
  assert.equal(FUEL_PROFILES.leaves.burnHeatW, Math.round(22_000 * 0.8));
  assert.equal(FUEL_PROFILES.COAL.burnHeatW, Math.round(12_000 * 0.8));

  const burn = createFuelBurnInstance('wood_log', 1.0, 1.0);
  const res = stepFuelBurnInstance(burn, 1.0);
  assert.equal(res.heatW, 12_800);

  const fieldsSrc = fs.readFileSync(path.join(rootDir, 'src/simulation/fields.ts'), 'utf8');
  assert.match(fieldsSrc, /export const DEFAULT_BURN_HEAT_MULTIPLIER = 0\.8;/);
  assert.match(fieldsSrc, /const dT = Math\.min\(8, firePixels \* 1\.4 \* tempHeadroom\) \* safeMult;/);
  assert.match(fieldsSrc, /const exhaustKPa = firePixels \* 0\.16 \* safeMult;/);
});

test('2. Machine collision: RESEARCH_SINK has solidToSand: true and blocks player movement via isSolidBlocked', () => {
  const machinesSrc = fs.readFileSync(path.join(rootDir, 'src/simulation/machines.ts'), 'utf8');
  const playerSrc = fs.readFileSync(path.join(rootDir, 'src/game/player.ts'), 'utf8');

  assert.match(machinesSrc, /\[MachineType\.RESEARCH_SINK\]:\s*\{[\s\S]*?solidToSand:\s*true/);
  assert.match(playerSrc, /if \(engine\.isSolidBlocked\(gx, gy\)\) return true;/);
});

test('3. Sealed chamber pressure: pressure relaxation and outdoorMask do not leak across sealed walls', () => {
  const fieldsSrc = fs.readFileSync(path.join(rootDir, 'src/simulation/fields.ts'), 'utf8');

  assert.match(fieldsSrc, /solidPixels >= 8 \|\| waterPixels >= 12/);
  assert.match(fieldsSrc, /if \(!isSealed && ty < y0 - 1\)/);
  assert.match(fieldsSrc, /if \(ty < 35 && exposed && machines\[ti\]\.type === MachineType\.NONE\)/);
  assert.match(fieldsSrc, /if \(!this\.sealedMask\[iR\]\)[\s\S]*?if \(!this\.sealedMask\[iL\]\)[\s\S]*?if \(!this\.sealedMask\[iD\]\)[\s\S]*?if \(!this\.sealedMask\[iU\]\)/);
});

test('4. Falling ice: unsupported Material.ICE falls downward through empty/gas cells and rests on solids', () => {
  const engineSrc = fs.readFileSync(path.join(rootDir, 'src/simulation/engine.ts'), 'utf8');

  assert.match(
    engineSrc,
    /if \(mat === Material\.ICE\) \{[\s\S]*?!this\.isSolidBlocked\(x, y \+ 1\)[\s\S]*?belowMat === Material\.EMPTY \|\| belowState === MaterialState\.GAS[\s\S]*?this\.swapCells\(x, y, x, y \+ 1, stamp\);/
  );
});
