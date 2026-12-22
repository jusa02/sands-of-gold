import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { FIRE_EXTINGUISH_DURATION_SEC, stepFireWaterExtinguish } from './fireExtinguish.ts';
import { canPassDiagonalCorner } from './cornerSeal.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '../..');

test('1. Fast extinguishment: sustained water contact extinguishes fire in <= 0.4s with no NaN', () => {
  assert.ok(FIRE_EXTINGUISH_DURATION_SEC <= 0.4);
  assert.equal(FIRE_EXTINGUISH_DURATION_SEC, 0.3);

  let exposure = 0;
  let life = 200;
  const dt = 1 / 20; // 20 Hz default tick rate
  let ticks = 0;
  let extinguished = false;

  while (ticks < 20) {
    ticks++;
    const res = stepFireWaterExtinguish(exposure, true, dt, life);
    assert.ok(Number.isFinite(res.exposureSec) && res.exposureSec >= 0);
    assert.ok(Number.isFinite(res.intensityRatio) && res.intensityRatio >= 0);
    exposure = res.exposureSec;
    life = res.nextLife;
    if (res.extinguished) {
      extinguished = true;
      break;
    }
  }

  assert.equal(extinguished, true);
  assert.ok(ticks * dt <= 0.4, `Expected extinguishment <= 0.4s, got ${ticks * dt}s`);
});

test('2. Diagonal corner seal (water & steam): corner-touching solids block diagonal travel', () => {
  // Solids at (5, 5) and (6, 6); open chambers at (6, 5) and (5, 6)
  const isSolid = (cx: number, cy: number) => (cx === 5 && cy === 5) || (cx === 6 && cy === 6);

  // Diagonal move from (6, 5) to (5, 6) must be blocked because (5, 5) and (6, 6) are solid
  assert.equal(canPassDiagonalCorner(6, 5, 5, 6, isSolid), false);
  // Reverse diagonal (steam rising) from (5, 6) to (6, 5) must also be blocked
  assert.equal(canPassDiagonalCorner(5, 6, 6, 5, isSolid), false);
  // Single-solid corner block: if (5, 5) is solid and (6, 6) is open, still blocked
  assert.equal(
    canPassDiagonalCorner(6, 5, 5, 6, (cx, cy) => cx === 5 && cy === 5),
    false
  );
  // Cardinal moves remain open
  assert.equal(canPassDiagonalCorner(6, 5, 7, 5, isSolid), true);

  // Verify engine.ts enforces canMoveDiagonally on both LIQUID and STEAM
  const engineSrc = fs.readFileSync(path.join(rootDir, 'src/simulation/engine.ts'), 'utf8');
  assert.match(engineSrc, /else if \(def\.state === MaterialState\.LIQUID\)[\s\S]*?this\.canMoveDiagonally\(x, y, x \+ dir, y \+ 1\)/);
  assert.match(engineSrc, /else if \(mat === Material\.STEAM\)[\s\S]*?this\.canMoveDiagonally\(x, y, nx, ny\)/);
});

test('3. Chunk-boundary corner seal: diagonal corner pinch straddling chunk border blocks leaks', () => {
  // CHUNK_SIZE = 32: solids at (31, 31) and (32, 32) straddle chunk border x=31|32, y=31|32
  const isChunkCornerSolid = (cx: number, cy: number) => (cx === 31 && cy === 31) || (cx === 32 && cy === 32);

  assert.equal(canPassDiagonalCorner(32, 31, 31, 32, isChunkCornerSolid), false);
  assert.equal(canPassDiagonalCorner(31, 32, 32, 31, isChunkCornerSolid), false);
});
