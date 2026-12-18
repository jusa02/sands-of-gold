import assert from 'node:assert/strict';
import test from 'node:test';
import { createGasSpace, kelvinToCelsius, stepGasConnection } from './gasPhysics.ts';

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
