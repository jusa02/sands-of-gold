import { BAR_TO_PA, createGasSpace, type GasSpace, KELVIN_OFFSET, MOLAR_MASS_AIR, P_BASE_BAR, T_BASE_K, updateGasState } from './gasPhysics.ts';
import {
  type FluidVesselState,
  type PowerFailureEvent,
  PowerGrid,
  stepFluidVessel,
} from './powerSystem.ts';

export type StorageFailureEventType = 'flywheelFailure' | 'overpressure';

export interface StorageFailureEvent {
  type: StorageFailureEventType;
  sourceId: string;
  message: string;
  value: number;
  limit: number;
}

// ---------------------------------------------------------------------------
// 1. Compressed Air Energy Storage (CAES)
// ---------------------------------------------------------------------------

export interface CompressedAirStorageConfig {
  id: string;
  volumeM3?: number;
  maxPressureBar?: number;
  compressorRatedPowerW?: number;
  compressorEfficiency?: number;
  turbineEfficiency?: number;
  nozzleAreaM2?: number;
}

export class CompressedAirStorage {
  readonly id: string;
  readonly vessel: GasSpace;
  maxPressureBar: number;
  compressorRatedPowerW: number;
  compressorEfficiency: number;
  turbineEfficiency: number;
  nozzleAreaM2: number;

  compressorDrawW = 0;
  wasteHeatW = 0;
  dischargePowerW = 0;
  massFlowRateKgS = 0;
  ruptured = false;

  constructor(config: CompressedAirStorageConfig) {
    this.id = config.id;
    this.vessel = createGasSpace(config.volumeM3 ?? 4.0, 20, P_BASE_BAR);
    this.maxPressureBar = Math.max(2, config.maxPressureBar ?? 30);
    this.compressorRatedPowerW = Math.max(100, config.compressorRatedPowerW ?? 5000);
    this.compressorEfficiency = Math.min(0.92, Math.max(0.2, config.compressorEfficiency ?? 0.72));
    this.turbineEfficiency = Math.min(0.88, Math.max(0.2, config.turbineEfficiency ?? 0.68));
    this.nozzleAreaM2 = Math.max(1e-5, config.nozzleAreaM2 ?? 0.002);
  }

  /**
   * Charge: compressor draws electricity (scaled by voltageRatio), pumps air into vessel,
   * raises pressureBar & moles, and produces waste heat.
   */
  stepCharge(voltageRatio: number, dt: number, ambientTempK = T_BASE_K, events?: PowerFailureEvent[]): number {
    if (dt <= 0 || this.ruptured) {
      this.compressorDrawW = 0;
      this.wasteHeatW = 0;
      return 0;
    }

    const vRatio = Math.max(0, Math.min(1, Number.isFinite(voltageRatio) ? voltageRatio : 0));
    if (this.vessel.pressureBar >= this.maxPressureBar * 0.98 || vRatio <= 1e-4) {
      this.compressorDrawW = 0;
      this.wasteHeatW = 0;
      this.coolAmbient(dt, ambientTempK);
      return 0;
    }

    this.compressorDrawW = this.compressorRatedPowerW * vRatio;
    const shaftPowerW = this.compressorDrawW * this.compressorEfficiency;
    // Compression waste heat + motor loss
    this.wasteHeatW = this.compressorDrawW - shaftPowerW * 0.65;

    // Work to compress air: dN = (shaftPowerW * dt) / (R * T * ln(P/P_atm + 1.5))
    const pRatio = Math.max(1.2, this.vessel.pressureBar / P_BASE_BAR);
    const workPerMolJ = 8.31446 * this.vessel.temperatureK * Math.log(pRatio + 0.8);
    const addedMoles = Math.min(50, (shaftPowerW * dt) / Math.max(500, workPerMolJ));

    this.vessel.moles += addedMoles;
    // Compression warms the stored air slightly
    this.vessel.temperatureK = Math.min(550, this.vessel.temperatureK + (addedMoles * 0.8));
    updateGasState(this.vessel);

    this.coolAmbient(dt, ambientTempK);

    if (this.vessel.pressureBar > this.maxPressureBar) {
      this.vessel.pressureBar = this.maxPressureBar;
      this.ruptured = true;
      events?.push({
        type: 'overpressure',
        sourceId: this.id,
        message: `CAES vessel ${this.id} ruptured at ${this.vessel.pressureBar.toFixed(2)} bar`,
        value: this.vessel.pressureBar,
        limit: this.maxPressureBar,
      });
    }

    return this.compressorDrawW;
  }

  /**
   * Discharge: opens valve to release compressed air through an expansion turbine
   * based on deltaP and massFlowRate.
   */
  stepDischarge(
    openRatio: number,
    dt: number,
    exhaustPressureBar = P_BASE_BAR,
    ambientTempK = T_BASE_K
  ): number {
    if (dt <= 0 || this.ruptured) {
      this.dischargePowerW = 0;
      this.massFlowRateKgS = 0;
      return 0;
    }

    updateGasState(this.vessel);
    const opening = Math.max(0, Math.min(1, Number.isFinite(openRatio) ? openRatio : 0));
    const deltaPBar = Math.max(0, this.vessel.pressureBar - exhaustPressureBar);

    if (opening <= 1e-4 || deltaPBar <= 1e-3) {
      this.dischargePowerW = 0;
      this.massFlowRateKgS = 0;
      this.coolAmbient(dt, ambientTempK);
      return 0;
    }

    const rho = Math.max(0.1, this.vessel.densityKgM3);
    const deltaPPa = deltaPBar * BAR_TO_PA;
    const cd = 0.62;
    const speed = Math.min(310, cd * Math.sqrt((2 * deltaPPa) / rho));
    const area = this.nozzleAreaM2 * opening;
    const wantedKgS = rho * area * speed;

    const currentAirKg = this.vessel.moles * MOLAR_MASS_AIR;
    const maxStepKg = currentAirKg * 0.25;
    const stepKg = Math.min(maxStepKg, wantedKgS * dt);
    const actualRateKgS = stepKg / dt;

    this.vessel.moles = Math.max(1e-4, this.vessel.moles - stepKg / MOLAR_MASS_AIR);
    // Expansion cooling
    this.vessel.temperatureK = Math.max(200, this.vessel.temperatureK - stepKg * 1.2);
    updateGasState(this.vessel);

    const expansionPowerW = (deltaPPa / rho) * actualRateKgS;
    this.massFlowRateKgS = actualRateKgS;
    this.dischargePowerW = Math.max(0, expansionPowerW * this.turbineEfficiency);
    return this.dischargePowerW;
  }

  private coolAmbient(dt: number, ambientTempK: number): void {
    this.vessel.temperatureK += (ambientTempK - this.vessel.temperatureK) * Math.min(0.5, 0.04 * dt);
    updateGasState(this.vessel);
  }
}

// ---------------------------------------------------------------------------
// 2. Thermal Battery
// ---------------------------------------------------------------------------

export interface ThermalBatteryConfig {
  id: string;
  massKg?: number;
  specificHeatJKgK?: number;
  temperatureK?: number;
  maxTempK?: number;
  ambientTempK?: number;
  ambientLossWPerK?: number;
  transferCoeffWPerK?: number;
}

export class ThermalBattery {
  readonly id: string;
  massKg: number;
  specificHeatJKgK: number;
  readonly heatCapacityJK: number;
  temperatureK: number;
  maxTempK: number;
  ambientTempK: number;
  ambientLossWPerK: number;
  transferCoeffWPerK: number;
  lastAmbientLossW = 0;

  constructor(config: ThermalBatteryConfig) {
    this.id = config.id;
    this.massKg = Math.max(10, config.massKg ?? 500);
    this.specificHeatJKgK = Math.max(200, config.specificHeatJKgK ?? 900); // rock / molten salt
    this.heatCapacityJK = this.massKg * this.specificHeatJKgK;
    this.temperatureK = Math.max(200, config.temperatureK ?? T_BASE_K);
    this.maxTempK = Math.max(400, config.maxTempK ?? 1100);
    this.ambientTempK = Math.max(200, config.ambientTempK ?? T_BASE_K);
    this.ambientLossWPerK = Math.max(0, config.ambientLossWPerK ?? 4.0);
    this.transferCoeffWPerK = Math.max(1, config.transferCoeffWPerK ?? 180);
  }

  get storedHeatJ(): number {
    return Math.max(0, (this.temperatureK - this.ambientTempK) * this.heatCapacityJK);
  }

  charge(heatInputW: number, dt: number): number {
    if (dt <= 0) return 0;
    const lossW = this.ambientLossWPerK * (this.temperatureK - this.ambientTempK);
    this.lastAmbientLossW = lossW;
    const netJ = (Math.max(0, heatInputW) - lossW) * dt;
    this.temperatureK = Math.max(200, Math.min(this.maxTempK, this.temperatureK + netJ / this.heatCapacityJK));
    return Math.max(0, heatInputW);
  }

  /**
   * Discharge stored heat into a FluidVessel to warm/boil water.
   */
  dischargeToVessel(
    vessel: FluidVesselState,
    dt: number,
    throttle = 1.0,
    events?: PowerFailureEvent[]
  ): number {
    if (dt <= 0 || vessel.ruptured) return 0;
    const t = Math.max(0, Math.min(1, Number.isFinite(throttle) ? throttle : 1));
    const deltaT = this.temperatureK - vessel.temperatureK;
    if (deltaT <= 0.1 || t <= 0) {
      this.charge(0, dt);
      return 0;
    }

    const wantedHeatW = deltaT * this.transferCoeffWPerK * t;
    // Clamp transferred energy so battery doesn't undershoot vessel temperature
    const maxTransferJ = deltaT * this.heatCapacityJK * 0.4;
    const heatW = Math.min(wantedHeatW, maxTransferJ / dt);

    const lossW = this.ambientLossWPerK * (this.temperatureK - this.ambientTempK);
    this.lastAmbientLossW = lossW;
    this.temperatureK = Math.max(
      200,
      this.temperatureK - ((heatW + lossW) * dt) / this.heatCapacityJK
    );

    stepFluidVessel(vessel, heatW, dt, events);
    return heatW;
  }
}

// ---------------------------------------------------------------------------
// 3. Flywheel
// ---------------------------------------------------------------------------

export interface FlywheelConfig {
  id: string;
  inertiaKgM2?: number;
  maxAngularVelocity?: number; // rad/s
  frictionCoeff?: number;
  maxChargeW?: number;
  maxDischargeW?: number;
  efficiency?: number;
}

export class Flywheel {
  readonly id: string;
  inertiaKgM2: number;
  angularVelocity: number; // rad/s
  maxAngularVelocity: number;
  frictionCoeff: number;
  maxChargeW: number;
  maxDischargeW: number;
  efficiency: number;
  bearingWear = 0; // 0..1
  failed = false;

  constructor(config: FlywheelConfig) {
    this.id = config.id;
    this.inertiaKgM2 = Math.max(0.5, config.inertiaKgM2 ?? 25);
    this.angularVelocity = 0;
    this.maxAngularVelocity = Math.max(50, config.maxAngularVelocity ?? 400);
    this.frictionCoeff = Math.max(0, config.frictionCoeff ?? 0.002);
    this.maxChargeW = Math.max(100, config.maxChargeW ?? 15000);
    this.maxDischargeW = Math.max(100, config.maxDischargeW ?? 20000);
    this.efficiency = Math.min(0.98, Math.max(0.5, config.efficiency ?? 0.94));
  }

  get storedEnergyJ(): number {
    return 0.5 * this.inertiaKgM2 * this.angularVelocity * this.angularVelocity;
  }

  get maxEnergyJ(): number {
    return 0.5 * this.inertiaKgM2 * this.maxAngularVelocity * this.maxAngularVelocity;
  }

  setEnergyJ(energyJ: number): void {
    const safeJ = Math.max(0, Number.isFinite(energyJ) ? energyJ : 0);
    this.angularVelocity = Math.sqrt((2 * safeJ) / this.inertiaKgM2);
  }

  step(
    grid: PowerGrid,
    dt: number,
    events?: StorageFailureEvent[]
  ): { netGridPowerW: number; frictionLossW: number } {
    if (dt <= 0 || this.failed) {
      return { netGridPowerW: 0, frictionLossW: 0 };
    }

    // Bearing friction loss scales with angular velocity and wear
    const wearMult = 1 + this.bearingWear * 3.0;
    const frictionLossW = this.frictionCoeff * wearMult * this.angularVelocity * this.angularVelocity;
    let energyJ = Math.max(0, this.storedEnergyJ - frictionLossW * dt);

    let netGridPowerW = 0;
    const imbalanceW = grid.supplyW - grid.demandW;

    if (imbalanceW > 1) {
      // Absorb excess supply
      const chargeW = Math.min(imbalanceW, this.maxChargeW);
      const roomJ = Math.max(0, this.maxEnergyJ - energyJ);
      const addedJ = Math.min(roomJ, chargeW * this.efficiency * dt);
      energyJ += addedJ;
      netGridPowerW = -addedJ / (this.efficiency * dt);
    } else if (imbalanceW < -1 && energyJ > 1) {
      // Discharge quickly to buffer voltage sags
      const deficitW = -imbalanceW;
      const dischargeW = Math.min(deficitW, this.maxDischargeW, (energyJ * this.efficiency) / dt);
      const drawnJ = (dischargeW / this.efficiency) * dt;
      energyJ = Math.max(0, energyJ - drawnJ);
      netGridPowerW = dischargeW;
    }

    this.setEnergyJ(energyJ);

    // Wear increases at high speeds
    if (this.angularVelocity > this.maxAngularVelocity * 0.85) {
      this.bearingWear = Math.min(1.0, this.bearingWear + 0.005 * dt);
    }

    if (this.angularVelocity > this.maxAngularVelocity * 1.05 || this.bearingWear >= 1.0) {
      this.failed = true;
      this.angularVelocity = 0;
      events?.push({
        type: 'flywheelFailure',
        sourceId: this.id,
        message: `Flywheel ${this.id} suffered mechanical rupture`,
        value: this.angularVelocity,
        limit: this.maxAngularVelocity,
      });
    }

    return { netGridPowerW, frictionLossW };
  }
}

// ---------------------------------------------------------------------------
// 4. Pumped Hydro Storage
// ---------------------------------------------------------------------------

export interface PumpedHydroConfig {
  id: string;
  headHeightM?: number;
  maxUpperMassKg?: number;
  upperMassKg?: number;
  lowerMassKg?: number;
  pumpRatedPowerW?: number;
  pumpEfficiency?: number;
  turbineEfficiency?: number;
  maxDischargeKgS?: number;
}

const GRAVITY = 9.81;

export class PumpedHydroStorage {
  readonly id: string;
  headHeightM: number;
  maxUpperMassKg: number;
  upperMassKg: number;
  lowerMassKg: number;
  pumpRatedPowerW: number;
  pumpEfficiency: number;
  turbineEfficiency: number;
  maxDischargeKgS: number;

  pumpDrawW = 0;
  hydroPowerW = 0;
  flowRateKgS = 0;

  constructor(config: PumpedHydroConfig) {
    this.id = config.id;
    this.headHeightM = Math.max(1, config.headHeightM ?? 40);
    this.maxUpperMassKg = Math.max(100, config.maxUpperMassKg ?? 50_000);
    this.upperMassKg = Math.max(0, Math.min(this.maxUpperMassKg, config.upperMassKg ?? 10_000));
    this.lowerMassKg = Math.max(0, config.lowerMassKg ?? 40_000);
    this.pumpRatedPowerW = Math.max(100, config.pumpRatedPowerW ?? 8000);
    this.pumpEfficiency = Math.min(0.92, Math.max(0.2, config.pumpEfficiency ?? 0.78));
    this.turbineEfficiency = Math.min(0.94, Math.max(0.2, config.turbineEfficiency ?? 0.85));
    this.maxDischargeKgS = Math.max(1, config.maxDischargeKgS ?? 25);
  }

  get potentialEnergyJ(): number {
    return this.upperMassKg * GRAVITY * this.headHeightM;
  }

  stepPump(voltageRatio: number, dt: number): number {
    if (dt <= 0 || this.lowerMassKg <= 1e-3 || this.upperMassKg >= this.maxUpperMassKg) {
      this.pumpDrawW = 0;
      return 0;
    }
    const vRatio = Math.max(0, Math.min(1, Number.isFinite(voltageRatio) ? voltageRatio : 0));
    this.pumpDrawW = this.pumpRatedPowerW * vRatio;
    const hydraulicW = this.pumpDrawW * this.pumpEfficiency;
    const wantedKg = (hydraulicW * dt) / (GRAVITY * this.headHeightM);
    const movedKg = Math.min(wantedKg, this.lowerMassKg, this.maxUpperMassKg - this.upperMassKg);
    this.lowerMassKg -= movedKg;
    this.upperMassKg += movedKg;
    return movedKg;
  }

  stepDischarge(gateOpenRatio: number, dt: number): number {
    if (dt <= 0 || this.upperMassKg <= 1e-3) {
      this.hydroPowerW = 0;
      this.flowRateKgS = 0;
      return 0;
    }
    const gate = Math.max(0, Math.min(1, Number.isFinite(gateOpenRatio) ? gateOpenRatio : 0));
    const wantedKg = this.maxDischargeKgS * gate * dt;
    const movedKg = Math.min(wantedKg, this.upperMassKg);
    this.upperMassKg -= movedKg;
    this.lowerMassKg += movedKg;

    const rateKgS = movedKg / dt;
    this.flowRateKgS = rateKgS;
    this.hydroPowerW = rateKgS * GRAVITY * this.headHeightM * this.turbineEfficiency;
    return this.hydroPowerW;
  }
}

// Keep unused KELVIN_OFFSET import check clean if needed
export { KELVIN_OFFSET };
