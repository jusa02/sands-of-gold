import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ALL_REGISTERED_ITEMS, cloneItem, InventorySystem } from './inventory.ts';
import { MATERIAL_LOOT_MAP } from './dirtWoodRules.ts';
import { tryConsumeForPlacement } from './machinePlacement.ts';
import { isToolUnlockedByResearch, ResearchSystem } from './research.ts';
import { craftRecipe } from './crafting.ts';
import {
  MAT_ID_CRUSHED_STONE,
  MAT_ID_EMPTY,
  MAT_ID_LOOSE_STONE,
  stepStoneMillProgress,
} from '../simulation/stoneMill.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '../..');

test('1. Density ordering: loose stone (46) is lighter than dirt (52) and heavier than water (40), settling above dirt', () => {
  const matSrc = fs.readFileSync(path.join(ROOT, 'src/simulation/materials.ts'), 'utf8');
  const dirtDensity = matSrc.match(/\[Material\.DIRT\]:\s*\{[^}]*density:\s*(\d+)/);
  const looseStoneDensity = matSrc.match(/\[Material\.LOOSE_STONE\]:\s*\{[^}]*density:\s*(\d+)/);
  const waterDensity = matSrc.match(/\[Material\.WATER\]:\s*\{[^}]*density:\s*(\d+)/);
  assert.ok(dirtDensity && looseStoneDensity && waterDensity);
  assert.ok(Number(looseStoneDensity[1]) < Number(dirtDensity[1]), 'LOOSE_STONE must be lighter than DIRT');
  assert.ok(Number(looseStoneDensity[1]) > Number(waterDensity[1]), 'LOOSE_STONE must be heavier than WATER');
  assert.match(matSrc, /\[Material\.LOOSE_STONE\]:\s*\{[^}]*state:\s*MaterialState\.POWDER/);

  const engineSrc = fs.readFileSync(path.join(ROOT, 'src/simulation/engine.ts'), 'utf8');
  assert.match(engineSrc, /targetMat === Material\.LOOSE_STONE[\s\S]*?mDef\.density > tDef\.density/);
});

test('2. Inventory & placement: mining stone into active slot immediately equips LOOSE_STONE and stops at 0', () => {
  const stoneMeta = ALL_REGISTERED_ITEMS.find((i) => i.itemId === 'stone');
  assert.ok(stoneMeta);
  assert.equal(stoneMeta.isPlaceable, true);
  assert.equal(stoneMeta.toolId, 'LOOSE_STONE');
  assert.ok(MATERIAL_LOOT_MAP.some((m) => m.material === 8 && m.itemId === 'stone' && m.toolId === 'LOOSE_STONE'));
  assert.ok(MATERIAL_LOOT_MAP.some((m) => m.material === 34 && m.itemId === 'stone' && m.toolId === 'LOOSE_STONE'));

  const bag = new InventorySystem();
  bag.selectHotbarSlot(0);
  let activeTool = 'HAND';
  bag.onChange = () => {
    const cur = bag.getActiveHotbarItem();
    activeTool = cur && cur.stackCount > 0 && cur.toolId ? cur.toolId : 'HAND';
  };

  bag.addItem({ ...cloneItem(stoneMeta), stackCount: 1 });
  assert.equal(activeTool, 'LOOSE_STONE', 'active slot pickup must immediately equip LOOSE_STONE');
  assert.equal(tryConsumeForPlacement(bag, 'stone', false), true);
  assert.equal(bag.getCount('stone'), 0);
  assert.equal(activeTool, 'HAND');
  assert.equal(tryConsumeForPlacement(bag, 'stone', false), false, 'must stop strictly at 0');

  const mainSrc = fs.readFileSync(path.join(ROOT, 'src/main.ts'), 'utf8');
  assert.match(mainSrc, /activeTool === 'LOOSE_STONE'[\s\S]*?Material\.LOOSE_STONE/);
});

test('3. Early crushing: stone_mill crushes loose stone passively (0 W) and faster with power, respecting NaN & research gating', () => {
  // Passive 0 W crushing completes in finite steps
  let prog = 0;
  let crushed = false;
  let passiveTicks = 0;
  while (!crushed && passiveTicks < 100) {
    const res = stepStoneMillProgress(prog, MAT_ID_LOOSE_STONE, MAT_ID_EMPTY, 0);
    prog = res.nextProg;
    crushed = res.crushed;
    passiveTicks++;
  }
  assert.equal(crushed, true);
  assert.ok(passiveTicks > 5 && passiveTicks <= 30);

  // Powered crushing is strictly faster
  let pProg = 0;
  let pCrushed = false;
  let poweredTicks = 0;
  while (!pCrushed && poweredTicks < 100) {
    const res = stepStoneMillProgress(pProg, MAT_ID_LOOSE_STONE, MAT_ID_EMPTY, 1.0);
    pProg = res.nextProg;
    pCrushed = res.crushed;
    poweredTicks++;
  }
  assert.equal(pCrushed, true);
  assert.ok(poweredTicks < passiveTicks, 'powered Stone Mill must crush faster than passive 0 W');

  // NaN guard
  const nanRes = stepStoneMillProgress(Number.NaN, MAT_ID_LOOSE_STONE, MAT_ID_EMPTY, Number.NaN);
  assert.equal(Number.isFinite(nanRes.nextProg), true);

  // Research gating & recipe
  const rs = new ResearchSystem();
  assert.equal(isToolUnlockedByResearch('STONE_MILL', rs, false), false);
  rs.researchPoints = 1;
  assert.equal(rs.unlockNode('stone_milling'), true);
  assert.equal(isToolUnlockedByResearch('STONE_MILL', rs, false), true);

  const inv = new InventorySystem();
  const crushedMeta = ALL_REGISTERED_ITEMS.find((i) => i.itemId === 'crushed_stone')!;
  inv.addItem({ ...cloneItem(crushedMeta), stackCount: 2 });
  const craftRes = craftRecipe('sand_from_crushed_stone', inv, rs, 1, false);
  assert.equal(craftRes.success, true);
  assert.equal(inv.getCount('sand'), 2);
  assert.equal(inv.getCount('crushed_stone'), 0);
  assert.ok(MAT_ID_CRUSHED_STONE === 35);
});
