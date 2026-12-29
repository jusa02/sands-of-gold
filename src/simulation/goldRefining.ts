export const GOLD_MELT_TEMP_C = 1064;
export const GOLD_FREEZE_TEMP_C = 1050;
export const SLAG_FREEZE_TEMP_C = 900;

export const ROCK_CRUSHER_POWER_W = 450;
export const ELECTROLYSIS_POWER_W = 1200;

export const SLUICE_BASE_CAPTURE_EFFICIENCY = 0.85;
export const SLUICE_MAX_STORED_GOLD = 20;

/**
 * Computes sluice box gold capture efficiency from local flow speed.
 * Moderate flow yields high capture (~85%), while excessive surge velocity
 * washes uncaptured gold dust past the riffles.
 */
export function computeSluiceCaptureEfficiency(flowSpeed: number): number {
  const safeFlow = Number.isFinite(flowSpeed) ? Math.max(0, flowSpeed) : 0;
  if (safeFlow <= 1.5) return SLUICE_BASE_CAPTURE_EFFICIENCY;
  const excess = safeFlow - 1.5;
  const eff = SLUICE_BASE_CAPTURE_EFFICIENCY - excess * 0.18;
  return Math.max(0.1, Math.min(0.95, eff));
}

/**
 * Computes electrolysis progress delta per fixed step from PowerGrid voltage ratio.
 * Pauses cleanly when underpowered (< 5% voltage ratio).
 */
export function stepElectrolysisRate(
  powerRatio: number,
  dt: number
): { progressDelta: number; active: boolean } {
  const safeRatio = Number.isFinite(powerRatio) ? Math.max(0, Math.min(1.5, powerRatio)) : 0;
  const safeDt = Number.isFinite(dt) && dt > 0 ? dt : 0;
  if (safeRatio < 0.05 || safeDt <= 0) {
    return { progressDelta: 0, active: false };
  }
  // At 100% power ratio, completes 1 refining cycle every ~2.0 seconds
  const progressDelta = safeRatio * safeDt * 0.5;
  return {
    progressDelta: Number.isFinite(progressDelta) ? progressDelta : 0,
    active: true,
  };
}

/**
 * Determines whether crushed_ore melts above 1064 °C and splits into
 * heavy molten_gold vs lighter floating molten_slag.
 */
export function computeSlagSplitOnSmelt(
  tempC: number,
  randVal: number
): { melted: boolean; phase: 'molten_gold' | 'molten_slag' | 'none' } {
  const safeT = Number.isFinite(tempC) ? tempC : 20;
  if (safeT < GOLD_MELT_TEMP_C) {
    return { melted: false, phase: 'none' };
  }
  const r = Number.isFinite(randVal) ? Math.max(0, Math.min(1, randVal)) : 0.5;
  return {
    melted: true,
    phase: r < 0.32 ? 'molten_gold' : 'molten_slag',
  };
}
