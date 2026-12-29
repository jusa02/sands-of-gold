import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { STARTER_TUTORIAL_STEPS, TutorialSystem } from './tutorial.ts';
import { ResearchSystem } from './research.ts';
import { traceWireNetwork } from '../simulation/wireLayer.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '../..');

test('1. Starter & tech toast dismissal: dismisses cleanly, persists across reload, and auto-hides on completion', () => {
  const tut = new TutorialSystem();
  assert.equal(tut.dismissed, false);
  assert.equal(tut.starterGuideHidden, false);

  // Tech unlock toast dismissal records dismissedToastIds & does not re-trigger
  const toast = tut.onTechUnlocked('wood_combustion');
  assert.ok(toast, 'wood_combustion tech toast should appear once');
  assert.equal(tut.activeTechToast?.techId, 'wood_combustion');
  tut.dismissTechToast();
  assert.equal(tut.activeTechToast, null);
  assert.ok(tut.dismissedToastIds.has('wood_combustion'));
  assert.equal(tut.onTechUnlocked('wood_combustion'), null, 'dismissed tech toast must not re-trigger');

  // Complete all starter steps -> auto-dismisses starter guide
  for (const step of STARTER_TUTORIAL_STEPS) {
    tut.completeStep(step.id);
  }
  assert.equal(tut.getStarterProgress().allDone, true);
  assert.equal(tut.dismissed, true, 'starter guide must auto-hide when all starter steps are completed');
  assert.equal(tut.starterGuideHidden, true);

  // Save/load preserves dismissed starter guide and dismissed tech toast
  const saved = tut.toJSON();
  const reloaded = new TutorialSystem();
  reloaded.fromJSON(saved);
  assert.equal(reloaded.dismissed, true);
  assert.equal(reloaded.activeTechToast, null);
  assert.equal(reloaded.onTechUnlocked('wood_combustion'), null);

  // Verify HUD caches tutorialGuideEl / techToastEl renders instead of wiping DOM every frame
  const hudSrc = fs.readFileSync(path.join(ROOT, 'src/ui/hud.ts'), 'utf8');
  assert.match(hudSrc, /if \(key === this\.lastTutorialGuideKey\) return;/);
  assert.match(hudSrc, /if \(key === this\.lastTechToastKey\) return;/);
  assert.match(hudSrc, /btn-tech-toast-ok[\s\S]*?e\.stopPropagation\(\)/);
  assert.match(hudSrc, /btn-tut-dismiss[\s\S]*?e\.stopPropagation\(\)/);
});

test('2. Floating hint/gallery window hide: hides, clears pointerEvents, and persists closed state', () => {
  const hudSrc = fs.readFileSync(path.join(ROOT, 'src/ui/hud.ts'), 'utf8');
  assert.match(
    hudSrc,
    /btn-close-hint[\s\S]*?e\.stopPropagation\(\)[\s\S]*?this\.state\.showHint = false[\s\S]*?this\.hintBoxEl\.style\.display = 'none'[\s\S]*?this\.hintBoxEl\.style\.pointerEvents = 'none'/,
    'Closing hint window must stopPropagation, set showHint=false, hide element, and disable pointerEvents'
  );
  assert.match(
    hudSrc,
    /this\.hintBoxEl\.style\.pointerEvents = this\.state\.showHint \? 'auto' : 'none'/,
    'syncTopBar must keep pointerEvents=none while hidden'
  );
  assert.match(
    hudSrc,
    /this\.modalContainer\.style\.display = 'none';\s*this\.modalContainer\.style\.pointerEvents = 'none';/,
    'modalContainer must disable pointerEvents when closed'
  );

  const stateSrc = fs.readFileSync(path.join(ROOT, 'src/game/state.ts'), 'utf8');
  assert.match(stateSrc, /showHint:\s*this\.showHint/);
  assert.match(stateSrc, /this\.showHint\s*=\s*Boolean\(data\.showHint\s*\?\?\s*false\)/);
});

test('3. Disconnected hand_crank produces 0 W grid power until wired to main battery, and drops to 0 W when cut', () => {
  const tilesW = 20;
  const tilesH = 10;
  const wires = new Uint8Array(tilesW * tilesH);
  const crankPos = { x: 2, y: 5 };
  const sinkPos = { x: 8, y: 5 };

  const view = {
    tilesW,
    tilesH,
    wires,
    isPowerNode: (tx: number, ty: number) =>
      (tx === crankPos.x && ty === crankPos.y) || (tx === sinkPos.x && ty === sinkPos.y),
    isSinkNode: (tx: number, ty: number) => tx === sinkPos.x && ty === sinkPos.y,
    isProducerNode: (tx: number, ty: number) => tx === crankPos.x && ty === crankPos.y,
  };

  const rs = new ResearchSystem();

  // 1. Disconnected crank -> trace returns false, 0 W to grid and maxPowerProducedEver
  const resDisconnected = traceWireNetwork(view, crankPos.x, crankPos.y);
  assert.equal(resDisconnected.connectedToSink, false);
  const deliveredDisconnected = resDisconnected.connectedToSink ? 450 : 0;
  rs.stepAutoResearchFromPower(deliveredDisconnected);
  assert.equal(deliveredDisconnected, 0);
  assert.equal(rs.maxPowerProducedEver, 0);

  // 2. Connect copper_wire from crank (2,5) to sink (8,5)
  for (let x = 3; x <= 7; x++) {
    wires[5 * tilesW + x] = 1;
  }
  const resConnected = traceWireNetwork(view, crankPos.x, crankPos.y);
  assert.equal(resConnected.connectedToSink, true);
  const deliveredConnected = resConnected.connectedToSink ? 450 : 0;
  rs.stepAutoResearchFromPower(deliveredConnected);
  assert.equal(deliveredConnected, 450);
  assert.equal(rs.maxPowerProducedEver, 450);

  // 3. Cut wire at x=5 -> drops back to 0 W
  wires[5 * tilesW + 5] = 0;
  const resCut = traceWireNetwork(view, crankPos.x, crankPos.y);
  assert.equal(resCut.connectedToSink, false);
  const deliveredCut = resCut.connectedToSink ? 450 : 0;
  assert.equal(deliveredCut, 0);

  // Verify fields.ts, engine.ts, and hud.ts wire-gate HAND_CRANK and show disconnected status
  const fieldsSrc = fs.readFileSync(path.join(ROOT, 'src/simulation/fields.ts'), 'utf8');
  assert.match(fieldsSrc, /isMachineConnectedToSink\s*\?\s*Boolean\(isMachineConnectedToSink\(tx,\s*ty\)\)\s*:\s*false/);
  const engineSrc = fs.readFileSync(path.join(ROOT, 'src/simulation/engine.ts'), 'utf8');
  assert.match(engineSrc, /this\.tracePowerNetworkFrom\(gx,\s*gy\)\.connectedToSink/);
  const hudSrc = fs.readFileSync(path.join(ROOT, 'src/ui/hud.ts'), 'utf8');
  assert.match(hudSrc, /Disconnected — route wire to main battery/);
});
