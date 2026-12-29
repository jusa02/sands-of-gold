import assert from 'node:assert/strict';
import test from 'node:test';
import { craftRecipe } from '../game/crafting.ts';
import { InventorySystem, UNLIMITED_MAX_STACK } from '../game/inventory.ts';
import { isToolUnlockedByResearch, ResearchSystem } from '../game/research.ts';
import { getWikiEntry } from '../game/wiki.ts';
import {
  crankHandCrank,
  createHandCrank,
  createWaterwheel,
  HAND_CRANK_DEFAULT_WATTS,
  stepHandCrank,
  stepWaterwheel,
  WATERWHEEL_MAX_WATTS,
} from './earlyGenerators.ts';
import { createFluidVessel, PowerGrid, stepFluidVessel } from './powerSystem.ts';

test('1. Hand-crank bursts: cranking injects bounded power into PowerGrid; releasing decays smoothly to 0', () => {
  const grid = new PowerGrid();
  const crank = createHandCrank('crank1');

  for (let i = 0; i < 10; i++) {
    crankHandCrank(crank);
    const res = stepHandCrank(crank, 0.1, grid);
    grid.step(0.1);
    assert.ok(res.outputW > 0 && res.outputW <= HAND_CRANK_DEFAULT_WATTS);
  }
  assert.ok(grid.supplyW > 0);
  assert.ok(grid.getAvailableEnergyJ() > 0);

  // Release crank -> spin & output decay smoothly to 0 with no NaN
  let prevSpin = crank.spinRate;
  for (let i = 0; i < 30; i++) {
    const res = stepHandCrank(crank, 0.1, grid);
    grid.step(0.1);
    assert.ok(Number.isFinite(res.outputW) && res.outputW >= 0);
    assert.ok(res.spinRate <= prevSpin);
    prevSpin = res.spinRate;
  }
  assert.equal(crank.spinRate, 0);
  assert.equal(crank.outputW, 0);
});

test('2. Waterwheel from falling water / rain: water flux spins up wheel and stopping water spins down smoothly', () => {
  const grid = new PowerGrid();
  const wheel = createWaterwheel('wheel1');

  // Falling water / rain flux spins up wheel
  for (let i = 0; i < 20; i++) {
    const res = stepWaterwheel(wheel, 12, 0.1, grid);
    grid.step(0.1);
    assert.ok(res.outputW > 0 && res.outputW <= WATERWHEEL_MAX_WATTS);
  }
  const peakSpin = wheel.spinRate;
  const peakW = wheel.outputW;
  assert.ok(peakSpin > 0.8 && peakW > WATERWHEEL_MAX_WATTS * 0.8);

  // Brief gap in rain shouldn't drop immediately to 0 (inertia)
  const gapStep = stepWaterwheel(wheel, 0, 0.1, grid);
  assert.ok(gapStep.outputW > 0 && gapStep.spinRate < peakSpin);

  // Sustained dry -> decays smoothly to 0
  for (let i = 0; i < 80; i++) {
    stepWaterwheel(wheel, 0, 0.1, grid);
  }
  assert.equal(wheel.spinRate, 0);
  assert.equal(wheel.outputW, 0);

  // Huge flood clamps safely at WATERWHEEL_MAX_WATTS
  for (let i = 0; i < 40; i++) {
    stepWaterwheel(wheel, 500, 0.1, grid);
  }
  assert.ok(wheel.outputW <= WATERWHEEL_MAX_WATTS);
});

test('3. Closed-loop test: evaporated/condensed water falling onto waterwheel buys a ^1.2 Research Point', () => {
  const grid = new PowerGrid();
  const rs = new ResearchSystem(1000, 1.2);
  const wheel = createWaterwheel('loop_wheel');
  const vessel = createFluidVessel({ id: 'boiler', liquidMassKg: 5, temperatureK: 373.15 });

  // Boil water into steam, condense back, and drive waterwheel with condensed rain flux
  for (let i = 0; i < 60; i++) {
    stepFluidVessel(vessel, 16_000, 0.25);
    const condensedFlux = Math.max(4, vessel.steamMassKg * 20);
    stepWaterwheel(wheel, condensedFlux, 0.25, grid);
    grid.step(0.25);
  }

  assert.ok(grid.getAvailableEnergyJ() >= rs.costForPoint());
  assert.equal(rs.buyResearchPoint(grid), true);
  assert.equal(rs.researchPoints, 1);
});

test('4. Research gating, stability & Wiki: waterwheel gated behind waterwheel_power and safe against NaN', () => {
  const rs = new ResearchSystem();
  const inv = new InventorySystem();
  inv.addItem({ itemId: 'wood_block', name: 'Wood Block', icon: '🪵', stackCount: 10, maxStack: UNLIMITED_MAX_STACK, category: 'block' });
  inv.addItem({ itemId: 'stone', name: 'Stone', icon: '🪨', stackCount: 10, maxStack: UNLIMITED_MAX_STACK, category: 'resource' });
  inv.addItem({ itemId: 'iron_ore', name: 'Iron Ore', icon: '⛓', stackCount: 10, maxStack: UNLIMITED_MAX_STACK, category: 'resource' });
  inv.addItem({ itemId: 'copper_wire', name: 'Copper Wire', icon: '〰', stackCount: 4, maxStack: UNLIMITED_MAX_STACK, category: 'pipe' });

  // HAND_CRANK is Tier 0 free; WATERWHEEL is gated
  assert.equal(isToolUnlockedByResearch('HAND_CRANK', rs, false), true);
  assert.equal(isToolUnlockedByResearch('WATERWHEEL', rs, false), false);
  assert.equal(craftRecipe('hand_crank_craft', inv, rs, 1, false).success, true);
  assert.equal(craftRecipe('waterwheel_craft', inv, rs, 1, false).success, false);

  // Prerequisite enforcement: cannot unlock waterwheel_power before wood_combustion
  rs.researchPoints = 10;
  assert.equal(rs.unlockNode('waterwheel_power'), false);
  assert.equal(rs.unlockNode('wood_combustion'), true);
  assert.equal(rs.unlockNode('waterwheel_power'), true);
  assert.equal(isToolUnlockedByResearch('WATERWHEEL', rs, false), true);
  assert.equal(craftRecipe('waterwheel_craft', inv, rs, 1, false).success, true);

  // NaN / negative guards
  const wheel = createWaterwheel('nan_wheel');
  const res = stepWaterwheel(wheel, Number.NaN, -1);
  assert.ok(Number.isFinite(res.outputW) && res.outputW >= 0);
  assert.ok(Number.isFinite(wheel.totalEnergyJ) && wheel.totalEnergyJ >= 0);

  assert.ok(getWikiEntry('hand_crank'));
  assert.ok(getWikiEntry('waterwheel'));
});
