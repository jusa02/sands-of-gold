import { PowerGrid } from './powerSystem.ts';

export const HAND_CRANK_DEFAULT_WATTS = 450;
export const WATERWHEEL_MAX_WATTS = 2400;

export interface HandCrankState {
  id: string;
  maxWatts: number;
  spinRate: number; // 0..1
  outputW: number;
  isCranking: boolean;
  totalEnergyJ: number;
}

export function createHandCrank(
  id = 'hand_crank',
  maxWatts = HAND_CRANK_DEFAULT_WATTS
): HandCrankState {
  return {
    id,
    maxWatts: Number.isFinite(maxWatts) ? Math.max(10, maxWatts) : HAND_CRANK_DEFAULT_WATTS,
    spinRate: 0,
    outputW: 0,
    isCranking: false,
    totalEnergyJ: 0,
  };
}

export function crankHandCrank(state: HandCrankState): void {
  state.isCranking = true;
}

export function stepHandCrank(
  state: HandCrankState,
  dt: number,
  grid?: PowerGrid
): { outputW: number; spinRate: number; energyJ: number } {
  const safeDt = Number.isFinite(dt) ? Math.max(0, Math.min(1.0, dt)) : 0;
  if (!Number.isFinite(state.spinRate) || state.spinRate < 0) state.spinRate = 0;

  if (safeDt > 0) {
    if (state.isCranking) {
      state.spinRate = Math.min(1, state.spinRate + safeDt * 4.5);
      state.isCranking = false;
    } else {
      state.spinRate = Math.max(0, state.spinRate - safeDt * 1.8);
      if (state.spinRate < 1e-4) state.spinRate = 0;
    }
  }

  const outW = state.maxWatts * state.spinRate;
  state.outputW = Number.isFinite(outW) ? Math.max(0, Math.min(state.maxWatts, outW)) : 0;
  const energyJ = state.outputW * safeDt;
  if (Number.isFinite(energyJ) && energyJ > 0) {
    state.totalEnergyJ += energyJ;
  }

  if (grid) {
    grid.setProducer(state.id, state.outputW);
  }

  return {
    outputW: state.outputW,
    spinRate: state.spinRate,
    energyJ: Number.isFinite(energyJ) ? energyJ : 0,
  };
}

export interface WaterwheelState {
  id: string;
  maxWatts: number;
  spinRate: number; // 0..1
  rpm: number;
  waterFlux: number;
  outputW: number;
  totalEnergyJ: number;
}

export function createWaterwheel(
  id = 'waterwheel',
  maxWatts = WATERWHEEL_MAX_WATTS
): WaterwheelState {
  return {
    id,
    maxWatts: Number.isFinite(maxWatts) ? Math.max(50, maxWatts) : WATERWHEEL_MAX_WATTS,
    spinRate: 0,
    rpm: 0,
    waterFlux: 0,
    outputW: 0,
    totalEnergyJ: 0,
  };
}

export function stepWaterwheel(
  state: WaterwheelState,
  waterFluxUnits: number,
  dt: number,
  grid?: PowerGrid
): { outputW: number; spinRate: number; rpm: number; waterFlux: number; energyJ: number } {
  const safeDt = Number.isFinite(dt) ? Math.max(0, Math.min(1.0, dt)) : 0;
  const safeFlux = Number.isFinite(waterFluxUnits) ? Math.max(0, waterFluxUnits) : 0;
  state.waterFlux = safeFlux;

  if (!Number.isFinite(state.spinRate) || state.spinRate < 0) state.spinRate = 0;

  // Target spin saturates smoothly at 12 water/rain units across blade cells
  const targetSpin = Math.min(1.0, safeFlux / 12);
  if (safeDt > 0) {
    const rate = targetSpin > state.spinRate ? 3.5 : 1.4;
    const alpha = Math.min(1.0, safeDt * rate);
    state.spinRate = state.spinRate + (targetSpin - state.spinRate) * alpha;
    if (state.spinRate < 1e-4 && targetSpin === 0) state.spinRate = 0;
    state.spinRate = Math.max(0, Math.min(1.0, state.spinRate));
  }

  state.rpm = state.spinRate * 60;
  const rawW = state.maxWatts * state.spinRate;
  state.outputW = Number.isFinite(rawW) ? Math.max(0, Math.min(state.maxWatts, rawW)) : 0;
  const energyJ = state.outputW * safeDt;
  if (Number.isFinite(energyJ) && energyJ > 0) {
    state.totalEnergyJ += energyJ;
  }

  if (grid) {
    grid.setProducer(state.id, state.outputW);
  }

  return {
    outputW: state.outputW,
    spinRate: state.spinRate,
    rpm: state.rpm,
    waterFlux: state.waterFlux,
    energyJ: Number.isFinite(energyJ) ? energyJ : 0,
  };
}
