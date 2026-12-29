import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { traceWireNetwork } from './wireLayer.ts';
import {
  WIRE_OVERLAY_DIM_ALPHA,
  WIRE_OVERLAY_NORMAL_ALPHA,
  isWireToolActive,
  stepWireOverlayAlpha,
} from '../ui/wireOverlay.ts';

test('1. Opacity & mode activation: equipping copper_wire dims world to ~30% and restores 100% on switch-away', () => {
  assert.equal(isWireToolActive('COPPER_WIRE', null), true);
  assert.equal(isWireToolActive('HAND', { itemId: 'copper_wire', isCable: true, wiringLayer: true }), true);
  assert.equal(isWireToolActive('HAND', { itemId: 'dirt' }), false);

  let alpha = WIRE_OVERLAY_NORMAL_ALPHA;
  for (let i = 0; i < 60; i++) {
    alpha = stepWireOverlayAlpha(alpha, true, 1 / 60);
  }
  assert.ok(Math.abs(alpha - WIRE_OVERLAY_DIM_ALPHA) < 0.01, `Expected ~0.3 alpha, got ${alpha}`);

  for (let i = 0; i < 60; i++) {
    alpha = stepWireOverlayAlpha(alpha, false, 1 / 60);
  }
  assert.ok(Math.abs(alpha - WIRE_OVERLAY_NORMAL_ALPHA) < 0.01, `Expected ~1.0 alpha, got ${alpha}`);

  const mainSrc = fs.readFileSync(new URL('../main.ts', import.meta.url), 'utf8');
  assert.ok(mainSrc.includes('ctx.globalAlpha = wireWorldAlpha;'));
  assert.ok(mainSrc.includes('ctx.globalAlpha = 1.0;'));
});

test('2. Behind-concrete routing: wire layer traces power behind concrete walls to Research Sink without unsealing', () => {
  const tilesW = 10;
  const tilesH = 6;
  const wires = new Uint8Array(tilesW * tilesH);
  // Producer at (1, 2), concrete wall at (2, 2)..(4, 2), Research Sink at (5, 2)
  // Route wire behind concrete wall at (2, 2), (3, 2), (4, 2)
  wires[2 * tilesW + 2] = 1;
  wires[2 * tilesW + 3] = 1;
  wires[2 * tilesW + 4] = 1;

  const res = traceWireNetwork(
    {
      tilesW,
      tilesH,
      wires,
      isPowerNode: (x, y) => (x === 1 && y === 2) || (x === 5 && y === 2),
      isSinkNode: (x, y) => x === 5 && y === 2,
      isProducerNode: (x, y) => x === 1 && y === 2,
    },
    1,
    2
  );
  assert.equal(res.connectedToSink, true);
  assert.equal(res.connectedProducers, 1);
  assert.equal(res.visitedCount, 5);

  // Verify placeWire does not overwrite foreground machines or cells
  const engineSrc = fs.readFileSync(new URL('./engine.ts', import.meta.url), 'utf8');
  const placeWireStart = engineSrc.indexOf('placeWire(tx: number, ty: number)');
  const removeWireStart = engineSrc.indexOf('removeWire(tx: number, ty: number)');
  assert.ok(placeWireStart > 0 && removeWireStart > placeWireStart);
  const placeWireBody = engineSrc.slice(placeWireStart, removeWireStart);
  assert.equal(placeWireBody.includes('this.cells['), false);
  assert.equal(placeWireBody.includes('this.machines['), false);
});

test('3. Independent removal: breaking foreground concrete preserves underlying wire and removeWire preserves concrete', () => {
  const engineSrc = fs.readFileSync(new URL('./engine.ts', import.meta.url), 'utf8');
  const removeMachineStart = engineSrc.indexOf('removeMachine(tx: number, ty: number)');
  const hasWireStart = engineSrc.indexOf('hasWire(tx: number, ty: number)');
  assert.ok(removeMachineStart > 0 && hasWireStart > removeMachineStart);
  const removeMachineBody = engineSrc.slice(removeMachineStart, hasWireStart);
  assert.equal(removeMachineBody.includes('this.wires['), false, 'removeMachine must not clear underlying wires');

  const mainSrc = fs.readFileSync(new URL('../main.ts', import.meta.url), 'utf8');
  assert.ok(mainSrc.includes('engine.hasWire(tx, ty) && engine.removeWire(tx, ty)'));
  assert.ok(mainSrc.includes('if (!engine.placeWire(tx, ty)) return;'));
});
