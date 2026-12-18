import assert from 'node:assert/strict';
import test from 'node:test';
import {
  type CogenerationFailureEvent,
  Condenser,
  CoolingLoop,
  GridStability,
  ReliefValve,
} from './cogenerationFailures.ts';
import { Flywheel } from './energyStorage.ts';
import { createFluidVessel, createSteamTurbine, PowerGrid, stepSteamTurbine } from './powerSystem.ts';

test('Condenser + CoolingLoop: cool loop improves vacuum & recovers district heat; hot loop degrades efficiency', () => {
  const vessel = createFluidVessel({
    id: 'v_cond',
    volumeM3: 0.5,
    liquidMassKg: 10,
    steamMassKg: 2.0,
    temperatureK: 420,
  });
  const turbine = createSteamTurbine({ id: 'st_cond', nozzleAreaM2: 0.002 });
  const coolLoop = new CoolingLoop({ id: 'cl1', coolantMassKg: 200, temperatureK: 293.15 });
  const condenser = new Condenser({ id: 'cond1' });
  const greenhouse = { temperatureK: 285, heatCapacityJK: 50_000 };

  stepSteamTurbine(turbine, vessel, 1 / 60);
  const recovered = condenser.step(turbine, vessel, coolLoop, 1 / 60, greenhouse);
  assert.ok(recovered > 0, 'Condenser should recover waste heat');
  assert.ok(greenhouse.temperatureK > 285, 'District heating should warm greenhouse');
  const coolVacuum = turbine.condenserVacuumBar;

  // Warm cooling loop degrades vacuum (higher backpressure)
  coolLoop.temperatureK = 360;
  condenser.step(turbine, vessel, coolLoop, 1 / 60);
  assert.ok(
    turbine.condenserVacuumBar > coolVacuum,
    `Hot cooling loop should degrade vacuum: ${turbine.condenserVacuumBar} > ${coolVacuum}`
  );
});

test('ReliefValve: vents safely when operational, triggers pipeBurst when frozen', () => {
  const vessel = createFluidVessel({
    id: 'v_rv',
    volumeM3: 0.2,
    liquidMassKg: 5,
    steamMassKg: 3.0,
    temperatureK: 460,
    maxPressureBar: 30,
  });
  const valve = new ReliefValve({ id: 'rv1', setPressureBar: 4.0, burstPressureBar: 8.0 });
  const events: CogenerationFailureEvent[] = [];

  const vented = valve.stepFluidVessel(vessel, 1 / 60, events);
  assert.equal(valve.isOpen, true);
  assert.ok(vented > 0, 'Operational relief valve should vent steam above setPressureBar');
  assert.equal(valve.pipeBurst, false);

  // Freeze valve and raise pressure above burst threshold
  valve.frozen = true;
  vessel.steamMassKg = 5.0;
  valve.stepFluidVessel(vessel, 1 / 60, events);
  assert.equal(valve.pipeBurst, true);
  assert.equal(events.some((e) => e.type === 'pipeBurst'), true);
});

test('GridStability: inrush surge sags frequency without flywheel, buffered with flywheel', () => {
  const grid = new PowerGrid();
  grid.setProducer('gen', 4000);
  grid.setConsumer('base', 3500);
  const stab = new GridStability(grid, 50);
  const events: CogenerationFailureEvent[] = [];

  stab.triggerInrushSurge(3000);
  for (let i = 0; i < 15; i++) {
    stab.step(1 / 60, undefined, undefined, events);
  }
  assert.ok(stab.frequencyHz < 49.5, `Expected frequency sag without flywheel, got ${stab.frequencyHz}`);

  // Now with charged flywheel
  const grid2 = new PowerGrid();
  grid2.setProducer('gen', 4000);
  grid2.setConsumer('base', 3500);
  const stab2 = new GridStability(grid2, 50);
  const fw = new Flywheel({ id: 'fw_buf', inertiaKgM2: 20 });
  fw.setEnergyJ(50_000);

  stab2.triggerInrushSurge(3000);
  for (let i = 0; i < 15; i++) {
    stab2.step(1 / 60, fw);
  }
  assert.ok(
    stab2.frequencyHz > stab.frequencyHz,
    `Flywheel should buffer frequency sag: ${stab2.frequencyHz} > ${stab.frequencyHz}`
  );
});
