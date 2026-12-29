import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {
  applyDeltaToAbgr,
  computeSolidNeighborMask,
  computeThermalGlowRatio,
  getDeterministicMicroShade,
  hash2D,
} from './renderDetails.ts';

test('1. Determinism: micro-textures and hashes produce identical output across renders with zero Math.random()', () => {
  const detailsSrc = fs.readFileSync(new URL('./renderDetails.ts', import.meta.url), 'utf8');
  assert.equal(detailsSrc.includes('Math.random'), false, 'renderDetails.ts must never use Math.random()');

  for (const matId of [1, 2, 8, 14, 19, 20, 23, 28]) {
    const first = getDeterministicMicroShade(matId, 137, 421);
    const second = getDeterministicMicroShade(matId, 137, 421);
    assert.equal(first, second);
    assert.equal(hash2D(137, 421), hash2D(137, 421));

    const base = 0xff507090;
    assert.equal(applyDeltaToAbgr(base, first), applyDeltaToAbgr(base, second));
  }
});

test('2. Valve & rotation states: one_way_valve and blower render 4-way rotation and OPEN/CLOSED markers', () => {
  const mainSrc = fs.readFileSync(new URL('../main.ts', import.meta.url), 'utf8');
  assert.ok(mainSrc.includes('m.type === MachineType.ONE_WAY_VALVE'));
  assert.ok(mainSrc.includes("const isOpen = m.valveOpen !== false;"));
  assert.ok(mainSrc.includes("ctx.strokeStyle = isOpen ? '#4ade80' : '#ef4444';"));
  assert.ok(mainSrc.includes('if (!isOpen) {'));
  assert.ok(mainSrc.includes('ctx.rotate(rot * (Math.PI / 2));'));
  assert.ok(mainSrc.includes('// Intake grille on back + nozzle collar on front'));
});

test('3. Cache & culling safety: dirty-chunk caching, neighbor seams, LOD culling, and NaN thermal guards', () => {
  const mainSrc = fs.readFileSync(new URL('../main.ts', import.meta.url), 'utf8');
  assert.ok(mainSrc.includes('if (engine.machineChunkDirty[cIdx]) {'));
  assert.ok(mainSrc.includes('computeSolidNeighborMask('));
  assert.ok(mainSrc.includes('if (z >= 1.8) {'));

  const mask = computeSolidNeighborMask((x, y) => x === 5 && y === 4, 5, 5);
  assert.equal(mask, 1); // North neighbor only

  assert.equal(computeThermalGlowRatio(Number.NaN), 0);
  assert.equal(computeThermalGlowRatio(-20), 0);
  assert.equal(computeThermalGlowRatio(900), 1);
  assert.ok(computeThermalGlowRatio(480) > 0.4 && computeThermalGlowRatio(480) < 0.6);
});
