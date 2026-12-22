import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CRAFTING_RECIPES } from '../game/crafting.ts';
import { BAG_DEFAULT_ITEMS } from '../game/inventory.ts';
import { ResearchSystem, TIER1_RESEARCH_NODES } from '../game/research.ts';
import { getGatherProfile } from '../game/dirtWoodRules.ts';
import { FIRE_EXTINGUISH_DURATION_SEC, stepFireWaterExtinguish } from './fireExtinguish.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '../..');

test('1. Pickaxe removal & research mining: no pickaxe exists and mining_efficiency boosts gather speed & stone yield', () => {
  assert.equal(CRAFTING_RECIPES.some((r) => r.id.includes('pickaxe') || r.outputItemId.includes('pickaxe')), false);
  assert.equal(BAG_DEFAULT_ITEMS.some((i) => i.itemId.includes('pickaxe')), false);

  const rs = new ResearchSystem();
  rs.researchPoints = 5;
  assert.ok(TIER1_RESEARCH_NODES.some((n) => n.id === 'mining_efficiency'));
  assert.equal(rs.unlockNode('mining_efficiency'), false, 'Requires wood_combustion prerequisite');
  assert.equal(rs.unlockNode('wood_combustion'), true);
  assert.equal(rs.unlockNode('mining_efficiency'), true);

  const baseStone = getGatherProfile('HAND', 'STONE', false, 1.0);
  const researchedStone = getGatherProfile('HAND', 'STONE', rs.isUnlocked('mining_efficiency'), 1.25);
  assert.ok(researchedStone.radius > baseStone.radius);
  assert.ok(researchedStone.cooldownTicks < baseStone.cooldownTicks);
  assert.ok(researchedStone.stoneYieldMultiplier > baseStone.stoneYieldMultiplier);
});

test('2. 1.5s water extinguishment: brief contact fades fire, 1.5s sustained contact extinguishes it', () => {
  assert.equal(FIRE_EXTINGUISH_DURATION_SEC, 1.5);

  let exposure = 0;
  let life = 180;
  const dt = 1 / 60;

  // Brief splash (0.5s = 30 ticks): fades flame, does NOT immediately extinguish
  for (let t = 0; t < 30; t++) {
    const res = stepFireWaterExtinguish(exposure, true, dt, life);
    exposure = res.exposureSec;
    life = res.nextLife;
    assert.equal(res.extinguished, false);
  }
  assert.ok(exposure > 0.45 && exposure < 0.55);
  assert.ok(life < 180, 'Flame intensity/life should dampen during water contact');

  // Stop water for 0.2s -> smooth decay without instant flicker
  for (let t = 0; t < 12; t++) {
    const res = stepFireWaterExtinguish(exposure, false, dt, life);
    exposure = res.exposureSec;
    assert.equal(res.extinguished, false);
  }
  assert.ok(exposure > 0.35);

  // Sustained contact for remaining ~1.2s -> extinguishes cleanly at 1.5s total
  let extinguished = false;
  for (let t = 0; t < 90; t++) {
    const res = stepFireWaterExtinguish(exposure, true, dt, life);
    exposure = res.exposureSec;
    life = res.nextLife;
    if (res.extinguished) {
      extinguished = true;
      break;
    }
  }
  assert.equal(extinguished, true);
  assert.equal(life, 0);
});

test('3. Realistic plume: fields.ts channels fire heat upward with steep lateral/downward falloff', () => {
  const fieldsSrc = fs.readFileSync(path.join(rootDir, 'src/simulation/fields.ts'), 'utf8');

  assert.match(fieldsSrc, /Thermal buoyancy: hot air under cold air rises in a tight vertical plume!/);
  assert.match(fieldsSrc, /const riseFrac = Math\.min\(isOutdoor \? 0\.72 : 0\.58/);
  assert.match(fieldsSrc, /const isDown = ni === ti \+ TILES_W;[\s\S]*?isDown && nT < tAdv\s*\?\s*0\.04/);
  assert.match(fieldsSrc, /isHoriz\s*\?\s*isOutdoor\s*\?\s*0\.08\s*:\s*0\.14/);
});
