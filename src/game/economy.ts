import { CostMap, MACHINE_DEFS, MachineType } from '../simulation/machines';
import { Material } from '../simulation/materials';

export type ResourceKey = 'SAND' | 'DIRT' | 'STONE';

export const RESOURCE_KEYS: ResourceKey[] = ['SAND', 'DIRT', 'STONE'];

export const RESOURCE_LABELS: Record<ResourceKey, string> = {
  SAND: 'Sand',
  DIRT: 'Dirt',
  STONE: 'Stone',
};

export class EconomyManager {
  inventory: Record<ResourceKey, number> = {
    SAND: 30,
    DIRT: 20,
    STONE: 24,
  };

  refundRemainder: Record<ResourceKey, number> = {
    SAND: 0,
    DIRT: 0,
    STONE: 0,
  };

  godMode = false;

  reset(): void {
    this.inventory = { SAND: 30, DIRT: 20, STONE: 24 };
    this.refundRemainder = { SAND: 0, DIRT: 0, STONE: 0 };
    this.godMode = false;
  }

  enableGodMode(): void {
    this.godMode = true;
    this.inventory = { SAND: 999999, DIRT: 999999, STONE: 999999 };
  }

  addScoopedMaterial(mat: Material): void {
    if (this.godMode) return;
    if (mat === Material.SAND || mat === Material.WET_SAND) this.inventory.SAND += 1;
    else if (mat === Material.DIRT) this.inventory.DIRT += 1;
    else if (mat === Material.STONE) this.inventory.STONE += 1;
  }

  getMissingMaterials(type: MachineType): CostMap {
    if (this.godMode) return {};
    const cost = MACHINE_DEFS[type].cost;
    const missing: CostMap = {};
    for (const [k, amt] of Object.entries(cost)) {
      const key = k as ResourceKey;
      const have = this.inventory[key] ?? 0;
      if (have < amt) missing[key] = amt - have;
    }
    return missing;
  }

  canAfford(type: MachineType): boolean {
    if (this.godMode) return true;
    return Object.keys(this.getMissingMaterials(type)).length === 0;
  }

  spendForMachine(type: MachineType): CostMap {
    const cost = MACHINE_DEFS[type].cost;
    if (this.godMode) return { ...cost };
    const paid: CostMap = {};
    for (const [k, amt] of Object.entries(cost)) {
      const key = k as ResourceKey;
      this.inventory[key] = Math.max(0, (this.inventory[key] ?? 0) - amt);
      paid[key] = amt;
    }
    return paid;
  }

  refund90(paidMaterials: CostMap): CostMap {
    const refunded: CostMap = {};
    if (this.godMode) return refunded;
    for (const [k, amt] of Object.entries(paidMaterials)) {
      const key = k as ResourceKey;
      if (!(key in this.inventory) || amt <= 0) continue;
      const exact = amt * 0.9 + this.refundRemainder[key];
      const whole = Math.floor(exact + 1e-9);
      this.refundRemainder[key] = exact - whole;
      if (whole > 0) {
        this.inventory[key] += whole;
        refunded[key] = whole;
      }
    }
    return refunded;
  }
}
