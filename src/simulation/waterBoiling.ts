export const WATER_BOIL_BASE_TEMP_C = 100;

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
