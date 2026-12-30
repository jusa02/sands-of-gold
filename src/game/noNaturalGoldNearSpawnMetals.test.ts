import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  MAT_COPPER_ORE,
  MAT_DIRT,
  MAT_GOLD,
  MAT_GOLD_NUGGET,
  MAT_IRON_ORE,
  MAT_LEAD_ORE,
  MAT_STONE,
  NEAR_SPAWN_METAL_MAX_DIST_PX,
  SPAWN_METAL_DEPOSITS,
  stageNearSpawnMetals,
  UNDERGROUND_ORE_PALETTE,
} from './spawnMetals.ts';
import { generateCoalClumps } from '../simulation/coalFlamethrower.ts';

test('1. No natural gold generation: worldgen and ore palettes contain 0 naturally spawned gold tiles/veins', () => {
  assert.equal(UNDERGROUND_ORE_PALETTE.includes(MAT_GOLD), false);
  assert.equal(UNDERGROUND_ORE_PALETTE.includes(MAT_GOLD_NUGGET), false);
  assert.ok(UNDERGROUND_ORE_PALETTE.includes(MAT_IRON_ORE));
  assert.ok(UNDERGROUND_ORE_PALETTE.includes(MAT_COPPER_ORE));
  assert.ok(UNDERGROUND_ORE_PALETTE.includes(MAT_LEAD_ORE));

  const worldgenSrc = fs.readFileSync(new URL('./worldgen.ts', import.meta.url), 'utf8');
  assert.equal(/Material\.GOLD\b/.test(worldgenSrc), false, 'worldgen.ts must not spawn Material.GOLD');
  assert.equal(/Material\.GOLD_NUGGET\b/.test(worldgenSrc), false, 'worldgen.ts must not spawn Material.GOLD_NUGGET');
  assert.ok(worldgenSrc.includes('UNDERGROUND_ORE_PALETTE'));

  // Coal clump generator also never spawns gold
  const w = 120;
  const h = 300;
  const cells = new Uint8Array(w * h);
  cells.fill(MAT_STONE);
  generateCoalClumps(cells, w, h, {
    seed: 12345,
    spawnY: 40,
    tileSize: 4,
    minDepthTiles: 10,
    maxDepthTiles: 50,
    clumpCount: 16,
  });
  for (let i = 0; i < cells.length; i++) {
    assert.notEqual(cells[i], MAT_GOLD);
    assert.notEqual(cells[i], MAT_GOLD_NUGGET);
  }
});

test('2. Spawn-adjacent metals: near-spawn metal deposits spawn within reach without overlapping starter structures or NaN', () => {
  const spawnX = 1120;
  const gridW = 2400;
  const gridH = 900;
  const cells = new Uint8Array(gridW * gridH);
  const surfaceY = new Int32Array(gridW);
  surfaceY.fill(761);

  // Fill dirt/stone below surface
  for (let x = 0; x < gridW; x++) {
    for (let y = 761; y < gridH; y++) {
      cells[y * gridW + x] = y >= 810 ? MAT_STONE : MAT_DIRT;
    }
  }

  const res = stageNearSpawnMetals(cells, gridW, gridH, surfaceY);
  assert.ok(res.ironCells > 0, 'iron_ore outcrop must be placed near spawn');
  assert.ok(res.copperCells > 0, 'copper_ore outcrop must be placed near spawn');
  assert.ok(res.leadCells > 0, 'lead_ore outcrop must be placed near spawn');

  for (const dep of SPAWN_METAL_DEPOSITS) {
    assert.ok(Math.abs(spawnX - dep.xStart) <= NEAR_SPAWN_METAL_MAX_DIST_PX);
    assert.ok(Math.abs(spawnX - dep.xEnd) <= NEAR_SPAWN_METAL_MAX_DIST_PX);
    // Must stay strictly left of starter tree (1034), staging piles (1040..1089), and starter machines (1128..1187)
    assert.ok(dep.xEnd < 1028, `${dep.id} must not overlap starter tree or staging area`);
  }

  // NaN / invalid surfaceY entries are skipped safely without throwing
  const badSurface = [Number.NaN, -50, Number.POSITIVE_INFINITY];
  const safeRes = stageNearSpawnMetals(new Uint8Array(3 * 20), 3, 20, badSurface);
  assert.equal(Number.isFinite(safeRes.totalCells), true);
  assert.equal(safeRes.totalCells, 0);

  // worldgen.ts invokes stageNearSpawnMetals
  const worldgenSrc = fs.readFileSync(new URL('./worldgen.ts', import.meta.url), 'utf8');
  assert.ok(worldgenSrc.includes('stageNearSpawnMetals('));
});
