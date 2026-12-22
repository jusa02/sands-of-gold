export const DIRT_WATER_SOAK_TICKS = 12;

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
 * touching cardinal liquid water (material IDs: DIRT=1, SAND=2, WATER=4, EMPTY=0).
 */
export function stepDirtWaterSoak(
  cells: Uint8Array,
  life: Uint8Array,
  width: number,
  height: number,
  x: number,
  y: number,
  soakThreshold = DIRT_WATER_SOAK_TICKS
): { converted: boolean; consumedWater: boolean } {
  const MAT_EMPTY = 0;
  const MAT_DIRT = 1;
  const MAT_SAND = 2;
  const MAT_WATER = 4;

  const i = y * width + x;
  if (cells[i] !== MAT_DIRT) return { converted: false, consumedWater: false };

  let waterIdx = -1;
  if (y > 0 && cells[(y - 1) * width + x] === MAT_WATER) waterIdx = (y - 1) * width + x;
  else if (y + 1 < height && cells[(y + 1) * width + x] === MAT_WATER) waterIdx = (y + 1) * width + x;
  else if (x > 0 && cells[y * width + (x - 1)] === MAT_WATER) waterIdx = y * width + (x - 1);
  else if (x + 1 < width && cells[y * width + (x + 1)] === MAT_WATER) waterIdx = y * width + (x + 1);

  if (waterIdx >= 0) {
    if (life[i] < soakThreshold) {
      life[i]++;
      return { converted: false, consumedWater: false };
    }
    cells[i] = MAT_SAND;
    life[i] = 0;
    let consumedWater = false;
    if (((x * 7 + y * 13) & 3) === 0) {
      cells[waterIdx] = MAT_EMPTY;
      life[waterIdx] = 0;
      consumedWater = true;
    }
    return { converted: true, consumedWater };
  }

  if (life[i] > 0) life[i]--;
  return { converted: false, consumedWater: false };
}

export interface GatherProfile {
  radius: number;
  cooldownTicks: number;
  stoneYieldMultiplier: number;
  canGatherStone: boolean;
}

export function getGatherProfile(
  toolId: string,
  matKind: 'STONE' | 'DIRT' | 'WOOD_LOG' | 'OTHER'
): GatherProfile {
  if (toolId === 'WOODEN_PICKAXE') {
    return {
      radius: 4,
      cooldownTicks: 1,
      stoneYieldMultiplier: matKind === 'STONE' ? 3 : 1,
      canGatherStone: true,
    };
  }
  if (toolId === 'HAND') {
    return {
      radius: matKind === 'STONE' ? 1 : 2,
      cooldownTicks: matKind === 'STONE' ? 6 : 1,
      stoneYieldMultiplier: 1,
      canGatherStone: true,
    };
  }
  return {
    radius: 4,
    cooldownTicks: 1,
    stoneYieldMultiplier: 1,
    canGatherStone: true,
  };
}
