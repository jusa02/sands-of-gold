import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { PowerGrid } from '../simulation/powerSystem.ts';
import { craftRecipe } from './crafting.ts';
import { createEmptyInventory, TOTAL_SLOTS } from './inventory.ts';
import { isToolUnlockedByResearch, ResearchSystem } from './research.ts';

test('1. Empty start: fresh inventory has 0 items across all 80 slots, and bare-handed HAND is unlocked', () => {
  const inv = createEmptyInventory();
  assert.equal(inv.slots.length, TOTAL_SLOTS);
  assert.equal(TOTAL_SLOTS, 80);
  for (const s of inv.slots) {
    assert.equal(s, null);
  }

  const rs = new ResearchSystem();
  assert.equal(isToolUnlockedByResearch('HAND', rs, false), true);

  // Bare-handed chopping collects wood_log into empty inventory
  inv.addItem({ itemId: 'wood_log', name: 'Wood Log', icon: '🪵', stackCount: 4, maxStack: 999, category: 'resource' });
  assert.equal(inv.getCount('wood_log'), 4);
});

test('2. Wood recipes: crafting wooden_pickaxe and wood_block consumes wood_log without prior research', () => {
  const inv = createEmptyInventory();
  const rs = new ResearchSystem();
  inv.addItem({ itemId: 'wood_log', name: 'Wood Log', icon: '🪵', stackCount: 4, maxStack: 999, category: 'resource' });

  const pickRes = craftRecipe('wooden_pickaxe_craft', inv, rs, 1, false);
  assert.equal(pickRes.success, true);
  assert.equal(pickRes.produced, 1);
  assert.equal(inv.getCount('wooden_pickaxe'), 1);
  assert.equal(inv.getCount('wood_log'), 1);

  const blockRes = craftRecipe('wood_block_craft', inv, rs, 1, false);
  assert.equal(blockRes.success, true);
  assert.equal(blockRes.produced, 4);
  assert.equal(inv.getCount('wood_block'), 4);
  assert.equal(inv.getCount('wood_log'), 0);
});

test('3. Research gating: technical blocks and machines are locked until researched', () => {
  const inv = createEmptyInventory();
  const rs = new ResearchSystem(1000, 1.2);
  const grid = new PowerGrid();
  grid.setProducer('gen', 200_000);
  grid.step(1.0);

  // Technical blocks & machines are locked initially
  for (const tool of ['BURNER', 'SEAL_WALL', 'INSULATION_BLOCK', 'WIND_TURBINE', 'STEAM_TURBINE', 'PIPE', 'EXPLOSIVE_LAUNCHER']) {
    assert.equal(isToolUnlockedByResearch(tool, rs, false), false, `${tool} should be locked before research`);
  }

  // Concrete recipe is rejected before concrete_batching research
  inv.addItem({ itemId: 'limestone', name: 'Limestone', icon: '⬜', stackCount: 2, maxStack: 999, category: 'resource' });
  inv.addItem({ itemId: 'sand_gravel', name: 'Sand/Gravel', icon: '▒', stackCount: 2, maxStack: 999, category: 'resource' });
  inv.addItem({ itemId: 'water', name: 'Water', icon: '🪣', stackCount: 1, maxStack: 999, category: 'resource' });
  assert.equal(craftRecipe('concrete_batch', inv, rs, 1, false).success, false);

  // Earn RP and unlock wood_combustion -> concrete_batching -> thermal_insulation -> pressurized_steam
  for (let i = 0; i < 9; i++) rs.buyResearchPoint(grid);
  assert.equal(rs.unlockNode('wood_combustion'), true);
  assert.equal(isToolUnlockedByResearch('BURNER', rs, false), true);
  assert.equal(isToolUnlockedByResearch('SEAL_WALL', rs, false), false);

  assert.equal(rs.unlockNode('concrete_batching'), true);
  assert.equal(isToolUnlockedByResearch('SEAL_WALL', rs, false), true);
  assert.equal(craftRecipe('concrete_batch', inv, rs, 1, false).success, true);

  assert.equal(rs.unlockNode('thermal_insulation'), true);
  assert.equal(isToolUnlockedByResearch('INSULATION_BLOCK', rs, false), true);

  assert.equal(rs.unlockNode('pressurized_steam'), true);
  assert.equal(isToolUnlockedByResearch('STEAM_TURBINE', rs, false), true);
  assert.equal(isToolUnlockedByResearch('PIPE', rs, false), true);
});

test('4. Icon bounds: slot icons scale at 0.8x inside inset overflow-hidden slots with no overlap', () => {
  const css = fs.readFileSync(new URL('../style.css', import.meta.url), 'utf8');
  const hud = fs.readFileSync(new URL('../ui/hud.ts', import.meta.url), 'utf8');

  assert.ok(css.includes('transform: scale(0.8);'), 'style.css must scale .slot-icon by 0.8');
  assert.ok(css.includes('overflow: hidden;'), 'style.css .tool-slot must clip overflow cleanly');
  assert.ok(hud.includes('data-icon-scale="0.8"'), 'hud.ts must render slot icons at 0.8x scale');
  assert.ok(hud.includes('max-width:42px'), 'hud.ts label max-width must fit inside 52px slot');
});
