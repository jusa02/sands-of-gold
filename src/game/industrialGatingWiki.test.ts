import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getWikiEntry,
  isWikiEntryUnlocked,
  searchVisibleWikiEntries,
  type WikiVisibilityContext,
} from './wiki.ts';
import { canCraftRecipe, getCraftableRecipes } from './crafting.ts';
import { InventorySystem, BAG_DEFAULT_ITEMS } from './inventory.ts';
import { ResearchSystem } from './research.ts';
import { TutorialSystem } from './tutorial.ts';

test('1. Fresh-save Encyclopedia check: pumps, pipes, one_way_valve, blower are hidden; only starter basics show', () => {
  const freshCtx: WikiVisibilityContext = {
    unlockedResearchIds: new Set<string>(),
    ownedItemIds: new Set<string>(),
    godMode: false,
  };

  // Starter basics must be visible
  for (const starterId of [
    'dirt',
    'sand',
    'stone',
    'water',
    'STEAM',
    'FIRE',
    'hand_crank',
    'copper_wire',
    'gold_dust',
    'gold_basin',
    'gold_shop',
  ]) {
    assert.equal(
      isWikiEntryUnlocked(getWikiEntry(starterId), freshCtx),
      true,
      `Starter entry ${starterId} must be visible on fresh save`
    );
  }

  // Industrial hardware must be strictly hidden from both direct check and search
  for (const lockedId of ['PUMP', 'PIPE', 'ONE_WAY_VALVE', 'BLOWER', 'INSULATED_TANK', 'sluice_box', 'rock_crusher', 'electrolysis_cell']) {
    assert.equal(
      isWikiEntryUnlocked(getWikiEntry(lockedId), freshCtx),
      false,
      `Locked hardware ${lockedId} must be hidden on fresh save`
    );
  }
  assert.equal(searchVisibleWikiEntries('pump', 'ALL', freshCtx).some((e) => e.id === 'PUMP'), false);
  assert.equal(searchVisibleWikiEntries('pipe', 'ALL', freshCtx).some((e) => e.id === 'PIPE'), false);
  assert.equal(searchVisibleWikiEntries('one-way valve', 'ALL', freshCtx).length, 0);
  assert.equal(searchVisibleWikiEntries('blower', 'ALL', freshCtx).length, 0);
});

test('2. Crafting gate: pumps and pipes cannot be crafted before research, and unlock + show NEW badge on research', () => {
  const bag = new InventorySystem();
  const rs = new ResearchSystem();
  const tut = new TutorialSystem();

  // Give plenty of ingredients for pump_craft and pipe_craft
  for (const id of ['stone_block', 'iron_ore', 'copper_ore']) {
    const meta = BAG_DEFAULT_ITEMS.find((it) => it.itemId === id)!;
    bag.addItem({ ...meta, stackCount: 50 });
  }

  assert.equal(canCraftRecipe('pump_craft', bag, rs, 1, false).canCraft, false);
  assert.equal(canCraftRecipe('pipe_craft', bag, rs, 1, false).canCraft, false);
  const beforeList = getCraftableRecipes(bag, rs, false);
  assert.equal(beforeList.some((r) => r.recipe.id === 'pump_craft' || r.recipe.id === 'pipe_craft'), false);

  // Unlock prerequisite chain -> pressurized_steam
  rs.researchPoints = 20;
  assert.equal(rs.unlockNode('wood_combustion'), true);
  assert.equal(rs.unlockNode('concrete_batching'), true);
  assert.equal(rs.unlockNode('thermal_insulation'), true);
  assert.equal(rs.unlockNode('pressurized_steam'), true);
  tut.onTechUnlocked('pressurized_steam');

  assert.equal(canCraftRecipe('pump_craft', bag, rs, 1, false).canCraft, true);
  assert.equal(canCraftRecipe('pipe_craft', bag, rs, 1, false).canCraft, true);

  const unlockedCtx: WikiVisibilityContext = {
    unlockedResearchIds: rs.unlockedNodeIds,
    ownedItemIds: new Set<string>(),
    godMode: false,
  };
  assert.ok(searchVisibleWikiEntries('pump', 'ALL', unlockedCtx).some((e) => e.id === 'PUMP'));
  assert.ok(searchVisibleWikiEntries('pipe', 'ALL', unlockedCtx).some((e) => e.id === 'PIPE'));
  assert.equal(tut.isWikiNew('PUMP'), true);
  assert.equal(tut.isWikiNew('PIPE'), true);
  assert.equal(tut.isWikiNew('ONE_WAY_VALVE'), true);
  assert.equal(tut.isWikiNew('BLOWER'), true);
});
