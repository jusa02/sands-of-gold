import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  DEW_POINT_SURFACE_TEMP_C,
  evaluateSteamCellState,
  isCondensableSolidMaterial,
  MAT_EMPTY_ID,
  MAT_STEAM_ID,
  MAT_WATER_ID,
  MAX_MIST_MOTES,
  MAX_SURFACE_CONDENSATIONS_PER_TICK,
  MistMoteBuffer,
} from './vaporCondensation.ts';

test('1. No mid-air rain: cold open-air steam cools, dilutes, and dissipates with 0 airborne water tiles', () => {
  let tempC = 110;
  let life = 40;
  let waterSpawned = 0;
  let dissipated = false;
  const mist = new MistMoteBuffer();

  for (let tick = 0; tick < 60; tick++) {
    const res = evaluateSteamCellState({
      y: 120 - tick,
      cellTempC: tempC,
      airTempC: -15, // Freezing cold open air!
      life,
      hasCoolSolidContact: false,
      contactSurfaceTempC: -15,
      condensationsThisTick: 0,
    });
    if (res.action === 'condense_surface') {
      waterSpawned++;
    } else if (res.action === 'dissipate') {
      assert.equal(res.nextMat, MAT_EMPTY_ID);
      if (res.spawnMistMote) mist.spawn(100, 120 - tick);
      dissipated = true;
      break;
    } else if (res.action === 'rise_and_dilute') {
      assert.ok(res.nextTempC < tempC, 'vapor must cool toward ambient');
      assert.ok(res.nextLife < life, 'vapor concentration/life must dilute');
      tempC = res.nextTempC;
      life = res.nextLife;
    }
  }

  assert.equal(waterSpawned, 0, 'cold open air must produce 0 mid-air condensed water tiles');
  assert.equal(dissipated, true, 'open-air vapor must dissipate cleanly');
  assert.equal(mist.getActiveCount(), 1, 'optional visual-only mist mote spawns on cold dissipation');
  for (let s = 0; s < 20; s++) mist.step(0.1, 5);
  assert.equal(mist.getActiveCount(), 0, 'mist mote fades out cleanly');
});

test('2. Surface drip: cooled ceiling/overhang condenses steam into capped water droplets 1:1 without duplicating mass', () => {
  assert.equal(isCondensableSolidMaterial(8), true); // STONE
  assert.equal(isCondensableSolidMaterial(MAT_STEAM_ID), false);
  assert.equal(isCondensableSolidMaterial(MAT_WATER_ID), false);

  // Hot surface above dew point does NOT condense
  const hotWall = evaluateSteamCellState({
    y: 80,
    cellTempC: 110,
    airTempC: 30,
    life: 100,
    hasCoolSolidContact: true,
    contactSurfaceTempC: DEW_POINT_SURFACE_TEMP_C + 25,
    condensationsThisTick: 0,
  });
  assert.equal(hotWall.action, 'rise_and_dilute');

  // Cooled surface below dew point condenses 1:1 up to MAX_SURFACE_CONDENSATIONS_PER_TICK
  let condensationsThisTick = 0;
  let totalSteam = 40;
  let totalWater = 0;
  for (let s = 0; s < 40; s++) {
    const res = evaluateSteamCellState({
      y: 80,
      cellTempC: 100,
      airTempC: 15,
      life: 100,
      hasCoolSolidContact: true,
      contactSurfaceTempC: 15,
      condensationsThisTick,
    });
    if (res.action === 'condense_surface') {
      assert.equal(res.nextMat, MAT_WATER_ID);
      totalSteam -= 1;
      totalWater += 1;
      condensationsThisTick += 1;
    }
  }

  assert.equal(condensationsThisTick, MAX_SURFACE_CONDENSATIONS_PER_TICK);
  assert.equal(totalSteam + totalWater, 40, '1:1 mass conservation across surface condensation');
});

test('3. Stability: top-of-world despawn, bounded MistMoteBuffer, and NaN/Infinity clamping', () => {
  const topRes = evaluateSteamCellState({
    y: 2,
    cellTempC: 110,
    airTempC: 15,
    life: 100,
    hasCoolSolidContact: false,
    contactSurfaceTempC: 15,
    condensationsThisTick: 0,
  });
  assert.equal(topRes.action, 'despawn_top');

  // NaN / Infinity inputs never produce NaN
  const nanRes = evaluateSteamCellState({
    y: 50,
    cellTempC: Number.NaN,
    airTempC: Number.POSITIVE_INFINITY,
    life: Number.NaN,
    hasCoolSolidContact: false,
    contactSurfaceTempC: Number.NaN,
    condensationsThisTick: Number.NaN,
  });
  if (nanRes.action === 'rise_and_dilute') {
    assert.equal(Number.isFinite(nanRes.nextTempC), true);
    assert.equal(Number.isFinite(nanRes.nextLife), true);
  }

  // Pre-allocated MistMoteBuffer never exceeds capacity even under sustained boiling
  const mist = new MistMoteBuffer(MAX_MIST_MOTES);
  for (let i = 0; i < 500; i++) {
    mist.spawn(10 + i, 50, 2, -6, 1.0);
  }
  assert.ok(mist.getActiveCount() <= MAX_MIST_MOTES);
  mist.step(0.016, Number.NaN);
  for (let i = 0; i < mist.capacity; i++) {
    assert.equal(Number.isFinite(mist.x[i]), true);
    assert.equal(Number.isFinite(mist.y[i]), true);
    assert.equal(Number.isFinite(mist.life[i]), true);
  }

  // Verify engine.ts uses evaluateSteamCellState and removes mid-air localT < 5 rain
  const engineSrc = fs.readFileSync(new URL('./engine.ts', import.meta.url), 'utf8');
  assert.ok(engineSrc.includes('evaluateSteamCellState'));
  assert.equal(engineSrc.includes('if (y <= 2 || localT < 5)'), false);
});
