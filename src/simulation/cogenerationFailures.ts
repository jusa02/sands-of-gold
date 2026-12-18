import { Flywheel } from './energyStorage.ts';
import { type GasSpace, P_BASE_BAR, T_BASE_K, updateGasState } from './gasPhysics.ts';
import {
  type FluidVesselState,
  type PowerFailureEvent,
  PowerGrid,
  recomputeVesselPressure,
  type SteamTurbineState,
  WATER_SPECIFIC_HEAT_J_KG_K,
} from './powerSystem.ts';

export type CogenerationFailureType = 'pipeBurst' | 'coolantOverheat' | 'frequencySag' | 'sensitiveLoadDrop';

export interface CogenerationFailureEvent {
  type: CogenerationFailureType;
  sourceId: string;
  message: string;
  value: number;
  limit: number;
}

// ---------------------------------------------------------------------------
// 1. Cooling Loop (Finite Heat Sink)
// ---------------------------------------------------------------------------

export interface CoolingLoopConfig {
  id: string;
  coolantMassKg?: number;
  temperatureK?: number;
  ambientTempK?: number;
  ambientDissipationWPerK?: number;
  maxTempK?: number;
}

export class CoolingLoop {
  readonly id: string;
  coolantMassKg: number;
  temperatureK: number;
  ambientTempK: number;
  ambientDissipationWPerK: number;
  maxTempK: number;
  lastRejectedHeatW = 0;

  constructor(config: CoolingLoopConfig) {
    this.id = config.id;
    this.coolantMassKg = Math.max(10, config.coolantMassKg ?? 500);
    this.temperatureK = Math.max(250, config.temperatureK ?? T_BASE_K);
    this.ambientTempK = Math.max(230, config.ambientTempK ?? T_BASE_K);
    this.ambientDissipationWPerK = Math.max(1, config.ambientDissipationWPerK ?? 40);
    this.maxTempK = Math.max(320, config.maxTempK ?? 365);
  }

  get heatCapacityJK(): number {
    return this.coolantMassKg * WATER_SPECIFIC_HEAT_J_KG_K;
  }

  /** 1.0 when cool, degrades toward 0.1 as coolant approaches maxTempK */
  get coolingEfficiency(): number {
    const span = Math.max(10, this.maxTempK - this.ambientTempK);
    const used = Math.max(0, this.temperatureK - this.ambientTempK);
    return Math.max(0.1, Math.min(1.0, 1.0 - (used / span) * 0.85));
  }

  step(heatLoadW: number, dt: number, events?: CogenerationFailureEvent[]): void {
    if (dt <= 0) return;
    const ambientLossW = this.ambientDissipationWPerK * (this.temperatureK - this.ambientTempK);
    const netW = Math.max(0, heatLoadW) - ambientLossW;
    this.lastRejectedHeatW = Math.max(0, heatLoadW);
    this.temperatureK = Math.max(
      240,
      Math.min(400, this.temperatureK + (netW * dt) / this.heatCapacityJK)
    );
    if (this.temperatureK >= this.maxTempK) {
      events?.push({
        type: 'coolantOverheat',
        sourceId: this.id,
        message: `Cooling loop ${this.id} overheated (${(this.temperatureK - 273.15).toFixed(1)}°C)`,
        value: this.temperatureK,
        limit: this.maxTempK,
      });
    }
  }
}

// ---------------------------------------------------------------------------
// 2. Condenser & District Heating (Waste Heat Recovery)
// ---------------------------------------------------------------------------

export interface CondenserConfig {
  id: string;
  recoveryEfficiency?: number;
  baseVacuumBar?: number;
}

export class Condenser {
  readonly id: string;
  recoveryEfficiency: number;
  baseVacuumBar: number;
  recoveredHeatW = 0;

  constructor(config: CondenserConfig) {
    this.id = config.id;
    this.recoveryEfficiency = Math.min(0.95, Math.max(0.1, config.recoveryEfficiency ?? 0.78));
    this.baseVacuumBar = Math.max(0.08, Math.min(0.95, config.baseVacuumBar ?? 0.2));
  }

  /**
   * Couples SteamTurbine exhaust to a CoolingLoop:
   * - Cooler loop -> lower backpressure -> higher turbine efficiency.
   * - Hotter loop -> backpressure rises toward 1 bar, degrading efficiency.
   */
  step(
    turbine: SteamTurbineState,
    vessel: FluidVesselState,
    coolingLoop: CoolingLoop,
    dt: number,
    districtHeatTarget?: { temperatureK: number; heatCapacityJK: number },
    events?: CogenerationFailureEvent[]
  ): number {
    if (dt <= 0) {
      this.recoveredHeatW = 0;
      return 0;
    }

    const eff = coolingLoop.coolingEfficiency;
    turbine.condenserActive = true;
    // As coolingEfficiency drops from 1 -> 0.1, vacuum degrades from baseVacuumBar -> 0.95 bar
    turbine.condenserVacuumBar = this.baseVacuumBar + (1 - eff) * (0.95 - this.baseVacuumBar);

    // Exhaust steam thermal energy rejected into condenser
    const exhaustHeatW = turbine.massFlowRateKgS * vessel.latentHeatJKg * 0.65 * eff;
    this.recoveredHeatW = exhaustHeatW * this.recoveryEfficiency;

    if (districtHeatTarget && districtHeatTarget.heatCapacityJK > 0) {
      const districtShareW = this.recoveredHeatW;
      districtHeatTarget.temperatureK += (districtShareW * dt) / districtHeatTarget.heatCapacityJK;
      coolingLoop.step(Math.max(0, exhaustHeatW - districtShareW), dt, events);
    } else {
      coolingLoop.step(exhaustHeatW, dt, events);
    }

    return this.recoveredHeatW;
  }
}

// ---------------------------------------------------------------------------
// 3. Relief Valve (with Frozen / Blocked failure modes & pipeBurst)
// ---------------------------------------------------------------------------

export interface ReliefValveConfig {
  id: string;
  setPressureBar?: number;
  burstPressureBar?: number;
  ventCapacityKgS?: number;
  frozen?: boolean;
  blocked?: boolean;
}

export class ReliefValve {
  readonly id: string;
  setPressureBar: number;
  burstPressureBar: number;
  ventCapacityKgS: number;
  frozen: boolean;
  blocked: boolean;
  isOpen = false;
  lastVentedKg = 0;
  pipeBurst = false;

  constructor(config: ReliefValveConfig) {
    this.id = config.id;
    this.setPressureBar = Math.max(1.2, config.setPressureBar ?? 8.0);
    this.burstPressureBar = Math.max(this.setPressureBar + 1.0, config.burstPressureBar ?? 16.0);
    this.ventCapacityKgS = Math.max(0.05, config.ventCapacityKgS ?? 2.0);
    this.frozen = config.frozen ?? false;
    this.blocked = config.blocked ?? false;
  }

  stepFluidVessel(
    vessel: FluidVesselState,
    dt: number,
    events?: CogenerationFailureEvent[]
  ): number {
    if (dt <= 0 || this.pipeBurst || vessel.ruptured) {
      this.isOpen = false;
      this.lastVentedKg = 0;
      return 0;
    }

    recomputeVesselPressure(vessel);
    const operational = !this.frozen && !this.blocked;

    if (vessel.pressureBar >= this.setPressureBar && operational) {
      this.isOpen = true;
      const excessBar = vessel.pressureBar - this.setPressureBar;
      const wantedKg = Math.min(vessel.steamMassKg * 0.4, this.ventCapacityKgS * (1 + excessBar * 0.5) * dt);
      vessel.steamMassKg = Math.max(0, vessel.steamMassKg - wantedKg);
      recomputeVesselPressure(vessel);
      this.lastVentedKg = wantedKg;
      return wantedKg;
    }

    this.isOpen = false;
    this.lastVentedKg = 0;

    if (vessel.pressureBar >= this.burstPressureBar) {
      this.pipeBurst = true;
      vessel.ruptured = true;
      vessel.pressureBar = P_BASE_BAR;
      events?.push({
        type: 'pipeBurst',
        sourceId: this.id,
        message: `Pipe burst at ${this.id} (${this.frozen ? 'frozen' : this.blocked ? 'blocked' : 'overpressured'})`,
        value: vessel.pressureBar,
        limit: this.burstPressureBar,
      });
    }
    return 0;
  }

  stepGasSpace(space: GasSpace, dt: number, events?: CogenerationFailureEvent[]): number {
    if (dt <= 0 || this.pipeBurst) {
      this.isOpen = false;
      this.lastVentedKg = 0;
      return 0;
    }

    updateGasState(space);
    const operational = !this.frozen && !this.blocked;
    if (space.pressureBar >= this.setPressureBar && operational) {
      this.isOpen = true;
      const ventMoles = Math.min(space.moles * 0.35, this.ventCapacityKgS * 34 * dt);
      space.moles = Math.max(1e-4, space.moles - ventMoles);
      updateGasState(space);
      this.lastVentedKg = ventMoles * 0.02897;
      return this.lastVentedKg;
    }

    this.isOpen = false;
    this.lastVentedKg = 0;

    if (space.pressureBar >= this.burstPressureBar) {
      this.pipeBurst = true;
      events?.push({
        type: 'pipeBurst',
        sourceId: this.id,
        message: `Gas pipe burst at ${this.id}`,
        value: space.pressureBar,
        limit: this.burstPressureBar,
      });
    }
    return 0;
  }
}

// ---------------------------------------------------------------------------
// 4. Grid Stability (Inrush surges, frequency sag, flywheel buffering)
// ---------------------------------------------------------------------------

export class GridStability {
  readonly grid: PowerGrid;
  nominalHz: number;
  frequencyHz: number;
  inrushRemainingW = 0;
  inrushDecayPerS = 2.5;
  sensitiveLoadsDropped = false;

  constructor(grid: PowerGrid, nominalHz = 50) {
    this.grid = grid;
    this.nominalHz = nominalHz;
    this.frequencyHz = nominalHz;
  }

  triggerInrushSurge(surgeW: number): void {
    this.inrushRemainingW += Math.max(0, Number.isFinite(surgeW) ? surgeW : 0);
  }

  step(
    dt: number,
    flywheel?: Flywheel,
    powerEvents?: PowerFailureEvent[],
    stabEvents?: CogenerationFailureEvent[]
  ): { voltageRatio: number; frequencyHz: number } {
    if (dt <= 0) return { voltageRatio: this.grid.voltageRatio, frequencyHz: this.frequencyHz };

    if (this.inrushRemainingW > 1) {
      this.grid.setConsumer('__inrush__', this.inrushRemainingW);
      this.inrushRemainingW = Math.max(0, this.inrushRemainingW * Math.exp(-this.inrushDecayPerS * dt));
    } else {
      this.inrushRemainingW = 0;
      this.grid.setConsumer('__inrush__', 0);
    }

    // First compute raw supply/demand, let Flywheel buffer deficit if present
    let vRatio = this.grid.step(dt, 2.5, powerEvents);
    if (flywheel && !flywheel.failed && this.grid.demandW > this.grid.supplyW) {
      const fwRes = flywheel.step(this.grid, dt);
      if (fwRes.netGridPowerW > 0) {
        this.grid.setProducer('__flywheel__', fwRes.netGridPowerW);
        vRatio = this.grid.step(dt, 2.5, powerEvents);
      }
    } else {
      this.grid.setProducer('__flywheel__', 0);
    }

    const targetHz = this.nominalHz * (0.85 + 0.15 * vRatio);
    this.frequencyHz += (targetHz - this.frequencyHz) * Math.min(1, 6 * dt);

    if (this.frequencyHz < this.nominalHz * 0.94) {
      this.sensitiveLoadsDropped = true;
      stabEvents?.push({
        type: 'sensitiveLoadDrop',
        sourceId: 'grid',
        message: `Grid frequency sagged to ${this.frequencyHz.toFixed(2)} Hz; sensitive loads dropped`,
        value: this.frequencyHz,
        limit: this.nominalHz * 0.94,
      });
    } else {
      this.sensitiveLoadsDropped = false;
    }

    return { voltageRatio: vRatio, frequencyHz: this.frequencyHz };
  }
}
