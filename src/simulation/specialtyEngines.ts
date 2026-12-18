import { RHO_BASE, T_BASE_K } from './gasPhysics.ts';

// ---------------------------------------------------------------------------
// 1. Stirling Engine (Temperature-differential external combustion engine)
// ---------------------------------------------------------------------------

export interface StirlingEngineConfig {
  id: string;
  thermalConductanceWPerK?: number;
  mechanicalEfficiency?: number; // fraction of Carnot efficiency (e.g. 0.45)
  generatorEfficiency?: number;
  frictionLossW?: number;
  maxPowerW?: number;
}

export class StirlingEngine {
  readonly id: string;
  thermalConductanceWPerK: number;
  mechanicalEfficiency: number;
  generatorEfficiency: number;
  frictionLossW: number;
  maxPowerW: number;

  heatDrawnW = 0;
  mechanicalPowerW = 0;
  electricalPowerW = 0;

  constructor(config: StirlingEngineConfig) {
    this.id = config.id;
    this.thermalConductanceWPerK = Math.max(1, config.thermalConductanceWPerK ?? 45);
    this.mechanicalEfficiency = Math.min(0.65, Math.max(0.1, config.mechanicalEfficiency ?? 0.45));
    this.generatorEfficiency = Math.min(0.96, Math.max(0.2, config.generatorEfficiency ?? 0.88));
    this.frictionLossW = Math.max(0, config.frictionLossW ?? 15);
    this.maxPowerW = Math.max(100, config.maxPowerW ?? 6000);
  }

  step(hotTempK: number, coldTempK: number): number {
    const tHot = Math.max(1, Number.isFinite(hotTempK) ? hotTempK : T_BASE_K);
    const tCold = Math.max(1, Number.isFinite(coldTempK) ? coldTempK : T_BASE_K);
    const deltaT = tHot - tCold;

    if (deltaT <= 2) {
      this.heatDrawnW = 0;
      this.mechanicalPowerW = 0;
      this.electricalPowerW = 0;
      return 0;
    }

    const carnotEff = Math.max(0, Math.min(0.85, 1 - tCold / tHot));
    const heatInW = deltaT * this.thermalConductanceWPerK;
    const rawMechW = heatInW * carnotEff * this.mechanicalEfficiency;
    const netMechW = Math.min(this.maxPowerW, Math.max(0, rawMechW - this.frictionLossW));

    this.heatDrawnW = heatInW;
    this.mechanicalPowerW = netMechW;
    this.electricalPowerW = netMechW * this.generatorEfficiency;
    return this.electricalPowerW;
  }
}

// ---------------------------------------------------------------------------
// 2. Thermoelectric Generator (Solid-state Seebeck emergency generator)
// ---------------------------------------------------------------------------

export class ThermoelectricGenerator {
  readonly id: string;
  maxPowerW: number;
  efficiency: number;
  electricalPowerW = 0;

  constructor(id: string, maxPowerW = 350, efficiency = 0.08) {
    this.id = id;
    this.maxPowerW = Math.max(10, maxPowerW);
    this.efficiency = Math.min(0.15, Math.max(0.01, efficiency));
  }

  step(hotSurfaceK: number, coldSurfaceK: number): number {
    const tHot = Math.max(1, Number.isFinite(hotSurfaceK) ? hotSurfaceK : T_BASE_K);
    const tCold = Math.max(1, Number.isFinite(coldSurfaceK) ? coldSurfaceK : T_BASE_K);
    const deltaT = Math.abs(tHot - tCold);
    if (deltaT < 2) {
      this.electricalPowerW = 0;
      return 0;
    }
    const rawW = deltaT * deltaT * 0.025 * (this.efficiency / 0.08);
    this.electricalPowerW = Math.min(this.maxPowerW, rawW);
    return this.electricalPowerW;
  }
}

// ---------------------------------------------------------------------------
// 3. Hydro & Tidal Turbines
// ---------------------------------------------------------------------------

export class HydroTurbine {
  readonly id: string;
  sweptAreaM2: number;
  efficiency: number;
  ratedPowerW: number;
  electricalPowerW = 0;

  constructor(id: string, sweptAreaM2 = 2.0, efficiency = 0.78, ratedPowerW = 15_000) {
    this.id = id;
    this.sweptAreaM2 = Math.max(0.1, sweptAreaM2);
    this.efficiency = Math.min(0.9, Math.max(0.1, efficiency));
    this.ratedPowerW = Math.max(100, ratedPowerW);
  }

  step(waterFlowSpeedMs: number): number {
    const v = Math.max(0, Number.isFinite(waterFlowSpeedMs) ? waterFlowSpeedMs : 0);
    if (v < 0.2) {
      this.electricalPowerW = 0;
      return 0;
    }
    // P = 0.5 * rho_water(1000) * A * v^3 * eff
    const rawW = 0.5 * 1000 * this.sweptAreaM2 * v * v * v * this.efficiency;
    this.electricalPowerW = Math.min(this.ratedPowerW, rawW);
    return this.electricalPowerW;
  }
}

export class TidalTurbine {
  readonly id: string;
  basinAreaM2: number;
  efficiency: number;
  electricalPowerW = 0;

  constructor(id: string, basinAreaM2 = 100, efficiency = 0.8) {
    this.id = id;
    this.basinAreaM2 = Math.max(1, basinAreaM2);
    this.efficiency = Math.min(0.9, Math.max(0.1, efficiency));
  }

  step(tidalHeadDiffM: number, flowRateM3S: number): number {
    const head = Math.max(0, Number.isFinite(tidalHeadDiffM) ? tidalHeadDiffM : 0);
    const q = Math.max(0, Number.isFinite(flowRateM3S) ? flowRateM3S : 0);
    if (head <= 0.05 || q <= 0.001) {
      this.electricalPowerW = 0;
      return 0;
    }
    // P = rho * g * Q * H * eff
    this.electricalPowerW = 1000 * 9.81 * q * head * this.efficiency;
    return this.electricalPowerW;
  }
}

// ---------------------------------------------------------------------------
// 4. Solar Updraft Tower (Buoyancy-driven airflow turbine)
// ---------------------------------------------------------------------------

export class SolarUpdraftTower {
  readonly id: string;
  towerHeightM: number;
  collectorAreaM2: number;
  turbineAreaM2: number;
  efficiency: number;
  updraftSpeedMs = 0;
  electricalPowerW = 0;

  constructor(
    id: string,
    towerHeightM = 80,
    collectorAreaM2 = 400,
    turbineAreaM2 = 4.0,
    efficiency = 0.55
  ) {
    this.id = id;
    this.towerHeightM = Math.max(5, towerHeightM);
    this.collectorAreaM2 = Math.max(10, collectorAreaM2);
    this.turbineAreaM2 = Math.max(0.2, turbineAreaM2);
    this.efficiency = Math.min(0.75, Math.max(0.1, efficiency));
  }

  step(irradianceWM2: number, ambientTempK = T_BASE_K, cloudCover = 0): number {
    const irr = Math.max(0, Number.isFinite(irradianceWM2) ? irradianceWM2 : 0);
    const clouds = Math.max(0, Math.min(1, Number.isFinite(cloudCover) ? cloudCover : 0));
    const tAmb = Math.max(220, Number.isFinite(ambientTempK) ? ambientTempK : T_BASE_K);

    const solarHeatW = irr * (1 - clouds * 0.85) * this.collectorAreaM2 * 0.45;
    // Temperature rise under collector canopy
    const deltaT = Math.min(45, solarHeatW / (this.collectorAreaM2 * 25));
    if (deltaT <= 0.2) {
      this.updraftSpeedMs = 0;
      this.electricalPowerW = 0;
      return 0;
    }

    // Stack effect velocity: v = sqrt(2 * g * H * (dT / T_amb))
    const vStack = Math.sqrt((2 * 9.81 * this.towerHeightM * deltaT) / tAmb);
    this.updraftSpeedMs = vStack;
    this.electricalPowerW = 0.5 * RHO_BASE * this.turbineAreaM2 * vStack * vStack * vStack * this.efficiency;
    return this.electricalPowerW;
  }
}

// ---------------------------------------------------------------------------
// 5. Combustion / Diesel Generator (Fast backup with spin-up delay & exhaust)
// ---------------------------------------------------------------------------

export interface CombustionGeneratorConfig {
  id: string;
  ratedPowerW?: number;
  fuelMassKg?: number;
  fuelEnergyJKg?: number;
  efficiency?: number;
  spinUpTimeS?: number;
}

export class CombustionGenerator {
  readonly id: string;
  ratedPowerW: number;
  fuelMassKg: number;
  fuelEnergyJKg: number;
  efficiency: number;
  spinUpTimeS: number;

  running = false;
  spinUpProgress = 0; // 0..1
  electricalPowerW = 0;
  wasteHeatW = 0;
  exhaustGasKg = 0;

  constructor(config: CombustionGeneratorConfig) {
    this.id = config.id;
    this.ratedPowerW = Math.max(100, config.ratedPowerW ?? 10_000);
    this.fuelMassKg = Math.max(0, config.fuelMassKg ?? 25);
    this.fuelEnergyJKg = Math.max(1_000_000, config.fuelEnergyJKg ?? 42_000_000);
    this.efficiency = Math.min(0.45, Math.max(0.15, config.efficiency ?? 0.34));
    this.spinUpTimeS = Math.max(0.2, config.spinUpTimeS ?? 2.0);
  }

  step(enabled: boolean, throttle: number, dt: number): number {
    if (dt <= 0) return this.electricalPowerW;

    if (!enabled || this.fuelMassKg <= 1e-6) {
      this.running = false;
      this.spinUpProgress = Math.max(0, this.spinUpProgress - dt / this.spinUpTimeS);
      this.electricalPowerW = 0;
      this.wasteHeatW = 0;
      return 0;
    }

    this.running = true;
    this.spinUpProgress = Math.min(1, this.spinUpProgress + dt / this.spinUpTimeS);

    const t = Math.max(0.1, Math.min(1, Number.isFinite(throttle) ? throttle : 1));
    const targetElecW = this.ratedPowerW * t * this.spinUpProgress;
    const fuelPowerNeededW = targetElecW / this.efficiency;
    const wantedFuelKg = (fuelPowerNeededW * dt) / this.fuelEnergyJKg;
    const burnedKg = Math.min(this.fuelMassKg, wantedFuelKg);

    this.fuelMassKg -= burnedKg;
    const actualFuelW = (burnedKg * this.fuelEnergyJKg) / dt;
    this.electricalPowerW = actualFuelW * this.efficiency;
    this.wasteHeatW = actualFuelW * (1 - this.efficiency);
    this.exhaustGasKg += burnedKg * 14.5; // stoichiometric air+fuel exhaust
    return this.electricalPowerW;
  }
}
