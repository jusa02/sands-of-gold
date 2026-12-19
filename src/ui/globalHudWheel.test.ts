import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { createGasSpace, stepGasConnection } from '../simulation/gasPhysics.ts';
import {
  createCoalBoiler,
  createFluidVessel,
  createSteamTurbine,
  PowerGrid,
  stepCoalBoiler,
  stepFluidVessel,
  stepSteamTurbine,
} from '../simulation/powerSystem.ts';
import { computeNextHotbarIndex, shouldScrollHotbarForWheelTarget } from './hotbarWheel.ts';

test('1. HUD toggles: Pressure and Temp buttons are in normal HUD topBar and removed from Esc menu', () => {
  const hudSrc = fs.readFileSync(new URL('./hud.ts', import.meta.url), 'utf8');

  assert.ok(hudSrc.includes('id="hud-pressure"'), 'Normal HUD must render #hud-pressure button');
  assert.ok(hudSrc.includes('id="hud-heat"'), 'Normal HUD must render #hud-heat button');
  assert.ok(hudSrc.includes("this.pressureBtnEl.classList.toggle('btn-accent', pressureActive)"), 'Pressure button must show active toggle state');
  assert.ok(hudSrc.includes("this.heatBtnEl.classList.toggle('btn-accent', heatActive)"), 'Temp button must show active toggle state');
  assert.equal(hudSrc.includes('id="esc-pressure"'), false, 'Pressure button must be removed from Esc menu');
  assert.equal(hudSrc.includes('id="esc-heat"'), false, 'Temp button must be removed from Esc menu');
});

test('2. Scroll-wheel hotbar: wheel events wrap across slots 0-9 and yield to open modals/scrollable panes', () => {
  assert.equal(computeNextHotbarIndex(0, 120, 10), 1);
  assert.equal(computeNextHotbarIndex(9, 120, 10), 0);
  assert.equal(computeNextHotbarIndex(0, -120, 10), 9);
  assert.equal(computeNextHotbarIndex(5, -120, 10), 4);
  assert.equal(computeNextHotbarIndex(3, 0, 10), 3);

  assert.equal(shouldScrollHotbarForWheelTarget({ closest: () => null }, false), true);
  assert.equal(shouldScrollHotbarForWheelTarget({ closest: () => null }, true), false);
  assert.equal(shouldScrollHotbarForWheelTarget({ closest: () => ({}) }, false), false);

  const mainSrc = fs.readFileSync(new URL('../main.ts', import.meta.url), 'utf8');
  assert.ok(mainSrc.includes('computeNextHotbarIndex(state.bag.activeHotbarIndex, e.deltaY, 10)'));
  assert.ok(mainSrc.includes('shouldScrollHotbarForWheelTarget('));
});

test('3. Proximity gating restored: main.ts scopes engine.step and defenses to player proximity window', () => {
  const mainSrc = fs.readFileSync(new URL('../main.ts', import.meta.url), 'utf8');
  const engineSrc = fs.readFileSync(new URL('../simulation/engine.ts', import.meta.url), 'utf8');

  assert.ok(
    mainSrc.includes('engine.step(simX0, simY0, simX1, simY1, state.climate)'),
    'main.ts must pass the player-proximity window (simX0, simY0, simX1, simY1) to engine.step'
  );
  assert.ok(
    mainSrc.includes('stepEnemiesAndDefenses(simX0, simY0, simX1 - simX0, simY1 - simY0)'),
    'main.ts must pass the player-proximity window to stepEnemiesAndDefenses'
  );
  assert.ok(engineSrc.includes('viewMinX = 0') && engineSrc.includes('viewMaxX = GRID_W'), 'engine.step must accept window bounds');

  // Simulate a distant boiler + steam vessel + vented room independent of player position
  const grid = new PowerGrid();
  const boiler = createCoalBoiler({ id: 'distant_boiler', coalMassKg: 10 });
  const vessel = createFluidVessel({ id: 'distant_vessel', volumeM3: 0.1, liquidMassKg: 2, temperatureK: 350, latentHeatJKg: 400_000 });
  const turbine = createSteamTurbine({ id: 'distant_turbine', nozzleAreaM2: 0.002, turbineEfficiency: 0.45, generatorEfficiency: 0.9 });
  const distantRoom = createGasSpace(20, 20, 1.0);
  const exterior = createGasSpace(10_000, 20, 1.0);
  let lastFlow = 0;
  let peakSupplyW = 0;

  for (let i = 0; i < 600; i++) {
    const dt = 1 / 60;
    const heatW = stepCoalBoiler(boiler, dt, vessel);
    stepFluidVessel(vessel, heatW, dt);
    const electricalPowerW = stepSteamTurbine(turbine, vessel, dt);
    grid.setProducer('distant_turbine', electricalPowerW);
    grid.step(dt);
    if (grid.supplyW > peakSupplyW) peakSupplyW = grid.supplyW;
    distantRoom.temperatureK = Math.max(distantRoom.temperatureK, vessel.temperatureK * 0.85);
    const flow = stepGasConnection(distantRoom, exterior, 0.25, dt, { physicsMode: 'arcade' });
    lastFlow = flow.massFlowRate;
  }

  assert.ok(vessel.temperatureK > 360, `Expected distant vessel to heat up, got ${vessel.temperatureK} K`);
  assert.ok(vessel.steamMassKg > 0 || peakSupplyW > 0, 'Expected distant vessel to boil steam');
  assert.ok(peakSupplyW > 0, `Expected distant turbine to supply grid power, got ${peakSupplyW} W`);
  assert.ok(Math.abs(lastFlow) > 0 || exterior.moles > distantRoom.moles, 'Expected distant room vent airflow to stay active');
});
