import { getPressureAdjustedBoilTempC, getWaterDepthBoilRateMultiplier } from './waterBoiling.ts';

export const MOLTEN_METAL_MELT_TEMP_C = 1085;
export const MOLTEN_METAL_FREEZE_TEMP_C = 1050;
export const MOLTEN_METAL_SPECIFIC_HEAT_J_KG_K = 450;
export const MOLTEN_METAL_CELL_MASS_KG = 8.9;
export const WATER_CELL_MASS_KG = 1.0;
export const WATER_LATENT_HEAT_J_KG = 2_257_000;

export interface MoltenMetalWaterStepResult {
  nextMetalTempC: number;
  boilSteam: boolean;
  steamTempC: number;
  solidify: boolean;
  heatTransferredJ: number;
}

/**
 * Pure fixed-timestep heat transfer between a molten metal cell and an adjacent
 * water cell (or ambient cooling when not in water contact).
 * - Transfers bounded thermal energy from molten metal (> 100 °C) into contacting water
 *   to flash-boil steam (scaled by vertical water depth and clamped against NaN/runaway).
 * - Solidifies cleanly when metalTempC drops below MOLTEN_METAL_FREEZE_TEMP_C.
 */
export function stepMoltenMetalWaterTransfer(
  metalTempC: number,
  waterTempC: number,
  hasWaterContact: boolean,
  dt: number,
  waterDepth = 1,
  pressureKpa = 0,
  randSample = 0
): MoltenMetalWaterStepResult {
  const safeMetalC = Number.isFinite(metalTempC) ? Math.max(-272.15, Math.min(2500, metalTempC)) : MOLTEN_METAL_MELT_TEMP_C;
  const safeWaterC = Number.isFinite(waterTempC) ? Math.max(-272.15, Math.min(600, waterTempC)) : 20;
  const safeDt = Number.isFinite(dt) && dt > 0 ? Math.min(0.25, dt) : 0;
  const boilC = getPressureAdjustedBoilTempC(pressureKpa);

  if (!hasWaterContact || safeDt <= 0 || safeMetalC <= safeWaterC) {
    return {
      nextMetalTempC: safeMetalC,
      boilSteam: false,
      steamTempC: safeWaterC,
      solidify: safeMetalC < MOLTEN_METAL_FREEZE_TEMP_C,
      heatTransferredJ: 0,
    };
  }

  const metalCapJK = MOLTEN_METAL_CELL_MASS_KG * MOLTEN_METAL_SPECIFIC_HEAT_J_KG_K;
  const deltaT = Math.max(0, safeMetalC - safeWaterC);
  // Bounded conductive/convective transfer rate per tick
  const rawHeatJ = deltaT * 18_500 * safeDt;
  const maxSafeDropJ = Math.max(0, (safeMetalC - boilC) * metalCapJK * 0.35);
  const heatTransferredJ = Math.max(0, Math.min(rawHeatJ, Math.max(1200, maxSafeDropJ)));

  const dMetalT = heatTransferredJ / metalCapJK;
  const nextMetalTempC = Math.max(safeWaterC, safeMetalC - dMetalT);
  const boilChance = getWaterDepthBoilRateMultiplier(waterDepth, 0.75);
  const boilSteam = safeMetalC > boilC && randSample < boilChance;

  return {
    nextMetalTempC,
    boilSteam,
    steamTempC: Math.max(boilC + 15, Math.min(240, Math.round(boilC + 25))),
    solidify: nextMetalTempC < MOLTEN_METAL_FREEZE_TEMP_C,
    heatTransferredJ,
  };
}
