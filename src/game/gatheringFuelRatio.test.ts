import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {
  craftRecipe,
  createFuelBurnInstance,
  FUEL_PROFILES,
  getCraftableRecipes,
  stepFuelBurnInstance,
  WOOD_BURN_SECONDS_PER_KG,
} from './crafting.ts';
import { canPlaceInventoryItemInWorld, collectMinedMaterialsIntoBag } from './dirtWoodRules.ts';
import { InventorySystem, UNLIMITED_MAX_STACK } from './inventory.ts';
import { ResearchSystem } from './research.ts';

test('1. Wood ratio: crafting wood_block once deducts 1 wood_log and adds 2 wood_block', () => {
  const inv = new InventorySystem();
  const rs = new ResearchSystem();
  inv.addItem({
    itemId: 'wood_log',
    name: 'Wood Log',
    icon: '🪵',
    stackCount: 3,
    maxStack: UNLIMITED_MAX_STACK,
    category: 'resource',
    toolId: 'RAW_WOOD',
  });

  const craftable = getCraftableRecipes(inv, rs, false);
  const woodRec = craftable.find((c) => c.recipe.id === 'wood_block_craft');
  assert.ok(woodRec, 'wood_block_craft should be craftable');
  assert.equal(woodRec.recipe.outputAmount, 2);
  assert.equal(woodRec.maxBatches, 3);

  const res = craftRecipe('wood_block_craft', inv, rs, 1, false);
  assert.equal(res.success, true);
  assert.equal(inv.getCount('wood_log'), 2);
  assert.equal(inv.getCount('wood_block'), 2);
  assert.equal(canPlaceInventoryItemInWorld('wood_log').allowed, false);
  assert.equal(canPlaceInventoryItemInWorld('wood_block').allowed, true);
});

test('2. Sand & all materials: gathering sand and all world materials adds matching items to inventory', () => {
  const inv = new InventorySystem();
  // Material IDs: SAND=2, DIRT=1, STONE=8, COAL=17, WOOD_LOG=19, LEAF=28, SAND_GRAVEL=21,
  // LIMESTONE=20, IRON_ORE=22, COPPER_ORE=23, SULFUR=24, LEAD_ORE=25, QUARTZ_SILICON=26, GOLD=7
  const mats = [2, 1, 8, 17, 19, 28, 21, 20, 22, 23, 24, 25, 26, 7];
  const added = collectMinedMaterialsIntoBag(mats, inv, 1, () => 0.99);
  assert.equal(added, mats.length);
  assert.equal(inv.getCount('sand'), 1, 'Sand must be collected into inventory');
  assert.equal(inv.getCount('dirt'), 1);
  assert.equal(inv.getCount('stone'), 1);
  assert.equal(inv.getCount('COAL'), 1);
  assert.equal(inv.getCount('wood_log'), 1);
  assert.equal(inv.getCount('leaves'), 1);
  assert.equal(inv.getCount('iron_ore'), 1);
  assert.equal(inv.getCount('copper_ore'), 1);
  assert.equal(inv.getCount('gold_dust'), 1);

  // Additional sand merges into existing sand stack
  collectMinedMaterialsIntoBag([2, 2, 2, 2], inv, 1);
  assert.equal(inv.getCount('sand'), 2);
});

test('3. Leaves gathering & burn rate: leaves drop on gather and burn significantly faster than wood', () => {
  const inv = new InventorySystem();
  collectMinedMaterialsIntoBag([28, 28, 28, 28], inv, 1); // LEAF = 28
  assert.equal(inv.getCount('leaves'), 1);

  assert.ok(FUEL_PROFILES.leaves.burnDurationS < FUEL_PROFILES.wood_log.burnDurationS * 0.25);
  assert.ok(FUEL_PROFILES.leaves.burnRateKgPerS > FUEL_PROFILES.wood_log.burnRateKgPerS);

  const engineSrc = fs.readFileSync(new URL('../simulation/engine.ts', import.meta.url), 'utf8');
  assert.ok(engineSrc.includes('nMat === Material.LEAF ? 16 : 180'), 'Engine must burn LEAF much faster than WOOD_LOG');
});

test('4. Mass-scaled burn duration: 1 kg wood burns for baseline duration and scales predictably with mass', () => {
  assert.equal(FUEL_PROFILES.wood_log.massKg, 1.0);
  assert.equal(FUEL_PROFILES.wood_log.burnDurationS, WOOD_BURN_SECONDS_PER_KG);

  const wood1kg = createFuelBurnInstance('wood_log', 1);
  const wood2kg = createFuelBurnInstance('wood_log', 2);
  const leaves1 = createFuelBurnInstance('leaves', 1);

  const dt = 0.5;
  for (let i = 0; i < 90; i++) {
    stepFuelBurnInstance(wood1kg, dt);
    stepFuelBurnInstance(wood2kg, dt);
    stepFuelBurnInstance(leaves1, dt);
  }

  // After 45s: 1 kg wood is depleted, 2 kg wood still has 1 kg remaining
  assert.equal(wood1kg.depleted, true);
  assert.equal(wood1kg.massKg, 0);
  assert.equal(wood2kg.depleted, false);
  assert.ok(Math.abs(wood2kg.massKg - 1.0) < 1e-6);
  assert.equal(leaves1.depleted, true);
  assert.equal(leaves1.massKg, 0);

  // Finish burning remaining 1 kg of wood2kg
  for (let i = 0; i < 90; i++) {
    const res = stepFuelBurnInstance(wood2kg, dt);
    assert.ok(Number.isFinite(res.remainingMassKg) && res.remainingMassKg >= 0);
    assert.ok(Number.isFinite(res.heatW));
  }
  assert.equal(wood2kg.depleted, true);
  assert.equal(wood2kg.massKg, 0);
});
