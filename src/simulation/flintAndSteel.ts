/**
 * Pure Flint & Steel logic: 30-use durability, mouse-aimed spark cone math,
 * and smooth green-to-red condition bar color interpolation.
 */

export const FLINT_AND_STEEL_MAX_DURABILITY = 30;
export const FLINT_AND_STEEL_COOLDOWN_MS = 180;

export interface ConditionBarStyle {
  ratio: number;
  hue: number;
  cssColor: string;
}

export function clampConditionRatio(durability: number, maxDurability = FLINT_AND_STEEL_MAX_DURABILITY): number {
  if (!Number.isFinite(durability) || !Number.isFinite(maxDurability) || maxDurability <= 0) {
    return 0;
  }
  return Math.max(0, Math.min(1, durability / maxDurability));
}

/**
 * Smoothly interpolates condition bar color from green (120° at 1.0)
 * through yellow/amber (~60° at 0.5) to red (0° at 0.0).
 */
export function computeConditionColor(
  durability: number,
  maxDurability = FLINT_AND_STEEL_MAX_DURABILITY
): ConditionBarStyle {
  const ratio = clampConditionRatio(durability, maxDurability);
  const hue = Math.round(ratio * 120);
  return {
    ratio,
    hue,
    cssColor: `hsl(${hue}, 88%, 48%)`,
  };
}

export interface SparkVelocity {
  vx: number;
  vy: number;
}

export function computeAimedSparkCone(
  originX: number,
  originY: number,
  targetX: number,
  targetY: number,
  count = 4,
  speed = 155,
  spreadRad = 0.2
): SparkVelocity[] {
  const safeOX = Number.isFinite(originX) ? originX : 0;
  const safeOY = Number.isFinite(originY) ? originY : 0;
  const safeTX = Number.isFinite(targetX) ? targetX : safeOX + 1;
  const safeTY = Number.isFinite(targetY) ? targetY : safeOY;

  let dx = safeTX - safeOX;
  let dy = safeTY - safeOY;
  const len = Math.hypot(dx, dy);
  if (!Number.isFinite(len) || len < 1e-4) {
    dx = 1;
    dy = 0;
  } else {
    dx /= len;
    dy /= len;
  }

  const baseAngle = Math.atan2(dy, dx);
  const safeCount = Math.max(1, Math.min(8, Math.floor(count)));
  const safeSpeed = Number.isFinite(speed) && speed > 0 ? speed : 155;
  const out: SparkVelocity[] = [];
  for (let i = 0; i < safeCount; i++) {
    const t = safeCount === 1 ? 0 : (i / (safeCount - 1)) * 2 - 1;
    const angle = baseAngle + t * spreadRad;
    out.push({
      vx: Math.cos(angle) * safeSpeed,
      vy: Math.sin(angle) * safeSpeed,
    });
  }
  return out;
}
