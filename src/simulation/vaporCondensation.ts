/**
 * Physically grounded outdoor vapor, visual-only mist, and solid-surface condensation.
 * - Eliminates mid-air instant rain from cold open-air steam.
 * - Vapor rises buoyantly, cools toward ambient, and dilutes/dissipates cleanly.
 * - Real liquid water condensation occurs ONLY on solid surfaces below dew point,
 *   capped per tick and strictly 1:1 mass-conserving.
 * - Zero per-frame allocations via pre-allocated Float32Array mist ring buffer.
 */

export const MAT_EMPTY_ID = 0;
export const MAT_WATER_ID = 3;
export const MAT_STEAM_ID = 11;

export const DEW_POINT_SURFACE_TEMP_C = 45;
export const MAX_SURFACE_CONDENSATIONS_PER_TICK = 24;
export const DEFAULT_VAPOR_INITIAL_LIFE = 180;
export const MAX_MIST_MOTES = 128;

export function sanitizeFinite(val: number, fallback: number): number {
  return Number.isFinite(val) ? val : fallback;
}

/**
 * Solid non-fluid/non-gas materials that act as condensation surfaces (walls, roofs,
 * overhangs, heat exchangers, stone, metals, concrete, ice, wood).
 */
export function isCondensableSolidMaterial(mat: number): boolean {
  return (
    mat === 8 || // STONE
    mat === 9 || // BEDROCK
    mat === 14 || // ICE
    mat === 19 || // WOOD_LOG
    mat === 20 || // LIMESTONE
    mat === 22 || // IRON_ORE
    mat === 23 || // COPPER_ORE
    mat === 25 || // LEAD_ORE
    mat === 26 || // QUARTZ_SILICON
    mat === 29 || // MOLTEN_METAL? No, skip molten
    mat === 1 || // DIRT
    mat === 2 || // SAND
    mat === 34 || // LOOSE_STONE
    mat === 35 || // CRUSHED_STONE
    mat === 36 // FINE_STONE
  );
}

export type SteamStepAction =
  | { action: 'despawn_top' }
  | { action: 'condense_surface'; nextMat: number }
  | { action: 'dissipate'; nextMat: number; spawnMistMote: boolean }
  | { action: 'rise_and_dilute'; nextTempC: number; nextLife: number };

export interface SteamEvalParams {
  y: number;
  cellTempC: number;
  airTempC: number;
  life: number;
  hasCoolSolidContact: boolean;
  contactSurfaceTempC: number;
  condensationsThisTick: number;
  maxCondensationsPerTick?: number;
  dewPointC?: number;
}

export function evaluateSteamCellState(params: SteamEvalParams): SteamStepAction {
  const y = sanitizeFinite(params.y, 0);
  if (y <= 2) {
    // Top of simulated sky/world bounds: vent/despawn cleanly without spawning water
    return { action: 'despawn_top' };
  }

  const cellTempC = Math.max(-273.15, Math.min(3000, sanitizeFinite(params.cellTempC, 100)));
  const airTempC = Math.max(-273.15, Math.min(3000, sanitizeFinite(params.airTempC, 15)));
  const life = Math.max(0, Math.min(255, Math.floor(sanitizeFinite(params.life, 0))));
  const surfaceTempC = Math.max(-273.15, Math.min(3000, sanitizeFinite(params.contactSurfaceTempC, airTempC)));
  const dewPointC = sanitizeFinite(params.dewPointC ?? DEW_POINT_SURFACE_TEMP_C, DEW_POINT_SURFACE_TEMP_C);
  const maxCond = Math.max(1, Math.floor(sanitizeFinite(params.maxCondensationsPerTick ?? MAX_SURFACE_CONDENSATIONS_PER_TICK, MAX_SURFACE_CONDENSATIONS_PER_TICK)));
  const condCount = Math.max(0, Math.floor(sanitizeFinite(params.condensationsThisTick, 0)));

  // 1. Surface condensation: ONLY when contacting a solid surface below dew point
  if (params.hasCoolSolidContact && surfaceTempC <= dewPointC && condCount < maxCond) {
    return { action: 'condense_surface', nextMat: MAT_WATER_ID };
  }

  // 2. Buoyant rise & ambient dilution (never condenses into bulk water in open air)
  const coolMix = airTempC < 40 ? 0.12 : 0.05;
  const nextTempC = cellTempC + (airTempC - cellTempC) * coolMix;
  // Cooler open air dilutes vapor concentration slightly faster
  const decay = airTempC < 15 ? 2 : 1;
  const nextLife = Math.max(0, life - decay);

  if (nextLife <= 0) {
    return {
      action: 'dissipate',
      nextMat: MAT_EMPTY_ID,
      spawnMistMote: airTempC < 20,
    };
  }

  return {
    action: 'rise_and_dilute',
    nextTempC,
    nextLife,
  };
}

/**
 * Pre-allocated visual-only mist particle buffer (zero per-frame allocations).
 */
export class MistMoteBuffer {
  readonly capacity: number;
  readonly x: Float32Array;
  readonly y: Float32Array;
  readonly vx: Float32Array;
  readonly vy: Float32Array;
  readonly life: Float32Array;
  readonly maxLife: Float32Array;
  private writeIdx = 0;

  constructor(capacity = MAX_MIST_MOTES) {
    this.capacity = Math.max(8, Math.floor(capacity));
    this.x = new Float32Array(this.capacity);
    this.y = new Float32Array(this.capacity);
    this.vx = new Float32Array(this.capacity);
    this.vy = new Float32Array(this.capacity);
    this.life = new Float32Array(this.capacity);
    this.maxLife = new Float32Array(this.capacity);
  }

  spawn(px: number, py: number, vx = 0, vy = -8, maxLifeSec = 1.4): void {
    if (!Number.isFinite(px) || !Number.isFinite(py)) return;
    const i = this.writeIdx;
    this.writeIdx = (this.writeIdx + 1) % this.capacity;
    this.x[i] = px;
    this.y[i] = py;
    this.vx[i] = Number.isFinite(vx) ? vx : 0;
    this.vy[i] = Number.isFinite(vy) ? vy : -8;
    const safeLife = Number.isFinite(maxLifeSec) && maxLifeSec > 0.05 ? maxLifeSec : 1.4;
    this.life[i] = safeLife;
    this.maxLife[i] = safeLife;
  }

  step(dt: number, windX = 0): void {
    if (!Number.isFinite(dt) || dt <= 0) return;
    const safeDt = Math.min(0.1, dt);
    const safeWind = Number.isFinite(windX) ? Math.max(-40, Math.min(40, windX)) : 0;
    for (let i = 0; i < this.capacity; i++) {
      const rem = this.life[i];
      if (rem <= 0) continue;
      this.x[i] += (this.vx[i] + safeWind) * safeDt;
      this.y[i] += this.vy[i] * safeDt;
      this.vy[i] *= 0.98;
      this.life[i] = Math.max(0, rem - safeDt);
    }
  }

  clear(): void {
    this.life.fill(0);
    this.writeIdx = 0;
  }

  getActiveCount(): number {
    let c = 0;
    for (let i = 0; i < this.capacity; i++) {
      if (this.life[i] > 0) c++;
    }
    return c;
  }
}
