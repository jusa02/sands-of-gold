import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { KeybindManager, type StorageLike } from './keybinds.ts';

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
  };
}

test('1. Default toggles: Z toggles Temperature overlay and X toggles Pressure overlay', () => {
  const kb = new KeybindManager(undefined, createMemoryStorage());
  assert.equal(kb.getKey('toggleTempOverlay'), 'Z');
  assert.equal(kb.getKey('togglePressureOverlay'), 'X');

  let overlayMode: 'NONE' | 'HEAT' | 'PRESSURE' = 'NONE';
  const dispatch = (key: string) => {
    if (kb.matches('toggleTempOverlay', key)) {
      overlayMode = overlayMode === 'HEAT' ? 'NONE' : 'HEAT';
    } else if (kb.matches('togglePressureOverlay', key)) {
      overlayMode = overlayMode === 'PRESSURE' ? 'NONE' : 'PRESSURE';
    }
  };

  dispatch('z');
  assert.equal(overlayMode, 'HEAT');
  dispatch('Z');
  assert.equal(overlayMode, 'NONE');

  dispatch('x');
  assert.equal(overlayMode, 'PRESSURE');
  dispatch('X');
  assert.equal(overlayMode, 'NONE');
});

test('2. Rebinding & persistence: rebinding persists across reload, handles conflicts, and Reset to Defaults restores Z and X', () => {
  const storage = createMemoryStorage();
  const kb1 = new KeybindManager(undefined, storage);

  const res = kb1.setKey('toggleTempOverlay', 't');
  assert.equal(res.assigned, 'T');
  assert.equal(kb1.matches('toggleTempOverlay', 'z'), false);
  assert.equal(kb1.matches('toggleTempOverlay', 'T'), true);

  // Reload from storage
  const kb2 = new KeybindManager(undefined, storage);
  assert.equal(kb2.getKey('toggleTempOverlay'), 'T');
  assert.equal(kb2.matches('toggleTempOverlay', 'z'), false);
  assert.equal(kb2.matches('toggleTempOverlay', 't'), true);

  // Conflict handling: binding togglePressureOverlay to 'T' swaps cleanly so two actions don't share 'T'
  const conflict = kb2.setKey('togglePressureOverlay', 't');
  assert.equal(conflict.assigned, 'T');
  assert.equal(conflict.swappedWith, 'toggleTempOverlay');
  assert.equal(kb2.getKey('togglePressureOverlay'), 'T');
  assert.equal(kb2.getKey('toggleTempOverlay'), 'X');

  // Reset to Defaults restores Z and X
  kb2.resetToDefaults();
  assert.equal(kb2.getKey('toggleTempOverlay'), 'Z');
  assert.equal(kb2.getKey('togglePressureOverlay'), 'X');

  const kb3 = new KeybindManager(undefined, storage);
  assert.equal(kb3.getKey('toggleTempOverlay'), 'Z');
  assert.equal(kb3.getKey('togglePressureOverlay'), 'X');
});

test('3. Input safety: pressing Z or X inside text input or while listening for a keybind is ignored', () => {
  const kb = new KeybindManager(undefined, createMemoryStorage());

  assert.equal(kb.shouldIgnoreHotkeys('INPUT', false), true);
  assert.equal(kb.shouldIgnoreHotkeys('TEXTAREA', false), true);
  assert.equal(kb.shouldIgnoreHotkeys('DIV', true), true);
  assert.equal(kb.shouldIgnoreHotkeys('BODY', false), false);

  kb.startListening('toggleTempOverlay');
  assert.equal(kb.isListening(), true);
  assert.equal(kb.shouldIgnoreHotkeys('BODY', false), true);

  kb.cancelListening();
  assert.equal(kb.isListening(), false);
  assert.equal(kb.shouldIgnoreHotkeys('BODY', false), false);

  const mainSrc = fs.readFileSync(new URL('../main.ts', import.meta.url), 'utf8');
  const hudSrc = fs.readFileSync(new URL('../ui/hud.ts', import.meta.url), 'utf8');
  assert.ok(mainSrc.includes('hud.handleRebindKeyDown(e)'));
  assert.ok(mainSrc.includes('state.keybinds.shouldIgnoreHotkeys('));
  assert.ok(hudSrc.includes('id="btn-reset-controls"'));
  assert.ok(hudSrc.includes('Press any key...'));
});
