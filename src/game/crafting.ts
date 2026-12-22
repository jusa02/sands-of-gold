import { InventorySystem } from './inventory.ts';
import { ResearchSystem } from './research.ts';

export interface FuelProfile {
  itemId: string;
  name: string;
  burnHeatW: number;
  burnDurationS: number;
  energyDensityJ: number;
}

export const FUEL_PROFILES: Record<'wood_log' | 'COAL', FuelProfile> = {
  wood_log: {
    itemId: 'wood_log',
    name: 'Wood Log',
    burnHeatW: 16_000, // Heats water/boilers faster initially
    burnDurationS: 18, // Shorter burn time
    energyDensityJ: 288_000,
  },
  COAL: {
    itemId: 'COAL',
    name: 'Coal',
    burnHeatW: 11_000, // Steady sustained heat
    burnDurationS: 60, // Slower-burning, higher capacity
    energyDensityJ: 660_000,
  },
};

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
    id: 'wooden_pickaxe_craft',
    name: 'Wooden Pickaxe',
    outputItemId: 'wooden_pickaxe',
    outputName: 'Wood Pick',
    outputIcon: '⛏',
    outputAmount: 1,
    outputMaxStack: 1,
    outputCategory: 'tool',
    outputToolId: 'WOODEN_PICKAXE',
    ingredients: [{ itemId: 'wood_log', amount: 3 }],
  },
  {
    id: 'wood_block_craft',
    name: 'Wood Block',
    outputItemId: 'wood_block',
    outputName: 'Wood Block',
    outputIcon: '🪵',
    outputAmount: 4,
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
      { itemId: 'stone', amount: 2 },
      { itemId: 'sand_gravel', amount: 2 },
      { itemId: 'water', amount: 1 },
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
      { itemId: 'sand_gravel', amount: 2 },
      { itemId: 'quartz_silicon', amount: 1 },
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
      { itemId: 'insulation_block', amount: 2 },
      { itemId: 'lead_ore', amount: 1 },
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
  const leftover = inventory.addItem({
    itemId: recipe.outputItemId,
    name: recipe.outputName,
    icon: recipe.outputIcon,
    stackCount: totalOut,
    maxStack: recipe.outputMaxStack ?? 999,
    category: recipe.outputCategory,
    toolId: recipe.outputToolId,
    uValue: recipe.outputUValue,
  });
  const added = totalOut - leftover;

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
