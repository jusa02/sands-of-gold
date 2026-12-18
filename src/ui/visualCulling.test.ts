import assert from 'node:assert/strict';
import test from 'node:test';
import { createCameraViewport, VisualAnimationManager } from './visualCulling.ts';

test('Off-screen animation culling: entities outside camera margin pause until moved into view', () => {
  const mgr = new VisualAnimationManager();
  // Camera centered at (100, 100), 200x200 viewport, zoom 5 => visible grid [80..120] => tiles [20..30] (+/- 3 padding => [17..33])
  const vp = createCameraViewport(100, 100, 200, 200, 5, 4, 3);

  const visible = mgr.register('vis_machine', 25, 25, 4, 0.1);
  const offscreen = mgr.register('off_machine', 80, 80, 4, 0.1);

  for (let i = 0; i < 30; i++) {
    mgr.stepVisuals(1 / 60, vp);
  }

  assert.equal(visible.paused, false);
  assert.ok(visible.animTime > 0.4, 'Visible entity animation should advance');
  assert.ok(visible.emittedParticles > 0, 'Visible emitter should spawn visual particles');

  assert.equal(offscreen.paused, true);
  assert.equal(offscreen.animTime, 0, 'Off-screen entity animation must not advance');
  assert.equal(offscreen.frameIndex, 0);
  assert.equal(offscreen.emittedParticles, 0);
  assert.equal(mgr.activeCount, 1);
  assert.equal(mgr.culledCount, 1);

  // Move camera to (320, 320) so tile (80, 80) enters view
  const vpMoved = createCameraViewport(320, 320, 200, 200, 5, 4, 3);
  for (let i = 0; i < 30; i++) {
    mgr.stepVisuals(1 / 60, vpMoved);
  }

  assert.equal(offscreen.paused, false, 'Entity should unpause when entering view');
  assert.ok(offscreen.animTime > 0.4 && Number.isFinite(offscreen.animTime), 'Entity should resume cleanly with no NaN');
  assert.ok(offscreen.emittedParticles > 0);
});
