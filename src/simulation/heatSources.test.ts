import assert from 'node:assert/strict';
import test from 'node:test';
import { ThermalBattery } from './energyStorage.ts';
import {
  BiogasDigester,
  ConcentratedSolarCollector,
  GasBurner,
  GeothermalWell,
  type HeatSourceHazardEvent,
  NuclearReactor,
} from './heatSources.ts';
import { createFluidVessel } from './powerSystem.ts';

test('ConcentratedSolarCollector: heats ThermalBattery proportionally to irradiance and cloud cover', () => {
  const solar = new ConcentratedSolarCollector({ id: 'csc1', mirrorCount: 10, mirrorAreaM2: 2 });
  const tb = new ThermalBattery({ id: 'tb_solar', massKg: 20, temperatureK: 293.15 });

  const clearW = solar.step(900, 0.0, 1 / 60, tb);
  const cloudyW = solar.step(900, 0.8, 1 / 60, tb);

  assert.ok(clearW > cloudyW * 2, `Clear solar (${clearW}W) should greatly exceed cloudy (${cloudyW}W)`);
  assert.ok(tb.temperatureK > 293.15, 'ThermalBattery should warm up from solar heat');
});

test('GeothermalWell: cools reservoir under heavy draw and recovers when idle', () => {
  const well = new GeothermalWell({
    id: 'geo1',
    baseRockTempK: 520,
    reservoirHeatCapacityJK: 100_000,
    recoveryCoeffWPerK: 200,
    maxFlowKgS: 10,
  });

  const dt = 1 / 60;
  for (let i = 0; i < 300; i++) {
    well.step(1.0, 293.15, dt);
  }
  const drawnTemp = well.reservoirTempK;
  assert.ok(drawnTemp < 520, `Expected reservoir cooling under draw, got ${drawnTemp}K`);

  for (let i = 0; i < 300; i++) {
    well.step(0, 293.15, dt);
  }
  assert.ok(well.reservoirTempK > drawnTemp, 'Reservoir should recover when flow stops');
});

test('NuclearReactor: generates controlled heat with cooling, triggers meltdownRisk when cooling stops', () => {
  const reactor = new NuclearReactor({
    id: 'nuc1',
    maxThermalPowerW: 200_000,
    coreHeatCapacityJK: 10_000,
    meltdownTempK: 1000,
  });
  reactor.controlRodPosition = 0.8;
  reactor.coreTempK = 420;
  const vessel = createFluidVessel({ id: 'v_nuc', volumeM3: 1.0, liquidMassKg: 50, temperatureK: 295 });
  const hazards: HeatSourceHazardEvent[] = [];

  for (let i = 0; i < 300; i++) {
    reactor.step(10.0, 1 / 60, vessel, hazards);
  }
  assert.ok(vessel.temperatureK > 295, 'Coolant vessel should heat up');
  assert.equal(reactor.meltdown, false);

  // Stop cooling completely -> rapid heatup and meltdownRisk hazard
  for (let i = 0; i < 1800; i++) {
    reactor.step(0, 1 / 60, undefined, hazards);
  }
  assert.equal(hazards.some((h) => h.type === 'meltdownRisk'), true);
});

test('BiogasDigester & GasBurner: produces pressurized gas and burns it to boil water', () => {
  const digester = new BiogasDigester({ id: 'bio1', vesselVolumeM3: 1.0, organicWasteKg: 20, fermentationRateKgS: 0.5 });
  const burner = new GasBurner('gb1', 0.1, 45_000_000, 0.82);
  const vessel = createFluidVessel({ id: 'v_bio', volumeM3: 0.1, liquidMassKg: 2, temperatureK: 365, latentHeatJKg: 400_000 });

  for (let i = 0; i < 300; i++) {
    digester.step(1 / 60);
  }
  assert.ok(digester.gasVessel.pressureBar > 1.5, `Expected biogas pressure > 1.5 bar, got ${digester.gasVessel.pressureBar}`);

  for (let i = 0; i < 600; i++) {
    burner.step(digester, 1.0, 1 / 60, vessel);
  }
  assert.ok(vessel.steamMassKg > 0, 'GasBurner should boil water into steam');
});
