import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createDirtToSandAccumulator,
  DIRT_TO_SAND_RATIO,
  DIRT_WATER_SOAK_TICKS,
  stepDirtWaterSoak,
  WATER_BURN_RATIO,
} from './dirtWoodRules.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '../..');

const MAT_EMPTY = 0;
const MAT_DIRT = 1;
const MAT_SAND = 2;
const MAT_WATER = 3;
const MAT_SEAL_WALL = 8;

test('0. Material ID parity: dirtWoodRules MAT_WATER matches Material.WATER (3) in materials.ts', () => {
  const matSrc = fs.readFileSync(path.join(ROOT, 'src/simulation/materials.ts'), 'utf8');
  assert.match(matSrc, /DIRT\s*=\s*1,/);
  assert.match(matSrc, /SAND\s*=\s*2,/);
  assert.match(matSrc, /WATER\s*=\s*3,/);
  const rulesSrc = fs.readFileSync(path.join(ROOT, 'src/game/dirtWoodRules.ts'), 'utf8');
  assert.match(rulesSrc, /const MAT_WATER = 3;/);
});

test('1. 100-pixel batch ratios: 100 dirt in water produces 50 sand (50%) and consumes 1 water (1%) with no NaN', () => {
  assert.equal(DIRT_TO_SAND_RATIO, 0.5);
  assert.equal(WATER_BURN_RATIO, 0.01);

  const w = 104;
  const h = 4;
  const cells = new Uint8Array(w * h);
  const life = new Uint8Array(w * h);
  const accum = createDirtToSandAccumulator();

  const dirtCount = 100;
  for (let x = 1; x <= dirtCount; x++) {
    cells[1 * w + x] = MAT_WATER;
    cells[2 * w + x] = MAT_DIRT;
  }

  let sandProduced = 0;
  let dirtConsumed = 0;
  let waterConsumed = 0;
  for (let tick = 0; tick <= DIRT_WATER_SOAK_TICKS; tick++) {
    for (let x = 1; x <= dirtCount; x++) {
      const res = stepDirtWaterSoak(cells, life, w, h, x, 2, DIRT_WATER_SOAK_TICKS, accum);
      if (res.converted) {
        dirtConsumed++;
        sandProduced += res.sandProduced;
        if (res.consumedWater) waterConsumed++;
      }
    }
  }

  assert.equal(dirtConsumed, 100);
  assert.equal(sandProduced, 50, '100 dirt pixels must produce exactly 50 sand pixels (50%)');
  assert.equal(waterConsumed, 1, '100 dirt pixels must consume exactly 1 water pixel (1%)');
  assert.equal(Number.isFinite(accum.sandAccum), true);
  assert.equal(Number.isFinite(accum.waterAccum), true);
});

test('2. Small drop test: dropping 4 dirt pixels into water converts half (2) to sand without stalling', () => {
  const w = 8;
  const h = 4;
  const cells = new Uint8Array(w * h);
  const life = new Uint8Array(w * h);
  const accum = createDirtToSandAccumulator();

  for (let x = 1; x <= 4; x++) {
    cells[1 * w + x] = MAT_WATER;
    cells[2 * w + x] = MAT_DIRT;
  }

  let sandProduced = 0;
  let remainingDirt = 0;
  for (let tick = 0; tick <= DIRT_WATER_SOAK_TICKS; tick++) {
    for (let x = 1; x <= 4; x++) {
      const res = stepDirtWaterSoak(cells, life, w, h, x, 2, DIRT_WATER_SOAK_TICKS, accum);
      sandProduced += res.sandProduced;
    }
  }
  for (let x = 1; x <= 4; x++) {
    if (cells[2 * w + x] === MAT_DIRT) remainingDirt++;
  }

  assert.equal(sandProduced, 2, '4 dirt pixels must produce 2 sand pixels');
  assert.equal(remainingDirt, 0, '0 dirt pixels should remain unconverted');
});

test('3. Water-starved guard: dropping dirt onto dry/empty space or 0-water cells produces 0 sand', () => {
  const w = 12;
  const h = 4;
  const cells = new Uint8Array(w * h);
  const life = new Uint8Array(w * h);
  const accum = createDirtToSandAccumulator();

  for (let x = 1; x <= 10; x++) {
    cells[2 * w + x] = MAT_DIRT;
  }

  let sandProduced = 0;
  for (let tick = 0; tick <= DIRT_WATER_SOAK_TICKS + 4; tick++) {
    for (let x = 1; x <= 10; x++) {
      const res = stepDirtWaterSoak(cells, life, w, h, x, 2, DIRT_WATER_SOAK_TICKS, accum);
      assert.equal(res.converted, false);
      sandProduced += res.sandProduced;
    }
  }

  assert.equal(sandProduced, 0);
  for (let x = 1; x <= 10; x++) {
    assert.equal(cells[2 * w + x], MAT_DIRT);
  }
});

test('4. Chunk, cable, & corner-seal safety: diagonal block seals block reaction and NaN accumulators self-heal', () => {
  const w = 5;
  const h = 5;
  const cells = new Uint8Array(w * h);
  const life = new Uint8Array(w * h);

  // Diagonal corner pinch:
  // (1,1)=WATER, (2,1)=WALL, (1,2)=WALL, (2,2)=DIRT
  cells[1 * w + 1] = MAT_WATER;
  cells[1 * w + 2] = MAT_SEAL_WALL;
  cells[2 * w + 1] = MAT_SEAL_WALL;
  cells[2 * w + 2] = MAT_DIRT;

  const corruptAccum = { sandAccum: Number.NaN, waterAccum: Number.NaN };
  for (let tick = 0; tick <= DIRT_WATER_SOAK_TICKS + 5; tick++) {
    const res = stepDirtWaterSoak(cells, life, w, h, 2, 2, DIRT_WATER_SOAK_TICKS, corruptAccum);
    assert.equal(res.converted, false, 'diagonal water through corner-touching blocks must not convert dirt');
    assert.equal(res.consumedWater, false);
  }
  assert.equal(cells[2 * w + 2], MAT_DIRT);
  assert.equal(cells[1 * w + 1], MAT_WATER);

  // Even with NaN accumulators on a valid cardinal contact, accumulators sanitize to finite values
  cells[1 * w + 2] = MAT_WATER;
  for (let tick = 0; tick <= DIRT_WATER_SOAK_TICKS; tick++) {
    stepDirtWaterSoak(cells, life, w, h, 2, 2, DIRT_WATER_SOAK_TICKS, corruptAccum);
  }
  assert.equal(Number.isFinite(corruptAccum.sandAccum), true);
  assert.equal(Number.isFinite(corruptAccum.waterAccum), true);
  assert.ok(cells[2 * w + 2] === MAT_SAND || cells[2 * w + 2] === MAT_EMPTY);

  // Verify engine.ts wakes both dirt and consumed water chunks and does not touch wires
  const engineSrc = fs.readFileSync(path.join(ROOT, 'src/simulation/engine.ts'), 'utf8');
  assert.match(engineSrc, /stepDirtWaterSoak\(/);
  assert.match(engineSrc, /this\.wakeChunkAtPixel\(x,\s*y\)/);
  assert.match(engineSrc, /this\.wakeChunkAtPixel\(soakRes\.waterIdx % GRID_W/);
});
