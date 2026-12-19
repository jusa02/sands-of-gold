import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import {
  AIR_STEAM_THRESHOLD_TEMP_C,
  AIR_STEAM_THRESHOLD_TEMP_K,
  canAirConvertToSteam,
  createGasSpace,
  KELVIN_OFFSET,
  kelvinToCelsius,
  stepChimneyPlume2D,
  stepFireInGasSpace,
  stepGasConnection,
} from './gasPhysics.ts';

test('1. Two sealed spaces (100°C and 20°C, equal moles) yield deltaP ≈ 0.27 bar', () => {
  const hot = createGasSpace(10, 20, 1.0);
  const cold = createGasSpace(10, 20, 1.0);

  // Heat the sealed hot room from 20°C to 100°C with same amount of gas (Gay-Lussac)
  hot.temperatureK = 100 + 273.15;
  const flow = stepGasConnection(hot, cold, 0, 1 / 60); // Closed door (area = 0)

  assert.ok(flow.deltaP > 0.26 && flow.deltaP < 0.29, `Expected deltaP ~0.273 bar, got ${flow.deltaP}`);
});

test('2. Opening a door equalizes pressures and mixes temperatures without oscillating', () => {
  const roomA = createGasSpace(10, 20, 1.0);
  roomA.temperatureK = 100 + 273.15; // Sealed heated to 100°C (~1.273 bar)
  const roomB = createGasSpace(10, 20, 1.0); // 20°C (1.0 bar)

  let prevSign = 1;
  let flips = 0;
  for (let i = 0; i < 600; i++) {
    const res = stepGasConnection(roomA, roomB, 0.5, 1 / 60, { physicsMode: 'arcade' });
    const sign = Math.sign(res.deltaP);
    if (sign !== 0 && sign !== prevSign && Math.abs(res.deltaP) > 1e-4) {
      flips++;
      prevSign = sign;
    }
  }

  assert.equal(flips, 0, `Expected monotonic equalization without oscillation, got ${flips} flips`);
  assert.ok(
    Math.abs(roomA.pressureBar - roomB.pressureBar) < 0.002,
    `Pressures should equalize: A=${roomA.pressureBar}, B=${roomB.pressureBar}`
  );
  const avgC = (kelvinToCelsius(roomA.temperatureK) + kelvinToCelsius(roomB.temperatureK)) / 2;
  assert.ok(avgC > 55 && avgC < 65, `Mixed temp should be near 60°C, got ${avgC}°C`);
});

test('3. Doubling opening area (0.5 m² -> 1.0 m²) doubles mass flow rate', () => {
  const a1 = createGasSpace(10, 20, 1.0);
  a1.temperatureK = 100 + 273.15;
  const b1 = createGasSpace(10, 20, 1.0);

  const a2 = createGasSpace(10, 20, 1.0);
  a2.temperatureK = 100 + 273.15;
  const b2 = createGasSpace(10, 20, 1.0);

  const resHalf = stepGasConnection(a1, b1, 0.5, 1 / 60, { physicsMode: 'realistic' });
  const resFull = stepGasConnection(a2, b2, 1.0, 1 / 60, { physicsMode: 'realistic' });

  const ratio = resFull.massFlowRate / resHalf.massFlowRate;
  assert.ok(Math.abs(ratio - 2.0) < 1e-6, `Expected 2.0x mass flow rate, got ${ratio}`);
});

test('4. 7 kPa room venting: 1.07 bar room vents smoothly to 1.0 bar ambient without stalling', () => {
  const room = createGasSpace(10, 20, 1.07); // +7 kPa overpressure
  const ambient = createGasSpace(1000, 20, 1.0); // Large ambient exterior

  const initialFlow = stepGasConnection(room, ambient, 0.25, 1 / 60, { physicsMode: 'realistic' });
  assert.ok(initialFlow.flowVelocity > 10, `Expected strong subsonic outflow, got ${initialFlow.flowVelocity}`);
  assert.ok(initialFlow.massFlowRate > 1, `Expected positive outward mass flow, got ${initialFlow.massFlowRate}`);
  assert.equal(initialFlow.choked, false, '7 kPa should be subsonic (not choked)');
  assert.equal(initialFlow.isOverpressurized, true);

  for (let i = 0; i < 600; i++) {
    stepGasConnection(room, ambient, 0.25, 1 / 60, { physicsMode: 'realistic' });
  }

  assert.ok(
    Math.abs(room.pressureBar - ambient.pressureBar) < 0.002,
    `Room should vent down to ambient: room=${room.pressureBar}, ambient=${ambient.pressureBar}`
  );
});

test('5. Fire pressure rise: fire in sealed room raises temperatureK and pressureBar; opening vent relieves pressure', () => {
  const sealedRoom = createGasSpace(4, 20, 1.0);
  const ambient = createGasSpace(1000, 20, 1.0);
  const startTempK = sealedRoom.temperatureK;

  // Ignite fire in sealed room (heat + small exhaust gas generation)
  for (let i = 0; i < 300; i++) {
    const fireRes = stepFireInGasSpace(sealedRoom, 25_000, 1 / 60, 0.5);
    assert.ok(Number.isFinite(fireRes.pressureBar) && Number.isFinite(fireRes.temperatureK));
  }

  assert.ok(sealedRoom.temperatureK > startTempK + 20, `Fire should heat room, got ${sealedRoom.temperatureK}K`);
  assert.ok(sealedRoom.pressureBar > 1.12, `Fire should raise sealed pressure, got ${sealedRoom.pressureBar} bar`);
  const peakPressure = sealedRoom.pressureBar;

  // Open a vent -> excess pressure escapes
  for (let i = 0; i < 300; i++) {
    stepGasConnection(sealedRoom, ambient, 0.4, 1 / 60, { physicsMode: 'arcade' });
  }
  assert.ok(sealedRoom.pressureBar < peakPressure - 0.1, 'Opening vent should relieve fire pressure');
});

test('6. Fire equilibrium (no runaway): long-running fire stabilizes strictly below flame temperature', () => {
  const room = createGasSpace(2, 20, 1.0);
  const flameTempK = 900;
  let lastRes = stepFireInGasSpace(room, 25_000, 1 / 60, 0, { flameTempK, wallRValue: 2.0 });

  for (let i = 0; i < 7200; i++) {
    lastRes = stepFireInGasSpace(room, 25_000, 1 / 60, 0, { flameTempK, wallRValue: 2.0 });
    assert.ok(Number.isFinite(lastRes.temperatureK) && Number.isFinite(lastRes.netHeatW));
  }

  assert.ok(
    room.temperatureK < flameTempK - 100,
    `Room must stabilize strictly below flame temp (${flameTempK}K), got ${room.temperatureK}K`
  );
  assert.ok(
    Math.abs(room.temperatureK - lastRes.equilibriumTempK) < 5,
    `Room should converge near equilibriumTempK (${lastRes.equilibriumTempK}K), got ${room.temperatureK}K`
  );
  assert.ok(lastRes.heatLossW > 0 && Math.abs(lastRes.netHeatW) < 250, 'Net heat should approach 0 at equilibrium');
});

test('7. Insulation vs loss balance: better insulation raises steady-state temp; opening vent lowers it smoothly', () => {
  const poorRoom = createGasSpace(2, 20, 1.0);
  const insulatedRoom = createGasSpace(2, 20, 1.0);
  const ambient = createGasSpace(1000, 20, 1.0);

  for (let i = 0; i < 7200; i++) {
    stepFireInGasSpace(poorRoom, 20_000, 1 / 60, 0, { wallRValue: 1.0 });
    stepFireInGasSpace(insulatedRoom, 20_000, 1 / 60, 0, { wallRValue: 6.0 });
  }

  assert.ok(
    insulatedRoom.temperatureK > poorRoom.temperatureK + 20,
    `Insulated room (${insulatedRoom.temperatureK}K) should be warmer than poorly insulated (${poorRoom.temperatureK}K)`
  );

  const preVentTemp = insulatedRoom.temperatureK;
  for (let i = 0; i < 600; i++) {
    stepFireInGasSpace(insulatedRoom, 20_000, 1 / 60, 0, { wallRValue: 6.0 });
    const flow = stepGasConnection(insulatedRoom, ambient, 0.5, 1 / 60, { physicsMode: 'arcade' });
    assert.ok(Number.isFinite(flow.flowVelocity) && Number.isFinite(insulatedRoom.temperatureK));
  }

  assert.ok(
    insulatedRoom.temperatureK < preVentTemp,
    `Opening vent should lower steady-state temperature (${insulatedRoom.temperatureK}K < ${preVentTemp}K)`
  );
});

import { step2DBuoyancyGrid } from './gasPhysics.ts';

test('8. Removing hot ceiling above 150C room rises without dropping to -45C or NaN', () => {
  const w = 12;
  const h = 12;
  const ambientC = 20;
  const hotC = 150;
  const tempGrid = new Float32Array(w * h);
  const nextGrid = new Float32Array(w * h);
  const sealedMask = new Uint8Array(w * h);

  tempGrid.fill(ambientC);

  // Build a sealed room in y = 6..10, x = 3..8 with ceiling at y = 6
  for (let y = 6; y <= 10; y++) {
    for (let x = 3; x <= 8; x++) {
      const isWall = y === 6 || y === 10 || x === 3 || x === 8;
      if (isWall) {
        sealedMask[y * w + x] = 1;
        tempGrid[y * w + x] = hotC; // hot ceiling & walls
      } else {
        tempGrid[y * w + x] = hotC; // 150 C interior air
      }
    }
  }

  // Remove the ceiling (y = 6, x = 4..7)
  for (let x = 4; x <= 7; x++) {
    sealedMask[6 * w + x] = 0;
  }

  let initialOpenSum = 0;
  let openCount = 0;
  for (let i = 0; i < w * h; i++) {
    if (!sealedMask[i]) {
      initialOpenSum += tempGrid[i];
      openCount++;
    }
  }

  for (let step = 0; step < 600; step++) {
    step2DBuoyancyGrid(tempGrid, nextGrid, sealedMask, w, h, ambientC);
    for (let i = 0; i < w * h; i++) {
      if (!sealedMask[i]) {
        const t = tempGrid[i];
        assert.ok(Number.isFinite(t), `Cell ${i} became non-finite at step ${step}`);
        assert.ok(t >= ambientC - 1e-4, `Cell ${i} dropped below ambient (${t}C) at step ${step}`);
        assert.ok(t <= hotC + 1e-4, `Cell ${i} exceeded initial hot temp (${t}C) at step ${step}`);
      }
    }
  }

  // Verify hot air actually rose into the upper ambient cells (y = 2..5)
  let upperTempSum = 0;
  for (let x = 4; x <= 7; x++) {
    upperTempSum += tempGrid[4 * w + x];
  }
  assert.ok(upperTempSum / 4 > ambientC + 1, `Heat should rise into upper cells (avg=${upperTempSum / 4}C)`);

  // Verify approximate heat conservation across open cells
  let finalOpenSum = 0;
  for (let i = 0; i < w * h; i++) {
    if (!sealedMask[i]) finalOpenSum += tempGrid[i];
  }
  const avgDiff = Math.abs(finalOpenSum - initialOpenSum) / openCount;
  assert.ok(avgDiff < 2.0, `Total heat should be conserved within tolerance (avgDiff=${avgDiff}C)`);
});

import {
  createGasColumnCell,
  MAX_PRESSURE_BAR,
  MAX_PRESSURE_KPA,
  stepColumnFloorVenting,
  updateGasState,
} from './gasPhysics.ts';

test('9. Floor venting: overpressurized room with ceiling steam vents downward through floor opening', () => {
  // 3-cell vertical column at 5.0 bar, 140°C: steam at ceiling (index 0), air below (1, 2)
  const cells = [
    createGasColumnCell(5, 140, 5.0, 0.9), // ceiling: 90% steam
    createGasColumnCell(5, 140, 5.0, 0.0), // middle: air
    createGasColumnCell(5, 140, 5.0, 0.0), // floor: air
  ];
  const ambient = createGasSpace(10000, 20, 1.0);
  const initialTotalSteam = cells.reduce((s, c) => s + c.steamMoles, 0);

  for (let i = 0; i < 600; i++) {
    stepColumnFloorVenting(cells, ambient, 0.35, 1 / 60);
    for (const c of cells) {
      assert.ok(Number.isFinite(c.gas.pressureBar) && Number.isFinite(c.steamMoles));
    }
  }

  const finalTotalSteam = cells.reduce((s, c) => s + c.steamMoles, 0);
  assert.ok(
    finalTotalSteam < initialTotalSteam * 0.5,
    `Ceiling steam must vent through floor opening (initial=${initialTotalSteam.toFixed(1)}, final=${finalTotalSteam.toFixed(1)})`
  );
  assert.ok(
    cells[0].gas.pressureBar < 1.5,
    `Room pressure should trend toward ambient 1.0 bar (got ${cells[0].gas.pressureBar.toFixed(2)} bar)`
  );
});

test('10. 5000 kPa ceiling: sealed vessel reaches and holds 5000 kPa (50 bar) without 200 kPa cap or NaN', () => {
  assert.equal(MAX_PRESSURE_KPA, 5000);
  assert.equal(MAX_PRESSURE_BAR, 50.0);

  const vessel = createGasSpace(10, 200, 50.0);
  updateGasState(vessel);
  assert.ok(
    Math.abs(vessel.pressureBar - 50.0) < 0.05,
    `Vessel should hold 50 bar / 5000 kPa (got ${vessel.pressureBar} bar)`
  );
  assert.ok(Number.isFinite(vessel.densityKgM3) && vessel.densityKgM3 > 20);

  // Injecting extra moles clamps cleanly at 50 bar without NaN or oscillation
  vessel.moles *= 1.5;
  updateGasState(vessel);
  assert.equal(vessel.pressureBar, 50.0);
  assert.ok(Number.isFinite(vessel.densityKgM3));
});

test('11. Cooling pressure drop: sealed air-only room pressure drops back to baseline when heat source is disabled', () => {
  const room = createGasSpace(10, 20, 1.0);
  const startMoles = room.moles;

  // Phase 1: Heat sealed air-only room (0 exhaust moles) -> pressure rises above ambient
  for (let i = 0; i < 600; i++) {
    stepFireInGasSpace(room, 120_000, 1 / 60, 0, { wallRValue: 3.5 });
  }
  const peakTempK = room.temperatureK;
  const peakPressureBar = room.pressureBar;
  assert.ok(peakTempK > 350, `Room should heat up (got ${peakTempK}K)`);
  assert.ok(peakPressureBar > 1.2, `Overpressure should rise with temperature (got ${peakPressureBar} bar)`);
  assert.ok(Math.abs(room.moles - startMoles) < 1e-6, 'Sealed air-only room moles should remain constant');

  // Phase 2: Disable heat source (0 W) and let room cool back toward ambient
  let prevP = peakPressureBar;
  for (let i = 0; i < 36000; i++) {
    stepFireInGasSpace(room, 0, 1 / 60, 0, { wallRValue: 0.25 });
    assert.ok(Number.isFinite(room.pressureBar) && Number.isFinite(room.temperatureK));
    assert.ok(room.pressureBar <= prevP + 1e-9, 'Pressure must drop monotonically as room cools');
    prevP = room.pressureBar;
  }

  assert.ok(room.temperatureK < 294, `Room should cool back toward 293.15K (got ${room.temperatureK}K)`);
  assert.ok(
    Math.abs(room.pressureBar - 1.0) < 0.01,
    `Pressure must return to 1.0 bar baseline (got ${room.pressureBar} bar)`
  );
});

test('12. Chimney sink: exhaust rises in upward plume and cools while far-field outdoor air stays near ambient', () => {
  const w = 30;
  const h = 20;
  const ambient = 15;
  const tempC = new Float32Array(w * h).fill(ambient);
  const sealed = new Uint8Array(w * h);

  // Ground floor at y = 18..19, chimney walls at x=14 and x=16, y=16..17
  for (let x = 0; x < w; x++) {
    sealed[18 * w + x] = 1;
    sealed[19 * w + x] = 1;
  }
  sealed[16 * w + 14] = 1;
  sealed[17 * w + 14] = 1;
  sealed[16 * w + 16] = 1;
  sealed[17 * w + 16] = 1;

  for (let i = 0; i < 600; i++) {
    // Continuous chimney exhaust at (15, 16)
    tempC[16 * w + 15] = 220;
    stepChimneyPlume2D(w, h, tempC, sealed, { ambientTempC: ambient });
  }

  for (let i = 0; i < tempC.length; i++) {
    assert.ok(Number.isFinite(tempC[i]), 'Temperature must stay finite');
  }

  const nearExit = tempC[14 * w + 15];
  const highPlume = tempC[4 * w + 15];
  const farLeft = tempC[15 * w + 3];
  const farRight = tempC[15 * w + 26];

  assert.ok(nearExit > ambient + 8, `Plume above chimney should be warm (got ${nearExit}°C)`);
  assert.ok(highPlume < nearExit, `Plume should cool along vertical column (${highPlume}°C < ${nearExit}°C)`);
  assert.ok(farLeft < ambient + 2, `Far-left outdoor air should stay near ambient (got ${farLeft}°C)`);
  assert.ok(farRight < ambient + 2, `Far-right outdoor air should stay near ambient (got ${farRight}°C)`);
});

test('10. Below 200 °C no air-steam: air at 100 °C - 199 °C does not convert into steam in open air', () => {
  assert.equal(AIR_STEAM_THRESHOLD_TEMP_C, 200);
  assert.equal(AIR_STEAM_THRESHOLD_TEMP_K, 473.15);

  assert.equal(canAirConvertToSteam(100 + KELVIN_OFFSET), false);
  assert.equal(canAirConvertToSteam(150 + KELVIN_OFFSET), false);
  assert.equal(canAirConvertToSteam(199 + KELVIN_OFFSET), false);
  assert.equal(canAirConvertToSteam(199.99 + KELVIN_OFFSET), false);
  assert.equal(canAirConvertToSteam(Number.NaN), false);
});

test('11. At/above 200 °C allowed: air >= 200 °C (473.15 K) satisfies air-to-steam gate and Wiki exposes threshold', () => {
  assert.equal(canAirConvertToSteam(200 + KELVIN_OFFSET), true);
  assert.equal(canAirConvertToSteam(473.15), true);
  assert.equal(canAirConvertToSteam(260 + KELVIN_OFFSET), true);

  const fieldsSrc = fs.readFileSync(new URL('./fields.ts', import.meta.url), 'utf8');
  const wikiSrc = fs.readFileSync(new URL('../game/wiki.ts', import.meta.url), 'utf8');
  assert.ok(fieldsSrc.includes('canAirConvertToSteam('), 'fields.ts must gate open-air steam on canAirConvertToSteam');
  assert.ok(wikiSrc.includes('Air-to-Steam Threshold'), 'wiki.ts STEAM entry must expose Air-to-Steam Threshold');
});

