import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { InventorySystem } from './inventory.ts';
import { ResearchSystem } from './research.ts';
import {
  CRAFTING_RECIPES,
  craftRecipe,
  getRequestedCraftMultiplier,
  resolveCraftBatchCount,
} from './crafting.ts';
import { shouldScrollHotbarForWheelTarget } from '../ui/hotbarWheel.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '../..');

test('1. Shift + Mouse 1 (x10): crafts 10x batches or caps cleanly to affordable batches', () => {
  const bag = new InventorySystem();
  const research = new ResearchSystem();
  const woodRecipe = CRAFTING_RECIPES.find((r) => r.id === 'wood_block_craft')!;
  assert.ok(woodRecipe);

  // Full 10x batch: 15 wood_log -> Shift+Click crafts 10 batches (10 -> 20 wood_block)
  bag.addItem({
    itemId: 'wood_log',
    name: 'Wood Log',
    icon: '🪵',
    stackCount: 15,
    maxStack: Number.MAX_SAFE_INTEGER,
    category: 'resource',
  });
  const fullInfo = resolveCraftBatchCount(woodRecipe, bag, research, { shiftKey: true }, false);
  assert.equal(fullInfo.requested, 10);
  assert.equal(fullInfo.executed, 10);
  const resFull = craftRecipe(woodRecipe.id, bag, research, fullInfo.executed, false);
  assert.equal(resFull.success, true);
  assert.equal(bag.getCount('wood_log'), 5);
  assert.equal(bag.getCount('wood_block'), 20);

  // Partial batch cap: only 5 wood_log left -> Shift+Click caps to 5 batches (5 -> +10 wood_block)
  const partialInfo = resolveCraftBatchCount(woodRecipe, bag, research, { shiftKey: true }, false);
  assert.equal(partialInfo.requested, 10);
  assert.equal(partialInfo.executed, 5);
  const resPartial = craftRecipe(woodRecipe.id, bag, research, partialInfo.executed, false);
  assert.equal(resPartial.success, true);
  assert.equal(bag.getCount('wood_log'), 0);
  assert.equal(bag.getCount('wood_block'), 30);
});

test('2. Ctrl + Mouse 1 (x100): crafts 100x batches with uncapped 10x3 inventory stacking and no NaN', () => {
  const bag = new InventorySystem();
  const research = new ResearchSystem();
  const woodRecipe = CRAFTING_RECIPES.find((r) => r.id === 'wood_block_craft')!;
  assert.ok(woodRecipe);

  // 150 wood_log -> Ctrl+Click crafts 100 batches (100 wood_log -> 200 wood_block)
  bag.addItem({
    itemId: 'wood_log',
    name: 'Wood Log',
    icon: '🪵',
    stackCount: 150,
    maxStack: Number.MAX_SAFE_INTEGER,
    category: 'resource',
  });
  assert.equal(getRequestedCraftMultiplier({ ctrlKey: true }), 100);
  assert.equal(getRequestedCraftMultiplier({ metaKey: true }), 100);

  const info = resolveCraftBatchCount(woodRecipe, bag, research, { ctrlKey: true }, false);
  assert.equal(info.requested, 100);
  assert.equal(info.executed, 100);

  const res = craftRecipe(woodRecipe.id, bag, research, info.executed, false);
  assert.equal(res.success, true);
  assert.equal(res.produced, 200);
  assert.equal(bag.getCount('wood_log'), 50);
  assert.equal(bag.getCount('wood_block'), 200);
  assert.ok(Number.isFinite(bag.getCount('wood_log')));
  assert.ok(Number.isFinite(bag.getCount('wood_block')));

  // NaN batch guard
  const badRes = craftRecipe(woodRecipe.id, bag, research, Number.NaN, false);
  assert.equal(badRes.success, false);
});

test('3. Layout bounds: 2-column crafting panel with increased height, no overlap, and wheel isolation', () => {
  const cssSrc = fs.readFileSync(path.join(rootDir, 'src/style.css'), 'utf8');
  const hudSrc = fs.readFileSync(path.join(rootDir, 'src/ui/hud.ts'), 'utf8');

  assert.match(cssSrc, /\.terraria-craft-panel\s*\{[\s\S]*?width:\s*440px;[\s\S]*?max-height:\s*290px;/);
  assert.match(cssSrc, /\.terraria-craft-list\s*\{[\s\S]*?display:\s*grid;[\s\S]*?grid-template-columns:\s*repeat\(2,\s*minmax\(0,\s*1fr\)\);[\s\S]*?max-height:\s*245px;/);
  assert.match(hudSrc, /resolveCraftBatchCount/);
  assert.match(hudSrc, /Shift ×10 • Ctrl ×100/);

  // Wheel over crafting panel must not cycle hotbar or zoom camera
  const overCraft = {
    closest: (sel: string) => (sel.includes('.terraria-craft-panel') ? {} : null),
  };
  assert.equal(shouldScrollHotbarForWheelTarget(overCraft, false), false);
});
