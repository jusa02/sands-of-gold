import assert from 'node:assert/strict';
import test from 'node:test';
import { createDefaultInventory, HOTBAR_SIZE } from '../game/inventory.ts';
import {
  computeEffectiveUValue,
  stepWallHeatTransfer,
  WALL_MATERIALS,
} from './insulation.ts';

test('1. Concrete baseline: single concrete barrier (U=2.15) transfers measurable heat across deltaT', () => {
  assert.equal(WALL_MATERIALS.CONCRETE.uValue, 2.15);

  const hotRoom = { temperatureK: 373.15, heatCapacityJK: 5000 };
  const coldRoom = { temperatureK: 293.15, heatCapacityJK: 5000 };

  const res = stepWallHeatTransfer(hotRoom, coldRoom, [WALL_MATERIALS.CONCRETE], 4.0, 1 / 60);
  assert.equal(res.effectiveU, 2.15);
  assert.ok(res.heatTransferW > 600, `Expected measurable heat transfer (>600W), got ${res.heatTransferW}W`);
  assert.ok(hotRoom.temperatureK < 373.15 && coldRoom.temperatureK > 293.15);
});

test('2. Insulation block & series resistance: U=0.2 reduces transfer and combines in series without NaN/oscillation', () => {
  assert.equal(WALL_MATERIALS.INSULATION.uValue, 0.2);

  // Series resistance: Concrete (2.15) + Insulation (0.2) => 1 / (1/2.15 + 1/0.2) ≈ 0.18298
  const effU = computeEffectiveUValue([WALL_MATERIALS.CONCRETE, WALL_MATERIALS.INSULATION]);
  assert.ok(Math.abs(effU - 0.18298) < 0.001, `Expected effectiveU ≈ 0.183, got ${effU}`);

  const hotA = { temperatureK: 400, heatCapacityJK: 4000 };
  const coldA = { temperatureK: 300, heatCapacityJK: 4000 };
  const hotB = { temperatureK: 400, heatCapacityJK: 4000 };
  const coldB = { temperatureK: 300, heatCapacityJK: 4000 };

  let prevSign = 1;
  let flips = 0;
  let concreteTotalJ = 0;
  let compositeTotalJ = 0;

  for (let i = 0; i < 600; i++) {
    const rConc = stepWallHeatTransfer(hotA, coldA, [WALL_MATERIALS.CONCRETE], 2.0, 1 / 60);
    const rComp = stepWallHeatTransfer(
      hotB,
      coldB,
      [WALL_MATERIALS.CONCRETE, WALL_MATERIALS.INSULATION],
      2.0,
      1 / 60
    );
    concreteTotalJ += rConc.heatDeltaJ;
    compositeTotalJ += rComp.heatDeltaJ;

    assert.ok(Number.isFinite(hotB.temperatureK) && Number.isFinite(coldB.temperatureK));
    const sign = Math.sign(hotB.temperatureK - coldB.temperatureK);
    if (sign !== 0 && sign !== prevSign) {
      flips++;
      prevSign = sign;
    }
  }

  assert.equal(flips, 0, 'Temperatures must not oscillate or cross past each other');
  assert.ok(
    compositeTotalJ < concreteTotalJ * 0.15,
    `Composite insulated wall (${compositeTotalJ}J) should transfer far less heat than concrete (${concreteTotalJ}J)`
  );

  // Verify insulation_block is registered in InventorySystem and movable to hotbar
  const inv = createDefaultInventory();
  const bagIdx = inv.slots.findIndex((s, idx) => idx >= HOTBAR_SIZE && s?.itemId === 'insulation_block');
  assert.ok(bagIdx >= HOTBAR_SIZE, 'insulation_block should exist in compact inventory');
  assert.equal(inv.slots[bagIdx]?.uValue, 0.2);
  inv.moveOrSwapSlot(bagIdx, 8);
  assert.equal(inv.slots[8]?.itemId, 'insulation_block');
});
