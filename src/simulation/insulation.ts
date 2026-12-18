import { createGasSpace, stepFireInGasSpace, T_BASE_K } from './gasPhysics.ts';

export interface WallMaterialProps {
  id: string;
  density: number; // kg/m³
  specificHeat: number; // J/(kg·K)
  thermalConductivity: number; // W/(m*K)
  insulationFactor: number; // R-value per tile
  uValue: number | null; // W/(m²·K) overall heat transfer coefficient (null = non-conducting)
  heatCapacity: number; // J/K per tile
  attenuationFactor: number; // 0..1 per-layer damping multiplier
}

export const WALL_MATERIALS: Record<string, WallMaterialProps> = {
  CONCRETE: {
    id: 'CONCRETE',
    density: 2400,
    specificHeat: 880,
    thermalConductivity: 0.34,
    insulationFactor: 1.0,
    uValue: 2.15,
    heatCapacity: 1050,
    attenuationFactor: 0.67,
  },
  STONE: {
    id: 'STONE',
    density: 2600,
    specificHeat: 800,
    thermalConductivity: 0.42,
    insulationFactor: 0.85,
    uValue: 2.5,
    heatCapacity: 900,
    attenuationFactor: 0.72,
  },
  SAND: {
    id: 'SAND',
    density: 1600,
    specificHeat: 830,
    thermalConductivity: 0.18,
    insulationFactor: 1.4,
    uValue: 1.4,
    heatCapacity: 830,
    attenuationFactor: 0.58,
  },
  INSULATION: {
    id: 'INSULATION',
    density: 120,
    specificHeat: 1000,
    thermalConductivity: 0.06,
    insulationFactor: 3.5,
    uValue: 0.2,
    heatCapacity: 450,
    attenuationFactor: 0.35,
  },
  SUPER_INSULATION: {
    id: 'SUPER_INSULATION',
    density: 80,
    specificHeat: 1100,
    thermalConductivity: 0.015,
    insulationFactor: 14.0,
    uValue: 0.05,
    heatCapacity: 320,
    attenuationFactor: 0.12,
  },
  STEEL: {
    id: 'STEEL',
    density: 7850,
    specificHeat: 500,
    thermalConductivity: 50,
    insulationFactor: 0.18,
    uValue: 5.56,
    heatCapacity: 3925,
    attenuationFactor: 0.9,
  },
  COPPER: {
    id: 'COPPER',
    density: 8930,
    specificHeat: 385,
    thermalConductivity: 400,
    insulationFactor: 0.17,
    uValue: 5.84,
    heatCapacity: 3438,
    attenuationFactor: 0.94,
  },
};

/**
 * Combines thermal resistances in series across consecutive wall layers:
 * R_total = sum(1 / u_i), effectiveU = 1 / R_total.
 */
export function computeEffectiveUValue(layers: WallMaterialProps[]): number {
  if (!layers || layers.length === 0) return 0;
  let rTotal = 0;
  for (const layer of layers) {
    if (layer.uValue === null || !Number.isFinite(layer.uValue) || layer.uValue <= 0) {
      return 0;
    }
    rTotal += 1 / layer.uValue;
  }
  return rTotal > 0 ? 1 / rTotal : 0;
}

export interface ThermalSpaceNode {
  temperatureK: number;
  heatCapacityJK: number;
}

export interface WallHeatTransferResult {
  effectiveU: number;
  heatTransferW: number;
  heatDeltaJ: number;
}

/**
 * Active wall heat-transfer solver using effective U-value:
 *   heatTransferW = effectiveU * area * (tempA_K - tempB_K)
 *   heatDeltaJ = heatTransferW * dt
 * Clamps energy exchange per step so temperatures never overshoot or oscillate.
 */
export function stepWallHeatTransfer(
  spaceA: ThermalSpaceNode,
  spaceB: ThermalSpaceNode,
  layers: WallMaterialProps[],
  areaM2: number,
  dt: number
): WallHeatTransferResult {
  const safeDt = Math.max(0, Math.min(0.1, Number.isFinite(dt) ? dt : 0));
  const safeArea = Math.max(0, Number.isFinite(areaM2) ? areaM2 : 0);
  const effectiveU = computeEffectiveUValue(layers);

  if (safeDt <= 0 || safeArea <= 0 || effectiveU <= 0) {
    return { effectiveU, heatTransferW: 0, heatDeltaJ: 0 };
  }

  const tA = Math.max(1, Number.isFinite(spaceA.temperatureK) ? spaceA.temperatureK : 293.15);
  const tB = Math.max(1, Number.isFinite(spaceB.temperatureK) ? spaceB.temperatureK : 293.15);
  const capA = Math.max(10, Number.isFinite(spaceA.heatCapacityJK) ? spaceA.heatCapacityJK : 1000);
  const capB = Math.max(10, Number.isFinite(spaceB.heatCapacityJK) ? spaceB.heatCapacityJK : 1000);

  const deltaT = tA - tB;
  const rawHeatW = effectiveU * safeArea * deltaT;
  const rawDeltaJ = rawHeatW * safeDt;

  // Equilibrium-safe anti-overshoot clamp: at most 45% of the heat needed to equalize A and B
  const maxEqJ = (Math.abs(deltaT) * capA * capB) / (capA + capB);
  const maxStepJ = maxEqJ * 0.45;
  const clampedDeltaJ = Math.max(-maxStepJ, Math.min(maxStepJ, rawDeltaJ));

  spaceA.temperatureK = Math.max(1, tA - clampedDeltaJ / capA);
  spaceB.temperatureK = Math.max(1, tB + clampedDeltaJ / capB);

  return {
    effectiveU,
    heatTransferW: clampedDeltaJ / safeDt,
    heatDeltaJ: clampedDeltaJ,
  };
}

export interface Enclosed3x3FireSnapshot {
  tick: number;
  innerTempK: number;
  wallTempK: number;
  outerAirTempK: number;
  heatLossW: number;
  uEff: number;
}

/**
 * Simulates a 2-tile-thick 3x3 enclosed structure with a fire inside,
 * returning snapshots of innerTempK, wallTempK, outerAirTempK, heatLossW, and uEff.
 */
export function simulateEnclosed3x3Fire(
  wallLayers: WallMaterialProps[],
  fireHeatW = 18_000,
  ticks = 1200,
  dt = 1 / 60
): { final: Enclosed3x3FireSnapshot; history: Enclosed3x3FireSnapshot[] } {
  const innerAir = createGasSpace(1.5, 20, 1.0);
  const outerAir = createGasSpace(25.0, 20, 1.0);
  const uEff = computeEffectiveUValue(wallLayers);

  const wallCap = wallLayers.reduce((s, l) => s + Math.max(100, l.heatCapacity), 0);
  const innerNode: ThermalSpaceNode = { temperatureK: innerAir.temperatureK, heatCapacityJK: 1200 };
  const wallNode: ThermalSpaceNode = { temperatureK: T_BASE_K, heatCapacityJK: Math.max(400, wallCap) };
  const outerNode: ThermalSpaceNode = { temperatureK: outerAir.temperatureK, heatCapacityJK: 25_000 };

  const history: Enclosed3x3FireSnapshot[] = [];
  const halfLayers = wallLayers.slice(0, Math.max(1, Math.ceil(wallLayers.length / 2)));
  const outerHalf = wallLayers.slice(Math.max(1, Math.ceil(wallLayers.length / 2)));
  const secondLayers = outerHalf.length > 0 ? outerHalf : halfLayers;

  let lastSnap: Enclosed3x3FireSnapshot = {
    tick: 0,
    innerTempK: innerAir.temperatureK,
    wallTempK: wallNode.temperatureK,
    outerAirTempK: outerNode.temperatureK,
    heatLossW: 0,
    uEff,
  };

  for (let t = 1; t <= ticks; t++) {
    // 1. Fire heats inner air with equilibrium-bounded heat loss
    const fireRes = stepFireInGasSpace(innerAir, fireHeatW, dt, 0, {
      flameTempK: 900,
      ambientTempK: wallNode.temperatureK,
      wallConductanceWPerK: Math.max(1, uEff * 12),
    });
    innerNode.temperatureK = innerAir.temperatureK;

    // 2. Inner air -> wall -> outer air using series U-value
    stepWallHeatTransfer(innerNode, wallNode, halfLayers, 12.0, dt);
    const outerTransfer = stepWallHeatTransfer(wallNode, outerNode, secondLayers, 12.0, dt);
    innerAir.temperatureK = innerNode.temperatureK;

    // 3. Outer air gentle ambient dissipation
    outerNode.temperatureK += (T_BASE_K - outerNode.temperatureK) * Math.min(0.2, 0.05 * dt);

    lastSnap = {
      tick: t,
      innerTempK: innerAir.temperatureK,
      wallTempK: wallNode.temperatureK,
      outerAirTempK: outerNode.temperatureK,
      heatLossW: outerTransfer.heatTransferW + fireRes.heatLossW * 0.1,
      uEff,
    };

    if (t % 300 === 0 || t === ticks) {
      history.push(lastSnap);
    }
  }

  return { final: lastSnap, history };
}

export interface WallAttenuationResult {
  totalRValue: number;
  layerTempsC: number[];
  outerSurfaceTempC: number;
  transmittedHeatW: number;
}

const OUTER_FILM_RESISTANCE = 1.5;

/**
 * Solves multi-layer wall heat attenuation across consecutive solid tiles.
 * A 3-tile-thick concrete wall (R=1.0 each, R_film=1.5) attenuates excess
 * temperature to 1.5 / (3.0 + 1.5) = 1/3 (~3x cooler at the outer face).
 */
export function solveWallLayerTemperatures(
  innerTempC: number,
  outerAmbientC: number,
  layers: WallMaterialProps[],
  areaM2 = 1.0
): WallAttenuationResult {
  const tIn = Number.isFinite(innerTempC) ? innerTempC : 20;
  const tOut = Number.isFinite(outerAmbientC) ? outerAmbientC : 20;

  if (layers.length === 0) {
    return {
      totalRValue: 0,
      layerTempsC: [],
      outerSurfaceTempC: tIn,
      transmittedHeatW: Math.max(0, tIn - tOut) * 50 * Math.max(0.01, areaM2),
    };
  }

  let sumR = 0;
  for (const layer of layers) {
    sumR += Math.max(0.05, layer.insulationFactor);
  }

  const rTotal = sumR + OUTER_FILM_RESISTANCE;
  const deltaT = tIn - tOut;
  const qPerR = deltaT / rTotal;

  const layerTempsC: number[] = [];
  let accumR = 0;
  for (const layer of layers) {
    accumR += Math.max(0.05, layer.insulationFactor);
    const tFace = tIn - qPerR * accumR;
    layerTempsC.push(tFace);
  }

  const outerSurfaceTempC = layerTempsC[layerTempsC.length - 1];
  const transmittedHeatW = (deltaT / rTotal) * 120 * Math.max(0.01, areaM2);

  return {
    totalRValue: sumR,
    layerTempsC,
    outerSurfaceTempC,
    transmittedHeatW,
  };
}

/**
 * Transient multi-layer wall stack updated on fixed timestep dt.
 */
export class WallLayerStack {
  readonly layers: WallMaterialProps[];
  readonly layerTempsC: Float32Array;

  constructor(layers: WallMaterialProps[], initialTempC = 20) {
    this.layers = layers.length > 0 ? layers : [WALL_MATERIALS.CONCRETE];
    this.layerTempsC = new Float32Array(this.layers.length);
    this.layerTempsC.fill(initialTempC);
  }

  step(innerTempC: number, outerAmbientC: number, dt: number): number[] {
    if (dt <= 0) return Array.from(this.layerTempsC);
    const target = solveWallLayerTemperatures(innerTempC, outerAmbientC, this.layers);
    for (let i = 0; i < this.layers.length; i++) {
      const cap = Math.max(100, this.layers[i].heatCapacity);
      const cond = Math.max(0.02, this.layers[i].thermalConductivity);
      const alpha = Math.min(0.85, (cond * 250 * dt) / cap);
      this.layerTempsC[i] += (target.layerTempsC[i] - this.layerTempsC[i]) * alpha;
    }
    return Array.from(this.layerTempsC);
  }

  getOuterSurfaceTempC(): number {
    return this.layerTempsC[this.layerTempsC.length - 1];
  }
}

// ---------------------------------------------------------------------------
// Solid Tile Thermal State, Specific Heat Flux, Boiling & Gradient Conduction
// ---------------------------------------------------------------------------

export interface SolidThermalTile {
  materialId: string;
  temperatureK: number;
  density: number; // kg/m³
  specificHeat: number; // J/(kg·K)
  thermalConductivity: number; // W/(m·K)
  uValue: number; // W/(m²·K)
  volumeM3: number;
  massKg: number;
  heatCapacityJPerK: number;
}

export function createSolidThermalTile(
  material: WallMaterialProps,
  initialTempK = T_BASE_K,
  volumeM3 = 0.125 // 0.5m x 0.5m x 0.5m block
): SolidThermalTile {
  const density = Math.max(1, material.density);
  const specificHeat = Math.max(1, material.specificHeat);
  const vol = Math.max(1e-4, volumeM3);
  const massKg = density * vol;
  const heatCapacityJPerK = Math.max(1, massKg * specificHeat);
  return {
    materialId: material.id,
    temperatureK: Number.isFinite(initialTempK) ? Math.max(1, initialTempK) : T_BASE_K,
    density,
    specificHeat,
    thermalConductivity: Math.max(0.001, material.thermalConductivity),
    uValue: Math.max(0.01, material.uValue ?? 1.0),
    volumeM3: vol,
    massKg,
    heatCapacityJPerK,
  };
}

export function stepSolidHeatFlux(tile: SolidThermalTile, netHeatW: number, dt: number): number {
  if (!Number.isFinite(netHeatW) || !Number.isFinite(dt) || dt <= 0) return 0;
  const cap = Math.max(1, tile.massKg * tile.specificHeat);
  const netHeatJ = netHeatW * dt;
  const rawDeltaT = netHeatJ / cap;
  const deltaT = Math.max(-50, Math.min(50, rawDeltaT));
  const nextT = tile.temperatureK + deltaT;
  tile.temperatureK = Number.isFinite(nextT) ? Math.max(1, Math.min(3000, nextT)) : T_BASE_K;
  return deltaT;
}

export const WATER_SPECIFIC_HEAT = 4186; // J/(kg·K)
export const WATER_LATENT_HEAT_VAPORIZATION = 2257000; // J/kg
export const STEAM_SPECIFIC_HEAT = 2010; // J/(kg·K)
export const WATER_BOILING_TEMP_K = 373.15; // K (100°C at ~1 bar)

export interface SolidBoilingResult {
  heatTransferredJ: number;
  energyConsumedJ: number;
  phaseChangePowerW: number;
  vaporizedMassKg: number;
  remainingWaterMassKg: number;
  waterTempK: number;
  steamTempK: number;
  tileTempK: number;
  boilingTempK: number;
}

/**
 * Transfers sensible heat from a warmer solid tile into water (even below 100°C),
 * and when water reaches boilingTempK, consumes latent heat of vaporization
 * (2,257,000 J/kg) before any resulting steam can superheat above boilingTempK.
 */
export function stepSolidWaterBoiling(
  tile: SolidThermalTile,
  waterMassKg: number,
  waterTempK: number,
  pressureBar: number,
  dt: number,
  contactAreaM2 = 0.25
): SolidBoilingResult {
  const p = Math.max(0.2, Number.isFinite(pressureBar) ? pressureBar : 1.0);
  const boilingTempK = WATER_BOILING_TEMP_K + Math.log(p) * 28.5;
  const safeWaterT = Number.isFinite(waterTempK) ? Math.max(1, waterTempK) : 293.15;

  if (
    !Number.isFinite(waterMassKg) ||
    waterMassKg <= 1e-9 ||
    !Number.isFinite(dt) ||
    dt <= 0 ||
    tile.temperatureK <= safeWaterT
  ) {
    return {
      heatTransferredJ: 0,
      energyConsumedJ: 0,
      phaseChangePowerW: 0,
      vaporizedMassKg: 0,
      remainingWaterMassKg: Math.max(0, waterMassKg),
      waterTempK: safeWaterT,
      steamTempK: safeWaterT,
      tileTempK: tile.temperatureK,
      boilingTempK,
    };
  }

  const tileCap = Math.max(1, tile.massKg * tile.specificHeat);
  const hSurf = Math.max(150, tile.uValue * 320 + tile.thermalConductivity * 8);
  const rawHeatJ = hSurf * Math.max(0.01, contactAreaM2) * (tile.temperatureK - safeWaterT) * dt;

  // Clamp so the tile cannot cool below the water/boiling equilibrium in a single step
  const targetFloorK = tile.temperatureK >= boilingTempK ? Math.max(safeWaterT, boilingTempK - 0.5) : safeWaterT;
  const maxTileCoolJ = Math.max(0, (tile.temperatureK - targetFloorK) * tileCap * 0.5);
  const heatTransferredJ = Math.max(0, Math.min(rawHeatJ, maxTileCoolJ));

  if (heatTransferredJ <= 0 || !Number.isFinite(heatTransferredJ)) {
    return {
      heatTransferredJ: 0,
      energyConsumedJ: 0,
      phaseChangePowerW: 0,
      vaporizedMassKg: 0,
      remainingWaterMassKg: waterMassKg,
      waterTempK: safeWaterT,
      steamTempK: safeWaterT,
      tileTempK: tile.temperatureK,
      boilingTempK,
    };
  }

  let availJ = heatTransferredJ;
  let nextWaterT = safeWaterT;

  // 1. Sensible heating of liquid water up to boilingTempK
  if (nextWaterT < boilingTempK) {
    const neededSensibleJ = (boilingTempK - nextWaterT) * waterMassKg * WATER_SPECIFIC_HEAT;
    if (availJ >= neededSensibleJ) {
      availJ -= neededSensibleJ;
      nextWaterT = boilingTempK;
    } else {
      nextWaterT += availJ / Math.max(1e-9, waterMassKg * WATER_SPECIFIC_HEAT);
      availJ = 0;
    }
  }

  // 2. Latent heat of vaporization (must vaporize liquid before steam can superheat)
  let vaporizedMassKg = 0;
  let remainingWaterMassKg = waterMassKg;
  let energyConsumedJ = 0;
  let steamTempK = boilingTempK;

  if (availJ > 0 && nextWaterT >= boilingTempK - 1e-4 && tile.temperatureK >= boilingTempK) {
    vaporizedMassKg = Math.min(waterMassKg, availJ / WATER_LATENT_HEAT_VAPORIZATION);
    energyConsumedJ = vaporizedMassKg * WATER_LATENT_HEAT_VAPORIZATION;
    remainingWaterMassKg = Math.max(0, waterMassKg - vaporizedMassKg);
    availJ -= energyConsumedJ;

    // 3. Only after ALL liquid water has vaporized can remaining heat superheat steam
    if (remainingWaterMassKg <= 1e-9 && availJ > 0 && vaporizedMassKg > 0) {
      const superheatDeltaK = availJ / Math.max(1e-9, vaporizedMassKg * STEAM_SPECIFIC_HEAT);
      steamTempK = Math.min(tile.temperatureK, boilingTempK + superheatDeltaK);
      energyConsumedJ += (steamTempK - boilingTempK) * vaporizedMassKg * STEAM_SPECIFIC_HEAT;
    }
  }

  const totalUsedJ = (nextWaterT - safeWaterT) * waterMassKg * WATER_SPECIFIC_HEAT + energyConsumedJ;
  const clampedUsedJ = Math.min(heatTransferredJ, Math.max(0, totalUsedJ));
  tile.temperatureK = Math.max(1, tile.temperatureK - clampedUsedJ / tileCap);

  return {
    heatTransferredJ: clampedUsedJ,
    energyConsumedJ,
    phaseChangePowerW: energyConsumedJ / dt,
    vaporizedMassKg,
    remainingWaterMassKg,
    waterTempK: nextWaterT,
    steamTempK,
    tileTempK: tile.temperatureK,
    boilingTempK,
  };
}

export interface SteamCondensationResult {
  condensedMassKg: number;
  remainingSteamMassKg: number;
  latentHeatReleasedJ: number;
  steamTempK: number;
  sinkTempK: number;
}

/**
 * Inverse phase change: when steam cools below waterBoilingTempK in contact with
 * a cooler air cell or solid surface, converts steam back into liquid water and
 * releases condensedMass * WATER_LATENT_HEAT_VAPORIZATION (clamped to prevent overshoot).
 */
export function stepSteamCondensation(
  steamMassKg: number,
  steamTempK: number,
  sinkTempK: number,
  sinkHeatCapacityJPerK: number,
  pressureBar: number,
  dt: number
): SteamCondensationResult {
  const p = Math.max(0.2, Number.isFinite(pressureBar) ? pressureBar : 1.0);
  const boilingTempK = WATER_BOILING_TEMP_K + Math.log(p) * 28.5;
  const safeSteamT = Number.isFinite(steamTempK) ? Math.max(1, steamTempK) : boilingTempK;
  const safeSinkT = Number.isFinite(sinkTempK) ? Math.max(1, sinkTempK) : 293.15;
  const cap = Math.max(1, sinkHeatCapacityJPerK);

  if (
    !Number.isFinite(steamMassKg) ||
    steamMassKg <= 1e-9 ||
    !Number.isFinite(dt) ||
    dt <= 0 ||
    safeSteamT >= boilingTempK ||
    safeSinkT >= boilingTempK
  ) {
    return {
      condensedMassKg: 0,
      remainingSteamMassKg: Math.max(0, steamMassKg),
      latentHeatReleasedJ: 0,
      steamTempK: safeSteamT,
      sinkTempK: safeSinkT,
    };
  }

  // Deficit below boiling point drives condensation rate, clamped so sink never exceeds boilingTempK
  const subcoolingK = boilingTempK - safeSteamT;
  const maxCondenseByRate = steamMassKg * Math.min(0.6, Math.max(0.05, subcoolingK * 0.04) * Math.min(1, dt * 10));
  const maxHeatSinkCanAbsorbJ = Math.max(0, (boilingTempK - safeSinkT) * cap * 0.5);
  const maxCondenseBySink = maxHeatSinkCanAbsorbJ / WATER_LATENT_HEAT_VAPORIZATION;

  const condensedMassKg = Math.max(0, Math.min(steamMassKg, maxCondenseByRate, maxCondenseBySink));
  const latentHeatReleasedJ = condensedMassKg * WATER_LATENT_HEAT_VAPORIZATION;
  const nextSinkT = Math.min(boilingTempK, safeSinkT + latentHeatReleasedJ / cap);

  return {
    condensedMassKg,
    remainingSteamMassKg: Math.max(0, steamMassKg - condensedMassKg),
    latentHeatReleasedJ,
    steamTempK: safeSteamT,
    sinkTempK: nextSinkT,
  };
}

/**
 * Conductive heat transfer between two solid tiles or a solid barrier and a thermal sink,
 * driven by effective thermal conductivity & U-value. Clamped to prevent overshoot/NaN.
 */
export function stepSolidGradientConduction(
  hotTile: SolidThermalTile,
  coldTile: SolidThermalTile,
  areaM2: number,
  thicknessM: number,
  dt: number
): number {
  if (!Number.isFinite(dt) || dt <= 0 || areaM2 <= 0 || thicknessM <= 0) return 0;
  const deltaT = hotTile.temperatureK - coldTile.temperatureK;
  if (!Number.isFinite(deltaT) || Math.abs(deltaT) < 1e-9) return 0;

  // Series U-value + conductivity scaling
  const uEff = 1 / (1 / Math.max(0.01, hotTile.uValue) + 1 / Math.max(0.01, coldTile.uValue));
  const kHarmonic =
    (2 * hotTile.thermalConductivity * coldTile.thermalConductivity) /
    Math.max(1e-6, hotTile.thermalConductivity + coldTile.thermalConductivity);
  const conductanceWPerK = Math.max(uEff * areaM2, (kHarmonic * areaM2) / thicknessM * 0.12);

  const rawHeatJ = conductanceWPerK * deltaT * dt;
  const capHot = Math.max(1, hotTile.massKg * hotTile.specificHeat);
  const capCold = Math.max(1, coldTile.massKg * coldTile.specificHeat);
  const maxEquilibriumJ = (Math.abs(deltaT) * (capHot * capCold)) / (capHot + capCold) * 0.45;
  const heatJ = Math.sign(deltaT) * Math.min(Math.abs(rawHeatJ), maxEquilibriumJ);

  hotTile.temperatureK = Math.max(1, hotTile.temperatureK - heatJ / capHot);
  coldTile.temperatureK = Math.max(1, coldTile.temperatureK + heatJ / capCold);
  return heatJ;
}
