import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { InventorySystem, ALL_REGISTERED_ITEMS, cloneItem } from './inventory.ts';
import {
  findItemIdForTool,
  tryConsumeForPlacement,
  tryPlaceMachineFromBagOrEconomy,
  type EconomyLike,
  type MachinePlacementGrid,
} from './machinePlacement.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '../..');

function makeMockEconomy(godMode = false, affordable = true): EconomyLike {
  return {
    godMode,
    canAfford: () => affordable,
    spendForMachine: () => ({}),
  };
}

function addById(bag: InventorySystem, itemId: string, count: number): void {
  const def = ALL_REGISTERED_ITEMS.find((i) => i.itemId === itemId);
  assert.ok(def, `${itemId} must exist in ALL_REGISTERED_ITEMS`);
  bag.addItem({ ...cloneItem(def), stackCount: count });
}

test('gold_dust is marked placeable, maps to Material.GOLD, and sinks in water', () => {
  const goldDust = ALL_REGISTERED_ITEMS.find((item) => item.itemId === 'gold_dust');
  assert.ok(goldDust, 'gold_dust must exist in ALL_REGISTERED_ITEMS');
  assert.equal(goldDust.isPlaceable, true, 'gold_dust must have isPlaceable: true');
  assert.equal(goldDust.toolId, 'GOLD_DUST');
  assert.equal(findItemIdForTool('GOLD_DUST'), 'gold_dust');

  const mainSrc = fs.readFileSync(path.join(ROOT, 'src/main.ts'), 'utf8');
  assert.match(
    mainSrc,
    /activeTool === 'GOLD_DUST'[\s\S]*?Material\.GOLD/,
    'main.ts must place Material.GOLD when GOLD_DUST is active'
  );

  const materialsSrc = fs.readFileSync(path.join(ROOT, 'src/simulation/materials.ts'), 'utf8');
  const goldDensityMatch = materialsSrc.match(/\[Material\.GOLD\]:\s*\{[^}]*density:\s*(\d+)/);
  const waterDensityMatch = materialsSrc.match(/\[Material\.WATER\]:\s*\{[^}]*density:\s*(\d+)/);
  assert.ok(goldDensityMatch && waterDensityMatch, 'GOLD and WATER densities must be defined');
  assert.ok(
    Number(goldDensityMatch[1]) > Number(waterDensityMatch[1]),
    'GOLD density must exceed WATER density so placed gold_dust sinks in water'
  );

  const bag = new InventorySystem();
  addById(bag, 'gold_dust', 2);
  assert.equal(tryConsumeForPlacement(bag, 'gold_dust', false), true);
  assert.equal(bag.getCount('gold_dust'), 1);
  assert.equal(tryConsumeForPlacement(bag, 'gold_dust', false), true);
  assert.equal(bag.getCount('gold_dust'), 0);
  assert.equal(tryConsumeForPlacement(bag, 'gold_dust', false), false);
});

test('no infinite placement at 0 for hand_crank, slot clears to null, and ghost/tool resets', () => {
  const bag = new InventorySystem();
  addById(bag, 'hand_crank', 1);
  assert.equal(bag.getCount('hand_crank'), 1);

  let placedCalls = 0;
  const grid: MachinePlacementGrid = {
    tilesW: 100,
    tilesH: 100,
    isTileOccupied: () => false,
    placeMachine: () => {
      placedCalls++;
      return true;
    },
  };
  const economy = makeMockEconomy(false, true);

  const first = tryPlaceMachineFromBagOrEconomy({
    tx: 10,
    ty: 10,
    w: 1,
    h: 1,
    toolId: 'HAND_CRANK',
    machineType: 99,
    bag,
    economy,
    grid,
  });
  assert.equal(first.placed, true);
  assert.equal(first.consumedFromBag, true);
  assert.equal(placedCalls, 1);
  assert.equal(bag.getCount('hand_crank'), 0);
  assert.equal(bag.slots[0], null, 'consumed slot must be cleared to null at 0');

  // Second attempt with 0 in bag must fail even if economy.canAfford() returns true
  const second = tryPlaceMachineFromBagOrEconomy({
    tx: 12,
    ty: 10,
    w: 1,
    h: 1,
    toolId: 'HAND_CRANK',
    machineType: 99,
    bag,
    economy,
    grid,
  });
  assert.equal(second.placed, false, 'must reject placement when hand_crank count is 0');
  assert.equal(placedCalls, 1);
  assert.equal(bag.getCount('hand_crank'), 0);

  // Verify state.syncActiveToolFromHotbar() and ghost guard exist in state.ts and main.ts
  const stateSrc = fs.readFileSync(path.join(ROOT, 'src/game/state.ts'), 'utf8');
  assert.match(stateSrc, /syncActiveToolFromHotbar\(\):\s*void/);
  const mainSrc = fs.readFileSync(path.join(ROOT, 'src/main.ts'), 'utf8');
  assert.match(mainSrc, /canShowMachineGhost[\s\S]*?state\.bag\.getCount\(ghostItemId\)\s*>=\s*1/);
  assert.match(mainSrc, /state\.syncActiveToolFromHotbar\(\)/);
});

test('uniform zero-count enforcement for gold_dust and concrete (SEAL_WALL) with no negative or NaN counts', () => {
  const sealWallItemId = findItemIdForTool('SEAL_WALL');
  assert.ok(sealWallItemId, 'SEAL_WALL must map to a registered itemId');

  const bag = new InventorySystem();
  addById(bag, 'gold_dust', 1);
  addById(bag, sealWallItemId, 1);

  assert.equal(tryConsumeForPlacement(bag, 'gold_dust', false), true);
  assert.equal(tryConsumeForPlacement(bag, 'gold_dust', false), false);
  assert.equal(bag.getCount('gold_dust'), 0);

  const economy = makeMockEconomy(false, true);
  const grid: MachinePlacementGrid = {
    tilesW: 100,
    tilesH: 100,
    isTileOccupied: () => false,
    placeMachine: () => true,
  };

  const concreteFirst = tryPlaceMachineFromBagOrEconomy({
    tx: 20,
    ty: 20,
    w: 1,
    h: 1,
    toolId: 'SEAL_WALL',
    machineType: 1,
    bag,
    economy,
    grid,
  });
  assert.equal(concreteFirst.placed, true);
  assert.equal(bag.getCount(sealWallItemId), 0);

  const concreteSecond = tryPlaceMachineFromBagOrEconomy({
    tx: 21,
    ty: 20,
    w: 1,
    h: 1,
    toolId: 'SEAL_WALL',
    machineType: 1,
    bag,
    economy,
    grid,
  });
  assert.equal(concreteSecond.placed, false);
  assert.equal(bag.getCount(sealWallItemId), 0);

  // Corrupt NaN or negative stackCount guard
  const def = ALL_REGISTERED_ITEMS.find((i) => i.itemId === 'gold_dust')!;
  bag.slots[0] = { ...cloneItem(def), stackCount: Number.NaN };
  assert.equal(bag.getCount('gold_dust'), 0);
  assert.equal(tryConsumeForPlacement(bag, 'gold_dust', false), false);
  assert.equal(bag.getCount('gold_dust'), 0);
});
