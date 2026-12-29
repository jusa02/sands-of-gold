import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { canMaterialYieldPanningGold, getGoldPanningYieldChance } from '../simulation/goldPanning.ts';
import { InventorySystem, BAG_DEFAULT_ITEMS } from './inventory.ts';
import { tryPlaceMachineFromBagOrEconomy, type EconomyLike } from './machinePlacement.ts';

const root = path.resolve(import.meta.dirname, '..', '..');

test('1. Sand-only washing: dirt yields zero gold while sand yields gold_dust', () => {
  assert.equal(canMaterialYieldPanningGold('DIRT'), false);
  assert.equal(canMaterialYieldPanningGold('SAND'), true);
  assert.ok(getGoldPanningYieldChance(0) > 0);

  const engineSrc = fs.readFileSync(path.join(root, 'src/simulation/engine.ts'), 'utf8');
  assert.match(engineSrc, /else if \(mat === Material\.SAND\)[\s\S]*?Material\.GOLD/);
  assert.match(engineSrc, /cm === Material\.SAND && this\.rand\(\) < getGoldPanningYieldChance/);

  const tutorialSrc = fs.readFileSync(path.join(root, 'src/game/tutorial.ts'), 'utf8');
  assert.match(tutorialSrc, /Wash sand with water/);
});

test('2. gold_basin placement: Mouse 2 places gold_basin on valid tiles and deducts 1 from 10x3 inventory', () => {
  const bag = new InventorySystem();
  const economy: EconomyLike = {
    godMode: false,
    canAfford: () => false,
    spendForMachine: () => ({}),
  };
  const basinItem = BAG_DEFAULT_ITEMS.find((it) => it.itemId === 'gold_basin')!;
  assert.ok(basinItem, 'gold_basin must be registered in BAG_DEFAULT_ITEMS');

  bag.addItem({ ...basinItem, stackCount: 2 });
  assert.equal(bag.getCount('gold_basin'), 2);

  const placedCoords: Array<{ tx: number; ty: number }> = [];
  const occupied = new Set<string>(['15,10']); // e.g., existing machine or Research Sink
  const grid = {
    tilesW: 100,
    tilesH: 80,
    isTileOccupied: (tx: number, ty: number) => occupied.has(`${tx},${ty}`),
    placeMachine: (tx: number, ty: number) => {
      placedCoords.push({ tx, ty });
      occupied.add(`${tx},${ty}`);
      occupied.add(`${tx + 1},${ty}`);
      return true;
    },
  };

  // Placing overlapping occupied tile fails without deducting
  const blocked = tryPlaceMachineFromBagOrEconomy({
    tx: 14,
    ty: 10,
    w: 2,
    h: 1,
    toolId: 'GOLD_BASIN',
    machineType: 34,
    bag,
    economy,
    grid,
  });
  assert.equal(blocked.placed, false);
  assert.equal(bag.getCount('gold_basin'), 2);

  // Placing on valid open tiles succeeds and deducts 1 from 10x3 inventory
  const ok = tryPlaceMachineFromBagOrEconomy({
    tx: 20,
    ty: 10,
    w: 2,
    h: 1,
    toolId: 'GOLD_BASIN',
    machineType: 34,
    bag,
    economy,
    grid,
  });
  assert.equal(ok.placed, true);
  assert.equal(ok.consumedFromBag, true);
  assert.equal(bag.getCount('gold_basin'), 1);
  assert.deepEqual(placedCoords[0], { tx: 20, ty: 10 });

  // main.ts routes Mouse 2 for crafted machines to tryPlaceMachineFromBagOrEconomy
  const mainSrc = fs.readFileSync(path.join(root, 'src/main.ts'), 'utf8');
  assert.match(mainSrc, /hasPlaceableMachine[\s\S]*?tryPlaceMachineFromBagOrEconomy/);
});

test('3. Full-screen isolated Research Tree: fills viewport and hides crafting & unrelated overlays', () => {
  const hudSrc = fs.readFileSync(path.join(root, 'src/ui/hud.ts'), 'utf8');
  const cssSrc = fs.readFileSync(path.join(root, 'src/style.css'), 'utf8');

  assert.match(hudSrc, /research-fullscreen-active/);
  assert.match(hudSrc, /research-fullscreen-card/);
  assert.equal(hudSrc.includes('Concrete Batching &amp; Crafting'), false, 'Crafting must be stripped from Research Tree');
  assert.equal(hudSrc.includes('Starter NPC Merchants'), false, 'NPC Merchants must be stripped from Research Tree');
  assert.match(cssSrc, /\.research-fullscreen-active > :not\(\.modal-backdrop\)\s*\{\s*display:\s*none !important;\s*\}/);
  assert.match(cssSrc, /\.modal-card\.research-fullscreen-card\s*\{[\s\S]*?inset:\s*0;/);
});
