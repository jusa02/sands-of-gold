import assert from 'node:assert/strict';
import test from 'node:test';
import { PowerGrid } from '../simulation/powerSystem.ts';
import { craftRecipe, FUEL_PROFILES } from './crafting.ts';
import { type HouseGridQuery, HousingManager, validateHouseRoom } from './housing.ts';
import { InventorySystem } from './inventory.ts';
import { ResearchSystem } from './research.ts';

test('1. Exponential research cost: ^1.2 scaling and PowerGrid energy deduction without negative balances', () => {
  const rs = new ResearchSystem(10_000, 1.2);
  const grid = new PowerGrid();
  grid.setProducer('wind', 50_000);
  grid.step(1.0); // 50,000 J surplus

  const c0 = rs.costForPoint(0); // 10,000 * 1^1.2 = 10,000
  const c1 = rs.costForPoint(1); // 10,000 * 2^1.2 = 22,974
  const c2 = rs.costForPoint(2); // 10,000 * 3^1.2 = 37,372

  assert.equal(c0, 10_000);
  assert.ok(Math.abs(c1 - Math.round(10_000 * Math.pow(2, 1.2))) <= 1);
  assert.ok(Math.abs(c2 - Math.round(10_000 * Math.pow(3, 1.2))) <= 1);
  assert.ok(c1 > c0 && c2 > c1);

  assert.equal(rs.buyResearchPoint(grid), true);
  assert.equal(rs.researchPoints, 1);
  assert.equal(grid.getAvailableEnergyJ(), 40_000);

  assert.equal(rs.buyResearchPoint(grid), true);
  assert.equal(rs.researchPoints, 2);
  assert.ok(grid.getAvailableEnergyJ() >= 0);

  // Insufficient energy for 3rd point -> fails cleanly with no negative balance
  const beforeFailJ = grid.getAvailableEnergyJ();
  assert.equal(rs.buyResearchPoint(grid), false);
  assert.equal(rs.researchPoints, 2);
  assert.equal(grid.getAvailableEnergyJ(), beforeFailJ);
  assert.ok(grid.getAvailableEnergyJ() >= 0);
});

test('2. Tier 1 unlocks: research nodes gate concrete batching and housing/merchant features', () => {
  const rs = new ResearchSystem(1000, 1.2);
  const grid = new PowerGrid();
  grid.setProducer('gen', 100_000);
  grid.step(1.0);

  // Cannot unlock concrete_batching or housing_trade before wood_combustion
  assert.equal(rs.canUnlockNode('concrete_batching'), false);
  assert.equal(rs.canUnlockNode('housing_trade'), false);

  for (let i = 0; i < 5; i++) rs.buyResearchPoint(grid);
  assert.equal(rs.unlockNode('wood_combustion'), true);
  assert.equal(rs.unlockNode('concrete_batching'), true);
  assert.equal(rs.unlockNode('housing_trade'), true);

  assert.equal(rs.isUnlocked('concrete_batching'), true);
  assert.equal(rs.isUnlocked('housing_trade'), true);
});

test('3. Concrete recipe: consumes cement_powder, sand, and water to craft concrete blocks', () => {
  const rs = new ResearchSystem();
  const inv = new InventorySystem();
  inv.addItem({ itemId: 'cement_powder', name: 'Cement Powder', icon: '🌫', stackCount: 6, maxStack: 999, category: 'resource' });
  inv.addItem({ itemId: 'sand', name: 'Sand', icon: '🟨', stackCount: 6, maxStack: 999, category: 'resource' });
  inv.addItem({ itemId: 'stone', name: 'Stone', icon: '🪨', stackCount: 6, maxStack: 999, category: 'resource' });
  inv.addItem({ itemId: 'water', name: 'Water', icon: '🪣', stackCount: 3, maxStack: 999, category: 'resource' });

  // Blocked before Concrete Batching research
  const blocked = craftRecipe('concrete_batch', inv, rs, 1, false);
  assert.equal(blocked.success, false);

  rs.unlockAll();
  const crafted = craftRecipe('concrete_batch', inv, rs, 1, false);
  assert.equal(crafted.success, true);
  assert.equal(crafted.produced, 4);
  assert.equal(inv.getCount('SEAL_WALL'), 4);
  assert.equal(inv.getCount('cement_powder'), 2);
  assert.equal(inv.getCount('sand'), 2);
  assert.equal(inv.getCount('stone'), 2);
  assert.equal(inv.getCount('water'), 1);

  const concreteItem = inv.slots.find((s) => s?.itemId === 'SEAL_WALL');
  assert.equal(concreteItem?.uValue, 2.15);
});

test('4. NPC housing: valid enclosed room assigns villager; breaking a wall invalidates housing', () => {
  const w = 12;
  const h = 10;
  const grid = new Uint8Array(w * h); // 0=empty, 1=solid, 2=door, 3=light
  // Build enclosed 6x5 room from x=2..7, y=2..6
  for (let x = 2; x <= 7; x++) {
    grid[2 * w + x] = 1;
    grid[6 * w + x] = 1;
  }
  for (let y = 2; y <= 6; y++) {
    grid[y * w + 2] = 1;
    grid[y * w + 7] = 1;
  }
  grid[5 * w + 2] = 2; // Door
  grid[4 * w + 4] = 3; // Light/heat source

  const query: HouseGridQuery = {
    width: w,
    height: h,
    isSolid: (tx, ty) => grid[ty * w + tx] === 1,
    isDoor: (tx, ty) => grid[ty * w + tx] === 2,
    isLightOrHeat: (tx, ty) => grid[ty * w + tx] === 3,
  };

  const rs = new ResearchSystem();
  rs.unlockAll();
  const hm = new HousingManager();

  const res = hm.tryAssignHouse(query, 4, 4, rs, false);
  assert.equal(res.assigned, true);
  assert.ok(res.npc !== null);
  assert.equal(hm.houses[0].valid, true);

  // Break a wall at (5, 2) -> housing becomes invalid & NPC is unassigned
  grid[2 * w + 5] = 0;
  const checkAfterBreach = validateHouseRoom(query, 4, 4);
  assert.equal(checkAfterBreach.valid, false);

  hm.revalidateAll(query);
  assert.equal(hm.houses[0].valid, false);
  assert.equal(hm.houses[0].assignedNpcId, null);
  assert.equal(res.npc!.houseId, null);
});

test('5. Wood vs Coal fuel progression: wood heats faster initially with lower total capacity', () => {
  assert.ok(FUEL_PROFILES.wood_log.burnHeatW > FUEL_PROFILES.COAL.burnHeatW);
  assert.ok(FUEL_PROFILES.wood_log.burnDurationS < FUEL_PROFILES.COAL.burnDurationS);
  assert.ok(FUEL_PROFILES.wood_log.energyDensityJ < FUEL_PROFILES.COAL.energyDensityJ);
});
