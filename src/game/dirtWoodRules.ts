import { InventorySystem, UNLIMITED_MAX_STACK } from './inventory.ts';
import { SAPLING_DROP_CHANCE } from '../simulation/treeFarming.ts';

export const DIRT_WATER_SOAK_TICKS = 4;
export const DIRT_TO_SAND_RATIO = 0.5;
export const WATER_BURN_RATIO = 0.01;
export const WATER_CONSUMED_PER_SAND = WATER_BURN_RATIO;

export interface DirtToSandAccumulator {
  sandAccum: number;
  waterAccum: number;
}

export function createDirtToSandAccumulator(): DirtToSandAccumulator {
  return { sandAccum: 0.5, waterAccum: 0 };
}

export function isRawWoodItem(itemId: string | null | undefined): boolean {
  return itemId === 'wood_log';
}

export function canPlaceInventoryItemInWorld(itemId: string | null | undefined): {
  allowed: boolean;
  reason?: string;
} {
  if (isRawWoodItem(itemId)) {
    return { allowed: false, reason: 'Craft into Wood Block first' };
  }
  return { allowed: true };
}

/**
 * Pure helper mirroring SandEngine's dirt-to-sand conversion when submerged or
 * touching cardinal liquid water (material IDs: DIRT=1, SAND=2, WATER=3, EMPTY=0).
 * Uses a 50% dirt-to-sand yield (other 50% dissolves as fines) and 1% water burn ratio.
 */
export function stepDirtWaterSoak(
  cells: Uint8Array,
  life: Uint8Array,
  width: number,
  height: number,
  x: number,
  y: number,
  soakThreshold = DIRT_WATER_SOAK_TICKS,
  accum: DirtToSandAccumulator = createDirtToSandAccumulator(),
  dirtToSandRatio = DIRT_TO_SAND_RATIO,
  waterConsumedPerConversion = WATER_BURN_RATIO
): { converted: boolean; sandProduced: number; consumedWater: boolean; waterIdx: number } {
  const MAT_EMPTY = 0;
  const MAT_DIRT = 1;
  const MAT_SAND = 2;
  const MAT_WATER = 3;

  if (x < 0 || x >= width || y < 0 || y >= height) {
    return { converted: false, sandProduced: 0, consumedWater: false, waterIdx: -1 };
  }

  const i = y * width + x;
  if (cells[i] !== MAT_DIRT) {
    return { converted: false, sandProduced: 0, consumedWater: false, waterIdx: -1 };
  }

  let waterIdx = -1;
  if (y > 0 && cells[(y - 1) * width + x] === MAT_WATER) waterIdx = (y - 1) * width + x;
  else if (y + 1 < height && cells[(y + 1) * width + x] === MAT_WATER) waterIdx = (y + 1) * width + x;
  else if (x > 0 && cells[y * width + (x - 1)] === MAT_WATER) waterIdx = y * width + (x - 1);
  else if (x + 1 < width && cells[y * width + (x + 1)] === MAT_WATER) waterIdx = y * width + (x + 1);

  if (waterIdx >= 0) {
    if (life[i] < soakThreshold) {
      life[i]++;
      return { converted: false, sandProduced: 0, consumedWater: false, waterIdx };
    }

    const safeRatio = Number.isFinite(dirtToSandRatio) ? Math.max(0.05, Math.min(0.95, dirtToSandRatio)) : DIRT_TO_SAND_RATIO;
    const safeWaterCost = Number.isFinite(waterConsumedPerConversion)
      ? Math.max(0.005, Math.min(1.0, waterConsumedPerConversion))
      : WATER_BURN_RATIO;

    if (!Number.isFinite(accum.sandAccum) || accum.sandAccum < 0) accum.sandAccum = 0;
    if (!Number.isFinite(accum.waterAccum) || accum.waterAccum < 0) accum.waterAccum = 0;

    accum.sandAccum += safeRatio;
    let sandProduced = 0;
    if (accum.sandAccum >= 1) {
      accum.sandAccum -= 1;
      cells[i] = MAT_SAND;
      sandProduced = 1;
    } else {
      cells[i] = MAT_EMPTY;
    }
    life[i] = 0;

    accum.waterAccum += safeWaterCost;
    let consumedWater = false;
    if (accum.waterAccum >= 1 - 1e-9 && cells[waterIdx] === MAT_WATER) {
      accum.waterAccum = Math.max(0, accum.waterAccum - 1);
      cells[waterIdx] = MAT_EMPTY;
      life[waterIdx] = 0;
      consumedWater = true;
    }

    return { converted: true, sandProduced, consumedWater, waterIdx };
  }

  if (life[i] > 0) life[i]--;
  return { converted: false, sandProduced: 0, consumedWater: false, waterIdx: -1 };
}

export interface GatherProfile {
  radius: number;
  cooldownTicks: number;
  stoneYieldMultiplier: number;
  canGatherStone: boolean;
}

export function getGatherProfile(
  _toolId: string,
  matKind: 'STONE' | 'DIRT' | 'WOOD_LOG' | 'OTHER',
  miningResearchUnlocked = false,
  gatherSpeedMult = 1.0
): GatherProfile {
  const safeMult = Number.isFinite(gatherSpeedMult) && gatherSpeedMult > 0 ? gatherSpeedMult : 1.0;
  if (miningResearchUnlocked) {
    const baseCooldown = matKind === 'STONE' ? 2 : 1;
    return {
      radius: matKind === 'STONE' ? 3 : 4,
      cooldownTicks: Math.max(1, Math.round(baseCooldown / safeMult)),
      stoneYieldMultiplier: matKind === 'STONE' ? 3 : 1,
      canGatherStone: true,
    };
  }
  const baseCooldown = matKind === 'STONE' ? 6 : 1;
  return {
    radius: matKind === 'STONE' ? 1 : 2,
    cooldownTicks: Math.max(1, Math.round(baseCooldown / safeMult)),
    stoneYieldMultiplier: 1,
    canGatherStone: true,
  };
}

export interface MaterialLootDef {
  material: number;
  itemId: string;
  name: string;
  icon: string;
  toolId?: string;
}

export const MATERIAL_LOOT_MAP: MaterialLootDef[] = [
  { material: 1, itemId: 'dirt', name: 'Dirt', icon: '🟫', toolId: 'DIRT_BLOCK' }, // DIRT
  { material: 2, itemId: 'sand', name: 'Sand', icon: '🟨', toolId: 'SAND_BLOCK' }, // SAND
  { material: 7, itemId: 'gold_dust', name: 'Gold Dust', icon: '✨', toolId: 'GOLD_DUST' }, // GOLD
  { material: 30, itemId: 'crushed_ore', name: 'Crushed Ore', icon: '🪨', toolId: 'CRUSHED_ORE' }, // CRUSHED_ORE
  { material: 33, itemId: 'gold_nugget', name: 'Gold Nugget', icon: '🪙', toolId: 'GOLD_NUGGET' }, // GOLD_NUGGET
  { material: 17, itemId: 'COAL', name: 'Coal', icon: '◆', toolId: 'COAL_BLOCK' }, // COAL
  { material: 18, itemId: 'COAL', name: 'Coal', icon: '◆', toolId: 'COAL_BLOCK' }, // BURNING_COAL
  { material: 19, itemId: 'wood_log', name: 'Wood Log', icon: '🪵', toolId: 'RAW_WOOD' }, // WOOD_LOG
  { material: 27, itemId: 'wood_log', name: 'Wood Log', icon: '🪵', toolId: 'RAW_WOOD' }, // BURNING_WOOD
  { material: 28, itemId: 'leaves', name: 'Leaves', icon: '🍃', toolId: 'LEAVES_BLOCK' }, // LEAF
  { material: 21, itemId: 'sand_gravel', name: 'Sand/Gravel', icon: '▒' }, // SAND_GRAVEL
  { material: 20, itemId: 'limestone', name: 'Limestone', icon: '🪨' }, // LIMESTONE
  { material: 22, itemId: 'iron_ore', name: 'Iron Ore', icon: '⛓' }, // IRON_ORE
  { material: 23, itemId: 'copper_ore', name: 'Copper Ore', icon: '🟠' }, // COPPER_ORE
  { material: 24, itemId: 'sulfur', name: 'Sulfur', icon: '🟡' }, // SULFUR
  { material: 25, itemId: 'lead_ore', name: 'Lead Ore', icon: '⬛' }, // LEAD_ORE
  { material: 26, itemId: 'quartz_silicon', name: 'Quartz/Silicon', icon: '💎' }, // QUARTZ_SILICON
  { material: 8, itemId: 'stone', name: 'Stone', icon: '🪨', toolId: 'LOOSE_STONE' }, // STONE
  { material: 34, itemId: 'stone', name: 'Stone', icon: '🪨', toolId: 'LOOSE_STONE' }, // LOOSE_STONE
  { material: 35, itemId: 'crushed_stone', name: 'Crushed Stone', icon: '🩶', toolId: 'CRUSHED_STONE' }, // CRUSHED_STONE
  { material: 36, itemId: 'fine_stone', name: 'Fine Stone', icon: '🌫', toolId: 'FINE_STONE' }, // FINE_STONE
  { material: 15, itemId: 'snow', name: 'Snow', icon: '❄' }, // SNOW
  { material: 12, itemId: 'seed', name: 'Seed', icon: '🌱' }, // SEED
  { material: 13, itemId: 'seed', name: 'Seed', icon: '🌱' }, // WET_SEED
  { material: 5, itemId: 'residue', name: 'Residue', icon: '🟫' }, // RESIDUE
  { material: 6, itemId: 'residue', name: 'Residue', icon: '🟫' }, // BURNT_RESIDUE
];

export function collectMinedMaterialsIntoBag(
  scooped: number[],
  bag: InventorySystem,
  stoneYieldMultiplier = 1,
  randFn: () => number = Math.random,
  saplingDropChance = SAPLING_DROP_CHANCE
): number {
  if (!scooped || scooped.length === 0) return 0;
  const counts = new Map<number, number>();
  for (const m of scooped) {
    counts.set(m, (counts.get(m) ?? 0) + 1);
  }
  let totalAdded = 0;
  const safeMult = Number.isFinite(stoneYieldMultiplier) ? Math.max(1, Math.floor(stoneYieldMultiplier)) : 1;
  const safeChance = Number.isFinite(saplingDropChance) ? Math.max(0, Math.min(1, saplingDropChance)) : SAPLING_DROP_CHANCE;
  for (const def of MATERIAL_LOOT_MAP) {
    const cnt = counts.get(def.material) ?? 0;
    if (cnt <= 0) continue;
    const mult = def.material === 8 ? safeMult : 1; // STONE = 8
    const amount = Math.max(1, Math.ceil(cnt / 4)) * mult;
    if (!Number.isFinite(amount) || amount <= 0) continue;
    bag.addItem({
      itemId: def.itemId,
      name: def.name,
      icon: def.icon,
      stackCount: amount,
      maxStack: UNLIMITED_MAX_STACK,
      category: 'resource',
      toolId: def.toolId,
    });
    totalAdded += amount;

    // Sapling drop chance when gathering leaves (28)
    if (def.material === 28 && safeChance > 0) {
      let saplingCount = 0;
      for (let k = 0; k < amount; k++) {
        if (randFn() < safeChance) saplingCount++;
      }
      if (saplingCount > 0) {
        bag.addItem({
          itemId: 'sapling',
          name: 'Sapling',
          icon: '🌱',
          stackCount: saplingCount,
          maxStack: UNLIMITED_MAX_STACK,
          category: 'resource',
          toolId: 'SAPLING',
        });
        totalAdded += saplingCount;
      }
    }
  }
  return totalAdded;
}

/**
 * Tracks player-placed wood_block units across multi-cell placements so mining
 * them back returns at most 1 wood_block per placed unit (never duplicating).
 */
export class WoodConservationTracker {
  private nextUnitId = 1;
  private readonly cellToUnit = new Map<number, number>();
  private readonly unitRemaining = new Map<number, number>();
  private readonly harvestedPlacedCells = new Set<number>();

  registerPlacedWoodUnit(cellIndices: number[]): number {
    if (!cellIndices || cellIndices.length === 0) return 0;
    const unitId = this.nextUnitId++;
    this.unitRemaining.set(unitId, 1);
    for (const idx of cellIndices) {
      if (Number.isInteger(idx) && idx >= 0) {
        this.harvestedPlacedCells.delete(idx);
        this.cellToUnit.set(idx, unitId);
      }
    }
    return unitId;
  }

  harvestWoodCells(cellIndices: number[]): { placedWoodBlocks: number; naturalWoodCount: number } {
    let placedWoodBlocks = 0;
    let naturalWoodCount = 0;
    for (const idx of cellIndices) {
      if (!Number.isInteger(idx) || idx < 0) continue;
      const unitId = this.cellToUnit.get(idx);
      if (unitId !== undefined) {
        this.cellToUnit.delete(idx);
        this.harvestedPlacedCells.add(idx);
        const rem = this.unitRemaining.get(unitId) ?? 0;
        if (Number.isFinite(rem) && rem > 0) {
          this.unitRemaining.set(unitId, rem - 1);
          placedWoodBlocks += 1;
        }
      } else if (!this.harvestedPlacedCells.has(idx)) {
        naturalWoodCount += 1;
      }
    }
    return { placedWoodBlocks, naturalWoodCount };
  }

  clearCell(idx: number): void {
    this.cellToUnit.delete(idx);
    this.harvestedPlacedCells.delete(idx);
  }

  clear(): void {
    this.cellToUnit.clear();
    this.unitRemaining.clear();
    this.harvestedPlacedCells.clear();
    this.nextUnitId = 1;
  }

  getActiveUnitCount(): number {
    let count = 0;
    for (const rem of this.unitRemaining.values()) {
      if (Number.isFinite(rem) && rem > 0) count++;
    }
    return count;
  }
}

export function collectDugMaterialsWithWoodConservation(
  scooped: number[],
  dugIndices: number[],
  bag: InventorySystem,
  woodTracker: WoodConservationTracker,
  stoneYieldMultiplier = 1,
  randFn: () => number = Math.random,
  saplingDropChance = SAPLING_DROP_CHANCE
): number {
  if (!scooped || scooped.length === 0) return 0;
  const woodIndices: number[] = [];
  const otherMats: number[] = [];

  for (let i = 0; i < scooped.length; i++) {
    const mat = scooped[i];
    if (mat === 19) {
      const idx = i < dugIndices.length ? dugIndices[i] : -1;
      if (idx >= 0) {
        woodIndices.push(idx);
      } else {
        otherMats.push(mat);
      }
    } else {
      otherMats.push(mat);
    }
  }

  let totalAdded = 0;
  if (woodIndices.length > 0) {
    const { placedWoodBlocks, naturalWoodCount } = woodTracker.harvestWoodCells(woodIndices);
    if (Number.isFinite(placedWoodBlocks) && placedWoodBlocks > 0) {
      bag.addItem({
        itemId: 'wood_block',
        name: 'Wood Block',
        icon: '🪵',
        stackCount: placedWoodBlocks,
        maxStack: UNLIMITED_MAX_STACK,
        category: 'block',
        toolId: 'WOOD_BLOCK',
      });
      totalAdded += placedWoodBlocks;
    }
    for (let k = 0; k < naturalWoodCount; k++) {
      otherMats.push(19);
    }
  }

  if (otherMats.length > 0) {
    totalAdded += collectMinedMaterialsIntoBag(
      otherMats,
      bag,
      stoneYieldMultiplier,
      randFn,
      saplingDropChance
    );
  }
  return totalAdded;
}


