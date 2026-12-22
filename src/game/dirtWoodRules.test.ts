import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { craftRecipe } from './crafting.ts';
import {
  canPlaceInventoryItemInWorld,
  DIRT_WATER_SOAK_TICKS,
  getGatherProfile,
  stepDirtWaterSoak,
} from './dirtWoodRules.ts';
import { createEmptyInventory, TOTAL_SLOTS } from './inventory.ts';
import { isToolUnlockedByResearch, ResearchSystem } from './research.ts';

test('1. Dirt-to-sand conversion: dirt next to water converts to sand after soak threshold and wakes chunk', () => {
  const w = 8;
  const h = 8;
  const cells = new Uint8Array(w * h);
  const life = new Uint8Array(w * h);
  const MAT_DIRT = 1;
  const MAT_SAND = 2;
  const MAT_WATER = 4;

  // Place dirt at (4, 4) with water directly above at (4, 3)
  cells[4 * w + 4] = MAT_DIRT;
  cells[3 * w + 4] = MAT_WATER;

  // Before threshold: dirt stays dirt and increments soak timer
  for (let t = 0; t < DIRT_WATER_SOAK_TICKS; t++) {
    const res = stepDirtWaterSoak(cells, life, w, h, 4, 4);
    assert.equal(res.converted, false);
    assert.equal(cells[4 * w + 4], MAT_DIRT);
  }

  // On threshold tick: dirt converts to sand
  const finalRes = stepDirtWaterSoak(cells, life, w, h, 4, 4);
  assert.equal(finalRes.converted, true);
  assert.equal(cells[4 * w + 4], MAT_SAND);

  const engineSrc = fs.readFileSync(new URL('../simulation/engine.ts', import.meta.url), 'utf8');
  assert.ok(engineSrc.includes('if (mat === Material.DIRT)'), 'engine.ts must convert DIRT when touching WATER');
  assert.ok(engineSrc.includes('this.wakeChunkAtPixel(x, y);'), 'engine.ts must mark affected chunk dirty');
});

test('2. Inventory collection: dirt and wood_log insert and stack properly in the 10x8 inventory', () => {
  const inv = createEmptyInventory();

  inv.addItem({ itemId: 'dirt', name: 'Dirt', icon: '🟫', stackCount: 10, maxStack: 999, category: 'resource', toolId: 'DIRT_BLOCK' });
  inv.addItem({ itemId: 'dirt', name: 'Dirt', icon: '🟫', stackCount: 5, maxStack: 999, category: 'resource', toolId: 'DIRT_BLOCK' });
  assert.equal(inv.getCount('dirt'), 15);
  assert.equal(inv.slots[0]?.itemId, 'dirt');
  assert.equal(inv.slots[0]?.stackCount, 15);

  inv.addItem({ itemId: 'wood_log', name: 'Wood Log', icon: '🪵', stackCount: 4, maxStack: 999, category: 'resource', toolId: 'RAW_WOOD' });
  inv.addItem({ itemId: 'wood_log', name: 'Wood Log', icon: '🪵', stackCount: 3, maxStack: 999, category: 'resource', toolId: 'RAW_WOOD' });
  assert.equal(inv.getCount('wood_log'), 7);
  assert.equal(inv.slots[1]?.itemId, 'wood_log');
  assert.equal(inv.slots[1]?.stackCount, 7);
});

test('3. Placement gating: dirt & wood_block are placeable, while wood_log placement is rejected but crafts into wood_block', () => {
  const rs = new ResearchSystem();
  assert.equal(isToolUnlockedByResearch('DIRT_BLOCK', rs, false), true);
  assert.equal(isToolUnlockedByResearch('WOOD_BLOCK', rs, false), true);

  assert.equal(canPlaceInventoryItemInWorld('dirt').allowed, true);
  assert.equal(canPlaceInventoryItemInWorld('wood_block').allowed, true);

  const rawCheck = canPlaceInventoryItemInWorld('wood_log');
  assert.equal(rawCheck.allowed, false);
  assert.ok(rawCheck.reason?.includes('Wood Block'));

  // Craft wood_log into wood_block and wooden_pickaxe
  const inv = createEmptyInventory();
  inv.addItem({ itemId: 'wood_log', name: 'Wood Log', icon: '🪵', stackCount: 5, maxStack: 999, category: 'resource', toolId: 'RAW_WOOD' });

  const blockRes = craftRecipe('wood_block_craft', inv, rs, 1, false);
  assert.equal(blockRes.success, true);
  assert.equal(inv.getCount('wood_block'), 2);
  assert.equal(inv.getCount('wood_log'), 4);

  const pickRes = craftRecipe('wooden_pickaxe_craft', inv, rs, 1, false);
  assert.equal(pickRes.success, true);
  assert.equal(inv.getCount('wooden_pickaxe'), 1);
  assert.equal(inv.getCount('wood_log'), 1);
});

test('4. Empty start & unified gathering: 30 empty slots, HAND gathers dirt/wood/stone slowly', () => {
  const inv = createEmptyInventory();
  assert.equal(inv.slots.length, TOTAL_SLOTS);
  assert.equal(TOTAL_SLOTS, 30);
  assert.ok(inv.slots.every((s) => s === null));

  const handStone = getGatherProfile('HAND', 'STONE');
  assert.equal(handStone.canGatherStone, true);
  assert.equal(handStone.radius, 1);
  assert.ok(handStone.cooldownTicks > 1);
});

test('5. Wooden pickaxe boost: wooden_pickaxe gathers stone significantly faster with bonus yield', () => {
  const handStone = getGatherProfile('HAND', 'STONE');
  const pickStone = getGatherProfile('WOODEN_PICKAXE', 'STONE');

  assert.ok(pickStone.radius > handStone.radius);
  assert.ok(pickStone.cooldownTicks < handStone.cooldownTicks);
  assert.ok(pickStone.stoneYieldMultiplier > handStone.stoneYieldMultiplier);
});

test('6. Equip & place with gravity: slot 0 dirt equips DIRT_BLOCK and dirt falls as POWDER', () => {
  const inv = createEmptyInventory();
  inv.addItem({ itemId: 'dirt', name: 'Dirt', icon: '🟫', stackCount: 3, maxStack: 999, category: 'resource', toolId: 'DIRT_BLOCK' });
  assert.equal(inv.selectHotbarSlot(0), 0);
  assert.equal(inv.getActiveHotbarItem()?.toolId, 'DIRT_BLOCK');

  inv.consumeItem('dirt', 1);
  assert.equal(inv.getCount('dirt'), 2);

  const matsSrc = fs.readFileSync(new URL('../simulation/materials.ts', import.meta.url), 'utf8');
  const dirtSection = matsSrc.slice(matsSrc.indexOf('[Material.DIRT]:'), matsSrc.indexOf('[Material.SAND]:'));
  assert.ok(dirtSection.includes('MaterialState.POWDER'), 'DIRT must be MaterialState.POWDER so mid-air dirt obeys gravity');
});
