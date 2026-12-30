import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ALL_REGISTERED_ITEMS, InventorySystem } from './inventory.ts';
import { MATERIAL_LOOT_MAP } from './dirtWoodRules.ts';
import { tryConsumeForPlacement } from './machinePlacement.ts';
import { stepWaterMotion, WATER_CONVECTION_DELTA_T_C } from '../simulation/waterConvection.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '../..');

test('1. No wet_sand: removed from registry/materials/loot/wiki and legacy saves migrate to sand', () => {
  assert.equal(
    ALL_REGISTERED_ITEMS.some((i) => i.itemId === 'wet_sand'),
    false,
    'wet_sand must not exist in ALL_REGISTERED_ITEMS'
  );
  assert.equal(
    MATERIAL_LOOT_MAP.some((m) => m.itemId === 'wet_sand'),
    false,
    'wet_sand must not exist in MATERIAL_LOOT_MAP'
  );

  const materialsSrc = fs.readFileSync(path.join(ROOT, 'src/simulation/materials.ts'), 'utf8');
  assert.equal(/wet_sand|WET_SAND/i.test(materialsSrc), false, 'materials.ts must not contain WET_SAND');

  const wikiSrc = fs.readFileSync(path.join(ROOT, 'src/game/wiki.ts'), 'utf8');
  assert.equal(/id:\s*'wet_sand'/i.test(wikiSrc), false, 'wiki.ts must not have a wet_sand entry');

  const stateSrc = fs.readFileSync(path.join(ROOT, 'src/game/state.ts'), 'utf8');
  assert.match(stateSrc, /rawMat === 4 \? Material\.SAND/, 'importSave must migrate legacy wet_sand (4) to SAND');

  // Legacy wet_sand item added to inventory migrates cleanly to sand
  const bag = new InventorySystem();
  bag.addItem({
    itemId: 'wet_sand',
    name: 'Wet Sand',
    icon: '🟧',
    stackCount: 5,
    maxStack: 999,
    category: 'resource',
  });
  assert.equal(bag.getCount('wet_sand'), 0);
  assert.equal(bag.getCount('sand'), 5);
});

test('2. Active-slot pickup placement: mining dirt into active slot immediately equips DIRT_BLOCK for Mouse 2', () => {
  const bag = new InventorySystem();
  bag.selectHotbarSlot(0);
  let activeTool = 'HAND';
  bag.onChange = () => {
    const item = bag.getActiveHotbarItem();
    activeTool = item && item.stackCount > 0 && item.toolId ? item.toolId : 'HAND';
  };

  assert.equal(activeTool, 'HAND');
  bag.addItem({
    itemId: 'dirt',
    name: 'Dirt',
    icon: '🟫',
    stackCount: 1,
    maxStack: 999,
    category: 'resource',
    toolId: 'DIRT_BLOCK',
  });

  // Immediately equipped without switching hotbar slots
  assert.equal(activeTool, 'DIRT_BLOCK');
  assert.equal(tryConsumeForPlacement(bag, 'dirt', false), true);
  assert.equal(bag.getCount('dirt'), 0);
  assert.equal(activeTool, 'HAND');

  // Verify GameState hooks bag.onChange -> syncActiveToolFromHotbar
  const stateSrc = fs.readFileSync(path.join(ROOT, 'src/game/state.ts'), 'utf8');
  assert.match(stateSrc, /this\.bag\.onChange = \(\) => this\.syncActiveToolFromHotbar\(\);/);
});

test('3. Thermal-only water motion: isothermal pool stays calm while ΔT gradient drives convection with no NaN', () => {
  const w = 5;
  const h = 5;
  const MAT_WATER = 3;

  // Setup a 3x3 enclosed water pool (row 1..3, col 1..3)
  const cells = new Uint8Array(w * h);
  const temp = new Int16Array(w * h);
  temp.fill(20);
  for (let y = 1; y <= 3; y++) {
    for (let x = 1; x <= 3; x++) {
      cells[y * w + x] = MAT_WATER;
    }
  }

  let swaps = 0;
  const isSolidBlocked = (x: number, y: number) => x === 0 || x === w - 1 || y === 0 || y === h - 1;
  const canDisplaceWater = (nx: number, ny: number) => !isSolidBlocked(nx, ny) && cells[ny * w + nx] === 0;
  const swapCells = (x1: number, y1: number, x2: number, y2: number) => {
    swaps++;
    const i1 = y1 * w + x1;
    const i2 = y2 * w + x2;
    const mc = cells[i1];
    cells[i1] = cells[i2];
    cells[i2] = mc;
    const tc = temp[i1];
    temp[i1] = temp[i2];
    temp[i2] = tc;
  };

  // Isothermal pool: 0 swaps
  for (let y = 1; y <= 3; y++) {
    for (let x = 1; x <= 3; x++) {
      const move = stepWaterMotion({
        x,
        y,
        width: w,
        height: h,
        cells,
        temp,
        getEffectiveTempC: (wx, wy) => temp[wy * w + wx],
        isSolidBlocked,
        canDisplaceWater,
        canMoveDiagonally: () => true,
        rand: () => 0.5,
        swapCells,
      });
      assert.equal(move, 'NONE');
    }
  }
  assert.equal(swaps, 0, 'isothermal settled water pool must not churn');

  // Apply ΔT heat gradient at bottom (2, 3) -> 60 °C vs 20 °C above -> warm water rises!
  temp[3 * w + 2] = 20 + Math.ceil(WATER_CONVECTION_DELTA_T_C) + 38;
  const convMove = stepWaterMotion({
    x: 2,
    y: 3,
    width: w,
    height: h,
    cells,
    temp,
    getEffectiveTempC: (wx, wy) => temp[wy * w + wx],
    isSolidBlocked,
    canDisplaceWater,
    canMoveDiagonally: () => true,
    rand: () => 0.5,
    swapCells,
  });
  assert.equal(convMove, 'CONVECTION');
  assert.equal(swaps, 1);
  assert.ok(temp[2 * w + 2] > 20, 'warmer water must rise upward into (2,2)');

  // NaN temp guard
  const nanMove = stepWaterMotion({
    x: 2,
    y: 2,
    width: w,
    height: h,
    cells,
    temp,
    getEffectiveTempC: () => Number.NaN,
    isSolidBlocked,
    canDisplaceWater,
    canMoveDiagonally: () => true,
    rand: () => 0.5,
    swapCells,
  });
  assert.equal(nanMove, 'NONE');
});
