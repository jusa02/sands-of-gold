/**
 * Pure early-game gravity Stone Mill logic.
 * Works passively with 0 W on gravity-fed loose/mined stone, and runs faster when powered.
 */

export const STONE_MILL_PASSIVE_RATE = 0.04;
export const STONE_MILL_POWERED_BOOST = 0.14;

export const MAT_ID_EMPTY = 0;
export const MAT_ID_WATER = 3;
export const MAT_ID_STONE = 8;
export const MAT_ID_LOOSE_STONE = 34;
export const MAT_ID_CRUSHED_STONE = 35;

export function isStoneMillInputMaterial(mat: number): boolean {
  return mat === MAT_ID_STONE || mat === MAT_ID_LOOSE_STONE;
}

export function getStoneMillStepRate(powerVoltageRatio: number): number {
  const safeV = Number.isFinite(powerVoltageRatio) ? Math.max(0, Math.min(2, powerVoltageRatio)) : 0;
  const powered = safeV > 0.05 ? Math.min(1, safeV) * STONE_MILL_POWERED_BOOST : 0;
  return STONE_MILL_PASSIVE_RATE + powered;
}

export function stepStoneMillProgress(
  currentProg: number,
  inputMat: number,
  outputMat: number,
  powerVoltageRatio: number
): { nextProg: number; crushed: boolean } {
  const safeProg = Number.isFinite(currentProg) ? Math.max(0, Math.min(2, currentProg)) : 0;
  if (!isStoneMillInputMaterial(inputMat)) {
    return { nextProg: Math.max(0, safeProg - 0.02), crushed: false };
  }
  const rate = getStoneMillStepRate(powerVoltageRatio);
  const next = safeProg + rate;
  if (next >= 1 && (outputMat === MAT_ID_EMPTY || outputMat === MAT_ID_WATER)) {
    return { nextProg: 0, crushed: true };
  }
  return { nextProg: Math.min(1, next), crushed: false };
}
