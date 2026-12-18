export interface WaterBrushConfig {
  enabled: boolean;
  brushRadius: number;
  temperatureC: number;
  allowSolidOverride: boolean;
}

export interface WaterBrushGrid {
  width: number;
  height: number;
  tileSize: number;
  tilesW: number;
  cells: Uint8Array;
  life: Uint8Array;
  cellTempGrid?: Float32Array;
  airTempGrid?: Float32Array;
}

export interface WaterBrushResult {
  changedCount: number;
  boiledCount: number;
  extinguishedCount: number;
}

const MAT_EMPTY = 0;
const MAT_WATER = 3;
const MAT_STONE = 8;
const MAT_BEDROCK = 9;
const MAT_FIRE = 10;
const MAT_STEAM = 11;
const MAT_ICE = 14;

export function createDefaultWaterBrushConfig(): WaterBrushConfig {
  return {
    enabled: false,
    brushRadius: 4,
    temperatureC: 20,
    allowSolidOverride: false,
  };
}

export function applyWaterBrush(
  grid: WaterBrushGrid,
  cx: number,
  cy: number,
  mode: 'place' | 'erase',
  config: WaterBrushConfig
): WaterBrushResult {
  const radius = Math.max(1, Math.min(24, Math.floor(Number.isFinite(config.brushRadius) ? config.brushRadius : 4)));
  const tempC = Math.max(-40, Math.min(300, Number.isFinite(config.temperatureC) ? config.temperatureC : 20));
  const r2 = radius * radius;

  let changedCount = 0;
  let boiledCount = 0;
  let extinguishedCount = 0;

  const gxCenter = Math.floor(cx);
  const gyCenter = Math.floor(cy);

  for (let dy = -radius; dy <= radius; dy++) {
    const gy = gyCenter + dy;
    if (gy < 0 || gy >= grid.height) continue;

    for (let dx = -radius; dx <= radius; dx++) {
      if (dx * dx + dy * dy > r2) continue;
      const gx = gxCenter + dx;
      if (gx < 0 || gx >= grid.width) continue;

      const idx = gy * grid.width + gx;
      const cur = grid.cells[idx];
      const tx = Math.floor(gx / grid.tileSize);
      const ty = Math.floor(gy / grid.tileSize);
      const ti = ty * grid.tilesW + tx;

      if (mode === 'erase') {
        if (cur === MAT_WATER || cur === MAT_STEAM || cur === MAT_ICE) {
          grid.cells[idx] = MAT_EMPTY;
          grid.life[idx] = 0;
          changedCount++;
        }
        continue;
      }

      if (cur === MAT_BEDROCK) continue;
      if (cur === MAT_STONE && !config.allowSolidOverride) continue;

      if (cur === MAT_FIRE) {
        grid.cells[idx] = MAT_STEAM;
        grid.life[idx] = 120;
        changedCount++;
        extinguishedCount++;
        boiledCount++;
        continue;
      }

      if (cur === MAT_EMPTY || (config.allowSolidOverride && cur !== MAT_WATER)) {
        const localTemp = grid.cellTempGrid ? grid.cellTempGrid[ti] : tempC;
        if (localTemp >= 115) {
          // Placing water onto a superheated surface immediately flashes to steam
          grid.cells[idx] = MAT_STEAM;
          grid.life[idx] = 120;
          boiledCount++;
        } else {
          grid.cells[idx] = MAT_WATER;
          grid.life[idx] = 0;
          if (grid.cellTempGrid) {
            grid.cellTempGrid[ti] = tempC;
          }
        }
        changedCount++;
      }
    }
  }

  return { changedCount, boiledCount, extinguishedCount };
}
