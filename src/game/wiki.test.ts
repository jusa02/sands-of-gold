import assert from 'node:assert/strict';
import test from 'node:test';
import { ALL_REGISTERED_ITEMS, createDefaultInventory } from './inventory.ts';
import { WALL_MATERIALS } from '../simulation/insulation.ts';
import {
  createFallbackWikiEntry,
  getWikiEntry,
  getWikiEntryForItem,
  searchWikiEntries,
} from './wiki.ts';

test('1. Registry completeness: every registered item has a valid WikiEntry or safe fallback', () => {
  for (const item of ALL_REGISTERED_ITEMS) {
    const entry = getWikiEntryForItem(item);
    assert.ok(entry, `Expected WikiEntry for ${item.itemId}`);
    assert.ok(entry.name.length > 0, `WikiEntry for ${item.itemId} must have a name`);
    assert.ok(entry.summary.length > 0, `WikiEntry for ${item.itemId} must have a summary`);
    const stats = entry.getLiveStats();
    assert.ok(Array.isArray(stats) && stats.length > 0, `WikiEntry for ${item.itemId} must return live stats`);
  }

  // Fallback safety for an unregistered item
  const unknownFallback = createFallbackWikiEntry({
    itemId: 'MYSTERY_BLOCK',
    name: 'Mystery Block',
    icon: '?',
    stackCount: 1,
    maxStack: 50,
    category: 'block',
    uValue: 0.75,
  });
  assert.equal(unknownFallback.id, 'MYSTERY_BLOCK');
  assert.ok(unknownFallback.getLiveStats().some((s) => s.value.includes('0.75')));
});

test('2. Search & filtering: matches by name, category, and keywords (insulation, steam, U-value)', () => {
  const insMatches = searchWikiEntries('insulation');
  assert.ok(insMatches.some((e) => e.id === 'insulation_block'), 'Search "insulation" should match insulation_block');

  const steamMatches = searchWikiEntries('steam');
  assert.ok(steamMatches.some((e) => e.id === 'STEAM'), 'Search "steam" should match STEAM');
  assert.ok(steamMatches.some((e) => e.id === 'STEAM_TURBINE'), 'Search "steam" should match STEAM_TURBINE');

  const uValMatches = searchWikiEntries('U-value');
  assert.ok(uValMatches.some((e) => e.id === 'SEAL_WALL'), 'Search "U-value" should match Concrete (SEAL_WALL)');
  assert.ok(uValMatches.some((e) => e.id === 'insulation_block'), 'Search "U-value" should match Insulation Block');

  const weaponCategory = searchWikiEntries('', 'Weapons');
  assert.ok(weaponCategory.length > 0);
  assert.ok(weaponCategory.every((e) => e.category === 'Weapons'));
});

test('3. Live stat binding: updating WALL_MATERIALS.INSULATION.uValue updates Wiki live stats automatically', () => {
  const origU = WALL_MATERIALS.INSULATION.uValue;
  try {
    const entry = getWikiEntry('insulation_block');
    assert.ok(
      entry.getLiveStats().some((s) => s.label === 'U-Value' && s.value.includes('0.2')),
      'Initial Insulation Block Wiki U-Value should reflect 0.2'
    );

    WALL_MATERIALS.INSULATION.uValue = 0.35;
    assert.ok(
      entry.getLiveStats().some((s) => s.label === 'U-Value' && s.value.includes('0.35')),
      'Mutated Insulation Block Wiki U-Value should automatically reflect 0.35'
    );
  } finally {
    WALL_MATERIALS.INSULATION.uValue = origU;
  }
});

test('4. Contextual jump: resolving Wiki from a hotbar/inventory slot selects that exact item entry', () => {
  const inv = createDefaultInventory();
  const concreteItem = inv.slots.find((s) => s?.itemId === 'SEAL_WALL');
  const concreteEntry = getWikiEntryForItem(concreteItem);
  assert.equal(concreteEntry?.id, 'SEAL_WALL');

  const flamerItem = { itemId: 'FLAMETHROWER', name: 'Flamethrower', icon: '🔥', stackCount: 1, maxStack: 1, category: 'tool' as const, toolId: 'FLAMETHROWER' };
  const flamerEntry = getWikiEntryForItem(flamerItem);
  assert.equal(flamerEntry?.id, 'FLAMETHROWER');

  const insItem = { itemId: 'insulation_block', name: 'Insulation Block', icon: '🟨', stackCount: 1, maxStack: Number.MAX_SAFE_INTEGER, category: 'block' as const, toolId: 'INSULATION_BLOCK' };
  const insEntry = getWikiEntryForItem(insItem);
  assert.equal(insEntry?.id, 'insulation_block');
});

test('5. Registry & Wiki: steel_block and copper_block can be moved to hotbar and inspected in Wiki', () => {
  const inv = createDefaultInventory();
  inv.slots[15] = { itemId: 'steel_block', name: 'Steel Block', icon: '🔩', stackCount: 10, maxStack: Number.MAX_SAFE_INTEGER, category: 'block', toolId: 'STEEL_BLOCK' };
  inv.slots[16] = { itemId: 'copper_block', name: 'Copper Block', icon: '🟠', stackCount: 10, maxStack: Number.MAX_SAFE_INTEGER, category: 'block', toolId: 'COPPER_BLOCK' };

  inv.moveOrSwapSlot(15, 0);
  inv.moveOrSwapSlot(16, 1);
  assert.equal(inv.slots[0]?.itemId, 'steel_block');
  assert.equal(inv.slots[1]?.itemId, 'copper_block');

  const steelWiki = getWikiEntryForItem(inv.slots[0]);
  const copperWiki = getWikiEntryForItem(inv.slots[1]);
  assert.equal(steelWiki?.id, 'steel_block');
  assert.equal(copperWiki?.id, 'copper_block');
  assert.ok(steelWiki?.getLiveStats().some((s) => s.label === 'U-Value' && s.value.includes('5.56')));
  assert.ok(copperWiki?.getLiveStats().some((s) => s.label === 'U-Value' && s.value.includes('5.84')));
  assert.ok(copperWiki?.getLiveStats().some((s) => s.label === 'Conductivity (k)' && s.value.includes('400')));

  const superInsItem = { itemId: 'super_insulation_block', name: 'Super Insulation', icon: '🟦', stackCount: 1, maxStack: Number.MAX_SAFE_INTEGER, category: 'block' as const, toolId: 'SUPER_INSULATION_BLOCK' };
  const superWiki = getWikiEntryForItem(superInsItem);
  assert.equal(superWiki?.id, 'super_insulation_block');
  assert.ok(superWiki?.getLiveStats().some((s) => s.label === 'U-Value' && s.value.includes('0.05')));
});
