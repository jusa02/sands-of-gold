export const SAPLING_DROP_CHANCE = 0.25;
export const SAPLING_MIN_TEMP_C = 5;
export const SAPLING_MAX_TEMP_C = 45;
export const SAPLING_BASE_GROW_SECONDS = 30;
export const SAPLING_MOISTURE_MULTIPLIER = 3.0;
export const SAPLING_REQUIRED_CLEARANCE_PX = 20; // ~5 tiles overhead air clearance

// Numeric Material IDs matching src/simulation/materials.ts
const MAT_EMPTY = 0;
const MAT_DIRT = 1;
const MAT_WATER = 3;
const MAT_SEED = 12;
const MAT_WOOD_LOG = 19;
const MAT_LEAF = 28;

export interface PlantedSapling {
  x: number;
  y: number;
  growthProgress: number; // 0.0 .. 1.0
}

export class TreeFarmManager {
  saplings = new Map<string, PlantedSapling>();

  private key(x: number, y: number): string {
    return `${x},${y}`;
  }

  clear(): void {
    this.saplings.clear();
  }

  /**
   * Saplings can only be planted in an open air cell directly above a solid DIRT tile.
   */
  canPlantAt(
    cells: Uint8Array,
    width: number,
    height: number,
    x: number,
    y: number
  ): { allowed: boolean; reason?: string } {
    if (x < 0 || x >= width || y < 0 || y + 1 >= height) {
      return { allowed: false, reason: 'Out of bounds' };
    }
    const idx = y * width + x;
    if (cells[idx] !== MAT_EMPTY) {
      return { allowed: false, reason: 'Cell must be empty air' };
    }
    const below = cells[(y + 1) * width + x];
    if (below !== MAT_DIRT) {
      return { allowed: false, reason: 'Plant saplings on Dirt' };
    }
    return { allowed: true };
  }

  plantSapling(
    cells: Uint8Array,
    width: number,
    height: number,
    x: number,
    y: number
  ): boolean {
    const check = this.canPlantAt(cells, width, height, x, y);
    if (!check.allowed) return false;
    cells[y * width + x] = MAT_SEED;
    this.saplings.set(this.key(x, y), { x, y, growthProgress: 0 });
    return true;
  }

  hasOverheadClearance(
    cells: Uint8Array,
    width: number,
    _height: number,
    x: number,
    y: number,
    clearancePx = SAPLING_REQUIRED_CLEARANCE_PX
  ): boolean {
    if (y - clearancePx < 0) return false;
    for (let dy = 1; dy <= clearancePx; dy++) {
      const cy = y - dy;
      for (let dx = -1; dx <= 1; dx++) {
        const cx = x + dx;
        if (cx < 0 || cx >= width) return false;
        const m = cells[cy * width + cx];
        if (m !== MAT_EMPTY && m !== MAT_WATER && m !== MAT_LEAF) {
          return false;
        }
      }
    }
    return true;
  }

  growTreeAt(
    cells: Uint8Array,
    width: number,
    height: number,
    x: number,
    y: number,
    trunkH = 12,
    crownR = 6
  ): void {
    // Trunk
    for (let h = 0; h < trunkH; h++) {
      const ty = y - h;
      if (ty < 0) break;
      for (let w = -1; w <= 1; w++) {
        const tx = x + w;
        if (tx >= 0 && tx < width) {
          const idx = ty * width + tx;
          if (cells[idx] === MAT_EMPTY || cells[idx] === MAT_SEED || cells[idx] === MAT_LEAF) {
            cells[idx] = MAT_WOOD_LOG;
          }
        }
      }
    }
    // Canopy
    const topY = y - trunkH;
    for (let dy = -crownR; dy <= 2; dy++) {
      for (let dx = -crownR; dx <= crownR; dx++) {
        if (dx * dx + dy * dy <= crownR * crownR) {
          const lx = x + dx;
          const ly = topY + dy;
          if (lx >= 0 && lx < width && ly >= 0 && ly < height) {
            if (cells[ly * width + lx] === MAT_EMPTY) {
              cells[ly * width + lx] = MAT_LEAF;
            }
          }
        }
      }
    }
  }

  /**
   * Advances only planted saplings in O(saplings.size) on the secondary simulation cadence.
   */
  stepSaplings(
    cells: Uint8Array,
    width: number,
    height: number,
    dt: number,
    getTempC: (x: number, y: number) => number,
    isMoistOrRaining: (x: number, y: number) => boolean,
    onMarkDirty?: (x: number, y: number) => void,
    onUproot?: (sapling: PlantedSapling) => void
  ): { grown: number; uprooted: number } {
    const safeDt = Number.isFinite(dt) ? Math.max(0, Math.min(10.0, dt)) : 0;
    let grown = 0;
    let uprooted = 0;

    for (const [k, s] of this.saplings.entries()) {
      const idx = s.y * width + s.x;
      const belowIdx = (s.y + 1) * width + s.x;

      // Strict dirt check: if dirt below converted to sand or broke, uproot sapling
      if (s.y + 1 >= height || cells[belowIdx] !== MAT_DIRT || cells[idx] !== MAT_SEED) {
        if (cells[idx] === MAT_SEED) {
          cells[idx] = MAT_EMPTY;
        }
        this.saplings.delete(k);
        onMarkDirty?.(s.x, s.y);
        onUproot?.(s);
        uprooted++;
        continue;
      }

      if (safeDt <= 0) continue;

      const tempC = getTempC(s.x, s.y);
      if (!Number.isFinite(tempC) || tempC < SAPLING_MIN_TEMP_C || tempC > SAPLING_MAX_TEMP_C) {
        continue; // Pause growth outside temperature window
      }

      if (!Number.isFinite(s.growthProgress) || s.growthProgress < 0) {
        s.growthProgress = 0;
      }

      if (s.growthProgress < 1.0) {
        const mult = isMoistOrRaining(s.x, s.y) ? SAPLING_MOISTURE_MULTIPLIER : 1.0;
        const gain = (safeDt / SAPLING_BASE_GROW_SECONDS) * mult;
        s.growthProgress = Math.min(1.0, s.growthProgress + (Number.isFinite(gain) ? gain : 0));
      }

      if (s.growthProgress >= 1.0) {
        if (this.hasOverheadClearance(cells, width, height, s.x, s.y)) {
          this.saplings.delete(k);
          this.growTreeAt(cells, width, height, s.x, s.y);
          onMarkDirty?.(s.x, s.y);
          grown++;
        }
      }
    }

    return { grown, uprooted };
  }

  toJSON(): PlantedSapling[] {
    return Array.from(this.saplings.values()).map((s) => ({ ...s }));
  }

  fromJSON(list?: PlantedSapling[] | null): void {
    this.saplings.clear();
    if (!Array.isArray(list)) return;
    for (const s of list) {
      if (Number.isInteger(s?.x) && Number.isInteger(s?.y)) {
        const gp = Number.isFinite(s.growthProgress) ? Math.max(0, Math.min(1, s.growthProgress)) : 0;
        this.saplings.set(this.key(s.x, s.y), { x: s.x, y: s.y, growthProgress: gp });
      }
    }
  }
}
