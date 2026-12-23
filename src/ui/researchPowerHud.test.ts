import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { ResearchSystem } from '../game/research.ts';
import { formatResearchPowerProgress } from './energyGraph.ts';

test('1. Peak history persistence: raising power to 80 W then dropping to 10 W keeps maxPowerProducedEver at 80 W', () => {
  const rs = new ResearchSystem();
  rs.stepAutoResearchFromPower(80);
  assert.equal(rs.maxPowerProducedEver, 80);

  rs.stepAutoResearchFromPower(10);
  assert.equal(rs.maxPowerProducedEver, 80);

  const prog = rs.getNextResearchPowerProgress();
  assert.equal(prog.peakW, 80);
  const formatted = formatResearchPowerProgress(prog.peakW, prog.requiredW);
  assert.equal(formatted.text, `(80 W / ${Math.round(prog.requiredW)} W)`);
  assert.ok(formatted.ratio > 0 && formatted.ratio < 1);

  // Awarding a Research Point does not reset maxPowerProducedEver
  const res = rs.stepAutoResearchFromPower(prog.requiredW);
  assert.equal(res.awarded, 1);
  assert.equal(rs.maxPowerProducedEver, prog.requiredW);
});

test('2. Save/load migration: preserves maxPowerProducedEver and sanitizes missing, NaN, Infinity, or negative values', () => {
  const rs = new ResearchSystem();
  rs.stepAutoResearchFromPower(85);
  const saved = rs.toJSON();
  assert.equal(saved.maxPowerProducedEver, 85);

  const loaded = new ResearchSystem();
  loaded.fromJSON(saved);
  assert.equal(loaded.maxPowerProducedEver, 85);

  loaded.fromJSON({ researchPoints: 1, totalPointsPurchased: 1, unlockedNodeIds: [] });
  assert.equal(loaded.maxPowerProducedEver, 0);

  loaded.fromJSON({ maxPowerProducedEver: Number.NaN });
  assert.equal(loaded.maxPowerProducedEver, 0);

  loaded.fromJSON({ maxPowerProducedEver: Number.POSITIVE_INFINITY });
  assert.equal(loaded.maxPowerProducedEver, 0);

  loaded.fromJSON({ maxPowerProducedEver: -50 });
  assert.equal(loaded.maxPowerProducedEver, 0);

  const nanFormatted = formatResearchPowerProgress(Number.NaN, -10);
  assert.equal(nanFormatted.text, '(0 W / 1 W)');
  assert.equal(nanFormatted.ratio, 0);
});

test('3. Layout & UI scale: top-center readout scales with #hud-root --ui-scale and does not block clicks', () => {
  const cssSrc = fs.readFileSync(new URL('../style.css', import.meta.url), 'utf8');
  const hudSrc = fs.readFileSync(new URL('./hud.ts', import.meta.url), 'utf8');

  assert.ok(cssSrc.includes('.research-power-hud'));
  assert.ok(cssSrc.includes('left: 50%;'));
  assert.ok(cssSrc.includes('transform: translateX(-50%);'));
  assert.ok(cssSrc.includes('pointer-events: none;'));
  assert.ok(cssSrc.includes('zoom: var(--ui-scale, 1);'));

  assert.ok(hudSrc.includes("researchPowerHud.id = 'hud-research-power'"));
  assert.ok(hudSrc.includes('this.root.appendChild(researchPowerHud)'));
  assert.ok(hudSrc.includes('this.updateResearchPowerHud()'));
});
