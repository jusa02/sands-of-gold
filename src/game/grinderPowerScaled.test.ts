import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  computeGrinderThroughputRatio,
  GRINDER_MAT_EMPTY,
  GRINDER_MAT_FINE_STONE,
  GRINDER_MAT_LOOSE_STONE,
  GRINDER_MAT_STONE,
  GRINDER_MAX_WATTS,
  GRINDER_MIN_WATTS,
  stepGrinderProgress,
} from '../simulation/grinder.ts';
import { isToolUnlockedByResearch, ResearchSystem } from './research.ts';
import { ALL_REGISTERED_ITEMS, cloneItem, InventorySystem } from './inventory.ts';
import { craftRecipe } from './crafting.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '../..');

test('1. Below threshold: < 200 W or unwired grinder outputs 0 fine_stone', () => {
  assert.equal(GRINDER_MIN_WATTS, 200);
  assert.equal(GRINDER_MAX_WATTS, 2000);

  // Unwired even at 2000 W -> 0 throughput
  assert.equal(computeGrinderThroughputRatio(2000, false), 0);
  // Wired at 199 W -> 0 throughput
  assert.equal(computeGrinderThroughputRatio(199, true), 0);

  let prog = 0;
  for (let t = 0; t < 40; t++) {
    const res = stepGrinderProgress(prog, GRINDER_MAT_LOOSE_STONE, GRINDER_MAT_EMPTY, 199, true);
    prog = res.nextProg;
    assert.equal(res.crushed, false);
    assert.equal(res.throughputRatio, 0);
  }
  for (let t = 0; t < 40; t++) {
    const res = stepGrinderProgress(prog, GRINDER_MAT_LOOSE_STONE, GRINDER_MAT_EMPTY, 2000, false);
    prog = res.nextProg;
    assert.equal(res.crushed, false);
    assert.equal(res.throughputRatio, 0);
  }
});

test('2. Proportional scaling: 400 W yields 1/5 of 2000 W throughput with no NaN or runaway', () => {
  const ratio400 = computeGrinderThroughputRatio(400, true);
  const ratio2000 = computeGrinderThroughputRatio(2000, true);
  const ratioOver = computeGrinderThroughputRatio(9999, true);
  assert.ok(Math.abs(ratio400 - 0.2) < 1e-9, '400 W must be 0.2 ratio');
  assert.equal(ratio2000, 1.0, '2000 W must be 1.0 ratio');
  assert.equal(ratioOver, 1.0, 'over-voltage must clamp at 2000 W (1.0)');

  // Run 100 ticks at 400 W vs 2000 W
  let crushed400 = 0;
  let prog400 = 0;
  for (let t = 0; t < 100; t++) {
    const res = stepGrinderProgress(prog400, GRINDER_MAT_LOOSE_STONE, GRINDER_MAT_EMPTY, 400, true);
    prog400 = res.nextProg;
    if (res.crushed) crushed400++;
  }

  let crushed2000 = 0;
  let prog2000 = 0;
  for (let t = 0; t < 100; t++) {
    const res = stepGrinderProgress(prog2000, GRINDER_MAT_LOOSE_STONE, GRINDER_MAT_EMPTY, 2000, true);
    prog2000 = res.nextProg;
    if (res.crushed) crushed2000++;
  }

  assert.equal(crushed400, 5, '400 W should crush 5 units in 100 ticks');
  assert.equal(crushed2000, 25, '2000 W should crush 25 units in 100 ticks (exact 5x)');

  // NaN guards
  const nanRes = stepGrinderProgress(Number.NaN, GRINDER_MAT_LOOSE_STONE, GRINDER_MAT_EMPTY, Number.NaN, true);
  assert.equal(Number.isFinite(nanRes.nextProg), true);
  assert.equal(nanRes.crushed, false);
});

test('3. Queueing, containment, research gating, and fine_stone crafting', () => {
  // Blocked output pauses at prog=1 without deleting/duplicating stone
  let prog = 0.9;
  const blockedRes = stepGrinderProgress(prog, GRINDER_MAT_LOOSE_STONE, GRINDER_MAT_STONE, 2000, true);
  assert.equal(blockedRes.crushed, false, 'must not crush when output is blocked');
  assert.equal(blockedRes.nextProg, 1);

  // Research gating & crafting
  const rs = new ResearchSystem();
  assert.equal(isToolUnlockedByResearch('GRINDER', rs, false), false);
  assert.equal(isToolUnlockedByResearch('FINE_STONE', rs, false), false);
  rs.researchPoints = 2;
  assert.equal(rs.unlockNode('stone_milling'), true);
  assert.equal(rs.unlockNode('grinder_crushing'), true);
  assert.equal(isToolUnlockedByResearch('GRINDER', rs, false), true);
  assert.equal(isToolUnlockedByResearch('FINE_STONE', rs, false), true);

  const inv = new InventorySystem();
  const fineMeta = ALL_REGISTERED_ITEMS.find((i) => i.itemId === 'fine_stone')!;
  assert.equal(fineMeta.isPlaceable, true);
  inv.addItem({ ...cloneItem(fineMeta), stackCount: 2 });
  const craftRes = craftRecipe('sand_from_fine_stone', inv, rs, 1, false);
  assert.equal(craftRes.success, true);
  assert.equal(inv.getCount('sand'), 2);
  assert.equal(inv.getCount('fine_stone'), 0);

  // Verify engine.ts, hud.ts, and materials.ts wiring
  const engineSrc = fs.readFileSync(path.join(ROOT, 'src/simulation/engine.ts'), 'utf8');
  assert.match(engineSrc, /case MachineType\.GRINDER:[\s\S]*?tracePowerNetworkFrom\(tx,\s*ty\)\.connectedToSink/);
  const hudSrc = fs.readFileSync(path.join(ROOT, 'src/ui/hud.ts'), 'utf8');
  assert.match(hudSrc, /Low Power \(<200 W\)/);
  assert.equal(GRINDER_MAT_FINE_STONE, 36);
});
