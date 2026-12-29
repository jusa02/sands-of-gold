import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { InventorySystem } from './inventory.ts';
import { getCraftableRecipes, craftRecipe } from './crafting.ts';
import { ResearchSystem } from './research.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '../..');

test('RESEARCH_SINK is 6x6, power-connectable, and indestructible across engine and main', () => {
  const machinesSrc = fs.readFileSync(path.join(rootDir, 'src/simulation/machines.ts'), 'utf8');
  const engineSrc = fs.readFileSync(path.join(rootDir, 'src/simulation/engine.ts'), 'utf8');
  const mainSrc = fs.readFileSync(path.join(rootDir, 'src/main.ts'), 'utf8');
  const worldgenSrc = fs.readFileSync(path.join(rootDir, 'src/game/worldgen.ts'), 'utf8');

  // 6x6 footprint & power connectivity
  assert.match(machinesSrc, /\[MachineType\.RESEARCH_SINK\]:\s*\{[\s\S]*?widthTiles:\s*6,\s*heightTiles:\s*6/);
  assert.match(machinesSrc, /export function isPowerConnectableMachine/);
  assert.match(worldgenSrc, /Math\.floor\(\(SKY_Y \+ 185\) \/ TILE_SIZE\) - 6/);

  // Indestructible in engine.ts (placeMachine, removeMachine, digCircle)
  assert.match(engineSrc, /placeMachine[\s\S]*?occ\.type === MachineType\.RESEARCH_SINK/);
  assert.match(engineSrc, /removeMachine[\s\S]*?if \(type === MachineType\.RESEARCH_SINK\) return null/);
  assert.match(engineSrc, /digCircle[\s\S]*?\.type === MachineType\.RESEARCH_SINK\) continue/);

  // Indestructible in main.ts (demolishAtTile, damageTile, block placement, 6x6 render)
  assert.match(mainSrc, /demolishAtTile[\s\S]*?existing\.type === MachineType\.RESEARCH_SINK/);
  assert.match(mainSrc, /damageTile[\s\S]*?m\.type === MachineType\.RESEARCH_SINK\) return \{ damaged: false, broken: false \}/);
  assert.match(mainSrc, /mw = 6 \* size;\s*const mh = 6 \* size;/);
});

test('stone_block crafting recipe converts 2 stone into 1 stone_block', () => {
  const bag = new InventorySystem();
  const research = new ResearchSystem();
  bag.addItem({
    itemId: 'stone',
    name: 'Stone',
    icon: '🪨',
    stackCount: 12,
    maxStack: 999,
    category: 'resource',
  });

  const craftable = getCraftableRecipes(bag, research);
  const stoneRecipe = craftable.find((entry) => entry.recipe.id === 'stone_block_craft');
  assert.ok(stoneRecipe, 'stone_block_craft should appear when player has >= 5 stone');
  assert.equal(stoneRecipe.maxBatches, 2);

  const res = craftRecipe('stone_block_craft', bag, research);
  assert.equal(res.success, true);
  assert.equal(bag.getCount('stone'), 7);
  assert.equal(bag.getCount('stone_block'), 1);

  const stoneBlockSlot = bag.slots.find((s) => s?.itemId === 'stone_block');
  assert.ok(stoneBlockSlot);
  assert.equal(stoneBlockSlot.toolId, 'STONE_BLOCK');
});

test('COPPER_WIRE renders as thin ~3px auto-connecting cable instead of full block', () => {
  const mainSrc = fs.readFileSync(path.join(rootDir, 'src/main.ts'), 'utf8');

  // rebuildMachineChunk should not draw a full tile rect for COPPER_WIRE
  assert.match(mainSrc, /else if \(m\.type === MachineType\.COPPER_WIRE\) \{[\s\S]*?cctx\.fillRect\(px \+ 1, py \+ 1, 2, 2\)/);

  // Dynamic render should draw ~3px auto-connected segments using isPowerConnectableMachine
  assert.match(mainSrc, /else if \(m\.type === MachineType\.COPPER_WIRE\) \{[\s\S]*?Math\.max\(2\.2, Math\.min\(3\.5, z \* 0\.55\)\)[\s\S]*?isPowerConnectableMachine/);
});
