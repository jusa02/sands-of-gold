import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TreeFarmManager } from '../simulation/treeFarming.ts';
import { PowerGrid } from '../simulation/powerSystem.ts';
import {
  BASE_REACH_TILES,
  EnergyUpgradeSystem,
  getReachCircleRadiusScreenPx,
  isWithinReachTiles,
} from './energyUpgrades.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '../..');

test('1. Sapling seating & 1-per-tile rule: sapling seats 1 cell into dirt and second sapling stays above ground', () => {
  const w = 24;
  const h = 24;
  const cells = new Uint8Array(w * h);
  const farm = new TreeFarmManager();

  // Fill rows 16..23 with DIRT (1)
  for (let y = 16; y < h; y++) {
    for (let x = 0; x < w; x++) {
      cells[y * w + x] = 1; // MAT_DIRT
    }
  }

  // Drop sapling in air above dirt at (6, 10) -> settles and seats into dirt surface at y=16
  const first = farm.dropOrPlantSapling(cells, w, h, 6, 10, 4);
  assert.equal(first.planted, true);
  assert.equal(first.droppedLoose, false);
  assert.equal(first.y, 16, 'Sapling should be seated 1 cell down into the dirt surface (y=16)');
  assert.equal(cells[16 * w + 6], 12); // MAT_SEED
  assert.equal(farm.saplings.size, 1);

  // Drop a second sapling onto the same tile (x=7 is in same 4px tile tx=1) -> stays above ground, not stacked
  const second = farm.dropOrPlantSapling(cells, w, h, 7, 10, 4);
  assert.equal(second.planted, false);
  assert.equal(second.droppedLoose, true);
  assert.equal(second.y, 15, 'Second sapling should remain above ground at y=15');
  assert.equal(cells[15 * w + 7], 12); // loose MAT_SEED above ground
  assert.equal(farm.saplings.size, 1, 'Only 1 planted sapling allowed per tile');

  // Breaking dirt below uproots cleanly
  cells[17 * w + 6] = 0;
  let uprooted = 0;
  const stepRes = farm.stepSaplings(cells, w, h, 0.5, () => 20, () => false, undefined, () => uprooted++);
  assert.equal(stepRes.uprooted, 1);
  assert.equal(uprooted, 1);
  assert.equal(farm.saplings.size, 0);
});

test('2. Doubled reach & circle sync: base reach is 10 tiles and circle radius updates on reach_expansion', () => {
  assert.equal(BASE_REACH_TILES, 10);
  const exo = new EnergyUpgradeSystem();
  const grid = new PowerGrid();
  grid.surplusEnergyJ = 50_000;

  // At level 0: 10 tiles (40 px at 4 px/tile)
  assert.equal(exo.getReachTiles(), 10);
  assert.equal(isWithinReachTiles(100, 100, 139, 100, exo.getReachTiles(), false, 4), true);
  assert.equal(isWithinReachTiles(100, 100, 144, 100, exo.getReachTiles(), false, 4), false);
  assert.equal(getReachCircleRadiusScreenPx(exo.getReachTiles(), 4, 2.5), 10 * 4 * 2.5);

  // Upgrade reach_expansion -> 14 tiles
  assert.equal(exo.purchase('reach_expansion', grid), true);
  assert.equal(exo.getReachTiles(), 14);
  assert.equal(isWithinReachTiles(100, 100, 144, 100, exo.getReachTiles(), false, 4), true);
  assert.equal(getReachCircleRadiusScreenPx(exo.getReachTiles(), 4, 2.5), 14 * 4 * 2.5);

  // Verify main.ts draws the reach circle using getReachCircleRadiusScreenPx(state.playerReachTiles, TILE_SIZE, z)
  const mainSrc = fs.readFileSync(path.join(rootDir, 'src/main.ts'), 'utf8');
  assert.match(mainSrc, /getReachCircleRadiusScreenPx\(state\.playerReachTiles,\s*TILE_SIZE,\s*z\)/);
  assert.match(mainSrc, /ctx\.arc\(pcx,\s*pcy,\s*reachRadiusPx,\s*0,\s*Math\.PI \* 2\)/);
});
