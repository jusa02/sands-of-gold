import { Material } from './materials';

export const GRID_W = 2400;
export const GRID_H = 1920;
export const TILE_SIZE = 4;
export const TILES_W = GRID_W / TILE_SIZE; // 600
export const TILES_H = GRID_H / TILE_SIZE; // 480

export const enum MachineType {
  NONE = 0,
  CONVEYOR = 1,
  SHAKER = 2,
  LAUNCHER = 3,
  COLLECTOR = 4,
  FILTER = 5,
  PUMP = 6,
  PIPE = 7,
  LIQUID_VENT = 8,
  BURNER = 9,
  KINETIC_PRESS = 10,
  WATER_SOURCE = 11,
  SEAL_WALL = 12,
  BLOWER = 13,
  DUCT = 14,
  VALVE = 15,
  AIRLOCK = 16,
  NOZZLE = 17,
  WIND_TURBINE = 18,
  ELECTRIC_HEATER = 19,
  STEAM_TURBINE = 20,
  PURIFICATION_PYLON = 21,
  AIR_CANNON = 22,
  LASER_TURRET = 23,
  INSULATION_BLOCK = 24,
  STEEL_BLOCK = 25,
  COPPER_BLOCK = 26,
  SUPER_INSULATION_BLOCK = 27,
  HAND_CRANK = 28,
  WATERWHEEL = 29,
  RESEARCH_SINK = 30,
  COPPER_WIRE = 31,
  INSULATED_TANK = 32,
  ONE_WAY_VALVE = 33,
  GOLD_BASIN = 34,
  GOLD_SHOP = 35,
  SLUICE_BOX = 36,
  ROCK_CRUSHER = 37,
  ELECTROLYSIS_CELL = 38,
  STONE_MILL = 39,
  GRINDER = 40,
}

export type FilterMode = 'ALLOW' | 'BLOCK';
export type CostMap = Record<string, number>;

export type MachineRotation = 0 | 1 | 2 | 3; // 0 = 0°, 1 = 90°, 2 = 180°, 3 = 270°

export interface MachineTile {
  type: MachineType;
  dir: -1 | 1; // 1 = right, -1 = left
  rotation: MachineRotation;
  anchorDx: number;
  anchorDy: number;
  filterMaterial: Material;
  filterMode: FilterMode;
  grounded: boolean;
  clogged: boolean;
  airlockClosed: boolean;
  valveOpen?: boolean;
  storedGold?: number;
  maxGold?: number;
  paidMaterials: CostMap;
  activeTick: number;
  spinRate?: number;
  outputW?: number;
  waterFlux?: number;
  crankedTick?: number;
  gridConnected?: boolean;
}

export interface MachineDef {
  type: MachineType;
  name: string;
  shortName: string;
  description: string;
  cost: CostMap;
  solidToSand: boolean;
  widthTiles?: number;
  heightTiles?: number;
  uValue?: number | null; // W/(m²·K)
  color: string;
  accent: string;
}

export const MACHINE_DEFS: Record<MachineType, MachineDef> = {
  [MachineType.NONE]: {
    type: MachineType.NONE,
    name: 'None',
    shortName: 'None',
    description: '',
    cost: {},
    solidToSand: false,
    color: '#000000',
    accent: '#000000',
  },
  [MachineType.CONVEYOR]: {
    type: MachineType.CONVEYOR,
    name: 'Conveyor Belt',
    shortName: 'Conveyor',
    description: 'Moves solid particles horizontally in the arrow direction.',
    cost: { STONE: 2, SAND: 2 },
    solidToSand: true,
    color: '#475569',
    accent: '#38bdf8',
  },
  [MachineType.SHAKER]: {
    type: MachineType.SHAKER,
    name: 'Gold Shaker',
    shortName: 'Shaker',
    description: 'Separates Wet Sand into Gold (drops down) and Residue (kicks sideways). Keep side clear!',
    cost: { STONE: 4, DIRT: 2 },
    solidToSand: true,
    color: '#92400e',
    accent: '#fbbf24',
  },
  [MachineType.LAUNCHER]: {
    type: MachineType.LAUNCHER,
    name: 'Launcher',
    shortName: 'Launcher',
    description: 'Scoops solids and throws them in a parabolic arc.',
    cost: { STONE: 4, SAND: 3 },
    solidToSand: true,
    color: '#334155',
    accent: '#fb923c',
  },
  [MachineType.COLLECTOR]: {
    type: MachineType.COLLECTOR,
    name: 'Collector',
    shortName: 'Collector',
    description: 'Absorbs Gold into your treasury. Must rest on solid ground.',
    cost: { STONE: 4, DIRT: 2 },
    solidToSand: true,
    color: '#78350f',
    accent: '#facc15',
  },
  [MachineType.FILTER]: {
    type: MachineType.FILTER,
    name: 'Basic Filter',
    shortName: 'Filter',
    description: 'Allows or blocks a chosen material from passing downward.',
    cost: { STONE: 3, SAND: 3 },
    solidToSand: true,
    color: '#1e3a8a',
    accent: '#60a5fa',
  },
  [MachineType.PUMP]: {
    type: MachineType.PUMP,
    name: 'Water Pump',
    shortName: 'Pump',
    description: 'Draws Water into connected Pipes toward Liquid Vents.',
    cost: { STONE: 5, SAND: 3 },
    solidToSand: true,
    color: '#0e7490',
    accent: '#22d3ee',
  },
  [MachineType.PIPE]: {
    type: MachineType.PIPE,
    name: 'Pipe',
    shortName: 'Pipe',
    description: 'Transports pumped Water in the background without blocking sand.',
    cost: { STONE: 2 },
    solidToSand: false,
    color: '#155e75',
    accent: '#67e8f9',
  },
  [MachineType.LIQUID_VENT]: {
    type: MachineType.LIQUID_VENT,
    name: 'Liquid Vent',
    description: 'Outputs Water pumped through connected Pipes.',
    shortName: 'Vent',
    cost: { STONE: 3, DIRT: 1 },
    solidToSand: true,
    color: '#164e63',
    accent: '#38bdf8',
  },
  [MachineType.BURNER]: {
    type: MachineType.BURNER,
    name: 'Burner',
    shortName: 'Burner',
    description: 'Emits Fire upward to burn Residue into Burnt Residue.',
    cost: { STONE: 5, DIRT: 3 },
    solidToSand: true,
    color: '#7f1d1d',
    accent: '#f97316',
  },
  [MachineType.KINETIC_PRESS]: {
    type: MachineType.KINETIC_PRESS,
    name: 'Kinetic Press',
    shortName: 'Press',
    description: 'Crushes Burnt Residue into 1 Seed + 1 Gold below.',
    cost: { STONE: 8, SAND: 4 },
    solidToSand: true,
    color: '#4c1d95',
    accent: '#c084fc',
  },
  [MachineType.WATER_SOURCE]: {
    type: MachineType.WATER_SOURCE,
    name: 'Infinite Spring',
    shortName: 'Spring',
    description: 'Slowly emits Water into open space below.',
    cost: { STONE: 8, SAND: 6 },
    solidToSand: true,
    color: '#1d4ed8',
    accent: '#93c5fd',
  },
  [MachineType.SEAL_WALL]: {
    type: MachineType.SEAL_WALL,
    name: 'Concrete Block',
    shortName: 'Concrete',
    description: 'Basic structural building block. Airtight, waterproof, U=2.15 W/(m²·K).',
    cost: { STONE: 2, DIRT: 2 },
    solidToSand: true,
    uValue: 2.15,
    color: '#64748b',
    accent: '#cbd5e1',
  },
  [MachineType.BLOWER]: {
    type: MachineType.BLOWER,
    name: 'Overpressure Blower',
    shortName: 'Blower',
    description: 'Generates zero-heat directional overpressure in the arrow direction, pressurizing rooms without heating.',
    cost: { STONE: 5, SAND: 3 },
    solidToSand: false,
    color: '#9a3412',
    accent: '#fb923c',
  },
  [MachineType.DUCT]: {
    type: MachineType.DUCT,
    name: 'Pressure Duct',
    shortName: 'Duct',
    description: 'Insulated airflow channel carrying hot pressurized air without leaking.',
    cost: { STONE: 2 },
    solidToSand: false,
    color: '#475569',
    accent: '#cbd5e1',
  },
  [MachineType.VALVE]: {
    type: MachineType.VALVE,
    name: 'Relief Valve',
    shortName: 'Valve',
    description: 'One-way pressure valve: opens above +18 kPa to vent hot air in arrow direction.',
    cost: { STONE: 4, DIRT: 2 },
    solidToSand: false,
    color: '#0f766e',
    accent: '#2dd4bf',
  },
  [MachineType.AIRLOCK]: {
    type: MachineType.AIRLOCK,
    name: 'Blast Airlock',
    shortName: 'Airlock',
    description: 'Toggleable airtight door (click with Airlock tool to open/close without losing seal).',
    cost: { STONE: 4, SAND: 2 },
    solidToSand: false,
    color: '#1e3a8a',
    accent: '#60a5fa',
  },
  [MachineType.NOZZLE]: {
    type: MachineType.NOZZLE,
    name: 'Diffuser Nozzle',
    shortName: 'Nozzle',
    description: 'Focuses escaping overpressure into a high-velocity hot-air jet onto water.',
    cost: { STONE: 4, SAND: 2 },
    solidToSand: false,
    color: '#7c2d12',
    accent: '#facc15',
  },
  [MachineType.WIND_TURBINE]: {
    type: MachineType.WIND_TURBINE,
    name: 'Wind Turbine',
    shortName: 'Wind',
    description: 'Generates electricity from wind speed and air density.',
    cost: { STONE: 5, SAND: 3 },
    solidToSand: false,
    widthTiles: 2,
    heightTiles: 1,
    color: '#1e293b',
    accent: '#38bdf8',
  },
  [MachineType.ELECTRIC_HEATER]: {
    type: MachineType.ELECTRIC_HEATER,
    name: 'Electric Heater',
    shortName: 'Heater',
    description: 'Converts grid electricity into heat to warm water and air.',
    cost: { STONE: 4, SAND: 2 },
    solidToSand: false,
    color: '#7f1d1d',
    accent: '#f87171',
  },
  [MachineType.STEAM_TURBINE]: {
    type: MachineType.STEAM_TURBINE,
    name: 'Steam Turbine',
    shortName: 'Turbine',
    description: 'Generates electricity from rising steam and pressure differentials.',
    cost: { STONE: 6, SAND: 4 },
    solidToSand: false,
    widthTiles: 2,
    heightTiles: 1,
    color: '#312e81',
    accent: '#a78bfa',
  },
  [MachineType.PURIFICATION_PYLON]: {
    type: MachineType.PURIFICATION_PYLON,
    name: 'Purification Pylon',
    shortName: 'Pylon',
    description: 'Purges corruption in a radius using power & pressure. Attracts enemies while active.',
    cost: { STONE: 6, SAND: 4 },
    solidToSand: false,
    color: '#065f46',
    accent: '#34d399',
  },
  [MachineType.AIR_CANNON]: {
    type: MachineType.AIR_CANNON,
    name: 'Compressed Air Cannon',
    shortName: 'AirGun',
    description: 'Fires pressurized air bolts at nearby corrupted enemies.',
    cost: { STONE: 5, SAND: 3 },
    solidToSand: false,
    color: '#78350f',
    accent: '#fbbf24',
  },
  [MachineType.LASER_TURRET]: {
    type: MachineType.LASER_TURRET,
    name: 'Laser Turret',
    shortName: 'Laser',
    description: 'High-power beam turret. Draws grid power and generates heat.',
    cost: { STONE: 8, SAND: 4 },
    solidToSand: false,
    color: '#881337',
    accent: '#f43f5e',
  },
  [MachineType.INSULATION_BLOCK]: {
    type: MachineType.INSULATION_BLOCK,
    name: 'Insulation Block',
    shortName: 'Insul',
    description: 'High-resistance thermal barrier (U=0.20 W/(m²·K)). Combines in series with walls.',
    cost: { STONE: 2, DIRT: 2 },
    solidToSand: true,
    uValue: 0.2,
    color: '#ca8a04',
    accent: '#fef08a',
  },
  [MachineType.STEEL_BLOCK]: {
    type: MachineType.STEEL_BLOCK,
    name: 'Steel Block',
    shortName: 'Steel',
    description: 'High-strength conductive wall (k=50 W/(m·K), U=5.56 W/(m²·K)). Transfers heat rapidly.',
    cost: { STONE: 4 },
    solidToSand: true,
    uValue: 5.56,
    color: '#64748b',
    accent: '#cbd5e1',
  },
  [MachineType.COPPER_BLOCK]: {
    type: MachineType.COPPER_BLOCK,
    name: 'Copper Block',
    shortName: 'Copper',
    description: 'Ultra-conductive heat exchanger wall (k=400 W/(m·K), U=5.84 W/(m²·K)).',
    cost: { STONE: 4, DIRT: 2 },
    solidToSand: true,
    uValue: 5.84,
    color: '#b45309',
    accent: '#fb923c',
  },
  [MachineType.SUPER_INSULATION_BLOCK]: {
    type: MachineType.SUPER_INSULATION_BLOCK,
    name: 'Super Insulation Block',
    shortName: 'SuperIns',
    description: 'Aerogel thermal barrier (U=0.05 W/(m²·K)), 4x stronger than standard insulation.',
    cost: { STONE: 4, DIRT: 4 },
    solidToSand: true,
    uValue: 0.05,
    color: '#0f766e',
    accent: '#5eead4',
  },
  [MachineType.HAND_CRANK]: {
    type: MachineType.HAND_CRANK,
    name: 'Hand-Crank Generator',
    shortName: 'Crank',
    description: 'Tier 0 manual generator. Hold Left-Click on it to crank out 450 W bursts for early Research Points.',
    cost: { STONE: 2, DIRT: 2 },
    solidToSand: false,
    color: '#b45309',
    accent: '#fbbf24',
  },
  [MachineType.WATERWHEEL]: {
    type: MachineType.WATERWHEEL,
    name: 'Waterwheel',
    shortName: 'Wheel',
    description: '2×2 hydro-mechanical wheel. Harvests falling water & condensed rain into continuous electricity (up to 2400 W).',
    cost: { STONE: 4, DIRT: 4 },
    solidToSand: false,
    widthTiles: 2,
    heightTiles: 2,
    color: '#0e7490',
    accent: '#38bdf8',
  },
  [MachineType.RESEARCH_SINK]: {
    type: MachineType.RESEARCH_SINK,
    name: 'Research Energy Sink',
    shortName: 'ResSink',
    description: 'Indestructible 6×6 starter power-sink station. Connect generators via Copper Wire to earn Research Points.',
    cost: { STONE: 4 },
    solidToSand: true,
    widthTiles: 6,
    heightTiles: 6,
    color: '#1e3a8a',
    accent: '#60a5fa',
  },
  [MachineType.COPPER_WIRE]: {
    type: MachineType.COPPER_WIRE,
    name: 'Copper Wire',
    shortName: 'Wire',
    description: 'Conductive copper wiring. Connects generators to the Research Energy Sink and electrical consumers.',
    cost: { STONE: 1 },
    solidToSand: false,
    color: '#b45309',
    accent: '#f59e0b',
  },
  [MachineType.INSULATED_TANK]: {
    type: MachineType.INSULATED_TANK,
    name: 'Insulated Thermal Tank',
    shortName: 'Tank',
    description: '2×2 insulated vessel storing hot water, pressurized steam, or molten metal with minimal heat loss.',
    cost: { STONE: 8, SAND: 4 },
    solidToSand: false,
    widthTiles: 2,
    heightTiles: 2,
    uValue: 0.08,
    color: '#334155',
    accent: '#fb923c',
  },
  [MachineType.ONE_WAY_VALVE]: {
    type: MachineType.ONE_WAY_VALVE,
    name: 'One-Way Valve',
    shortName: '1-Way',
    description: 'Rotatable directional check valve for steam, water, or gas. Click in world to toggle OPEN/CLOSED; blocks reverse flow.',
    cost: { STONE: 3, SAND: 1 },
    solidToSand: false,
    color: '#1e293b',
    accent: '#4ade80',
  },
  [MachineType.GOLD_BASIN]: {
    type: MachineType.GOLD_BASIN,
    name: 'Gold Collection Basin',
    shortName: 'Basin',
    description: '2×1 physical currency basin. Catches sinking Gold Dust and holds spendable Gold for the Gold Shop.',
    cost: { STONE: 4 },
    solidToSand: false,
    widthTiles: 2,
    heightTiles: 1,
    color: '#422006',
    accent: '#facc15',
  },
  [MachineType.GOLD_SHOP]: {
    type: MachineType.GOLD_SHOP,
    name: 'Gold Upgrade Shop',
    shortName: 'Shop',
    description: '2×2 upgrade terminal. Click to spend physical Gold from Gold Basins on Mining Power and Panning upgrades.',
    cost: { STONE: 6 },
    solidToSand: true,
    widthTiles: 2,
    heightTiles: 2,
    color: '#312e81',
    accent: '#facc15',
  },
  [MachineType.SLUICE_BOX]: {
    type: MachineType.SLUICE_BOX,
    name: 'Sluice Box',
    shortName: 'Sluice',
    description: '2×1 rotatable gravity trap. Water washes Dirt/Sand onward while dense Gold Dust sinks into riffles or a Gold Basin below.',
    cost: { STONE: 6, WOOD_LOG: 4 },
    solidToSand: false,
    widthTiles: 2,
    heightTiles: 1,
    color: '#78350f',
    accent: '#fbbf24',
  },
  [MachineType.ROCK_CRUSHER]: {
    type: MachineType.ROCK_CRUSHER,
    name: 'Rock Crusher',
    shortName: 'Crusher',
    description: '2×2 powered crusher (450 W). Pulverizes Stone & Ores into Crushed Ore for 1064 °C smelting or electrolysis.',
    cost: { STONE: 12, IRON_ORE: 6 },
    solidToSand: true,
    widthTiles: 2,
    heightTiles: 2,
    color: '#475569',
    accent: '#f97316',
  },
  [MachineType.ELECTROLYSIS_CELL]: {
    type: MachineType.ELECTROLYSIS_CELL,
    name: 'Electrolysis Cell',
    shortName: 'Electrolysis',
    description: '2×2 high-power refiner (1200 W). Refines Crushed Ore + Water into high-purity Gold Nuggets scaled by supplied power.',
    cost: { STEEL_BLOCK: 4, COPPER_BLOCK: 4 },
    solidToSand: true,
    widthTiles: 2,
    heightTiles: 2,
    color: '#0f766e',
    accent: '#2dd4bf',
  },
  [MachineType.STONE_MILL]: {
    type: MachineType.STONE_MILL,
    name: 'Stone Mill',
    shortName: 'Mill',
    description: '1×1 gravity crusher. Passively crushes falling Stone into Crushed Stone (0 W), or 4.5× faster with power. Press R to rotate output.',
    cost: { WOOD: 4, STONE: 4 },
    solidToSand: true,
    color: '#64748b',
    accent: '#fbbf24',
  },
  [MachineType.GRINDER]: {
    type: MachineType.GRINDER,
    name: 'Grinder',
    shortName: 'Grinder',
    description: '1×1 powered grinder (200–2000 W). Crushes falling Stone into Fine Stone scaled by supplied grid watts.',
    cost: { STONE: 6, COPPER_ORE: 4 },
    solidToSand: true,
    color: '#334155',
    accent: '#38bdf8',
  },
};

export function isPowerConnectableMachine(type: MachineType): boolean {
  return (
    type === MachineType.COPPER_WIRE ||
    type === MachineType.RESEARCH_SINK ||
    type === MachineType.HAND_CRANK ||
    type === MachineType.WATERWHEEL ||
    type === MachineType.WIND_TURBINE ||
    type === MachineType.STEAM_TURBINE ||
    type === MachineType.ELECTRIC_HEATER ||
    type === MachineType.BLOWER ||
    type === MachineType.PUMP ||
    type === MachineType.BURNER ||
    type === MachineType.PURIFICATION_PYLON ||
    type === MachineType.AIR_CANNON ||
    type === MachineType.LASER_TURRET ||
    type === MachineType.ROCK_CRUSHER ||
    type === MachineType.ELECTROLYSIS_CELL ||
    type === MachineType.STONE_MILL ||
    type === MachineType.GRINDER
  );
}

export function createEmptyMachineTile(): MachineTile {
  return {
    type: MachineType.NONE,
    dir: 1,
    rotation: 0,
    anchorDx: 0,
    anchorDy: 0,
    filterMaterial: Material.GOLD,
    filterMode: 'ALLOW',
    grounded: true,
    clogged: false,
    airlockClosed: true,
    valveOpen: true,
    paidMaterials: {},
    activeTick: -100,
  };
}

export function getRotatedMachineDimensions(
  type: MachineType,
  rotation: MachineRotation = 0
): { w: number; h: number } {
  const def = MACHINE_DEFS[type];
  const bw = def?.widthTiles ?? 1;
  const bh = def?.heightTiles ?? 1;
  return rotation === 1 || rotation === 3 ? { w: bh, h: bw } : { w: bw, h: bh };
}

export function isDirectionalMachine(type: MachineType): boolean {
  return (
    type === MachineType.BLOWER ||
    type === MachineType.NOZZLE ||
    type === MachineType.VALVE ||
    type === MachineType.ONE_WAY_VALVE ||
    type === MachineType.DUCT ||
    type === MachineType.LAUNCHER ||
    type === MachineType.PUMP ||
    type === MachineType.WIND_TURBINE ||
    type === MachineType.STEAM_TURBINE ||
    type === MachineType.WATERWHEEL ||
    type === MachineType.AIR_CANNON ||
    type === MachineType.LASER_TURRET ||
    type === MachineType.SLUICE_BOX ||
    type === MachineType.GOLD_BASIN ||
    type === MachineType.STONE_MILL ||
    type === MachineType.GRINDER
  );
}

export function isMachineSolid(type: MachineType): boolean {
  return MACHINE_DEFS[type].solidToSand;
}
