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

  // Insulated tank (cost 4 insulation_block, 4 SEAL_WALL, 4 copper_ore) -> refunds 2 of each
  const tankRecycle = recycleItemStack(
    { itemId: 'insulated_tank', name: 'Insulated Tank', icon: '🛢', stackCount: 1, maxStack: 99, category: 'machine', toolId: 'INSULATED_TANK' },
    bag
  );
  assert.equal(tankRecycle.recycled, true);
  assert.equal(bag.getCount('insulation_block'), 2);
  assert.equal(bag.getCount('SEAL_WALL'), 2);
  assert.equal(bag.getCount('copper_ore'), 2);

  // Flint & Steel (cost 10 iron_ore) -> refunds 5 iron_ore
  const flintRecycle = recycleItemStack(
    { itemId: 'flint_and_steel', name: 'Flint & Steel', icon: '🔥', stackCount: 1, maxStack: 1, category: 'tool', toolId: 'FLINT_AND_STEEL', durability: 30, maxDurability: 30 },
    bag
  );
  assert.equal(flintRecycle.recycled, true);
  assert.equal(bag.getCount('iron_ore'), 5);

  // Wood block (cost 1 wood_log) -> refunds 0
  const woodRecycle = recycleItemStack(
    { itemId: 'wood_block', name: 'Wood Block', icon: '🟫', stackCount: 1, maxStack: 99, category: 'block', toolId: 'WOOD_BLOCK' },
    bag
  );
  assert.equal(woodRecycle.recycled, true);
  assert.equal(woodRecycle.refunded.length, 0);
});

test('3. Bulk crafting affordability: Shift (x10) and Ctrl (x100) cap cleanly to maxAffordable with no NaN', () => {
  const bag = new InventorySystem();
  const rs = new ResearchSystem();
  const crankRecipe = CRAFTING_RECIPES.find((r) => r.id === 'hand_crank_craft')!;

  // 15 wood_block + 15 stone -> maxAffordable is floor(15 / 2) = 7
  bag.addItem({ itemId: 'wood_block', name: 'Wood Block', icon: '🟫', stackCount: 15, maxStack: Number.MAX_SAFE_INTEGER, category: 'block' });
  bag.addItem({ itemId: 'stone', name: 'Stone', icon: '🪨', stackCount: 15, maxStack: Number.MAX_SAFE_INTEGER, category: 'resource' });

  const shiftBatch = resolveCraftBatchCount(crankRecipe, bag, rs, { shiftKey: true }, false);
  assert.equal(shiftBatch.requested, 10);
  assert.equal(shiftBatch.executed, 7);

  const ctrlBatch = resolveCraftBatchCount(crankRecipe, bag, rs, { ctrlKey: true }, false);
  assert.equal(ctrlBatch.requested, 100);
  assert.equal(ctrlBatch.executed, 7);

  const res = craftRecipe(crankRecipe.id, bag, rs, ctrlBatch.executed, false);
  assert.equal(res.success, true);
  assert.equal(res.produced, 7);
  assert.equal(bag.getCount('stone'), 1);
  assert.equal(bag.getCount('hand_crank'), 7);
});
