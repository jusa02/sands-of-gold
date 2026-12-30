import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { getDeterministicMicroShade } from '../ui/renderDetails.ts';
import { ALL_REGISTERED_ITEMS, InventorySystem, UNLIMITED_MAX_STACK } from './inventory.ts';
import {
  pickupRemovedMachineIntoBag,
  tryConsumeForPlacement,
  tryPlaceMachineFromBagOrEconomy,
} from './machinePlacement.ts';
import { traceWireNetwork } from '../simulation/wireLayer.ts';
import { collectDugMaterialsWithWoodConservation, WoodConservationTracker } from './dirtWoodRules.ts';

function extractMaterialColor(src: string, matKey: string): [number, number, number] {
  const idx = src.indexOf(`[Material.${matKey}]:`);
  assert.ok(idx >= 0, `Missing Material.${matKey}`);
  const slice = src.slice(idx, idx + 400);
  const m = slice.match(/color:\s*\[\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\]/);
  assert.ok(m, `Missing color for Material.${matKey}`);
  return [Number(m[1]), Number(m[2]), Number(m[3])];
}

test('1. Color check: stone and crushed_stone are non-black and distinct from dark background', () => {
  const materialsSrc = fs.readFileSync(new URL('../simulation/materials.ts', import.meta.url), 'utf8');
  const stoneColor = extractMaterialColor(materialsSrc, 'STONE');
  const crushedColor = extractMaterialColor(materialsSrc, 'CRUSHED_STONE');
  const fineColor = extractMaterialColor(materialsSrc, 'FINE_STONE');

  // Non-black RGB channels
  assert.ok(stoneColor[0] >= 110 && stoneColor[1] >= 110 && stoneColor[2] >= 110);
  assert.ok(crushedColor[0] >= 145 && crushedColor[1] >= 145 && crushedColor[2] >= 145);
  assert.ok(fineColor[0] > crushedColor[0]);

  // Crushed stone is lighter than solid stone for clear contrast
  const stoneLuma = stoneColor[0] + stoneColor[1] + stoneColor[2];
  const crushedLuma = crushedColor[0] + crushedColor[1] + crushedColor[2];
  assert.ok(crushedLuma > stoneLuma);

  // CRUSHED_STONE (35) has deterministic speckled highlights
  let sawHighlight = false;
  for (let x = 0; x < 16; x++) {
    if (getDeterministicMicroShade(35, x, 3) >= 12) {
      sawHighlight = true;
      break;
    }
  }
  assert.equal(sawHighlight, true);
});

test('2. Craftable block pickup: placing and harvesting hand_crank, gold_shop, etc. returns 1:1 to 10x3 inventory and clears PowerGrid node', () => {
  const bag = new InventorySystem();
  const handCrankMeta = ALL_REGISTERED_ITEMS.find((i) => i.itemId === 'hand_crank')!;
  const goldShopMeta = ALL_REGISTERED_ITEMS.find((i) => i.itemId === 'gold_shop')!;
  const blowerMeta = ALL_REGISTERED_ITEMS.find((i) => i.itemId === 'BLOWER')!;
  bag.addItem({ ...handCrankMeta, stackCount: 1 });
  bag.addItem({ ...goldShopMeta, stackCount: 1 });
  bag.addItem({ ...blowerMeta, stackCount: 1 });

  const tilesW = 12;
  const tilesH = 6;
  const machines = new Int32Array(tilesW * tilesH);
  const wires = new Uint8Array(tilesW * tilesH);
  // Place RESEARCH_SINK (30) at (0, 2) and wire from (1,2) to (4,2)
  machines[2 * tilesW + 0] = 30;
  for (let x = 1; x <= 4; x++) wires[2 * tilesW + x] = 1;

  const economy = {
    godMode: false,
    canAfford: () => false,
    spendForMachine: () => ({}),
    refund90: () => ({}),
  };
  const grid = {
    tilesW,
    tilesH,
    isTileOccupied: (tx: number, ty: number) => machines[ty * tilesW + tx] !== 0,
    placeMachine: (tx: number, ty: number) => {
      machines[ty * tilesW + tx] = 28; // HAND_CRANK
      return true;
    },
  };

  // Place hand_crank at (5, 2)
  const placeCrank = tryPlaceMachineFromBagOrEconomy({
    tx: 5,
    ty: 2,
    w: 1,
    h: 1,
    toolId: 'HAND_CRANK',
    machineType: 28,
    bag,
    economy,
    grid,
  });
  assert.equal(placeCrank.placed, true);
  assert.equal(bag.getCount('hand_crank'), 0);

  // Connected to Research Sink via wire
  const beforeTrace = traceWireNetwork(
    {
      tilesW,
      tilesH,
      wires,
      isPowerNode: (x, y) => machines[y * tilesW + x] === 28 || machines[y * tilesW + x] === 30,
      isSinkNode: (x, y) => machines[y * tilesW + x] === 30,
      isProducerNode: (x, y) => machines[y * tilesW + x] === 28,
    },
    5,
    2
  );
  assert.equal(beforeTrace.connectedToSink, true);

  // Remove hand_crank -> returns 1 to 10x3 inventory and clears PowerGrid node
  machines[2 * tilesW + 5] = 0;
  const crankPickup = pickupRemovedMachineIntoBag(28, placeCrank.paid, bag, economy);
  assert.equal(crankPickup.addedItem, true);
  assert.equal(crankPickup.itemId, 'hand_crank');
  assert.equal(bag.getCount('hand_crank'), 1);

  const afterTrace = traceWireNetwork(
    {
      tilesW,
      tilesH,
      wires,
      isPowerNode: (x, y) => machines[y * tilesW + x] === 28 || machines[y * tilesW + x] === 30,
      isSinkNode: (x, y) => machines[y * tilesW + x] === 30,
      isProducerNode: (x, y) => machines[y * tilesW + x] === 28,
    },
    5,
    2
  );
  assert.equal(afterTrace.connectedToSink, false);

  // Place and harvest gold_shop (35) and BLOWER (13)
  assert.equal(bag.consumeItem('gold_shop', 1), true);
  assert.equal(bag.getCount('gold_shop'), 0);
  const shopPickup = pickupRemovedMachineIntoBag(35, {}, bag, economy);
  assert.equal(shopPickup.addedItem, true);
  assert.equal(bag.getCount('gold_shop'), 1);

  assert.equal(bag.consumeItem('BLOWER', 1), true);
  const blowerPickup = pickupRemovedMachineIntoBag(13, {}, bag, economy);
  assert.equal(blowerPickup.addedItem, true);
  assert.equal(bag.getCount('BLOWER'), 1);

  // Indestructible RESEARCH_SINK (30) never drops
  const sinkPickup = pickupRemovedMachineIntoBag(30, {}, bag, economy);
  assert.equal(sinkPickup.addedItem, false);

  // main.ts wires pickupRemovedMachineIntoBag in demolishAtTile
  const mainSrc = fs.readFileSync(new URL('../main.ts', import.meta.url), 'utf8');
  assert.ok(mainSrc.includes('pickupRemovedMachineIntoBag'));
});

test('3. No wood duplication: placing N wood_block and mining all cells yields inventoryDelta === 0', () => {
  const bag = new InventorySystem();
  const tracker = new WoodConservationTracker();
  const startWood = 5;
  bag.addItem({
    itemId: 'wood_block',
    name: 'Wood Block',
    icon: '🪵',
    stackCount: startWood,
    maxStack: UNLIMITED_MAX_STACK,
    category: 'block',
    toolId: 'WOOD_BLOCK',
  });

  // Place all 5 wood_block units (each occupying 9 pixels like 3x3 placement)
  const allPlacedIndices: number[][] = [];
  for (let u = 0; u < startWood; u++) {
    assert.equal(tryConsumeForPlacement(bag, 'wood_block', false), true);
    const unitCells: number[] = [];
    const base = u * 100;
    for (let k = 0; k < 9; k++) unitCells.push(base + k);
    tracker.registerPlacedWoodUnit(unitCells);
    allPlacedIndices.push(unitCells);
  }
  assert.equal(bag.getCount('wood_block'), 0);
  assert.equal(bag.getCount('wood_log'), 0);

  // Mine all placed cells 1 pixel at a time (worst-case partial-dig scenario!)
  for (const unitCells of allPlacedIndices) {
    for (const cellIdx of unitCells) {
      collectDugMaterialsWithWoodConservation([19], [cellIdx], bag, tracker, 3);
      // Re-harvesting the same cell index again must yield 0
      collectDugMaterialsWithWoodConservation([19], [cellIdx], bag, tracker, 3);
    }
  }

  const endWood = bag.getCount('wood_block');
  assert.equal(endWood - startWood, 0, 'inventoryDelta must be 0');
  assert.equal(bag.getCount('wood_log'), 0, 'Placed wood_block must not duplicate into wood_log');
  assert.equal(Number.isFinite(endWood), true);

  // Natural tree WOOD_LOG (untracked index) still yields wood_log
  collectDugMaterialsWithWoodConservation([19, 19, 19, 19], [99991, 99992, 99993, 99994], bag, tracker, 1);
  assert.equal(bag.getCount('wood_log'), 1);
});
