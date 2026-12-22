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
  return contactMaterialTempC >= boilC && waterTempC >= boilC - 5;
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
