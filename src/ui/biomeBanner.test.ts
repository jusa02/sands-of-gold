import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { BiomeBannerController } from './biomeBanner.ts';

test('1. HUD cleanup: Sand / Dirt / Stone counter pill is removed from hud.ts', () => {
  const hudSrc = fs.readFileSync(new URL('./hud.ts', import.meta.url), 'utf8');
  assert.equal(hudSrc.includes('invBarEl'), false, 'Persistent invBarEl should be removed from hud.ts');
  assert.equal(hudSrc.includes('inv-bar'), false, 'Persistent inv-bar pill should be removed from hud.ts');
});

test('2. Biome banner trigger & lifecycle: holds 2s, fades out, does not re-trigger in same biome, replaces on new biome', () => {
  const banner = new BiomeBannerController(2.0, 0.6);

  // Entering SAFE_START triggers "Baseline"
  assert.equal(banner.onBiomeSample('SAFE_START'), true);
  let snap = banner.step(0);
  assert.equal(snap.visible, true);
  assert.equal(snap.title, 'Baseline');
  assert.equal(snap.opacity, 1);

  // Staying in SAFE_START does not re-trigger
  assert.equal(banner.onBiomeSample('SAFE_START'), false);

  // Hold at full opacity during 2.0s window (114 frames = 1.9s)
  for (let i = 0; i < 114; i++) {
    snap = banner.step(1 / 60);
  }
  assert.equal(snap.visible, true);
  assert.equal(snap.opacity, 1);

  // Fade out smoothly between 2.0s and 2.6s (24 more frames = 2.3s total)
  for (let i = 0; i < 24; i++) {
    snap = banner.step(1 / 60);
  }
  assert.equal(snap.visible, true);
  assert.ok(snap.opacity > 0.4 && snap.opacity < 0.6, `Expected ~0.5 opacity, got ${snap.opacity}`);

  // After 2.6s, banner hides cleanly (24 more frames = 2.7s total)
  for (let i = 0; i < 24; i++) {
    snap = banner.step(1 / 60);
  }
  assert.equal(snap.visible, false);
  assert.equal(snap.opacity, 0);

  // Entering a new biome mid-banner replaces and restarts timer
  assert.equal(banner.onBiomeSample('TOXIC_WASTELAND'), true);
  snap = banner.step(0.1);
  assert.equal(snap.visible, true);
  assert.equal(snap.title, 'Toxic Wasteland');
  assert.equal(snap.opacity, 1);
});
