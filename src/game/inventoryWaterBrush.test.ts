import assert from 'node:assert/strict';
import test from 'node:test';
import { createDefaultInventory, HOTBAR_SIZE, InventorySystem } from './inventory.ts';
import { applyWaterBrush, createDefaultWaterBrushConfig, type WaterBrushGrid } from '../simulation/waterBrush.ts';

function makeMockGrid(w = 32, h = 32, tileSize = 4): WaterBrushGrid {
  const tilesW = w / tileSize;
  const tilesH = h / tileSize;
  return {
    width: w,
    height: h,
    tileSize,
    tilesW,
    cells: new Uint8Array(w * h),
    life: new Uint8Array(w * h),
    cellTempGrid: new Float32Array(tilesW * tilesH).fill(20),
    airTempGrid: new Float32Array(tilesW * tilesH).fill(20),
  };
}

test('1. God Mode water placement: places water in empty cells, respects solids, and boils on hot tiles/fire', () => {
  const grid = makeMockGrid();
  const cfg = createDefaultWaterBrushConfig();
  cfg.enabled = true;
  cfg.brushRadius = 2;
  cfg.temperatureC = 25;

  // Solid stone at (16, 16) should not be overwritten by default
  grid.cells[16 * 32 + 16] = 8; // STONE
  const resPlace = applyWaterBrush(grid, 16, 16, 'place', cfg);
  assert.ok(resPlace.changedCount > 0, 'Should place water in empty cells');
  assert.equal(grid.cells[16 * 32 + 16], 8, 'Should not overwrite solid stone by default');
  assert.equal(grid.cells[15 * 32 + 16], 3, 'Empty neighbor should become WATER (3)');

  // Erase water
  const resErase = applyWaterBrush(grid, 16, 16, 'erase', cfg);
  assert.ok(resErase.changedCount > 0);
  assert.equal(grid.cells[15 * 32 + 16], 0, 'Erased water should return to EMPTY (0)');

  // Placing water on fire (10) or superheated tile (>=115°C) immediately boils into STEAM (11)
  grid.cells[8 * 32 + 8] = 10; // FIRE
  const tiHot = Math.floor(24 / 4) * grid.tilesW + Math.floor(24 / 4);
  grid.cellTempGrid![tiHot] = 150;
  const resFire = applyWaterBrush(grid, 8, 8, 'place', cfg);
  const resHot = applyWaterBrush(grid, 24, 24, 'place', cfg);
  assert.ok(resFire.extinguishedCount >= 1 && resFire.boiledCount >= 1, 'Fire should extinguish to steam');
  assert.ok(resHot.boiledCount > 0, 'Water on superheated tile should boil to steam');
});

test('2. Inventory & stacking: addItem, stack, right-click split, and swap preserve exact item counts', () => {
  const inv = new InventorySystem();
  inv.addItem({ itemId: 'COAL', name: 'Coal', icon: '◆', stackCount: 15, maxStack: 20, category: 'resource' });
  const overflow = inv.addItem({ itemId: 'COAL', name: 'Coal', icon: '◆', stackCount: 10, maxStack: 20, category: 'resource' });

  assert.equal(overflow, 0);
  assert.equal(inv.slots[0]?.stackCount, 25, 'Stackable items should merge uncapped into existing slot');

  // Right-click split on slot 0 (25 -> 12 in slot, 13 held)
  inv.rightClickSlot(0);
  assert.equal(inv.slots[0]?.stackCount, 12);
  assert.equal(inv.heldItem?.stackCount, 13);

  // Drop held item onto slot 2
  inv.leftClickSlot(2);
  assert.equal(inv.heldItem, null);
  assert.equal(inv.slots[2]?.stackCount, 13);

  // Total coal preserved: 12 + 13 = 25
  const total = inv.slots.reduce((s, it) => s + (it?.itemId === 'COAL' ? it.stackCount : 0), 0);
  assert.equal(total, 25);

  // Swap different items
  inv.addItem({ itemId: 'URANIUM', name: 'Uranium', icon: '☢', stackCount: 3, maxStack: 50, category: 'resource' });
  const uIdx = inv.slots.findIndex((s) => s?.itemId === 'URANIUM');
  inv.moveOrSwapSlot(uIdx, 0);
  assert.equal(inv.slots[0]?.itemId, 'URANIUM');
  assert.equal(inv.slots[uIdx]?.itemId, 'COAL');
});

test('3. Hotbar persistence & selection: 10-slot hotbar persists across inventory toggle and responds to 1-0 & scroll', () => {
  const inv = createDefaultInventory();
  inv.toggleInventory(true);
  assert.equal(inv.inventoryOpen, true);

  inv.slots[15] = { itemId: 'URANIUM', name: 'Uranium', icon: '☢', stackCount: 5, maxStack: Number.MAX_SAFE_INTEGER, category: 'resource' };
  const bagUraniumIdx = inv.slots.findIndex((s, i) => i >= HOTBAR_SIZE && s?.itemId === 'URANIUM');
  assert.ok(bagUraniumIdx >= HOTBAR_SIZE);
  inv.moveOrSwapSlot(bagUraniumIdx, 9);

  // Close inventory -> hotbar slot 9 persists
  inv.toggleInventory(false);
  assert.equal(inv.inventoryOpen, false);
  assert.equal(inv.slots[9]?.itemId, 'URANIUM');

  // Number keys '1'..'0'
  assert.equal(inv.selectByNumberKey('1'), 0);
  assert.equal(inv.selectByNumberKey('5'), 4);
  assert.equal(inv.selectByNumberKey('0'), 9);
  assert.equal(inv.getActiveHotbarItem()?.itemId, 'URANIUM');

  // Scroll wheel wrap-around
  assert.equal(inv.cycleHotbarSlot(1), 0);
  assert.equal(inv.cycleHotbarSlot(-1), 9);
});
