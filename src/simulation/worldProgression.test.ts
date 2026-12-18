import assert from 'node:assert/strict';
import test from 'node:test';
import { BiomeWorld, breachSealedCavern, PurificationPylon } from './biomes.ts';
import { CoolingLoop } from './cogenerationFailures.ts';
import { CompressedAirCannon, createEnemy, LaserTurret, stepEnemyPhysicsActions } from './defense.ts';
import { CompressedAirStorage } from './energyStorage.ts';
import { createGasSpace, DEFAULT_AIR_COOLING_DAMPING, stepAirCooling } from './gasPhysics.ts';
import { solveWallLayerTemperatures, WALL_MATERIALS, WallLayerStack } from './insulation.ts';
import { PowerGrid } from './powerSystem.ts';

test('1. Cooling rate: air cools 1.5x slower with airCoolingDamping = 1.5 compared to baseline', () => {
  const dt = 1 / 60;
  const baseTemp = stepAirCooling(100, 0, 1.5, dt, 1.0);
  const dampedTemp = stepAirCooling(100, 0, 1.5, dt, DEFAULT_AIR_COOLING_DAMPING);

  const baseDrop = 100 - baseTemp;
  const dampedDrop = 100 - dampedTemp;
  const ratio = baseDrop / dampedDrop;

  assert.ok(
    Math.abs(ratio - 1.5) < 1e-6,
    `Expected 1.5x slower cooling ratio, got ${ratio}`
  );
});

test('2. Wall insulation: 3-tile concrete wall at 100°C inner face yields ~3x cooler outer face', () => {
  const oneLayer = solveWallLayerTemperatures(100, 0, [WALL_MATERIALS.CONCRETE]);
  const threeConcrete = solveWallLayerTemperatures(100, 0, [
    WALL_MATERIALS.CONCRETE,
    WALL_MATERIALS.CONCRETE,
    WALL_MATERIALS.CONCRETE,
  ]);
  const threeInsulated = solveWallLayerTemperatures(100, 0, [
    WALL_MATERIALS.INSULATION,
    WALL_MATERIALS.INSULATION,
    WALL_MATERIALS.INSULATION,
  ]);

  assert.ok(
    Math.abs(threeConcrete.outerSurfaceTempC - 33.333) < 0.5,
    `Expected ~33.3°C outer face for 3-tile concrete, got ${threeConcrete.outerSurfaceTempC}`
  );
  assert.ok(
    threeConcrete.outerSurfaceTempC < oneLayer.outerSurfaceTempC,
    '3-tile wall must attenuate heat strictly more than 1-tile wall'
  );
  assert.ok(
    threeInsulated.outerSurfaceTempC < threeConcrete.outerSurfaceTempC,
    'Better insulator must attenuate heat strictly more than concrete'
  );

  // Transient WallLayerStack converges cleanly without NaN
  const stack = new WallLayerStack([
    WALL_MATERIALS.CONCRETE,
    WALL_MATERIALS.CONCRETE,
    WALL_MATERIALS.CONCRETE,
  ], 0);
  for (let i = 0; i < 600; i++) stack.step(100, 0, 1 / 60);
  assert.ok(Number.isFinite(stack.getOuterSurfaceTempC()) && stack.getOuterSurfaceTempC() < 40);
});

test('3. Purification loop: pylon halts on power/pressure drop and permanently clears corruption when sustained', () => {
  const world = new BiomeWorld({ singleBiome: false });
  const pylon = new PurificationPylon({ id: 'py1', x: 80, y: 120, radius: 30, purifyRatePerS: 0.25 });

  assert.ok(world.sampleTile(80, 120).corruption > 0, 'Left surface should start corrupted');

  // Power sag pauses purification
  pylon.step(world, 0.4, 2000, 1.5, true, 1.0);
  assert.equal(pylon.paused, true);
  assert.equal(pylon.progress, 0);

  // Sustained power + pressure + cooling completes purification
  for (let i = 0; i < 10; i++) {
    pylon.step(world, 1.0, 4500, 1.5, true, 0.5);
  }
  assert.equal(pylon.completed, true);
  assert.equal(world.sampleTile(80, 120).corruption, 0);
});

test('4. Weapon coupling: air cannon loses fire rate as pressure drops; laser turret overheats if cooling fails', () => {
  const storage = new CompressedAirStorage({ id: 'caes_w', volumeM3: 1.0 });
  storage.vessel.moles = 250; // High pressure (~6 bar)
  const cannon = new CompressedAirCannon('ac1', storage, 4.0, 25, 1.5, 0.5);
  const enemies = [createEnemy('e1', 'heat_seeker', 10, 10, 500)];

  cannon.step(enemies, 1 / 60);
  const highPressureRate = cannon.currentFireRateHz;

  // Drop tank pressure -> fire rate drops
  storage.vessel.moles = 75;
  cannon.step(enemies, 1 / 60);
  const lowPressureRate = cannon.currentFireRateHz;
  assert.ok(
    lowPressureRate < highPressureRate,
    `Fire rate should drop with pressure: ${lowPressureRate} < ${highPressureRate}`
  );

  // Laser turret with failing (hot) cooling loop overheats and shuts down
  const grid = new PowerGrid();
  grid.setProducer('nuc', 20_000);
  const cooling = new CoolingLoop({ id: 'cl_laser', coolantMassKg: 50, temperatureK: 365, maxTempK: 365 });
  const laser = new LaserTurret('las1', 6000, 5000, 90);
  const target = [createEnemy('e2', 'saboteur', 5, 5, 5000)];

  let didOverheat = false;
  for (let i = 0; i < 1000; i++) {
    grid.step(1 / 60);
    laser.step(grid, cooling, target, 1 / 60);
    if (laser.overheated) didOverheat = true;
  }
  assert.equal(didOverheat, true, 'Laser turret should overheat when cooling loop fails');

  // Verify enemy physics interaction (heat_seeker moves toward hot tile)
  const seeker = createEnemy('e3', 'heat_seeker', 0, 0, 100);
  stepEnemyPhysicsActions([seeker], 1.0, { hottestTile: { x: 100, y: 0 } });
  assert.ok(seeker.x > 0, 'Heat-seeker should path toward hottest tile');
});

test('5. Breach dynamics: breaking wall between high-pressure cavern and tunnel equalizes smoothly with no NaN', () => {
  const cavern = createGasSpace(12, 80, 3.5);
  const tunnel = createGasSpace(12, 15, 1.0);

  for (let i = 0; i < 600; i++) {
    const res = breachSealedCavern(cavern, tunnel, 0.8, 1 / 60);
    assert.ok(Number.isFinite(res.flowVelocity) && Number.isFinite(res.deltaP));
  }

  assert.ok(
    Math.abs(cavern.pressureBar - tunnel.pressureBar) < 0.01,
    `Cavern and tunnel should equalize: ${cavern.pressureBar} vs ${tunnel.pressureBar}`
  );
});

test('6. Single-biome generation: default BiomeWorld produces only baseline SAFE_START with zero corruption or hazards', () => {
  const world = new BiomeWorld();
  assert.equal(world.singleBiome, true);

  const coords = [
    [10, 50],
    [290, 150],
    [580, 150],
    [300, 450],
  ];
  for (const [tx, ty] of coords) {
    const s = world.sampleTile(tx, ty);
    assert.equal(s.biome, 'SAFE_START');
    assert.equal(s.corruption, 0);
    assert.equal(s.freezeRisk, false);
    assert.equal(s.toxicGasRisk, false);
    assert.equal(world.isPurified(tx, ty), true);
  }
});

