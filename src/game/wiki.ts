import { ALL_REGISTERED_ITEMS, type InventoryItem } from './inventory.ts';
import { FUEL_PROFILES } from './crafting.ts';
import { computeBlockMaxHp } from '../simulation/blockHealth.ts';
import { EXPLOSIVE_AREA_TIERS, EXPLOSIVE_DAMAGE_TIERS } from '../simulation/explosiveLauncher.ts';
import { AIR_STEAM_THRESHOLD_TEMP_C, AIR_STEAM_THRESHOLD_TEMP_K } from '../simulation/gasPhysics.ts';
import {
  STEAM_SPECIFIC_HEAT,
  WALL_MATERIALS,
  WATER_BOILING_TEMP_K,
  WATER_LATENT_HEAT_VAPORIZATION,
  WATER_SPECIFIC_HEAT,
} from '../simulation/insulation.ts';
import { DEFAULT_AIR_COOLING_DAMPING, P_BASE_BAR, T_BASE_K } from '../simulation/gasPhysics.ts';
import { CALCINATION_TEMP_C, LEAF_IGNITION_TEMP_C, WOOD_IGNITION_TEMP_C } from '../simulation/firstFireConcrete.ts';
import { HAND_CRANK_DEFAULT_WATTS, WATERWHEEL_MAX_WATTS } from '../simulation/earlyGenerators.ts';
import {
  SAPLING_BASE_GROW_SECONDS,
  SAPLING_DROP_CHANCE,
  SAPLING_MAX_TEMP_C,
  SAPLING_MIN_TEMP_C,
  SAPLING_MOISTURE_MULTIPLIER,
} from '../simulation/treeFarming.ts';

export type WikiCategory =
  | 'Blocks & Insulation'
  | 'Fluids & Pipes'
  | 'Heat & Fuels'
  | 'Power & Storage'
  | 'Weapons'
  | 'Tools'
  | 'Resources';

export const WIKI_CATEGORIES: WikiCategory[] = [
  'Blocks & Insulation',
  'Fluids & Pipes',
  'Heat & Fuels',
  'Power & Storage',
  'Weapons',
  'Tools',
  'Resources',
];

export interface WikiStat {
  label: string;
  value: string;
}

export type WikiUnlockRequirement =
  | 'always'
  | {
      researchId?: string;
      itemId?: string;
      anyResearchIds?: string[];
      anyItemIds?: string[];
    };

export interface WikiVisibilityContext {
  unlockedResearchIds: ReadonlySet<string>;
  ownedItemIds?: ReadonlySet<string>;
  godMode?: boolean;
}

export interface WikiEntry {
  id: string;
  name: string;
  icon: string;
  category: WikiCategory;
  summary: string;
  howToUse: string[];
  interactions: string[];
  warnings: string[];
  relatedIds: string[];
  keywords?: string[];
  unlockRequirement?: WikiUnlockRequirement;
  getLiveStats: () => WikiStat[];
}

function formatUValue(u: number | null | undefined): string {
  if (u === null || u === undefined || !Number.isFinite(u)) return 'N/A';
  return `${u} W/(m²·K)`;
}

function findItemMeta(itemId: string): InventoryItem | undefined {
  return ALL_REGISTERED_ITEMS.find((it) => it.itemId === itemId || it.toolId === itemId);
}

function categoryFromItem(item: InventoryItem): WikiCategory {
  if (item.category === 'block') return 'Blocks & Insulation';
  if (item.category === 'pipe') return 'Fluids & Pipes';
  if (item.category === 'tool' || item.category === 'god') return 'Tools';
  if (item.category === 'resource') return 'Resources';
  if (item.itemId === 'AIR_CANNON' || item.itemId === 'LASER_TURRET') return 'Weapons';
  return 'Power & Storage';
}

const WIKI_ENTRIES_MAP: Record<string, WikiEntry> = {
  SEAL_WALL: {
    id: 'SEAL_WALL',
    name: 'Concrete Block',
    icon: '▓',
    category: 'Blocks & Insulation',
    summary: 'Heavy structural wall block that seals rooms for air pressure, steam containment, and baseline thermal barriers.',
    howToUse: [
      'Select from the hotbar and left-drag to build sealed chambers, roofs, or furnace walls.',
      'Combine with Airlocks to enter pressurized rooms without venting.',
    ],
    interactions: [
      'Blocks airflow and holds pressure differentials across rooms.',
      'Conducts heat using its U-value; stack with Insulation Blocks in series (R = sum(1/U)) to cut heat loss.',
    ],
    warnings: [
      'Moderate thermal conductivity compared to Insulation Blocks—rooms will cool faster unless insulated.',
    ],
    relatedIds: ['insulation_block', 'AIRLOCK', 'BLOWER', 'VALVE'],
    keywords: ['concrete', 'wall', 'seal', 'u-value', 'insulation', 'pressure'],
    getLiveStats: () => {
      const mat = WALL_MATERIALS.CONCRETE;
      return [
        { label: 'U-Value', value: formatUValue(mat?.uValue) },
        { label: 'Heat Capacity', value: `${mat?.heatCapacity ?? 1050} J/K` },
        { label: 'Attenuation', value: `${Math.round((mat?.attenuationFactor ?? 0.67) * 100)}% / layer` },
        { label: 'Max Stack', value: `${findItemMeta('SEAL_WALL')?.maxStack ?? 999}` },
      ];
    },
  },

  insulation_block: {
    id: 'insulation_block',
    name: 'Insulation Block',
    icon: '🧱',
    category: 'Blocks & Insulation',
    summary: 'Low-conductivity thermal barrier engineered to trap heat inside boilers, kilns, and heated habitats.',
    howToUse: [
      'Line the exterior or interior of a Concrete shell to drastically reduce conductive heat loss.',
      'Stack multiple layers for series thermal resistance: U_eff = 1 / sum(1 / U_i).',
    ],
    interactions: [
      'Combines in series with Concrete and Stone walls to lower outer surface temperature.',
      'Seals air pressure just like structural Concrete.',
    ],
    warnings: [
      'Lower heat capacity than Concrete—rely on an active heat sink or vents if internal fire runs continuously.',
    ],
    relatedIds: ['SEAL_WALL', 'ELECTRIC_HEATER', 'BURNER', 'STEAM_TURBINE'],
    keywords: ['insulation', 'u-value', 'thermal', 'r-value', 'heat retention'],
    getLiveStats: () => {
      const mat = WALL_MATERIALS.INSULATION;
      return [
        { label: 'U-Value', value: formatUValue(mat?.uValue) },
        { label: 'Heat Capacity', value: `${mat?.heatCapacity ?? 450} J/K` },
        { label: 'Insulation Factor', value: `${mat?.insulationFactor ?? 3.5} R` },
        { label: 'Attenuation', value: `${Math.round((mat?.attenuationFactor ?? 0.35) * 100)}% / layer` },
      ];
    },
  },

  super_insulation_block: {
    id: 'super_insulation_block',
    name: 'Super Insulation Block',
    icon: '🛡',
    category: 'Blocks & Insulation',
    summary: 'Aerogel-grade thermal barrier with 4x the thermal resistance of standard Insulation Blocks (U = 0.05 W/(m²·K)).',
    howToUse: [
      'Use around extreme-temperature reactors, boilers, or heated rooms where minimal heat loss is critical.',
      'Combines in series with Concrete, Steel, Copper, and standard Insulation (R_total = sum(1 / U_i)).',
    ],
    interactions: [
      'Reduces conductive heat flux by 4x compared to standard Insulation Blocks.',
      'Seals air pressure cleanly inside high-retention chambers.',
    ],
    warnings: [
      'Extremely low heat loss means internal fires or heaters will stabilize at higher equilibrium temperatures.',
    ],
    relatedIds: ['insulation_block', 'SEAL_WALL', 'steel_block', 'copper_block'],
    keywords: ['super insulation', 'aerogel', 'insulation', 'u-value', 'thermal', 'r-value'],
    getLiveStats: () => {
      const mat = WALL_MATERIALS.SUPER_INSULATION;
      return [
        { label: 'U-Value', value: formatUValue(mat?.uValue) },
        { label: 'Conductivity (k)', value: `${mat?.thermalConductivity ?? 0.015} W/(m·K)` },
        { label: 'Insulation Factor', value: `${mat?.insulationFactor ?? 14.0} R` },
        { label: 'Attenuation', value: `${Math.round((mat?.attenuationFactor ?? 0.12) * 100)}% / layer` },
      ];
    },
  },

  steel_block: {
    id: 'steel_block',
    name: 'Steel Block',
    icon: '▣',
    category: 'Blocks & Insulation',
    summary: 'Heavy structural metal wall with high thermal conductivity and strength for boilers, heat exchangers, and high-pressure shells.',
    howToUse: [
      'Place from the hotbar to build conductive boiler walls or structural bulkheads.',
      'Heat Steel above 100 °C and pour Water on top to boil it into Steam.',
    ],
    interactions: [
      'Conducts heat much faster than Concrete or Insulation.',
      'Tracks its own temperature (K) using density × specificHeat and cools when boiling Water.',
    ],
    warnings: [
      'High U-value means heat escapes rapidly unless backed by Insulation Blocks.',
    ],
    relatedIds: ['copper_block', 'SEAL_WALL', 'insulation_block', 'WATER_BRUSH'],
    keywords: ['steel', 'metal', 'conductivity', 'u-value', 'heat', 'boil'],
    getLiveStats: () => {
      const mat = WALL_MATERIALS.STEEL;
      return [
        { label: 'U-Value', value: formatUValue(mat?.uValue) },
        { label: 'Conductivity (k)', value: `${mat?.thermalConductivity ?? 50} W/(m·K)` },
        { label: 'Specific Heat (Cp)', value: `${mat?.specificHeat ?? 500} J/(kg·K)` },
        { label: 'Density', value: `${mat?.density ?? 7850} kg/m³` },
      ];
    },
  },

  copper_block: {
    id: 'copper_block',
    name: 'Copper Block',
    icon: '🟧',
    category: 'Blocks & Insulation',
    summary: 'Ultra-conductive heat-exchanger block that transfers thermal energy dramatically faster than Steel or Concrete.',
    howToUse: [
      'Place between a Burner/Firebox and a Water basin to rapidly transfer heat and boil Water into Steam.',
    ],
    interactions: [
      'Highest thermal conductivity (400 W/(m·K)) of all structural blocks.',
      'Cools proportionally as it transfers latent heat to boil Water on top of it.',
    ],
    warnings: [
      'Poor thermal insulator—use Insulation Blocks on outer walls to prevent heat loss.',
    ],
    relatedIds: ['steel_block', 'BURNER', 'STEAM', 'insulation_block'],
    keywords: ['copper', 'metal', 'heat exchanger', 'conductivity', 'u-value', 'boil'],
    getLiveStats: () => {
      const mat = WALL_MATERIALS.COPPER;
      return [
        { label: 'U-Value', value: formatUValue(mat?.uValue) },
        { label: 'Conductivity (k)', value: `${mat?.thermalConductivity ?? 400} W/(m·K)` },
        { label: 'Specific Heat (Cp)', value: `${mat?.specificHeat ?? 385} J/(kg·K)` },
        { label: 'Density', value: `${mat?.density ?? 8930} kg/m³` },
      ];
    },
  },

  AIRLOCK: {
    id: 'AIRLOCK',
    name: 'Airlock / Blast Door',
    icon: '🚪',
    category: 'Blocks & Insulation',
    summary: 'Toggleable pressure-rated door that lets players pass while keeping pressurized or superheated rooms sealed.',
    howToUse: [
      'Place inside a Concrete or Insulation wall opening.',
      'Toggle open/closed to equalize pressure or isolate a chamber.',
    ],
    interactions: [
      'When closed, blocks airflow and maintains ΔP across rooms.',
      'When open, subsonic/choked airflow equalizes pressure and mixes air temperatures.',
    ],
    warnings: [
      'Opening an airlock on a high-pressure hot room triggers rapid venting and sudden temperature mixing.',
    ],
    relatedIds: ['SEAL_WALL', 'VALVE', 'BLOWER', 'DUCT'],
    keywords: ['door', 'hatch', 'seal', 'pressure'],
    getLiveStats: () => [
      { label: 'Seal Mode', value: 'Toggleable' },
      { label: 'Discharge Coeff (Cd)', value: '0.62' },
      { label: 'Max Stack', value: `${findItemMeta('AIRLOCK')?.maxStack ?? 99}` },
    ],
  },

  BLOWER: {
    id: 'BLOWER',
    name: 'Overpressure Blower',
    icon: '➤',
    category: 'Power & Storage',
    summary: 'Zero-heat directional blower that generates overpressure along its facing axis without heating air or tiles.',
    howToUse: [
      'Press R before placing to cycle facing direction (Right / Down / Left / Up).',
      'Mount in a sealed wall to pressurize a target room or push gas through ducts without adding heat.',
    ],
    interactions: [
      'Produces zero heat (no thermal delta on adjacent air or solid tiles).',
      'Raises local air pressure (kPa) in its facing direction up to 5000 kPa.',
    ],
    warnings: [
      'Throughput drops against extreme backpressure; pair with a Relief Valve.',
    ],
    relatedIds: ['DUCT', 'VALVE', 'NOZZLE', 'SEAL_WALL'],
    keywords: ['compressor', 'fan', 'pressure', 'airflow', 'zero-heat', 'overpressure'],
    getLiveStats: () => [
      { label: 'Power Draw', value: '600 W' },
      { label: 'Heat Output', value: '0 W (Heat-Free)' },
      { label: 'Max Boost', value: '+5000 kPa (50 bar)' },
      { label: 'Directional', value: '4-Way (R)' },
    ],
  },

  DUCT: {
    id: 'DUCT',
    name: 'Pressure / Thermal Duct',
    icon: '═',
    category: 'Fluids & Pipes',
    summary: 'Insulated airflow channel for routing pressurized hot or cold air between rooms without leaking to the weather.',
    howToUse: [
      'Connect between a Blower, heated chamber, and Nozzle or Valve.',
      'Run through walls to transfer hot gas without breaching room seals.',
    ],
    interactions: [
      'Carries pressure differentials and air temperature across rooms.',
      'Protected from ambient rain/wind cooling.',
    ],
    warnings: [
      'Unconnected duct ends vent directly into the surrounding space.',
    ],
    relatedIds: ['BLOWER', 'VALVE', 'NOZZLE', 'PIPE'],
    keywords: ['duct', 'airflow', 'pressure', 'ventilation'],
    getLiveStats: () => [
      { label: 'Conductance', value: 'High (Insulated)' },
      { label: 'Discharge Coeff (Cd)', value: '0.62' },
      { label: 'Max Stack', value: `${findItemMeta('DUCT')?.maxStack ?? 999}` },
    ],
  },

  VALVE: {
    id: 'VALVE',
    name: 'Pressure Relief Valve',
    icon: '⋈',
    category: 'Fluids & Pipes',
    summary: 'Controls one-way or threshold-based gas venting to prevent overpressure bursts and direct steam/hot air.',
    howToUse: [
      'Place in a wall or duct line; press R to flip flow direction.',
      'Use to vent excess kPa safely into turbines, water tanks, or outdoors.',
    ],
    interactions: [
      'Passes subsonic and choked orifice flow proportional to ΔP and opening area.',
      'Below 0 °C, moisture can freeze a valve shut if unheated.',
    ],
    warnings: [
      'A frozen or blocked valve in a fired vessel can cause overpressure rupture.',
    ],
    relatedIds: ['DUCT', 'NOZZLE', 'AIRLOCK', 'STEAM_TURBINE'],
    keywords: ['valve', 'relief', 'overpressure', 'vent', 'freeze'],
    getLiveStats: () => [
      { label: 'Discharge Coeff (Cd)', value: '0.62' },
      { label: 'Base Pressure', value: `${P_BASE_BAR} bar` },
      { label: 'Freeze Risk', value: '< 0 °C' },
    ],
  },

  NOZZLE: {
    id: 'NOZZLE',
    name: 'Diffuser / Nozzle',
    icon: '⟐',
    category: 'Fluids & Pipes',
    summary: 'Focuses pressurized hot air or steam into a directional jet aimed at water basins or turbines.',
    howToUse: [
      'Attach to the output of a Duct or Blower facing a Water surface or Turbine.',
      'Press R to rotate aim direction.',
    ],
    interactions: [
      'Concentrates convective heat transfer onto liquid surfaces to accelerate boiling.',
    ],
    warnings: [
      'Requires positive ΔP upstream to maintain jet velocity.',
    ],
    relatedIds: ['DUCT', 'BLOWER', 'WATER_BRUSH', 'STEAM_TURBINE'],
    keywords: ['nozzle', 'jet', 'steam', 'boil'],
    getLiveStats: () => [
      { label: 'Jet Focus', value: 'Directional' },
      { label: 'Discharge Coeff (Cd)', value: '0.62' },
      { label: 'Max Stack', value: `${findItemMeta('NOZZLE')?.maxStack ?? 99}` },
    ],
  },

  PIPE: {
    id: 'PIPE',
    name: 'Liquid Pipe',
    icon: '║',
    category: 'Fluids & Pipes',
    summary: 'Transports Water between a Pump and a Liquid Vent without spilling across terrain.',
    howToUse: [
      'Connect a Pump submerged in Water to a Liquid Vent using contiguous Pipe tiles.',
    ],
    interactions: [
      'Carries liquid water across solid walls and elevation changes.',
    ],
    warnings: [
      'Water inside unheated pipes can freeze below 0 °C in winter.',
    ],
    relatedIds: ['PUMP', 'LIQUID_VENT', 'WATER_BRUSH', 'CONDENSER'],
    keywords: ['pipe', 'water', 'plumbing', 'vessel'],
    getLiveStats: () => [
      { label: 'Medium', value: 'Liquid Water' },
      { label: 'Max Stack', value: `${findItemMeta('PIPE')?.maxStack ?? 999}` },
    ],
  },

  PUMP: {
    id: 'PUMP',
    name: 'Water Pump',
    icon: '⏏',
    category: 'Fluids & Pipes',
    summary: 'Draws Water from a reservoir into connected Pipes to feed boilers, cooling loops, or washers.',
    howToUse: [
      'Submerge in a Water pool and connect Pipe tiles to its output.',
    ],
    interactions: [
      'Moves liquid mass into pipes; stops cleanly if reservoir is empty or frozen.',
    ],
    warnings: [
      'Cannot pump solid Ice—melt frozen reservoirs first.',
    ],
    relatedIds: ['PIPE', 'LIQUID_VENT', 'WATER_BRUSH'],
    keywords: ['pump', 'water', 'intake'],
    getLiveStats: () => [
      { label: 'Power Draw', value: '60 W' },
      { label: 'Medium', value: 'Water' },
    ],
  },

  LIQUID_VENT: {
    id: 'LIQUID_VENT',
    name: 'Liquid Vent',
    icon: '⌵',
    category: 'Fluids & Pipes',
    summary: 'Outputs Water delivered through connected Pipes into a target basin or boiler.',
    howToUse: [
      'Place at the end of a Pipe network above a basin or cooling pond.',
    ],
    interactions: [
      'Spawns Water pixels that immediately participate in thermal heating, boiling, and sand washing.',
    ],
    warnings: [
      'Overfilling a sealed room without drainage can flood machinery.',
    ],
    relatedIds: ['PIPE', 'PUMP', 'WATER_BRUSH'],
    keywords: ['vent', 'water', 'drain', 'outlet'],
    getLiveStats: () => [
      { label: 'Output', value: 'Liquid Water' },
      { label: 'Max Stack', value: `${findItemMeta('LIQUID_VENT')?.maxStack ?? 99}` },
    ],
  },

  WATER_BRUSH: {
    id: 'WATER_BRUSH',
    name: 'Water & God Mode Brush',
    icon: '💧',
    category: 'Tools',
    summary: 'God Mode tool that spawns or erases Water anywhere in empty space, immediately interacting with heat and boiling.',
    howToUse: [
      'Select from the hotbar or toggle God Water Brush in the top bar.',
      'Left-click/drag in empty air to spawn Water; right-click to erase Water.',
    ],
    interactions: [
      'Water (Cp 4.18) cools hot tiles and extinguishes Fire & Burning Coal.',
      'Heated past 100 °C, Water boils into rising Steam; below 0 °C, it freezes into Ice.',
    ],
    warnings: [
      'Dumping water onto superheated boilers creates sudden Steam pressure spikes.',
    ],
    relatedIds: ['PIPE', 'PUMP', 'STEAM', 'FLAMETHROWER'],
    keywords: ['water', 'godmode', 'brush', 'liquid', 'boil', 'steam'],
    getLiveStats: () => [
      { label: 'Water Specific Heat', value: `${WATER_SPECIFIC_HEAT} J/(kg·K)` },
      { label: 'Latent Heat (Vap.)', value: `${(WATER_LATENT_HEAT_VAPORIZATION / 1000).toFixed(0)} kJ/kg` },
      { label: 'Boiling Point', value: `${(WATER_BOILING_TEMP_K - 273.15).toFixed(0)} °C (${WATER_BOILING_TEMP_K} K)` },
      { label: 'Default Temp', value: `${(T_BASE_K - 273.15).toFixed(0)} °C` },
    ],
  },

  COAL: {
    id: 'COAL',
    name: 'Coal Ore & Fuel',
    icon: '◆',
    category: 'Resources',
    summary: 'Slow-burning fossil fuel mined from underground veins 10–50 tiles below spawn.',
    howToUse: [
      'Dig underground Coal clumps with the Shovel to collect Coal into your bag.',
      'Select Coal from the bag/hotbar to place Coal blocks or feed a Burner / Coal Boiler.',
    ],
    interactions: [
      'Ignites when exposed to Fire, Flamethrower droplets, or temperatures above ignition.',
      'Burns slowly for sustained heat and raises pressure in sealed rooms.',
      'Extinguishes immediately if covered by Water.',
    ],
    warnings: [
      'Burning Coal in a sealed room without a Relief Valve will build high pressure.',
    ],
    relatedIds: ['FLAMETHROWER', 'BURNER', 'COAL_BOILER', 'INSULATION_BLOCK'],
    keywords: ['coal', 'fuel', 'ore', 'burn', 'heat', 'fire'],
    getLiveStats: () => [
      { label: 'Ignition Temp', value: '260 °C (533.15 K)' },
      { label: 'Burn Rate', value: '0.008 kg/s (Slow)' },
      { label: 'Spawn Depth', value: '10–50 tiles below spawn' },
      { label: 'Max Stack', value: `${findItemMeta('COAL')?.maxStack ?? 999}` },
    ],
  },

  BURNER: {
    id: 'BURNER',
    name: 'Burner / Firebox',
    icon: '♨',
    category: 'Heat & Fuels',
    summary: 'Combustion block that emits steady fire and thermal energy to heat air, boilers, and residue.',
    howToUse: [
      'Place beneath a boiler, sealed hot-air chamber, or residue stream.',
      'Pair with Insulation Blocks to retain heat and a Valve to control pressure.',
    ],
    interactions: [
      'Raises local air temperature and pressure via thermal expansion.',
      'Thermal equilibrium and 1.5x air cooling damping prevent runaway flame-temp explosions.',
    ],
    warnings: [
      'Always provide ventilation or relief valves in sealed chambers.',
    ],
    relatedIds: ['COAL', 'FIRE', 'STEAM_TURBINE', 'insulation_block'],
    keywords: ['burner', 'firebox', 'fire', 'heat', 'combustion'],
    getLiveStats: () => [
      { label: 'Air Cooling Damping', value: `${DEFAULT_AIR_COOLING_DAMPING}x` },
      { label: 'Equilibrium Guard', value: 'Active (Loss-bounded)' },
      { label: 'Max Stack', value: `${findItemMeta('BURNER')?.maxStack ?? 99}` },
    ],
  },

  FIRE: {
    id: 'FIRE',
    name: 'Fire & Combustion',
    icon: '🔥',
    category: 'Heat & Fuels',
    summary: 'Active flame plasma that injects bounded thermal power, ignites Coal, and boils nearby Water.',
    howToUse: [
      'Create via Burners, Coal ignition, or the Flamethrower.',
    ],
    interactions: [
      'Heats air and raises pressure in sealed rooms via Gay-Lussac thermal expansion.',
      'Reaches a realistic thermal equilibrium below raw flame temperature due to wall and air losses.',
      'Extinguished by Water; boils Water into Steam.',
    ],
    warnings: [
      'Unmanaged fires in uninsulated rooms lose heat rapidly through walls.',
    ],
    relatedIds: ['COAL', 'FLAMETHROWER', 'BURNER', 'STEAM'],
    keywords: ['fire', 'flame', 'equilibrium', 'heat', 'pressure'],
    getLiveStats: () => [
      { label: 'Flame Core Temp', value: '900 °C (1173.15 K)' },
      { label: 'Air Cooling Damping', value: `${DEFAULT_AIR_COOLING_DAMPING}x` },
      { label: 'Boils Water', value: '>= 100 °C' },
      { label: 'Extinguished By', value: 'Water' },
    ],
  },

  STEAM: {
    id: 'STEAM',
    name: 'Steam',
    icon: '☁',
    category: 'Heat & Fuels',
    summary: 'Rising hot gas formed when Water boils; drives Steam Turbines and condenses back to Water below 5 °C or at the sky ceiling.',
    howToUse: [
      'Channel rising Steam through ducts or shafts into a Steam Turbine.',
      'Use a Condenser to recover liquid Water for closed loops.',
    ],
    interactions: [
      'Rises buoyantly and carries thermal energy upward.',
      'Only condenses back to Water below 5 °C or upon reaching the top of the map.',
      `Open air only converts to or sustains Steam at >= ${AIR_STEAM_THRESHOLD_TEMP_C} °C (${AIR_STEAM_THRESHOLD_TEMP_K} K); liquid Water requires direct contact with a hot solid/material (>= 100 °C) to boil and never boils in air alone.`,
    ],
    warnings: [
      'High-pressure Steam in sealed vessels can burst pipes if relief valves are blocked.',
    ],
    relatedIds: ['STEAM_TURBINE', 'CONDENSER', 'WATER_BRUSH', 'VALVE'],
    keywords: ['steam', 'boil', 'condense', 'turbine', 'gas'],
    getLiveStats: () => [
      { label: 'Steam Specific Heat', value: `${STEAM_SPECIFIC_HEAT} J/(kg·K)` },
      { label: 'Latent Heat (Cond.)', value: `${(WATER_LATENT_HEAT_VAPORIZATION / 1000).toFixed(0)} kJ/kg` },
      { label: 'Air-to-Steam Threshold', value: `>= ${AIR_STEAM_THRESHOLD_TEMP_C} °C (${AIR_STEAM_THRESHOLD_TEMP_K} K)` },
      { label: 'Condense Threshold', value: '< 5 °C or Sky Top' },
      { label: 'Drives', value: 'Steam Turbine' },
    ],
  },

  COAL_BOILER: {
    id: 'COAL_BOILER',
    name: 'Coal Boiler',
    icon: '🏭',
    category: 'Heat & Fuels',
    summary: 'Burns Coal fuel to heat a coupled Water/Steam vessel, raising pressure to drive a Steam Turbine.',
    howToUse: [
      'Supply Coal fuel and Water; route high-pressure Steam output to a Steam Turbine.',
    ],
    interactions: [
      'Converts fuel mass into heat (W) and flue gas.',
      'Includes explicit thermal losses so energy cannot be created from nothing.',
    ],
    warnings: [
      'Running dry or overpressurizing triggers boiler damage/explosion hazards.',
    ],
    relatedIds: ['COAL', 'STEAM_TURBINE', 'CONDENSER', 'VALVE'],
    keywords: ['boiler', 'coal', 'steam', 'power'],
    getLiveStats: () => [
      { label: 'Fuel', value: 'Coal' },
      { label: 'Output', value: 'Pressurized Steam' },
    ],
  },

  WIND_TURBINE: {
    id: 'WIND_TURBINE',
    name: 'Wind Turbine',
    icon: '❋',
    category: 'Power & Storage',
    summary: 'Renewable generator that converts ambient wind speed and air density into electrical power.',
    howToUse: [
      'Place in open sky areas away from solid windblocks.',
      'Pair with Batteries or Flywheels to smooth calm-wind lulls.',
    ],
    interactions: [
      'Output scales with wind speed and local air density (rho).',
      'Supplies the electrical PowerGrid alongside Steam Turbines.',
    ],
    warnings: [
      'Calm weather reduces output; storm gusts require overspeed protection.',
    ],
    relatedIds: ['ELECTRIC_HEATER', 'STEAM_TURBINE', 'ENERGY_STORAGE'],
    keywords: ['wind', 'turbine', 'renewable', 'electricity', 'power'],
    getLiveStats: () => [
      { label: 'Cut-in / Rated', value: '3 m/s / 12 m/s' },
      { label: 'Grid Role', value: 'Supply (Producer)' },
    ],
  },

  hand_crank: {
    id: 'hand_crank',
    name: 'Hand-Crank Generator',
    icon: '🔧',
    category: 'Power & Storage',
    summary: 'Tier 0 zero-fuel manual generator. Hold Left-Click with empty hand to spin up short power bursts for early Research Points.',
    howToUse: [
      'Craft from 2 Wood Blocks + 2 Stone (no research required).',
      'Place anywhere and hold Left-Click with your bare hand to generate power.',
    ],
    interactions: [
      'Feeds PowerGrid directly so you can purchase your first Research Points without fuel.',
      'Spins down quickly back to 0 W when released.',
    ],
    warnings: ['Too slow for sustaining high ^1.2-scaled research costs alone—upgrade to Waterwheels and Steam Turbines.'],
    relatedIds: ['waterwheel', 'WIND_TURBINE', 'STEAM_TURBINE'],
    keywords: ['hand', 'crank', 'generator', 'tier 0', 'manual', 'power'],
    getLiveStats: () => [
      { label: 'Peak Output', value: `${HAND_CRANK_DEFAULT_WATTS} W` },
      { label: 'Grid Role', value: 'Supply (Manual)' },
    ],
  },

  waterwheel: {
    id: 'waterwheel',
    name: 'Waterwheel',
    icon: '☸',
    category: 'Power & Storage',
    summary: '2×2 hydro-mechanical wheel unlocked via Tier 1 Research. Converts falling water and condensed rain into continuous grid power.',
    howToUse: [
      'Unlock Hydro-Mechanical Waterwheel in the Tier 1 Research Tree.',
      'Place beneath condensed rain clouds or falling water streams to spin its blades.',
    ],
    interactions: [
      'Completes the closed-loop Fire -> Steam -> Rain -> Waterwheel power cycle.',
      'Uses angular inertia to smooth out brief gaps in falling droplets.',
    ],
    warnings: ['Maximum electrical output is clamped safely to prevent flood power spikes.'],
    relatedIds: ['hand_crank', 'STEAM_TURBINE', 'WATER_BRUSH'],
    keywords: ['waterwheel', 'hydro', 'rain', 'water', 'power', 'generator'],
    getLiveStats: () => [
      { label: 'Max Output', value: `${WATERWHEEL_MAX_WATTS} W` },
      { label: 'Footprint', value: '2×2 Tiles' },
      { label: 'Grid Role', value: 'Supply (Hydro)' },
    ],
  },

  copper_wire: {
    id: 'copper_wire',
    name: 'Copper Wire',
    icon: '〰',
    category: 'Fluids & Pipes',
    summary: 'Conductive wiring crafted from Copper Ore (1 Copper Ore -> 4 Copper Wire). Connects generators to the Research Energy Sink.',
    howToUse: [
      'Craft 1 Copper Ore into 4 Copper Wire.',
      'Place wire tiles from your Hand-Crank or Waterwheel to the Research Energy Sink on the starting clearing.',
    ],
    interactions: ['Routes electrical power across connected machines and sinks.'],
    warnings: [],
    relatedIds: ['research_sink', 'hand_crank', 'waterwheel'],
    keywords: ['copper', 'wire', 'cable', 'electricity', 'power'],
    getLiveStats: () => [{ label: 'Craft Ratio', value: '1 Copper Ore -> 4 Wire' }],
  },

  research_sink: {
    id: 'research_sink',
    name: 'Research Energy Sink',
    icon: '🔬',
    category: 'Power & Storage',
    summary: 'Starter power-sink station delivered on the flat clearing. Route power into it to automatically earn ^1.2-scaled Research Points.',
    howToUse: [
      'Connect generators to the Research Energy Sink using Copper Wire.',
      'Reach each ^1.2 power threshold to automatically earn Research Points.',
    ],
    interactions: ['Tracks overall grid wattage and awards Research Points automatically at thresholds.'],
    warnings: [],
    relatedIds: ['copper_wire', 'hand_crank', 'waterwheel'],
    keywords: ['research', 'sink', 'power', 'threshold', 'auto'],
    getLiveStats: () => [{ label: 'Footprint', value: '2×2 Tiles' }],
  },

  ELECTRIC_HEATER: {
    id: 'ELECTRIC_HEATER',
    name: 'Electric Heater',
    icon: '☀',
    category: 'Power & Storage',
    summary: 'Draws electrical power from the grid to radiate controlled heat into air, water, or thermal batteries.',
    howToUse: [
      'Place near Water, Brine, or inside an insulated room with active grid supply.',
    ],
    interactions: [
      'Converts grid wattage into thermal energy with explicit efficiency losses.',
      'Throttles cleanly during grid brownouts.',
    ],
    warnings: [
      'High electrical demand can overload undersized grids.',
    ],
    relatedIds: ['WIND_TURBINE', 'STEAM_TURBINE', 'insulation_block'],
    keywords: ['heater', 'electric', 'coil', 'heat', 'power'],
    getLiveStats: () => [
      { label: 'Grid Role', value: 'Demand (Consumer)' },
      { label: 'Efficiency', value: '95% Thermal' },
    ],
  },

  STEAM_TURBINE: {
    id: 'STEAM_TURBINE',
    name: 'Steam Turbine',
    icon: '✺',
    category: 'Power & Storage',
    summary: 'Extracts mechanical work and electricity from rising Steam pressure differentials.',
    howToUse: [
      'Mount above a Steam shaft or Boiler exhaust with a lower-pressure outlet.',
      'Pair with a Condenser on the exhaust side to maximize ΔP and efficiency.',
    ],
    interactions: [
      'Power output scales with ΔP, mass flow rate, and generator efficiency.',
    ],
    warnings: [
      'High exhaust backpressure reduces net power output.',
    ],
    relatedIds: ['STEAM', 'CONDENSER', 'BURNER', 'COAL_BOILER'],
    keywords: ['steam', 'turbine', 'generator', 'power', 'electricity'],
    getLiveStats: () => [
      { label: 'Grid Role', value: 'Supply (Producer)' },
      { label: 'Driver', value: 'Steam ΔP & Flow' },
    ],
  },

  CONDENSER: {
    id: 'CONDENSER',
    name: 'Condenser & Cooling Loop',
    icon: '❄',
    category: 'Power & Storage',
    summary: 'Cools exhaust Steam back into liquid Water and lowers turbine backpressure.',
    howToUse: [
      'Connect to a Steam Turbine exhaust and a finite heat sink (cooling pond or ambient air).',
    ],
    interactions: [
      'Recovers liquid Water for closed boiler loops and boosts turbine efficiency.',
    ],
    warnings: [
      'If the cooling loop heats up without heat rejection, condensation efficiency drops.',
    ],
    relatedIds: ['STEAM_TURBINE', 'STEAM', 'PIPE'],
    keywords: ['condenser', 'cooling', 'loop', 'steam', 'water'],
    getLiveStats: () => [
      { label: 'Function', value: 'Steam → Water' },
      { label: 'Benefit', value: 'Lowers Backpressure' },
    ],
  },

  ENERGY_STORAGE: {
    id: 'ENERGY_STORAGE',
    name: 'Storage (CAES, Thermal Battery, Flywheel)',
    icon: '🔋',
    category: 'Power & Storage',
    summary: 'Modular energy buffers—Compressed Air (CAES), Thermal Batteries, Flywheels, and Pumped Hydro—that smooth grid spikes.',
    howToUse: [
      'Open the Stored Energy modal and click "Paint Storage Zone" to mark tiles that count toward stored Thermal & Pressure energy.',
      'Charge during surplus Wind or Steam generation and discharge during peak demand.',
    ],
    interactions: [
      'Only painted storage zones and explicit Insulated Tanks count toward Stored Energy—ambient outdoor water is ignored.',
    ],
    warnings: [
      'You must paint your storage area for custom chambers to appear in the Stored Energy readout.',
    ],
    relatedIds: ['WIND_TURBINE', 'STEAM_TURBINE', 'ELECTRIC_HEATER', 'INSULATED_TANK'],
    keywords: ['battery', 'flywheel', 'caes', 'thermal battery', 'storage', 'zone', 'paint'],
    getLiveStats: () => [
      { label: 'Modules', value: 'Painted Zones / Tanks / Flywheel' },
      { label: 'Net Conservation', value: 'Realistic Losses' },
    ],
  },

  INSULATED_TANK: {
    id: 'INSULATED_TANK',
    name: 'Insulated Thermal Tank',
    icon: '🛢',
    category: 'Power & Storage',
    summary: '2×2 insulated storage vessel for hot Water, pressurized Steam, or Molten Metal with 10× slower heat loss.',
    howToUse: [
      'Place as a 2×2 vessel and fill with hot Water, Steam, or Molten Metal.',
      'For custom insulated rooms, paint the storage area using the Paint Storage Zone tool in the Stored Energy panel.',
    ],
    interactions: [
      'Reduces thermal decay of stored fluids/gases inside its footprint (U = 0.08).',
      'Stored Molten Metal boils contacting Water into Steam and solidifies below 1050 °C.',
    ],
    warnings: [
      'Monitor Stored Energy readout for painted-zone + tank reserves.',
    ],
    relatedIds: ['MOLTEN_METAL', 'ONE_WAY_VALVE', 'ENERGY_STORAGE', 'STEAM_TURBINE'],
    keywords: ['tank', 'insulated', 'thermal', 'storage', 'molten', 'vessel'],
    getLiveStats: () => [
      { label: 'Footprint', value: '2×2 tiles' },
      { label: 'U-Value', value: '0.08 W/(m²·K)' },
      { label: 'Heat Loss', value: '0.1× ambient' },
    ],
  },

  ONE_WAY_VALVE: {
    id: 'ONE_WAY_VALVE',
    name: 'One-Way Check Valve',
    icon: '⇥',
    category: 'Fluids & Pipes',
    summary: 'Rotatable 4-way directional check valve for Steam, Water, and Gas. Click in-world to toggle OPEN/CLOSED.',
    howToUse: [
      'Press R before placing to set the allowed flow direction (Right / Down / Left / Up).',
      'Left-click a placed One-Way Valve in the world to toggle OPEN / CLOSED without mining it.',
    ],
    interactions: [
      'Allows pressurized Steam, Water, and gas to pass forward along its facing arrow.',
      'Completely blocks reverse flow, back-pressure, and diagonal corner bypasses.',
    ],
    warnings: [
      'When CLOSED, acts as a full seal against both fluid and gas pressure.',
    ],
    relatedIds: ['VALVE', 'INSULATED_TANK', 'DUCT', 'BLOWER'],
    keywords: ['one-way', 'valve', 'check', 'toggle', 'click', 'steam', 'pressure'],
    getLiveStats: () => [
      { label: 'Directional', value: '4-Way (R)' },
      { label: 'Toggle', value: 'Left-Click (OPEN/CLOSED)' },
      { label: 'Reverse Flow', value: 'Blocked' },
    ],
  },

  MOLTEN_METAL: {
    id: 'MOLTEN_METAL',
    name: 'Molten Metal',
    icon: '🟠',
    category: 'Heat & Fuels',
    summary: 'High-temperature liquid metal thermal storage medium that flash-boils Water into Steam on contact.',
    howToUse: [
      'Store inside an Insulated Thermal Tank to preserve heat over time.',
      'Bring into contact with Water to generate high-pressure Steam bursts for turbines.',
    ],
    interactions: [
      'Melts from Copper Ore at >= 1085 °C and solidifies below 1050 °C.',
      'Sinks beneath Water due to high density (620) and transfers heat rapidly.',
    ],
    warnings: [
      'Rapidly cools when boiling deep water pools; solidifies back to Copper Ore below 1050 °C.',
    ],
    relatedIds: ['INSULATED_TANK', 'STEAM_TURBINE', 'ENERGY_STORAGE'],
    keywords: ['molten', 'metal', 'copper', 'thermal', 'storage', 'steam'],
    getLiveStats: () => [
      { label: 'Melt Temp', value: '1085 °C' },
      { label: 'Solidify Temp', value: '1050 °C' },
      { label: 'Specific Heat', value: '450 J/(kg·K)' },
    ],
  },

  SHAKER: {
    id: 'SHAKER',
    name: 'Gold Shaker',
    icon: '⚙',
    category: 'Power & Storage',
    summary: 'Vibrating grate that separates Wet Sand into heavy Gold (drops down) and Residue (kicks sideways).',
    howToUse: [
      'Drop Wet Sand onto the Shaker; place a Collector underneath for Gold.',
      'Press R to flip the side Residue ejection direction and keep the side clear.',
    ],
    interactions: [
      'Separates Wet Sand into Gold grains and light Residue.',
    ],
    warnings: [
      'If Residue piles up on the output side, the Shaker clogs.',
    ],
    relatedIds: ['COLLECTOR', 'CONVEYOR', 'FILTER'],
    keywords: ['shaker', 'gold', 'wet sand', 'residue'],
    getLiveStats: () => [
      { label: 'Output', value: 'Gold (Down) + Residue (Side)' },
      { label: 'Directional', value: 'Left / Right (R)' },
    ],
  },

  COLLECTOR: {
    id: 'COLLECTOR',
    name: 'Gold Collector',
    icon: '◈',
    category: 'Power & Storage',
    summary: 'Absorbs Gold grains that land on it and banks them into your Gold treasury.',
    howToUse: [
      'Place directly beneath a Gold Shaker on solid ground.',
    ],
    interactions: [
      'Converts Gold pixels into currency for Research upgrades.',
    ],
    warnings: [
      'Must rest on solid ground to operate.',
    ],
    relatedIds: ['SHAKER', 'CONVEYOR', 'FILTER'],
    keywords: ['collector', 'gold', 'currency'],
    getLiveStats: () => [
      { label: 'Requires', value: 'Solid Ground' },
      { label: 'Collects', value: 'Gold' },
    ],
  },

  CONVEYOR: {
    id: 'CONVEYOR',
    name: 'Conveyor Belt',
    icon: '→',
    category: 'Power & Storage',
    summary: 'Moves solid powders and ores horizontally in the arrow direction.',
    howToUse: [
      'Drag left or right while placing (or press R) to set belt direction.',
    ],
    interactions: [
      'Transports Dirt, Sand, Wet Sand, Coal, and Residue into machines.',
    ],
    warnings: [
      'Does not pump liquids—use Pipes and Pumps for Water.',
    ],
    relatedIds: ['SHAKER', 'LAUNCHER', 'FILTER'],
    keywords: ['conveyor', 'belt', 'logistics'],
    getLiveStats: () => [
      { label: 'Directional', value: 'Left / Right (R)' },
      { label: 'Max Stack', value: `${findItemMeta('CONVEYOR')?.maxStack ?? 99}` },
    ],
  },

  LAUNCHER: {
    id: 'LAUNCHER',
    name: 'Launcher',
    icon: '↗',
    category: 'Power & Storage',
    summary: 'Scoops solid particles at its base and flings them upward in a parabolic arc.',
    howToUse: [
      'Place at the end of a pit or conveyor to lift material onto higher platforms.',
    ],
    interactions: [
      'Throws Dirt, Sand, Coal, and Residue across elevation gaps.',
    ],
    warnings: [
      'Ensure a catch basin or wall is in place so launched particles do not scatter.',
    ],
    relatedIds: ['CONVEYOR', 'SHAKER', 'FILTER'],
    keywords: ['launcher', 'lift', 'arc'],
    getLiveStats: () => [
      { label: 'Directional', value: 'Left / Right (R)' },
      { label: 'Max Stack', value: `${findItemMeta('LAUNCHER')?.maxStack ?? 99}` },
    ],
  },

  FILTER: {
    id: 'FILTER',
    name: 'Basic Filter',
    icon: '▼',
    category: 'Power & Storage',
    summary: 'Selectively allows or blocks a chosen material type from passing downward.',
    howToUse: [
      'Select the Filter tool to configure the target material and ALLOW/BLOCK mode.',
    ],
    interactions: [
      'Cleanly separates mixed streams of Gold, Wet Sand, Residue, or Water.',
    ],
    warnings: [
      'Blocked materials pile up on top unless routed away with Conveyors.',
    ],
    relatedIds: ['SHAKER', 'CONVEYOR', 'COLLECTOR'],
    keywords: ['filter', 'sort', 'separate'],
    getLiveStats: () => [
      { label: 'Modes', value: 'ALLOW / BLOCK' },
      { label: 'Max Stack', value: `${findItemMeta('FILTER')?.maxStack ?? 99}` },
    ],
  },

  FLAMETHROWER: {
    id: 'FLAMETHROWER',
    name: 'Liquid-Fuel Flamethrower',
    icon: '🔥',
    category: 'Weapons',
    summary: 'Fires gravity-affected burning liquid fuel droplets in an arc that ignite Coal and heat surfaces on impact.',
    howToUse: [
      'Select from the hotbar and hold Mouse1 to fire a continuous stream toward your cursor.',
    ],
    interactions: [
      'Droplets fall under gravity, warm nearby air, and ignite Coal veins on contact.',
      'Extinguishes immediately with a puff of Steam when hitting Water.',
    ],
    warnings: [
      'Firing inside sealed rooms rapidly heats the air and raises pressure.',
    ],
    relatedIds: ['COAL', 'FIRE', 'WATER_BRUSH'],
    keywords: ['flamethrower', 'flamer', 'fire', 'weapon', 'gravity', 'coal'],
    getLiveStats: () => [
      { label: 'Projectile', value: 'Ballistic Liquid Fuel' },
      { label: 'Gravity', value: '210 px/s²' },
      { label: 'Ignites', value: 'Coal & Flammables' },
    ],
  },

  AIR_CANNON: {
    id: 'AIR_CANNON',
    name: 'Compressed Air Cannon',
    icon: '⌖',
    category: 'Weapons',
    summary: 'Pneumatic turret powered by CompressedAirStorage; fire rate scales with tank pressure.',
    howToUse: [
      'Place on solid ground and connect to a pressurized air tank.',
    ],
    interactions: [
      'Consumes compressed air mass per shot; fire rate drops as tank pressure falls.',
    ],
    warnings: [
      'Stops firing if connected air storage drops below minimum operating pressure.',
    ],
    relatedIds: ['BLOWER', 'ENERGY_STORAGE', 'LASER_TURRET'],
    keywords: ['air cannon', 'airgun', 'pneumatic', 'weapon'],
    getLiveStats: () => [
      { label: 'Power Source', value: 'Compressed Air (ΔP)' },
      { label: 'Range', value: '140 px' },
    ],
  },

  LASER_TURRET: {
    id: 'LASER_TURRET',
    name: 'Laser Turret',
    icon: '⚡',
    category: 'Weapons',
    summary: 'High-wattage energy turret that generates substantial waste heat and requires active cooling.',
    howToUse: [
      'Connect to a stable PowerGrid and CoolingLoop.',
    ],
    interactions: [
      'Draws continuous electrical power; throttles or overheats if cooling fails.',
    ],
    warnings: [
      'Shutting down its CoolingLoop causes rapid overheating.',
    ],
    relatedIds: ['CONDENSER', 'WIND_TURBINE', 'STEAM_TURBINE'],
    keywords: ['laser', 'turret', 'weapon', 'cooling', 'heat'],
    getLiveStats: () => [
      { label: 'Grid Role', value: 'High Wattage + Heat' },
      { label: 'Range', value: '180 px' },
    ],
  },

  STEAM_VENT_TRAP: {
    id: 'STEAM_VENT_TRAP',
    name: 'Steam Vent Trap',
    icon: '💨',
    category: 'Weapons',
    summary: 'Releases superheated steam from a connected pipe to scald and slow targets in front of it.',
    howToUse: [
      'Connect to a pressurized Steam line or Boiler.',
    ],
    interactions: [
      'Vents hot Steam and reduces upstream vessel pressure.',
    ],
    warnings: [
      'Depletes steam pressure quickly if left venting continuously.',
    ],
    relatedIds: ['STEAM', 'VALVE', 'COAL_BOILER'],
    keywords: ['steam', 'trap', 'vent', 'weapon'],
    getLiveStats: () => [
      { label: 'Driver', value: 'Steam Pressure' },
      { label: 'Effect', value: 'Thermal Burn + Slow' },
    ],
  },

  TESLA_COIL: {
    id: 'TESLA_COIL',
    name: 'Tesla Coil',
    icon: '🌩',
    category: 'Weapons',
    summary: 'High-voltage arc defense that injects heavy load spikes into the electrical grid on discharge.',
    howToUse: [
      'Pair with a Flywheel or Battery to absorb sudden inrush current spikes.',
    ],
    interactions: [
      'Draws burst wattage from PowerGrid; can trip breakers on weak grids.',
    ],
    warnings: [
      'Causes grid voltage sag without sufficient energy storage.',
    ],
    relatedIds: ['ENERGY_STORAGE', 'RAILGUN', 'WIND_TURBINE'],
    keywords: ['tesla', 'arc', 'inrush', 'weapon'],
    getLiveStats: () => [
      { label: 'Grid Impact', value: 'High Inrush Spike' },
      { label: 'Buffer Recommended', value: 'Flywheel' },
    ],
  },

  RAILGUN: {
    id: 'RAILGUN',
    name: 'Railgun',
    icon: '☄',
    category: 'Weapons',
    summary: 'Charges a burst capacitor/flywheel buffer to fire massive kinetic projectiles.',
    howToUse: [
      'Connect to high-capacity PowerGrid and storage buffers.',
    ],
    interactions: [
      'Stores electrical energy over several seconds before discharging.',
    ],
    warnings: [
      'Will not fire during severe grid brownouts.',
    ],
    relatedIds: ['ENERGY_STORAGE', 'TESLA_COIL', 'LASER_TURRET'],
    keywords: ['railgun', 'capacitor', 'weapon'],
    getLiveStats: () => [
      { label: 'Charge Mode', value: 'Burst Capacitor' },
      { label: 'Damage Type', value: 'Kinetic' },
    ],
  },

  PURIFICATION_PYLON: {
    id: 'PURIFICATION_PYLON',
    name: 'Purification Pylon',
    icon: '✦',
    category: 'Power & Storage',
    summary: 'Anchor that permanently purges biome corruption in a radius when supplied with continuous power and pressure.',
    howToUse: [
      'Place inside a corrupted biome and keep it powered.',
    ],
    interactions: [
      'Slowly expands a purified safe zone; pauses if power or pressure drops.',
    ],
    warnings: [
      'Requires sustained operation to complete full purification.',
    ],
    relatedIds: ['WIND_TURBINE', 'STEAM_TURBINE', 'URANIUM'],
    keywords: ['pylon', 'purification', 'corruption', 'biome'],
    getLiveStats: () => [
      { label: 'Purify Radius', value: '35 tiles' },
      { label: 'Requires', value: 'Continuous Power' },
    ],
  },

  DEMOLISH: {
    id: 'DEMOLISH',
    name: 'Salvage Tool',
    icon: '✕',
    category: 'Tools',
    summary: 'Demolishes placed machines and blocks while refunding 90% of the exact materials paid.',
    howToUse: [
      'Select Salvage (or press X / Right-click with a build tool) on any placed tile.',
    ],
    interactions: [
      'Uses deterministic 90% refund math with fractional remainder tracking to prevent duplication.',
    ],
    warnings: [
      'Demolishing a wall of a pressurized room immediately vents it.',
    ],
    relatedIds: ['SEAL_WALL', 'insulation_block'],
    keywords: ['salvage', 'demolish', 'refund', '90%'],
    getLiveStats: () => [
      { label: 'Material Refund', value: '90% Exact Paid Cost' },
      { label: 'Shortcut', value: 'X or Right-Click' },
    ],
  },

  URANIUM: {
    id: 'URANIUM',
    name: 'Uranium Ore',
    icon: '☢',
    category: 'Resources',
    summary: 'High-tier radioactive fuel found in deep underground zones for nuclear-scale heat generation.',
    howToUse: [
      'Mine from deep caverns and use in Nuclear Reactor setups with redundant cooling.',
    ],
    interactions: [
      'Generates immense thermal power that requires continuous cooling flow.',
    ],
    warnings: [
      'Loss of coolant causes rapid temperature spikes and meltdown risk.',
    ],
    relatedIds: ['CONDENSER', 'PURIFICATION_PYLON', 'COAL'],
    keywords: ['uranium', 'nuclear', 'reactor', 'deep', 'resource'],
    getLiveStats: () => [
      { label: 'Tier', value: 'Deep Underground' },
      { label: 'Max Stack', value: `${findItemMeta('URANIUM')?.maxStack ?? 999}` },
    ],
  },

  wood_log: {
    id: 'wood_log',
    name: 'Wood Log',
    icon: '🪵',
    category: 'Heat & Fuels',
    summary: 'Tier 0/1 choppable tree timber (1 kg/unit). Craft into 2 Wood Blocks or burn for fast heat.',
    howToUse: [
      'Chop surface trees with your bare hands (Mouse 1) to gather Wood Logs.',
      'Craft 1 Wood Log into 2 Wood Blocks, or ignite with Fire for heating.',
    ],
    interactions: [
      'Heats water faster than Coal initially, but has lower energy density and shorter burn time.',
    ],
    warnings: [
      'Raw Wood Logs cannot be placed directly; craft into Wood Blocks first.',
    ],
    relatedIds: ['leaves', 'COAL', 'BURNER', 'FIRE'],
    keywords: ['wood', 'tree', 'fuel', 'tier 0', 'boiler'],
    getLiveStats: () => [
      { label: 'Unit Mass', value: `${FUEL_PROFILES.wood_log.massKg} kg` },
      { label: 'Burn Heat Rate', value: `${(FUEL_PROFILES.wood_log.burnHeatW / 1000).toFixed(1)} kW` },
      { label: 'Burn Duration', value: `${FUEL_PROFILES.wood_log.burnDurationS} s` },
      { label: 'Energy Density', value: `${(FUEL_PROFILES.wood_log.energyDensityJ / 1000).toFixed(0)} kJ` },
    ],
  },

  leaves: {
    id: 'leaves',
    name: 'Leaves',
    icon: '🍃',
    category: 'Heat & Fuels',
    summary: 'Light, fast-burning tree foliage dropped when chopping canopies. Ignites rapidly for a quick burst of heat.',
    howToUse: [
      'Gather tree canopies with your bare hands or tools to collect Leaves.',
      'Burn in fires or boilers for a quick, high-surface-area heat burst.',
    ],
    interactions: [
      'Burns much faster than Wood Logs (~0.13x duration) with higher instantaneous heat output.',
    ],
    warnings: ['Depletes very quickly compared to Wood or Coal.'],
    relatedIds: ['wood_log', 'COAL', 'FIRE'],
    keywords: ['leaves', 'leaf', 'foliage', 'tree', 'fuel'],
    getLiveStats: () => [
      { label: 'Unit Mass', value: `${FUEL_PROFILES.leaves.massKg} kg` },
      { label: 'Ignition Temp', value: `${LEAF_IGNITION_TEMP_C} °C` },
      { label: 'Burn Heat Rate', value: `${(FUEL_PROFILES.leaves.burnHeatW / 1000).toFixed(1)} kW` },
      { label: 'Burn Duration', value: `${FUEL_PROFILES.leaves.burnDurationS} s` },
    ],
  },

  sapling: {
    id: 'sapling',
    name: 'Sapling',
    icon: '🌱',
    category: 'Resources',
    summary: 'Tree seed dropped when gathering Leaves. Plant directly on Dirt to grow sustainable Wood Logs and Leaves.',
    howToUse: [
      'Gather Leaves from tree canopies for a chance to drop Saplings.',
      'Equip Sapling and Left-Click an open air cell directly above a Dirt tile.',
    ],
    interactions: [
      `Grows within ${SAPLING_MIN_TEMP_C} °C – ${SAPLING_MAX_TEMP_C} °C; falling Rain or nearby Water accelerates growth by ${SAPLING_MOISTURE_MULTIPLIER}x.`,
      'Uproots and returns to your inventory if the Dirt below breaks or turns into Sand.',
    ],
    warnings: ['Needs overhead air clearance to mature into a full tree.'],
    relatedIds: ['leaves', 'wood_log', 'WATER_BRUSH'],
    keywords: ['sapling', 'tree', 'farm', 'seed', 'dirt', 'rain'],
    getLiveStats: () => [
      { label: 'Leaf Drop Chance', value: `${Math.round(SAPLING_DROP_CHANCE * 100)}%` },
      { label: 'Temp Window', value: `${SAPLING_MIN_TEMP_C}°C – ${SAPLING_MAX_TEMP_C}°C` },
      { label: 'Base Grow Time', value: `${SAPLING_BASE_GROW_SECONDS} s (${SAPLING_MOISTURE_MULTIPLIER}x in rain)` },
    ],
  },

  sand: {
    id: 'sand',
    name: 'Sand',
    icon: '🟨',
    category: 'Resources',
    summary: 'Loose granular mineral sand. Obeys gravity when placed in mid-air and mixes with water into Wet Sand.',
    howToUse: [
      'Dig sand from the world with Left-Click.',
      'Place back into the world as falling sand grains.',
    ],
    interactions: [
      'Dirt soaked in water converts into Sand at a 50% yield (remaining fines dissolve) while consuming 1% water.',
      'Washing Sand (not Dirt) with Water can release sinking gold_dust.',
    ],
    warnings: [],
    relatedIds: ['sand_gravel', 'SEAL_WALL'],
    keywords: ['sand', 'dirt', 'falling', 'granular'],
    getLiveStats: () => [{ label: 'State', value: 'Falling Powder' }],
  },

  stone: {
    id: 'stone',
    name: 'Stone',
    icon: '🪨',
    category: 'Resources',
    summary: 'Mined underground rock. Placeable via Mouse 2 as falling Loose Stone (lighter than Dirt, settling above it).',
    howToUse: [
      'Mine underground rock layers with Mouse 1.',
      'Place back into the world with Mouse 2 as falling Loose Stone.',
    ],
    interactions: [
      'Loose Stone has lower density (46) than Dirt (52), so Dirt sinks beneath it.',
      'Feed Loose Stone into a Stone Mill or Rock Crusher.',
    ],
    warnings: [],
    relatedIds: ['limestone', 'concrete', 'stone_mill'],
    keywords: ['stone', 'rock', 'mining', 'loose'],
    getLiveStats: () => [{ label: 'Max Stack', value: `${findItemMeta('stone')?.maxStack ?? 999}` }],
  },

  stone_mill: {
    id: 'stone_mill',
    name: 'Stone Mill',
    icon: '⚙',
    category: 'Power & Storage',
    summary: 'Early-game 1×1 gravity crusher. Passively crushes falling Stone into Crushed Stone at 0 W, or 4.5× faster when powered.',
    howToUse: [
      'Press R to rotate output direction (default: top input → bottom output).',
      'Drop Loose Stone on top with Mouse 2; optionally connect copper_wire for faster crushing.',
    ],
    interactions: ['Outputs Crushed Stone, which crafts 1:1 into Sand.'],
    warnings: [],
    relatedIds: ['stone', 'crushed_stone'],
    keywords: ['stone', 'mill', 'crusher', 'gravity', 'early'],
    unlockRequirement: { researchId: 'stone_milling' },
    getLiveStats: () => [{ label: 'Passive / Powered', value: '0 W (4.5× w/ Grid)' }],
  },

  crushed_stone: {
    id: 'crushed_stone',
    name: 'Crushed Stone',
    icon: '🩶',
    category: 'Resources',
    summary: 'Fine gravel/stone powder produced by a Stone Mill. Crafts directly into Sand or places as falling powder.',
    howToUse: ['Collect from a Stone Mill output and craft into Sand.'],
    interactions: ['Lighter than Dirt (density 48 < 52).'],
    warnings: [],
    relatedIds: ['stone_mill', 'sand'],
    keywords: ['crushed', 'stone', 'gravel', 'sand'],
    unlockRequirement: { researchId: 'stone_milling' },
    getLiveStats: () => [{ label: 'Max Stack', value: `${findItemMeta('crushed_stone')?.maxStack ?? 999}` }],
  },

  grinder: {
    id: 'grinder',
    name: 'Grinder',
    icon: '⚒',
    category: 'Power & Storage',
    summary: 'Powered 1×1 stone grinder (200–2000 W). Crushes falling Stone into Fine Stone proportionally to supplied grid watts.',
    howToUse: [
      'Connect copper_wire to the main battery / Research Hub.',
      'Supply at least 200 W (scales smoothly up to 2000 W); drop Loose Stone on top.',
    ],
    interactions: ['Outputs Fine Stone underneath; excess Stone queues above if blocked.'],
    warnings: ['Stalls at 0% throughput below 200 W or when disconnected.'],
    relatedIds: ['stone', 'fine_stone', 'copper_wire'],
    keywords: ['grinder', '200w', '2000w', 'fine_stone', 'power'],
    unlockRequirement: { researchId: 'grinder_crushing' },
    getLiveStats: () => [{ label: 'Operating Band', value: '200 W – 2000 W' }],
  },

  fine_stone: {
    id: 'fine_stone',
    name: 'Fine Stone',
    icon: '🌫',
    category: 'Resources',
    summary: 'Pulverized stone powder produced by a powered Grinder. Lighter than Dirt and crafts into Sand.',
    howToUse: ['Collect from a Grinder output or place with Mouse 2.'],
    interactions: ['Lighter than Dirt (density 47 < 52); crafts 1:1 into Sand.'],
    warnings: [],
    relatedIds: ['grinder', 'sand'],
    keywords: ['fine', 'stone', 'powder', 'grinder'],
    unlockRequirement: { researchId: 'grinder_crushing' },
    getLiveStats: () => [{ label: 'Max Stack', value: `${findItemMeta('fine_stone')?.maxStack ?? 999}` }],
  },

  stone_block: {
    id: 'stone_block',
    name: 'Stone Block',
    icon: '🧱',
    category: 'Blocks & Insulation',
    summary: 'Crafted solid building block (2 Stone -> 1 Stone Block). Place with Mouse 2 for sturdy walls and foundations.',
    howToUse: [
      'Craft from 2 Stone in the contextual crafting panel.',
      'Equip and Right-Click (Mouse 2) to place solid Stone tiles.',
    ],
    interactions: ['Acts as durable structural rock with 5 HP per tile.'],
    warnings: [],
    relatedIds: ['stone', 'SEAL_WALL'],
    keywords: ['stone', 'block', 'wall', 'build'],
    getLiveStats: () => [
      { label: 'Craft Ratio', value: '2 Stone -> 1 Stone Block' },
      { label: 'Block HP', value: `${computeBlockMaxHp('stone')} HP` },
    ],
  },

  iron_ore: {
    id: 'iron_ore',
    name: 'Iron Ore',
    icon: '⛓',
    category: 'Resources',
    summary: 'Primary metallic ore required for boilers, turbines, steel blocks, and pressure machinery.',
    howToUse: ['Mine from underground iron veins or trade with the Miner/Mason.'],
    interactions: ['Used in heavy pressure-rated components and Steel Blocks.'],
    warnings: [],
    relatedIds: ['steel_block', 'STEAM_TURBINE'],
    keywords: ['iron', 'ore', 'steel', 'mining'],
    getLiveStats: () => [{ label: 'Max Stack', value: `${findItemMeta('iron_ore')?.maxStack ?? 999}` }],
  },

  copper_ore: {
    id: 'copper_ore',
    name: 'Copper Ore',
    icon: '🟠',
    category: 'Resources',
    summary: 'High-conductivity ore used for electrical wiring, heat exchangers, and Copper Blocks.',
    howToUse: ['Mine from underground copper veins or buy from the Miner/Mason.'],
    interactions: ['Essential for rapid heat transfer and power grid components.'],
    warnings: [],
    relatedIds: ['copper_block', 'WIND_TURBINE'],
    keywords: ['copper', 'ore', 'wiring', 'conductivity'],
    getLiveStats: () => [{ label: 'Max Stack', value: `${findItemMeta('copper_ore')?.maxStack ?? 999}` }],
  },

  limestone: {
    id: 'limestone',
    name: 'Limestone',
    icon: '⬜',
    category: 'Resources',
    summary: 'Sedimentary carbonate mineral calcinated into Cement Powder for Concrete Batching.',
    howToUse: [
      `Heat Limestone to at least ${CALCINATION_TEMP_C} °C in a kiln or hearth to calcinate it into Cement Powder.`,
      'Partial calcination progress is preserved if the fire cools down before completion.',
    ],
    interactions: ['Outputs Cement Powder, which combines with Sand and Water once Concrete Batching is researched.'],
    warnings: [],
    relatedIds: ['cement_powder', 'sand', 'SEAL_WALL'],
    keywords: ['limestone', 'calcination', 'cement', 'concrete', 'batching'],
    getLiveStats: () => [
      { label: 'Calcination Temp', value: `${CALCINATION_TEMP_C} °C` },
      { label: 'Output', value: '1 Limestone -> 1 Cement Powder' },
    ],
  },

  cement_powder: {
    id: 'cement_powder',
    name: 'Cement Powder',
    icon: '🌫',
    category: 'Resources',
    summary: 'Calcinated binder produced by heating Limestone. Mix with Sand and Water to batch Concrete.',
    howToUse: [
      'Unlock Concrete Batching in the Tier 1 Research Tree.',
      'Combine 2 Cement Powder + 2 Sand + 1 Water to craft 4 Concrete blocks.',
    ],
    interactions: ['Requires Concrete Batching research to mix into Concrete.'],
    warnings: [],
    relatedIds: ['limestone', 'sand', 'SEAL_WALL'],
    keywords: ['cement', 'powder', 'quicklime', 'concrete', 'batching'],
    getLiveStats: () => [
      { label: 'Batch Recipe', value: '2 Cement + 2 Sand + 1 Water -> 4 Concrete' },
    ],
  },

  fire_striker: {
    id: 'fire_striker',
    name: 'Fire Striker',
    icon: '🔥',
    category: 'Tools',
    summary: 'Tier 0 spark tool crafted from 1 Stone + 1 Wood Log. Ignites Leaves as kindling and Wood Logs for sustained fire.',
    howToUse: [
      'Craft from 1 Stone + 1 Wood Log (no research required).',
      'Equip in the hotbar and Left-Click on Leaves or Wood to spark First Fire.',
    ],
    interactions: ['Ignites Leaves rapidly as kindling, which then heats and ignites adjacent Wood Logs.'],
    warnings: [],
    relatedIds: ['leaves', 'wood_log', 'FIRE'],
    keywords: ['fire', 'striker', 'ignition', 'kindling', 'tier 0'],
    getLiveStats: () => [
      { label: 'Leaf Ignition', value: `${LEAF_IGNITION_TEMP_C} °C` },
      { label: 'Wood Ignition', value: `${WOOD_IGNITION_TEMP_C} °C` },
    ],
  },

  sand_gravel: {
    id: 'sand_gravel',
    name: 'Sand / Gravel',
    icon: '▒',
    category: 'Resources',
    summary: 'Coarse mineral aggregate used in Concrete Batching and Thermal Insulation.',
    howToUse: ['Mine underground aggregate pockets or buy from the Miner/Mason.'],
    interactions: ['Key ingredient for both Concrete and Insulation Blocks.'],
    warnings: [],
    relatedIds: ['limestone', 'concrete', 'insulation_block'],
    keywords: ['sand', 'gravel', 'aggregate', 'concrete'],
    getLiveStats: () => [{ label: 'Concrete Ratio', value: '2 Sand/Gravel -> 4 Concrete' }],
  },

  sulfur: {
    id: 'sulfur',
    name: 'Sulfur',
    icon: '🟡',
    category: 'Resources',
    summary: 'Flammable yellow mineral mined underground; valuable for trade and chemical fuel loops.',
    howToUse: ['Mine underground sulfur veins or sell surplus to the Artisan.'],
    interactions: ['Ignites easily when exposed to fire.'],
    warnings: ['Keep away from open flames in storage rooms.'],
    relatedIds: ['COAL', 'FLAMETHROWER'],
    keywords: ['sulfur', 'mineral', 'chemical'],
    getLiveStats: () => [{ label: 'Flammable', value: 'Yes' }],
  },

  lead_ore: {
    id: 'lead_ore',
    name: 'Lead Ore',
    icon: '⬛',
    category: 'Resources',
    summary: 'Dense heavy metal for radiation/heat shielding and Super Insulation.',
    howToUse: ['Mine deep lead veins and combine with Insulation Blocks to craft Super Insulation.'],
    interactions: ['Provides high density shielding and low specific heat.'],
    warnings: [],
    relatedIds: ['super_insulation_block', 'URANIUM'],
    keywords: ['lead', 'shielding', 'radiation', 'super insulation'],
    getLiveStats: () => [{ label: 'Max Stack', value: `${findItemMeta('lead_ore')?.maxStack ?? 999}` }],
  },

  quartz_silicon: {
    id: 'quartz_silicon',
    name: 'Quartz / Silicon',
    icon: '💎',
    category: 'Resources',
    summary: 'Crystalline silica used to craft Thermal Insulation and electronics.',
    howToUse: ['Combine 2 Sand/Gravel + 1 Quartz/Silicon to craft 2 Insulation Blocks.'],
    interactions: ['Essential for Tier 1 Thermal Insulation research unlocks.'],
    warnings: [],
    relatedIds: ['insulation_block', 'sand_gravel'],
    keywords: ['quartz', 'silicon', 'silica', 'insulation'],
    getLiveStats: () => [{ label: 'Max Stack', value: `${findItemMeta('quartz_silicon')?.maxStack ?? 999}` }],
  },

  water: {
    id: 'water',
    name: 'Water (Batch)',
    icon: '🪣',
    category: 'Fluids & Pipes',
    summary: 'Packaged water unit used in Concrete Batching recipes.',
    howToUse: ['Combine with Limestone and Sand/Gravel in the Crafting panel to batch Concrete.'],
    interactions: ['See Water (Fluid) for boiling and latent heat physics.'],
    warnings: [],
    relatedIds: ['WATER', 'concrete', 'limestone'],
    keywords: ['water', 'bucket', 'concrete', 'crafting'],
    getLiveStats: () => [{ label: 'Concrete Ratio', value: '2 Water + 4 Cement + 4 Sand + 4 Stone -> 4 Concrete' }],
  },

  concrete: {
    id: 'concrete',
    name: 'Concrete (Crafted)',
    icon: '🧱',
    category: 'Blocks & Insulation',
    summary: 'Refined structural building block crafted via Concrete Batching.',
    howToUse: ['Craft from 4 Cement Powder, 4 Sand, 4 Stone, and 2 Water, then place from your hotbar.'],
    interactions: ['Seals rooms and conducts heat at U = 2.15 W/(m²·K).'],
    warnings: ['Can crack under extreme overpressure compared to Steel.'],
    relatedIds: ['SEAL_WALL', 'limestone', 'sand_gravel'],
    keywords: ['concrete', 'batching', 'u-value', 'wall'],
    getLiveStats: () => [
      { label: 'U-Value', value: `${WALL_MATERIALS.CONCRETE.uValue} W/(m²·K)` },
      { label: 'Thermal Conductivity', value: `${WALL_MATERIALS.CONCRETE.thermalConductivity} W/(m·K)` },
      { label: 'Block HP', value: `${computeBlockMaxHp('concrete')} HP` },
    ],
  },

  dirt: {
    id: 'dirt',
    name: 'Dirt',
    icon: '🟫',
    category: 'Resources',
    summary: 'Soft surface soil block with low structural health. Easy to dig or blast.',
    howToUse: ['Dig with the Shovel or blast with the Explosive Launcher.'],
    interactions: [
      'Breaks in 2 hits from a base-level Explosive Launcher (2 HP).',
      'Soaking Dirt in Water converts it to Sand at a 50% yield (other 50% dissolves) and consumes 1% Water; dry Dirt cannot convert.',
      'Washing Dirt yields zero gold (only Sand produces gold_dust).',
    ],
    warnings: [],
    relatedIds: ['stone', 'concrete', 'explosive_launcher'],
    keywords: ['dirt', 'soil', 'hp', 'block'],
    getLiveStats: () => [
      { label: 'Block HP', value: `${computeBlockMaxHp('dirt')} HP` },
      { label: 'Stone / Concrete HP', value: `${computeBlockMaxHp('stone')} / ${computeBlockMaxHp('concrete')} HP` },
    ],
  },

  explosive_launcher: {
    id: 'explosive_launcher',
    name: 'Explosive Bullet Launcher',
    icon: '💥',
    category: 'Weapons',
    summary: 'Upgradable ballistic launcher firing explosive bullets that detonate in a 2×2+ tile area on impact.',
    howToUse: [
      'Equip from the 10-slot hotbar and click/hold to fire explosive bullets toward the cursor.',
      'Upgrade Damage and Blast Area in the Research & Upgrades menu.',
    ],
    interactions: [
      'Deals area damage to every tile in the blast footprint, dropping broken blocks into your inventory.',
    ],
    warnings: [
      'Blasting sealed walls or ceilings immediately triggers pressure equalization.',
    ],
    relatedIds: ['dirt', 'stone', 'concrete'],
    keywords: ['explosive', 'launcher', 'weapon', 'bullet', 'blast', 'upgrade'],
    getLiveStats: () => [
      { label: 'Base Damage (Lv 0)', value: `${EXPLOSIVE_DAMAGE_TIERS[0]} HP/hit (max ${EXPLOSIVE_DAMAGE_TIERS[EXPLOSIVE_DAMAGE_TIERS.length - 1]})` },
      { label: 'Base Blast Area', value: `${EXPLOSIVE_AREA_TIERS[0]}×${EXPLOSIVE_AREA_TIERS[0]} tiles (max ${EXPLOSIVE_AREA_TIERS[EXPLOSIVE_AREA_TIERS.length - 1]}×${EXPLOSIVE_AREA_TIERS[EXPLOSIVE_AREA_TIERS.length - 1]})` },
    ],
  },

  wood_block: {
    id: 'wood_block',
    name: 'Wood Block',
    icon: '🪵',
    category: 'Blocks & Insulation',
    summary: 'Basic Tier 0 solid building block crafted from 1 Wood Log.',
    howToUse: ['Craft 2 Wood Blocks from 1 Wood Log and place from your hotbar to build early shelters.'],
    interactions: ['Flammable; burns if exposed to open fire.'],
    warnings: ['Low fire resistance—upgrade to Concrete Batching for furnaces.'],
    relatedIds: ['wood_log', 'fire_striker', 'concrete'],
    keywords: ['wood', 'block', 'building', 'tier 0'],
    getLiveStats: () => [
      { label: 'Craft Recipe', value: '1 Wood Log -> 2 Wood Block' },
      { label: 'Block HP', value: `${computeBlockMaxHp('wood_block')} HP` },
    ],
  },

  gold_dust: {
    id: 'gold_dust',
    name: 'Gold Dust',
    icon: '✨',
    category: 'Resources',
    summary: 'Heavy physical gold particles washed out of Sand when contacted by flowing Water.',
    howToUse: [
      'Wash Sand with flowing Water above a Gold Collection Basin so heavy Gold Dust sinks into it.',
      'Hold Gold Dust in your hotbar and Right-Click (Mouse 2) a Gold Basin to deposit it directly.',
    ],
    interactions: ['High density (120) causes Gold Dust to sink straight through Water, Dirt, and Sand.'],
    warnings: ['Gold must be stored inside a physical Gold Basin to be spent at the Gold Shop.'],
    relatedIds: ['gold_basin', 'gold_shop', 'sand'],
    keywords: ['gold', 'dust', 'currency', 'panning', 'wash'],
    getLiveStats: () => [
      { label: 'Density', value: '120 (sinks in water/sand)' },
      { label: 'Panning Source', value: 'Water washing Sand' },
    ],
  },

  gold_basin: {
    id: 'gold_basin',
    name: 'Gold Collection Basin',
    icon: '🪙',
    category: 'Power & Storage',
    summary: '2×1 physical vessel that catches sinking Gold Dust and stores spendable gold currency.',
    howToUse: [
      'Place below Sand-washing streams to catch sinking Gold Dust automatically.',
      'All Gold Shops draw spendable currency directly from your placed Gold Basins.',
    ],
    interactions: ['Right-Click with Gold Dust to deposit; demolishing refunds stored Gold Dust.'],
    warnings: ['Capacity is 500 gold per basin—build additional basins as your operation scales.'],
    relatedIds: ['gold_dust', 'gold_shop'],
    keywords: ['gold', 'basin', 'hopper', 'storage', 'currency'],
    getLiveStats: () => [
      { label: 'Footprint', value: '2×1 tiles' },
      { label: 'Capacity', value: '500 Gold' },
    ],
  },

  gold_shop: {
    id: 'gold_shop',
    name: 'Gold Shop',
    icon: '🏪',
    category: 'Power & Storage',
    summary: '2×2 merchant terminal where physical gold from your Gold Basins buys permanent player upgrades.',
    howToUse: [
      'Click the Gold Shop (within reach) to browse Mining Power, Panning Efficiency, and Magnet Reach upgrades.',
      'Craft and place additional Gold Shops anywhere in your factory.',
    ],
    interactions: ['Deducts gold directly from physical Gold Basin storage across the map.'],
    warnings: ['Requires physical gold stored inside at least one Gold Basin.'],
    relatedIds: ['gold_basin', 'gold_dust'],
    keywords: ['gold', 'shop', 'upgrade', 'mining', 'panning', 'magnet'],
    getLiveStats: () => [
      { label: 'Footprint', value: '2×2 tiles (solid)' },
      { label: 'Upgrades', value: 'Mining Tier, Panning, Magnet Reach' },
    ],
  },

  sluice_box: {
    id: 'sluice_box',
    name: 'Sluice Box',
    icon: '🪵',
    category: 'Power & Storage',
    summary: 'Tier 1 rotatable 2×1 gravity trap that washes Dirt/Sand onward while capturing heavy Gold Dust.',
    howToUse: [
      'Rotate with R and place in a Water stream above a Gold Collection Basin.',
      'Use a One-Way Valve to regulate flow—excessive surge velocity washes gold past the riffles.',
    ],
    interactions: ['Drops captured Gold Dust into a Gold Basin below, or stores up to 20 Gold for Mouse 1 pickup.'],
    warnings: ['Requires flowing Water inside the sluice channel.'],
    relatedIds: ['gold_basin', 'gold_dust', 'one_way_valve'],
    keywords: ['sluice', 'gravity', 'trap', 'gold', 'tier 1', 'panning'],
    getLiveStats: () => [
      { label: 'Footprint', value: '2×1 tiles (rotatable)' },
      { label: 'Base Capture', value: '85% (drops at high surge)' },
    ],
  },

  rock_crusher: {
    id: 'rock_crusher',
    name: 'Rock Crusher',
    icon: '⚙',
    category: 'Power & Storage',
    summary: 'Tier 2 powered 2×2 machine (450 W) that pulverizes hard Stone and Ores into Crushed Ore.',
    howToUse: [
      'Connect to PowerGrid (supports behind-wall Copper Wire) and feed Stone or Ores onto its top intake.',
      'Smelt the output Crushed Ore above 1064 °C to separate light Molten Slag from heavy Molten Gold.',
    ],
    interactions: ['Requires PowerGrid voltage; pauses when unpowered.'],
    warnings: ['Keep the bottom output port clear so Crushed Ore can drop cleanly.'],
    relatedIds: ['crushed_ore', 'copper_wire', 'electrolysis_cell'],
    keywords: ['crusher', 'stone', 'ore', 'crushed', 'tier 2'],
    getLiveStats: () => [
      { label: 'Power Draw', value: '450 W' },
      { label: 'Output', value: 'Crushed Ore (1064 °C smelt)' },
    ],
  },

  electrolysis_cell: {
    id: 'electrolysis_cell',
    name: 'Electrolysis Cell',
    icon: '⚡',
    category: 'Power & Storage',
    summary: 'Tier 3 high-power 2×2 refiner (1200 W) that converts Crushed Ore + Water into Gold Nuggets.',
    howToUse: [
      'Supply 1200 W via Copper Wire and feed Crushed Ore + Water onto the top intake.',
      'Output Gold Nuggets drop from the bottom port into a Gold Basin (worth 2 Gold each).',
    ],
    interactions: ['Scales throughput with grid voltage ratio; pauses cleanly when underpowered.'],
    warnings: ['High continuous power draw (1200 W) can brown out weak early grids.'],
    relatedIds: ['crushed_ore', 'gold_nugget', 'gold_basin'],
    keywords: ['electrolysis', 'refining', 'gold', 'nugget', 'tier 3', 'power'],
    getLiveStats: () => [
      { label: 'Power Draw', value: '1200 W' },
      { label: 'Output', value: 'Gold Nugget (2 Gold value)' },
    ],
  },

  crushed_ore: {
    id: 'crushed_ore',
    name: 'Crushed Ore',
    icon: '🪨',
    category: 'Resources',
    summary: 'Pulverized rock and ore concentrate produced by the Rock Crusher.',
    howToUse: [
      'Heat above 1064 °C to melt into floating Molten Slag + sinking Molten Gold.',
      'Or feed with Water into an Electrolysis Cell for direct Gold Nugget refining.',
    ],
    interactions: ['Melts at ≥1064 °C into Molten Gold (32%) and Molten Slag (68%).'],
    warnings: ['Keep away from uncontained water when superheated.'],
    relatedIds: ['rock_crusher', 'electrolysis_cell', 'gold_nugget'],
    keywords: ['crushed', 'ore', 'smelt', 'slag', '1064'],
    getLiveStats: () => [
      { label: 'Smelt Temp', value: '1064 °C' },
      { label: 'Gold Fraction', value: '32% Molten Gold / 68% Slag' },
    ],
  },

  gold_nugget: {
    id: 'gold_nugget',
    name: 'Gold Nugget',
    icon: '🪙',
    category: 'Resources',
    summary: 'High-purity refined gold nugget formed from cooled Molten Gold or Electrolysis Cells.',
    howToUse: [
      'Drop into a Gold Collection Basin (worth 2 Gold per nugget) or Right-Click to deposit.',
    ],
    interactions: ['High density (135) sinks through water, dirt, and sand into Gold Basins.'],
    warnings: ['Must be deposited into a Gold Basin to spend at the Gold Shop.'],
    relatedIds: ['gold_basin', 'gold_shop', 'electrolysis_cell'],
    keywords: ['gold', 'nugget', 'refined', 'currency'],
    getLiveStats: () => [
      { label: 'Basin Value', value: '2 Gold per nugget' },
      { label: 'Density', value: '135' },
    ],
  },
};

export function createFallbackWikiEntry(item: InventoryItem): WikiEntry {
  return {
    id: item.itemId,
    name: item.name,
    icon: item.icon,
    category: categoryFromItem(item),
    summary: `${item.name} (${item.category}) registered in the world item database.`,
    howToUse: ['Place in your 10-slot hotbar and use in the world.'],
    interactions: ['Interacts with the falling-sand, thermal, and pressure simulation.'],
    warnings: [],
    relatedIds: [],
    keywords: [item.itemId.toLowerCase(), item.name.toLowerCase(), item.category],
    getLiveStats: () => {
      const stats: WikiStat[] = [
        { label: 'Category', value: item.category },
        { label: 'Max Stack', value: `${item.maxStack}` },
      ];
      if (item.uValue !== undefined) {
        stats.unshift({ label: 'U-Value', value: formatUValue(item.uValue) });
      }
      return stats;
    },
  };
}

export const WIKI_UNLOCK_REQUIREMENTS: Record<string, WikiUnlockRequirement> = {
  BURNER: { researchId: 'wood_combustion' },
  CONVEYOR: { researchId: 'wood_combustion' },
  LAUNCHER: { researchId: 'wood_combustion' },
  FILTER: { researchId: 'wood_combustion' },
  FLAMETHROWER: { researchId: 'wood_combustion' },
  waterwheel: { researchId: 'waterwheel_power' },
  sluice_box: { researchId: 'sluice_refining' },
  SHAKER: { researchId: 'sluice_refining' },
  COLLECTOR: { researchId: 'sluice_refining' },
  SEAL_WALL: { researchId: 'concrete_batching' },
  concrete: { researchId: 'concrete_batching' },
  cement_powder: { researchId: 'concrete_batching' },
  AIRLOCK: { researchId: 'housing_trade' },
  insulation_block: { researchId: 'thermal_insulation' },
  super_insulation_block: { researchId: 'thermal_insulation' },
  INSULATED_TANK: { researchId: 'thermal_insulation' },
  insulated_tank: { researchId: 'thermal_insulation' },
  MOLTEN_METAL: { researchId: 'thermal_insulation' },
  molten_metal: { researchId: 'thermal_insulation' },
  PUMP: { researchId: 'pressurized_steam' },
  PIPE: { researchId: 'pressurized_steam' },
  DUCT: { researchId: 'pressurized_steam' },
  VALVE: { researchId: 'pressurized_steam' },
  NOZZLE: { researchId: 'pressurized_steam' },
  LIQUID_VENT: { researchId: 'pressurized_steam' },
  WATER_BRUSH: { researchId: 'pressurized_steam' },
  ONE_WAY_VALVE: { researchId: 'pressurized_steam' },
  one_way_valve: { researchId: 'pressurized_steam' },
  BLOWER: { researchId: 'pressurized_steam' },
  STEAM_TURBINE: { researchId: 'pressurized_steam' },
  ELECTRIC_HEATER: { researchId: 'pressurized_steam' },
  CONDENSER: { researchId: 'pressurized_steam' },
  COAL_BOILER: { researchId: 'pressurized_steam' },
  WIND_TURBINE: { researchId: 'pressurized_steam' },
  PURIFICATION_PYLON: { researchId: 'pressurized_steam' },
  AIR_CANNON: { researchId: 'pressurized_steam' },
  LASER_TURRET: { researchId: 'pressurized_steam' },
  STEAM_VENT_TRAP: { researchId: 'pressurized_steam' },
  explosive_launcher: { researchId: 'pressurized_steam' },
  steel_block: { researchId: 'ore_crushing_smelting' },
  copper_block: { researchId: 'ore_crushing_smelting' },
  rock_crusher: { researchId: 'ore_crushing_smelting' },
  crushed_ore: { researchId: 'ore_crushing_smelting', itemId: 'crushed_ore' },
  gold_nugget: { anyResearchIds: ['ore_crushing_smelting', 'electrolysis_refining'], itemId: 'gold_nugget' },
  electrolysis_cell: { researchId: 'electrolysis_refining' },
  TESLA_COIL: { researchId: 'electrolysis_refining' },
  RAILGUN: { researchId: 'electrolysis_refining' },
  URANIUM: { researchId: 'electrolysis_refining', itemId: 'URANIUM' },
};

function withUnlockReq(entry: WikiEntry): WikiEntry {
  const req = entry.unlockRequirement ?? WIKI_UNLOCK_REQUIREMENTS[entry.id] ?? 'always';
  if (entry.unlockRequirement === req) return entry;
  return { ...entry, unlockRequirement: req };
}

export function isWikiEntryUnlocked(entry: WikiEntry, ctx: WikiVisibilityContext): boolean {
  if (ctx.godMode) return true;
  const req = entry.unlockRequirement ?? WIKI_UNLOCK_REQUIREMENTS[entry.id] ?? 'always';
  if (req === 'always') return true;
  if (req.researchId && ctx.unlockedResearchIds.has(req.researchId)) return true;
  if (req.itemId && ctx.ownedItemIds?.has(req.itemId)) return true;
  if (req.anyResearchIds && req.anyResearchIds.some((id) => ctx.unlockedResearchIds.has(id))) return true;
  if (req.anyItemIds && req.anyItemIds.some((id) => ctx.ownedItemIds?.has(id))) return true;
  return false;
}

export function getWikiEntries(): WikiEntry[] {
  const entries: WikiEntry[] = Object.values(WIKI_ENTRIES_MAP).map(withUnlockReq);
  const knownIds = new Set(entries.map((e) => e.id));

  // Ensure every registered item in ALL_REGISTERED_ITEMS has an entry (or safe fallback)
  for (const item of ALL_REGISTERED_ITEMS) {
    if (!knownIds.has(item.itemId)) {
      entries.push(withUnlockReq(createFallbackWikiEntry(item)));
      knownIds.add(item.itemId);
    }
  }
  return entries;
}

export function filterVisibleWikiEntries(
  entries: WikiEntry[],
  ctx: WikiVisibilityContext
): WikiEntry[] {
  return entries.filter((e) => isWikiEntryUnlocked(e, ctx));
}

export function getWikiUnlockCounts(ctx: WikiVisibilityContext): { unlocked: number; total: number } {
  const all = getWikiEntries();
  const unlocked = all.filter((e) => isWikiEntryUnlocked(e, ctx)).length;
  return { unlocked, total: all.length };
}

export function getWikiEntry(id: string): WikiEntry {
  const direct = WIKI_ENTRIES_MAP[id];
  if (direct) return withUnlockReq(direct);

  const byToolOrId = ALL_REGISTERED_ITEMS.find((it) => it.itemId === id || it.toolId === id);
  if (byToolOrId) {
    return withUnlockReq(WIKI_ENTRIES_MAP[byToolOrId.itemId] ?? createFallbackWikiEntry(byToolOrId));
  }

  return withUnlockReq(
    createFallbackWikiEntry({
      itemId: id,
      name: id,
      icon: '?',
      stackCount: 1,
      maxStack: 1,
      category: 'resource',
    })
  );
}

export function getWikiEntryForItem(item: InventoryItem | null | undefined): WikiEntry | null {
  if (!item) return null;
  return withUnlockReq(
    WIKI_ENTRIES_MAP[item.itemId] ?? (item.toolId ? WIKI_ENTRIES_MAP[item.toolId] : undefined) ?? createFallbackWikiEntry(item)
  );
}

export function searchWikiEntries(
  query: string,
  category: WikiCategory | 'ALL' = 'ALL',
  ctx?: WikiVisibilityContext
): WikiEntry[] {
  const q = query.trim().toLowerCase();
  const base = ctx ? filterVisibleWikiEntries(getWikiEntries(), ctx) : getWikiEntries();
  return base.filter((entry) => {
    if (category !== 'ALL' && entry.category !== category) return false;
    if (!q) return true;
    const statsText = entry
      .getLiveStats()
      .map((s) => `${s.label} ${s.value}`)
      .join(' ')
      .toLowerCase();
    const haystack = [
      entry.id,
      entry.name,
      entry.category,
      entry.summary,
      ...(entry.keywords ?? []),
      statsText,
    ]
      .join(' ')
      .toLowerCase();
    return haystack.includes(q);
  });
}

export function searchVisibleWikiEntries(
  query: string,
  category: WikiCategory | 'ALL',
  ctx: WikiVisibilityContext
): WikiEntry[] {
  return searchWikiEntries(query, category, ctx);
}

export function groupWikiEntriesByCategory(entries: WikiEntry[]): Record<WikiCategory, WikiEntry[]> {
  const grouped: Record<WikiCategory, WikiEntry[]> = {
    'Blocks & Insulation': [],
    'Fluids & Pipes': [],
    'Heat & Fuels': [],
    'Power & Storage': [],
    'Weapons': [],
    'Tools': [],
    'Resources': [],
  };
  for (const entry of entries) {
    grouped[entry.category].push(entry);
  }
  return grouped;
}
