import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CompressedAirStorage,
  Flywheel,
  PumpedHydroStorage,
  type StorageFailureEvent,
  ThermalBattery,
} from './energyStorage.ts';
import { createFluidVessel, PowerGrid } from './powerSystem.ts';

test('CAES: compresses air, raises pressure, and discharges with net losses (no perpetual motion)', () => {
  const caes = new CompressedAirStorage({
    id: 'caes1',
    volumeM3: 2.0,
    compressorRatedPowerW: 5000,
    compressorEfficiency: 0.72,
    turbineEfficiency: 0.68,
  });

  const dt = 1 / 60;
  let energyInJ = 0;
  for (let i = 0; i < 600; i++) {
    const drawW = caes.stepCharge(1.0, dt);
    energyInJ += drawW * dt;
  }

  assert.ok(caes.vessel.pressureBar > 1.2, `Expected pressure rise > 1.2 bar, got ${caes.vessel.pressureBar}`);

  let energyOutJ = 0;
  for (let i = 0; i < 1200; i++) {
    const outW = caes.stepDischarge(1.0, dt);
    energyOutJ += outW * dt;
  }

  assert.ok(energyOutJ > 100, `Expected positive discharge energy, got ${energyOutJ}J`);
  assert.ok(
    energyOutJ < energyInJ,
    `CAES perpetual motion check failed: out=${energyOutJ}J >= in=${energyInJ}J`
  );
  assert.ok(Number.isFinite(caes.vessel.pressureBar) && Number.isFinite(caes.dischargePowerW));
});

test('ThermalBattery: charges and boils water in FluidVessel cleanly', () => {
  const battery = new ThermalBattery({ id: 'tb1', massKg: 20, temperatureK: 293.15 });
  const vessel = createFluidVessel({
    id: 'v_tb',
    volumeM3: 0.05,
    liquidMassKg: 1.5,
    temperatureK: 360,
    latentHeatJKg: 400_000,
  });

  const dt = 1 / 60;
  for (let i = 0; i < 600; i++) {
    battery.charge(8000, dt);
  }
  assert.ok(battery.temperatureK > 297, `Expected battery to heat up, got ${battery.temperatureK}K`);

  // Force hot battery and discharge into vessel
  battery.temperatureK = 650;
  for (let i = 0; i < 1800; i++) {
    battery.dischargeToVessel(vessel, dt, 1.0);
  }

  assert.ok(vessel.steamMassKg > 0, `Expected steam production from ThermalBattery, got ${vessel.steamMassKg}`);
  assert.ok(battery.temperatureK < 650, 'Battery should cool as it transfers heat');
});

test('Flywheel: buffers grid sags and triggers flywheelFailure on overspeed', () => {
  const fw = new Flywheel({ id: 'fw1', inertiaKgM2: 10, maxAngularVelocity: 100 });
  const grid = new PowerGrid();
  const events: StorageFailureEvent[] = [];

  fw.setEnergyJ(20_000);
  grid.supplyW = 1000;
  grid.demandW = 3000;
  const res = fw.step(grid, 1 / 60, events);
  assert.ok(res.netGridPowerW > 0, 'Flywheel should discharge during deficit');
  assert.ok(res.frictionLossW > 0, 'Flywheel should have bearing friction loss');

  // Overspeed failure check
  fw.angularVelocity = 120; // > 105% of maxAngularVelocity (100)
  fw.step(grid, 1 / 60, events);
  assert.equal(fw.failed, true);
  assert.equal(events.some((e) => e.type === 'flywheelFailure'), true);
});

test('PumpedHydroStorage: pumps uphill and recovers less energy downhill (net losses)', () => {
  const hydro = new PumpedHydroStorage({
    id: 'ph1',
    headHeightM: 50,
    upperMassKg: 0,
    lowerMassKg: 10_000,
    pumpRatedPowerW: 8000,
    pumpEfficiency: 0.78,
    turbineEfficiency: 0.85,
  });

  const dt = 1 / 60;
  let pumpJ = 0;
  for (let i = 0; i < 600; i++) {
    hydro.stepPump(1.0, dt);
    pumpJ += hydro.pumpDrawW * dt;
  }
  assert.ok(hydro.upperMassKg > 50, `Expected water pumped uphill, got ${hydro.upperMassKg}kg`);

  let genJ = 0;
  for (let i = 0; i < 1200; i++) {
    genJ += hydro.stepDischarge(1.0, dt) * dt;
  }

  assert.ok(genJ > 0, 'Hydro turbine should generate power');
  assert.ok(genJ < pumpJ, `Pumped hydro perpetual motion check failed: out=${genJ} >= in=${pumpJ}`);
});
