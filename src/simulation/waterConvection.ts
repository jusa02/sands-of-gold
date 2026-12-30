/**
 * Temperature-driven water convection and calm isothermal settling.
 * Pure simulation helper decoupled from rendering and const enums.
 */

export const WATER_CONVECTION_DELTA_T_C = 1.5;
export const ISOTHERMAL_WATER_SPREAD_CHANCE = 0.08;

export type WaterMoveKind = 'NONE' | 'GRAVITY' | 'CONVECTION' | 'SPREAD';

export interface WaterMotionContext {
  x: number;
  y: number;
  width: number;
  height: number;
  cells: Uint8Array;
  temp: Int16Array;
  getEffectiveTempC: (x: number, y: number) => number;
  isSolidBlocked: (x: number, y: number) => boolean;
  canDisplaceWater: (nx: number, ny: number) => boolean;
  canMoveDiagonally: (x1: number, y1: number, x2: number, y2: number) => boolean;
  rand: () => number;
  swapCells: (x1: number, y1: number, x2: number, y2: number) => void;
}

function safeTemp(fn: (x: number, y: number) => number, x: number, y: number): number {
  const t = fn(x, y);
  return Number.isFinite(t) ? t : 15;
}

/**
 * Resolves a single water pixel's movement:
 * 1. Direct gravity (straight down or diagonal down with corner-seal check)
 * 2. Temperature-driven vertical & lateral convection when |ΔT| >= WATER_CONVECTION_DELTA_T_C
 * 3. Heavily reduced isothermal lateral spreading (1-tile, low chance) so settled pools stay calm and sleep.
 */
export function stepWaterMotion(ctx: WaterMotionContext): WaterMoveKind {
  const MAT_EMPTY = 0;
  const MAT_WATER = 3;
  const { x, y, width, height, cells } = ctx;

  if (x < 0 || x >= width || y < 0 || y >= height) return 'NONE';
  if (cells[y * width + x] !== MAT_WATER) return 'NONE';

  // 1. Direct gravity
  if (y + 1 < height && ctx.canDisplaceWater(x, y + 1)) {
    ctx.swapCells(x, y, x, y + 1);
    return 'GRAVITY';
  }
  const dir = ctx.rand() < 0.5 ? -1 : 1;
  if (
    x + dir >= 0 &&
    x + dir < width &&
    y + 1 < height &&
    ctx.canDisplaceWater(x + dir, y + 1) &&
    ctx.canMoveDiagonally(x, y, x + dir, y + 1)
  ) {
    ctx.swapCells(x, y, x + dir, y + 1);
    return 'GRAVITY';
  }
  if (
    x - dir >= 0 &&
    x - dir < width &&
    y + 1 < height &&
    ctx.canDisplaceWater(x - dir, y + 1) &&
    ctx.canMoveDiagonally(x, y, x - dir, y + 1)
  ) {
    ctx.swapCells(x, y, x - dir, y + 1);
    return 'GRAVITY';
  }

  // 2. Temperature-driven vertical convection (warmer water rises, cooler water sinks)
  const curT = safeTemp(ctx.getEffectiveTempC, x, y);
  if (y > 0 && cells[(y - 1) * width + x] === MAT_WATER) {
    const aboveT = safeTemp(ctx.getEffectiveTempC, x, y - 1);
    if (curT - aboveT >= WATER_CONVECTION_DELTA_T_C) {
      ctx.swapCells(x, y, x, y - 1);
      return 'CONVECTION';
    }
  }
  if (y + 1 < height && cells[(y + 1) * width + x] === MAT_WATER) {
    const belowT = safeTemp(ctx.getEffectiveTempC, x, y + 1);
    if (belowT - curT >= WATER_CONVECTION_DELTA_T_C) {
      ctx.swapCells(x, y, x, y + 1);
      return 'CONVECTION';
    }
  }

  // 3. Temperature-driven lateral convection vs calm isothermal pool
  let hasThermalGradient = false;
  for (const dx of [dir, -dir]) {
    const nx = x + dx;
    if (nx < 0 || nx >= width || ctx.isSolidBlocked(nx, y)) continue;
    const ni = y * width + nx;
    if (cells[ni] === MAT_WATER) {
      const sideT = safeTemp(ctx.getEffectiveTempC, nx, y);
      if (Math.abs(curT - sideT) >= WATER_CONVECTION_DELTA_T_C) {
        hasThermalGradient = true;
        if (ctx.rand() < 0.35) {
          ctx.swapCells(x, y, nx, y);
          return 'CONVECTION';
        }
      }
    }
  }

  // Lateral expansion into adjacent EMPTY:
  // Active when thermally driven; heavily damped (1 tile, low chance) when isothermal.
  const maxStep = hasThermalGradient ? 2 : 1;
  const spreadChance = hasThermalGradient ? 0.65 : ISOTHERMAL_WATER_SPREAD_CHANCE;
  if (ctx.rand() < spreadChance) {
    for (const dx of [dir, -dir]) {
      for (let step = 1; step <= maxStep; step++) {
        const tx = x + dx * step;
        if (tx < 0 || tx >= width || ctx.isSolidBlocked(tx, y)) break;
        const ti = y * width + tx;
        if (cells[ti] === MAT_EMPTY) {
          ctx.swapCells(x, y, tx, y);
          return hasThermalGradient ? 'CONVECTION' : 'SPREAD';
        }
        if (cells[ti] !== MAT_WATER) break;
      }
    }
  }

  return 'NONE';
}
