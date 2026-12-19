export type ItemCategory = 'block' | 'pipe' | 'machine' | 'tool' | 'resource' | 'god';

export interface InventoryItem {
  itemId: string;
  name: string;
  icon: string;
  stackCount: number;
  maxStack: number;
  category: ItemCategory;
  /** Optional linked ToolId in GameState */
  toolId?: string;
  uValue?: number;
}

export const HOTBAR_SIZE = 10;
export const BAG_ROWS = 7;
export const BAG_COLS = 10;
export const BAG_SIZE = BAG_ROWS * BAG_COLS; // 70 bag slots
export const TOTAL_SLOTS = HOTBAR_SIZE + BAG_SIZE; // 80 slots total (10x8 Terraria-style)

export function cloneItem(item: InventoryItem): InventoryItem {
  return { ...item };
}

export class InventorySystem {
  /** Slots 0..9 = Persistent 10-slot Hotbar; Slots 10..29 = 2x10 Compact Bag */
  readonly slots: (InventoryItem | null)[] = new Array(TOTAL_SLOTS).fill(null);
  activeHotbarIndex = 0; // 0..9
  inventoryOpen = false;
  heldItem: InventoryItem | null = null;

  getActiveHotbarItem(): InventoryItem | null {
    return this.slots[this.activeHotbarIndex] ?? null;
  }

  selectHotbarSlot(index: number): number {
    if (!Number.isFinite(index)) return this.activeHotbarIndex;
    const clamped = Math.max(0, Math.min(HOTBAR_SIZE - 1, Math.floor(index)));
    this.activeHotbarIndex = clamped;
    return this.activeHotbarIndex;
  }

  /** Key '1'..'9' -> 0..8, '0' -> 9 */
  selectByNumberKey(key: string): number | null {
    if (key >= '1' && key <= '9') {
      return this.selectHotbarSlot(Number(key) - 1);
    }
    if (key === '0') {
      return this.selectHotbarSlot(9);
    }
    return null;
  }

  cycleHotbarSlot(delta: number): number {
    const step = delta >= 0 ? 1 : -1;
    this.activeHotbarIndex = (this.activeHotbarIndex + step + HOTBAR_SIZE) % HOTBAR_SIZE;
    return this.activeHotbarIndex;
  }

  toggleInventory(force?: boolean): boolean {
    this.inventoryOpen = force !== undefined ? force : !this.inventoryOpen;
    return this.inventoryOpen;
  }

  /**
   * Adds an item stack into the inventory (bag or hotbar), stacking into matching
   * items up to maxStack first, then placing into empty slots.
   * Returns leftover count that could not fit (0 if all added).
   */
  addItem(item: InventoryItem): number {
    if (!item || item.stackCount <= 0) return 0;
    const maxStack = Math.max(1, item.maxStack);
    let remaining = Math.floor(item.stackCount);

    // 1. Fill existing matching stacks
    for (let i = 0; i < TOTAL_SLOTS && remaining > 0; i++) {
      const slot = this.slots[i];
      if (slot && slot.itemId === item.itemId && slot.stackCount < slot.maxStack) {
        const space = slot.maxStack - slot.stackCount;
        const add = Math.min(space, remaining);
        slot.stackCount += add;
        remaining -= add;
      }
    }

    // 2. Place into empty slots
    for (let i = 0; i < TOTAL_SLOTS && remaining > 0; i++) {
      if (!this.slots[i]) {
        const add = Math.min(maxStack, remaining);
        this.slots[i] = { ...item, maxStack, stackCount: add };
        remaining -= add;
      }
    }

    return remaining;
  }

  /**
   * Direct drag-and-drop between two slots:
   * - Stacks identical items up to maxStack (leaving remainder in fromIdx)
   * - Otherwise swaps the two slots cleanly.
   */
  moveOrSwapSlot(fromIdx: number, toIdx: number): void {
    if (
      fromIdx < 0 ||
      fromIdx >= TOTAL_SLOTS ||
      toIdx < 0 ||
      toIdx >= TOTAL_SLOTS ||
      fromIdx === toIdx
    ) {
      return;
    }

    const from = this.slots[fromIdx];
    const to = this.slots[toIdx];
    if (!from) return;

    if (to && to.itemId === from.itemId && to.stackCount < to.maxStack) {
      const space = to.maxStack - to.stackCount;
      const moved = Math.min(space, from.stackCount);
      to.stackCount += moved;
      from.stackCount -= moved;
      if (from.stackCount <= 0) {
        this.slots[fromIdx] = null;
      }
      return;
    }

    this.slots[toIdx] = from;
    this.slots[fromIdx] = to;
  }

  /**
   * Left-click slot interaction with cursor-held item (Terraria-style):
   * - If cursor empty: pick up slot
   * - If cursor has item and slot empty: drop all
   * - If same itemId: stack up to maxStack
   * - If different itemId: swap
   */
  leftClickSlot(idx: number): void {
    if (idx < 0 || idx >= TOTAL_SLOTS) return;
    const slot = this.slots[idx];

    if (!this.heldItem) {
      if (slot) {
        this.heldItem = slot;
        this.slots[idx] = null;
      }
      return;
    }

    if (!slot) {
      this.slots[idx] = this.heldItem;
      this.heldItem = null;
      return;
    }

    if (slot.itemId === this.heldItem.itemId && slot.stackCount < slot.maxStack) {
      const space = slot.maxStack - slot.stackCount;
      const moved = Math.min(space, this.heldItem.stackCount);
      slot.stackCount += moved;
      this.heldItem.stackCount -= moved;
      if (this.heldItem.stackCount <= 0) {
        this.heldItem = null;
      }
      return;
    }

    this.slots[idx] = this.heldItem;
    this.heldItem = slot;
  }

  /**
   * Right-click slot interaction:
   * - If cursor empty and slot has stack > 1: split half onto cursor (ceil)
   * - If cursor has item and slot empty or matching: place 1 item into slot
   */
  rightClickSlot(idx: number): void {
    if (idx < 0 || idx >= TOTAL_SLOTS) return;
    const slot = this.slots[idx];

    if (!this.heldItem) {
      if (!slot) return;
      if (slot.stackCount <= 1) {
        this.heldItem = slot;
        this.slots[idx] = null;
      } else {
        const take = Math.ceil(slot.stackCount / 2);
        slot.stackCount -= take;
        this.heldItem = { ...slot, stackCount: take };
      }
      return;
    }

    if (!slot) {
      this.slots[idx] = { ...this.heldItem, stackCount: 1 };
      this.heldItem.stackCount -= 1;
      if (this.heldItem.stackCount <= 0) this.heldItem = null;
      return;
    }

    if (slot.itemId === this.heldItem.itemId && slot.stackCount < slot.maxStack) {
      slot.stackCount += 1;
      this.heldItem.stackCount -= 1;
      if (this.heldItem.stackCount <= 0) this.heldItem = null;
    }
  }

  toJSON(): { activeHotbarIndex: number; slots: (InventoryItem | null)[] } {
    return {
      activeHotbarIndex: this.activeHotbarIndex,
      slots: this.slots.map((s) => (s ? cloneItem(s) : null)),
    };
  }

  fromJSON(data: { activeHotbarIndex?: number; slots?: (InventoryItem | null)[] }): void {
    if (Array.isArray(data.slots)) {
      for (let i = 0; i < TOTAL_SLOTS; i++) {
        const s = data.slots[i];
        this.slots[i] = s ? cloneItem(s) : null;
      }
    }
    if (typeof data.activeHotbarIndex === 'number') {
      this.selectHotbarSlot(data.activeHotbarIndex);
    }
  }

  getCount(itemId: string): number {
    let total = 0;
    for (let i = 0; i < TOTAL_SLOTS; i++) {
      const slot = this.slots[i];
      if (slot && slot.itemId === itemId) total += slot.stackCount;
    }
    return total;
  }

  consumeItem(itemId: string, amount: number): boolean {
    const req = Math.floor(amount);
    if (!Number.isFinite(req) || req <= 0) return req === 0;
    if (this.getCount(itemId) < req) return false;
    let remaining = req;
    for (let i = 0; i < TOTAL_SLOTS && remaining > 0; i++) {
      const slot = this.slots[i];
      if (slot && slot.itemId === itemId) {
        const take = Math.min(slot.stackCount, remaining);
        slot.stackCount -= take;
        remaining -= take;
        if (slot.stackCount <= 0) this.slots[i] = null;
      }
    }
    return true;
  }
  /** Shift-click quick-move between hotbar (0..9) and main bag (10..79) */
  quickMoveSlot(idx: number): boolean {
    if (idx < 0 || idx >= TOTAL_SLOTS) return false;
    const item = this.slots[idx];
    if (!item) return false;

    const start = idx < HOTBAR_SIZE ? HOTBAR_SIZE : 0;
    const end = idx < HOTBAR_SIZE ? TOTAL_SLOTS : HOTBAR_SIZE;

    // 1. Stack into matching target slots
    for (let i = start; i < end && item.stackCount > 0; i++) {
      const target = this.slots[i];
      if (target && target.itemId === item.itemId && target.stackCount < target.maxStack) {
        const space = target.maxStack - target.stackCount;
        const move = Math.min(space, item.stackCount);
        target.stackCount += move;
        item.stackCount -= move;
      }
    }
    if (item.stackCount <= 0) {
      this.slots[idx] = null;
      return true;
    }

    // 2. Place into first empty target slot
    for (let i = start; i < end; i++) {
      if (!this.slots[i]) {
        this.slots[i] = item;
        this.slots[idx] = null;
        return true;
      }
    }
    return false;
  }
}

export const HOTBAR_DEFAULT_ITEMS: InventoryItem[] = [
  { itemId: 'SHOVEL', name: 'Shovel', icon: '⛏', stackCount: 1, maxStack: 1, category: 'tool', toolId: 'SHOVEL' },
  { itemId: 'SHAKER', name: 'Shaker', icon: '⚙', stackCount: 4, maxStack: 99, category: 'machine', toolId: 'SHAKER' },
  { itemId: 'COLLECTOR', name: 'Collector', icon: '◈', stackCount: 4, maxStack: 99, category: 'machine', toolId: 'COLLECTOR' },
  { itemId: 'SEAL_WALL', name: 'Concrete', icon: '▓', stackCount: 20, maxStack: 999, category: 'block', toolId: 'SEAL_WALL', uValue: 2.15 },
  { itemId: 'BLOWER', name: 'Blower', icon: '➤', stackCount: 4, maxStack: 99, category: 'machine', toolId: 'BLOWER' },
  { itemId: 'DUCT', name: 'Duct', icon: '═', stackCount: 20, maxStack: 999, category: 'pipe', toolId: 'DUCT' },
  { itemId: 'VALVE', name: 'Valve', icon: '⋈', stackCount: 4, maxStack: 99, category: 'pipe', toolId: 'VALVE' },
  { itemId: 'AIR_CANNON', name: 'AirGun', icon: '⌖', stackCount: 2, maxStack: 99, category: 'machine', toolId: 'AIR_CANNON' },
  { itemId: 'FLAMETHROWER', name: 'Flamer', icon: '🔥', stackCount: 1, maxStack: 1, category: 'tool', toolId: 'FLAMETHROWER' },
  { itemId: 'WATER_BRUSH', name: 'Water Brush', icon: '💧', stackCount: 1, maxStack: 1, category: 'god', toolId: 'WATER_BRUSH' },
];

export const BAG_DEFAULT_ITEMS: InventoryItem[] = [
  { itemId: 'explosive_launcher', name: 'Blast Launcher', icon: '💥', stackCount: 1, maxStack: 1, category: 'tool', toolId: 'EXPLOSIVE_LAUNCHER' },
  { itemId: 'wooden_pickaxe', name: 'Wood Pick', icon: '⛏', stackCount: 1, maxStack: 1, category: 'tool', toolId: 'WOODEN_PICKAXE' },
  { itemId: 'wood_block', name: 'Wood Block', icon: '🪵', stackCount: 16, maxStack: 999, category: 'block', toolId: 'WOOD_BLOCK' },
  { itemId: 'PURIFICATION_PYLON', name: 'Pylon', icon: '✦', stackCount: 2, maxStack: 99, category: 'machine', toolId: 'PURIFICATION_PYLON' },
  { itemId: 'CONVEYOR', name: 'Conveyor', icon: '→', stackCount: 10, maxStack: 99, category: 'machine', toolId: 'CONVEYOR' },
  { itemId: 'LAUNCHER', name: 'Launcher', icon: '↗', stackCount: 4, maxStack: 99, category: 'machine', toolId: 'LAUNCHER' },
  { itemId: 'FILTER', name: 'Filter', icon: '▼', stackCount: 4, maxStack: 99, category: 'machine', toolId: 'FILTER' },
  { itemId: 'PUMP', name: 'Pump', icon: '⏏', stackCount: 4, maxStack: 99, category: 'pipe', toolId: 'PUMP' },
  { itemId: 'PIPE', name: 'Pipe', icon: '║', stackCount: 25, maxStack: 999, category: 'pipe', toolId: 'PIPE' },
  { itemId: 'LIQUID_VENT', name: 'Vent', icon: '⌵', stackCount: 4, maxStack: 99, category: 'pipe', toolId: 'LIQUID_VENT' },
  { itemId: 'BURNER', name: 'Burner', icon: '♨', stackCount: 4, maxStack: 99, category: 'machine', toolId: 'BURNER' },
  { itemId: 'WIND_TURBINE', name: 'Wind Turbine', icon: '❋', stackCount: 4, maxStack: 99, category: 'machine', toolId: 'WIND_TURBINE' },
  { itemId: 'ELECTRIC_HEATER', name: 'Heater', icon: '☀', stackCount: 4, maxStack: 99, category: 'machine', toolId: 'ELECTRIC_HEATER' },
  { itemId: 'STEAM_TURBINE', name: 'Steam Turbine', icon: '✺', stackCount: 4, maxStack: 99, category: 'machine', toolId: 'STEAM_TURBINE' },
  { itemId: 'LASER_TURRET', name: 'Laser Turret', icon: '⚡', stackCount: 2, maxStack: 99, category: 'machine', toolId: 'LASER_TURRET' },
  { itemId: 'AIRLOCK', name: 'Airlock', icon: '🚪', stackCount: 4, maxStack: 99, category: 'block', toolId: 'AIRLOCK' },
  { itemId: 'NOZZLE', name: 'Nozzle', icon: '⟐', stackCount: 4, maxStack: 99, category: 'pipe', toolId: 'NOZZLE' },
  { itemId: 'DEMOLISH', name: 'Salvage', icon: '✕', stackCount: 1, maxStack: 1, category: 'tool', toolId: 'DEMOLISH' },
  { itemId: 'dirt', name: 'Dirt', icon: '🟫', stackCount: 24, maxStack: 999, category: 'resource' },
  { itemId: 'wood_log', name: 'Wood Log', icon: '🪵', stackCount: 16, maxStack: 999, category: 'resource' },
  { itemId: 'COAL', name: 'Coal', icon: '◆', stackCount: 30, maxStack: 999, category: 'resource', toolId: 'COAL_BLOCK' },
  { itemId: 'stone', name: 'Stone', icon: '🪨', stackCount: 24, maxStack: 999, category: 'resource' },
  { itemId: 'iron_ore', name: 'Iron Ore', icon: '⛓', stackCount: 12, maxStack: 999, category: 'resource' },
  { itemId: 'copper_ore', name: 'Copper Ore', icon: '🟠', stackCount: 12, maxStack: 999, category: 'resource' },
  { itemId: 'limestone', name: 'Limestone', icon: '⬜', stackCount: 16, maxStack: 999, category: 'resource' },
  { itemId: 'sand_gravel', name: 'Sand/Gravel', icon: '▒', stackCount: 16, maxStack: 999, category: 'resource' },
  { itemId: 'sulfur', name: 'Sulfur', icon: '🟡', stackCount: 8, maxStack: 999, category: 'resource' },
  { itemId: 'lead_ore', name: 'Lead Ore', icon: '⬛', stackCount: 8, maxStack: 999, category: 'resource' },
  { itemId: 'quartz_silicon', name: 'Quartz/Silicon', icon: '💎', stackCount: 8, maxStack: 999, category: 'resource' },
  { itemId: 'water', name: 'Water', icon: '🪣', stackCount: 8, maxStack: 999, category: 'resource' },
  { itemId: 'concrete', name: 'Concrete Batch', icon: '🧱', stackCount: 8, maxStack: 999, category: 'block', toolId: 'SEAL_WALL', uValue: 2.15 },
  { itemId: 'insulation_block', name: 'Insulation', icon: '🧱', stackCount: 30, maxStack: 999, category: 'block', toolId: 'INSULATION_BLOCK', uValue: 0.2 },
  { itemId: 'super_insulation_block', name: 'Super Insul', icon: '🛡', stackCount: 30, maxStack: 999, category: 'block', toolId: 'SUPER_INSULATION_BLOCK', uValue: 0.05 },
  { itemId: 'steel_block', name: 'Steel Block', icon: '▣', stackCount: 30, maxStack: 999, category: 'block', toolId: 'STEEL_BLOCK', uValue: 5.56 },
  { itemId: 'copper_block', name: 'Copper Block', icon: '🟧', stackCount: 30, maxStack: 999, category: 'block', toolId: 'COPPER_BLOCK', uValue: 5.84 },
  { itemId: 'URANIUM', name: 'Uranium', icon: '☢', stackCount: 10, maxStack: 999, category: 'resource' },
];

export const ALL_REGISTERED_ITEMS: InventoryItem[] = [
  ...HOTBAR_DEFAULT_ITEMS,
  ...BAG_DEFAULT_ITEMS,
];

export function createEmptyInventory(): InventorySystem {
  return new InventorySystem();
}

export function createDefaultInventory(): InventorySystem {
  const inv = new InventorySystem();

  for (let i = 0; i < HOTBAR_DEFAULT_ITEMS.length; i++) {
    inv.slots[i] = cloneItem(HOTBAR_DEFAULT_ITEMS[i]);
  }
  for (let i = 0; i < BAG_DEFAULT_ITEMS.length && i < BAG_SIZE; i++) {
    inv.slots[HOTBAR_SIZE + i] = cloneItem(BAG_DEFAULT_ITEMS[i]);
  }

  return inv;
}
