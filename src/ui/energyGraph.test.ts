import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_ENERGY_GRAPH_FLOOR_W,
  EnergyGraphModalState,
  EnergyProductionBuffer,
  formatWattsLabel,
} from './energyGraph.ts';
import { shouldScrollHotbarForWheelTarget } from './hotbarWheel.ts';
import { ResearchSystem } from '../game/research.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '../..');

test('1. Ring-buffer sampling & NaN safety: bounded capacity, auto-scaling floor, and finite plot coords', () => {
  const buf = new EnergyProductionBuffer(10, 0.5);
  assert.equal(buf.samples.length, 10);

  // Flat 0 W and invalid values never produce NaN or zero division
  buf.recordSample(0);
  buf.recordSample(Number.NaN);
  buf.recordSample(-50);
  buf.recordSample(Number.POSITIVE_INFINITY);
  const zeroStats = buf.getStats();
  assert.equal(zeroStats.currentW, 0);
  assert.equal(zeroStats.peakW, 0);
  assert.equal(zeroStats.yMaxW, DEFAULT_ENERGY_GRAPH_FLOOR_W);

  // Overflow ring buffer with 20 samples (> capacity 10)
  for (let i = 1; i <= 20; i++) {
    assert.equal(buf.step(0.5, i * 100), true);
  }
  assert.equal(buf.getSampleCount(), 10);
  const stats = buf.getStats();
  assert.equal(stats.currentW, 2000);
  assert.equal(stats.peakW, 2000);
  assert.ok(stats.yMaxW >= 2300);

  const outXY = new Float32Array(20);
  const pts = buf.writePlotCoords(outXY, 136, 28, 2, 3);
  assert.equal(pts, 10);
  for (let i = 0; i < pts * 2; i++) {
    assert.ok(Number.isFinite(outXY[i]), `Coordinate ${i} must be finite`);
  }
  assert.equal(formatWattsLabel(Number.NaN), '0.0 W');
  assert.equal(formatWattsLabel(1500), '1.50 kW');
});

test('2. Toggle expand/collapse: modal state toggles cleanly, Esc closes, and wheel/click propagation is isolated', () => {
  const modal = new EnergyGraphModalState();
  assert.equal(modal.expanded, false);
  assert.equal(modal.toggle(), true);
  assert.equal(modal.expanded, true);
  assert.equal(modal.handleEscape(), true);
  assert.equal(modal.expanded, false);
  assert.equal(modal.handleEscape(), false);

  const overMini = { closest: (sel: string) => (sel.includes('.energy-graph-mini') ? {} : null) };
  const overModal = { closest: (sel: string) => (sel.includes('.energy-graph-modal') ? {} : null) };
  assert.equal(shouldScrollHotbarForWheelTarget(overMini, false), false);
  assert.equal(shouldScrollHotbarForWheelTarget(overModal, false), false);

  const hudSrc = fs.readFileSync(path.join(rootDir, 'src/ui/hud.ts'), 'utf8');
  assert.match(hudSrc, /energyGraphBtn\.addEventListener\('mousedown', stopPtr\)/);
  assert.match(hudSrc, /return this\.researchOpen \|\| this\.settingsOpen \|\| this\.wikiOpen \|\| this\.goldShopOpen \|\| this\.energyGraphModal\.expanded;/);
});

test('3. Old HUD text removed: #hud-grid is absent while auto Research Point payouts stay intact', () => {
  const hudSrc = fs.readFileSync(path.join(rootDir, 'src/ui/hud.ts'), 'utf8');
  assert.equal(hudSrc.includes('hud-grid'), false, 'Top-left #hud-grid text readout must be removed');
  assert.ok(hudSrc.includes('hud-energy-graph'), 'Mini energy graph must be present in HUD');

  const rs = new ResearchSystem();
  const threshold0 = rs.powerThresholdForPoint(0);
  const res = rs.stepAutoResearchFromPower(threshold0);
  assert.equal(res.awarded, 1);
  assert.equal(rs.researchPoints, 1);
});
