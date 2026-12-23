export const WATER_BOIL_BASE_TEMP_C = 100;
export const WATER_FREEZE_TEMP_C = 0.0;
export const WATER_FREEZE_TEMP_K = 273.15;
export const ICE_MELT_TEMP_C = 0.1;
export const ICE_MELT_TEMP_K = 273.25;

/**
 * Returns pressure-adjusted boiling point of liquid water (°C),
 * guarded against NaN and clamped to [60, 400] °C.
 */
export function getPressureAdjustedBoilTempC(pressureKpa: number): number {
  const safeP = Number.isFinite(pressureKpa) ? Math.max(-50, Math.min(5000, pressureKpa)) : 0;
  const pBar = Math.max(0.2, 1.0 + safeP / 100);
  const boilC = WATER_BOIL_BASE_TEMP_C + Math.log(pBar) * 28.5;
  return Number.isFinite(boilC) ? Math.max(60, Math.min(400, boilC)) : WATER_BOIL_BASE_TEMP_C;
}

/**
 * Liquid water only boils into steam when in direct contact with a hot solid/material
 * at or above the boiling threshold. Airborne or air-only water never boils spontaneously.
 */
export function canWaterBoilInContact(
  waterTempC: number,
  hasHotMaterialContact: boolean,
  contactMaterialTempC: number,
  pressureKpa = 0
): boolean {
  if (!hasHotMaterialContact) return false;
  if (!Number.isFinite(waterTempC) || !Number.isFinite(contactMaterialTempC)) return false;
  const boilC = getPressureAdjustedBoilTempC(pressureKpa);
  return contactMaterialTempC > boilC || (contactMaterialTempC >= boilC && waterTempC >= boilC - 5);
}

/**
 * Counts contiguous liquid water cells stacked vertically upward from (x, y)
 * (1 = thin single-cell film, higher = deeper pool above the hot surface).
 */
export function getWaterColumnDepth(
  cells: ArrayLike<number>,
  width: number,
  x: number,
  y: number,
  waterId: number,
  maxScan = 32
): number {
  if (!Number.isFinite(width) || width <= 0 || !Number.isFinite(x) || !Number.isFinite(y)) return 1;
  const safeMax = Math.max(1, Math.min(128, Math.floor(maxScan)));
  let depth = 1;
  for (let dy = 1; dy < safeMax; dy++) {
    const cy = y - dy;
    if (cy < 0) break;
    if (cells[cy * width + x] !== waterId) break;
    depth++;
  }
  return depth;
}

/**
 * Returns per-tick contact boiling probability scaled by vertical water depth.
 * Thin films (depth === 1) boil rapidly; deep pools boil slower, at 2x the prior
 * thick-layer rate (with [0.004, safeBase] clamp).
 */
export function getWaterDepthBoilRateMultiplier(depth: number, baseChance = 0.55): number {
  const safeBase = Number.isFinite(baseChance) ? Math.max(0.01, Math.min(1, baseChance)) : 0.55;
  if (!Number.isFinite(depth) || depth <= 1) return safeBase;
  const scaled = (safeBase * 2) / Math.pow(depth, 2.2);
  return Number.isFinite(scaled) ? Math.max(0.004, Math.min(safeBase, scaled)) : 0.004;
}

/**
 * Computes per-tick steam-mass cap for thick water columns (2x deep-column rate),
 * clamped against remaining liquid mass with NaN/negative guards.
 */
export function getThickWaterBoilMassCap(waterMassKg: number, depth: number, baseMaxKg = 0.5): number {
  if (!Number.isFinite(waterMassKg) || waterMassKg <= 0) return 0;
  const safeBase = Number.isFinite(baseMaxKg) && baseMaxKg > 0 ? baseMaxKg : 0.5;
  const rateScale = getWaterDepthBoilRateMultiplier(depth, 0.55) / 0.55;
  return Math.max(0, Math.min(waterMassKg, safeBase * rateScale));
}

/**
 * Resolves phase change for an ICE cell at `iceTempC`:
 * - `<= 0.1 °C`: remains ICE
 * - `> 0.1 °C`: melts into WATER, or immediately boils to STEAM if in contact with
 *   a hot material at/above boiling point; otherwise clamps resulting WATER below boiling ceiling.
 */
export function resolveIcePhaseChange(
  iceTempC: number,
  hasHotMaterialContact = false,
  contactMaterialTempC = iceTempC,
  pressureKpa = 0
): { nextState: 'ICE' | 'WATER' | 'STEAM'; nextTempC: number } {
  const safeT = Number.isFinite(iceTempC) ? Math.max(-272.15, Math.min(600, iceTempC)) : 0;
  if (safeT <= ICE_MELT_TEMP_C) {
    return { nextState: 'ICE', nextTempC: safeT };
  }
  const boilC = getPressureAdjustedBoilTempC(pressureKpa);
  if (canWaterBoilInContact(safeT, hasHotMaterialContact, Math.max(safeT, contactMaterialTempC), pressureKpa)) {
    return { nextState: 'STEAM', nextTempC: Math.max(boilC + 5, Math.min(600, safeT)) };
  }
  return {
    nextState: 'WATER',
    nextTempC: Math.min(safeT, boilC - 1),
  };
}

/**
 * Resolves freezing phase change for a liquid WATER cell at `waterTempC`:
 * - `< 0.0 °C`: freezes into ICE (hysteresis deadband [0.0, 0.1] °C prevents flicker)
 * - `>= 0.0 °C`: remains WATER
 */
export function resolveWaterFreezePhaseChange(
  waterTempC: number
): { nextState: 'WATER' | 'ICE'; nextTempC: number } {
  if (!Number.isFinite(waterTempC)) {
    return { nextState: 'WATER', nextTempC: 15 };
  }
  const safeT = Math.max(-272.15, Math.min(600, waterTempC));
  if (safeT < WATER_FREEZE_TEMP_C) {
    return { nextState: 'ICE', nextTempC: safeT };
  }
  return { nextState: 'WATER', nextTempC: safeT };
}
