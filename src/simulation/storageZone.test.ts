import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { EnergyStorageZoneMask, STORAGE_ZONE_REFRESH_INTERVAL_TICKS } from './storageZone.ts';

const root = path.resolve(import.meta.dirname, '..', '..');

test('1. Scoped calculation: unpainted hot/cooling water outside zone does not change stored energy', () => {
  const zone = new EnergyStorageZoneMask(40, 30, 500);
  const totalTiles = 40 * 30;
  const pressureGrid = new Float32Array(totalTiles);
  const airTempGrid = new Float32Array(totalTiles).fill(20);
  const sealedMask = new Uint8Array(totalTiles);

  // Heat/pressurize an unpainted tile outside any painted zone
  const outsideTi = 10 * 40 + 10;
  airTempGrid[outsideTi] = 240;
  pressureGrid[outsideTi] = 150;

  const emptyRes = zone.computeScopedStorageEnergy({ pressureGrid, airTempGrid, sealedMask }, 20);
  assert.equal(emptyRes.thermalJ, 0);
  assert.equal(emptyRes.pressureJ, 0);

  // Cooling that unpainted tile also leaves stored energy at 0
  airTempGrid[outsideTi] = 20;
  pressureGrid[outsideTi] = 0;
  const cooledRes = zone.computeScopedStorageEnergy({ pressureGrid, airTempGrid, sealedMask }, 20);
  assert.equal(cooledRes.thermalJ, 0);
  assert.equal(cooledRes.pressureJ, 0);

  // Verify main.ts uses scoped computeScopedStorageEnergy instead of global loop
  const mainSrc = fs.readFileSync(path.join(root, 'src/main.ts'), 'utf8');
  assert.match(mainSrc, /computeScopedStorageEnergy/);
  assert.ok(STORAGE_ZONE_REFRESH_INTERVAL_TICKS >= 15);
});

test('2. Paint & erase accuracy: painting/erasing tiles updates stored energy and persists across save/load', () => {
  const zone = new EnergyStorageZoneMask(40, 30, 500);
  const totalTiles = 40 * 30;
  const pressureGrid = new Float32Array(totalTiles);
  const airTempGrid = new Float32Array(totalTiles).fill(20);
  const sealedMask = new Uint8Array(totalTiles);

  const tiA = 5 * 40 + 5;
  const tiB = 5 * 40 + 6;
  airTempGrid[tiA] = 120; // +100 C above ambient
  pressureGrid[tiA] = 10; // +10 kPa
  airTempGrid[tiB] = 120;
  pressureGrid[tiB] = 10;

  assert.equal(zone.paintTile(5, 5), true);
  assert.equal(zone.isDirty(), true);
  const oneTile = zone.computeScopedStorageEnergy({ pressureGrid, airTempGrid, sealedMask }, 20);
  assert.ok(oneTile.thermalJ > 0);
  assert.ok(oneTile.pressureJ > 0);

  assert.equal(zone.paintTile(6, 5), true);
  const twoTiles = zone.computeScopedStorageEnergy({ pressureGrid, airTempGrid, sealedMask }, 20);
  assert.ok(Math.abs(twoTiles.thermalJ - oneTile.thermalJ * 2) < 1e-6);
  assert.ok(Math.abs(twoTiles.pressureJ - oneTile.pressureJ * 2) < 1e-6);

  // Erase one tile
  assert.equal(zone.eraseTile(6, 5), true);
  const afterErase = zone.computeScopedStorageEnergy({ pressureGrid, airTempGrid, sealedMask }, 20);
  assert.ok(Math.abs(afterErase.thermalJ - oneTile.thermalJ) < 1e-6);

  // Save/load roundtrip (including safe empty default for legacy saves)
  const saved = zone.toJSON();
  const restored = new EnergyStorageZoneMask(40, 30, 500);
  restored.fromJSON(undefined);
  assert.equal(restored.getPaintedCount(), 0);
  restored.fromJSON(saved);
  assert.equal(restored.getPaintedCount(), 1);
  assert.equal(restored.hasTile(5, 5), true);
  assert.equal(restored.hasTile(6, 5), false);
});

test('3. Performance & guard safety: large unpainted worlds stay O(1) with zero NaN or out-of-bounds reads', () => {
  const zone = new EnergyStorageZoneMask(600, 480, 100);
  const totalTiles = 600 * 480;
  const pressureGrid = new Float32Array(totalTiles);
  const airTempGrid = new Float32Array(totalTiles).fill(20);
  const sealedMask = new Uint8Array(totalTiles);

  // Out-of-bounds paint/erase safely rejected
  assert.equal(zone.paintTile(-1, 0), false);
  assert.equal(zone.paintTile(600, 0), false);
  assert.equal(zone.paintTile(0, 480), false);
  assert.equal(zone.paintTile(Number.NaN, 5), false);
  assert.equal(zone.eraseTile(-5, -5), false);

  // NaN in air grids inside painted tile is sanitized
  assert.equal(zone.paintTile(10, 10), true);
  const ti = 10 * 600 + 10;
  pressureGrid[ti] = Number.NaN;
  airTempGrid[ti] = Number.NaN;
  const res = zone.computeScopedStorageEnergy({ pressureGrid, airTempGrid, sealedMask }, Number.NaN);
  assert.equal(Number.isFinite(res.thermalJ), true);
  assert.equal(Number.isFinite(res.pressureJ), true);
  assert.equal(res.thermalJ, 0);
  assert.equal(res.pressureJ, 0);

  // Fast on large unpainted world
  zone.clear();
  const t0 = performance.now();
  for (let i = 0; i < 1000; i++) {
    zone.computeScopedStorageEnergy({ pressureGrid, airTempGrid, sealedMask }, 20);
  }
  const elapsedMs = performance.now() - t0;
  assert.ok(elapsedMs < 50, `1000 empty-zone evaluations took ${elapsedMs.toFixed(2)}ms`);
});
