import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { craftRecipe, getCraftableRecipes } from './crafting.ts';
import {
  BAG_COLS,
  BAG_ROWS,
  formatStackCount,
  HOTBAR_SIZE,
  InventorySystem,
  TOTAL_SLOTS,
  UNLIMITED_MAX_STACK,
} from './inventory.ts';
import { ResearchSystem } from './research.ts';

test('1. Prerequisite-gated research tree: child nodes blocked until parent unlocked, pruned on load, SVG edges in HUD', () => {
  const rs = new ResearchSystem();
  rs.researchPoints = 20;

  // concrete_batching requires wood_combustion
  assert.equal(rs.hasMetPrerequisites('concrete_batching'), false);
  assert.deepEqual(rs.getUnmetPrerequisites('concrete_batching'), ['wood_combustion']);
  assert.equal(rs.unlockNode('concrete_batching'), false);

  // Unlock parent first -> child becomes unlockable
  assert.equal(rs.unlockNode('wood_combustion'), true);
  assert.equal(rs.hasMetPrerequisites('concrete_batching'), true);
  assert.equal(rs.unlockNode('concrete_batching'), true);

  // Save/load prunes orphaned child if parent was not unlocked
  const loaded = new ResearchSystem();
  loaded.fromJSON({
    researchPoints: 5,
    unlockedNodeIds: ['thermal_insulation'], // missing concrete_batching & wood_combustion
  });
  assert.equal(loaded.isUnlocked('thermal_insulation'), false);

  const hudSrc = fs.readFileSync(new URL('../ui/hud.ts', import.meta.url), 'utf8');
  assert.ok(hudSrc.includes('research-tree-svg') && hudSrc.includes('<path'), 'HUD must render SVG prerequisite edges');
});

test('2. 10x3 inventory: 30 slots total, unified row 0-9 hotbar, legacy 10x8 migration preserves overflow items', () => {
  assert.equal(BAG_COLS, 10);
  assert.equal(BAG_ROWS, 2);
  assert.equal(TOTAL_SLOTS, 30);

  const inv = new InventorySystem();
  assert.equal(inv.slots.length, 30);
  assert.equal(HOTBAR_SIZE, 10);

  // Simulate legacy 80-slot save with an item in slot 65 (row 7)
  const legacySlots = new Array(80).fill(null);
  legacySlots[65] = {
    itemId: 'dirt',
    name: 'Dirt',
    icon: '🟫',
    stackCount: 42,
    maxStack: 999,
    category: 'block',
  };
  const migrated = new InventorySystem();
  migrated.fromJSON({ activeHotbarIndex: 0, slots: legacySlots });
  assert.equal(migrated.slots.length, 30);
  assert.equal(migrated.getCount('dirt'), 42, 'Overflow item from legacy row 7 must migrate into 10x3 bag');
});

test('3. Terraria-style contextual crafting: getCraftableRecipes filters by held items & research and deducts ingredients', () => {
  const inv = new InventorySystem();
  const rs = new ResearchSystem();

  // Empty inventory -> no craftable recipes
  assert.equal(getCraftableRecipes(inv, rs, false).length, 0);

  // Add wood_log -> wood_block becomes craftable (wooden_pickaxe removed)
  inv.addItem({
    itemId: 'wood_log',
    name: 'Wood Log',
    icon: '🪵',
    stackCount: 6,
    maxStack: UNLIMITED_MAX_STACK,
    category: 'resource',
  });
  const craftable = getCraftableRecipes(inv, rs, false);
  const ids = craftable.map((c) => c.recipe.id);
  assert.equal(ids.includes('wooden_pickaxe_craft'), false);
  assert.ok(ids.includes('wood_block_craft'));

  const res = craftRecipe('wood_block_craft', inv, rs, 1, false);
  assert.equal(res.success, true);
  assert.equal(inv.getCount('wood_block'), 2);
  assert.equal(inv.getCount('wood_log'), 5);

  const hudSrc = fs.readFileSync(new URL('../ui/hud.ts', import.meta.url), 'utf8');
  assert.ok(hudSrc.includes('terraria-craft-panel') && hudSrc.includes('getCraftableRecipes'));
});

test('4. Scoop removed & unlimited slot quantities: >99,999 items in single slot, clean formatting, no SHOVEL', () => {
  const inv = new InventorySystem();
  inv.addItem({
    itemId: 'dirt',
    name: 'Dirt',
    icon: '🟫',
    stackCount: 150000,
    maxStack: 999,
    category: 'block',
  });
  assert.equal(inv.slots[0]?.stackCount, 150000, 'Single slot should hold >99,999 items without spilling');
  assert.equal(inv.slots[1], null);

  assert.equal(formatStackCount(150000), '150k');
  assert.equal(formatStackCount(1500000), '1.5M');
  assert.equal(formatStackCount(NaN), '0');

  const stateSrc = fs.readFileSync(new URL('./state.ts', import.meta.url), 'utf8');
  const hudSrc = fs.readFileSync(new URL('../ui/hud.ts', import.meta.url), 'utf8');
  const mainSrc = fs.readFileSync(new URL('../main.ts', import.meta.url), 'utf8');
  assert.ok(!stateSrc.includes('shovelBuffer'), 'shovelBuffer must be removed from state.ts');
  assert.ok(!hudSrc.includes('scoop-bar'), 'scoop-bar must be removed from hud.ts');
  assert.ok(!mainSrc.includes('shovelBuffer'), 'shovelBuffer must be removed from main.ts');
});
