import { PowerGrid } from '../simulation/powerSystem.ts';

export const BASE_REACH_TILES = 10.0;
export const DEFAULT_TILE_SIZE_PX = 4;

export function getReachCircleRadiusScreenPx(
  reachTiles: number,
  tileSize = DEFAULT_TILE_SIZE_PX,
  zoom = 1
): number {
  const safeReach = Number.isFinite(reachTiles) ? Math.max(0, reachTiles) : BASE_REACH_TILES;
  const safeTile = Number.isFinite(tileSize) && tileSize > 0 ? tileSize : DEFAULT_TILE_SIZE_PX;
  const safeZoom = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  return safeReach * safeTile * safeZoom;
}

export function getDistanceTiles(
  playerCenterX: number,
  playerCenterY: number,
  targetGridX: number,
  targetGridY: number,
  tileSize = DEFAULT_TILE_SIZE_PX
): number {
  const safeTile = Number.isFinite(tileSize) && tileSize > 0 ? tileSize : DEFAULT_TILE_SIZE_PX;
  const dx = (targetGridX + 0.5 - playerCenterX) / safeTile;
  const dy = (targetGridY + 0.5 - playerCenterY) / safeTile;
  const d = Math.hypot(dx, dy);
  return Number.isFinite(d) ? d : Infinity;
}

export function isWithinReachTiles(
  playerCenterX: number,
  playerCenterY: number,
  targetGridX: number,
  targetGridY: number,
  reachTiles = BASE_REACH_TILES,
  godMode = false,
  tileSize = DEFAULT_TILE_SIZE_PX
): boolean {
  if (godMode) return true;
  const safeReach = Number.isFinite(reachTiles) ? Math.max(0, reachTiles) : BASE_REACH_TILES;
  const dist = getDistanceTiles(playerCenterX, playerCenterY, targetGridX, targetGridY, tileSize);
  return Number.isFinite(dist) && dist <= safeReach;
}

export type EnergyUpgradeId =
  | 'flight_duration'
  | 'reach_expansion'
  | 'gather_cadence'
  | 'mobility_boost';

export interface EnergyUpgradeDef {
  id: EnergyUpgradeId;
  name: string;
  icon: string;
  description: string;
  maxLevel: number;
  costsJ: number[];
  prerequisites: EnergyUpgradeId[];
  formatStat: (level: number) => string;
}

export const REACH_TIERS = [10, 14, 18, 24];
export const FLIGHT_DURATION_TIERS_S = [1.5, 3.0, 5.0, 8.0, 12.0];

export const ENERGY_UPGRADE_DEFS: EnergyUpgradeDef[] = [
  {
    id: 'flight_duration',
    name: 'Extended Thrusters',
    icon: '🚀',
    description: 'Increases jetpack flight capacity and recharge rate.',
    maxLevel: 4,
    costsJ: [5_000, 15_000, 40_000, 100_000],
    prerequisites: [],
    formatStat: (lvl) => `${FLIGHT_DURATION_TIERS_S[Math.min(lvl, FLIGHT_DURATION_TIERS_S.length - 1)].toFixed(1)} s flight`,
  },
  {
    id: 'reach_expansion',
    name: 'Extended Reach',
    icon: '🦾',
    description: 'Expands build and gather reach radius in tiles.',
    maxLevel: 3,
    costsJ: [6_000, 20_000, 60_000],
    prerequisites: [],
    formatStat: (lvl) => `${REACH_TIERS[Math.min(lvl, REACH_TIERS.length - 1)]} tiles`,
  },
  {
    id: 'gather_cadence',
    name: 'Servo Accelerators',
    icon: '⚡',
    description: 'Increases mining and gathering speed.',
    maxLevel: 3,
    costsJ: [8_000, 25_000, 75_000],
    prerequisites: ['reach_expansion'],
    formatStat: (lvl) => `${Math.round((1 + lvl * 0.25) * 100)}% speed`,
  },
  {
    id: 'mobility_boost',
    name: 'Exo-Servos',
    icon: '🦿',
    description: 'Boosts ground movement speed and jump impulse.',
    maxLevel: 3,
    costsJ: [8_000, 25_000, 75_000],
    prerequisites: ['flight_duration'],
    formatStat: (lvl) => `${Math.round((1 + lvl * 0.18) * 100)}% mobility`,
  },
];

export interface EnergyUpgradesSaveState {
  levels: Record<string, number>;
}

export class EnergyUpgradeSystem {
  private levels = new Map<EnergyUpgradeId, number>();

  constructor() {
    this.reset();
  }

  reset(): void {
    this.levels.clear();
    for (const def of ENERGY_UPGRADE_DEFS) {
      this.levels.set(def.id, 0);
    }
  }

  getLevel(id: EnergyUpgradeId): number {
    return this.levels.get(id) ?? 0;
  }

  hasMetPrerequisites(id: EnergyUpgradeId): boolean {
    const def = ENERGY_UPGRADE_DEFS.find((d) => d.id === id);
    if (!def) return false;
    for (const pre of def.prerequisites) {
      if (this.getLevel(pre) < 1) return false;
    }
    return true;
  }

  getNextCostJ(id: EnergyUpgradeId): number | null {
    const def = ENERGY_UPGRADE_DEFS.find((d) => d.id === id);
    if (!def) return null;
    const lvl = this.getLevel(id);
    if (lvl >= def.maxLevel) return null;
    const cost = def.costsJ[lvl];
    return Number.isFinite(cost) && cost > 0 ? cost : null;
  }

  canPurchase(id: EnergyUpgradeId, grid: PowerGrid): boolean {
    const costJ = this.getNextCostJ(id);
    if (costJ === null) return false;
    if (!this.hasMetPrerequisites(id)) return false;
    return grid.getAvailableEnergyJ() + 1e-9 >= costJ;
  }

  purchase(id: EnergyUpgradeId, grid: PowerGrid): boolean {
    if (!this.canPurchase(id, grid)) return false;
    const costJ = this.getNextCostJ(id)!;
    if (!grid.consumeEnergyJ(costJ)) return false;
    this.levels.set(id, this.getLevel(id) + 1);
    return true;
  }

  getReachTiles(): number {
    const lvl = Math.max(0, Math.min(REACH_TIERS.length - 1, this.getLevel('reach_expansion')));
    return REACH_TIERS[lvl];
  }

  getFlightDurationS(): number {
    const lvl = Math.max(0, Math.min(FLIGHT_DURATION_TIERS_S.length - 1, this.getLevel('flight_duration')));
    return FLIGHT_DURATION_TIERS_S[lvl];
  }

  getFlightRechargeMultiplier(): number {
    return 1 + this.getLevel('flight_duration') * 0.25;
  }

  getGatherSpeedMultiplier(): number {
    return 1 + this.getLevel('gather_cadence') * 0.25;
  }

  getMoveSpeedMultiplier(): number {
    return 1 + this.getLevel('mobility_boost') * 0.18;
  }

  toJSON(): EnergyUpgradesSaveState {
    const obj: Record<string, number> = {};
    for (const def of ENERGY_UPGRADE_DEFS) {
      obj[def.id] = this.getLevel(def.id);
    }
    return { levels: obj };
  }

  fromJSON(data?: EnergyUpgradesSaveState | null): void {
    this.reset();
    if (!data || typeof data.levels !== 'object' || data.levels === null) return;
    for (const def of ENERGY_UPGRADE_DEFS) {
      const raw = data.levels[def.id];
      if (Number.isFinite(raw)) {
        const clamped = Math.max(0, Math.min(def.maxLevel, Math.floor(raw)));
        this.levels.set(def.id, clamped);
      }
    }
    // Validate prerequisites on load
    for (const def of ENERGY_UPGRADE_DEFS) {
      if (this.getLevel(def.id) > 0 && !this.hasMetPrerequisites(def.id)) {
        this.levels.set(def.id, 0);
      }
    }
  }
}
