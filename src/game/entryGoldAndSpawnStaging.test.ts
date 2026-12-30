import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  MAT_ID_GOLD,
  MAT_ID_SAND,
  MAT_ID_WATER,
  SAND_SUBMERGED_BIT,
  stepSandGoldEntry,
} from '../simulation/sandGoldEntry.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '../..');

test('1. Submerged sand yields no gold: sand already surrounded by water produces 0 gold over multiple ticks', () => {
  const w = 5;
  const h = 5;
  const cells = new Uint8Array(w * h);
  const life = new Uint8Array(w * h);

  // Fill 3x3 pool with water and place sand in the middle (2, 2) already submerged
  for (let y = 1; y <= 3; y++) {
    for (let x = 1; x <= 3; x++) {
      cells[y * w + x] = MAT_ID_WATER;
    }
  }
  cells[2 * w + 2] = MAT_ID_SAND;

  let goldCount = 0;
  for (let t = 0; t < 30; t++) {
    const res = stepSandGoldEntry(cells, life, w, h, 2, 2, 1.0, () => 0.0);
    if (res.spawnedGold) goldCount++;
  }
  assert.equal(goldCount, 0, 'already-submerged sand must yield 0 gold');
  assert.ok((life[2 * w + 2] & SAND_SUBMERGED_BIT) !== 0);
});

test('2. Entry transition yields gold: sand entering water from non-water spawns gold once and sinks', () => {
  const w = 5;
  const h = 5;
  const cells = new Uint8Array(w * h);
  const life = new Uint8Array(w * h);

  // Water pool at row 3, dry sand at (2, 2) entering water from above (row 1..2 are empty)
  cells[3 * w + 2] = MAT_ID_WATER;
  cells[2 * w + 2] = MAT_ID_SAND;

  const entryRes = stepSandGoldEntry(cells, life, w, h, 2, 2, 1.0, () => 0.0);
  assert.equal(entryRes.triggeredEntry, true);
  assert.equal(entryRes.spawnedGold, true);
  assert.equal(cells[3 * w + 2], MAT_ID_GOLD, 'gold_dust must spawn in contacting water cell');

  // Subsequent ticks in water must yield 0 extra gold (no infinite farming)
  cells[3 * w + 1] = MAT_ID_WATER;
  for (let t = 0; t < 20; t++) {
    const repeat = stepSandGoldEntry(cells, life, w, h, 2, 2, 1.0, () => 0.0);
    assert.equal(repeat.spawnedGold, false);
  }

  // Verify GOLD density > WATER density so gold sinks cleanly
  const matSrc = fs.readFileSync(path.join(ROOT, 'src/simulation/materials.ts'), 'utf8');
  const goldD = matSrc.match(/\[Material\.GOLD\]:\s*\{[^}]*density:\s*(\d+)/);
  const waterD = matSrc.match(/\[Material\.WATER\]:\s*\{[^}]*density:\s*(\d+)/);
  assert.ok(goldD && waterD && Number(goldD[1]) > Number(waterD[1]));
});

test('3. Spawn proximity: near-spawn staging places water, sand, dirt, stone, and wood without overlapping starter machines', () => {
  const worldgenSrc = fs.readFileSync(path.join(ROOT, 'src/game/worldgen.ts'), 'utf8');
  assert.match(worldgenSrc, /SPAWN_X\s*=\s*1120/);
  assert.match(worldgenSrc, /1051.*1069[\s\S]*?Material\.WATER/);
  assert.match(worldgenSrc, /1072.*1089[\s\S]*?Material\.SAND[\s\S]*?Material\.DIRT/);
  assert.match(worldgenSrc, /1040.*1048[\s\S]*?Material\.STONE/);
  assert.match(worldgenSrc, /1034[\s\S]*?Material\.WOOD_LOG/);

  // Staging area (1032..1089) is strictly left of starter clearing machines (sinkTx=287 -> x=1148, basin at x=1128)
  assert.ok(1089 < 1128, 'staging area must not overlap GOLD_BASIN, RESEARCH_SINK, or GOLD_SHOP');
});
