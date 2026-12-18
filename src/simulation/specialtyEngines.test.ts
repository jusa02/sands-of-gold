import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CombustionGenerator,
  HydroTurbine,
  SolarUpdraftTower,
  StirlingEngine,
  ThermoelectricGenerator,
  TidalTurbine,
} from './specialtyEngines.ts';

test('StirlingEngine & ThermoelectricGenerator: produce electricity from deltaT with Carnot/efficiency bounds', () => {
  const stirling = new StirlingEngine({ id: 'stirl1' });
  const teg = new ThermoelectricGenerator('teg1');

  assert.equal(stirling.step(300, 300), 0);
  assert.equal(teg.step(300, 300), 0);

  const sOut = stirling.step(600, 300);
  const tOut = teg.step(600, 300);

  assert.ok(sOut > 0 && sOut < stirling.heatDrawnW, 'Stirling output must be positive and below heat drawn');
  assert.ok(tOut > 0 && tOut <= teg.maxPowerW, 'TEG output must be positive and bounded');
});

test('HydroTurbine, TidalTurbine, & SolarUpdraftTower: generate clean power from flow and buoyancy', () => {
  const hydro = new HydroTurbine('hydro1');
  const tidal = new TidalTurbine('tidal1');
  const updraft = new SolarUpdraftTower('updraft1', 100, 500, 4);

  assert.equal(hydro.step(0), 0);
  assert.ok(hydro.step(2.5) > 1000, 'Hydro turbine should generate power from flowing water');

  assert.equal(tidal.step(0, 10), 0);
  assert.ok(tidal.step(3.0, 2.0) > 10_000, 'Tidal turbine should generate power from tidal head');

  assert.equal(updraft.step(0, 293.15), 0);
  assert.ok(updraft.step(850, 293.15, 0) > 100, 'Solar updraft tower should generate power from buoyancy');
});

test('CombustionGenerator: spins up with delay, consumes fuel, produces waste heat & exhaust, stops cleanly when empty', () => {
  const gen = new CombustionGenerator({ id: 'diesel1', ratedPowerW: 8000, fuelMassKg: 1.0, spinUpTimeS: 2.0 });

  const dt = 1 / 60;
  const firstOut = gen.step(true, 1.0, dt);
  for (let i = 0; i < 120; i++) {
    gen.step(true, 1.0, dt);
  }
  const fullOut = gen.electricalPowerW;

  assert.ok(fullOut > firstOut * 10, 'Generator should ramp up over spinUpTimeS');
  assert.ok(gen.wasteHeatW > 0 && gen.exhaustGasKg > 0, 'Should produce waste heat and exhaust gas');
  assert.ok(gen.fuelMassKg < 1.0, 'Should consume fuel');

  // Empty fuel -> stops cleanly with no NaN
  gen.fuelMassKg = 0;
  const emptyOut = gen.step(true, 1.0, dt);
  assert.equal(emptyOut, 0);
  assert.ok(Number.isFinite(gen.electricalPowerW) && Number.isFinite(gen.wasteHeatW));
});
