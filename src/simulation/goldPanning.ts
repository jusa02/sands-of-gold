/**
 * Pure gold-panning / washing probability helpers.
 * Guarded against NaN, negative values, and unbounded probabilities.
 */

export const BASE_GOLD_PANNING_CHANCE = 0.08;

export function getGoldPanningYieldChance(
  panningLevel = 0,
  baseChance = BASE_GOLD_PANNING_CHANCE
): number {
  const safeBase = Number.isFinite(baseChance) && baseChance > 0 ? Math.min(0.5, baseChance) : BASE_GOLD_PANNING_CHANCE;
  const safeLvl = Number.isFinite(panningLevel) && panningLevel > 0 ? Math.min(10, Math.floor(panningLevel)) : 0;
  const mult = 1 + safeLvl * 0.35;
  return Math.max(0, Math.min(0.65, safeBase * mult));
}

export function canMaterialYieldPanningGold(matKind: 'DIRT' | 'SAND' | string): boolean {
  return matKind === 'SAND';
}
