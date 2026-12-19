import { type InventoryItem, InventorySystem } from './inventory.ts';
import { ResearchSystem } from './research.ts';

export interface HouseGridQuery {
  width: number;
  height: number;
  isSolid(tx: number, ty: number): boolean;
  isDoor(tx: number, ty: number): boolean;
  isLightOrHeat(tx: number, ty: number): boolean;
  isFurniture?(tx: number, ty: number): boolean;
}

export interface HouseValidationResult {
  valid: boolean;
  area: number;
  doors: number;
  hasLightOrHeat: boolean;
  hasFurniture: boolean;
  reason: string;
  anchorTx: number;
  anchorTy: number;
}

export interface MerchantOffer {
  itemId: string;
  name: string;
  icon: string;
  priceGold: number;
  category: InventoryItem['category'];
  toolId?: string;
  uValue?: number;
}

export interface MerchantBuyback {
  itemId: string;
  name: string;
  priceGold: number;
}

export interface NpcVillager {
  id: string;
  name: string;
  role: string;
  icon: string;
  houseId: string | null;
  forSale: MerchantOffer[];
  buys: MerchantBuyback[];
}

export interface HouseRecord {
  id: string;
  anchorTx: number;
  anchorTy: number;
  valid: boolean;
  assignedNpcId: string | null;
  reason: string;
}

export const STARTER_MERCHANTS: Omit<NpcVillager, 'houseId'>[] = [
  {
    id: 'miner_mason',
    name: 'Garrick',
    role: 'Miner / Mason',
    icon: '⛏',
    forSale: [
      { itemId: 'limestone', name: 'Limestone', icon: '⬜', priceGold: 2, category: 'resource' },
      { itemId: 'sand_gravel', name: 'Sand/Gravel', icon: '▒', priceGold: 2, category: 'resource' },
      { itemId: 'iron_ore', name: 'Iron Ore', icon: '⛓', priceGold: 5, category: 'resource' },
      { itemId: 'copper_ore', name: 'Copper Ore', icon: '🟠', priceGold: 5, category: 'resource' },
      { itemId: 'COAL', name: 'Coal', icon: '◆', priceGold: 4, category: 'resource', toolId: 'COAL_BLOCK' },
    ],
    buys: [
      { itemId: 'stone', name: 'Stone', priceGold: 1 },
      { itemId: 'wood_log', name: 'Wood Log', priceGold: 1 },
    ],
  },
  {
    id: 'artisan',
    name: 'Lyra',
    role: 'Thermodynamics Artisan',
    icon: '🔧',
    forSale: [
      { itemId: 'insulation_block', name: 'Insulation', icon: '🧱', priceGold: 12, category: 'block', toolId: 'INSULATION_BLOCK', uValue: 0.2 },
      { itemId: 'VALVE', name: 'Valve', icon: '⋈', priceGold: 15, category: 'pipe', toolId: 'VALVE' },
      { itemId: 'DUCT', name: 'Duct', icon: '═', priceGold: 6, category: 'pipe', toolId: 'DUCT' },
      { itemId: 'quartz_silicon', name: 'Quartz/Silicon', icon: '💎', priceGold: 8, category: 'resource' },
      { itemId: 'lead_ore', name: 'Lead Ore', icon: '⬛', priceGold: 10, category: 'resource' },
    ],
    buys: [
      { itemId: 'wood_log', name: 'Wood Log', priceGold: 2 },
      { itemId: 'sulfur', name: 'Sulfur', priceGold: 4 },
    ],
  },
  {
    id: 'quartermaster',
    name: 'Bram',
    role: 'Quartermaster',
    icon: '📦',
    forSale: [
      { itemId: 'wood_log', name: 'Wood Log', icon: '🪵', priceGold: 3, category: 'resource' },
      { itemId: 'water', name: 'Water', icon: '🪣', priceGold: 2, category: 'resource' },
      { itemId: 'concrete', name: 'Concrete Batch', icon: '🧱', priceGold: 6, category: 'block', toolId: 'SEAL_WALL', uValue: 2.15 },
      { itemId: 'steel_block', name: 'Steel Block', icon: '▣', priceGold: 14, category: 'block', toolId: 'STEEL_BLOCK', uValue: 5.56 },
      { itemId: 'copper_block', name: 'Copper Block', icon: '🟧', priceGold: 14, category: 'block', toolId: 'COPPER_BLOCK', uValue: 5.84 },
    ],
    buys: [
      { itemId: 'iron_ore', name: 'Iron Ore', priceGold: 4 },
      { itemId: 'copper_ore', name: 'Copper Ore', priceGold: 4 },
      { itemId: 'COAL', name: 'Coal', priceGold: 3 },
      { itemId: 'URANIUM', name: 'Uranium', priceGold: 25 },
    ],
  },
];

export function validateHouseRoom(
  query: HouseGridQuery,
  startTx: number,
  startTy: number,
  minArea = 6,
  maxArea = 400
): HouseValidationResult {
  const sx = Math.floor(startTx);
  const sy = Math.floor(startTy);
  if (sx <= 0 || sx >= query.width - 1 || sy <= 0 || sy >= query.height - 1) {
    return {
      valid: false,
      area: 0,
      doors: 0,
      hasLightOrHeat: false,
      hasFurniture: false,
      reason: 'Start tile out of bounds',
      anchorTx: sx,
      anchorTy: sy,
    };
  }
  if (query.isSolid(sx, sy) || query.isDoor(sx, sy)) {
    return {
      valid: false,
      area: 0,
      doors: 0,
      hasLightOrHeat: false,
      hasFurniture: false,
      reason: 'Anchor tile must be inside open room space',
      anchorTx: sx,
      anchorTy: sy,
    };
  }

  const visited = new Set<number>();
  const doorKeys = new Set<number>();
  const queue: number[] = [sy * query.width + sx];
  visited.add(queue[0]);

  let hasLightOrHeat = false;
  let hasFurniture = !query.isFurniture; // Default true when grid query has no furniture layer
  let enclosed = true;

  for (let head = 0; head < queue.length; head++) {
    const idx = queue[head];
    const tx = idx % query.width;
    const ty = Math.floor(idx / query.width);

    if (query.isLightOrHeat(tx, ty)) hasLightOrHeat = true;
    if (query.isFurniture?.(tx, ty)) hasFurniture = true;

    if (visited.size > maxArea) {
      enclosed = false;
      break;
    }

    const neighbors = [
      [tx - 1, ty],
      [tx + 1, ty],
      [tx, ty - 1],
      [tx, ty + 1],
    ];
    for (const [nx, ny] of neighbors) {
      if (nx < 0 || nx >= query.width || ny < 0 || ny >= query.height) {
        enclosed = false;
        break;
      }
      const nIdx = ny * query.width + nx;
      if (query.isDoor(nx, ny)) {
        doorKeys.add(nIdx);
        continue;
      }
      if (query.isSolid(nx, ny)) continue;
      if (nx === 0 || nx === query.width - 1 || ny === 0 || ny === query.height - 1) {
        enclosed = false;
        break;
      }
      if (!visited.has(nIdx)) {
        visited.add(nIdx);
        queue.push(nIdx);
      }
    }
    if (!enclosed) break;
  }

  const area = visited.size;
  const doors = doorKeys.size;

  if (!enclosed) {
    return { valid: false, area, doors, hasLightOrHeat, hasFurniture, reason: 'Room is not enclosed', anchorTx: sx, anchorTy: sy };
  }
  if (area < minArea) {
    return { valid: false, area, doors, hasLightOrHeat, hasFurniture, reason: `Room too small (${area}/${minArea})`, anchorTx: sx, anchorTy: sy };
  }
  if (doors < 1) {
    return { valid: false, area, doors, hasLightOrHeat, hasFurniture, reason: 'Needs at least 1 door or airlock', anchorTx: sx, anchorTy: sy };
  }
  if (!hasLightOrHeat) {
    return { valid: false, area, doors, hasLightOrHeat, hasFurniture, reason: 'Needs a light or heat source', anchorTx: sx, anchorTy: sy };
  }
  if (!hasFurniture) {
    return { valid: false, area, doors, hasLightOrHeat, hasFurniture, reason: 'Needs basic furniture/workbench', anchorTx: sx, anchorTy: sy };
  }

  return {
    valid: true,
    area,
    doors,
    hasLightOrHeat,
    hasFurniture,
    reason: 'Valid housing',
    anchorTx: sx,
    anchorTy: sy,
  };
}

export class HousingManager {
  houses: HouseRecord[] = [];
  npcs: NpcVillager[] = STARTER_MERCHANTS.map((m) => ({ ...m, houseId: null }));

  reset(): void {
    this.houses = [];
    this.npcs = STARTER_MERCHANTS.map((m) => ({ ...m, houseId: null }));
  }

  tryAssignHouse(
    query: HouseGridQuery,
    startTx: number,
    startTy: number,
    research?: ResearchSystem,
    godMode = false
  ): { assigned: boolean; npc: NpcVillager | null; validation: HouseValidationResult } {
    const validation = validateHouseRoom(query, startTx, startTy);
    if (!godMode && research && !research.isUnlocked('housing_trade')) {
      return {
        assigned: false,
        npc: null,
        validation: { ...validation, valid: false, reason: 'Requires Housing & Trade research' },
      };
    }
    if (!validation.valid) {
      return { assigned: false, npc: null, validation };
    }

    const availableNpc = this.npcs.find((n) => n.houseId === null);
    if (!availableNpc) {
      return {
        assigned: false,
        npc: null,
        validation: { ...validation, reason: 'All starter NPCs already have homes' },
      };
    }

    const houseId = `house_${this.houses.length + 1}`;
    this.houses.push({
      id: houseId,
      anchorTx: validation.anchorTx,
      anchorTy: validation.anchorTy,
      valid: true,
      assignedNpcId: availableNpc.id,
      reason: 'Valid housing',
    });
    availableNpc.houseId = houseId;
    return { assigned: true, npc: availableNpc, validation };
  }

  revalidateAll(query: HouseGridQuery): void {
    for (const h of this.houses) {
      const res = validateHouseRoom(query, h.anchorTx, h.anchorTy);
      h.valid = res.valid;
      h.reason = res.reason;
      if (!res.valid && h.assignedNpcId) {
        const npc = this.npcs.find((n) => n.id === h.assignedNpcId);
        if (npc) npc.houseId = null;
        h.assignedNpcId = null;
      }
    }
  }

  buyFromMerchant(
    npcId: string,
    itemId: string,
    qty: number,
    currentGold: number,
    inventory: InventorySystem
  ): { success: boolean; newGold: number; reason?: string } {
    const count = Math.floor(qty);
    if (!Number.isFinite(count) || count <= 0) return { success: false, newGold: currentGold, reason: 'Invalid quantity' };
    const npc = this.npcs.find((n) => n.id === npcId);
    if (!npc || !npc.houseId) return { success: false, newGold: currentGold, reason: 'Merchant has no valid house' };
    const offer = npc.forSale.find((o) => o.itemId === itemId);
    if (!offer) return { success: false, newGold: currentGold, reason: 'Item not sold here' };
    const totalCost = offer.priceGold * count;
    if (currentGold < totalCost) return { success: false, newGold: currentGold, reason: 'Not enough Gold' };

    const leftover = inventory.addItem({
      itemId: offer.itemId,
      name: offer.name,
      icon: offer.icon,
      stackCount: count,
      maxStack: 999,
      category: offer.category,
      toolId: offer.toolId,
      uValue: offer.uValue,
    });
    const added = count - leftover;
    if (added <= 0) return { success: false, newGold: currentGold, reason: 'Inventory full' };
    return { success: true, newGold: Math.max(0, currentGold - offer.priceGold * added) };
  }

  sellToMerchant(
    npcId: string,
    itemId: string,
    qty: number,
    currentGold: number,
    inventory: InventorySystem
  ): { success: boolean; newGold: number; reason?: string } {
    const count = Math.floor(qty);
    if (!Number.isFinite(count) || count <= 0) return { success: false, newGold: currentGold, reason: 'Invalid quantity' };
    const npc = this.npcs.find((n) => n.id === npcId);
    if (!npc || !npc.houseId) return { success: false, newGold: currentGold, reason: 'Merchant has no valid house' };
    const buyOffer = npc.buys.find((b) => b.itemId === itemId);
    if (!buyOffer) return { success: false, newGold: currentGold, reason: 'Merchant does not buy this' };
    if (!inventory.consumeItem(itemId, count)) {
      return { success: false, newGold: currentGold, reason: 'Not enough items' };
    }
    return { success: true, newGold: currentGold + buyOffer.priceGold * count };
  }
}
