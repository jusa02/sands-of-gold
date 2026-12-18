import { ThermalBattery } from './energyStorage.ts';
import { createGasSpace, type GasSpace, MOLAR_MASS_AIR, P_BASE_BAR, T_BASE_K, updateGasState } from './gasPhysics.ts';
import {
  type FluidVesselState,
  type PowerFailureEvent,
  stepFluidVessel,
} from './powerSystem.ts';

export type HeatSourceHazardType = 'meltdownRisk' | 'wellClogged' | 'pressureSurge' | 'overpressure';

export interface HeatSourceHazardEvent {
  type: HeatSourceHazardType;
  sourceId: string;
  message: string;
  value: number;
  limit: number;
}

// ---------------------------------------------------------------------------
// 1. Concentrated Solar Collector
// ---------------------------------------------------------------------------

export interface ConcentratedSolarConfig {
  id: string;
  mirrorCount?: number;
  mirrorAreaM2?: number;
  opticalEfficiency?: number;
}

export class ConcentratedSolarCollector {
  readonly id: string;
  mirrorCount: number;
  mirrorAreaM2: number;
  opticalEfficiency: number;
  heatOutputW = 0;

  constructor(config: ConcentratedSolarConfig) {
    this.id = config.id;
    this.mirrorCount = Math.max(1, config.mirrorCount ?? 12);
    this.mirrorAreaM2 = Math.max(0.2, config.mirrorAreaM2 ?? 2.0);
    this.opticalEfficiency = Math.min(0.85, Math.max(0.1, config.opticalEfficiency ?? 0.65));
  }

  step(
    irradianceWM2: number,
    cloudCover: number,
    dt: number,
    target?: FluidVesselState | ThermalBattery,
    events?: PowerFailureEvent[]
  ): number {
    if (dt <= 0) {
      this.heatOutputW = 0;
      return 0;
    }

    const irr = Math.max(0, Number.isFinite(irradianceWM2) ? irradianceWM2 : 0);
    const clouds = Math.max(0, Math.min(1, Number.isFinite(cloudCover) ? cloudCover : 0));
    const transmittance = 1 - clouds * 0.85;
    this.heatOutputW = irr * transmittance * this.mirrorCount * this.mirrorAreaM2 * this.opticalEfficiency;

    if (target) {
      if ('charge' in target) {
        target.charge(this.heatOutputW, dt);
      } else {
        stepFluidVessel(target, this.heatOutputW, dt, events);
      }
    }

    return this.heatOutputW;
  }
}

// ---------------------------------------------------------------------------
// 2. Geothermal Well
// ---------------------------------------------------------------------------

export interface GeothermalWellConfig {
  id: string;
  baseRockTempK?: number;
  reservoirHeatCapacityJK?: number;
  recoveryCoeffWPerK?: number;
  maxFlowKgS?: number;
  clogRatePerS?: number;
}

export class GeothermalWell {
  readonly id: string;
  baseRockTempK: number;
  reservoirTempK: number;
  reservoirHeatCapacityJK: number;
  recoveryCoeffWPerK: number;
  maxFlowKgS: number;
  clogRatePerS: number;
  clogging = 0; // 0..1
  heatOutputW = 0;

  constructor(config: GeothermalWellConfig) {
    this.id = config.id;
    this.baseRockTempK = Math.max(350, config.baseRockTempK ?? 520);
    this.reservoirTempK = this.baseRockTempK;
    this.reservoirHeatCapacityJK = Math.max(50_000, config.reservoirHeatCapacityJK ?? 600_000);
    this.recoveryCoeffWPerK = Math.max(10, config.recoveryCoeffWPerK ?? 120);
    this.maxFlowKgS = Math.max(0.5, config.maxFlowKgS ?? 8.0);
    this.clogRatePerS = Math.max(0, config.clogRatePerS ?? 0.0005);
  }

  clearClogging(): void {
    this.clogging = 0;
  }

  step(
    pumpFlowRatio: number,
    inletTempK: number,
    dt: number,
    targetVessel?: FluidVesselState,
    hazards?: HeatSourceHazardEvent[],
    powerEvents?: PowerFailureEvent[]
  ): number {
    if (dt <= 0) {
      this.heatOutputW = 0;
      return 0;
    }

    const flow = Math.max(0, Math.min(1, Number.isFinite(pumpFlowRatio) ? pumpFlowRatio : 0));
    const effectiveFlowKgS = this.maxFlowKgS * flow * (1 - this.clogging * 0.9);
    const deltaT = Math.max(0, this.reservoirTempK - Math.max(250, inletTempK));

    // Extracted heat cools the local reservoir
    const extractedW = effectiveFlowKgS * 4184 * deltaT * 0.12;
    const recoveryW = this.recoveryCoeffWPerK * (this.baseRockTempK - this.reservoirTempK);

    this.reservoirTempK = Math.max(
      290,
      Math.min(this.baseRockTempK, this.reservoirTempK + ((recoveryW - extractedW) * dt) / this.reservoirHeatCapacityJK)
    );

    if (flow > 0.05) {
      this.clogging = Math.min(1, this.clogging + this.clogRatePerS * flow * dt);
    }

    if (this.clogging >= 0.85) {
      hazards?.push({
        type: 'wellClogged',
        sourceId: this.id,
        message: `Geothermal well ${this.id} mineral scaling clogged (${(this.clogging * 100).toFixed(0)}%)`,
        value: this.clogging,
        limit: 0.85,
      });
    }

    this.heatOutputW = extractedW;
    if (targetVessel) {
      stepFluidVessel(targetVessel, this.heatOutputW, dt, powerEvents);
      if (targetVessel.pressureBar > targetVessel.maxPressureBar * 0.85) {
        hazards?.push({
          type: 'pressureSurge',
          sourceId: this.id,
          message: `Geothermal pressure surge at ${this.id}: ${targetVessel.pressureBar.toFixed(1)} bar`,
          value: targetVessel.pressureBar,
          limit: targetVessel.maxPressureBar * 0.85,
        });
      }
    }

    return this.heatOutputW;
  }
}

// ---------------------------------------------------------------------------
// 3. Simplified Nuclear Reactor
// ---------------------------------------------------------------------------

export interface NuclearReactorConfig {
  id: string;
  maxThermalPowerW?: number;
  coreHeatCapacityJK?: number;
  meltdownTempK?: number;
}

export class NuclearReactor {
  readonly id: string;
  maxThermalPowerW: number;
  coreHeatCapacityJK: number;
  meltdownTempK: number;
  controlRodPosition = 0.5; // 0 = fully inserted (min), 1 = fully withdrawn (max power)
  coreTempK = T_BASE_K;
  thermalOutputW = 0;
  meltdown = false;

  constructor(config: NuclearReactorConfig) {
    this.id = config.id;
    this.maxThermalPowerW = Math.max(1000, config.maxThermalPowerW ?? 40_000);
    this.coreHeatCapacityJK = Math.max(10_000, config.coreHeatCapacityJK ?? 60_000);
    this.meltdownTempK = Math.max(800, config.meltdownTempK ?? 1200);
  }

  step(
    coolantFlowKgS: number,
    dt: number,
    targetVessel?: FluidVesselState,
    hazards?: HeatSourceHazardEvent[],
    powerEvents?: PowerFailureEvent[]
  ): number {
    if (dt <= 0 || this.meltdown) {
      this.thermalOutputW = 0;
      return 0;
    }

    const rods = Math.max(0, Math.min(1, Number.isFinite(this.controlRodPosition) ? this.controlRodPosition : 0));
    // Decay heat remains (~4%) even when rods are inserted
    const fissionW = this.maxThermalPowerW * (0.04 + 0.96 * rods);
    const flow = Math.max(0, Number.isFinite(coolantFlowKgS) ? coolantFlowKgS : 0);

    // Cooling removes heat from core into targetVessel
    const sinkTempK = targetVessel ? targetVessel.temperatureK : T_BASE_K;
    const coolingCoeffWPerK = flow * 650;
    const transferredW = Math.max(0, (this.coreTempK - sinkTempK) * coolingCoeffWPerK * 0.08);
    const clampedTransferW = Math.min(fissionW * 1.5 + 5000, transferredW);

    const netCoreJ = (fissionW - clampedTransferW) * dt;
    this.coreTempK = Math.max(250, this.coreTempK + netCoreJ / this.coreHeatCapacityJK);
    this.thermalOutputW = clampedTransferW;

    if (targetVessel) {
      stepFluidVessel(targetVessel, clampedTransferW, dt, powerEvents);
    }

    if (this.coreTempK >= this.meltdownTempK * 0.8) {
      hazards?.push({
        type: 'meltdownRisk',
        sourceId: this.id,
        message: `Reactor ${this.id} core overheating (${(this.coreTempK - 273.15).toFixed(0)}°C)`,
        value: this.coreTempK,
        limit: this.meltdownTempK,
      });
    }
    if (this.coreTempK >= this.meltdownTempK) {
      this.meltdown = true;
    }

    return this.thermalOutputW;
  }
}

// ---------------------------------------------------------------------------
// 4. Biogas Digester & Gas Burner
// ---------------------------------------------------------------------------

export interface BiogasDigesterConfig {
  id: string;
  vesselVolumeM3?: number;
  organicWasteKg?: number;
  fermentationRateKgS?: number;
  maxPressureBar?: number;
}

export class BiogasDigester {
  readonly id: string;
  readonly gasVessel: GasSpace;
  organicWasteKg: number;
  fermentationRateKgS: number;
  maxPressureBar: number;
  ruptured = false;

  constructor(config: BiogasDigesterConfig) {
    this.id = config.id;
    this.gasVessel = createGasSpace(config.vesselVolumeM3 ?? 2.0, 35, P_BASE_BAR);
    this.organicWasteKg = Math.max(0, config.organicWasteKg ?? 50);
    this.fermentationRateKgS = Math.max(0.001, config.fermentationRateKgS ?? 0.05);
    this.maxPressureBar = Math.max(2, config.maxPressureBar ?? 15);
  }

  step(dt: number, hazards?: HeatSourceHazardEvent[]): number {
    if (dt <= 0 || this.ruptured || this.organicWasteKg <= 1e-6) return 0;
    const consumedKg = Math.min(this.organicWasteKg, this.fermentationRateKgS * dt);
    this.organicWasteKg -= consumedKg;

    // ~18 moles of biogas per kg of fermented organic waste
    const producedMoles = consumedKg * 18;
    this.gasVessel.moles += producedMoles;
    updateGasState(this.gasVessel);

    if (this.gasVessel.pressureBar > this.maxPressureBar) {
      this.gasVessel.pressureBar = this.maxPressureBar;
      this.ruptured = true;
      hazards?.push({
        type: 'overpressure',
        sourceId: this.id,
        message: `Biogas digester ${this.id} ruptured at ${this.gasVessel.pressureBar.toFixed(1)} bar`,
        value: this.gasVessel.pressureBar,
        limit: this.maxPressureBar,
      });
    }
    return producedMoles;
  }
}

export class GasBurner {
  readonly id: string;
  maxBurnRateKgS: number;
  gasEnergyJKg: number;
  efficiency: number;
  burnHeatW = 0;

  constructor(id: string, maxBurnRateKgS = 0.02, gasEnergyJKg = 45_000_000, efficiency = 0.82) {
    this.id = id;
    this.maxBurnRateKgS = Math.max(0.001, maxBurnRateKgS);
    this.gasEnergyJKg = Math.max(100_000, gasEnergyJKg);
    this.efficiency = Math.min(0.95, Math.max(0.1, efficiency));
  }

  step(
    digester: BiogasDigester,
    throttle: number,
    dt: number,
    targetVessel?: FluidVesselState,
    powerEvents?: PowerFailureEvent[]
  ): number {
    if (dt <= 0 || digester.ruptured || digester.gasVessel.pressureBar <= P_BASE_BAR * 1.01) {
      this.burnHeatW = 0;
      return 0;
    }

    const t = Math.max(0, Math.min(1, Number.isFinite(throttle) ? throttle : 0));
    const availableKg = Math.max(0, (digester.gasVessel.moles - digester.gasVessel.volume * 41.0) * MOLAR_MASS_AIR);
    const burnedKg = Math.min(availableKg, this.maxBurnRateKgS * t * dt);
    if (burnedKg <= 1e-9) {
      this.burnHeatW = 0;
      return 0;
    }

    digester.gasVessel.moles = Math.max(1e-4, digester.gasVessel.moles - burnedKg / MOLAR_MASS_AIR);
    updateGasState(digester.gasVessel);

    this.burnHeatW = ((burnedKg * this.gasEnergyJKg) / dt) * this.efficiency;
    if (targetVessel) {
      stepFluidVessel(targetVessel, this.burnHeatW, dt, powerEvents);
    }
    return this.burnHeatW;
  }
}
