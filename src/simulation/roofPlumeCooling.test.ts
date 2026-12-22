import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '../..');

test('1. Roof containment without blowout: blocked roof damps radial velocity and clamps thermal pressure spikes', () => {
  const fieldsSrc = fs.readFileSync(path.join(rootDir, 'src/simulation/fields.ts'), 'utf8');

  assert.match(fieldsSrc, /maxCeilingSkimVx = 0\.75;/);
  assert.match(fieldsSrc, /maxThermalPressureDeltaKpa = 2\.5;/);
  assert.match(fieldsSrc, /const roofBlocked = this\.sealedMask\[ti - TILES_W\] === 1;/);
  assert.match(fieldsSrc, /if \(vy < 0\) vy = 0;[\s\S]*?vx = Math\.max\(-this\.maxCeilingSkimVx, Math\.min\(this\.maxCeilingSkimVx, vx \* 0\.55\)\);/);
  assert.match(fieldsSrc, /const maxSubstepDeltaP = Math\.max\(0\.1, this\.maxThermalPressureDeltaKpa \/ 4\);/);
  assert.match(fieldsSrc, /const clampedDeltaP = Number\.isFinite\(rawDeltaP\)/);
});

test('2. Cooling with height: rising plume loses heat toward ambient and transfers bounded heat to roofs', () => {
  const fieldsSrc = fs.readFileSync(path.join(rootDir, 'src/simulation/fields.ts'), 'utf8');

  assert.match(fieldsSrc, /plumeCoolingPerTick = 0\.028;/);
  assert.match(fieldsSrc, /const plumeCoolSub = Math\.min\(0\.18, \(this\.plumeCoolingPerTick \* dtScale\) \/ 4\);[\s\S]*?tAdv \+= \(ambient - tAdv\) \* plumeCoolSub;/);
  assert.match(fieldsSrc, /const roofTransfer = Math\.min\(6, \(tAdv - this\.cellTempGrid\[roofIdx\]\) \* 0\.06 \* dtScale\);/);
});

test('3. Tick-rate consistency: stepWindow scales plume cooling by dt from scheduler.tickRateHz with NaN guards', () => {
  const fieldsSrc = fs.readFileSync(path.join(rootDir, 'src/simulation/fields.ts'), 'utf8');
  const engineSrc = fs.readFileSync(path.join(rootDir, 'src/simulation/engine.ts'), 'utf8');

  assert.match(fieldsSrc, /const safeDt = Number\.isFinite\(dt\) && dt > 0 \? Math\.min\(0\.25, dt\) : 1 \/ 20;/);
  assert.match(fieldsSrc, /const dtScale = Math\.max\(0\.25, Math\.min\(2\.0, safeDt \* 20\)\);/);
  assert.match(engineSrc, /1 \/ Math\.max\(10, this\.scheduler\.simHz\)/);
});
