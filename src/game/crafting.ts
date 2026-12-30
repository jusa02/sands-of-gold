import { ALL_REGISTERED_ITEMS, type InventoryItem, InventorySystem, UNLIMITED_MAX_STACK } from './inventory.ts';
import { ResearchSystem } from './research.ts';

export const WOOD_BURN_SECONDS_PER_KG = 45;

export interface FuelProfile {
  itemId: string;
  name: string;
  massKg: number;
  burnSecondsPerKg: number;
  burnHeatW: number;
  burnDurationS: number;
  burnRateKgPerS: number;
  energyDensityJKg: number;
  energyDensityJ: number;
}

export type FuelItemId = 'wood_log' | 'wood_block' | 'leaves' | 'COAL';

export const BURN_HEAT_MULTIPLIER = 0.5;

export const FUEL_PROFILES: Record<FuelItemId, FuelProfile> = {
  wood_log: {
    itemId: 'wood_log',
    name: 'Wood Log',
    massKg: 1.0,
    burnSecondsPerKg: WOOD_BURN_SECONDS_PER_KG,
    burnHeatW: Math.round(16_000 * BURN_HEAT_MULTIPLIER),
    burnDurationS: 1.0 * WOOD_BURN_SECONDS_PER_KG, // 45s per 1 kg dry wood
    burnRateKgPerS: 1.0 / WOOD_BURN_SECONDS_PER_KG,
    energyDensityJKg: 16_000_000,
    energyDensityJ: 16_000_000,
  },
  wood_block: {
    itemId: 'wood_block',
    name: 'Wood Block',
    massKg: 1.0,
    burnSecondsPerKg: WOOD_BURN_SECONDS_PER_KG,
    burnHeatW: Math.round(15_000 * BURN_HEAT_MULTIPLIER),
    burnDurationS: 1.0 * WOOD_BURN_SECONDS_PER_KG, // 45s per 1 kg wood block
    burnRateKgPerS: 1.0 / WOOD_BURN_SECONDS_PER_KG,
    energyDensityJKg: 16_000_000,
    energyDensityJ: 16_000_000,
  },
  leaves: {
    itemId: 'leaves',
    name: 'Leaves',
    massKg: 0.25,
    burnSecondsPerKg: 24, // High surface area -> rapid consumption
    burnHeatW: Math.round(22_000 * BURN_HEAT_MULTIPLIER), // Quick burst of heat
    burnDurationS: 0.25 * 24, // 6s (~0.133x of 1 kg wood)
    burnRateKgPerS: 0.25 / 6,
    energyDensityJKg: 12_000_000,
    energyDensityJ: 3_000_000,
  },
  COAL: {
    itemId: 'COAL',
    name: 'Coal',
    massKg: 1.5,
    burnSecondsPerKg: 90,
    burnHeatW: Math.round(12_000 * BURN_HEAT_MULTIPLIER), // Steady sustained heat
    burnDurationS: 1.5 * 90, // 135s per 1.5 kg coal
    burnRateKgPerS: 1.5 / 135,
    energyDensityJKg: 24_000_000,
    energyDensityJ: 36_000_000,
  },
};

export interface FuelBurnInstance {
  fuelId: FuelItemId;
  massKg: number;
  initialMassKg: number;
  burnRateKgPerS: number;
  burnHeatW: number;
  elapsedS: number;
  depleted: boolean;
}

export function createFuelBurnInstance(
  fuelId: FuelItemId,
  units = 1,
  draftMultiplier = 1.0
): FuelBurnInstance {
  const profile = FUEL_PROFILES[fuelId];
  const safeUnits = Number.isFinite(units) ? Math.max(0, units) : 0;
  const safeDraft = Number.isFinite(draftMultiplier) ? Math.max(0.1, Math.min(4.0, draftMultiplier)) : 1.0;
  const totalMass = safeUnits * profile.massKg;
  return {
    fuelId,
    massKg: totalMass,
    initialMassKg: totalMass,
    burnRateKgPerS: profile.burnRateKgPerS * safeDraft,
    burnHeatW: profile.burnHeatW * safeDraft,
    elapsedS: 0,
    depleted: totalMass <= 1e-9,
  };
}

export function stepFuelBurnInstance(
  state: FuelBurnInstance,
  dt: number,
  waterPresent = false
): { burnedKg: number; heatW: number; remainingMassKg: number; remainingDurationS: number; depleted: boolean } {
  const safeDt = Number.isFinite(dt) ? Math.max(0, Math.min(1.0, dt)) : 0;
  if (waterPresent || state.depleted || state.massKg <= 1e-9 || safeDt <= 0) {
    if (state.massKg <= 1e-9) {
      state.massKg = 0;
      state.depleted = true;
    }
    return {
      burnedKg: 0,
      heatW: 0,
      remainingMassKg: state.massKg,
      remainingDurationS: state.burnRateKgPerS > 0 ? state.massKg / state.burnRateKgPerS : 0,
      depleted: state.depleted,
    };
  }

  const maxBurn = state.burnRateKgPerS * safeDt;
  const burnedKg = Math.min(state.massKg, maxBurn);
  const actualFrac = maxBurn > 0 ? burnedKg / maxBurn : 0;
  state.massKg = Math.max(0, state.massKg - burnedKg);
  state.elapsedS += safeDt * actualFrac;
  if (state.massKg <= 1e-9) {
    state.massKg = 0;
    state.depleted = true;
  }

  return {
    burnedKg,
    heatW: state.burnHeatW * actualFrac,
    remainingMassKg: state.massKg,
    remainingDurationS: state.burnRateKgPerS > 0 ? state.massKg / state.burnRateKgPerS : 0,
    depleted: state.depleted,
  };
}

export interface CraftingIngredient {
  itemId: string;
  amount: number;
}

export interface CraftingRecipe {
  id: string;
  name: string;
  outputItemId: string;
  outputName: string;
  outputIcon: string;
  outputAmount: number;
  outputMaxStack?: number;
  outputCategory: 'block' | 'pipe' | 'machine' | 'tool' | 'resource' | 'god';
  outputToolId?: string;
  outputUValue?: number;
  requiredResearchId?: string;
  ingredients: CraftingIngredient[];
}

export const CRAFTING_RECIPES: CraftingRecipe[] = [
  {
    id: 'hand_crank_craft',
    name: 'Hand-Crank Generator',
    outputItemId: 'hand_crank',
    outputName: 'Hand Crank',
    outputIcon: '🔧',
    outputAmount: 1,
    outputCategory: 'machine',
    outputToolId: 'HAND_CRANK',
    ingredients: [
      { itemId: 'wood_block', amount: 2 },
      { itemId: 'stone', amount: 2 },
    ],
  },
  {
    id: 'waterwheel_craft',
    name: 'Waterwheel',
    outputItemId: 'waterwheel',
    outputName: 'Waterwheel',
    outputIcon: '☸',
    outputAmount: 1,
    outputCategory: 'machine',
    outputToolId: 'WATERWHEEL',
    requiredResearchId: 'waterwheel_power',
    ingredients: [
      { itemId: 'wood_block', amount: 8 },
      { itemId: 'iron_ore', amount: 6 },
      { itemId: 'copper_wire', amount: 4 },
    ],
  },
  {
    id: 'copper_wire_craft',
    name: 'Copper Wire',
    outputItemId: 'copper_wire',
    outputName: 'Copper Wire',
    outputIcon: '〰',
    outputAmount: 4,
    outputCategory: 'pipe',
    outputToolId: 'COPPER_WIRE',
    ingredients: [{ itemId: 'copper_ore', amount: 1 }],
  },
  {
    id: 'flint_and_steel_craft',
    name: 'Flint & Steel',
    outputItemId: 'flint_and_steel',
    outputName: 'Flint & Steel',
    outputIcon: '🔥',
    outputAmount: 1,
    outputMaxStack: 1,
    outputCategory: 'tool',
    outputToolId: 'FLINT_AND_STEEL',
    ingredients: [
      { itemId: 'iron_ore', amount: 10 },
    ],
  },
  {
    id: 'wood_block_craft',
    name: 'Wood Block',
    outputItemId: 'wood_block',
    outputName: 'Wood Block',
    outputIcon: '🪵',
    outputAmount: 2,
    outputMaxStack: 999,
    outputCategory: 'block',
    outputToolId: 'WOOD_BLOCK',
    ingredients: [{ itemId: 'wood_log', amount: 1 }],
  },
  {
    id: 'concrete_batch',
    name: 'Concrete Batching',
    outputItemId: 'SEAL_WALL',
    outputName: 'Concrete',
    outputIcon: '▓',
    outputAmount: 4,
    outputCategory: 'block',
    outputToolId: 'SEAL_WALL',
    outputUValue: 2.15,
    requiredResearchId: 'concrete_batching',
    ingredients: [
      { itemId: 'cement_powder', amount: 4 },
      { itemId: 'sand', amount: 4 },
      { itemId: 'stone', amount: 4 },
      { itemId: 'water', amount: 2 },
    ],
  },
  {
    id: 'insulation_batch',
    name: 'Thermal Insulation',
    outputItemId: 'insulation_block',
    outputName: 'Insulation',
    outputIcon: '🧱',
    outputAmount: 2,
    outputCategory: 'block',
    outputToolId: 'INSULATION_BLOCK',
    outputUValue: 0.2,
    requiredResearchId: 'thermal_insulation',
    ingredients: [
      { itemId: 'sand_gravel', amount: 4 },
      { itemId: 'quartz_silicon', amount: 2 },
      { itemId: 'stone', amount: 1 },
    ],
  },
  {
    id: 'super_insulation_batch',
    name: 'Lead-Core Super Insulation',
    outputItemId: 'super_insulation_block',
    outputName: 'Super Insul',
    outputIcon: '🛡',
    outputAmount: 1,
    outputCategory: 'block',
    outputToolId: 'SUPER_INSULATION_BLOCK',
    outputUValue: 0.05,
    requiredResearchId: 'thermal_insulation',
    ingredients: [
      { itemId: 'insulation_block', amount: 4 },
      { itemId: 'lead_ore', amount: 3 },
      { itemId: 'copper_ore', amount: 2 },
    ],
  },
  {
    id: 'insulated_tank_craft',
    name: 'Insulated Thermal Tank',
    outputItemId: 'insulated_tank',
    outputName: 'Insulated Tank',
    outputIcon: '🛢',
    outputAmount: 1,
    outputCategory: 'machine',
    outputToolId: 'INSULATED_TANK',
    outputUValue: 0.08,
    requiredResearchId: 'thermal_insulation',
    ingredients: [
      { itemId: 'insulation_block', amount: 4 },
      { itemId: 'SEAL_WALL', amount: 4 },
      { itemId: 'copper_ore', amount: 4 },
    ],
  },
  {
    id: 'one_way_valve_craft',
    name: 'One-Way Check Valve',
    outputItemId: 'one_way_valve',
    outputName: 'One-Way Valve',
    outputIcon: '⇥',
    outputAmount: 2,
    outputCategory: 'pipe',
    outputToolId: 'ONE_WAY_VALVE',
    requiredResearchId: 'pressurized_steam',
    ingredients: [
      { itemId: 'stone', amount: 4 },
      { itemId: 'copper_ore', amount: 3 },
      { itemId: 'iron_ore', amount: 2 },
    ],
  },
  {
    id: 'blower_craft',
    name: 'Overpressure Blower',
    outputItemId: 'BLOWER',
    outputName: 'Blower',
    outputIcon: '➤',
    outputAmount: 1,
    outputCategory: 'machine',
    outputToolId: 'BLOWER',
    requiredResearchId: 'pressurized_steam',
    ingredients: [
      { itemId: 'stone', amount: 4 },
      { itemId: 'iron_ore', amount: 4 },
      { itemId: 'copper_wire', amount: 4 },
    ],
  },
  {
    id: 'pump_craft',
    name: 'Fluid Pump',
    outputItemId: 'PUMP',
    outputName: 'Pump',
    outputIcon: '⏏',
    outputAmount: 1,
    outputCategory: 'pipe',
    outputToolId: 'PUMP',
    requiredResearchId: 'pressurized_steam',
    ingredients: [
      { itemId: 'stone', amount: 4 },
      { itemId: 'iron_ore', amount: 4 },
      { itemId: 'copper_ore', amount: 2 },
    ],
  },
  {
    id: 'pipe_craft',
    name: 'Fluid Pipe',
    outputItemId: 'PIPE',
    outputName: 'Pipe',
    outputIcon: '║',
    outputAmount: 6,
    outputCategory: 'pipe',
    outputToolId: 'PIPE',
    requiredResearchId: 'pressurized_steam',
    ingredients: [
      { itemId: 'stone', amount: 2 },
      { itemId: 'copper_ore', amount: 2 },
    ],
  },
  {
    id: 'gold_basin_craft',
    name: 'Gold Collection Basin',
    outputItemId: 'gold_basin',
    outputName: 'Gold Basin',
    outputIcon: '🥣',
    outputAmount: 1,
    outputCategory: 'machine',
    outputToolId: 'GOLD_BASIN',
    ingredients: [
      { itemId: 'stone', amount: 2 },
      { itemId: 'wood_block', amount: 2 },
    ],
  },
  {
    id: 'gold_shop_craft',
    name: 'Gold Upgrade Shop',
    outputItemId: 'gold_shop',
    outputName: 'Gold Shop',
    outputIcon: '🏪',
    outputAmount: 1,
    outputCategory: 'machine',
    outputToolId: 'GOLD_SHOP',
    ingredients: [
      { itemId: 'stone', amount: 4 },
      { itemId: 'wood_block', amount: 4 },
    ],
  },
  {
    id: 'sluice_box_craft',
    name: 'Sluice Box (Tier 1)',
    outputItemId: 'sluice_box',
    outputName: 'Sluice Box',
    outputIcon: '🪵',
    outputAmount: 1,
    outputCategory: 'machine',
    outputToolId: 'SLUICE_BOX',
    requiredResearchId: 'sluice_refining',
    ingredients: [
      { itemId: 'wood_block', amount: 6 },
      { itemId: 'stone', amount: 2 },
    ],
  },
  {
    id: 'stone_mill_craft',
    name: 'Stone Mill (Early Crusher)',
    outputItemId: 'stone_mill',
    outputName: 'Stone Mill',
    outputIcon: '⚙',
    outputAmount: 1,
    outputCategory: 'machine',
    outputToolId: 'STONE_MILL',
    requiredResearchId: 'stone_milling',
    ingredients: [
      { itemId: 'wood_block', amount: 4 },
      { itemId: 'stone', amount: 4 },
    ],
  },
  {
    id: 'sand_from_crushed_stone',
    name: 'Milled Sand (from Crushed Stone)',
    outputItemId: 'sand',
    outputName: 'Sand',
    outputIcon: '🟨',
    outputAmount: 2,
    outputCategory: 'resource',
    outputToolId: 'SAND_BLOCK',
    requiredResearchId: 'stone_milling',
    ingredients: [
      { itemId: 'crushed_stone', amount: 2 },
    ],
  },
  {
    id: 'grinder_craft',
    name: 'Grinder (200–2000 W)',
    outputItemId: 'grinder',
    outputName: 'Grinder',
    outputIcon: '⚒',
    outputAmount: 1,
    outputCategory: 'machine',
    outputToolId: 'GRINDER',
    requiredResearchId: 'grinder_crushing',
    ingredients: [
      { itemId: 'stone', amount: 4 },
      { itemId: 'copper_ore', amount: 4 },
      { itemId: 'copper_wire', amount: 4 },
    ],
  },
  {
    id: 'sand_from_fine_stone',
    name: 'Milled Sand (from Fine Stone)',
    outputItemId: 'sand',
    outputName: 'Sand',
    outputIcon: '🟨',
    outputAmount: 2,
    outputCategory: 'resource',
    outputToolId: 'SAND_BLOCK',
    requiredResearchId: 'grinder_crushing',
    ingredients: [
      { itemId: 'fine_stone', amount: 2 },
    ],
  },
  {
    id: 'rock_crusher_craft',
    name: 'Rock Crusher (Tier 2)',
    outputItemId: 'rock_crusher',
    outputName: 'Rock Crusher',
    outputIcon: '⚙',
    outputAmount: 1,
    outputCategory: 'machine',
    outputToolId: 'ROCK_CRUSHER',
    requiredResearchId: 'ore_crushing_smelting',
    ingredients: [
      { itemId: 'SEAL_WALL', amount: 4 },
      { itemId: 'iron_ore', amount: 6 },
      { itemId: 'copper_wire', amount: 4 },
    ],
  },
  {
    id: 'electrolysis_cell_craft',
    name: 'Electrolysis Cell (Tier 3)',
    outputItemId: 'electrolysis_cell',
    outputName: 'Electrolysis Cell',
    outputIcon: '⚡',
    outputAmount: 1,
    outputCategory: 'machine',
    outputToolId: 'ELECTROLYSIS_CELL',
    requiredResearchId: 'electrolysis_refining',
    ingredients: [
      { itemId: 'steel_block', amount: 4 },
      { itemId: 'copper_block', amount: 4 },
      { itemId: 'copper_wire', amount: 8 },
    ],
  },
];

export interface CraftResult {
  success: boolean;
  produced: number;
  reason?: string;
}

export function canCraftRecipe(
  recipeId: string,
  inventory: InventorySystem,
  research: ResearchSystem,
  batches = 1,
  godMode = false
): { canCraft: boolean; reason?: string } {
  const recipe = CRAFTING_RECIPES.find((r) => r.id === recipeId);
  if (!recipe) return { canCraft: false, reason: 'Unknown recipe' };
  const count = Math.floor(batches);
  if (!Number.isFinite(count) || count <= 0) return { canCraft: false, reason: 'Invalid batch count' };

  if (!godMode && recipe.requiredResearchId && !research.isUnlocked(recipe.requiredResearchId)) {
    return { canCraft: false, reason: `Requires research: ${recipe.requiredResearchId}` };
  }

  if (!godMode) {
    for (const ing of recipe.ingredients) {
      const have = inventory.getCount(ing.itemId);
      if (have < ing.amount * count) {
        return { canCraft: false, reason: `Missing ${ing.itemId} (${have}/${ing.amount * count})` };
      }
    }
  }

  return { canCraft: true };
}

export function craftRecipe(
  recipeId: string,
  inventory: InventorySystem,
  research: ResearchSystem,
  batches = 1,
  godMode = false
): CraftResult {
  const check = canCraftRecipe(recipeId, inventory, research, batches, godMode);
  if (!check.canCraft) {
    return { success: false, produced: 0, reason: check.reason };
  }

  const recipe = CRAFTING_RECIPES.find((r) => r.id === recipeId)!;
  const count = Math.floor(batches);

  if (!godMode) {
    for (const ing of recipe.ingredients) {
      inventory.consumeItem(ing.itemId, ing.amount * count);
    }
  }

  const totalOut = recipe.outputAmount * count;
  const meta = ALL_REGISTERED_ITEMS.find((x) => x.itemId === recipe.outputItemId);
  const durProps =
    meta?.maxDurability && meta.maxDurability > 0
      ? { durability: meta.maxDurability, maxDurability: meta.maxDurability }
      : {};
  let added = 0;
  if ((recipe.outputMaxStack ?? 999) <= 1 && totalOut > 1) {
    for (let k = 0; k < totalOut; k++) {
      const left = inventory.addItem({
        itemId: recipe.outputItemId,
        name: recipe.outputName,
        icon: recipe.outputIcon,
        stackCount: 1,
        maxStack: 1,
        category: recipe.outputCategory,
        toolId: recipe.outputToolId,
        uValue: recipe.outputUValue,
        ...durProps,
      });
      if (left === 0) added++;
    }
  } else {
    const leftover = inventory.addItem({
      itemId: recipe.outputItemId,
      name: recipe.outputName,
      icon: recipe.outputIcon,
      stackCount: totalOut,
      maxStack: recipe.outputMaxStack ?? 999,
      category: recipe.outputCategory,
      toolId: recipe.outputToolId,
      uValue: recipe.outputUValue,
      ...durProps,
    });
    added = totalOut - leftover;
  }

  return { success: added > 0, produced: added };
}

export function getMaxCraftableCount(
  recipe: CraftingRecipe,
  inventory: InventorySystem,
  godMode = false
): number {
  if (godMode) return 999;
  let maxBatches = Infinity;
  for (const ing of recipe.ingredients) {
    if (ing.amount <= 0) continue;
    const have = inventory.getCount(ing.itemId);
    maxBatches = Math.min(maxBatches, Math.floor(have / ing.amount));
  }
  return Number.isFinite(maxBatches) ? Math.max(0, maxBatches) : 0;
}

export interface CraftModifierState {
  shiftKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
}

export function getRequestedCraftMultiplier(mods?: CraftModifierState | null): 1 | 10 | 100 {
  if (!mods) return 1;
  if (mods.ctrlKey || mods.metaKey) return 100;
  if (mods.shiftKey) return 10;
  return 1;
}

export function resolveCraftBatchCount(
  recipe: CraftingRecipe,
  inventory: InventorySystem,
  research: ResearchSystem,
  mods?: CraftModifierState | null,
  godMode = false
): { requested: 1 | 10 | 100; affordable: number; executed: number } {
  const requested = getRequestedCraftMultiplier(mods);
  if (!godMode && recipe.requiredResearchId && !research.isUnlocked(recipe.requiredResearchId)) {
    return { requested, affordable: 0, executed: 0 };
  }
  const maxAffordable = getMaxCraftableCount(recipe, inventory, godMode);
  const safeAffordable = Number.isFinite(maxAffordable) && maxAffordable > 0 ? Math.floor(maxAffordable) : 0;
  const executed = Math.max(0, Math.min(requested, safeAffordable));
  return { requested, affordable: safeAffordable, executed };
}

export function getCraftableRecipes(
  inventory: InventorySystem,
  research: ResearchSystem,
  godMode = false
): Array<{ recipe: CraftingRecipe; maxBatches: number }> {
  const out: Array<{ recipe: CraftingRecipe; maxBatches: number }> = [];
  for (const recipe of CRAFTING_RECIPES) {
    const check = canCraftRecipe(recipe.id, inventory, research, 1, godMode);
    if (!check.canCraft) continue;
    const maxBatches = getMaxCraftableCount(recipe, inventory, godMode);
    if (maxBatches > 0) {
      out.push({ recipe, maxBatches });
    }
  }
  return out;
}

/**
 * Recycles/trashes an item stack, refunding Math.floor(req * 0.5) of its raw crafting
 * ingredients (so an ingredient requirement of 1 refunds 0). Raw/uncrafted items
 * are discarded cleanly for 0 refund.
 */
export function recycleItemStack(
  item: InventoryItem | null | undefined,
  bag: InventorySystem
): { recycled: boolean; refunded: Array<{ itemId: string; amount: number }> } {
  if (!item || !Number.isFinite(item.stackCount) || item.stackCount <= 0) {
    return { recycled: false, refunded: [] };
  }
  const recipe = CRAFTING_RECIPES.find((r) => r.outputItemId === item.itemId);
  if (!recipe || recipe.outputAmount <= 0) {
    return { recycled: true, refunded: [] };
  }

  const batches = item.stackCount / recipe.outputAmount;
  const refunded: Array<{ itemId: string; amount: number }> = [];
  for (const ing of recipe.ingredients) {
    if (!Number.isFinite(ing.amount) || ing.amount <= 0) continue;
    const refundAmount = Math.floor(ing.amount * batches * 0.5);
    if (refundAmount > 0) {
      const meta = ALL_REGISTERED_ITEMS.find((x) => x.itemId === ing.itemId);
      bag.addItem({
        itemId: ing.itemId,
        name: meta?.name ?? ing.itemId,
        icon: meta?.icon ?? '▪',
        stackCount: refundAmount,
        maxStack: UNLIMITED_MAX_STACK,
        category: meta?.category ?? 'resource',
        toolId: meta?.toolId,
        uValue: meta?.uValue,
      });
      refunded.push({ itemId: ing.itemId, amount: refundAmount });
    }
  }
  return { recycled: true, refunded };
}

