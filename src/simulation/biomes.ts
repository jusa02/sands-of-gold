import { type FlowResult, type GasSpace, P_BASE_BAR, stepGasConnection } from './gasPhysics.ts';

const TILES_W = 600;
const TILES_H = 480;

export type BiomeId = 'SAFE_START' | 'TOXIC_WASTELAND' | 'FROZEN_TUNDRA' | 'DEEP_CORRUPTION' | 'ABYSSAL_GEOTHERMAL';

export type BiomeResource =
  | 'SAND'
  | 'STONE'
  | 'COAL'
  | 'COPPER'
  | 'STEEL'
  | 'SULFUR'
  | 'INSULATION'
  | 'URANIUM'
  | 'RARE_ALLOY'
  | 'GEOTHERMAL';

export interface BiomeSample {
  biome: BiomeId;
  ambientTempC: number;
  ambientPressureBar: number;
  corruption: number; // 0..1
  freezeRisk: boolean;
  toxicGasRisk: boolean;
  resources: BiomeResource[];
}

export interface PurifiedZone {
  x: number;
  y: number;
  radius: number;
}

export class BiomeWorld {
  readonly purifiedZones: PurifiedZone[] = [];
  readonly singleBiome: boolean;

  constructor(options: { singleBiome?: boolean } = {}) {
    this.singleBiome = options.singleBiome ?? true;
  }

  isPurified(tx: number, ty: number): boolean {
    if (this.singleBiome) return true;
    for (const z of this.purifiedZones) {
      const dx = tx - z.x;
      const dy = ty - z.y;
      if (dx * dx + dy * dy <= z.radius * z.radius) return true;
    }
    return false;
  }

  sampleTile(tx: number, ty: number): BiomeSample {
    const x = Math.max(0, Math.min(TILES_W - 1, tx));
    const y = Math.max(0, Math.min(TILES_H - 1, ty));

    if (this.singleBiome) {
      return {
        biome: 'SAFE_START',
        ambientTempC: 18,
        ambientPressureBar: P_BASE_BAR,
        corruption: 0,
        freezeRisk: false,
        toxicGasRisk: false,
        resources: ['SAND', 'STONE', 'COAL', 'COPPER', 'STEEL'],
      };
    }

    const purified = this.isPurified(x, y);

    // Safe starting zone in center surface
    if (x >= 245 && x <= 335 && y < 270) {
      return {
        biome: 'SAFE_START',
        ambientTempC: 18,
        ambientPressureBar: P_BASE_BAR,
        corruption: 0,
        freezeRisk: false,
        toxicGasRisk: false,
        resources: ['SAND', 'STONE', 'COAL'],
      };
    }

    // Left surface: Toxic Wasteland (corrupted)
    if (x < 245 && y < 270) {
      const dist = (245 - x) / 245;
      return {
        biome: 'TOXIC_WASTELAND',
        ambientTempC: purified ? 22 : 34 + dist * 20,
        ambientPressureBar: 1.08 + dist * 0.12,
        corruption: purified ? 0 : Math.min(1, 0.35 + dist * 0.65),
        freezeRisk: false,
        toxicGasRisk: !purified,
        resources: ['COPPER', 'SULFUR', 'INSULATION'],
      };
    }

    // Right surface: Frozen Tundra (corrupted)
    if (x > 335 && y < 270) {
      const dist = (x - 335) / (TILES_W - 335);
      return {
        biome: 'FROZEN_TUNDRA',
        ambientTempC: purified ? 8 : -15 - dist * 20,
        ambientPressureBar: 0.96,
        corruption: purified ? 0 : Math.min(1, 0.35 + dist * 0.65),
        freezeRisk: !purified,
        toxicGasRisk: false,
        resources: ['STEEL', 'COPPER', 'INSULATION'],
      };
    }

    // Underground & Abyssal zones
    const depthRatio = Math.max(0, (y - 270) / (TILES_H - 270));
    if (depthRatio < 0.55) {
      return {
        biome: 'DEEP_CORRUPTION',
        ambientTempC: purified ? 24 : 32 + depthRatio * 55,
        ambientPressureBar: 1.15 + depthRatio * 0.9,
        corruption: purified ? 0 : Math.min(1, 0.5 + depthRatio * 0.45),
        freezeRisk: false,
        toxicGasRisk: !purified,
        resources: ['STEEL', 'COPPER', 'URANIUM'],
      };
    }

    return {
      biome: 'ABYSSAL_GEOTHERMAL',
      ambientTempC: purified ? 35 : 75 + depthRatio * 65,
      ambientPressureBar: 1.8 + depthRatio * 1.1,
      corruption: purified ? 0 : 1.0,
      freezeRisk: false,
      toxicGasRisk: !purified,
      resources: ['URANIUM', 'RARE_ALLOY', 'GEOTHERMAL'],
    };
  }
}

/**
 * Breaching a sealed corrupted cavern into a tunnel triggers immediate pressure-differential
 * airflow and gas mixing via the existing gasPhysics solver.
 */
export function breachSealedCavern(
  cavern: GasSpace,
  tunnel: GasSpace,
  breachAreaM2: number,
  dt: number
): FlowResult {
  return stepGasConnection(cavern, tunnel, Math.max(0, breachAreaM2), dt, { physicsMode: 'arcade' });
}

export interface PurificationPylonConfig {
  id: string;
  x: number;
  y: number;
  radius?: number;
  requiredPowerW?: number;
  minPressureBar?: number;
  purifyRatePerS?: number;
}

export class PurificationPylon {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly radius: number;
  readonly requiredPowerW: number;
  readonly minPressureBar: number;
  readonly purifyRatePerS: number;

  progress = 0; // 0..1
  active = false;
  paused = false;
  attractsEnemies = false;
  completed = false;

  constructor(config: PurificationPylonConfig) {
    this.id = config.id;
    this.x = config.x;
    this.y = config.y;
    this.radius = Math.max(5, config.radius ?? 35);
    this.requiredPowerW = Math.max(100, config.requiredPowerW ?? 4000);
    this.minPressureBar = Math.max(0.5, config.minPressureBar ?? 1.2);
    this.purifyRatePerS = Math.max(0.005, config.purifyRatePerS ?? 0.05);
  }

  step(
    world: BiomeWorld,
    voltageRatio: number,
    suppliedPowerW: number,
    supplyPressureBar: number,
    coolingHealthy: boolean,
    dt: number
  ): boolean {
    if (this.completed) {
      this.active = false;
      this.paused = false;
      this.attractsEnemies = false;
      return true;
    }
    if (dt <= 0) return false;

    const vOk = voltageRatio >= 0.7 && suppliedPowerW >= this.requiredPowerW * 0.7;
    const pOk = supplyPressureBar >= this.minPressureBar;

    if (!vOk || !pOk || !coolingHealthy) {
      this.active = false;
      this.paused = true;
      this.attractsEnemies = false;
      return false;
    }

    this.active = true;
    this.paused = false;
    this.attractsEnemies = true;
    this.progress = Math.min(1.0, this.progress + this.purifyRatePerS * dt);

    if (this.progress >= 1.0) {
      this.completed = true;
      this.active = false;
      this.attractsEnemies = false;
      world.purifiedZones.push({ x: this.x, y: this.y, radius: this.radius });
    }
    return this.completed;
  }
}
