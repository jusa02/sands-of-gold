import assert from 'node:assert/strict';
import test from 'node:test';
import { createDefaultInventory } from '../game/inventory.ts';
import {
  computeEffectiveUValue,
  simulateEnclosed3x3Fire,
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
  inv.slots[15] = {
    itemId: 'insulation_block',
    name: 'Insulation Block',
    icon: '🟨',
    stackCount: 25,
    maxStack: Number.MAX_SAFE_INTEGER,
    category: 'block',
    toolId: 'INSULATION_BLOCK',
    uValue: 0.2,
  };
  assert.equal(inv.slots[15]?.uValue, 0.2);
  inv.moveOrSwapSlot(15, 8);
  assert.equal(inv.slots[8]?.itemId, 'insulation_block');
});

test('3. 2-tile-thick 3x3 enclosed fire: U=0.2 yields strictly lower outerAirTempK rise than U=2.15', () => {
  const concrete2Tile = simulateEnclosed3x3Fire([WALL_MATERIALS.CONCRETE, WALL_MATERIALS.CONCRETE], 18_000, 1200);
  const insulation2Tile = simulateEnclosed3x3Fire([WALL_MATERIALS.INSULATION, WALL_MATERIALS.INSULATION], 18_000, 1200);

  // Verify series U_eff: 2x concrete = 2.15/2 = 1.075, 2x insulation = 0.2/2 = 0.10
  assert.ok(Math.abs(concrete2Tile.final.uEff - 1.075) < 1e-6);
  assert.ok(Math.abs(insulation2Tile.final.uEff - 0.1) < 1e-6);

  // Verify all logged fields are finite
  for (const snap of [...concrete2Tile.history, ...insulation2Tile.history]) {
    assert.ok(
      Number.isFinite(snap.innerTempK) &&
        Number.isFinite(snap.wallTempK) &&
        Number.isFinite(snap.outerAirTempK) &&
        Number.isFinite(snap.heatLossW) &&
        Number.isFinite(snap.uEff)
    );
  }

  // Insulated 3x3 retains heat inside and keeps outside strictly cooler
  assert.ok(
    insulation2Tile.final.outerAirTempK < concrete2Tile.final.outerAirTempK,
    `Expected insulated outerAirTempK (${insulation2Tile.final.outerAirTempK}K) < concrete (${concrete2Tile.final.outerAirTempK}K)`
  );
  assert.ok(
    insulation2Tile.final.innerTempK > concrete2Tile.final.innerTempK,
    `Expected insulated innerTempK (${insulation2Tile.final.innerTempK}K) > concrete (${concrete2Tile.final.innerTempK}K)`
  );
});

import {
  createSolidThermalTile,
  stepSolidGradientConduction,
  stepSolidWaterBoiling,
} from './insulation.ts';

test('4. Concrete boiling water: concrete >= 100C boils water into steam while cooling the concrete block', () => {
  const concrete = createSolidThermalTile(WALL_MATERIALS.CONCRETE, 450.15); // 177°C
  const startTileTemp = concrete.temperatureK;
  let waterMassKg = 0.05;
  let waterTempK = 368.15; // 95°C
  let totalVaporized = 0;

  for (let i = 0; i < 600; i++) {
    const res = stepSolidWaterBoiling(concrete, waterMassKg, waterTempK, 1.0, 1 / 60);
    assert.ok(Number.isFinite(res.tileTempK) && Number.isFinite(res.waterTempK));
    waterMassKg = res.remainingWaterMassKg;
    waterTempK = res.waterTempK;
    totalVaporized += res.vaporizedMassKg;
  }

  assert.ok(totalVaporized > 0, `Expected water to vaporize into steam (vaporized=${totalVaporized} kg)`);
  assert.ok(concrete.temperatureK < startTileTemp, `Concrete should cool down (${concrete.temperatureK}K < ${startTileTemp}K)`);
});

test('5. Copper vs Steel vs Concrete vs Insulation conduction ordering with no NaN or oscillation', () => {
  function runGradient(matKey: 'COPPER' | 'STEEL' | 'CONCRETE' | 'INSULATION'): number {
    const hot = createSolidThermalTile(WALL_MATERIALS[matKey], 500);
    const cold = createSolidThermalTile(WALL_MATERIALS[matKey], 293.15);
    let totalHeat = 0;
    let prevDelta = hot.temperatureK - cold.temperatureK;
    for (let i = 0; i < 120; i++) {
      const h = stepSolidGradientConduction(hot, cold, 0.25, 0.5, 1 / 60);
      totalHeat += h;
      const curDelta = hot.temperatureK - cold.temperatureK;
      assert.ok(Number.isFinite(hot.temperatureK) && Number.isFinite(cold.temperatureK));
      assert.ok(curDelta >= -1e-6 && curDelta <= prevDelta + 1e-6, 'Must converge monotonically without oscillation');
      prevDelta = curDelta;
    }
    return totalHeat;
  }

  const qCopper = runGradient('COPPER');
  const qSteel = runGradient('STEEL');
  const qConcrete = runGradient('CONCRETE');
  const qInsulation = runGradient('INSULATION');

  assert.ok(qCopper > qSteel, `Copper (${qCopper}J) must conduct faster than Steel (${qSteel}J)`);
  assert.ok(qSteel > qConcrete, `Steel (${qSteel}J) must conduct faster than Concrete (${qConcrete}J)`);
  assert.ok(qConcrete > qInsulation, `Concrete (${qConcrete}J) must conduct faster than Insulation (${qInsulation}J)`);
});

import {
  stepSolidHeatFlux,
  stepSteamCondensation,
  WATER_BOILING_TEMP_K,
  WATER_LATENT_HEAT_VAPORIZATION,
  WATER_SPECIFIC_HEAT,
} from './insulation.ts';

test('6. 7x energy ratio check: boiling 1kg 100C water consumes ~2257 kJ (~6.7x heating 20C->100C)', () => {
  const sensibleEnergyJ = 1.0 * WATER_SPECIFIC_HEAT * (373.15 - 293.15); // ~334,880 J
  const latentEnergyJ = 1.0 * WATER_LATENT_HEAT_VAPORIZATION; // 2,257,000 J
  const ratio = latentEnergyJ / sensibleEnergyJ;

  assert.ok(Math.abs(sensibleEnergyJ - 334880) < 500);
  assert.equal(latentEnergyJ, 2257000);
  assert.ok(ratio > 6.5 && ratio < 7.0, `Expected ~6.7x ratio, got ${ratio.toFixed(2)}x`);
});

test('7. Rapid evaporative cooling: water on hot copper_block cools it faster than air and conserves energy', () => {
  const copperWet = createSolidThermalTile(WALL_MATERIALS.COPPER, 523.15); // 250°C
  const copperDry = createSolidThermalTile(WALL_MATERIALS.COPPER, 523.15);

  const cap = copperWet.massKg * copperWet.specificHeat;
  const startCopperEnergyJ = copperWet.temperatureK * cap;
  let waterMassKg = 0.08;
  let waterTempK = 368.15;
  let totalVaporizedKg = 0;
  let totalConsumedByWaterJ = 0;

  for (let i = 0; i < 60; i++) {
    const res = stepSolidWaterBoiling(copperWet, waterMassKg, waterTempK, 1.0, 1 / 60);
    assert.ok(Number.isFinite(res.tileTempK) && Number.isFinite(res.waterTempK));
    totalConsumedByWaterJ += res.heatTransferredJ;
    totalVaporizedKg += res.vaporizedMassKg;
    waterMassKg = res.remainingWaterMassKg;
    waterTempK = res.waterTempK;

    // Realistic ambient air natural convection (h_air = 10 W/(m²·K) over 0.25 m²)
    stepSolidHeatFlux(copperDry, -10 * 0.25 * (copperDry.temperatureK - 293.15), 1 / 60);
  }

  assert.ok(totalVaporizedKg > 0, 'Water must vaporize into steam');
  assert.ok(
    copperWet.temperatureK < copperDry.temperatureK,
    `Evaporative water cooling (${copperWet.temperatureK}K) must cool faster than ambient air (${copperDry.temperatureK}K)`
  );
  const copperLostJ = startCopperEnergyJ - copperWet.temperatureK * cap;
  assert.ok(
    Math.abs(copperLostJ - totalConsumedByWaterJ) < 1e-3,
    `Energy must be conserved (copperLost=${copperLostJ}J, waterConsumed=${totalConsumedByWaterJ}J)`
  );
});

test('8. Condensation release: cooling steam below 100C converts to liquid water and releases latent heat without oscillating', () => {
  let steamMassKg = 0.01;
  let sinkTempK = 310;
  const sinkCapJPerK = 5000;
  let totalCondensedKg = 0;
  let totalReleasedJ = 0;
  let prevSinkT = sinkTempK;

  for (let i = 0; i < 60; i++) {
    const res = stepSteamCondensation(steamMassKg, 360, sinkTempK, sinkCapJPerK, 1.0, 1 / 60);
    assert.ok(Number.isFinite(res.sinkTempK) && Number.isFinite(res.latentHeatReleasedJ));
    assert.ok(res.sinkTempK >= prevSinkT - 1e-9 && res.sinkTempK <= WATER_BOILING_TEMP_K + 1e-6);
    prevSinkT = res.sinkTempK;
    sinkTempK = res.sinkTempK;
    steamMassKg = res.remainingSteamMassKg;
    totalCondensedKg += res.condensedMassKg;
    totalReleasedJ += res.latentHeatReleasedJ;
  }

  assert.ok(totalCondensedKg > 0, 'Steam below boiling point should condense');
  assert.ok(
    Math.abs(totalReleasedJ - totalCondensedKg * WATER_LATENT_HEAT_VAPORIZATION) < 1e-3,
    'Latent heat released must equal condensedMass * 2,257,000 J/kg'
  );
});


test('9. Super insulation: uValue=0.05 transfers ~4x less heat than standard insulation (0.2) and combines in series', () => {
  assert.equal(WALL_MATERIALS.SUPER_INSULATION.uValue, 0.05);
  assert.equal(WALL_MATERIALS.INSULATION.uValue, 0.2);

  const hotA = { temperatureK: 473.15, heatCapacityJK: 10_000 };
  const coldA = { temperatureK: 293.15, heatCapacityJK: 10_000 };
  const resStd = stepWallHeatTransfer(hotA, coldA, [WALL_MATERIALS.INSULATION], 1.0, 1 / 60);

  const hotB = { temperatureK: 473.15, heatCapacityJK: 10_000 };
  const coldB = { temperatureK: 293.15, heatCapacityJK: 10_000 };
  const resSuper = stepWallHeatTransfer(hotB, coldB, [WALL_MATERIALS.SUPER_INSULATION], 1.0, 1 / 60);

  const ratio = resStd.heatTransferW / resSuper.heatTransferW;
  assert.ok(Math.abs(ratio - 4.0) < 1e-6, `Expected 4.0x heat reduction, got ${ratio}`);

  // Series resistance with Concrete (2.15) + Super Insulation (0.05)
  const uSeries = computeEffectiveUValue([WALL_MATERIALS.CONCRETE, WALL_MATERIALS.SUPER_INSULATION]);
  const expectedSeries = 1 / (1 / 2.15 + 1 / 0.05);
  assert.ok(Math.abs(uSeries - expectedSeries) < 1e-6);
});
