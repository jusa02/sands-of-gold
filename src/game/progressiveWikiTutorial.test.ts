import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  getWikiEntries,
  getWikiEntry,
  getWikiUnlockCounts,
  isWikiEntryUnlocked,
  searchVisibleWikiEntries,
  type WikiVisibilityContext,
} from './wiki.ts';
import { STARTER_TUTORIAL_STEPS, TutorialSystem } from './tutorial.ts';

const root = path.resolve(import.meta.dirname, '..', '..');

test('1. Wiki progressive visibility: hides endgame articles on fresh save and reveals with NEW badge on unlock', () => {
  const freshCtx: WikiVisibilityContext = {
    unlockedResearchIds: new Set<string>(),
    ownedItemIds: new Set<string>(),
    godMode: false,
  };

  const allEntries = getWikiEntries();
  const visible = searchVisibleWikiEntries('', 'ALL', freshCtx);
  const counts = getWikiUnlockCounts(freshCtx);
  assert.equal(counts.unlocked, visible.length);
  assert.ok(counts.unlocked < counts.total, 'Fresh save must hide locked/endgame entries');

  // Starter entries visible by default
  assert.equal(isWikiEntryUnlocked(getWikiEntry('dirt'), freshCtx), true);
  assert.equal(isWikiEntryUnlocked(getWikiEntry('gold_dust'), freshCtx), true);
  assert.equal(isWikiEntryUnlocked(getWikiEntry('gold_basin'), freshCtx), true);
  assert.equal(isWikiEntryUnlocked(getWikiEntry('gold_shop'), freshCtx), true);
  assert.equal(isWikiEntryUnlocked(getWikiEntry('sluice_box'), freshCtx), false);

  // Endgame entries hidden from both list and search
  assert.equal(searchVisibleWikiEntries('electrolysis', 'ALL', freshCtx).length, 0);
  assert.equal(searchVisibleWikiEntries('rock crusher', 'ALL', freshCtx).length, 0);

  // Unlocking ore_crushing_smelting reveals rock_crusher and sets NEW badge
  const tut = new TutorialSystem();
  tut.onTechUnlocked('ore_crushing_smelting');
  assert.equal(tut.isWikiNew('rock_crusher'), true);

  const midCtx: WikiVisibilityContext = {
    unlockedResearchIds: new Set(['ore_crushing_smelting']),
    ownedItemIds: new Set<string>(),
    godMode: false,
  };
  const crusherSearch = searchVisibleWikiEntries('rock crusher', 'ALL', midCtx);
  assert.ok(crusherSearch.some((e) => e.id === 'rock_crusher'));

  // Viewing marks it no longer NEW
  tut.markWikiViewed('rock_crusher');
  assert.equal(tut.isWikiNew('rock_crusher'), false);
  assert.ok(allEntries.length >= counts.total);
});

test('2. Starter tutorial completion: gold and energy steps auto-advance and complete cleanly', () => {
  const tut = new TutorialSystem();
  assert.equal(tut.getStarterProgress().completed, 0);
  assert.equal(tut.getStarterProgress().total, STARTER_TUTORIAL_STEPS.length);

  assert.equal(tut.completeStep('wash_gold'), true);
  assert.equal(tut.completeStep('wash_gold'), false, 'Duplicate completion is a no-op');
  assert.equal(tut.completeStep('collect_gold'), true);
  assert.equal(tut.completeStep('open_gold_shop'), true);
  assert.equal(tut.completeStep('place_generator'), true);
  assert.equal(tut.completeStep('route_copper_wire'), true);
  assert.equal(tut.completeStep('earn_research_point'), true);

  const prog = tut.getStarterProgress();
  assert.equal(prog.completed, 6);
  assert.equal(prog.allDone, true);

  const mainSrc = fs.readFileSync(path.join(root, 'src/main.ts'), 'utf8');
  const hudSrc = fs.readFileSync(path.join(root, 'src/ui/hud.ts'), 'utf8');
  assert.match(mainSrc, /completeStep\('wash_gold'\)/);
  assert.match(mainSrc, /completeStep\('route_copper_wire'\)/);
  assert.match(mainSrc, /completeStep\('earn_research_point'\)/);
  assert.match(hudSrc, /completeStep\('open_gold_shop'\)/);
});

test('3. Tech-unlock tutorial trigger & persistence: shows once, marks seen, and survives save/load', () => {
  const tut = new TutorialSystem();
  const first = tut.onTechUnlocked('pressurized_steam');
  assert.ok(first !== null);
  assert.ok(tut.activeTechToast !== null);
  assert.equal(tut.activeTechToast?.techId, 'pressurized_steam');

  // Re-unlocking same tech does not queue duplicate toast
  const dup = tut.onTechUnlocked('pressurized_steam');
  assert.equal(dup, null);

  tut.dismissTechToast();
  assert.equal(tut.activeTechToast, null);

  const saved = tut.toJSON();
  const restored = new TutorialSystem();
  restored.fromJSON(saved);
  assert.equal(restored.seenTechIds.has('pressurized_steam'), true);
  assert.equal(restored.onTechUnlocked('pressurized_steam'), null, 'Must not spam returning players on reload');

  // Corrupt/NaN save guard
  restored.fromJSON({
    completedSteps: ['wash_gold', null as unknown as string],
    seenTechTutorials: [123 as unknown as string],
    viewedWikiIds: [],
    newWikiIds: [],
  });
  assert.equal(restored.isStepCompleted('wash_gold'), true);
  assert.equal(restored.seenTechIds.size, 0);
});
