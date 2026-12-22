import assert from 'node:assert/strict';
import test from 'node:test';
import { PowerGrid } from '../simulation/powerSystem.ts';
import {
  BASE_REACH_TILES,
  EnergyUpgradeSystem,
  isWithinReachTiles,
} from './energyUpgrades.ts';
import { ResearchSystem } from './research.ts';

test('1. 10-tile reach enforcement: tiles within 10 tiles succeed, beyond 10 tiles rejected (unless God Mode)', () => {
  const exo = new EnergyUpgradeSystem();
  assert.equal(exo.getReachTiles(), BASE_REACH_TILES);
  assert.equal(BASE_REACH_TILES, 10);

  const px = 100;
  const py = 100;
  // 9 tiles away (36 px) -> within 10-tile reach
  assert.equal(isWithinReachTiles(px, py, px + 36, py, exo.getReachTiles(), false), true);
  // 11 tiles away (44 px) -> out of 10-tile reach
  assert.equal(isWithinReachTiles(px, py, px + 44, py, exo.getReachTiles(), false), false);
  // God mode overrides reach
  assert.equal(isWithinReachTiles(px, py, px + 44, py, exo.getReachTiles(), true), true);
});

test('2. Energy-purchased upgrades: reach_expansion deducts grid energy safely and unlocks further tiles', () => {
  const grid = new PowerGrid();
  const exo = new EnergyUpgradeSystem();
  grid.surplusEnergyJ = 30_000;

  // Cannot buy without enough energy if cost exceeds available
  assert.equal(exo.canPurchase('reach_expansion', grid), true);
  assert.equal(exo.purchase('reach_expansion', grid), true);
  assert.equal(exo.getLevel('reach_expansion'), 1);
  assert.equal(exo.getReachTiles(), 14);
  assert.equal(grid.getAvailableEnergyJ(), 24_000);

  // Now 12 tiles away (48 px) is within 14-tile reach!
  assert.equal(isWithinReachTiles(100, 100, 148, 100, exo.getReachTiles(), false), true);

  // Second level costs 20,000 J -> leaves 4,000 J
  assert.equal(exo.purchase('reach_expansion', grid), true);
  assert.equal(exo.getReachTiles(), 18);
  assert.equal(grid.getAvailableEnergyJ(), 4_000);

  // Third level costs 60,000 J -> rejected, energy stays non-negative 4,000 J
  assert.equal(exo.purchase('reach_expansion', grid), false);
  assert.equal(exo.getReachTiles(), 18);
  assert.equal(grid.getAvailableEnergyJ(), 4_000);
});

test('3. Flight upgrade: purchasing flight_duration increases flight capacity and persists across save/load', () => {
  const grid = new PowerGrid();
  grid.surplusEnergyJ = 25_000;
  const exo = new EnergyUpgradeSystem();
  const baseFlight = exo.getFlightDurationS();
  assert.equal(baseFlight, 1.5);

  assert.equal(exo.purchase('flight_duration', grid), true);
  assert.equal(exo.purchase('flight_duration', grid), true);
  assert.ok(exo.getFlightDurationS() > baseFlight);
  assert.equal(exo.getFlightDurationS(), 5.0);

  const saved = exo.toJSON();
  const loaded = new EnergyUpgradeSystem();
  loaded.fromJSON(saved);
  assert.equal(loaded.getLevel('flight_duration'), 2);
  assert.equal(loaded.getFlightDurationS(), 5.0);

  // Legacy/empty save migration defaults cleanly
  loaded.fromJSON(undefined);
  assert.equal(loaded.getLevel('flight_duration'), 0);
  assert.equal(loaded.getReachTiles(), 10);
});

test('4. Tree separation & prerequisites: purchasing energy upgrades leaves ResearchSystem intact', () => {
  const grid = new PowerGrid();
  grid.surplusEnergyJ = 50_000;
  const exo = new EnergyUpgradeSystem();
  const rs = new ResearchSystem();
  rs.researchPoints = 3;
  rs.unlockNode('wood_combustion');

  // gather_cadence requires reach_expansion >= 1
  assert.equal(exo.hasMetPrerequisites('gather_cadence'), false);
  assert.equal(exo.purchase('gather_cadence', grid), false);

  assert.equal(exo.purchase('reach_expansion', grid), true);
  assert.equal(exo.hasMetPrerequisites('gather_cadence'), true);
  assert.equal(exo.purchase('gather_cadence', grid), true);

  // ResearchSystem state is completely unaffected
  assert.equal(rs.researchPoints, 2);
  assert.equal(rs.isUnlocked('wood_combustion'), true);
});
