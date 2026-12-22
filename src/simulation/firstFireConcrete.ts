export const LEAF_IGNITION_TEMP_C = 180;
export const WOOD_IGNITION_TEMP_C = 280;
export const CALCINATION_TEMP_C = 825;
export const CALCINATION_BASE_SECONDS = 6.0;

export const CONCRETE_CURING_CONFIG = {
  enableConcreteCuring: false,
  cureDurationS: 5.0,
};

// Numeric Material IDs matching src/simulation/materials.ts
const MAT_EMPTY = 0;
const MAT_FIRE = 10;
const MAT_COAL = 17;
const MAT_BURNING_COAL = 18;
const MAT_WOOD_LOG = 19;
const MAT_BURNING_WOOD = 27;
const MAT_LEAF = 28;

export interface FireStrikeResult {
  ignitedLeaves: number;
  ignitedWood: number;
  ignitedCoal: number;
  sparksSpawned: number;
}

/**
 * Strikes sparks with fire_striker around (gx, gy).
 * Leaves ignite rapidly as kindling (short life, quick heat spike);
 * wood_log ignites as sustained fuel; empty air spawns brief sparks.
 */
export function tryStrikeFireAtCell(
  cells: Uint8Array,
  life: Uint8Array,
  width: number,
  height: number,
  gx: number,
  gy: number,
  radius = 2
): FireStrikeResult {
  const res: FireStrikeResult = {
    ignitedLeaves: 0,
    ignitedWood: 0,
    ignitedCoal: 0,
    sparksSpawned: 0,
  };
  if (width <= 0 || height <= 0) return res;
  const r = Math.max(0, Math.min(6, Math.floor(radius)));
  const r2 = r * r;

  for (let dy = -r; dy <= r; dy++) {
    for (let dx = -r; dx <= r; dx++) {
      if (dx * dx + dy * dy > r2) continue;
      const x = gx + dx;
      const y = gy + dy;
      if (x < 0 || x >= width || y < 0 || y >= height) continue;
      const idx = y * width + x;
      const mat = cells[idx];
      if (mat === MAT_LEAF) {
        cells[idx] = MAT_BURNING_WOOD;
        life[idx] = 16; // Rapid kindling burn
        res.ignitedLeaves++;
      } else if (mat === MAT_WOOD_LOG) {
        cells[idx] = MAT_BURNING_WOOD;
        life[idx] = 180; // Sustained 1kg-anchored wood burn
        res.ignitedWood++;
      } else if (mat === MAT_COAL) {
        cells[idx] = MAT_BURNING_COAL;
        life[idx] = 255;
        res.ignitedCoal++;
      } else if (mat === MAT_EMPTY && dx === 0 && dy === 0) {
        cells[idx] = MAT_FIRE;
        life[idx] = 14;
        res.sparksSpawned++;
      }
    }
  }
  return res;
}

export interface CalcinationState {
  limestoneUnits: number;
  calcinationProgress: number; // 0..1 for current unit
  cementPowderOut: number;
  lastTempC: number;
  isHeating: boolean;
}

export function createCalcinationState(limestoneUnits = 0): CalcinationState {
  const units = Number.isFinite(limestoneUnits) ? Math.max(0, Math.floor(limestoneUnits)) : 0;
  return {
    limestoneUnits: units,
    calcinationProgress: 0,
    cementPowderOut: 0,
    lastTempC: 20,
    isHeating: false,
  };
}

export function loadLimestoneForCalcination(state: CalcinationState, units: number): number {
  const add = Number.isFinite(units) ? Math.max(0, Math.floor(units)) : 0;
  state.limestoneUnits += add;
  return state.limestoneUnits;
}

/**
 * Stage 1 — Limestone Calcination:
 * Accumulates progress only when tempC >= calcinationTempC.
 * If fire dies out or temp drops below threshold, partial calcinationProgress
 * is preserved without deleting or wasting limestone.
 */
export function stepLimestoneCalcination(
  state: CalcinationState,
  tempC: number,
  dt: number,
  calcinationTempC = CALCINATION_TEMP_C
): { completedUnits: number; progress: number; isHeating: boolean } {
  const safeTempC = Number.isFinite(tempC) ? tempC : 20;
  const safeDt = Number.isFinite(dt) ? Math.max(0, Math.min(1.0, dt)) : 0;
  state.lastTempC = safeTempC;

  if (!Number.isFinite(state.calcinationProgress) || state.calcinationProgress < 0) {
    state.calcinationProgress = 0;
  }
  if (!Number.isFinite(state.limestoneUnits) || state.limestoneUnits <= 0) {
    state.limestoneUnits = 0;
    state.isHeating = false;
    return { completedUnits: 0, progress: state.calcinationProgress, isHeating: false };
  }

  if (safeTempC < calcinationTempC || safeDt <= 0) {
    state.isHeating = false;
    return { completedUnits: 0, progress: state.calcinationProgress, isHeating: false };
  }

  state.isHeating = true;
  const excessFactor = 1 + Math.min(2.0, (safeTempC - calcinationTempC) / 300);
  const progressGain = (safeDt * excessFactor) / CALCINATION_BASE_SECONDS;
  state.calcinationProgress += Number.isFinite(progressGain) ? Math.max(0, progressGain) : 0;

  let completedUnits = 0;
  while (state.calcinationProgress >= 1.0 && state.limestoneUnits > 0) {
    state.calcinationProgress -= 1.0;
    state.limestoneUnits -= 1;
    state.cementPowderOut += 1;
    completedUnits++;
  }
  if (state.limestoneUnits <= 0) {
    state.calcinationProgress = 0;
    state.isHeating = false;
  }

  return {
    completedUnits,
    progress: state.calcinationProgress,
    isHeating: state.isHeating,
  };
}

export interface ConcreteMixTile {
  cured: boolean;
  elapsedS: number;
  cureDurationS: number;
}

export function createConcreteMixTile(cureDurationS = CONCRETE_CURING_CONFIG.cureDurationS): ConcreteMixTile {
  const dur = Number.isFinite(cureDurationS) ? Math.max(0.1, cureDurationS) : 5.0;
  return {
    cured: !CONCRETE_CURING_CONFIG.enableConcreteCuring,
    elapsedS: 0,
    cureDurationS: dur,
  };
}

export function stepConcreteCuring(tile: ConcreteMixTile, dt: number): boolean {
  if (tile.cured) return true;
  const safeDt = Number.isFinite(dt) ? Math.max(0, Math.min(1.0, dt)) : 0;
  tile.elapsedS += safeDt;
  if (tile.elapsedS >= tile.cureDurationS) {
    tile.cured = true;
  }
  return tile.cured;
}
