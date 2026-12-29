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
