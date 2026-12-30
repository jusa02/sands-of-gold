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
  isCable?: boolean;
  wiringLayer?: boolean;
  isPlaceable?: boolean;
  durability?: number;
  maxDurability?: number;
}

export const HOTBAR_SIZE = 10;
export const BAG_ROWS = 2;
export const BAG_COLS = 10;
export const BAG_SIZE = BAG_ROWS * BAG_COLS; // 20 bag slots
export const TOTAL_SLOTS = HOTBAR_SIZE + BAG_SIZE; // 30 slots total (10x3 Terraria-style)
export const UNLIMITED_MAX_STACK = Number.MAX_SAFE_INTEGER;

export function normalizeMaxStack(maxStack?: number): number {
  if (maxStack !== undefined && maxStack <= 1) return 1;
  return UNLIMITED_MAX_STACK;
}

export function formatStackCount(count: number): string {
  if (!Number.isFinite(count) || count <= 0) return '0';
  const n = Math.floor(count);
  if (n < 1000) return String(n);
  if (n < 1_000_000) return `${(n / 1000).toFixed(1).replace(/\.0$/, '')}k`;
  return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
}

export function cloneItem(item: InventoryItem): InventoryItem {
  const maxDur =
    typeof item.maxDurability === 'number' && Number.isFinite(item.maxDurability) && item.maxDurability > 0
      ? Math.floor(item.maxDurability)
      : undefined;
  const dur =
    maxDur !== undefined
      ? Math.max(
          0,
          Math.min(
            maxDur,
            typeof item.durability === 'number' && Number.isFinite(item.durability) ? Math.floor(item.durability) : maxDur
          )
        )
      : undefined;
  return {
    ...item,
    maxStack: normalizeMaxStack(item.maxStack),
    ...(maxDur !== undefined ? { maxDurability: maxDur, durability: dur } : {}),
  };
}

export class InventorySystem {
  /** Slots 0..9 = Persistent 10-slot Hotbar; Slots 10..29 = 2x10 Compact Bag */
  readonly slots: (InventoryItem | null)[] = new Array(TOTAL_SLOTS).fill(null);
  activeHotbarIndex = 0; // 0..9
  inventoryOpen = false;
  heldItem: InventoryItem | null = null;
  onChange?: () => void;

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
   * Adds an item stack into the inventory (bag or hotbar), merging into existing
   * matching stacks first (uncapped up to UNLIMITED_MAX_STACK for stackable items),
   * then placing into empty slots.
   */
  addItem(item: InventoryItem): number {
    if (!item || !Number.isFinite(item.stackCount) || item.stackCount <= 0) return 0;
    const normalizedItem: InventoryItem =
      item.itemId === 'wet_sand'
        ? { ...item, itemId: 'sand', name: 'Sand', icon: '🟨', toolId: 'SAND_BLOCK' }
        : item.itemId === 'fire_striker'
          ? {
              ...item,
              itemId: 'flint_and_steel',
              name: 'Flint & Steel',
              icon: '🔥',
              toolId: 'FLINT_AND_STEEL',
              maxStack: 1,
              durability: 30,
              maxDurability: 30,
            }
          : item;
    const maxStack = normalizeMaxStack(normalizedItem.maxStack);
    const initial = Math.floor(normalizedItem.stackCount);
    let remaining = initial;

    // 1. Fill existing matching stacks (non-stacking maxStack===1 tools never merge)
    if (maxStack > 1) {
      for (let i = 0; i < TOTAL_SLOTS && remaining > 0; i++) {
        const slot = this.slots[i];
        if (slot && slot.itemId === normalizedItem.itemId) {
          const slotMax = normalizeMaxStack(slot.maxStack);
          slot.maxStack = slotMax;
          if (slot.stackCount < slotMax) {
            const space = slotMax - slot.stackCount;
            const add = Math.min(space, remaining);
            slot.stackCount += add;
            remaining -= add;
          }
        }
      }
    }

    // 2. Place into empty slots
    for (let i = 0; i < TOTAL_SLOTS && remaining > 0; i++) {
      if (!this.slots[i]) {
        const add = Math.min(maxStack, remaining);
        const cloned = cloneItem({ ...normalizedItem, maxStack, stackCount: add });
        this.slots[i] = cloned;
        remaining -= add;
      }
    }

    if (remaining < initial) {
      this.onChange?.();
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

    if (to && to.itemId === from.itemId) {
      const toMax = normalizeMaxStack(to.maxStack);
      to.maxStack = toMax;
      if (to.stackCount < toMax) {
        const space = toMax - to.stackCount;
        const moved = Math.min(space, from.stackCount);
        to.stackCount += moved;
        from.stackCount -= moved;
        if (from.stackCount <= 0) {
          this.slots[fromIdx] = null;
        }
        return;
      }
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

    if (slot.itemId === this.heldItem.itemId) {
      const slotMax = normalizeMaxStack(slot.maxStack);
      if (slot.stackCount < slotMax) {
        const space = slotMax - slot.stackCount;
        const moved = Math.min(space, this.heldItem.stackCount);
        slot.stackCount += moved;
        this.heldItem.stackCount -= moved;
        if (this.heldItem.stackCount <= 0) {
          this.heldItem = null;
        }
        return;
      }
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

    if (slot.itemId === this.heldItem.itemId && slot.stackCount < normalizeMaxStack(slot.maxStack)) {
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
    this.slots.fill(null);
    if (Array.isArray(data.slots)) {
      const overflow: InventoryItem[] = [];
      for (let i = 0; i < data.slots.length; i++) {
        const s = data.slots[i];
        if (!s || s.itemId === 'SHOVEL' || s.toolId === 'SHOVEL') continue;
        if (i < TOTAL_SLOTS) {
          this.slots[i] = cloneItem(s);
        } else {
          overflow.push(cloneItem(s));
        }
      }
      for (const extra of overflow) {
        this.addItem(extra);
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
      if (slot && slot.itemId === itemId && Number.isFinite(slot.stackCount) && slot.stackCount > 0) {
        total += Math.floor(slot.stackCount);
      }
    }
    return total;
  }

  consumeItem(itemId: string, amount: number): boolean {
    if (!itemId) return false;
    const req = Math.floor(amount);
    if (!Number.isFinite(req) || req <= 0) return req === 0;
    if (this.getCount(itemId) < req) return false;
    let remaining = req;
    for (let i = 0; i < TOTAL_SLOTS && remaining > 0; i++) {
      const slot = this.slots[i];
      if (slot && slot.itemId === itemId) {
        const cur = Number.isFinite(slot.stackCount) ? Math.floor(slot.stackCount) : 0;
        if (cur <= 0) {
          this.slots[i] = null;
          continue;
        }
        const take = Math.min(cur, remaining);
        slot.stackCount = cur - take;
        remaining -= take;
        if (slot.stackCount <= 0) this.slots[i] = null;
      }
    }
    this.onChange?.();
    return true;
  }

  consumeActiveSlotDurability(amount = 1): { consumed: boolean; destroyed: boolean; remaining: number } {
    const idx = this.activeHotbarIndex;
    const slot = this.slots[idx];
    if (!slot || typeof slot.maxDurability !== 'number' || !Number.isFinite(slot.maxDurability) || slot.maxDurability <= 0) {
      return { consumed: false, destroyed: false, remaining: 0 };
    }
    const step = Number.isFinite(amount) && amount > 0 ? Math.floor(amount) : 1;
    const cur =
      typeof slot.durability === 'number' && Number.isFinite(slot.durability)
        ? Math.floor(slot.durability)
        : Math.floor(slot.maxDurability);
    const next = cur - step;
    if (next <= 0) {
      this.slots[idx] = null;
      this.onChange?.();
      return { consumed: true, destroyed: true, remaining: 0 };
    }
    slot.durability = next;
    this.onChange?.();
    return { consumed: true, destroyed: false, remaining: next };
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
      if (target && target.itemId === item.itemId) {
        const targetMax = normalizeMaxStack(target.maxStack);
        if (target.stackCount < targetMax) {
          const space = targetMax - target.stackCount;
          const move = Math.min(space, item.stackCount);
          target.stackCount += move;
          item.stackCount -= move;
        }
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
  { itemId: 'SEAL_WALL', name: 'Concrete', icon: '▓', stackCount: 20, maxStack: 999, category: 'block', toolId: 'SEAL_WALL', uValue: 2.15 },
  { itemId: 'BLOWER', name: 'Blower', icon: '➤', stackCount: 4, maxStack: 99, category: 'machine', toolId: 'BLOWER' },
  { itemId: 'FLAMETHROWER', name: 'Flamer', icon: '🔥', stackCount: 1, maxStack: 1, category: 'tool', toolId: 'FLAMETHROWER' },
  { itemId: 'WATER_BRUSH', name: 'Water Brush', icon: '💧', stackCount: 1, maxStack: 1, category: 'god', toolId: 'WATER_BRUSH' },
];

export const BAG_DEFAULT_ITEMS: InventoryItem[] = [
  { itemId: 'explosive_launcher', name: 'Blast Launcher', icon: '💥', stackCount: 1, maxStack: 1, category: 'tool', toolId: 'EXPLOSIVE_LAUNCHER' },
  { itemId: 'flint_and_steel', name: 'Flint & Steel', icon: '🔥', stackCount: 1, maxStack: 1, category: 'tool', toolId: 'FLINT_AND_STEEL', durability: 30, maxDurability: 30 },
  { itemId: 'wood_block', name: 'Wood Block', icon: '🪵', stackCount: 16, maxStack: 999, category: 'block', toolId: 'WOOD_BLOCK' },
  { itemId: 'CONVEYOR', name: 'Conveyor', icon: '→', stackCount: 10, maxStack: 99, category: 'machine', toolId: 'CONVEYOR' },
  { itemId: 'PUMP', name: 'Pump', icon: '⏏', stackCount: 4, maxStack: 99, category: 'pipe', toolId: 'PUMP' },
  { itemId: 'PIPE', name: 'Pipe', icon: '║', stackCount: 25, maxStack: 999, category: 'pipe', toolId: 'PIPE' },
  { itemId: 'BURNER', name: 'Burner', icon: '♨', stackCount: 4, maxStack: 99, category: 'machine', toolId: 'BURNER' },
  { itemId: 'hand_crank', name: 'Hand Crank', icon: '🔧', stackCount: 2, maxStack: 99, category: 'machine', toolId: 'HAND_CRANK' },
  { itemId: 'waterwheel', name: 'Waterwheel', icon: '☸', stackCount: 2, maxStack: 99, category: 'machine', toolId: 'WATERWHEEL' },
  { itemId: 'copper_wire', name: 'Copper Wire', icon: '〰', stackCount: 16, maxStack: 999, category: 'pipe', toolId: 'COPPER_WIRE', isCable: true, wiringLayer: true },
  { itemId: 'research_sink', name: 'Research Sink', icon: '🔬', stackCount: 1, maxStack: 99, category: 'machine', toolId: 'RESEARCH_SINK' },
  { itemId: 'WIND_TURBINE', name: 'Wind Turbine', icon: '❋', stackCount: 4, maxStack: 99, category: 'machine', toolId: 'WIND_TURBINE' },
  { itemId: 'ELECTRIC_HEATER', name: 'Heater', icon: '☀', stackCount: 4, maxStack: 99, category: 'machine', toolId: 'ELECTRIC_HEATER' },
  { itemId: 'STEAM_TURBINE', name: 'Steam Turbine', icon: '✺', stackCount: 4, maxStack: 99, category: 'machine', toolId: 'STEAM_TURBINE' },
  { itemId: 'insulated_tank', name: 'Insulated Tank', icon: '🛢', stackCount: 2, maxStack: 99, category: 'machine', toolId: 'INSULATED_TANK', uValue: 0.08 },
  { itemId: 'one_way_valve', name: 'One-Way Valve', icon: '⇥', stackCount: 4, maxStack: 99, category: 'pipe', toolId: 'ONE_WAY_VALVE' },
  { itemId: 'gold_basin', name: 'Gold Basin', icon: '🥣', stackCount: 1, maxStack: 99, category: 'machine', toolId: 'GOLD_BASIN' },
  { itemId: 'gold_shop', name: 'Gold Shop', icon: '🏪', stackCount: 1, maxStack: 99, category: 'machine', toolId: 'GOLD_SHOP' },
  { itemId: 'sluice_box', name: 'Sluice Box', icon: '🪵', stackCount: 1, maxStack: 99, category: 'machine', toolId: 'SLUICE_BOX' },
  { itemId: 'stone_mill', name: 'Stone Mill', icon: '⚙', stackCount: 1, maxStack: 99, category: 'machine', toolId: 'STONE_MILL' },
  { itemId: 'grinder', name: 'Grinder', icon: '⚒', stackCount: 1, maxStack: 99, category: 'machine', toolId: 'GRINDER' },
  { itemId: 'rock_crusher', name: 'Rock Crusher', icon: '⚙', stackCount: 1, maxStack: 99, category: 'machine', toolId: 'ROCK_CRUSHER' },
  { itemId: 'electrolysis_cell', name: 'Electrolysis Cell', icon: '⚡', stackCount: 1, maxStack: 99, category: 'machine', toolId: 'ELECTROLYSIS_CELL' },
  { itemId: 'gold_dust', name: 'Gold Dust', icon: '✨', stackCount: 0, maxStack: 999, category: 'resource', toolId: 'GOLD_DUST', isPlaceable: true },
  { itemId: 'gold_nugget', name: 'Gold Nugget', icon: '🪙', stackCount: 0, maxStack: 999, category: 'resource', toolId: 'GOLD_NUGGET' },
  { itemId: 'crushed_ore', name: 'Crushed Ore', icon: '🪨', stackCount: 0, maxStack: 999, category: 'resource', toolId: 'CRUSHED_ORE' },
  { itemId: 'crushed_stone', name: 'Crushed Stone', icon: '🩶', stackCount: 0, maxStack: 999, category: 'resource', toolId: 'CRUSHED_STONE', isPlaceable: true },
  { itemId: 'fine_stone', name: 'Fine Stone', icon: '🌫', stackCount: 0, maxStack: 999, category: 'resource', toolId: 'FINE_STONE', isPlaceable: true },
  { itemId: 'molten_metal', name: 'Molten Metal', icon: '🟠', stackCount: 0, maxStack: 999, category: 'resource' },
  { itemId: 'DEMOLISH', name: 'Salvage', icon: '✕', stackCount: 1, maxStack: 1, category: 'tool', toolId: 'DEMOLISH' },
  { itemId: 'dirt', name: 'Dirt', icon: '🟫', stackCount: 24, maxStack: 999, category: 'resource', toolId: 'DIRT_BLOCK' },
  { itemId: 'sand', name: 'Sand', icon: '🟨', stackCount: 24, maxStack: 999, category: 'resource', toolId: 'SAND_BLOCK' },
  { itemId: 'wood_log', name: 'Wood Log', icon: '🪵', stackCount: 16, maxStack: 999, category: 'resource', toolId: 'RAW_WOOD' },
  { itemId: 'leaves', name: 'Leaves', icon: '🍃', stackCount: 24, maxStack: 999, category: 'resource', toolId: 'LEAVES_BLOCK' },
  { itemId: 'sapling', name: 'Sapling', icon: '🌱', stackCount: 4, maxStack: 999, category: 'resource', toolId: 'SAPLING' },
  { itemId: 'COAL', name: 'Coal', icon: '◆', stackCount: 30, maxStack: 999, category: 'resource', toolId: 'COAL_BLOCK' },
  { itemId: 'stone', name: 'Stone', icon: '🪨', stackCount: 24, maxStack: 999, category: 'resource', toolId: 'LOOSE_STONE', isPlaceable: true },
  { itemId: 'stone_block', name: 'Stone Block', icon: '🧱', stackCount: 12, maxStack: 999, category: 'block', toolId: 'STONE_BLOCK' },
  { itemId: 'limestone', name: 'Limestone', icon: '⬜', stackCount: 16, maxStack: 999, category: 'resource' },
  { itemId: 'cement_powder', name: 'Cement Powder', icon: '🌫', stackCount: 8, maxStack: 999, category: 'resource' },
  { itemId: 'iron_ore', name: 'Iron Ore', icon: '⛓', stackCount: 12, maxStack: 999, category: 'resource' },
  { itemId: 'copper_ore', name: 'Copper Ore', icon: '🟠', stackCount: 12, maxStack: 999, category: 'resource' },
  { itemId: 'sand_gravel', name: 'Sand/Gravel', icon: '▒', stackCount: 16, maxStack: 999, category: 'resource' },
  { itemId: 'lead_ore', name: 'Lead Ore', icon: '⬛', stackCount: 8, maxStack: 999, category: 'resource' },
  { itemId: 'quartz_silicon', name: 'Quartz/Silicon', icon: '💎', stackCount: 8, maxStack: 999, category: 'resource' },
  { itemId: 'water', name: 'Water', icon: '🪣', stackCount: 8, maxStack: 999, category: 'resource' },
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
