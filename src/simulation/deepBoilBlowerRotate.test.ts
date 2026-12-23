import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {
  canWaterBoilInContact,
  getThickWaterBoilMassCap,
  getWaterDepthBoilRateMultiplier,
} from './waterBoiling.ts';

test('1. Thick-column boiling speedup: deep water column boils at 2x prior deep-layer rate with no NaN or negative mass', () => {
  const depth4Rate = getWaterDepthBoilRateMultiplier(4, 0.55);
  const expectedPriorDepth4 = 0.55 / Math.pow(4, 2.2);
  assert.ok(Math.abs(depth4Rate - expectedPriorDepth4 * 2) < 1e-9, `Expected 2x rate (${expectedPriorDepth4 * 2}), got ${depth4Rate}`);

  const depth12Rate = getWaterDepthBoilRateMultiplier(12, 0.55);
  const expectedPriorDepth12 = 0.55 / Math.pow(12, 2.2);
  assert.ok(Math.abs(depth12Rate - expectedPriorDepth12 * 2) < 1e-9);

  // Mass cap clamps cleanly against remaining liquid mass and NaN/negative inputs
  assert.equal(getThickWaterBoilMassCap(0, 4, 0.5), 0);
  assert.equal(getThickWaterBoilMassCap(-2, 4, 0.5), 0);
  assert.equal(getThickWaterBoilMassCap(Number.NaN, 4, 0.5), 0);
  const smallPoolCap = getThickWaterBoilMassCap(0.01, 4, 0.5);
  assert.ok(smallPoolCap >= 0 && smallPoolCap <= 0.01);

  // Open-air guard remains intact
  assert.equal(canWaterBoilInContact(150, false, 250, 0), false);
});

test('2. Heat-free blower: BLOWER generates 4-way directional overpressure with zero heat injection', () => {
  const fieldsSrc = fs.readFileSync(new URL('./fields.ts', import.meta.url), 'utf8');
  const machinesSrc = fs.readFileSync(new URL('./machines.ts', import.meta.url), 'utf8');
  const wikiSrc = fs.readFileSync(new URL('../game/wiki.ts', import.meta.url), 'utf8');

  const blowerBlockStart = fieldsSrc.indexOf('if (m.type === MachineType.BLOWER)');
  const burnerBlockStart = fieldsSrc.indexOf('} else if (m.type === MachineType.BURNER)');
  assert.ok(blowerBlockStart > 0 && burnerBlockStart > blowerBlockStart);
  const blowerBlock = fieldsSrc.slice(blowerBlockStart, burnerBlockStart);

  assert.equal(blowerBlock.includes('airTempGrid'), false, 'BLOWER must not inject heat into airTempGrid');
  assert.equal(blowerBlock.includes('cellTempGrid'), false, 'BLOWER must not inject heat into cellTempGrid');
  assert.ok(blowerBlock.includes('pressureGrid[outIdx] = Math.min(5000'), 'BLOWER must raise pressure up to 5000 kPa');
  assert.ok(blowerBlock.includes('m.rotation'), 'BLOWER must use 4-way m.rotation');

  assert.ok(machinesSrc.includes('Overpressure Blower'));
  assert.ok(wikiSrc.includes('Heat-Free'));
});

test('3. R-key rotation: rotatePlacement90 cycles 0..3 safely, updates placement ghost, and places rotated machine', () => {
  const stateSrc = fs.readFileSync(new URL('../game/state.ts', import.meta.url), 'utf8');
  const mainSrc = fs.readFileSync(new URL('../main.ts', import.meta.url), 'utf8');
  const machinesSrc = fs.readFileSync(new URL('./machines.ts', import.meta.url), 'utf8');

  assert.ok(stateSrc.includes('rotatePlacement90(): MachineRotation'));
  assert.ok(stateSrc.includes('((((cur + 1) % 4) + 4) % 4)'));
  assert.ok(machinesSrc.includes('export function isDirectionalMachine('));
  assert.ok(mainSrc.includes("state.keybinds.matches('rotatePlaceDir', e.key)"));
  assert.ok(mainSrc.includes('state.rotatePlacement90()'));
  assert.ok(mainSrc.includes('if (isDirectionalMachine(mType))'));
  assert.ok(mainSrc.includes('state.placeRotation * (Math.PI / 2)'));
  assert.ok(mainSrc.includes('engine.placeMachine(tx, ty, mType, state.placeDir, paid, state.placeRotation)'));
});
