import { InventorySystem, ALL_REGISTERED_ITEMS } from './inventory.ts';

export type CostMap = Record<string, number>;

export interface EconomyLike {
  godMode: boolean;
  canAfford(type: number): boolean;
  spendForMachine(type: number): CostMap;
}

export interface MachinePlacementGrid {
  tilesW: number;
  tilesH: number;
  isTileOccupied(tx: number, ty: number): boolean;
  placeMachine(tx: number, ty: number, paid: CostMap): boolean;
}

export function findItemIdForTool(toolId: string): string | null {
  const item = ALL_REGISTERED_ITEMS.find((it) => it.toolId === toolId);
  return item ? item.itemId : null;
}

export interface PlaceMachineResult {
  placed: boolean;
  consumedFromBag: boolean;
  paid: CostMap;
}

export function tryPlaceMachineFromBagOrEconomy(params: {
  tx: number;
  ty: number;
  w: number;
  h: number;
  toolId: string;
  machineType: number;
  bag: InventorySystem;
  economy: EconomyLike;
  grid: MachinePlacementGrid;
}): PlaceMachineResult {
  const { tx, ty, w, h, toolId, machineType, bag, economy, grid } = params;
  if (!Number.isInteger(tx) || !Number.isInteger(ty) || !Number.isInteger(w) || !Number.isInteger(h)) {
    return { placed: false, consumedFromBag: false, paid: {} };
  }
  if (w <= 0 || h <= 0 || tx < 0 || ty < 0 || tx + w > grid.tilesW || ty + h > grid.tilesH) {
    return { placed: false, consumedFromBag: false, paid: {} };
  }

  for (let dy = 0; dy < h; dy++) {
    for (let dx = 0; dx < w; dx++) {
      if (grid.isTileOccupied(tx + dx, ty + dy)) {
        return { placed: false, consumedFromBag: false, paid: {} };
      }
    }
  }

  const god = economy.godMode;
  const itemId = findItemIdForTool(toolId);
  const rawCount = itemId ? bag.getCount(itemId) : 0;
  const bagCount = Number.isFinite(rawCount) ? Math.floor(rawCount) : 0;

  if (god) {
    const ok = grid.placeMachine(tx, ty, {});
    return { placed: ok, consumedFromBag: false, paid: {} };
  }

  // Strictly enforce inventory count >= 1 for all registered bag items
  if (itemId !== null) {
    if (bagCount < 1) {
      return { placed: false, consumedFromBag: false, paid: {} };
    }
    if (!bag.consumeItem(itemId, 1)) {
      return { placed: false, consumedFromBag: false, paid: {} };
    }
    const ok = grid.placeMachine(tx, ty, {});
    if (!ok) {
      const meta = ALL_REGISTERED_ITEMS.find((it) => it.itemId === itemId);
      if (meta) {
        bag.addItem({ ...meta, stackCount: 1 });
      }
      return { placed: false, consumedFromBag: false, paid: {} };
    }
    return { placed: true, consumedFromBag: true, paid: {} };
  }

  if (economy.canAfford(machineType)) {
    const paid = economy.spendForMachine(machineType);
    const ok = grid.placeMachine(tx, ty, paid);
    return { placed: ok, consumedFromBag: false, paid };
  }

  return { placed: false, consumedFromBag: false, paid: {} };
}

/**
 * Atomic consume-before-place guard for granular/block items (gold_dust, dirt, sand, wood_block, etc.).
 * Returns true if placement is authorized (and 1 unit was consumed when not in godMode).
 */
export function tryConsumeForPlacement(
  bag: InventorySystem,
  itemId: string | null | undefined,
  godMode: boolean
): boolean {
  if (godMode) return true;
  if (!itemId) return false;
  const count = bag.getCount(itemId);
  if (!Number.isFinite(count) || count < 1) return false;
  return bag.consumeItem(itemId, 1);
}

/**
 * Maps numeric MachineType IDs (from simulation/machines.ts) to registered InventoryItem IDs.
 * Keeps machinePlacement.ts free of const-enum cross-file imports for Node strip-types tests.
 */
export const MACHINE_TYPE_TO_ITEM_ID: Record<number, string> = {
  1: 'CONVEYOR',
  5: 'FILTER',
  6: 'PUMP',
  7: 'PIPE',
  9: 'BURNER',
  12: 'SEAL_WALL',
  13: 'BLOWER',
  15: 'VALVE',
  16: 'AIRLOCK',
  18: 'WIND_TURBINE',
  19: 'ELECTRIC_HEATER',
  20: 'STEAM_TURBINE',
  21: 'PURIFICATION_PYLON',
  22: 'AIR_CANNON',
  23: 'LASER_TURRET',
  24: 'insulation_block',
  25: 'steel_block',
  26: 'copper_block',
  27: 'super_insulation_block',
  28: 'hand_crank',
  29: 'waterwheel',
  31: 'copper_wire',
  32: 'insulated_tank',
  33: 'one_way_valve',
  34: 'gold_basin',
  35: 'gold_shop',
  36: 'sluice_box',
  37: 'rock_crusher',
  38: 'electrolysis_cell',
  39: 'stone_mill',
  40: 'grinder',
};

export function findItemMetaForMachine(machineType: number) {
  const itemId = MACHINE_TYPE_TO_ITEM_ID[machineType];
  if (!itemId) return null;
  return ALL_REGISTERED_ITEMS.find((it) => it.itemId === itemId) ?? null;
}

export interface EconomyRefundLike {
  refund90(paid: CostMap): CostMap;
}

export interface MachinePickupResult {
  addedItem: boolean;
  itemId: string | null;
  itemName: string | null;
  refundedEconomy: CostMap;
}

/**
 * Returns a demolished/harvested craftable machine or block back into the 10x3 inventory.
 * Never returns indestructible RESEARCH_SINK (30).
 */
export function pickupRemovedMachineIntoBag(
  machineType: number,
  paidMaterials: CostMap,
  bag: InventorySystem,
  economy?: EconomyRefundLike
): MachinePickupResult {
  if (machineType === 30) {
    return { addedItem: false, itemId: null, itemName: null, refundedEconomy: {} };
  }

  let addedItem = false;
  let itemId: string | null = null;
  let itemName: string | null = null;

  const meta = findItemMetaForMachine(machineType);
  if (meta) {
    const remaining = bag.addItem({
      ...meta,
      stackCount: 1,
    });
    if (remaining < 1) {
      addedItem = true;
      itemId = meta.itemId;
      itemName = meta.name;
    }
  }

  const hasPaid = paidMaterials && Object.values(paidMaterials).some((v) => Number.isFinite(v) && v > 0);
  const refundedEconomy = hasPaid && economy ? economy.refund90(paidMaterials) : {};

  return { addedItem, itemId, itemName, refundedEconomy };
}

