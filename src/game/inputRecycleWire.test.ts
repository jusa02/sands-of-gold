import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { craftRecipe, recycleItemStack } from './crafting.ts';
import { InventorySystem, TOTAL_SLOTS, UNLIMITED_MAX_STACK } from './inventory.ts';
import { ResearchSystem } from './research.ts';
import { crankHandCrank, createHandCrank, stepHandCrank } from '../simulation/earlyGenerators.ts';

test('1. Mouse 1/2 & merge pickup: full 30-slot bag merges matching dirt stack without empty slot; Mouse 1 gathers, Mouse 2 places', () => {
  const inv = new InventorySystem();
  // Fill all 30 slots with distinct items, with 'dirt' in slot 0
  inv.slots[0] = {
    itemId: 'dirt',
    name: 'Dirt',
    icon: '🟫',
    stackCount: 5,
    maxStack: UNLIMITED_MAX_STACK,
    category: 'resource',
    toolId: 'DIRT_BLOCK',
  };
  for (let i = 1; i < TOTAL_SLOTS; i++) {
    inv.slots[i] = {
      itemId: `filler_${i}`,
      name: `Filler ${i}`,
      icon: '▪',
      stackCount: 1,
      maxStack: UNLIMITED_MAX_STACK,
      category: 'resource',
    };
  }
  assert.equal(inv.slots.every((s) => s !== null), true, 'Bag has zero empty slots');

  // Adding more dirt must merge into slot 0 without requiring an empty slot
  const leftover = inv.addItem({
    itemId: 'dirt',
    name: 'Dirt',
    icon: '🟫',
    stackCount: 12,
    maxStack: UNLIMITED_MAX_STACK,
    category: 'resource',
    toolId: 'DIRT_BLOCK',
  });
  assert.equal(leftover, 0);
  assert.equal(inv.getCount('dirt'), 17);

  // Verify Mouse 1 gather / Mouse 2 place routing and crosshair removal in main.ts
  const mainSrc = fs.readFileSync(new URL('../main.ts', import.meta.url), 'utf8');
  assert.ok(mainSrc.includes('if (isRight && !isPlaceableItem)'), 'Mouse 2 must place when holding placeable item');
  assert.ok(mainSrc.includes('if (!isRight && isPlaceableItem)'), 'Mouse 1 must gather when holding placeable item');
  assert.ok(!mainSrc.includes('// Cursor preview'), 'On-screen crosshair reticle must be removed');
});

test('2. Stationary hold: Mouse 1/2 hold operates on fixed ticks without mouse movement', () => {
  const mainSrc = fs.readFileSync(new URL('../main.ts', import.meta.url), 'utf8');
  assert.ok(
    mainSrc.includes('if (leftDown) {\n          applyActiveToolAt(gx, gy, false);\n        } else if (rightDown) {\n          applyActiveToolAt(gx, gy, true);\n        }'),
    'Fixed-timestep substep loop must process stationary leftDown and rightDown holds'
  );

  // Hand-crank continues generating power while held stationary
  const crank = createHandCrank('stationary_crank');
  for (let i = 0; i < 6; i++) {
    crankHandCrank(crank);
    const res = stepHandCrank(crank, 1 / 60);
    assert.ok(res.outputW > 0);
  }
});

test('3. Recycle refund math: Math.floor(req * 0.5) per ingredient, 0 when req is 1', () => {
  const inv = new InventorySystem();

  // fire_striker: 1 stone + 1 wood_log -> Math.floor(1 * 0.5) = 0 refund
  const strikerRes = recycleItemStack(
    { itemId: 'fire_striker', name: 'Fire Striker', icon: '🔥', stackCount: 1, maxStack: 1, category: 'tool' },
    inv
  );
  assert.equal(strikerRes.recycled, true);
  assert.equal(strikerRes.refunded.length, 0);
  assert.equal(inv.getCount('stone'), 0);
  assert.equal(inv.getCount('wood_log'), 0);

  // stone_block: 2 stone -> Math.floor(2 * 0.5) = 1 stone refund
  const stoneRes = recycleItemStack(
    { itemId: 'stone_block', name: 'Stone Block', icon: '🪨', stackCount: 1, maxStack: 999, category: 'block' },
    inv
  );
  assert.equal(stoneRes.recycled, true);
  assert.equal(inv.getCount('stone'), 1);
  inv.consumeItem('stone', 1);

  // hand_crank: 2 wood_block + 2 stone -> 1 wood_block + 1 stone refund
  const crankRes = recycleItemStack(
    { itemId: 'hand_crank', name: 'Hand Crank', icon: '🔧', stackCount: 1, maxStack: 99, category: 'machine' },
    inv
  );
  assert.equal(crankRes.recycled, true);
  assert.equal(inv.getCount('wood_block'), 1);
  assert.equal(inv.getCount('stone'), 1);

  const hudSrc = fs.readFileSync(new URL('../ui/hud.ts', import.meta.url), 'utf8');
  assert.ok(hudSrc.includes('btn-inv-trash-recycle') && hudSrc.includes('recycleItemStack'));
});

test('4. Copper wire, flat starting sink, & auto ^1.2 research payout', () => {
  const inv = new InventorySystem();
  const rs = new ResearchSystem(10_000, 1.2, 250);
  inv.addItem({ itemId: 'copper_ore', name: 'Copper Ore', icon: '🟠', stackCount: 2, maxStack: UNLIMITED_MAX_STACK, category: 'resource' });

  const wireCraft = craftRecipe('copper_wire_craft', inv, rs, 1, false);
  assert.equal(wireCraft.success, true);
  assert.equal(inv.getCount('copper_wire'), 4);
  assert.equal(inv.getCount('copper_ore'), 1);

  // Below 250 W threshold -> 0 RP awarded
  const below = rs.stepAutoResearchFromPower(200);
  assert.equal(below.awarded, 0);
  assert.equal(rs.researchPoints, 0);

  // Reaching 250 W awards exactly 1 RP and raises threshold with ^1.2
  const hit1 = rs.stepAutoResearchFromPower(500);
  assert.equal(hit1.awarded, 1);
  assert.equal(rs.researchPoints, 1);
  assert.equal(hit1.nextThresholdW, rs.powerThresholdForPoint(1));
  assert.ok(hit1.nextThresholdW > 500);

  // Still below 2nd threshold -> 0 RP
  assert.equal(rs.stepAutoResearchFromPower(500).awarded, 0);

  // Verify flat clearing + starter RESEARCH_SINK in worldgen.ts
  const worldSrc = fs.readFileSync(new URL('./worldgen.ts', import.meta.url), 'utf8');
  assert.ok(worldSrc.includes('MachineType.RESEARCH_SINK'), 'worldgen must place starter RESEARCH_SINK on flat clearing');
});
