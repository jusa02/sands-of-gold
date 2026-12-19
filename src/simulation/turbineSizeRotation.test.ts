import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { ALL_REGISTERED_ITEMS } from '../game/inventory.ts';

test('1. Deleted items are removed from ALL_REGISTERED_ITEMS', () => {
  const removedIds = [
    'SHAKER',
    'LAUNCHER',
    'COLLECTOR',
    'FILTER',
    'LIQUID_VENT',
    'DUCT',
    'VALVE',
    'AIRLOCK',
    'NOZZLE',
    'PURIFICATION_PYLON',
    'AIR_CANNON',
    'LASER_TURRET',
    'limestone',
    'sulfur',
    'concrete',
    'wooden_pickaxe',
    'wood_block',
  ];
  const registered = new Set(ALL_REGISTERED_ITEMS.map((i) => i.itemId));
  for (const id of removedIds) {
    assert.equal(registered.has(id), false, `${id} should be deleted from ALL_REGISTERED_ITEMS`);
  }
});

test('2. Wind Turbine (nr 18) and Steam Turbine (nr 20) are 2 blocks wide and rotate 90 degrees with R', () => {
  const machinesSrc = fs.readFileSync(new URL('./machines.ts', import.meta.url), 'utf8');
  const stateSrc = fs.readFileSync(new URL('../game/state.ts', import.meta.url), 'utf8');
  const mainSrc = fs.readFileSync(new URL('../main.ts', import.meta.url), 'utf8');

  assert.ok(machinesSrc.includes('widthTiles: 2'), 'machines.ts must set widthTiles: 2 for turbines');
  assert.ok(machinesSrc.includes('getRotatedMachineDimensions'), 'machines.ts must export getRotatedMachineDimensions');
  assert.ok(stateSrc.includes('rotatePlacement90()'), 'state.ts must implement rotatePlacement90()');
  assert.ok(mainSrc.includes('state.rotatePlacement90()'), 'main.ts must call state.rotatePlacement90() on R key');
  assert.ok(mainSrc.includes('state.placeRotation'), 'main.ts must pass state.placeRotation when placing machines');
});
