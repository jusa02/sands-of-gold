import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { createEmptyInventory } from '../game/inventory.ts';

test('1. Closed hotbar anchor: CSS and HUD center the closed 10-slot hotbar at the bottom edge', () => {
  const css = fs.readFileSync(new URL('../style.css', import.meta.url), 'utf8');
  const hud = fs.readFileSync(new URL('./hud.ts', import.meta.url), 'utf8');

  assert.ok(
    css.includes('.terraria-inv-panel.hotbar-bottom-center'),
    'style.css must define .terraria-inv-panel.hotbar-bottom-center'
  );
  assert.ok(css.includes('position: fixed;') && css.includes('left: 50%;') && css.includes('transform: translateX(-50%);'));
  assert.ok(
    hud.includes("this.terrariaPanelEl.classList.toggle('hotbar-bottom-center', !this.state.bag.inventoryOpen)"),
    'hud.ts must apply hotbar-bottom-center only when inventoryOpen is false'
  );
});

test('2. Open inventory position: opening inventory keeps it anchored top-left in .terraria-inv-anchor', () => {
  const css = fs.readFileSync(new URL('../style.css', import.meta.url), 'utf8');
  const hud = fs.readFileSync(new URL('./hud.ts', import.meta.url), 'utf8');

  assert.ok(css.includes('.terraria-inv-anchor'), 'style.css must keep .terraria-inv-anchor for top-left open position');
  assert.ok(hud.includes('terrariaAnchor.appendChild(terrariaPanel)'), 'hud.ts must mount terrariaPanel inside terrariaAnchor');
  assert.ok(!hud.includes("minWidth = '62px'"), 'hud.ts slots must match 52px grid columns without 62px overflow');
});

test('3. Single source of truth: moving an item into slots 0-9 while open updates the closed bottom hotbar immediately', () => {
  const bag = createEmptyInventory();
  bag.inventoryOpen = true;

  bag.addItem({
    itemId: 'wood_block',
    name: 'Wood Block',
    icon: '🪵',
    stackCount: 8,
    maxStack: 999,
    category: 'block',
    toolId: 'WOOD_BLOCK',
  });
  // First addItem goes into slot 0; move it to bag slot 15, then move it to hotbar slot 3
  bag.moveOrSwapSlot(0, 15);
  assert.equal(bag.slots[0], null);
  assert.equal(bag.slots[15]?.itemId, 'wood_block');

  bag.moveOrSwapSlot(15, 3);
  assert.equal(bag.slots[3]?.itemId, 'wood_block');
  assert.equal(bag.slots[3]?.stackCount, 8);

  // Close inventory: row 1 (slots 0-9) is the exact same backing array
  bag.inventoryOpen = false;
  bag.selectHotbarSlot(3);
  assert.equal(bag.slots[3]?.itemId, 'wood_block');
  assert.equal(bag.getActiveHotbarItem()?.itemId, 'wood_block');
});
