export const FIRE_EXTINGUISH_DURATION_SEC = 0.3;
export const FLAME_TEMP_C = 900;
export const FLAME_TEMP_K = 1173.15;

export interface FireExtinguishStepResult {
  exposureSec: number;
  intensityRatio: number; // 1.0 = full flame, 0.0 = extinguished
  nextLife: number;
  extinguished: boolean;
}

/**
 * Advances fire/burning-fuel water exposure on a fixed timestep (dt).
 * - Sustained water contact dampens flame intensity immediately and extinguishes
 *   completely after `durationSec` (default 0.3s) of accumulated exposure.
 * - Brief splashes that end early decay exposure smoothly without instant deletion.
 */
export function stepFireWaterExtinguish(
  exposureSec: number,
  hasWaterContact: boolean,
  dt: number,
  currentLife: number,
  durationSec = FIRE_EXTINGUISH_DURATION_SEC
): FireExtinguishStepResult {
  const safeDuration = Number.isFinite(durationSec) && durationSec > 0 ? durationSec : FIRE_EXTINGUISH_DURATION_SEC;
  const safeDt = Number.isFinite(dt) && dt > 0 ? Math.min(1.0, dt) : 0;
  const safeExposure = Number.isFinite(exposureSec) && exposureSec > 0 ? Math.min(safeDuration, exposureSec) : 0;
  const safeLife = Number.isFinite(currentLife) && currentLife > 0 ? Math.floor(currentLife) : 1;

  if (hasWaterContact) {
    const nextExposure = Math.min(safeDuration, safeExposure + safeDt);
    const intensityRatio = Math.max(0, Math.min(1, 1 - nextExposure / safeDuration));
    const extinguished = nextExposure >= safeDuration - 1e-6;
    const nextLife = extinguished
      ? 0
      : Math.max(1, Math.min(safeLife, Math.ceil(safeLife * (0.15 + 0.85 * intensityRatio))));
    return {
      exposureSec: extinguished ? 0 : nextExposure,
      intensityRatio,
      nextLife,
      extinguished,
    };
  }

  // Smooth decay when water contact stops early so brief drops don't flicker
  const decayed = Math.max(0, safeExposure - safeDt * 0.35);
  const intensityRatio = Math.max(0, Math.min(1, 1 - decayed / safeDuration));
  return {
    exposureSec: decayed,
    intensityRatio,
    nextLife: safeLife,
    extinguished: false,
  };
}
