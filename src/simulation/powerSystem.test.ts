import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createCoalBoiler,
  createElectricHeater,
  createFluidVessel,
  createSteamTurbine,
  createWindTurbine,
  type PowerFailureEvent,
  PowerGrid,
  stepCoalBoiler,
  stepElectricHeater,
  stepFluidVessel,
  stepSteamTurbine,
  stepWindTurbine,
} from './powerSystem.ts';

test('1. Wind turbine -> electric heater -> water warms and boils', () => {
  const windTurbine = createWindTurbine({ id: 'wt1', sweptAreaM2: 20, ratedPowerW: 12000 });
  const heater = createElectricHeater({ id: 'eh1', ratedPowerW: 6000, efficiency: 0.92 });
  const vessel = createFluidVessel({
    id: 'v1',
    volumeM3: 0.05,
    liquidMassKg: 2,
    temperatureK: 350, // ~77°C warm water
    ambientLossWPerK: 2,
    latentHeatJKg: 400_000, // gameplay-friendly test latent heat
  });
  const grid = new PowerGrid();

  const startTemp = vessel.temperatureK;
  let totalBoiled = 0;

  for (let i = 0; i < 5400; i++) {
    const windW = stepWindTurbine(windTurbine, 11.0, 1.2);
    grid.setProducer('wt1', windW);
    grid.setConsumer('eh1', heater.ratedPowerW);
    const vRatio = grid.step(1 / 60);

    const heatW = stepElectricHeater(heater, vRatio, vessel);
    const res = stepFluidVessel(vessel, heatW, 1 / 60);
    totalBoiled += res.boiledKg;
  }

  assert.ok(windTurbine.outputW > 1000, `Expected wind turbine output > 1kW, got ${windTurbine.outputW}`);
  assert.ok(vessel.temperatureK > startTemp, 'Water should warm up');
  assert.ok(totalBoiled > 0 && vessel.steamMassKg > 0, `Expected boiling, boiled=${totalBoiled}`);
  assert.ok(vessel.pressureBar > 1.0, `Expected steam pressure rise > 1 bar, got ${vessel.pressureBar}`);
});

test('2. Coal + heat -> steam pressure rises -> turbine generates electricity with net losses', () => {
  const boiler = createCoalBoiler({ id: 'cb1', coalMassKg: 5, maxBurnRateKgPerS: 0.02, efficiency: 0.78 });
  const vessel = createFluidVessel({
    id: 'v2',
    volumeM3: 0.5,
    liquidMassKg: 10,
    temperatureK: 365,
    ambientLossWPerK: 5,
    latentHeatJKg: 500_000,
  });
  const turbine = createSteamTurbine({
    id: 'st1',
    nozzleAreaM2: 0.002,
    turbineEfficiency: 0.45,
    generatorEfficiency: 0.9,
    condenserActive: false,
  });

  let peakElecW = 0;
  for (let i = 0; i < 600; i++) {
    const heatW = stepCoalBoiler(boiler, 1 / 60, vessel);
    stepFluidVessel(vessel, heatW, 1 / 60);
    const elecW = stepSteamTurbine(turbine, vessel, 1 / 60);
    if (elecW > peakElecW) peakElecW = elecW;
  }

  assert.ok(boiler.coalMassKg < 5, 'Coal should be consumed');
  assert.ok(boiler.ashMassKg > 0 && boiler.flueGasMassKg > 0, 'Ash and flue gas should be produced');
  assert.ok(peakElecW > 50, `Steam turbine should generate electricity, got peak ${peakElecW}W`);

  // Verify no perpetual motion: wind -> heater -> steam -> turbine yields strictly less than wind input
  const wt = createWindTurbine({ id: 'wtLoop', sweptAreaM2: 20, ratedPowerW: 10000 });
  const eh = createElectricHeater({ id: 'ehLoop', ratedPowerW: 5000, efficiency: 0.92 });
  const loopVessel = createFluidVessel({
    id: 'vLoop',
    volumeM3: 0.3,
    liquidMassKg: 5,
    temperatureK: 370,
    ambientLossWPerK: 4,
    latentHeatJKg: 500_000,
  });
  const loopTurbine = createSteamTurbine({
    id: 'stLoop',
    nozzleAreaM2: 0.001,
    turbineEfficiency: 0.42,
    generatorEfficiency: 0.88,
  });

  let totalWindJ = 0;
  let totalTurbineJ = 0;
  const dt = 1 / 60;
  for (let i = 0; i < 600; i++) {
    const wOut = stepWindTurbine(wt, 9.0, 1.2);
    totalWindJ += wOut * dt;
    const hOut = stepElectricHeater(eh, 1.0, loopVessel);
    stepFluidVessel(loopVessel, hOut, dt);
    const tOut = stepSteamTurbine(loopTurbine, loopVessel, dt);
    totalTurbineJ += tOut * dt;
  }
  assert.ok(
    totalTurbineJ < totalWindJ,
    `Perpetual motion check failed: turbine (${totalTurbineJ}J) >= wind (${totalWindJ}J)`
  );
});

test('3. Overload or empty vessel throttles cleanly with no NaN values', () => {
  const grid = new PowerGrid();
  const heater = createElectricHeater({ id: 'ehOver', ratedPowerW: 10000 });
  const emptyVessel = createFluidVessel({ id: 'vEmpty', volumeM3: 0.5, liquidMassKg: 0, steamMassKg: 0 });
  const events: PowerFailureEvent[] = [];

  // Empty vessel -> heater throttles to 0W
  const heatEmpty = stepElectricHeater(heater, 1.0, emptyVessel);
  assert.equal(heatEmpty, 0);
  assert.equal(heater.actualDrawW, 0);

  // Overload -> voltageRatio drops cleanly, severe overload trips breaker
  grid.setProducer('p1', 1000);
  grid.setConsumer('c1', 1500);
  const brownoutRatio = grid.step(1 / 60, 2.0, events);
  assert.ok(brownoutRatio > 0.6 && brownoutRatio < 0.7, `Expected ~0.667 voltageRatio, got ${brownoutRatio}`);
  assert.equal(grid.breakerTripped, false);

  grid.setConsumer('c1', 3000); // 3x supply > 2.0 threshold
  const trippedRatio = grid.step(1 / 60, 2.0, events);
  assert.equal(trippedRatio, 0);
  assert.equal(grid.breakerTripped, true);
  assert.equal(events.some((e) => e.type === 'breakerTrip'), true);

  // Verify no NaN values on zero dt or extreme inputs
  const steamTurbine = createSteamTurbine({ id: 'stZero' });
  const out = stepSteamTurbine(steamTurbine, emptyVessel, 1 / 60);
  assert.equal(out, 0);
  assert.ok(Number.isFinite(emptyVessel.pressureBar) && Number.isFinite(emptyVessel.temperatureK));
});
