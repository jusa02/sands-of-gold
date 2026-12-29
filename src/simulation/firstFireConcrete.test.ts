import assert from 'node:assert/strict';
import test from 'node:test';
import {
  craftRecipe,
  createFuelBurnInstance,
  FUEL_PROFILES,
  getCraftableRecipes,
  stepFuelBurnInstance,
} from '../game/crafting.ts';
import { InventorySystem, UNLIMITED_MAX_STACK } from '../game/inventory.ts';
import { ResearchSystem } from '../game/research.ts';
import { getWikiEntry } from '../game/wiki.ts';
import {
  CALCINATION_TEMP_C,
  createCalcinationState,
  createConcreteMixTile,
  loadLimestoneForCalcination,
  stepConcreteCuring,
  stepLimestoneCalcination,
  tryStrikeFireAtCell,
} from './firstFireConcrete.ts';

test('1. Ignition & kindling: fire_striker ignites leaves quickly; wood sustains heat longer per 1 kg baseline', () => {
  const inv = new InventorySystem();
  const rs = new ResearchSystem();
  inv.addItem({ itemId: 'stone', name: 'Stone', icon: '🪨', stackCount: 1, maxStack: UNLIMITED_MAX_STACK, category: 'resource' });
  inv.addItem({ itemId: 'wood_log', name: 'Wood Log', icon: '🪵', stackCount: 1, maxStack: UNLIMITED_MAX_STACK, category: 'resource' });

  // Tier 0 fire_striker crafts with no research required
  const craftRes = craftRecipe('fire_striker_craft', inv, rs, 1, false);
  assert.equal(craftRes.success, true);
  assert.equal(inv.getCount('fire_striker'), 1);

  const w = 10;
  const h = 10;
  const cells = new Uint8Array(w * h);
  const life = new Uint8Array(w * h);
  cells[4 * w + 4] = 28; // LEAF
  cells[4 * w + 8] = 19; // WOOD_LOG

  const leafStrike = tryStrikeFireAtCell(cells, life, w, h, 4, 4, 1);
  const woodStrike = tryStrikeFireAtCell(cells, life, w, h, 8, 4, 1);
  assert.equal(leafStrike.ignitedLeaves, 1);
  assert.equal(woodStrike.ignitedWood, 1);
  assert.equal(cells[4 * w + 4], 27); // BURNING_WOOD
  assert.equal(cells[4 * w + 8], 27); // BURNING_WOOD
  assert.ok(life[4 * w + 4] < life[4 * w + 8], 'Leaves must burn much shorter than wood');

  const leafBurn = createFuelBurnInstance('leaves', 1);
  const woodBurn = createFuelBurnInstance('wood_log', 1);
  for (let i = 0; i < 20; i++) {
    stepFuelBurnInstance(leafBurn, 0.5); // 10s total
    stepFuelBurnInstance(woodBurn, 0.5);
  }
  assert.equal(leafBurn.depleted, true);
  assert.equal(woodBurn.depleted, false);
  assert.ok(FUEL_PROFILES.wood_log.burnDurationS > FUEL_PROFILES.leaves.burnDurationS);
});

test('2. Calcination & under-heating: losing heat preserves partial progress and completion outputs cement_powder', () => {
  const kiln = createCalcinationState(0);
  loadLimestoneForCalcination(kiln, 2);
  assert.equal(kiln.limestoneUnits, 2);

  // Heat below threshold -> zero progress, zero loss
  const coldStep = stepLimestoneCalcination(kiln, CALCINATION_TEMP_C - 50, 1.0);
  assert.equal(coldStep.isHeating, false);
  assert.equal(kiln.calcinationProgress, 0);
  assert.equal(kiln.limestoneUnits, 2);

  // Heat at calcinationTempC for half the required duration (0.5s steps)
  let halfStep = { completedUnits: 0, progress: 0, isHeating: false };
  for (let i = 0; i < 6; i++) {
    halfStep = stepLimestoneCalcination(kiln, CALCINATION_TEMP_C, 0.5);
  }
  assert.equal(halfStep.isHeating, true);
  assert.ok(kiln.calcinationProgress > 0.45 && kiln.calcinationProgress < 0.55);
  assert.equal(kiln.cementPowderOut, 0);

  // Fire dies out mid-way -> partial progress and limestone preserved
  stepLimestoneCalcination(kiln, 120, 0.5);
  stepLimestoneCalcination(kiln, 25, 0.5);
  assert.ok(kiln.calcinationProgress > 0.45, 'Partial calcination progress must be preserved');
  assert.equal(kiln.limestoneUnits, 2, 'Limestone must not be deleted when fire dies out');

  // Resume heating to finish first unit
  let totalCompleted = 0;
  for (let i = 0; i < 7; i++) {
    totalCompleted += stepLimestoneCalcination(kiln, CALCINATION_TEMP_C, 0.5).completedUnits;
  }
  assert.equal(totalCompleted, 1);
  assert.equal(kiln.cementPowderOut, 1);
  assert.equal(kiln.limestoneUnits, 1);
});

test('3. Research-gated batching: concrete_batch blocked until Concrete Batching unlocked and ingredients held', () => {
  const inv = new InventorySystem();
  const rs = new ResearchSystem();
  inv.addItem({ itemId: 'cement_powder', name: 'Cement Powder', icon: '🌫', stackCount: 4, maxStack: UNLIMITED_MAX_STACK, category: 'resource' });
  inv.addItem({ itemId: 'sand', name: 'Sand', icon: '🟨', stackCount: 4, maxStack: UNLIMITED_MAX_STACK, category: 'resource' });
  inv.addItem({ itemId: 'stone', name: 'Stone', icon: '🪨', stackCount: 4, maxStack: UNLIMITED_MAX_STACK, category: 'resource' });
  inv.addItem({ itemId: 'water', name: 'Water', icon: '🪣', stackCount: 2, maxStack: UNLIMITED_MAX_STACK, category: 'resource' });

  // Blocked before research
  assert.equal(getCraftableRecipes(inv, rs, false).some((c) => c.recipe.id === 'concrete_batch'), false);
  assert.equal(craftRecipe('concrete_batch', inv, rs, 1, false).success, false);

  // Unlock wood_combustion -> concrete_batching
  rs.researchPoints = 10;
  assert.equal(rs.unlockNode('wood_combustion'), true);
  assert.equal(rs.unlockNode('concrete_batching'), true);

  const craftable = getCraftableRecipes(inv, rs, false);
  assert.ok(craftable.some((c) => c.recipe.id === 'concrete_batch'));

  const res = craftRecipe('concrete_batch', inv, rs, 1, false);
  assert.equal(res.success, true);
  assert.equal(inv.getCount('SEAL_WALL'), 4);
  assert.equal(inv.getCount('cement_powder'), 0);
  assert.equal(inv.getCount('sand'), 0);
  assert.equal(inv.getCount('stone'), 0);
  assert.equal(inv.getCount('water'), 0);
});

test('4. Stability & Wiki sync: no NaN/negative progress and Wiki entries match live constants', () => {
  const kiln = createCalcinationState(1);
  stepLimestoneCalcination(kiln, Number.NaN, -5);
  assert.ok(Number.isFinite(kiln.calcinationProgress) && kiln.calcinationProgress >= 0);
  assert.equal(kiln.limestoneUnits, 1);

  const mix = createConcreteMixTile(2.0);
  mix.cured = false;
  stepConcreteCuring(mix, 1.0);
  assert.equal(mix.cured, false);
  stepConcreteCuring(mix, 1.0);
  assert.equal(mix.cured, true);

  assert.ok(getWikiEntry('fire_striker'));
  assert.ok(getWikiEntry('cement_powder'));
  assert.ok(getWikiEntry('limestone')?.getLiveStats().some((s) => s.value.includes(String(CALCINATION_TEMP_C))));
});
