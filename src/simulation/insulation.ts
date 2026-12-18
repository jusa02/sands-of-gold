import { createGasSpace, stepFireInGasSpace, T_BASE_K } from './gasPhysics.ts';

export interface WallMaterialProps {
  id: string;
  thermalConductivity: number; // W/(m*K) relative
  insulationFactor: number; // R-value per tile (Concrete = 1.0, Stone = 0.85, Sand = 1.4, Insulation = 3.5)
  uValue: number | null; // W/(m²·K) overall heat transfer coefficient (null = non-conducting)
  heatCapacity: number; // J/K per tile
  attenuationFactor: number; // 0..1 per-layer damping multiplier
}

export const WALL_MATERIALS: Record<string, WallMaterialProps> = {
  CONCRETE: {
    id: 'CONCRETE',
    thermalConductivity: 0.34,
    insulationFactor: 1.0,
    uValue: 2.15,
    heatCapacity: 1050,
    attenuationFactor: 0.67,
  },
  STONE: {
    id: 'STONE',
    thermalConductivity: 0.42,
    insulationFactor: 0.85,
    uValue: 2.5,
    heatCapacity: 900,
    attenuationFactor: 0.72,
  },
  SAND: {
    id: 'SAND',
    thermalConductivity: 0.18,
    insulationFactor: 1.4,
    uValue: 1.4,
    heatCapacity: 830,
    attenuationFactor: 0.58,
  },
  INSULATION: {
    id: 'INSULATION',
    thermalConductivity: 0.06,
    insulationFactor: 3.5,
    uValue: 0.2,
    heatCapacity: 450,
    attenuationFactor: 0.35,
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
