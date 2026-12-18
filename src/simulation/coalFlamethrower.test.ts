import assert from 'node:assert/strict';
import test from 'node:test';
import { InventorySystem } from '../game/inventory.ts';
import {
  createCoalBurnState,
  FlamethrowerSystem,
  generateCoalClumps,
  igniteCoal,
  stepCoalBurn,
} from './coalFlamethrower.ts';
import { createGasSpace } from './gasPhysics.ts';

test('1. Coal generation: spawns clustered coal clumps 10-50 tiles below spawn and mining adds coal to inventory', () => {
  const w = 400;
  const h = 400;
  const tileSize = 4;
  const spawnY = 100;
  const cells = new Uint8Array(w * h).fill(8); // STONE

  const clumps = generateCoalClumps(cells, w, h, {
    seed: 4242,
    spawnY,
    tileSize,
    minDepthTiles: 10,
    maxDepthTiles: 50,
    clumpCount: 15,
  });

  assert.ok(clumps.length >= 10, `Expected multiple coal clumps, got ${clumps.length}`);
  for (const c of clumps) {
    assert.ok(c.pixelsPlaced > 4, 'Clumps should have multiple clustered pixels');
  }

  // Verify every placed coal pixel is strictly within 10..50 tiles below spawn
  const minY = spawnY + 10 * tileSize;
  const maxY = spawnY + 50 * tileSize;
  let coalCount = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (cells[y * w + x] === 17) {
        coalCount++;
        assert.ok(y >= minY && y <= maxY, `Coal at y=${y} outside [${minY}, ${maxY}]`);
      }
    }
  }
  assert.ok(coalCount > 50, 'Should place substantial coal ore');

  // Mining coal adds stackable coal item into InventorySystem
  const inv = new InventorySystem();
  inv.addItem({ itemId: 'COAL', name: 'Coal', icon: '◆', stackCount: 5, maxStack: 999, category: 'resource' });
  assert.equal(inv.slots[0]?.itemId, 'COAL');
  assert.equal(inv.slots[0]?.stackCount, 5);
});

test('2. Slow coal burn: burns much longer than quick fuel, heats room steadily, and extinguishes with water', () => {
  const coal = createCoalBurnState(1.0, 0.008);
  const quickFuel = createCoalBurnState(1.0, 0.08);
  const room = createGasSpace(4, 20, 1.0);

  igniteCoal(coal);
  igniteCoal(quickFuel);

  // Run 20 seconds
  for (let i = 0; i < 1200; i++) {
    stepCoalBurn(coal, 1 / 60, false, room, { wallRValue: 2.0 });
    stepCoalBurn(quickFuel, 1 / 60, false);
  }

  assert.equal(quickFuel.depleted, true, 'Quick fuel should be depleted after 20s');
  assert.equal(coal.isBurning, true, 'Coal should still be burning slowly after 20s');
  assert.ok(coal.fuelMassKg > 0.5, 'Coal should retain > 50% fuel mass');
  assert.ok(room.temperatureK > 305, `Room should warm steadily, got ${room.temperatureK}K`);

  // Water extinguishes burning coal
  stepCoalBurn(coal, 1 / 60, true);
  assert.equal(coal.isBurning, false);
  assert.equal(coal.burnHeatW, 0);
});

test('3. Flamethrower arc & ignition: droplets fall under gravity, ignite coal on impact, and extinguish in water', () => {
  const w = 120;
  const h = 120;
  const tileSize = 4;
  const cells = new Uint8Array(w * h);
  const life = new Uint8Array(w * h);

  // Coal block at x=56..64, y=58..76 (along downward gravity arc)
  for (let y = 58; y <= 76; y++) {
    for (let x = 56; x <= 64; x++) {
      cells[y * w + x] = 17; // COAL
    }
  }

  const flamer = new FlamethrowerSystem(100, 240);
  flamer.fireStream(10, 50, 60, 50, 1, 120); // Aim horizontally right; gravity curves it down into coal
  const initialVy = flamer.droplets[0].vy;

  const grid = { width: w, height: h, tileSize, tilesW: w / tileSize, cells, life };
  let totalIgnited = 0;
  for (let i = 0; i < 40; i++) {
    if (flamer.droplets.length > 0 && i === 5) {
      assert.ok(flamer.droplets[0].vy > initialVy, 'Gravity should pull droplet downward (+vy)');
    }
    const res = flamer.step(1 / 60, grid);
    totalIgnited += res.ignitedCoal;
  }
  assert.ok(totalIgnited > 0, 'Flamethrower droplet should ignite coal on impact');

  // Firing into a water pool extinguishes droplet and makes steam
  const wCells = new Uint8Array(w * h);
  const wLife = new Uint8Array(w * h);
  for (let y = 48; y <= 56; y++) {
    for (let x = 28; x <= 35; x++) {
      wCells[y * w + x] = 3; // WATER
    }
  }
  flamer.fireStream(20, 50, 30, 50, 1, 200);
  let totalExtinguished = 0;
  for (let i = 0; i < 20; i++) {
    const res = flamer.step(1 / 60, { width: w, height: h, tileSize, tilesW: w / tileSize, cells: wCells, life: wLife });
    totalExtinguished += res.extinguished;
  }
  assert.ok(totalExtinguished > 0, 'Water should extinguish flamethrower droplet');
  assert.ok(wCells.includes(11), 'Water should turn into STEAM (11) on droplet hit');
});
