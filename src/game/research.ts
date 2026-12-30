import { PowerGrid } from '../simulation/powerSystem.ts';

export const DEFAULT_RESEARCH_COST_EXPONENT = 1.2;
export const DEFAULT_BASE_ENERGY_COST_J = 10_000; // 10 kJ per initial point
export const DEFAULT_BASE_POWER_THRESHOLD_W = 250; // 250 W for first auto RP, scaled ^1.2

export type Tier1NodeId =
  | 'wood_combustion'
  | 'waterwheel_power'
  | 'mining_efficiency'
  | 'concrete_batching'
  | 'thermal_insulation'
  | 'housing_trade'
  | 'pressurized_steam'
  | 'sluice_refining'
  | 'stone_milling'
  | 'grinder_crushing'
  | 'ore_crushing_smelting'
  | 'electrolysis_refining';

export interface ResearchNodeDef {
  id: Tier1NodeId;
  tier: 1;
  name: string;
  description: string;
  pointCost: number;
  prerequisites: Tier1NodeId[];
  unlocksLabel: string;
}

export const TIER1_RESEARCH_NODES: ResearchNodeDef[] = [
  {
    id: 'wood_combustion',
    tier: 1,
    name: 'Wood Combustion & Basic Boilers',
    description: 'Unlocks fast-heating wood fuel loops and early firebox/boiler operation.',
    pointCost: 1,
    prerequisites: [],
    unlocksLabel: 'Wood Fuel & Basic Boilers',
  },
  {
    id: 'waterwheel_power',
    tier: 1,
    name: 'Hydro-Mechanical Waterwheel',
    description: 'Unlocks Waterwheel to harvest falling water & condensed rain into electricity.',
    pointCost: 2,
    prerequisites: ['wood_combustion'],
    unlocksLabel: 'Waterwheel (up to 2.4 kW)',
  },
  {
    id: 'mining_efficiency',
    tier: 1,
    name: 'Kinetic Mining & Yield',
    description: 'Increases bare-handed gathering speed, radius, and stone/ore yield without needing a pickaxe.',
    pointCost: 2,
    prerequisites: ['wood_combustion'],
    unlocksLabel: '+Mining Speed & 3× Stone Yield',
  },
  {
    id: 'concrete_batching',
    tier: 1,
    name: 'Concrete Batching',
    description: 'Unlocks crafting Concrete blocks (U = 2.15 W/(m²·K)) from Limestone, Sand/Gravel, and Water.',
    pointCost: 2,
    prerequisites: ['wood_combustion'],
    unlocksLabel: 'Concrete Recipe (U = 2.15)',
  },
  {
    id: 'thermal_insulation',
    tier: 1,
    name: 'Thermal Insulation',
    description: 'Unlocks Insulation Blocks (U = 0.2 W/(m²·K)) for low-loss thermal walls.',
    pointCost: 2,
    prerequisites: ['concrete_batching'],
    unlocksLabel: 'Insulation Block (U = 0.2)',
  },
  {
    id: 'housing_trade',
    tier: 1,
    name: 'Housing & Trade',
    description: 'Unlocks Terraria-style NPC housing deeds and starter merchant villagers.',
    pointCost: 2,
    prerequisites: ['wood_combustion'],
    unlocksLabel: 'NPC Housing & Merchants',
  },
  {
    id: 'pressurized_steam',
    tier: 1,
    name: 'Tier 2 Gate: Pressurized Steam',
    description: 'Prepares transition from early wood boilers to high-capacity coal boilers and steam turbines.',
    pointCost: 4,
    prerequisites: ['concrete_batching', 'thermal_insulation'],
    unlocksLabel: 'Tier 2 Steam & Coal Gate',
  },
  {
    id: 'sluice_refining',
    tier: 1,
    name: 'Tier 1 Refining: Sluice Gravity Trap',
    description: 'Unlocks Sluice Box channels to wash Dirt/Sand and trap dense Gold Dust into Gold Basins.',
    pointCost: 1,
    prerequisites: ['wood_combustion'],
    unlocksLabel: 'Sluice Box (2×1)',
  },
  {
    id: 'stone_milling',
    tier: 1,
    name: 'Early Stone Milling',
    description: 'Unlocks the Stone Mill (works passively at 0 W on gravity-fed stone, or faster with power) and Crushed Stone.',
    pointCost: 1,
    prerequisites: [],
    unlocksLabel: 'Stone Mill & Crushed Stone',
  },
  {
    id: 'grinder_crushing',
    tier: 1,
    name: 'Powered Grinder (200–2000 W)',
    description: 'Unlocks the Grinder (200–2000 W power-scaled throughput) and Fine Stone.',
    pointCost: 1,
    prerequisites: ['stone_milling'],
    unlocksLabel: 'Grinder & Fine Stone',
  },
  {
    id: 'ore_crushing_smelting',
    tier: 1,
    name: 'Tier 2 Refining: Crushing & 1064 °C Smelting',
    description: 'Unlocks Rock Crusher to pulverize Stone/Ores into Crushed Ore for high-temp slag separation.',
    pointCost: 3,
    prerequisites: ['concrete_batching', 'sluice_refining'],
    unlocksLabel: 'Rock Crusher (450 W)',
  },
  {
    id: 'electrolysis_refining',
    tier: 1,
    name: 'Tier 3 Refining: Electrolysis Cell',
    description: 'Unlocks high-power Electrolysis Cells (1200 W) to refine Crushed Ore into pure Gold Nuggets.',
    pointCost: 5,
    prerequisites: ['pressurized_steam', 'ore_crushing_smelting'],
    unlocksLabel: 'Electrolysis Cell (1200 W)',
  },
];

export interface ResearchSaveState {
  researchPoints: number;
  totalPointsPurchased: number;
  maxPowerProducedEver?: number;
  unlockedNodeIds: string[];
}

export class ResearchSystem {
  researchPoints = 0;
  totalPointsPurchased = 0;
  maxPowerProducedEver = 0;
  readonly unlockedNodeIds = new Set<string>();
  baseEnergyCostJ: number;
  basePowerThresholdW: number;
  researchCostExponent: number;

  constructor(
    baseEnergyCostJ = DEFAULT_BASE_ENERGY_COST_J,
    researchCostExponent = DEFAULT_RESEARCH_COST_EXPONENT,
    basePowerThresholdW = DEFAULT_BASE_POWER_THRESHOLD_W
  ) {
    this.baseEnergyCostJ = Math.max(100, Number.isFinite(baseEnergyCostJ) ? baseEnergyCostJ : DEFAULT_BASE_ENERGY_COST_J);
    this.basePowerThresholdW = Math.max(
      10,
      Number.isFinite(basePowerThresholdW) ? basePowerThresholdW : DEFAULT_BASE_POWER_THRESHOLD_W
    );
    this.researchCostExponent = Math.max(
      1.0,
      Number.isFinite(researchCostExponent) ? researchCostExponent : DEFAULT_RESEARCH_COST_EXPONENT
    );
  }

  /**
   * Marginal energy cost (Joules) for purchasing the (n+1)-th Research Point:
   * costForPoint(n) = baseEnergyCostJ * (n + 1) ^ researchCostExponent (default 1.2)
   */
  costForPoint(n = this.totalPointsPurchased): number {
    const idx = Math.max(0, Number.isFinite(n) ? Math.floor(n) : 0);
    const raw = this.baseEnergyCostJ * Math.pow(idx + 1, this.researchCostExponent);
    return Number.isFinite(raw) ? Math.max(1, Math.round(raw)) : this.baseEnergyCostJ;
  }

  /**
   * Power output threshold (Watts) required to automatically award the (n+1)-th Research Point:
   * powerThresholdForPoint(n) = basePowerThresholdW * (n + 1) ^ researchCostExponent (default 1.2)
   */
  powerThresholdForPoint(n = this.totalPointsPurchased): number {
    const idx = Math.max(0, Number.isFinite(n) ? Math.floor(n) : 0);
    const raw = this.basePowerThresholdW * Math.pow(idx + 1, this.researchCostExponent);
    return Number.isFinite(raw) ? Math.max(1, Math.round(raw)) : this.basePowerThresholdW;
  }

  /**
   * Automatically awards at most 1 Research Point per step when totalGeneratedWatts
   * reaches the ^1.2-scaled threshold for the next point.
   */
  stepAutoResearchFromPower(totalGeneratedWatts: number): { awarded: number; nextThresholdW: number } {
    const watts = Number.isFinite(totalGeneratedWatts) ? Math.max(0, totalGeneratedWatts) : 0;
    this.maxPowerProducedEver = Math.max(this.maxPowerProducedEver, watts);
    const threshold = this.powerThresholdForPoint(this.totalPointsPurchased);
    if (watts >= threshold) {
      this.researchPoints += 1;
      this.totalPointsPurchased += 1;
      return { awarded: 1, nextThresholdW: this.powerThresholdForPoint(this.totalPointsPurchased) };
    }
    return { awarded: 0, nextThresholdW: threshold };
  }

  getNextResearchPowerProgress(): { peakW: number; requiredW: number; ratio: number } {
    const peakW = Number.isFinite(this.maxPowerProducedEver) ? Math.max(0, this.maxPowerProducedEver) : 0;
    const rawReq = this.powerThresholdForPoint(this.totalPointsPurchased);
    const requiredW = Number.isFinite(rawReq) && rawReq > 0 ? rawReq : DEFAULT_BASE_POWER_THRESHOLD_W;
    const ratio = Math.max(0, Math.min(1, peakW / requiredW));
    return { peakW, requiredW, ratio };
  }

  /**
   * Converts generated electrical energy from a PowerGrid into 1 Research Point.
   * Never leaves negative balances on the grid.
   */
  buyResearchPoint(grid: PowerGrid): boolean {
    const costJ = this.costForPoint(this.totalPointsPurchased);
    if (!grid.consumeEnergyJ(costJ)) return false;
    this.researchPoints += 1;
    this.totalPointsPurchased += 1;
    return true;
  }

  isUnlocked(nodeId: string): boolean {
    return this.unlockedNodeIds.has(nodeId);
  }

  hasMetPrerequisites(nodeId: string): boolean {
    const node = TIER1_RESEARCH_NODES.find((n) => n.id === nodeId);
    if (!node) return false;
    for (const req of node.prerequisites) {
      if (!this.unlockedNodeIds.has(req)) return false;
    }
    return true;
  }

  getUnmetPrerequisites(nodeId: string): Tier1NodeId[] {
    const node = TIER1_RESEARCH_NODES.find((n) => n.id === nodeId);
    if (!node) return [];
    return node.prerequisites.filter((req) => !this.unlockedNodeIds.has(req));
  }

  canUnlockNode(nodeId: string): boolean {
    if (this.unlockedNodeIds.has(nodeId)) return false;
    const node = TIER1_RESEARCH_NODES.find((n) => n.id === nodeId);
    if (!node) return false;
    if (this.researchPoints < node.pointCost) return false;
    return this.hasMetPrerequisites(nodeId);
  }

  unlockNode(nodeId: string): boolean {
    if (!this.canUnlockNode(nodeId)) return false;
    const node = TIER1_RESEARCH_NODES.find((n) => n.id === nodeId)!;
    this.researchPoints = Math.max(0, this.researchPoints - node.pointCost);
    this.unlockedNodeIds.add(nodeId);
    return true;
  }

  unlockAll(): void {
    for (const n of TIER1_RESEARCH_NODES) {
      this.unlockedNodeIds.add(n.id);
    }
  }

  reset(): void {
    this.researchPoints = 0;
    this.totalPointsPurchased = 0;
    this.maxPowerProducedEver = 0;
    this.unlockedNodeIds.clear();
  }

  toJSON(): ResearchSaveState {
    return {
      researchPoints: this.researchPoints,
      totalPointsPurchased: this.totalPointsPurchased,
      maxPowerProducedEver: Number.isFinite(this.maxPowerProducedEver) ? Math.max(0, this.maxPowerProducedEver) : 0,
      unlockedNodeIds: Array.from(this.unlockedNodeIds),
    };
  }

  fromJSON(data?: Partial<ResearchSaveState>): void {
    this.reset();
    if (!data) return;
    this.researchPoints = Math.max(0, Number.isFinite(data.researchPoints) ? Math.floor(data.researchPoints!) : 0);
    this.totalPointsPurchased = Math.max(
      0,
      Number.isFinite(data.totalPointsPurchased) ? Math.floor(data.totalPointsPurchased!) : 0
    );
    this.maxPowerProducedEver =
      typeof data.maxPowerProducedEver === 'number' && Number.isFinite(data.maxPowerProducedEver)
        ? Math.max(0, data.maxPowerProducedEver)
        : 0;
    if (Array.isArray(data.unlockedNodeIds)) {
      for (const id of data.unlockedNodeIds) {
        this.unlockedNodeIds.add(id);
      }
      // Prune any legacy nodes whose prerequisites are not unlocked
      let changed = true;
      while (changed) {
        changed = false;
        for (const id of Array.from(this.unlockedNodeIds)) {
          if (!this.hasMetPrerequisites(id)) {
            this.unlockedNodeIds.delete(id);
            changed = true;
          }
        }
      }
    }
  }
}

export const TIER0_FREE_TOOLS = new Set<string>([
  'HAND',
  'HAND_CRANK',
  'COPPER_WIRE',
  'FLINT_AND_STEEL',
  'WOOD_BLOCK',
  'STONE_BLOCK',
  'DIRT_BLOCK',
  'SAND_BLOCK',
  'LEAVES_BLOCK',
  'SAPLING',
  'RAW_WOOD',
  'DEMOLISH',
  'COAL_BLOCK',
  'GOLD_BASIN',
  'GOLD_SHOP',
  'GOLD_DUST',
  'LOOSE_STONE',
  'STORAGE_ZONE_BRUSH',
]);

export const GOD_ONLY_TOOLS = new Set<string>([
  'WATER_BRUSH',
  'WATER_SOURCE',
]);

export const TOOL_RESEARCH_REQUIREMENTS: Record<string, Tier1NodeId> = {
  BURNER: 'wood_combustion',
  CONVEYOR: 'wood_combustion',
  LAUNCHER: 'wood_combustion',
  FILTER: 'wood_combustion',
  WATERWHEEL: 'waterwheel_power',
  SLUICE_BOX: 'sluice_refining',
  SHAKER: 'sluice_refining',
  COLLECTOR: 'sluice_refining',
  STONE_MILL: 'stone_milling',
  CRUSHED_STONE: 'stone_milling',
  GRINDER: 'grinder_crushing',
  FINE_STONE: 'grinder_crushing',
  SEAL_WALL: 'concrete_batching',
  AIRLOCK: 'housing_trade',
  INSULATION_BLOCK: 'thermal_insulation',
  SUPER_INSULATION_BLOCK: 'thermal_insulation',
  STEEL_BLOCK: 'thermal_insulation',
  COPPER_BLOCK: 'thermal_insulation',
  INSULATED_TANK: 'thermal_insulation',
  ROCK_CRUSHER: 'ore_crushing_smelting',
  CRUSHED_ORE: 'ore_crushing_smelting',
  GOLD_NUGGET: 'ore_crushing_smelting',
  ELECTROLYSIS_CELL: 'electrolysis_refining',
  PUMP: 'pressurized_steam',
  PIPE: 'pressurized_steam',
  DUCT: 'pressurized_steam',
  VALVE: 'pressurized_steam',
  NOZZLE: 'pressurized_steam',
  LIQUID_VENT: 'pressurized_steam',
  BLOWER: 'pressurized_steam',
  ONE_WAY_VALVE: 'pressurized_steam',
  WIND_TURBINE: 'pressurized_steam',
  ELECTRIC_HEATER: 'pressurized_steam',
  STEAM_TURBINE: 'pressurized_steam',
  KINETIC_PRESS: 'pressurized_steam',
  EXPLOSIVE_LAUNCHER: 'pressurized_steam',
  FLAMETHROWER: 'pressurized_steam',
};

export function isToolUnlockedByResearch(
  toolId: string,
  research: ResearchSystem,
  godMode = false
): boolean {
  if (godMode) return true;
  if (TIER0_FREE_TOOLS.has(toolId)) return true;
  if (GOD_ONLY_TOOLS.has(toolId)) return false;
  const reqNode = TOOL_RESEARCH_REQUIREMENTS[toolId];
  if (reqNode) {
    return research.isUnlocked(reqNode);
  }
  return false;
}

