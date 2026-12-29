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
  WATER_CONSUMED_PER_SAND,
} from './dirtWoodRules.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '../..');

const MAT_EMPTY = 0;
const MAT_DIRT = 1;
const MAT_SAND = 2;
const MAT_WATER = 4;
const MAT_SEAL_WALL = 8;

test('1. Non-1:1 ratio: batch dirt-to-sand conversion yields strictly fewer sand units than dirt consumed', () => {
  assert.ok(DIRT_TO_SAND_RATIO > 0 && DIRT_TO_SAND_RATIO < 1, 'DIRT_TO_SAND_RATIO must be strictly sub-1:1');

  const w = 12;
  const h = 4;
  const cells = new Uint8Array(w * h);
  const life = new Uint8Array(w * h);
  const accum = createDirtToSandAccumulator();

  // 10 dirt cells in row 2, 10 water cells in row 1 directly above
  const dirtCount = 10;
  for (let x = 1; x <= dirtCount; x++) {
    cells[1 * w + x] = MAT_WATER;
    cells[2 * w + x] = MAT_DIRT;
  }

  let sandProduced = 0;
  let dirtConsumed = 0;
  for (let tick = 0; tick <= DIRT_WATER_SOAK_TICKS; tick++) {
    for (let x = 1; x <= dirtCount; x++) {
      const res = stepDirtWaterSoak(cells, life, w, h, x, 2, DIRT_WATER_SOAK_TICKS, accum);
      if (res.converted) {
        dirtConsumed++;
        sandProduced += res.sandProduced;
      }
    }
  }

  assert.equal(dirtConsumed, dirtCount);
  assert.ok(sandProduced > 0, 'some sand should be produced');
  assert.ok(sandProduced < dirtConsumed, `sandProduced (${sandProduced}) must be < dirtConsumed (${dirtConsumed})`);
});

test('2. Water consumption: conversion reduces nearby water cells, and 0 available water prevents conversion', () => {
  assert.ok(WATER_CONSUMED_PER_SAND > 0 && WATER_CONSUMED_PER_SAND <= 1);

  const w = 12;
  const h = 4;
  const cells = new Uint8Array(w * h);
  const life = new Uint8Array(w * h);
  const accum = createDirtToSandAccumulator();

  // Dry dirt (0 water) -> cannot convert
  cells[2 * w + 1] = MAT_DIRT;
  for (let tick = 0; tick <= DIRT_WATER_SOAK_TICKS + 2; tick++) {
    const res = stepDirtWaterSoak(cells, life, w, h, 1, 2, DIRT_WATER_SOAK_TICKS, accum);
    assert.equal(res.converted, false);
  }
  assert.equal(cells[2 * w + 1], MAT_DIRT, 'dry dirt must never convert to sand');

  // Wet dirt batch: 8 dirt cells each with adjacent water -> consumes water cells
  const batch = 8;
  for (let x = 2; x < 2 + batch; x++) {
    cells[1 * w + x] = MAT_WATER;
    cells[2 * w + x] = MAT_DIRT;
  }

  let waterConsumedCount = 0;
  for (let tick = 0; tick <= DIRT_WATER_SOAK_TICKS; tick++) {
    for (let x = 2; x < 2 + batch; x++) {
      const res = stepDirtWaterSoak(cells, life, w, h, x, 2, DIRT_WATER_SOAK_TICKS, accum);
      if (res.consumedWater) waterConsumedCount++;
    }
  }

  assert.ok(waterConsumedCount >= 1, 'converting dirt to sand must consume water cells');
  let remainingWater = 0;
  for (let x = 2; x < 2 + batch; x++) {
    if (cells[1 * w + x] === MAT_WATER) remainingWater++;
  }
  assert.equal(remainingWater, batch - waterConsumedCount);
});

test('3. No NaN or corner leaks: accumulators stay finite and diagonal block seals prevent water reaction', () => {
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

  // Verify engine.ts uses stepDirtWaterSoak and wiki.ts documents the sub-1:1 + water cost
  const engineSrc = fs.readFileSync(path.join(ROOT, 'src/simulation/engine.ts'), 'utf8');
  assert.match(engineSrc, /stepDirtWaterSoak\(/);
  const wikiSrc = fs.readFileSync(path.join(ROOT, 'src/game/wiki.ts'), 'utf8');
  assert.match(wikiSrc, /sub-1:1/);
});
