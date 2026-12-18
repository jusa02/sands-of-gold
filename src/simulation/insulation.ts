export interface WallMaterialProps {
  id: string;
  thermalConductivity: number; // W/(m*K) relative
  insulationFactor: number; // R-value per tile (Concrete = 1.0, Stone = 0.85, Sand = 1.4, Insulation = 3.5)
  heatCapacity: number; // J/K per tile
  attenuationFactor: number; // 0..1 per-layer damping multiplier
}

export const WALL_MATERIALS: Record<string, WallMaterialProps> = {
  CONCRETE: {
    id: 'CONCRETE',
    thermalConductivity: 0.34,
    insulationFactor: 1.0,
    heatCapacity: 1050,
    attenuationFactor: 0.67,
  },
  STONE: {
    id: 'STONE',
    thermalConductivity: 0.42,
    insulationFactor: 0.85,
    heatCapacity: 900,
    attenuationFactor: 0.72,
  },
  SAND: {
    id: 'SAND',
    thermalConductivity: 0.18,
    insulationFactor: 1.4,
    heatCapacity: 830,
    attenuationFactor: 0.58,
  },
  INSULATION: {
    id: 'INSULATION',
    thermalConductivity: 0.06,
    insulationFactor: 3.5,
    heatCapacity: 450,
    attenuationFactor: 0.35,
  },
};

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
