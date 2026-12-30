import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TIER1_RESEARCH_NODES, ResearchSystem } from './research.ts';
import { boxesOverlap, computeResearchTreeLayout } from './researchTreeLayout.ts';
import { CRAFTING_RECIPES, craftRecipe, getCraftableRecipes } from './crafting.ts';
import { InventorySystem } from './inventory.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '../..');

test('1. Zero node overlap: all Research Tree nodes have non-overlapping bounding boxes and expanded canvas bounds', () => {
  const layout = computeResearchTreeLayout(TIER1_RESEARCH_NODES);
  assert.equal(layout.ordered.length, TIER1_RESEARCH_NODES.length);
  assert.ok(layout.canvasWidth >= 1400, 'canvasWidth must be expanded');
  assert.ok(layout.canvasHeight >= 640, 'canvasHeight must be expanded');

  for (let i = 0; i < layout.ordered.length; i++) {
    const a = layout.ordered[i];
    assert.ok(a.width >= 220 && a.height >= 120, `node ${a.id} must have ample width and height`);
    assert.ok(a.x >= 0 && a.y >= 0);
    assert.ok(a.x + a.width <= layout.canvasWidth);
    assert.ok(a.y + a.height <= layout.canvasHeight);

    for (let j = i + 1; j < layout.ordered.length; j++) {
      const b = layout.ordered[j];
      assert.equal(
        boxesOverlap(a, b),
        false,
        `Research Tree nodes ${a.id} and ${b.id} must not overlap`
      );
    }
  }

  // Verify hud.ts uses computeResearchTreeLayout with zoom and pan controls
  const hudSrc = fs.readFileSync(path.join(ROOT, 'src/ui/hud.ts'), 'utf8');
  assert.match(hudSrc, /computeResearchTreeLayout\(TIER1_RESEARCH_NODES\)/);
  assert.match(hudSrc, /btn-rt-zoom-in/);
  assert.match(hudSrc, /btn-rt-zoom-out/);
});

test('2. No stone_block recipe: removed from crafting/bulk crafting and wiki while legacy saves stay safe', () => {
  assert.equal(
    CRAFTING_RECIPES.some((r) => r.id === 'stone_block_craft' || r.outputItemId === 'stone_block'),
    false,
    'stone_block must not appear in CRAFTING_RECIPES'
  );
  assert.equal(
    CRAFTING_RECIPES.some((r) => r.ingredients.some((i) => i.itemId === 'stone_block')),
    false,
    'no recipe should require stone_block'
  );

  const bag = new InventorySystem();
  const rs = new ResearchSystem();
  rs.unlockAll();
  bag.addItem({
    itemId: 'stone',
    name: 'Stone',
    icon: '🪨',
    stackCount: 500,
    maxStack: Number.MAX_SAFE_INTEGER,
    category: 'resource',
  });

  assert.equal(craftRecipe('stone_block_craft', bag, rs, 1, false).success, false);
  assert.equal(craftRecipe('stone_block_craft', bag, rs, 100, false).success, false);
  assert.equal(
    getCraftableRecipes(bag, rs, false).some((e) => e.recipe.outputItemId === 'stone_block'),
    false
  );

  const wikiSrc = fs.readFileSync(path.join(ROOT, 'src/game/wiki.ts'), 'utf8');
  assert.equal(/id:\s*'stone_block'/.test(wikiSrc), false, 'wiki.ts must not have a stone_block entry');
});
