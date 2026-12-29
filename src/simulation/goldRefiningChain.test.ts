import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  computeSlagSplitOnSmelt,
  computeSluiceCaptureEfficiency,
  ELECTROLYSIS_POWER_W,
  GOLD_FREEZE_TEMP_C,
  GOLD_MELT_TEMP_C,
  ROCK_CRUSHER_POWER_W,
  SLAG_FREEZE_TEMP_C,
  stepElectrolysisRate,
} from './goldRefining.ts';
import { CRAFTING_RECIPES } from '../game/crafting.ts';
import { ResearchSystem, TIER1_RESEARCH_NODES } from '../game/research.ts';

const root = path.resolve(import.meta.dirname, '..', '..');

test('1. Sluice gravity capture: traps dense gold dust, drops into gold_basin, and modulates with flow speed', () => {
  const baseEff = computeSluiceCaptureEfficiency(1.0);
  const surgeEff = computeSluiceCaptureEfficiency(4.0);
  assert.ok(baseEff > 0.8 && baseEff <= 0.95);
  assert.ok(surgeEff < baseEff, 'Excessive surge velocity must wash uncaptured dust past the trap');
  assert.equal(computeSluiceCaptureEfficiency(Number.NaN), baseEff);

  const engineSrc = fs.readFileSync(path.join(root, 'src/simulation/engine.ts'), 'utf8');
  assert.match(engineSrc, /case MachineType\.SLUICE_BOX:/);
  assert.match(engineSrc, /basinBelow/);
  assert.match(engineSrc, /canPassDiagonalCorner/);

  const machinesSrc = fs.readFileSync(path.join(root, 'src/simulation/machines.ts'), 'utf8');
  assert.match(machinesSrc, /SLUICE_BOX = 36/);
  assert.match(machinesSrc, /type === MachineType\.SLUICE_BOX/);
});

test('2. Crusher -> Smelting slag split: rock_crusher produces crushed_ore and >1064 C separates slag from molten gold', () => {
  assert.equal(GOLD_MELT_TEMP_C, 1064);
  assert.ok(GOLD_FREEZE_TEMP_C < GOLD_MELT_TEMP_C);
  assert.ok(SLAG_FREEZE_TEMP_C < GOLD_FREEZE_TEMP_C);

  assert.equal(computeSlagSplitOnSmelt(900, 0.1).melted, false);
  assert.equal(computeSlagSplitOnSmelt(Number.NaN, 0.1).melted, false);
  const goldSplit = computeSlagSplitOnSmelt(1100, 0.1);
  const slagSplit = computeSlagSplitOnSmelt(1100, 0.8);
  assert.equal(goldSplit.melted, true);
  assert.equal(goldSplit.phase, 'molten_gold');
  assert.equal(slagSplit.melted, true);
  assert.equal(slagSplit.phase, 'molten_slag');

  const materialsSrc = fs.readFileSync(path.join(root, 'src/simulation/materials.ts'), 'utf8');
  assert.match(materialsSrc, /\[Material\.MOLTEN_GOLD\][\s\S]*?density:\s*145/);
  assert.match(materialsSrc, /\[Material\.MOLTEN_SLAG\][\s\S]*?density:\s*34/);
  assert.match(materialsSrc, /\[Material\.GOLD_NUGGET\][\s\S]*?density:\s*135/);

  const engineSrc = fs.readFileSync(path.join(root, 'src/simulation/engine.ts'), 'utf8');
  assert.match(engineSrc, /case MachineType\.ROCK_CRUSHER:/);
  assert.match(engineSrc, /Material\.CRUSHED_ORE/);
});

test('3. Electrolysis power scaling, recipe gating, and PowerGrid demand integration', () => {
  const unpowered = stepElectrolysisRate(0, 1 / 60);
  const halfPowered = stepElectrolysisRate(0.5, 1 / 60);
  const fullPowered = stepElectrolysisRate(1.0, 1 / 60);
  const nanSafe = stepElectrolysisRate(Number.NaN, 1 / 60);

  assert.equal(unpowered.active, false);
  assert.equal(unpowered.progressDelta, 0);
  assert.equal(nanSafe.active, false);
  assert.equal(halfPowered.active, true);
  assert.equal(fullPowered.active, true);
  assert.ok(fullPowered.progressDelta > halfPowered.progressDelta);

  const fieldsSrc = fs.readFileSync(path.join(root, 'src/simulation/fields.ts'), 'utf8');
  assert.match(fieldsSrc, /stepDemandW \+= ROCK_CRUSHER_POWER_W/);
  assert.match(fieldsSrc, /stepDemandW \+= ELECTROLYSIS_POWER_W/);
  assert.equal(ROCK_CRUSHER_POWER_W, 450);
  assert.equal(ELECTROLYSIS_POWER_W, 1200);

  const rs = new ResearchSystem();
  assert.ok(TIER1_RESEARCH_NODES.some((n) => n.id === 'sluice_refining'));
  assert.ok(TIER1_RESEARCH_NODES.some((n) => n.id === 'ore_crushing_smelting'));
  assert.ok(TIER1_RESEARCH_NODES.some((n) => n.id === 'electrolysis_refining'));
  assert.equal(rs.hasMetPrerequisites('electrolysis_refining'), false);

  assert.ok(CRAFTING_RECIPES.some((r) => r.outputItemId === 'sluice_box' && r.requiredResearchId === 'sluice_refining'));
  assert.ok(CRAFTING_RECIPES.some((r) => r.outputItemId === 'rock_crusher' && r.requiredResearchId === 'ore_crushing_smelting'));
  assert.ok(CRAFTING_RECIPES.some((r) => r.outputItemId === 'electrolysis_cell' && r.requiredResearchId === 'electrolysis_refining'));
});
