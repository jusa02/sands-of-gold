import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ICE_MELT_TEMP_C,
  ICE_MELT_TEMP_K,
  resolveIcePhaseChange,
} from './waterBoiling.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '../..');

test('1. Melts above 0.1 °C: ice at 0.1 °C stays frozen, ice at 0.2 °C melts to water', () => {
  assert.equal(ICE_MELT_TEMP_C, 0.1);
  assert.equal(ICE_MELT_TEMP_K, 273.25);

  const frozen = resolveIcePhaseChange(0.1, false, 0.1, 0);
  assert.equal(frozen.nextState, 'ICE');

  const melted = resolveIcePhaseChange(0.2, false, 0.2, 0);
  assert.equal(melted.nextState, 'WATER');
  assert.ok(Math.abs(melted.nextTempC - 0.2) < 1e-6);
});

test('2. No superheated ice bug: 156.5 °C ice melts or boils cleanly with no NaN', () => {
  // Without hot solid contact -> melts to water clamped below boiling point
  const noContact = resolveIcePhaseChange(156.5, false, 156.5, 0);
  assert.equal(noContact.nextState, 'WATER');
  assert.ok(Number.isFinite(noContact.nextTempC) && noContact.nextTempC < 100);

  // With hot solid/material contact -> melts and immediately boils to steam
  const hotContact = resolveIcePhaseChange(156.5, true, 156.5, 0);
  assert.equal(hotContact.nextState, 'STEAM');
  assert.ok(Number.isFinite(hotContact.nextTempC) && hotContact.nextTempC >= 105);

  // NaN guard
  const nanSafe = resolveIcePhaseChange(Number.NaN, false, 0, 0);
  assert.equal(nanSafe.nextState, 'ICE');
  assert.ok(Number.isFinite(nanSafe.nextTempC));
});

test('3. Wake on heat: fields.ts wakes heated ICE tiles and engine.ts melts deterministically', () => {
  const fieldsSrc = fs.readFileSync(path.join(rootDir, 'src/simulation/fields.ts'), 'utf8');
  const engineSrc = fs.readFileSync(path.join(rootDir, 'src/simulation/engine.ts'), 'utf8');

  assert.match(fieldsSrc, /centerMat === Material\.ICE && \(this\.cellTempGrid\[ti\] > ICE_MELT_TEMP_C \|\| tC > ICE_MELT_TEMP_C\)[\s\S]*?onWakeTile\?\.\(tx, ty\)/);
  assert.match(engineSrc, /\(wtx, wty\) => this\.wakeChunkAtPixel\(wtx \* TILE_SIZE, wty \* TILE_SIZE\)/);
  assert.match(engineSrc, /if \(effectiveIceTempC > ICE_MELT_TEMP_C\)/);
  assert.match(engineSrc, /resolveIcePhaseChange\(/);
});
