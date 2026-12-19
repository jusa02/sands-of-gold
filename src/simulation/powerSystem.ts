import { BAR_TO_PA, P_BASE_BAR, T_BASE_K } from './gasPhysics.ts';

export type PowerFailureEventType =
  | 'overpressure'
  | 'boilerExplosion'
  | 'overspeed'
  | 'breakerTrip';

export interface PowerFailureEvent {
  type: PowerFailureEventType;
  sourceId: string;
  message: string;
  value: number;
  limit: number;
}

export interface WindTurbineConfig {
  id: string;
  sweptAreaM2?: number;
  cp?: number; // Power coefficient (Betz limit <= 0.593, typical ~0.38)
  cutInSpeedMs?: number;
  ratedSpeedMs?: number;
  cutOutSpeedMs?: number;
  ratedPowerW?: number;
  generatorEfficiency?: number;
  overspeedProtection?: boolean;
}

export interface WindTurbineState {
  id: string;
  sweptAreaM2: number;
  cp: number;
  cutInSpeedMs: number;
  ratedSpeedMs: number;
  cutOutSpeedMs: number;
  ratedPowerW: number;
  generatorEfficiency: number;
  overspeedProtection: boolean;
  outputW: number;
  rpm: number;
  feathered: boolean;
  damaged: boolean;
}

export function createWindTurbine(config: WindTurbineConfig): WindTurbineState {
  return {
    id: config.id,
    sweptAreaM2: Math.max(0.1, config.sweptAreaM2 ?? 12),
    cp: Math.min(0.55, Math.max(0.05, config.cp ?? 0.38)),
    cutInSpeedMs: Math.max(0.5, config.cutInSpeedMs ?? 3.0),
    ratedSpeedMs: Math.max(2.0, config.ratedSpeedMs ?? 12.0),
    cutOutSpeedMs: Math.max(5.0, config.cutOutSpeedMs ?? 25.0),
    ratedPowerW: Math.max(100, config.ratedPowerW ?? 8000),
    generatorEfficiency: Math.min(0.98, Math.max(0.1, config.generatorEfficiency ?? 0.9)),
    overspeedProtection: config.overspeedProtection ?? true,
    outputW: 0,
    rpm: 0,
    feathered: false,
    damaged: false,
  };
}

export function stepWindTurbine(
  turbine: WindTurbineState,
  windSpeedMs: number,
  airDensityKgM3: number,
  events?: PowerFailureEvent[]
): number {
  if (turbine.damaged) {
    turbine.outputW = 0;
    turbine.rpm = 0;
    return 0;
  }

  const v = Math.max(0, Number.isFinite(windSpeedMs) ? windSpeedMs : 0);
  const rho = Math.max(0.1, Number.isFinite(airDensityKgM3) ? airDensityKgM3 : 1.2);

  if (v < turbine.cutInSpeedMs) {
    turbine.outputW = 0;
    turbine.rpm = v * 4;
    turbine.feathered = false;
    return 0;
  }

  if (v > turbine.cutOutSpeedMs) {
    if (turbine.overspeedProtection) {
      turbine.feathered = true;
      turbine.outputW = 0;
      turbine.rpm = 15;
      return 0;
    } else {
      turbine.damaged = true;
      turbine.outputW = 0;
      turbine.rpm = 0;
      events?.push({
        type: 'overspeed',
        sourceId: turbine.id,
        message: `Wind turbine ${turbine.id} suffered overspeed failure at ${v.toFixed(1)} m/s`,
        value: v,
        limit: turbine.cutOutSpeedMs,
      });
      return 0;
    }
  }

  turbine.feathered = false;
  const effV = Math.min(v, turbine.ratedSpeedMs);
  const aeroW = 0.5 * rho * turbine.sweptAreaM2 * turbine.cp * effV * effV * effV;
  const elecW = Math.min(turbine.ratedPowerW, aeroW * turbine.generatorEfficiency);
  turbine.outputW = Number.isFinite(elecW) ? Math.max(0, elecW) : 0;
  turbine.rpm = Math.min(180, (effV / turbine.ratedSpeedMs) * 120);
  return turbine.outputW;
}

// ---------------------------------------------------------------------------
// Fluid Vessel (Water + Steam thermodynamics)
// ---------------------------------------------------------------------------

export const WATER_SPECIFIC_HEAT_J_KG_K = 4184;
export const STEAM_SPECIFIC_HEAT_J_KG_K = 2010;
// Gameplay-scaled latent heat or realistic (default realistic-friendly 2.26e6 J/kg, configurable)
export const DEFAULT_LATENT_HEAT_J_KG = 2_260_000;
export const STEAM_GAS_CONSTANT_R = 461.5; // J / (kg * K) for water vapor

export interface FluidVesselConfig {
  id: string;
  volumeM3?: number;
  liquidMassKg?: number;
  steamMassKg?: number;
  temperatureK?: number;
  ambientTempK?: number;
  ambientLossWPerK?: number;
  maxPressureBar?: number;
  maxTempK?: number;
  latentHeatJKg?: number;
}

export interface FluidVesselState {
  id: string;
  volumeM3: number;
  liquidMassKg: number;
  steamMassKg: number;
  temperatureK: number;
  pressureBar: number;
  fillRatio: number;
  ambientTempK: number;
  ambientLossWPerK: number;
  maxPressureBar: number;
  maxTempK: number;
  latentHeatJKg: number;
  ruptured: boolean;
}

export function createFluidVessel(config: FluidVesselConfig): FluidVesselState {
  const vessel: FluidVesselState = {
    id: config.id,
    volumeM3: Math.max(0.01, config.volumeM3 ?? 1.0),
    liquidMassKg: Math.max(0, config.liquidMassKg ?? 100),
    steamMassKg: Math.max(0, config.steamMassKg ?? 0),
    temperatureK: Math.max(200, config.temperatureK ?? T_BASE_K),
    pressureBar: P_BASE_BAR,
    fillRatio: 0,
    ambientTempK: Math.max(200, config.ambientTempK ?? T_BASE_K),
    ambientLossWPerK: Math.max(0, config.ambientLossWPerK ?? 12),
    maxPressureBar: Math.max(2, config.maxPressureBar ?? 50),
    maxTempK: Math.max(380, config.maxTempK ?? 900),
    latentHeatJKg: Math.max(10_000, config.latentHeatJKg ?? DEFAULT_LATENT_HEAT_J_KG),
    ruptured: false,
  };
  recomputeVesselPressure(vessel);
  return vessel;
}

export function getBoilingPointK(pressureBar: number): number {
  const p = Math.max(0.1, pressureBar);
  // Clausius-Clapeyron approximation: 373.15 K at 1 bar, rises with pressure
  return 373.15 + 28.0 * Math.log(p);
}

export function recomputeVesselPressure(vessel: FluidVesselState): void {
  const liquidVol = vessel.liquidMassKg / 1000; // 1000 kg/m³
  vessel.fillRatio = Math.min(0.99, Math.max(0, liquidVol / vessel.volumeM3));
  const headspaceM3 = Math.max(0.005 * vessel.volumeM3, vessel.volumeM3 - liquidVol);

  // Base air pressure + steam partial pressure (ideal gas law for steam)
  const airBaseBar = P_BASE_BAR * (vessel.temperatureK / T_BASE_K);
  const steamPressurePa = (vessel.steamMassKg * STEAM_GAS_CONSTANT_R * vessel.temperatureK) / headspaceM3;
  const pBar = airBaseBar + steamPressurePa / BAR_TO_PA;
  vessel.pressureBar = Number.isFinite(pBar) ? Math.max(0.1, pBar) : P_BASE_BAR;
}

export function stepFluidVessel(
  vessel: FluidVesselState,
  heatInputW: number,
  dt: number,
  events?: PowerFailureEvent[]
): { boiledKg: number; condensedKg: number; heatLossW: number } {
  if (dt <= 0 || vessel.ruptured) {
    return { boiledKg: 0, condensedKg: 0, heatLossW: 0 };
  }

  recomputeVesselPressure(vessel);

  // Ambient thermal loss
  const heatLossW = vessel.ambientLossWPerK * (vessel.temperatureK - vessel.ambientTempK);
  const netHeatJ = (Math.max(0, heatInputW) - heatLossW) * dt;

  const totalHeatCap = Math.max(
    500,
    vessel.liquidMassKg * WATER_SPECIFIC_HEAT_J_KG_K +
      vessel.steamMassKg * STEAM_SPECIFIC_HEAT_J_KG_K +
      vessel.volumeM3 * 25_000 // vessel shell thermal mass
  );

  vessel.temperatureK = Math.max(
    200,
    Math.min(vessel.maxTempK, vessel.temperatureK + netHeatJ / totalHeatCap)
  );

  const boilK = getBoilingPointK(vessel.pressureBar);
  let boiledKg = 0;
  let condensedKg = 0;

  // Vaporization when temperature exceeds boiling point
  if (vessel.temperatureK > boilK && vessel.liquidMassKg > 1e-6) {
    const excessJ = (vessel.temperatureK - boilK) * totalHeatCap;
    const maxBoilFromEnergy = excessJ / vessel.latentHeatJKg;
    // Clamp per-step phase change to avoid pressure spikes/oscillation
    boiledKg = Math.min(vessel.liquidMassKg, maxBoilFromEnergy * 0.5, Math.max(0.05, vessel.liquidMassKg * 0.1));
    if (boiledKg > 1e-9) {
      vessel.liquidMassKg -= boiledKg;
      vessel.steamMassKg += boiledKg;
      vessel.temperatureK = Math.max(boilK, vessel.temperatureK - (boiledKg * vessel.latentHeatJKg) / totalHeatCap);
    }
  } else if (vessel.temperatureK < boilK - 0.5 && vessel.steamMassKg > 1e-6) {
    // Condensation when steam cools below boiling point
    const deficitJ = (boilK - vessel.temperatureK) * totalHeatCap;
    const maxCondense = deficitJ / vessel.latentHeatJKg;
    condensedKg = Math.min(vessel.steamMassKg, maxCondense * 0.4, Math.max(0.02, vessel.steamMassKg * 0.15));
    if (condensedKg > 1e-9) {
      vessel.steamMassKg -= condensedKg;
      vessel.liquidMassKg += condensedKg;
      vessel.temperatureK = Math.min(boilK, vessel.temperatureK + (condensedKg * vessel.latentHeatJKg) / totalHeatCap);
    }
  }

  recomputeVesselPressure(vessel);

  if (vessel.pressureBar > vessel.maxPressureBar) {
    vessel.pressureBar = vessel.maxPressureBar;
    vessel.ruptured = true;
    events?.push({
      type: 'overpressure',
      sourceId: vessel.id,
      message: `Vessel ${vessel.id} ruptured at ${vessel.pressureBar.toFixed(2)} bar`,
      value: vessel.pressureBar,
      limit: vessel.maxPressureBar,
    });
  }

  return { boiledKg, condensedKg, heatLossW };
}

// ---------------------------------------------------------------------------
// Electric Heater
// ---------------------------------------------------------------------------

export interface ElectricHeaterConfig {
  id: string;
  ratedPowerW?: number;
  efficiency?: number;
}

export interface ElectricHeaterState {
  id: string;
  ratedPowerW: number;
  efficiency: number;
  actualDrawW: number;
  heatOutputW: number;
}

export function createElectricHeater(config: ElectricHeaterConfig): ElectricHeaterState {
  return {
    id: config.id,
    ratedPowerW: Math.max(10, config.ratedPowerW ?? 4000),
    efficiency: Math.min(0.99, Math.max(0.1, config.efficiency ?? 0.92)),
    actualDrawW: 0,
    heatOutputW: 0,
  };
}

export function stepElectricHeater(
  heater: ElectricHeaterState,
  voltageRatio: number,
  targetVessel?: FluidVesselState
): number {
  if (targetVessel && (targetVessel.ruptured || targetVessel.liquidMassKg + targetVessel.steamMassKg <= 1e-6)) {
    // Empty or ruptured vessel throttles heater down cleanly
    heater.actualDrawW = 0;
    heater.heatOutputW = 0;
    return 0;
  }

  const vRatio = Math.max(0, Math.min(1, Number.isFinite(voltageRatio) ? voltageRatio : 0));
  heater.actualDrawW = heater.ratedPowerW * vRatio;
  heater.heatOutputW = heater.actualDrawW * heater.efficiency;
  return heater.heatOutputW;
}

// ---------------------------------------------------------------------------
// Coal Boiler / Firebox
// ---------------------------------------------------------------------------

export interface CoalBoilerConfig {
  id: string;
  coalMassKg?: number;
  oxygenKg?: number;
  oxygenRequired?: boolean;
  maxBurnRateKgPerS?: number;
  coalEnergyJKg?: number;
  efficiency?: number;
  maxTempK?: number;
}

export interface CoalBoilerState {
  id: string;
  coalMassKg: number;
  oxygenKg: number;
  oxygenRequired: boolean;
  maxBurnRateKgPerS: number;
  coalEnergyJKg: number;
  efficiency: number;
  maxTempK: number;
  throttle: number; // 0..1
  temperatureK: number;
  burnHeatW: number;
  ashMassKg: number;
  flueGasMassKg: number;
  exploded: boolean;
}

export function createCoalBoiler(config: CoalBoilerConfig): CoalBoilerState {
  return {
    id: config.id,
    coalMassKg: Math.max(0, config.coalMassKg ?? 10),
    oxygenKg: Math.max(0, config.oxygenKg ?? 100),
    oxygenRequired: config.oxygenRequired ?? false,
    maxBurnRateKgPerS: Math.max(0.001, config.maxBurnRateKgPerS ?? 0.01),
    coalEnergyJKg: Math.max(100_000, config.coalEnergyJKg ?? 24_000_000), // 24 MJ/kg
    efficiency: Math.min(0.92, Math.max(0.1, config.efficiency ?? 0.78)),
    maxTempK: Math.max(600, config.maxTempK ?? 1400),
    throttle: 1.0,
    temperatureK: T_BASE_K,
    burnHeatW: 0,
    ashMassKg: 0,
    flueGasMassKg: 0,
    exploded: false,
  };
}

export function stepCoalBoiler(
  boiler: CoalBoilerState,
  dt: number,
  targetVessel?: FluidVesselState,
  events?: PowerFailureEvent[]
): number {
  if (dt <= 0 || boiler.exploded) {
    boiler.burnHeatW = 0;
    return 0;
  }

  const throttle = Math.max(0, Math.min(1, boiler.throttle));
  if (throttle <= 0.01 || boiler.coalMassKg <= 1e-6) {
    boiler.burnHeatW = 0;
    boiler.temperatureK = Math.max(T_BASE_K, boiler.temperatureK - 15 * dt);
    return 0;
  }

  let burnKg = Math.min(boiler.coalMassKg, boiler.maxBurnRateKgPerS * throttle * dt);
  if (boiler.oxygenRequired) {
    // ~2.6 kg O2 per kg coal
    const maxByO2 = boiler.oxygenKg / 2.6;
    burnKg = Math.min(burnKg, maxByO2);
    boiler.oxygenKg = Math.max(0, boiler.oxygenKg - burnKg * 2.6);
  }

  boiler.coalMassKg = Math.max(0, boiler.coalMassKg - burnKg);
  boiler.ashMassKg += burnKg * 0.12;
  boiler.flueGasMassKg += burnKg * 3.2;

  const rawPowerW = (burnKg * boiler.coalEnergyJKg) / dt;
  const usefulHeatW = rawPowerW * boiler.efficiency;
  boiler.burnHeatW = Number.isFinite(usefulHeatW) ? usefulHeatW : 0;

  // Firebox temperature spikes when burning without enough water sink
  const sinkFactor = targetVessel && targetVessel.liquidMassKg > 1 ? 0.2 : 1.0;
  boiler.temperatureK += ((boiler.burnHeatW * 0.002 * sinkFactor) - (boiler.temperatureK - T_BASE_K) * 0.05) * dt;
  boiler.temperatureK = Math.max(T_BASE_K, boiler.temperatureK);

  if (boiler.temperatureK > boiler.maxTempK) {
    boiler.temperatureK = boiler.maxTempK;
    boiler.exploded = true;
    boiler.burnHeatW = 0;
    events?.push({
      type: 'boilerExplosion',
      sourceId: boiler.id,
      message: `Coal boiler ${boiler.id} overheated and exploded`,
      value: boiler.temperatureK,
      limit: boiler.maxTempK,
    });
    return 0;
  }

  return boiler.burnHeatW;
}

// ---------------------------------------------------------------------------
// Steam Turbine + Generator
// ---------------------------------------------------------------------------

export interface SteamTurbineConfig {
  id: string;
  nozzleAreaM2?: number;
  turbineEfficiency?: number;
  generatorEfficiency?: number;
  frictionLossW?: number;
  exhaustPressureBar?: number;
  condenserActive?: boolean;
  condenserVacuumBar?: number;
  maxRpm?: number;
  overspeedProtection?: boolean;
}

export interface SteamTurbineState {
  id: string;
  nozzleAreaM2: number;
  turbineEfficiency: number;
  generatorEfficiency: number;
  frictionLossW: number;
  exhaustPressureBar: number;
  condenserActive: boolean;
  condenserVacuumBar: number;
  maxRpm: number;
  overspeedProtection: boolean;
  massFlowRateKgS: number;
  mechanicalPowerW: number;
  electricalPowerW: number;
  rpm: number;
  damaged: boolean;
}

export function createSteamTurbine(config: SteamTurbineConfig): SteamTurbineState {
  return {
    id: config.id,
    nozzleAreaM2: Math.max(1e-5, config.nozzleAreaM2 ?? 0.004),
    turbineEfficiency: Math.min(0.85, Math.max(0.1, config.turbineEfficiency ?? 0.45)),
    generatorEfficiency: Math.min(0.97, Math.max(0.1, config.generatorEfficiency ?? 0.9)),
    frictionLossW: Math.max(0, config.frictionLossW ?? 25),
    exhaustPressureBar: Math.max(0.1, config.exhaustPressureBar ?? P_BASE_BAR),
    condenserActive: config.condenserActive ?? false,
    condenserVacuumBar: Math.max(0.08, Math.min(0.95, config.condenserVacuumBar ?? 0.25)),
    maxRpm: Math.max(1000, config.maxRpm ?? 6000),
    overspeedProtection: config.overspeedProtection ?? true,
    massFlowRateKgS: 0,
    mechanicalPowerW: 0,
    electricalPowerW: 0,
    rpm: 0,
    damaged: false,
  };
}

export function stepSteamTurbine(
  turbine: SteamTurbineState,
  vessel: FluidVesselState,
  dt: number,
  events?: PowerFailureEvent[]
): number {
  if (dt <= 0 || turbine.damaged || vessel.ruptured || vessel.steamMassKg <= 1e-6) {
    turbine.massFlowRateKgS = 0;
    turbine.mechanicalPowerW = 0;
    turbine.electricalPowerW = 0;
    turbine.rpm = 0;
    return 0;
  }

  recomputeVesselPressure(vessel);
  const effectiveExhaustBar = turbine.condenserActive
    ? Math.min(turbine.exhaustPressureBar, turbine.condenserVacuumBar)
    : turbine.exhaustPressureBar;

  const deltaPBar = Math.max(0, vessel.pressureBar - effectiveExhaustBar);
  if (deltaPBar <= 1e-4) {
    turbine.massFlowRateKgS = 0;
    turbine.mechanicalPowerW = 0;
    turbine.electricalPowerW = 0;
    turbine.rpm = 0;
    return 0;
  }

  const headspaceM3 = Math.max(0.005 * vessel.volumeM3, vessel.volumeM3 * (1 - vessel.fillRatio));
  const steamDensity = Math.max(0.05, vessel.steamMassKg / headspaceM3);

  const deltaPPa = deltaPBar * BAR_TO_PA;
  const cd = 0.62;
  const flowSpeed = Math.min(350, cd * Math.sqrt((2 * deltaPPa) / steamDensity));
  const wantedMassRate = steamDensity * turbine.nozzleAreaM2 * flowSpeed;

  // Clamp steam extracted per step so pressure doesn't oscillate
  const maxStepSteamKg = vessel.steamMassKg * 0.35;
  const stepSteamKg = Math.min(maxStepSteamKg, wantedMassRate * dt);
  const actualRateKgS = stepSteamKg / dt;

  vessel.steamMassKg = Math.max(0, vessel.steamMassKg - stepSteamKg);
  recomputeVesselPressure(vessel);

  // Condenser returns exhausted steam to liquid if active
  if (turbine.condenserActive) {
    vessel.liquidMassKg += stepSteamKg * 0.98;
  }

  // Available specific enthalpy / expansion work (bounded by thermal energy)
  const expansionPowerW = (deltaPPa / steamDensity) * actualRateKgS;
  const rawMechW = expansionPowerW * turbine.turbineEfficiency;
  const netMechW = Math.max(0, rawMechW - turbine.frictionLossW);

  const estRpm = Math.min(12000, 600 + (netMechW / 1000) * 450);
  if (estRpm > turbine.maxRpm) {
    if (turbine.overspeedProtection) {
      turbine.rpm = turbine.maxRpm;
      const scale = turbine.maxRpm / estRpm;
      turbine.mechanicalPowerW = netMechW * scale;
    } else {
      turbine.damaged = true;
      turbine.mechanicalPowerW = 0;
      turbine.electricalPowerW = 0;
      turbine.rpm = 0;
      events?.push({
        type: 'overspeed',
        sourceId: turbine.id,
        message: `Steam turbine ${turbine.id} oversped (${estRpm.toFixed(0)} RPM > ${turbine.maxRpm})`,
        value: estRpm,
        limit: turbine.maxRpm,
      });
      return 0;
    }
  } else {
    turbine.rpm = estRpm;
    turbine.mechanicalPowerW = netMechW;
  }

  turbine.massFlowRateKgS = actualRateKgS;
  turbine.electricalPowerW = turbine.mechanicalPowerW * turbine.generatorEfficiency;
  return turbine.electricalPowerW;
}

// ---------------------------------------------------------------------------
// Power Grid & Battery Buffer
// ---------------------------------------------------------------------------

export interface PowerNode {
  id: string;
  kind: 'producer' | 'consumer' | 'battery';
  powerW: number; // supply for producer, requested demand for consumer
}

export interface BatteryState {
  id: string;
  capacityJ: number;
  storedJ: number;
  maxChargeW: number;
  maxDischargeW: number;
  efficiency: number;
}

export function createBattery(
  id: string,
  capacityWh = 500,
  initialChargeRatio = 0.5,
  maxRateW = 10000
): BatteryState {
  const capacityJ = Math.max(1000, capacityWh * 3600);
  return {
    id,
    capacityJ,
    storedJ: Math.max(0, Math.min(capacityJ, capacityJ * initialChargeRatio)),
    maxChargeW: Math.max(100, maxRateW),
    maxDischargeW: Math.max(100, maxRateW),
    efficiency: 0.92,
  };
}

export class PowerGrid {
  supplyW = 0;
  demandW = 0;
  voltageRatio = 1.0;
  breakerTripped = false;
  overloadRatio = 1.0;

  private producers = new Map<string, number>();
  private consumers = new Map<string, number>();
  battery: BatteryState | null = null;
  /** Accumulated surplus electrical energy (Joules) available for research/storage when no battery absorbs it */
  surplusEnergyJ = 0;

  setProducer(id: string, watts: number): void {
    this.producers.set(id, Math.max(0, Number.isFinite(watts) ? watts : 0));
  }

  setConsumer(id: string, watts: number): void {
    this.consumers.set(id, Math.max(0, Number.isFinite(watts) ? watts : 0));
  }

  resetBreaker(): void {
    this.breakerTripped = false;
  }

  getAvailableEnergyJ(): number {
    const batJ = this.battery ? Math.max(0, this.battery.storedJ) : 0;
    const surpJ = Number.isFinite(this.surplusEnergyJ) ? Math.max(0, this.surplusEnergyJ) : 0;
    return batJ + surpJ;
  }

  consumeEnergyJ(amountJ: number): boolean {
    if (!Number.isFinite(amountJ) || amountJ < 0) return false;
    if (amountJ === 0) return true;
    if (this.getAvailableEnergyJ() + 1e-9 < amountJ) return false;

    let remaining = amountJ;
    const fromSurplus = Math.min(this.surplusEnergyJ, remaining);
    this.surplusEnergyJ = Math.max(0, this.surplusEnergyJ - fromSurplus);
    remaining -= fromSurplus;

    if (remaining > 0 && this.battery) {
      const fromBat = Math.min(this.battery.storedJ, remaining);
      this.battery.storedJ = Math.max(0, this.battery.storedJ - fromBat);
    }
    return true;
  }

  step(dt: number, tripThreshold = 2.0, events?: PowerFailureEvent[]): number {
    let rawSupply = 0;
    for (const w of this.producers.values()) rawSupply += w;

    let rawDemand = 0;
    for (const w of this.consumers.values()) rawDemand += w;

    this.supplyW = rawSupply;
    this.demandW = rawDemand;

    if (this.breakerTripped) {
      this.voltageRatio = 0;
      return 0;
    }

    if (rawDemand <= 1e-6) {
      this.voltageRatio = 1.0;
      this.overloadRatio = 0;
      if (rawSupply > 0 && dt > 0) {
        let excessW = rawSupply;
        if (this.battery) {
          const chargeW = Math.min(rawSupply, this.battery.maxChargeW);
          const addedJ = chargeW * this.battery.efficiency * dt;
          const prevJ = this.battery.storedJ;
          this.battery.storedJ = Math.min(this.battery.capacityJ, this.battery.storedJ + addedJ);
          const absorbedW = (this.battery.storedJ - prevJ) / Math.max(1e-6, dt * this.battery.efficiency);
          excessW = Math.max(0, rawSupply - absorbedW);
        }
        this.surplusEnergyJ = Math.min(1e9, this.surplusEnergyJ + excessW * dt);
      }
      return 1.0;
    }

    let availableW = rawSupply;

    if (dt > 0 && rawSupply >= rawDemand) {
      let excessW = rawSupply - rawDemand;
      if (this.battery) {
        const chargeW = Math.min(excessW, this.battery.maxChargeW);
        const addedJ = chargeW * this.battery.efficiency * dt;
        const prevJ = this.battery.storedJ;
        this.battery.storedJ = Math.min(this.battery.capacityJ, this.battery.storedJ + addedJ);
        const absorbedW = (this.battery.storedJ - prevJ) / Math.max(1e-6, dt * this.battery.efficiency);
        excessW = Math.max(0, excessW - absorbedW);
      }
      this.surplusEnergyJ = Math.min(1e9, this.surplusEnergyJ + excessW * dt);
    } else if (this.battery && dt > 0) {
        const deficitW = rawDemand - rawSupply;
        const maxPossibleW = this.battery.storedJ / dt;
        const dischargeW = Math.min(deficitW, this.battery.maxDischargeW, maxPossibleW);
      this.battery.storedJ = Math.max(0, this.battery.storedJ - dischargeW * dt);
      availableW += dischargeW;
    }

    this.overloadRatio = rawDemand / Math.max(1e-3, availableW);
    if (availableW <= 1e-6 && rawDemand > 0) {
      this.voltageRatio = 0;
    } else {
      this.voltageRatio = Math.max(0, Math.min(1, availableW / rawDemand));
    }

    if (rawSupply > 0 && this.overloadRatio > tripThreshold) {
      this.breakerTripped = true;
      this.voltageRatio = 0;
      events?.push({
        type: 'breakerTrip',
        sourceId: 'grid',
        message: `Grid breaker tripped (demand ${rawDemand.toFixed(0)}W > ${tripThreshold}x supply ${availableW.toFixed(0)}W)`,
        value: this.overloadRatio,
        limit: tripThreshold,
      });
    }

    return this.voltageRatio;
  }
}
