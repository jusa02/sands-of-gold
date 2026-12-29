import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { BAG_DEFAULT_ITEMS } from './inventory.ts';
import { CRAFTING_RECIPES } from './crafting.ts';
import {
  GOLD_UPGRADE_DEFS,
  GoldShopSystem,
  depositToBasin,
  deductFromBasins,
  getBasinGoldTotal,
  sanitizeGold,
} from './goldShop.ts';
import { BASE_GOLD_PANNING_CHANCE, getGoldPanningYieldChance } from '../simulation/goldPanning.ts';

const root = path.resolve(import.meta.dirname, '..', '..');

test('No pickaxe item exists and mining_tier is a permanent gold-purchased player stat', () => {
  const hasPickaxeItem = BAG_DEFAULT_ITEMS.some((it) => it.itemId.toLowerCase().includes('pickaxe'));
  const hasPickaxeRecipe = CRAFTING_RECIPES.some((r) => r.id.toLowerCase().includes('pickaxe') || r.outputItemId.toLowerCase().includes('pickaxe'));
  assert.equal(hasPickaxeItem, false);
  assert.equal(hasPickaxeRecipe, false);

  assert.ok(BAG_DEFAULT_ITEMS.some((it) => it.itemId === 'gold_dust'));
  assert.ok(BAG_DEFAULT_ITEMS.some((it) => it.itemId === 'gold_basin'));
  assert.ok(BAG_DEFAULT_ITEMS.some((it) => it.itemId === 'gold_shop'));

  const shop = new GoldShopSystem();
  assert.equal(shop.getLevel('mining_tier'), 0);
  assert.equal(shop.getMiningSpeedMultiplier(), 1);
  assert.equal(shop.getMiningYieldBonus(), 0);

  const basins = [{ anchorDx: 0, anchorDy: 0, storedGold: 50, maxGold: 500 }];
  assert.equal(shop.purchase('mining_tier', basins), true);
  assert.equal(shop.getLevel('mining_tier'), 1);
  assert.equal(shop.getMiningSpeedMultiplier(), 1.5);
  assert.equal(shop.getMiningYieldBonus(), 1);
});

test('Gold dust panning yield, high density, and physical GOLD_BASIN collection', () => {
  assert.equal(getGoldPanningYieldChance(0), BASE_GOLD_PANNING_CHANCE);
  assert.ok(getGoldPanningYieldChance(2) > BASE_GOLD_PANNING_CHANCE);
  assert.equal(getGoldPanningYieldChance(Number.NaN), BASE_GOLD_PANNING_CHANCE);
  assert.equal(getGoldPanningYieldChance(-5), BASE_GOLD_PANNING_CHANCE);

  const materialsSrc = fs.readFileSync(path.join(root, 'src/simulation/materials.ts'), 'utf8');
  assert.match(materialsSrc, /name:\s*'Gold Dust'/);
  assert.match(materialsSrc, /\[Material\.GOLD\][\s\S]*?density:\s*120/);

  const engineSrc = fs.readFileSync(path.join(root, 'src/simulation/engine.ts'), 'utf8');
  assert.match(engineSrc, /getGoldPanningYieldChance/);
  assert.match(engineSrc, /MachineType\.GOLD_BASIN/);

  const anchor = { anchorDx: 0, anchorDy: 0, storedGold: 0, maxGold: 10 };
  const nonAnchor = { anchorDx: 1, anchorDy: 0, storedGold: 5, maxGold: 10 };
  assert.equal(depositToBasin(anchor, Number.NaN), 0);
  assert.equal(depositToBasin(anchor, -3), 0);
  assert.equal(depositToBasin(anchor, 6), 6);
  assert.equal(depositToBasin(anchor, 10), 4);
  assert.equal(getBasinGoldTotal([anchor, nonAnchor]), 10);
});

test('Gold Shop deducts strictly from physical basins, persists state, and guards NaN', () => {
  assert.equal(sanitizeGold(Number.NaN), 0);
  assert.equal(sanitizeGold(-10), 0);
  assert.equal(GOLD_UPGRADE_DEFS.length, 3);

  const shop = new GoldShopSystem();
  const basins = [
    { anchorDx: 0, anchorDy: 0, storedGold: 10, maxGold: 500 },
    { anchorDx: 1, anchorDy: 0, storedGold: 0, maxGold: 500 },
    { anchorDx: 0, anchorDy: 0, storedGold: 20, maxGold: 500 },
  ];

  // mining_tier lv 0->1 costs 8 gold
  assert.equal(shop.purchase('mining_tier', [{ anchorDx: 0, anchorDy: 0, storedGold: 5, maxGold: 500 }]), false);
  assert.equal(shop.purchase('mining_tier', basins), true);
  assert.equal(getBasinGoldTotal(basins), 22);
  assert.equal(deductFromBasins(basins, 100), false);
  assert.equal(getBasinGoldTotal(basins), 22);

  const saved = shop.toJSON();
  const restored = new GoldShopSystem();
  restored.fromJSON(saved);
  assert.equal(restored.getLevel('mining_tier'), 1);

  restored.fromJSON({ levels: { mining_tier: Number.NaN, panning_efficiency: -2, magnet_reach: 99 } });
  assert.equal(restored.getLevel('mining_tier'), 0);
  assert.equal(restored.getLevel('panning_efficiency'), 0);
  assert.equal(restored.getLevel('magnet_reach'), 3);

  const mainSrc = fs.readFileSync(path.join(root, 'src/main.ts'), 'utf8');
  const hudSrc = fs.readFileSync(path.join(root, 'src/ui/hud.ts'), 'utf8');
  assert.match(mainSrc, /MachineType\.GOLD_SHOP/);
  assert.match(hudSrc, /getTotalBasinGold\(\)/);
  assert.match(hudSrc, /goldShopOpen/);
});
