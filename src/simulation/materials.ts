export const enum Material {
  EMPTY = 0,
  DIRT = 1,
  SAND = 2,
  WATER = 3,
  RESIDUE = 5,
  BURNT_RESIDUE = 6,
  GOLD = 7,
  STONE = 8,
  BEDROCK = 9,
  FIRE = 10,
  STEAM = 11,
  SEED = 12,
  WET_SEED = 13,
  ICE = 14,
  SNOW = 15,
  CLOUD = 16,
  COAL = 17,
  BURNING_COAL = 18,
  WOOD_LOG = 19,
  LIMESTONE = 20,
  SAND_GRAVEL = 21,
  IRON_ORE = 22,
  COPPER_ORE = 23,
  SULFUR = 24,
  LEAD_ORE = 25,
  QUARTZ_SILICON = 26,
  BURNING_WOOD = 27,
  LEAF = 28,
  MOLTEN_METAL = 29,
  CRUSHED_ORE = 30,
  MOLTEN_GOLD = 31,
  MOLTEN_SLAG = 32,
  GOLD_NUGGET = 33,
  LOOSE_STONE = 34,
  CRUSHED_STONE = 35,
  FINE_STONE = 36,
}

export const enum MaterialState {
  GAS = 0,
  LIQUID = 1,
  POWDER = 2,
  STATIC = 3,
}

export interface MaterialDef {
  id: Material;
  name: string;
  description: string;
  state: MaterialState;
  density: number;
  specificHeat: number; // Relative specific heat capacity (e.g. Water = 4.18, Air = 1.0, Gold = 0.13)
  conductivity: number; // Thermal conductivity 0..1
  flammable: boolean;
  /** Base RGB color [r, g, b] */
  color: [number, number, number];
  /** Per-pixel color noise amplitude */
  noise: number;
  /** Dispersion rate for liquids/gases */
  dispersion: number;
}

export const MATERIALS: Record<Material, MaterialDef> = {
  [Material.EMPTY]: {
    id: Material.EMPTY,
    name: 'Air',
    description: 'Empty space.',
    state: MaterialState.GAS,
    density: 0,
    specificHeat: 1.0,
    conductivity: 0.08,
    flammable: false,
    color: [16, 20, 28],
    noise: 0,
    dispersion: 0,
  },
  [Material.DIRT]: {
    id: Material.DIRT,
    name: 'Dirt',
    description: 'Earthy topsoil. Dig it up and wash it with water.',
    state: MaterialState.POWDER,
    density: 52,
    specificHeat: 1.2,
    conductivity: 0.22,
    flammable: false,
    color: [126, 86, 54],
    noise: 14,
    dispersion: 0,
  },
  [Material.SAND]: {
    id: Material.SAND,
    name: 'Sand',
    description: 'Dry mineral sand. Mix with water to form Wet Sand.',
    state: MaterialState.POWDER,
    density: 50,
    specificHeat: 0.83,
    conductivity: 0.16,
    flammable: false,
    color: [216, 182, 108],
    noise: 16,
    dispersion: 0,
  },
  [Material.WATER]: {
    id: Material.WATER,
    name: 'Water',
    description: 'Liquid water. Doubles sand volume into Wet Sand.',
    state: MaterialState.LIQUID,
    density: 20,
    specificHeat: 4.18,
    conductivity: 0.45,
    flammable: false,
    color: [44, 130, 212],
    noise: 10,
    dispersion: 5,
  },
  [Material.RESIDUE]: {
    id: Material.RESIDUE,
    name: 'Residue',
    description: 'Light shaker slag. Clear it or burn with Fire.',
    state: MaterialState.POWDER,
    density: 40,
    specificHeat: 0.9,
    conductivity: 0.2,
    flammable: true,
    color: [112, 106, 98],
    noise: 12,
    dispersion: 0,
  },
  [Material.BURNT_RESIDUE]: {
    id: Material.BURNT_RESIDUE,
    name: 'Burnt Residue',
    description: 'Dense ash. Crush in a Kinetic Press for Seed + Gold.',
    state: MaterialState.POWDER,
    density: 45,
    specificHeat: 0.85,
    conductivity: 0.18,
    flammable: false,
    color: [56, 54, 58],
    noise: 10,
    dispersion: 0,
  },
  [Material.GOLD]: {
    id: Material.GOLD,
    name: 'Gold Dust',
    description: 'Heavy precious metal extracted by washing Dirt & Sand with Water. Sinks straight into Gold Basins.',
    state: MaterialState.POWDER,
    density: 120,
    specificHeat: 0.13,
    conductivity: 0.9,
    flammable: false,
    color: [252, 206, 46],
    noise: 18,
    dispersion: 0,
  },
  [Material.STONE]: {
    id: Material.STONE,
    name: 'Stone',
    description: 'Solid rock shelf. Carve channels with your Shovel.',
    state: MaterialState.STATIC,
    density: 255,
    specificHeat: 0.84,
    conductivity: 0.36,
    flammable: false,
    color: [122, 130, 140],
    noise: 10,
    dispersion: 0,
  },
  [Material.BEDROCK]: {
    id: Material.BEDROCK,
    name: 'Bedrock',
    description: 'Indestructible deep crust.',
    state: MaterialState.STATIC,
    density: 255,
    specificHeat: 1.1,
    conductivity: 0.4,
    flammable: false,
    color: [38, 40, 48],
    noise: 6,
    dispersion: 0,
  },
  [Material.FIRE]: {
    id: Material.FIRE,
    name: 'Fire',
    description: 'Rising plasma. Burns Residue and boils Water.',
    state: MaterialState.GAS,
    density: -20,
    specificHeat: 0.5,
    conductivity: 0.4,
    flammable: false,
    color: [255, 118, 28],
    noise: 28,
    dispersion: 2,
  },
  [Material.STEAM]: {
    id: Material.STEAM,
    name: 'Steam',
    description: 'Rising vapor. Condenses back into Water.',
    state: MaterialState.GAS,
    density: -10,
    specificHeat: 2.0,
    conductivity: 0.25,
    flammable: false,
    color: [195, 212, 226],
    noise: 14,
    dispersion: 3,
  },
  [Material.SEED]: {
    id: Material.SEED,
    name: 'Seed',
    description: 'Refined mineral seed from Kinetic Press.',
    state: MaterialState.POWDER,
    density: 48,
    specificHeat: 1.3,
    conductivity: 0.2,
    flammable: true,
    color: [154, 186, 72],
    noise: 14,
    dispersion: 0,
  },
  [Material.WET_SEED]: {
    id: Material.WET_SEED,
    name: 'Wet Seed',
    description: 'Saturated seed. Shake for extra Gold!',
    state: MaterialState.POWDER,
    density: 62,
    specificHeat: 2.6,
    conductivity: 0.35,
    flammable: false,
    color: [96, 138, 62],
    noise: 12,
    dispersion: 0,
  },
  [Material.ICE]: {
    id: Material.ICE,
    name: 'Ice',
    description: 'Frozen water (<=0.1°C). Melts into Water above 0.1°C (273.25 K).',
    state: MaterialState.STATIC,
    density: 255,
    specificHeat: 2.1,
    conductivity: 0.5,
    flammable: false,
    color: [164, 224, 250],
    noise: 10,
    dispersion: 0,
  },
  [Material.SNOW]: {
    id: Material.SNOW,
    name: 'Snow',
    description: 'Frozen precipitation. Drifts in wind and melts above 0°C.',
    state: MaterialState.POWDER,
    density: 16,
    specificHeat: 1.9,
    conductivity: 0.12,
    flammable: false,
    color: [236, 244, 252],
    noise: 8,
    dispersion: 0,
  },
  [Material.CLOUD]: {
    id: Material.CLOUD,
    name: 'Cloud',
    description: 'Pushed by wind. Precipitates Rain (>0°C) or Snow (<0°C).',
    state: MaterialState.GAS,
    density: -5,
    specificHeat: 2.0,
    conductivity: 0.12,
    flammable: false,
    color: [224, 234, 246],
    noise: 14,
    dispersion: 2,
  },
  [Material.COAL]: {
    id: Material.COAL,
    name: 'Coal Ore',
    description: 'Dense slow-burning fuel. Ignites from fire or flamethrower.',
    state: MaterialState.STATIC,
    density: 85,
    specificHeat: 1.3,
    conductivity: 0.25,
    flammable: true,
    color: [34, 36, 44],
    noise: 10,
    dispersion: 0,
  },
  [Material.BURNING_COAL]: {
    id: Material.BURNING_COAL,
    name: 'Burning Coal',
    description: 'Slow-burning ember releasing steady heat and pressure.',
    state: MaterialState.STATIC,
    density: 85,
    specificHeat: 1.3,
    conductivity: 0.35,
    flammable: true,
    color: [220, 84, 22],
    noise: 18,
    dispersion: 0,
  },
  [Material.WOOD_LOG]: {
    id: Material.WOOD_LOG,
    name: 'Wood Log',
    description: 'Tier 0/1 tree timber. Burns quickly with high initial heat for early boilers.',
    state: MaterialState.STATIC,
    density: 42,
    specificHeat: 1.7,
    conductivity: 0.14,
    flammable: true,
    color: [112, 72, 42],
    noise: 12,
    dispersion: 0,
  },
  [Material.LIMESTONE]: {
    id: Material.LIMESTONE,
    name: 'Limestone',
    description: 'Sedimentary mineral rock used as the binder base for Concrete Batching.',
    state: MaterialState.STATIC,
    density: 78,
    specificHeat: 0.9,
    conductivity: 0.24,
    flammable: false,
    color: [194, 190, 172],
    noise: 12,
    dispersion: 0,
  },
  [Material.SAND_GRAVEL]: {
    id: Material.SAND_GRAVEL,
    name: 'Sand/Gravel',
    description: 'Coarse mineral aggregate used in Concrete Batching and insulation.',
    state: MaterialState.POWDER,
    density: 58,
    specificHeat: 0.85,
    conductivity: 0.2,
    flammable: false,
    color: [168, 156, 134],
    noise: 16,
    dispersion: 0,
  },
  [Material.IRON_ORE]: {
    id: Material.IRON_ORE,
    name: 'Iron Ore',
    description: 'Metallic ore for boilers, turbines, steel blocks, and structural machinery.',
    state: MaterialState.STATIC,
    density: 88,
    specificHeat: 0.5,
    conductivity: 0.55,
    flammable: false,
    color: [138, 102, 92],
    noise: 14,
    dispersion: 0,
  },
  [Material.COPPER_ORE]: {
    id: Material.COPPER_ORE,
    name: 'Copper Ore',
    description: 'High-conductivity ore for wiring, coils, heat exchangers, and copper blocks.',
    state: MaterialState.STATIC,
    density: 90,
    specificHeat: 0.39,
    conductivity: 0.78,
    flammable: false,
    color: [196, 112, 62],
    noise: 14,
    dispersion: 0,
  },
  [Material.SULFUR]: {
    id: Material.SULFUR,
    name: 'Sulfur',
    description: 'Volatile yellow mineral used in chemical fuel and industrial processing.',
    state: MaterialState.STATIC,
    density: 72,
    specificHeat: 0.71,
    conductivity: 0.12,
    flammable: true,
    color: [216, 198, 56],
    noise: 14,
    dispersion: 0,
  },
  [Material.LEAD_ORE]: {
    id: Material.LEAD_ORE,
    name: 'Lead Ore',
    description: 'Dense heavy metal for radiation/heat shielding and advanced insulation.',
    state: MaterialState.STATIC,
    density: 96,
    specificHeat: 0.13,
    conductivity: 0.42,
    flammable: false,
    color: [78, 86, 102],
    noise: 10,
    dispersion: 0,
  },
  [Material.QUARTZ_SILICON]: {
    id: Material.QUARTZ_SILICON,
    name: 'Quartz/Silicon',
    description: 'Crystalline silica used for thermal insulation, glass, and electronics.',
    state: MaterialState.STATIC,
    density: 76,
    specificHeat: 0.74,
    conductivity: 0.32,
    flammable: false,
    color: [222, 228, 240],
    noise: 12,
    dispersion: 0,
  },
  [Material.BURNING_WOOD]: {
    id: Material.BURNING_WOOD,
    name: 'Burning Wood',
    description: 'Fast-burning timber releasing rapid initial heat.',
    state: MaterialState.STATIC,
    density: 42,
    specificHeat: 1.7,
    conductivity: 0.25,
    flammable: true,
    color: [242, 128, 36],
    noise: 20,
    dispersion: 0,
  },
  [Material.LEAF]: {
    id: Material.LEAF,
    name: 'Tree Foliage',
    description: 'Canopy leaves on surface trees.',
    state: MaterialState.STATIC,
    density: 18,
    specificHeat: 1.5,
    conductivity: 0.09,
    flammable: true,
    color: [56, 134, 64],
    noise: 16,
    dispersion: 0,
  },
  [Material.MOLTEN_METAL]: {
    id: Material.MOLTEN_METAL,
    name: 'Molten Metal',
    description: 'High-temperature liquid metal thermal buffer. Boils contacting Water into Steam and solidifies when cooled.',
    state: MaterialState.LIQUID,
    density: 620,
    specificHeat: 0.45,
    conductivity: 0.85,
    flammable: false,
    color: [255, 132, 32],
    noise: 24,
    dispersion: 3,
  },
  [Material.CRUSHED_ORE]: {
    id: Material.CRUSHED_ORE,
    name: 'Crushed Ore',
    description: 'Pulverized rock and ore concentrate. Smelt above 1064 °C or refine in an Electrolysis Cell.',
    state: MaterialState.POWDER,
    density: 56,
    specificHeat: 0.78,
    conductivity: 0.3,
    flammable: false,
    color: [162, 146, 118],
    noise: 18,
    dispersion: 0,
  },
  [Material.MOLTEN_GOLD]: {
    id: Material.MOLTEN_GOLD,
    name: 'Molten Gold',
    description: 'Dense liquid gold (>1064 °C). Sinks beneath molten slag and solidifies into Gold Nuggets.',
    state: MaterialState.LIQUID,
    density: 145,
    specificHeat: 0.15,
    conductivity: 0.75,
    flammable: false,
    color: [255, 204, 38],
    noise: 16,
    dispersion: 2,
  },
  [Material.MOLTEN_SLAG]: {
    id: Material.MOLTEN_SLAG,
    name: 'Molten Slag',
    description: 'Light silicate smelting byproduct. Floats above Molten Gold and solidifies into Stone.',
    state: MaterialState.LIQUID,
    density: 34,
    specificHeat: 0.95,
    conductivity: 0.25,
    flammable: false,
    color: [204, 92, 42],
    noise: 18,
    dispersion: 2,
  },
  [Material.GOLD_NUGGET]: {
    id: Material.GOLD_NUGGET,
    name: 'Gold Nugget',
    description: 'Refined high-purity gold nugget (worth 2 Gold in a Gold Basin).',
    state: MaterialState.POWDER,
    density: 135,
    specificHeat: 0.13,
    conductivity: 0.95,
    flammable: false,
    color: [255, 218, 48],
    noise: 14,
    dispersion: 0,
  },
  [Material.LOOSE_STONE]: {
    id: Material.LOOSE_STONE,
    name: 'Loose Stone',
    description: 'Granular mined stone. Falls like powder and settles above heavier Dirt.',
    state: MaterialState.POWDER,
    density: 46,
    specificHeat: 0.85,
    conductivity: 1.4,
    flammable: false,
    color: [142, 148, 158],
    noise: 16,
    dispersion: 0,
  },
  [Material.CRUSHED_STONE]: {
    id: Material.CRUSHED_STONE,
    name: 'Crushed Stone',
    description: 'Fine crushed stone/gravel produced by a Stone Mill or Rock Crusher.',
    state: MaterialState.POWDER,
    density: 48,
    specificHeat: 0.88,
    conductivity: 1.1,
    flammable: false,
    color: [154, 161, 168],
    noise: 12,
    dispersion: 0,
  },
  [Material.FINE_STONE]: {
    id: Material.FINE_STONE,
    name: 'Fine Stone',
    description: 'Fine pulverized stone powder produced by a powered Grinder (200–2000 W).',
    state: MaterialState.POWDER,
    density: 47,
    specificHeat: 0.86,
    conductivity: 1.05,
    flammable: false,
    color: [182, 188, 196],
    noise: 10,
    dispersion: 0,
  },
};

export const MATERIAL_LIST: MaterialDef[] = Object.values(MATERIALS);

/** Pack RGBA into little-endian Uint32 (ABGR) for ImageData */
export function packColor(r: number, g: number, b: number, a = 255): number {
  return ((a & 0xff) << 24) | ((b & 0xff) << 16) | ((g & 0xff) << 8) | (r & 0xff);
}

/** Deterministic fast hash for per-pixel color variation */
export function pixelColorFor(mat: Material, noiseByte: number, tick = 0): number {
  const def = MATERIALS[mat];
  if (mat === Material.EMPTY) {
    return packColor(def.color[0], def.color[1], def.color[2], 255);
  }
  const signedNoise = ((noiseByte & 0x1f) - 16) / 16; // -1..+1
  const delta = Math.round(signedNoise * def.noise);

  let r = def.color[0] + delta;
  let g = def.color[1] + delta;
  let b = def.color[2] + delta;

  // Subtle gold glint
  if ((mat === Material.GOLD || mat === Material.GOLD_NUGGET) && ((noiseByte + tick) & 0x1f) === 0) {
    r = 255;
    g = 248;
    b = 175;
  } else if (mat === Material.FIRE) {
    const flicker = (noiseByte + tick * 3) & 0x0f;
    r = 255;
    g = 80 + flicker * 10;
    b = 15 + (flicker >> 1) * 4;
  } else if (mat === Material.BURNING_COAL) {
    const glow = (noiseByte + tick * 2) & 0x0f;
    r = 210 + glow * 3;
    g = 55 + glow * 6;
    b = 12;
  } else if (mat === Material.WATER) {
    const shimmer = ((noiseByte + tick) & 0x0f) === 0 ? 18 : 0;
    r += shimmer;
    g += shimmer;
    b += shimmer;
  } else if (mat === Material.MOLTEN_METAL || mat === Material.MOLTEN_GOLD || mat === Material.MOLTEN_SLAG) {
    const glow = (noiseByte + tick * 2) & 0x0f;
    r = mat === Material.MOLTEN_SLAG ? 210 + glow * 2 : 255;
    g = mat === Material.MOLTEN_GOLD ? 185 + glow * 4 : mat === Material.MOLTEN_SLAG ? 82 + glow * 4 : 110 + glow * 6;
    b = 22 + (glow >> 1) * 4;
  }

  r = r < 0 ? 0 : r > 255 ? 255 : r;
  g = g < 0 ? 0 : g > 255 ? 255 : g;
  b = b < 0 ? 0 : b > 255 ? 255 : b;
  return packColor(r, g, b, 255);
}

/**
 * Precomputed [Material (0..33) * 32 + (noise & 0x1f)] ABGR color LUT
 * for zero-allocation, branch-free static material rendering.
 */
export const COLOR_LUT = new Uint32Array(64 * 32);
for (let m = 0; m <= 33; m++) {
  const def = MATERIALS[m as Material];
  if (!def) continue;
  for (let n = 0; n < 32; n++) {
    const signedNoise = (n - 16) / 16;
    const delta = Math.round(signedNoise * def.noise);
    const r = Math.max(0, Math.min(255, def.color[0] + delta));
    const g = Math.max(0, Math.min(255, def.color[1] + delta));
    const b = Math.max(0, Math.min(255, def.color[2] + delta));
    COLOR_LUT[(m << 5) | n] = packColor(r, g, b, 255);
  }
}

export function isDiggable(mat: Material): boolean {
  return (
    mat === Material.DIRT ||
    mat === Material.SAND ||
    mat === Material.RESIDUE ||
    mat === Material.BURNT_RESIDUE ||
    mat === Material.GOLD ||
    mat === Material.GOLD_NUGGET ||
    mat === Material.CRUSHED_ORE ||
    mat === Material.LOOSE_STONE ||
    mat === Material.CRUSHED_STONE ||
    mat === Material.FINE_STONE ||
    mat === Material.STONE ||
    mat === Material.SEED ||
    mat === Material.WET_SEED ||
    mat === Material.SNOW ||
    mat === Material.COAL ||
    mat === Material.BURNING_COAL ||
    mat === Material.WOOD_LOG ||
    mat === Material.LIMESTONE ||
    mat === Material.SAND_GRAVEL ||
    mat === Material.IRON_ORE ||
    mat === Material.COPPER_ORE ||
    mat === Material.SULFUR ||
    mat === Material.LEAD_ORE ||
    mat === Material.QUARTZ_SILICON ||
    mat === Material.BURNING_WOOD ||
    mat === Material.LEAF
  );
}

export function isSolidMovable(mat: Material): boolean {
  const s = MATERIALS[mat].state;
  return s === MaterialState.POWDER;
}
