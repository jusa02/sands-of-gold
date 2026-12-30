import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  FLINT_AND_STEEL_MAX_DURABILITY,
  computeAimedSparkCone,
  computeConditionColor,
} from '../simulation/flintAndSteel.ts';
import { ALL_REGISTERED_ITEMS, InventorySystem, UNLIMITED_MAX_STACK } from './inventory.ts';
import { CRAFTING_RECIPES, craftRecipe } from './crafting.ts';
import { ResearchSystem } from './research.ts';
import { getWikiEntries, getWikiEntry } from './wiki.ts';

test('1. Removal & recipe: fire_striker removed; flint_and_steel crafts from 10 iron_ore at 30/30 durability', () => {
  assert.equal(ALL_REGISTERED_ITEMS.some((i) => i.itemId === 'fire_striker'), false);
  assert.equal(CRAFTING_RECIPES.some((r) => r.id === 'fire_striker_craft'), false);
  assert.equal(getWikiEntries().some((e) => e.id === 'fire_striker'), false);

  const flintItem = ALL_REGISTERED_ITEMS.find((i) => i.itemId === 'flint_and_steel');
  assert.ok(flintItem);
  assert.equal(flintItem.maxStack, 1);
  assert.equal(flintItem.maxDurability, FLINT_AND_STEEL_MAX_DURABILITY);

  const flintRecipe = CRAFTING_RECIPES.find((r) => r.id === 'flint_and_steel_craft');
  assert.ok(flintRecipe);
  assert.deepEqual(flintRecipe.ingredients, [{ itemId: 'iron_ore', amount: 10 }]);
  assert.ok(getWikiEntry('flint_and_steel'));

  const inv = new InventorySystem();
  const rs = new ResearchSystem();
  inv.addItem({
    itemId: 'iron_ore',
    name: 'Iron Ore',
    icon: '🪨',
    stackCount: 9,
    maxStack: UNLIMITED_MAX_STACK,
    category: 'resource',
  });
  const failRes = craftRecipe('flint_and_steel_craft', inv, rs, 1, false);
  assert.equal(failRes.success, false);

  inv.addItem({
    itemId: 'iron_ore',
    name: 'Iron Ore',
    icon: '🪨',
    stackCount: 1,
    maxStack: UNLIMITED_MAX_STACK,
    category: 'resource',
  });
  const okRes = craftRecipe('flint_and_steel_craft', inv, rs, 1, false);
  assert.equal(okRes.success, true);
  assert.equal(inv.getCount('iron_ore'), 0);

  const craftedSlot = inv.slots.find((s) => s?.itemId === 'flint_and_steel');
  assert.ok(craftedSlot);
  assert.equal(craftedSlot.durability, 30);
  assert.equal(craftedSlot.maxDurability, 30);

  // Legacy fire_striker save migration in addItem
  const migratedInv = new InventorySystem();
  migratedInv.addItem({
    itemId: 'fire_striker',
    name: 'Fire Striker',
    icon: '🔥',
    stackCount: 1,
    maxStack: 1,
    category: 'tool',
  });
  assert.equal(migratedInv.slots[0]?.itemId, 'flint_and_steel');
  assert.equal(migratedInv.slots[0]?.durability, 30);
});

test('2. Aimed sparks & 30-use destruction: sparks aim toward cursor and 30th use clears slot', () => {
  const rightSparks = computeAimedSparkCone(10, 10, 20, 10, 4, 155, 0.2);
  assert.equal(rightSparks.length, 4);
  for (const s of rightSparks) {
    assert.ok(Number.isFinite(s.vx) && Number.isFinite(s.vy));
    assert.ok(s.vx > 100);
    assert.ok(Math.abs(s.vy) < 40);
  }

  // Zero-length / NaN cursor guard falls back cleanly without NaN
  const fallbackSparks = computeAimedSparkCone(10, 10, Number.NaN, 10, 3, 155, 0.2);
  assert.equal(fallbackSparks.length, 3);
  for (const s of fallbackSparks) {
    assert.ok(Number.isFinite(s.vx) && Number.isFinite(s.vy));
  }

  const inv = new InventorySystem();
  inv.addItem({
    itemId: 'flint_and_steel',
    name: 'Flint & Steel',
    icon: '🔥',
    stackCount: 1,
    maxStack: 1,
    category: 'tool',
    toolId: 'FLINT_AND_STEEL',
    durability: 30,
    maxDurability: 30,
  });
  inv.selectHotbarSlot(0);

  for (let use = 1; use < 30; use++) {
    const res = inv.consumeActiveSlotDurability(1);
    assert.equal(res.consumed, true);
    assert.equal(res.destroyed, false);
    assert.equal(res.remaining, 30 - use);
    assert.ok(inv.getActiveHotbarItem() !== null);
  }

  const finalRes = inv.consumeActiveSlotDurability(1);
  assert.equal(finalRes.consumed, true);
  assert.equal(finalRes.destroyed, true);
  assert.equal(finalRes.remaining, 0);
  assert.equal(inv.getActiveHotbarItem(), null);

  // Verify main.ts wires FLINT_AND_STEEL aimed spark cone + durability + hotbar sync
  const mainSrc = fs.readFileSync(new URL('../main.ts', import.meta.url), 'utf8');
  assert.ok(mainSrc.includes("activeTool === 'FLINT_AND_STEEL'"));
  assert.ok(mainSrc.includes('computeAimedSparkCone'));
  assert.ok(mainSrc.includes('consumeActiveSlotDurability(1)'));
  assert.ok(mainSrc.includes('syncActiveToolFromHotbar()'));
});

test('3. Color interpolation & non-stacking persistence: smooth green->yellow->red and separate slots', () => {
  const full = computeConditionColor(30, 30);
  assert.equal(full.ratio, 1);
  assert.equal(full.hue, 120);

  const mid = computeConditionColor(15, 30);
  assert.equal(mid.ratio, 0.5);
  assert.equal(mid.hue, 60);

  const low = computeConditionColor(1, 30);
  assert.ok(low.ratio > 0 && low.ratio < 0.05);
  assert.ok(low.hue > 0 && low.hue < 10);

  const empty = computeConditionColor(0, 30);
  assert.equal(empty.ratio, 0);
  assert.equal(empty.hue, 0);

  const nanColor = computeConditionColor(Number.NaN, 30);
  assert.equal(nanColor.ratio, 0);
  assert.equal(nanColor.hue, 0);

  // Non-stacking maxStack === 1 keeps two flint_and_steel tools in separate slots with independent durability
  const inv = new InventorySystem();
  inv.addItem({
    itemId: 'flint_and_steel',
    name: 'Flint & Steel',
    icon: '🔥',
    stackCount: 1,
    maxStack: 1,
    category: 'tool',
    durability: 30,
    maxDurability: 30,
  });
  inv.addItem({
    itemId: 'flint_and_steel',
    name: 'Flint & Steel',
    icon: '🔥',
    stackCount: 1,
    maxStack: 1,
    category: 'tool',
    durability: 12,
    maxDurability: 30,
  });

  assert.equal(inv.slots[0]?.itemId, 'flint_and_steel');
  assert.equal(inv.slots[0]?.durability, 30);
  assert.equal(inv.slots[1]?.itemId, 'flint_and_steel');
  assert.equal(inv.slots[1]?.durability, 12);
});
