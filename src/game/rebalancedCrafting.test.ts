import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CRAFTING_RECIPES,
  craftRecipe,
  recycleItemStack,
  resolveCraftBatchCount,
} from './crafting.ts';
import { InventorySystem } from './inventory.ts';
import { ResearchSystem } from './research.ts';

test('1. Heavier recipe enforcement: rejects short ingredients and consumes new ratios cleanly', () => {
  const bag = new InventorySystem();
  const rs = new ResearchSystem();
  rs.unlockAll();

  // Stone block requires 5 stone -> 1
  bag.addItem({ itemId: 'stone', name: 'Stone', icon: '🪨', stackCount: 4, maxStack: Number.MAX_SAFE_INTEGER, category: 'resource' });
  assert.equal(craftRecipe('stone_block_craft', bag, rs, 1, false).success, false);

  bag.addItem({ itemId: 'stone', name: 'Stone', icon: '🪨', stackCount: 1, maxStack: Number.MAX_SAFE_INTEGER, category: 'resource' });
  assert.equal(craftRecipe('stone_block_craft', bag, rs, 1, false).success, true);
  assert.equal(bag.getCount('stone'), 0);
  assert.equal(bag.getCount('stone_block'), 1);

  // Concrete requires 4 cement_powder + 4 sand + 4 stone + 2 water -> 4 SEAL_WALL
  bag.addItem({ itemId: 'cement_powder', name: 'Cement Powder', icon: '🌫', stackCount: 4, maxStack: Number.MAX_SAFE_INTEGER, category: 'resource' });
  bag.addItem({ itemId: 'sand', name: 'Sand', icon: '🟨', stackCount: 4, maxStack: Number.MAX_SAFE_INTEGER, category: 'resource' });
  bag.addItem({ itemId: 'stone', name: 'Stone', icon: '🪨', stackCount: 3, maxStack: Number.MAX_SAFE_INTEGER, category: 'resource' }); // 1 short
  bag.addItem({ itemId: 'water', name: 'Water', icon: '🪣', stackCount: 2, maxStack: Number.MAX_SAFE_INTEGER, category: 'resource' });
  assert.equal(craftRecipe('concrete_batch', bag, rs, 1, false).success, false);

  bag.addItem({ itemId: 'stone', name: 'Stone', icon: '🪨', stackCount: 1, maxStack: Number.MAX_SAFE_INTEGER, category: 'resource' });
  const cRes = craftRecipe('concrete_batch', bag, rs, 1, false);
  assert.equal(cRes.success, true);
  assert.equal(cRes.produced, 4);
  assert.equal(bag.getCount('SEAL_WALL'), 4);
});

test('2. Recycling scales with new costs: refunds floor(cost * 0.5) per ingredient and 0 for cost 1', () => {
  const bag = new InventorySystem();

  // Stone block (cost 5 stone) -> refunds floor(5 * 0.5) = 2 stone
  const stoneBlockRecycle = recycleItemStack(
    { itemId: 'stone_block', name: 'Stone Block', icon: '🪨', stackCount: 1, maxStack: 999, category: 'block', toolId: 'STONE_BLOCK' },
    bag
  );
  assert.equal(stoneBlockRecycle.recycled, true);
  assert.equal(bag.getCount('stone'), 2);

  // Insulated tank (cost 4 insulation_block, 4 SEAL_WALL, 4 copper_ore) -> refunds 2 of each
  const tankRecycle = recycleItemStack(
    { itemId: 'insulated_tank', name: 'Insulated Tank', icon: '🛢', stackCount: 1, maxStack: 99, category: 'machine', toolId: 'INSULATED_TANK' },
    bag
  );
  assert.equal(tankRecycle.recycled, true);
  assert.equal(bag.getCount('insulation_block'), 2);
  assert.equal(bag.getCount('SEAL_WALL'), 2);
  assert.equal(bag.getCount('copper_ore'), 2);

  // Fire striker (cost 1 stone, 1 wood_log) -> refunds 0 of each
  const strikerRecycle = recycleItemStack(
    { itemId: 'fire_striker', name: 'Fire Striker', icon: '🔥', stackCount: 1, maxStack: 1, category: 'tool', toolId: 'FIRE_STRIKER' },
    bag
  );
  assert.equal(strikerRecycle.recycled, true);
  assert.equal(strikerRecycle.refunded.length, 0);
});

test('3. Bulk crafting affordability: Shift (x10) and Ctrl (x100) cap cleanly to maxAffordable with no NaN', () => {
  const bag = new InventorySystem();
  const rs = new ResearchSystem();
  const stoneRecipe = CRAFTING_RECIPES.find((r) => r.id === 'stone_block_craft')!;

  // 37 stone -> maxAffordable is floor(37 / 5) = 7
  bag.addItem({ itemId: 'stone', name: 'Stone', icon: '🪨', stackCount: 37, maxStack: Number.MAX_SAFE_INTEGER, category: 'resource' });

  const shiftBatch = resolveCraftBatchCount(stoneRecipe, bag, rs, { shiftKey: true }, false);
  assert.equal(shiftBatch.requested, 10);
  assert.equal(shiftBatch.executed, 7);

  const ctrlBatch = resolveCraftBatchCount(stoneRecipe, bag, rs, { ctrlKey: true }, false);
  assert.equal(ctrlBatch.requested, 100);
  assert.equal(ctrlBatch.executed, 7);

  const res = craftRecipe(stoneRecipe.id, bag, rs, ctrlBatch.executed, false);
  assert.equal(res.success, true);
  assert.equal(res.produced, 7);
  assert.equal(bag.getCount('stone'), 2);
  assert.equal(bag.getCount('stone_block'), 7);
});
