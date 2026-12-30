/**
 * Pure world-generation ore palette & near-spawn metal staging helpers.
 * Decoupled from rendering/const-enums for direct Node unit testing.
 */

export const MAT_EMPTY = 0;
export const MAT_DIRT = 1;
export const MAT_GOLD = 7;
export const MAT_STONE = 8;
export const MAT_LIMESTONE = 20;
export const MAT_SAND_GRAVEL = 21;
export const MAT_IRON_ORE = 22;
export const MAT_COPPER_ORE = 23;
export const MAT_SULFUR = 24;
export const MAT_LEAD_ORE = 25;
export const MAT_QUARTZ_SILICON = 26;
export const MAT_GOLD_NUGGET = 33;

/**
 * Underground vein palette: natural gold & gold nuggets are intentionally excluded
 * so gold is obtained via physical washing/sluicing, crushing/smelting, and electrolysis.
 */
export const UNDERGROUND_ORE_PALETTE: readonly number[] = [
  MAT_LIMESTONE,
  MAT_SAND_GRAVEL,
  MAT_IRON_ORE,
  MAT_COPPER_ORE,
  MAT_SULFUR,
  MAT_LEAD_ORE,
  MAT_QUARTZ_SILICON,
  MAT_DIRT,
];

export interface SpawnMetalDepositSpec {
  id: 'iron_ore' | 'copper_ore' | 'lead_ore';
  material: number;
  xStart: number;
  xEnd: number;
  heightAboveSurface: number;
  depthBelowSurface: number;
}

/**
 * Near-spawn metal outcrops placed at x=996..1025 (left of starter tree at 1034,
 * test piles at 1040..1089, and starter machines at 1128..1187).
 */
export const SPAWN_METAL_DEPOSITS: readonly SpawnMetalDepositSpec[] = [
  {
    id: 'iron_ore',
    material: MAT_IRON_ORE,
    xStart: 996,
    xEnd: 1004,
    heightAboveSurface: 7,
    depthBelowSurface: 4,
  },
  {
    id: 'copper_ore',
    material: MAT_COPPER_ORE,
    xStart: 1007,
    xEnd: 1015,
    heightAboveSurface: 7,
    depthBelowSurface: 4,
  },
  {
    id: 'lead_ore',
    material: MAT_LEAD_ORE,
    xStart: 1018,
    xEnd: 1025,
    heightAboveSurface: 6,
    depthBelowSurface: 3,
  },
];

export const NEAR_SPAWN_METAL_MAX_DIST_PX = 160;

export interface StageSpawnMetalsResult {
  ironCells: number;
  copperCells: number;
  leadCells: number;
  totalCells: number;
}

export function stageNearSpawnMetals(
  cells: Uint8Array,
  gridW: number,
  gridH: number,
  surfaceY: Int32Array | number[],
  setCellQuiet?: (x: number, y: number, mat: number) => void
): StageSpawnMetalsResult {
  let ironCells = 0;
  let copperCells = 0;
  let leadCells = 0;

  if (!cells || !Number.isFinite(gridW) || !Number.isFinite(gridH) || gridW <= 0 || gridH <= 0) {
    return { ironCells: 0, copperCells: 0, leadCells: 0, totalCells: 0 };
  }

  for (const dep of SPAWN_METAL_DEPOSITS) {
    const x0 = Math.max(0, Math.floor(dep.xStart));
    const x1 = Math.min(gridW - 1, Math.floor(dep.xEnd));
    for (let x = x0; x <= x1; x++) {
      const syRaw = surfaceY[x];
      if (!Number.isFinite(syRaw)) continue;
      const sy = Math.max(0, Math.min(gridH - 1, Math.floor(syRaw)));
      const y0 = Math.max(0, sy - dep.heightAboveSurface);
      const y1 = Math.min(gridH - 2, sy + dep.depthBelowSurface);
      for (let y = y0; y <= y1; y++) {
        const idx = y * gridW + x;
        const cur = cells[idx];
        if (cur === MAT_EMPTY || cur === MAT_DIRT || cur === MAT_STONE) {
          if (setCellQuiet) {
            setCellQuiet(x, y, dep.material);
          } else {
            cells[idx] = dep.material;
          }
          if (dep.material === MAT_IRON_ORE) ironCells++;
          else if (dep.material === MAT_COPPER_ORE) copperCells++;
          else if (dep.material === MAT_LEAD_ORE) leadCells++;
        }
      }
    }
  }

  return {
    ironCells,
    copperCells,
    leadCells,
    totalCells: ironCells + copperCells + leadCells,
  };
}
