export type GoldUpgradeId = 'mining_tier' | 'panning_efficiency' | 'magnet_reach';

export interface GoldUpgradeDef {
  id: GoldUpgradeId;
  name: string;
  icon: string;
  description: string;
  maxLevel: number;
  baseCostGold: number;
  costStepGold: number;
  formatStat: (level: number) => string;
}

export const GOLD_UPGRADE_DEFS: GoldUpgradeDef[] = [
  {
    id: 'mining_tier',
    name: 'Mining Power',
    icon: '⛏',
    description: 'Replaces pickaxes: boosts bare-handed gather speed and stone/ore yield.',
    maxLevel: 5,
    baseCostGold: 8,
    costStepGold: 10,
    formatStat: (lvl) => `${(1 + lvl * 0.5).toFixed(1)}× speed • +${lvl} yield`,
  },
  {
    id: 'panning_efficiency',
    name: 'Gold Panning Yield',
    icon: '🪙',
    description: 'Increases Gold Dust extraction when washing Dirt and Sand with Water.',
    maxLevel: 5,
    baseCostGold: 10,
    costStepGold: 12,
    formatStat: (lvl) => `${Math.round((1 + lvl * 0.35) * 100)}% yield`,
  },
  {
    id: 'magnet_reach',
    name: 'Collection Radius',
    icon: '🧲',
    description: 'Expands gold & resource pickup radius around your gather cursor.',
    maxLevel: 3,
    baseCostGold: 12,
    costStepGold: 15,
    formatStat: (lvl) => `+${lvl} tile${lvl === 1 ? '' : 's'}`,
  },
];

export interface GoldShopSaveState {
  levels: Record<GoldUpgradeId, number>;
}

export interface BasinLike {
  storedGold?: number;
  maxGold?: number;
  anchorDx?: number;
  anchorDy?: number;
}

export function sanitizeGold(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.floor(value);
}

export function getBasinGoldTotal(basins: BasinLike[]): number {
  let total = 0;
  for (const b of basins) {
    if ((b.anchorDx ?? 0) !== 0 || (b.anchorDy ?? 0) !== 0) continue;
    total += sanitizeGold(b.storedGold ?? 0);
  }
  return total;
}

export function depositToBasin(basin: BasinLike, amount: number, defaultCapacity = 500): number {
  const add = sanitizeGold(amount);
  if (add <= 0) return 0;
  const cap = Number.isFinite(basin.maxGold) && basin.maxGold! > 0 ? Math.floor(basin.maxGold!) : defaultCapacity;
  const cur = sanitizeGold(basin.storedGold ?? 0);
  const room = Math.max(0, cap - cur);
  const accepted = Math.min(add, room);
  basin.storedGold = cur + accepted;
  basin.maxGold = cap;
  return accepted;
}

export function deductFromBasins(basins: BasinLike[], amount: number): boolean {
  const cost = sanitizeGold(amount);
  if (cost <= 0) return true;
  if (getBasinGoldTotal(basins) < cost) return false;

  let remaining = cost;
  for (const b of basins) {
    if ((b.anchorDx ?? 0) !== 0 || (b.anchorDy ?? 0) !== 0) continue;
    const cur = sanitizeGold(b.storedGold ?? 0);
    if (cur <= 0) continue;
    const take = Math.min(cur, remaining);
    b.storedGold = cur - take;
    remaining -= take;
    if (remaining <= 0) break;
  }
  return remaining === 0;
}

export class GoldShopSystem {
  readonly levels: Record<GoldUpgradeId, number> = {
    mining_tier: 0,
    panning_efficiency: 0,
    magnet_reach: 0,
  };

  getLevel(id: GoldUpgradeId): number {
    return this.levels[id] ?? 0;
  }

  getNextCostGold(id: GoldUpgradeId): number {
    const def = GOLD_UPGRADE_DEFS.find((d) => d.id === id);
    if (!def) return Number.MAX_SAFE_INTEGER;
    const lvl = this.getLevel(id);
    if (lvl >= def.maxLevel) return Number.MAX_SAFE_INTEGER;
    return def.baseCostGold + lvl * def.costStepGold;
  }

  canPurchase(id: GoldUpgradeId, basins: BasinLike[]): boolean {
    const def = GOLD_UPGRADE_DEFS.find((d) => d.id === id);
    if (!def) return false;
    const lvl = this.getLevel(id);
    if (lvl >= def.maxLevel) return false;
    const cost = this.getNextCostGold(id);
    return getBasinGoldTotal(basins) >= cost;
  }

  purchase(id: GoldUpgradeId, basins: BasinLike[]): boolean {
    if (!this.canPurchase(id, basins)) return false;
    const cost = this.getNextCostGold(id);
    if (!deductFromBasins(basins, cost)) return false;
    this.levels[id] = this.getLevel(id) + 1;
    return true;
  }

  getMiningSpeedMultiplier(): number {
    return 1 + this.getLevel('mining_tier') * 0.5;
  }

  getMiningYieldBonus(): number {
    return this.getLevel('mining_tier');
  }

  getPanningYieldMultiplier(): number {
    return 1 + this.getLevel('panning_efficiency') * 0.35;
  }

  getPickupRadiusBonus(): number {
    return this.getLevel('magnet_reach');
  }

  reset(): void {
    this.levels.mining_tier = 0;
    this.levels.panning_efficiency = 0;
    this.levels.magnet_reach = 0;
  }

  toJSON(): GoldShopSaveState {
    return {
      levels: { ...this.levels },
    };
  }

  fromJSON(data?: Partial<GoldShopSaveState>): void {
    this.reset();
    if (!data?.levels) return;
    for (const def of GOLD_UPGRADE_DEFS) {
      const raw = data.levels[def.id];
      const safe = Number.isFinite(raw) ? Math.max(0, Math.min(def.maxLevel, Math.floor(raw))) : 0;
      this.levels[def.id] = safe;
    }
  }
}
