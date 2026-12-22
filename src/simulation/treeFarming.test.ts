import assert from 'node:assert/strict';
import test from 'node:test';
import { collectMinedMaterialsIntoBag } from '../game/dirtWoodRules.ts';
import { InventorySystem } from '../game/inventory.ts';
import { getWikiEntry } from '../game/wiki.ts';
import {
  SAPLING_BASE_GROW_SECONDS,
  SAPLING_DROP_CHANCE,
  SAPLING_MAX_TEMP_C,
  SAPLING_MIN_TEMP_C,
  SAPLING_MOISTURE_MULTIPLIER,
  TreeFarmManager,
} from './treeFarming.ts';

test('1. Sapling drops: gathering leaves awards sapling items into 10x3 inventory per drop chance', () => {
  const inv = new InventorySystem();
  // Roll < 0.25 drops sapling; roll >= 0.25 does not
  let calls = 0;
  const detRand = () => (calls++ % 4 === 0 ? 0.1 : 0.9);
  collectMinedMaterialsIntoBag([28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28], inv, 1, detRand, SAPLING_DROP_CHANCE);
  assert.equal(inv.getCount('leaves'), 4);
  assert.equal(inv.getCount('sapling'), 1);
  assert.ok(getWikiEntry('sapling'));
});

test('2. Planting & uprooting: sapling plants only on dirt, rejects sand/stone, and uproots if dirt turns to sand or breaks', () => {
  const w = 20;
  const h = 20;
  const cells = new Uint8Array(w * h);
  const farm = new TreeFarmManager();

  // Floor at y=15: dirt at x=5, sand at x=8, stone at x=11
  cells[15 * w + 5] = 1; // DIRT
  cells[15 * w + 8] = 2; // SAND
  cells[15 * w + 11] = 8; // STONE

  assert.equal(farm.canPlantAt(cells, w, h, 8, 14).allowed, false);
  assert.equal(farm.canPlantAt(cells, w, h, 11, 14).allowed, false);
  assert.equal(farm.plantSapling(cells, w, h, 8, 14), false);

  assert.equal(farm.canPlantAt(cells, w, h, 5, 14).allowed, true);
  assert.equal(farm.plantSapling(cells, w, h, 5, 14), true);
  assert.equal(cells[14 * w + 5], 12); // SEED
  assert.equal(farm.saplings.size, 1);

  // Convert dirt below to sand -> sapling uproots cleanly
  cells[15 * w + 5] = 2; // SAND
  let uprootedCount = 0;
  const res = farm.stepSaplings(
    cells,
    w,
    h,
    1.0,
    () => 20,
    () => false,
    undefined,
    () => uprootedCount++
  );
  assert.equal(res.uprooted, 1);
  assert.equal(uprootedCount, 1);
  assert.equal(farm.saplings.size, 0);
  assert.equal(cells[14 * w + 5], 0); // EMPTY
});

test('3. Growth & rain boost: temperature window, rain acceleration, clearance check, and tree generation', () => {
  const w = 40;
  const h = 40;
  const cells = new Uint8Array(w * h);
  const farm = new TreeFarmManager();

  cells[35 * w + 15] = 1; // DIRT
  cells[35 * w + 25] = 1; // DIRT
  assert.equal(farm.plantSapling(cells, w, h, 15, 34), true);
  assert.equal(farm.plantSapling(cells, w, h, 25, 34), true);

  // Outside temperature window (< 5°C or > 45°C) pauses growth
  farm.stepSaplings(cells, w, h, 5.0, () => SAPLING_MIN_TEMP_C - 2, () => false);
  assert.equal(farm.saplings.get('15,34')?.growthProgress, 0);
  farm.stepSaplings(cells, w, h, 5.0, () => SAPLING_MAX_TEMP_C + 5, () => false);
  assert.equal(farm.saplings.get('15,34')?.growthProgress, 0);

  // Rain boosts growth by SAPLING_MOISTURE_MULTIPLIER
  const dryFarm = new TreeFarmManager();
  const dryCells = new Uint8Array(w * h);
  dryCells[35 * w + 15] = 1;
  dryFarm.plantSapling(dryCells, w, h, 15, 34);
  dryFarm.stepSaplings(dryCells, w, h, 5.0, () => 22, () => false);
  const dryProgress = dryFarm.saplings.get('15,34')!.growthProgress;

  farm.stepSaplings(cells, w, h, 5.0, () => 22, () => true);
  const rainProgress = farm.saplings.get('15,34')!.growthProgress;
  assert.ok(Math.abs(rainProgress - dryProgress * SAPLING_MOISTURE_MULTIPLIER) < 1e-6);

  // Block overhead at x=25 -> holds at 1.0 until cleared
  cells[28 * w + 25] = 8; // STONE overhead
  let grown = 0;
  for (let i = 0; i < 5; i++) {
    grown += farm.stepSaplings(cells, w, h, SAPLING_BASE_GROW_SECONDS / 3, () => 22, () => true).grown;
  }
  assert.equal(grown, 1, 'Unblocked sapling at x=15 should grow into a tree');
  assert.equal(cells[34 * w + 15], 19, 'Trunk wood_log must be placed at sapling origin');
  assert.ok(farm.saplings.get('25,34')?.growthProgress === 1.0, 'Blocked sapling holds at 1.0');

  // Clear overhead block at x=25 -> grows immediately on next step
  cells[28 * w + 25] = 0;
  const afterClear = farm.stepSaplings(cells, w, h, 1.0, () => 22, () => false);
  assert.equal(afterClear.grown, 1);
  assert.equal(cells[34 * w + 25], 19);

  // NaN dt guard
  farm.stepSaplings(cells, w, h, Number.NaN, () => Number.NaN, () => false);
});
