/**
 * Pure power-driven Grinder logic (200 W – 2000 W operating range).
 * Decoupled from rendering and const enums for direct unit testing.
 */

export const GRINDER_MIN_WATTS = 200;
export const GRINDER_MAX_WATTS = 2000;
export const GRINDER_MAX_RATE_PER_TICK = 0.25;

export const GRINDER_MAT_EMPTY = 0;
export const GRINDER_MAT_WATER = 3;
export const GRINDER_MAT_STONE = 8;
export const GRINDER_MAT_LOOSE_STONE = 34;
export const GRINDER_MAT_FINE_STONE = 36;

export function isGrinderInputMaterial(mat: number): boolean {
  return mat === GRINDER_MAT_STONE || mat === GRINDER_MAT_LOOSE_STONE;
}

/**
 * Computes proportional throughput ratio across [200 W, 2000 W]:
 * - Below 200 W or disconnected -> 0
 * - 200 W .. 2000 W -> watts / 2000 (clamped to [0, 1])
 */
export function computeGrinderThroughputRatio(suppliedWatts: number, connected: boolean): number {
  if (!connected || !Number.isFinite(suppliedWatts) || suppliedWatts < GRINDER_MIN_WATTS) {
    return 0;
  }
  const clampedW = Math.min(GRINDER_MAX_WATTS, Math.max(0, suppliedWatts));
  return Math.max(0, Math.min(1, clampedW / GRINDER_MAX_WATTS));
}

export function stepGrinderProgress(
  currentProg: number,
  inputMat: number,
  outputMat: number,
  suppliedWatts: number,
  connected: boolean
): { nextProg: number; crushed: boolean; throughputRatio: number } {
  const safeProg = Number.isFinite(currentProg) ? Math.max(0, Math.min(1, currentProg)) : 0;
  const throughputRatio = computeGrinderThroughputRatio(suppliedWatts, connected);
  if (throughputRatio <= 0) {
    return { nextProg: safeProg, crushed: false, throughputRatio: 0 };
  }
  if (!isGrinderInputMaterial(inputMat)) {
    return { nextProg: Math.max(0, safeProg - 0.02), crushed: false, throughputRatio };
  }
  const next = safeProg + throughputRatio * GRINDER_MAX_RATE_PER_TICK;
  if (next >= 1) {
    if (outputMat === GRINDER_MAT_EMPTY || outputMat === GRINDER_MAT_WATER) {
      return { nextProg: 0, crushed: true, throughputRatio };
    }
    return { nextProg: 1, crushed: false, throughputRatio };
  }
  return { nextProg: next, crushed: false, throughputRatio };
}
