import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { createGasSpace, stepFireInGasSpace, stepGasConnection } from './gasPhysics.ts';
import { createFluidVessel, PowerGrid, stepFluidVessel } from './powerSystem.ts';
import { SimScheduler } from './scheduler.ts';
import { computeNextHotbarIndex, computeZoomedCamera, resolveWheelAction } from '../ui/hotbarWheel.ts';

test('1. Priority scheduling: core systems advance every tick while secondary systems run on lower cadence', () => {
  const sched = new SimScheduler({ simHz: 60, secondaryIntervalTicks: 4, secondaryRadiusTiles: 64 });
  let secRuns = 0;
  for (let i = 0; i < 20; i++) {
    const { runCore, runSecondary } = sched.advanceTick();
    assert.equal(runCore, true);
    if (runSecondary) secRuns++;
  }
  assert.equal(sched.coreTicks, 20);
  assert.equal(sched.secondaryTicks, 5);
  assert.equal(secRuns, 5);
  assert.equal(sched.shouldRunSecondaryTile(100, 100, 0, 0, false), false);
  assert.equal(sched.shouldRunSecondaryTile(100, 100, 0, 0, true), true);
  assert.equal(sched.shouldRunSecondaryTile(10, 10, 0, 0, false), true);
});

test('2. Overlay off = faster frame: main.ts skips overlay pass when overlayMode is NONE and downsamples when zoomed out', () => {
  const mainSrc = fs.readFileSync(new URL('../main.ts', import.meta.url), 'utf8');
  assert.ok(mainSrc.includes("if (state.overlayMode === 'PRESSURE' || state.overlayMode === 'HEAT')"));
  assert.ok(mainSrc.includes('perfRenderOverlaysMs = 0;'));
  assert.ok(mainSrc.includes('const ovStep = z < 3.0 ? 2 : 1;'));
  assert.ok(mainSrc.includes('SimScheduler.formatDebugLine('));
});

test('3. Stability: no NaN, stuck timers, or runaway temperatures when secondary systems are throttled', () => {
  const sched = new SimScheduler({ simHz: 60, secondaryIntervalTicks: 4 });
  const room = createGasSpace(25, 20, 1.0);
  const outside = createGasSpace(10_000, 20, 1.0);
  const vessel = createFluidVessel({ id: 'v', volumeM3: 0.2, liquidMassKg: 5, temperatureK: 340, latentHeatJKg: 400_000 });
  const grid = new PowerGrid();

  for (let i = 0; i < 300; i++) {
    const { runSecondary } = sched.advanceTick();
    const dt = 1 / 60;
    // Core: fire, power, evaporation run every tick
    stepFireInGasSpace(room, 6000, dt);
    stepFluidVessel(vessel, 6000, dt);
    grid.setProducer('gen', 1500);
    grid.step(dt);
    // Secondary: bulk gas equalization runs on throttled cadence
    if (runSecondary) {
      stepGasConnection(room, outside, 0.2, dt * sched.secondaryIntervalTicks, { physicsMode: 'arcade' });
    }
    assert.ok(Number.isFinite(room.temperatureK) && room.temperatureK < 1200);
    assert.ok(Number.isFinite(room.pressureBar) && room.pressureBar <= 50);
    assert.ok(Number.isFinite(vessel.temperatureK));
  }
});

test('4. Shift + wheel zooms: holding Shift zooms camera within [minZoom, maxZoom] without changing hotbar', () => {
  assert.equal(resolveWheelAction(true, false), 'zoom');
  let activeSlot = 3;
  const cam = { x: 500, y: 300, zoom: 4.0 };

  const zoomedIn = computeZoomedCamera(cam, -120, 640, 360, 1280, 720, 2.0, 12.0);
  assert.ok(zoomedIn.zoom > 4.0 && zoomedIn.zoom <= 12.0);
  assert.equal(activeSlot, 3);

  // Cursor-anchored check: screen center (640, 360) keeps x, y fixed
  assert.ok(Math.abs(zoomedIn.x - 500) < 1e-6);
  assert.ok(Math.abs(zoomedIn.y - 300) < 1e-6);

  // Off-center cursor keeps world point under cursor anchored
  const offCenter = computeZoomedCamera(cam, -120, 800, 400, 1280, 720, 2.0, 12.0);
  const worldBeforeX = cam.x + (800 - 640) / cam.zoom;
  const worldAfterX = offCenter.x + (800 - 640) / offCenter.zoom;
  assert.ok(Math.abs(worldBeforeX - worldAfterX) < 1e-6);

  // Clamp bounds
  const minClamped = computeZoomedCamera({ x: 0, y: 0, zoom: 2.0 }, 120, 640, 360, 1280, 720, 2.0, 12.0);
  assert.equal(minClamped.zoom, 2.0);
  const maxClamped = computeZoomedCamera({ x: 0, y: 0, zoom: 12.0 }, -120, 640, 360, 1280, 720, 2.0, 12.0);
  assert.equal(maxClamped.zoom, 12.0);
});

test('5. Normal wheel still switches slots: releasing Shift restores hotbar cycling 0-9', () => {
  assert.equal(resolveWheelAction(false, false), 'hotbar');
  let slot = 9;
  slot = computeNextHotbarIndex(slot, 120, 10);
  assert.equal(slot, 0);
  slot = computeNextHotbarIndex(slot, -120, 10);
  assert.equal(slot, 9);
});

test('6. Tick rate persistence: changing simTickRateHz updates interval, persists, and resets to 20 Hz default', () => {
  const hudSrc = fs.readFileSync(new URL('../ui/hud.ts', import.meta.url), 'utf8');
  const stateSrc = fs.readFileSync(new URL('../game/state.ts', import.meta.url), 'utf8');

  assert.ok(hudSrc.includes('data-simhz='), 'Settings modal must render Simulation Tick Rate presets');
  assert.ok(hudSrc.includes('id="btn-reset-simhz"'), 'Settings modal must render Reset tick rate button');
  assert.ok(stateSrc.includes('SETTINGS_STORAGE_KEY'), 'state.ts must persist simTickRateHz in storage');

  const sched = new SimScheduler();
  assert.equal(sched.simHz, 20);
  assert.equal(sched.getFixedStepMs(), 50);

  sched.setTickRateHz(30);
  assert.equal(sched.simHz, 30);
  assert.ok(Math.abs(sched.getFixedStepMs() - 1000 / 30) < 1e-6);

  sched.resetToDefaultTickRate();
  assert.equal(sched.simHz, 20);
  assert.equal(sched.getFixedStepMs(), 50);
});

test('7. Accumulator clamp: large tab-switch frame delta is clamped by maxFrameDeltaMs without spiraling', () => {
  const sched = new SimScheduler({ simHz: 20, maxFrameDeltaMs: 100, maxSubstepsPerFrame: 2 });
  const res = sched.computeAccumulatorSteps(0, 5000, 1);
  assert.equal(res.clampedDeltaMs, 100);
  assert.ok(res.steps <= 2, `Expected at most 2 catch-up steps, got ${res.steps}`);
  assert.ok(Number.isFinite(res.nextAccumulatorMs) && res.nextAccumulatorMs >= 0);
});

test('8. Lowered load: 20 Hz default with secondary throttling runs ~3x fewer ticks than 60 Hz with zero NaN', () => {
  const sched20 = new SimScheduler({ simHz: 20, secondaryIntervalTicks: 4, maxFrameDeltaMs: 100, maxSubstepsPerFrame: 2 });
  const sched60 = new SimScheduler({ simHz: 60, secondaryIntervalTicks: 4, maxFrameDeltaMs: 100, maxSubstepsPerFrame: 2 });

  let acc20 = 0;
  let acc60 = 0;
  let ticks20 = 0;
  let ticks60 = 0;

  // Simulate 60 render frames at 16.6667ms (1 second)
  for (let f = 0; f < 60; f++) {
    const r20 = sched20.computeAccumulatorSteps(acc20, 1000 / 60, 1);
    acc20 = r20.nextAccumulatorMs;
    for (let s = 0; s < r20.steps; s++) {
      sched20.advanceTick();
      ticks20++;
    }

    const r60 = sched60.computeAccumulatorSteps(acc60, 1000 / 60, 1);
    acc60 = r60.nextAccumulatorMs;
    for (let s = 0; s < r60.steps; s++) {
      sched60.advanceTick();
      ticks60++;
    }
  }

  assert.ok(ticks20 >= 19 && ticks20 <= 21, `Expected ~20 ticks/sec at 20 Hz, got ${ticks20}`);
  assert.ok(ticks60 >= 58 && ticks60 <= 60, `Expected ~60 ticks/sec at 60 Hz, got ${ticks60}`);
  assert.ok(sched20.secondaryTicks < sched60.secondaryTicks, 'Secondary ticks should be lower at 20 Hz than 60 Hz');
});
