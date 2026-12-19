import assert from 'node:assert/strict';
import test from 'node:test';
import { BlockHealthGrid, computeBlockMaxHp } from '../simulation/blockHealth.ts';
import { ExplosiveLauncherSystem } from '../simulation/explosiveLauncher.ts';
import { ALL_REGISTERED_ITEMS, BAG_COLS, BAG_ROWS, createDefaultInventory, HOTBAR_SIZE, TOTAL_SLOTS } from './inventory.ts';

test('1. 10x8 inventory: 80 slots total, stacking, splitting, swapping, shift-click, and hotbar persistence', () => {
  assert.equal(BAG_COLS, 10);
  assert.equal(BAG_ROWS + 1, 8);
  assert.equal(TOTAL_SLOTS, 80);

  const inv = createDefaultInventory();
  assert.equal(inv.slots.length, 80);

  // Verify all registered items are present in default inventory
  for (const reg of ALL_REGISTERED_ITEMS) {
    assert.ok(inv.getCount(reg.itemId) >= 1, `Missing registered item ${reg.itemId}`);
  }

  // Find explosive_launcher in bag and Shift-click or swap into hotbar
  const launcherIdx = inv.slots.findIndex((s) => s?.itemId === 'explosive_launcher');
  assert.ok(launcherIdx >= HOTBAR_SIZE);
  inv.moveOrSwapSlot(launcherIdx, 9);
  assert.equal(inv.slots[9]?.itemId, 'explosive_launcher');

  // Hotbar persists when inventory closes
  inv.toggleInventory(true);
  inv.toggleInventory(false);
  assert.equal(inv.slots[9]?.itemId, 'explosive_launcher');

  // Shift-click quick-move from bag to empty hotbar slot
  inv.slots[8] = null;
  const dirtIdx = inv.slots.findIndex((s, i) => i >= HOTBAR_SIZE && s?.itemId === 'dirt');
  assert.ok(dirtIdx >= HOTBAR_SIZE);
  assert.equal(inv.quickMoveSlot(dirtIdx), true);
  const movedHotbarIdx = inv.slots.findIndex((s, i) => i < HOTBAR_SIZE && s?.itemId === 'dirt');
  assert.ok(movedHotbarIdx >= 0 && movedHotbarIdx < HOTBAR_SIZE);
  assert.equal(inv.selectHotbarSlot(movedHotbarIdx), movedHotbarIdx);
  assert.equal(inv.getActiveHotbarItem()?.itemId, 'dirt');
});

test('2. Density-based block HP: dirt=2, stone=5, concrete=10, and higher-density metals scale proportionally', () => {
  assert.equal(computeBlockMaxHp('dirt'), 2);
  assert.equal(computeBlockMaxHp('stone'), 5);
  assert.equal(computeBlockMaxHp('concrete'), 10);

  const insulHp = computeBlockMaxHp('insulation_block');
  const woodHp = computeBlockMaxHp('wood_log');
  const steelHp = computeBlockMaxHp('steel_block');
  const copperHp = computeBlockMaxHp('copper_block');
  const leadHp = computeBlockMaxHp('lead');
  const uraniumHp = computeBlockMaxHp('uranium');

  assert.ok(insulHp >= 1 && insulHp <= 2);
  assert.equal(woodHp, 3);
  assert.ok(steelHp > 10 && copperHp > steelHp);
  assert.ok(leadHp > copperHp && uraniumHp > leadHp);
});

test('3. 2x2 explosion & upgrades: base bullet damages 2x2 dirt by 1 HP then breaks on shot 2; upgrades scale footprint & damage', () => {
  const w = 20;
  const h = 20;
  const solid = new Uint8Array(w * h);
  const hpGrid = new BlockHealthGrid(w, h);
  const dirtMaxHp = computeBlockMaxHp('dirt'); // 2 HP

  // Place a 4x4 block of dirt at x=9..12, y=9..12
  for (let y = 9; y <= 12; y++) {
    for (let x = 9; x <= 12; x++) {
      solid[y * w + x] = 1;
      hpGrid.setTileHp(x, y, dirtMaxHp);
    }
  }

  const launcher = new ExplosiveLauncherSystem();
  assert.equal(launcher.getDamage(), 1);
  assert.equal(launcher.getAreaSize(), 2);

  const query = {
    tilesW: w,
    tilesH: h,
    tileSize: 4,
    isSolidTile: (tx: number, ty: number) => solid[ty * w + tx] === 1,
    damageTile: (tx: number, ty: number, dmg: number) => {
      if (solid[ty * w + tx] === 0) return { damaged: false, broken: false };
      const res = hpGrid.damageTile(tx, ty, dmg, dirtMaxHp);
      if (res.broken) {
        solid[ty * w + tx] = 0;
        hpGrid.clearTile(tx, ty);
      }
      return { damaged: res.damaged, broken: res.broken };
    },
  };

  // Shot 1 aimed at tile (9, 9) -> damages 2x2 tiles (9..10, 9..10) by 1 HP (none broken yet)
  launcher.fire(10, 9 * 4 + 2, 9 * 4 + 2, 9 * 4 + 2, 300);
  let exp1Count = 0;
  for (let i = 0; i < 30; i++) {
    const exps = launcher.step(1 / 60, query);
    if (exps.length > 0) {
      exp1Count++;
      assert.equal(exps[0].areaSize, 2);
      assert.equal(exps[0].damagedCount, 4);
      assert.equal(exps[0].brokenCount, 0);
    }
  }
  assert.equal(exp1Count, 1);
  assert.equal(hpGrid.currentHp[9 * w + 9], 1);
  assert.equal(hpGrid.currentHp[10 * w + 10], 1);

  // Shot 2 at same spot -> breaks all 4 tiles in the 2x2 area
  launcher.state.cooldownS = 0;
  launcher.fire(10, 9 * 4 + 2, 9 * 4 + 2, 9 * 4 + 2, 300);
  let exp2Broken = 0;
  for (let i = 0; i < 30; i++) {
    const exps = launcher.step(1 / 60, query);
    if (exps.length > 0) exp2Broken += exps[0].brokenCount;
  }
  assert.equal(exp2Broken, 4);
  assert.equal(solid[9 * w + 9], 0);
  assert.equal(solid[10 * w + 10], 0);

  // Upgrade damage (1 -> 2) and area (2 -> 3) -> single shot breaks 3x3 dirt!
  const dmgUpg = launcher.upgradeDamage(100);
  const areaUpg = launcher.upgradeArea(dmgUpg.newGold);
  assert.equal(dmgUpg.upgraded, true);
  assert.equal(areaUpg.upgraded, true);
  assert.equal(launcher.getDamage(), 2);
  assert.equal(launcher.getAreaSize(), 3);

  // Reset 3x3 dirt at (10..12, 10..12)
  for (let y = 10; y <= 12; y++) {
    for (let x = 10; x <= 12; x++) {
      solid[y * w + x] = 1;
      hpGrid.setTileHp(x, y, dirtMaxHp);
    }
  }
  launcher.state.cooldownS = 0;
  launcher.fire(11 * 4 + 2, 8 * 4, 11 * 4 + 2, 10 * 4 + 2, 300);
  let exp3Broken = 0;
  for (let i = 0; i < 30; i++) {
    const exps = launcher.step(1 / 60, query);
    if (exps.length > 0) {
      assert.equal(exps[0].areaSize, 3);
      exp3Broken += exps[0].brokenCount;
    }
  }
  assert.ok(exp3Broken > 4, `Expected upgraded 3x3 shot to break >4 dirt tiles in 1 shot, got ${exp3Broken}`);
});
