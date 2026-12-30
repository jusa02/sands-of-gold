/**
 * Entry-only gold washing for Material.SAND.
 * - Already-submerged sand yields 0 gold on steady-state/idle ticks.
 * - Gold_dust only yields on the non-water -> water entry transition, with a per-cell entry bit (0x80)
 *   and dry-out hysteresis (16 dry ticks) so boundary oscillation cannot farm infinite gold.
 */

export const SAND_SUBMERGED_BIT = 0x80;
export const SAND_DRY_MASK = 0x7f;
export const SAND_DRY_RESET_TICKS = 16;

export const MAT_ID_SAND = 2;
export const MAT_ID_WATER = 3;
export const MAT_ID_GOLD = 7;

export interface SandGoldEntryResult {
  triggeredEntry: boolean;
  spawnedGold: boolean;
  waterIdx: number;
}

export function stepSandGoldEntry(
  cells: Uint8Array,
  life: Uint8Array,
  width: number,
  height: number,
  x: number,
  y: number,
  yieldChance: number,
  randFn: () => number
): SandGoldEntryResult {
  if (x < 0 || x >= width || y < 0 || y >= height) {
    return { triggeredEntry: false, spawnedGold: false, waterIdx: -1 };
  }
  const i = y * width + x;
  if (cells[i] !== MAT_ID_SAND) {
    return { triggeredEntry: false, spawnedGold: false, waterIdx: -1 };
  }

  let waterIdx = -1;
  let cardinalWaterCount = 0;
  const upWater = y > 0 && cells[(y - 1) * width + x] === MAT_ID_WATER;
  const downWater = y + 1 < height && cells[(y + 1) * width + x] === MAT_ID_WATER;
  const leftWater = x > 0 && cells[y * width + (x - 1)] === MAT_ID_WATER;
  const rightWater = x + 1 < width && cells[y * width + (x + 1)] === MAT_ID_WATER;

  if (upWater) {
    waterIdx = (y - 1) * width + x;
    cardinalWaterCount++;
  }
  if (downWater) {
    if (waterIdx < 0) waterIdx = (y + 1) * width + x;
    cardinalWaterCount++;
  }
  if (leftWater) {
    if (waterIdx < 0) waterIdx = y * width + (x - 1);
    cardinalWaterCount++;
  }
  if (rightWater) {
    if (waterIdx < 0) waterIdx = y * width + (x + 1);
    cardinalWaterCount++;
  }

  const curLife = life[i];
  const wasSubmerged = (curLife & SAND_SUBMERGED_BIT) !== 0;

  if (waterIdx < 0) {
    if (wasSubmerged) {
      const dryTicks = (curLife & SAND_DRY_MASK) + 1;
      life[i] = dryTicks >= SAND_DRY_RESET_TICKS ? 0 : SAND_SUBMERGED_BIT | dryTicks;
    } else if (curLife !== 0) {
      life[i] = 0;
    }
    return { triggeredEntry: false, spawnedGold: false, waterIdx: -1 };
  }

  // Already washed/submerged -> 0 gold on steady-state ticks
  if (wasSubmerged) {
    life[i] = SAND_SUBMERGED_BIT;
    return { triggeredEntry: false, spawnedGold: false, waterIdx };
  }

  // If sand is already completely surrounded by water (3+ cardinal water neighbors, e.g. spawned/placed submerged),
  // mark it submerged without triggering a false entry gold yield.
  if (cardinalWaterCount >= 3 && upWater) {
    life[i] = SAND_SUBMERGED_BIT;
    return { triggeredEntry: false, spawnedGold: false, waterIdx };
  }

  // Valid non-water -> water entry transition: latch 0x80 immediately
  life[i] = SAND_SUBMERGED_BIT;
  const safeChance = Number.isFinite(yieldChance) ? Math.max(0, Math.min(1, yieldChance)) : 0;
  if (randFn() < safeChance) {
    cells[waterIdx] = MAT_ID_GOLD;
    life[waterIdx] = 0;
    return { triggeredEntry: true, spawnedGold: true, waterIdx };
  }
  return { triggeredEntry: true, spawnedGold: false, waterIdx };
}
