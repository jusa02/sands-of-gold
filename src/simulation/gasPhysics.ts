export type PhysicsMode = 'arcade' | 'realistic';

export const P_BASE_BAR = 1.0;
export const T_BASE_C = 20.0;
export const KELVIN_OFFSET = 273.15;
export const T_BASE_K = T_BASE_C + KELVIN_OFFSET; // 293.15 K
export const RHO_BASE = 1.2; // kg/m³ at 1 bar, 20 °C
export const BAR_TO_PA = 100_000;
export const MOLAR_MASS_AIR = 0.02897; // kg/mol
/** Reference moles per m³ at 1 bar, 20 °C: P*V / (R*T) = 100000 / (8.31446 * 293.15) */
export const MOLES_PER_M3_BASE = 41.035;
export const DEFAULT_AIR_COOLING_DAMPING = 1.5;

export function stepAirCooling(
  tempC: number,
  ambientC: number,
  baseCoolingRatePerS: number,
  dt: number,
  airCoolingDamping = DEFAULT_AIR_COOLING_DAMPING
): number {
  if (dt <= 0) return tempC;
  const damping = Math.max(0.1, Number.isFinite(airCoolingDamping) ? airCoolingDamping : DEFAULT_AIR_COOLING_DAMPING);
  const effectiveRate = Math.max(0, baseCoolingRatePerS) / damping;
  const alpha = Math.min(1, effectiveRate * dt);
  return tempC + (ambientC - tempC) * alpha;
}

export interface GasSpace {
  volume: number; // m³ (> 0)
  moles: number; // amount of gas (> 0)
  temperatureK: number; // Kelvin (> 1)
  pressureBar: number; // bar
  densityKgM3: number; // kg/m³
}

export interface GasFlowOptions {
  cd?: number; // Discharge coefficient (default 0.62)
  physicsMode?: PhysicsMode; // 'arcade' (60 m/s cap) | 'realistic' (310 m/s cap)
  maxFlowSpeed?: number; // Optional override m/s
}

export interface FlowResult {
  flowVelocity: number; // m/s (signed: + means A -> B, - means B -> A)
  massFlowRate: number; // kg/s (magnitude)
  deltaP: number; // P_a - P_b in bar
  ratio: number; // min(P_a, P_b) / max(P_a, P_b)
  rho: number; // Upstream air density kg/m³
  convectionSpeed: number; // m/s thermal convection component
  choked: boolean;
  isOverpressurized: boolean;
}

export function celsiusToKelvin(tempC: number): number {
  return Math.max(1.0, tempC + KELVIN_OFFSET);
}

export function kelvinToCelsius(tempK: number): number {
  return tempK - KELVIN_OFFSET;
}

export function createGasSpace(volumeM3 = 10, tempC = T_BASE_C, pressureBar = P_BASE_BAR): GasSpace {
  const safeVol = Math.max(1e-4, volumeM3);
  const tempK = celsiusToKelvin(tempC);
  const baseMoles = safeVol * MOLES_PER_M3_BASE;
  // P = P_base * (n / n_base) * (T / T_base) => n = n_base * (P / P_base) * (T_base / T)
  const moles = Math.max(1e-6, baseMoles * (Math.max(1e-4, pressureBar) / P_BASE_BAR) * (T_BASE_K / tempK));
  const space: GasSpace = {
    volume: safeVol,
    moles,
    temperatureK: tempK,
    pressureBar: 0,
    densityKgM3: 0,
  };
  updateGasState(space);
  return space;
}

export function updateGasState(space: GasSpace): GasSpace {
  space.volume = Math.max(1e-4, space.volume);
  space.temperatureK = Math.max(1.0, space.temperatureK);
  space.moles = Math.max(1e-9, space.moles);

  const baseMoles = space.volume * MOLES_PER_M3_BASE;
  space.pressureBar = P_BASE_BAR * (space.moles / baseMoles) * (space.temperatureK / T_BASE_K);
  space.densityKgM3 = RHO_BASE * (space.pressureBar / P_BASE_BAR) * (T_BASE_K / space.temperatureK);
  return space;
}

export function stepGasConnection(
  spaceA: GasSpace,
  spaceB: GasSpace,
  openingAreaM2: number,
  dt: number,
  options: GasFlowOptions = {}
): FlowResult {
  updateGasState(spaceA);
  updateGasState(spaceB);

  const safeDt = Math.max(0, Math.min(0.1, Number.isFinite(dt) ? dt : 0));
  const cd = options.cd ?? 0.62;
  const mode: PhysicsMode = options.physicsMode ?? 'arcade';
  const maxSpeed = options.maxFlowSpeed ?? (mode === 'realistic' ? 310 : 60);

  const deltaP = spaceA.pressureBar - spaceB.pressureBar;
  const maxP = Math.max(spaceA.pressureBar, spaceB.pressureBar, 1e-6);
  const minP = Math.max(0, Math.min(spaceA.pressureBar, spaceB.pressureBar));
  const ratio = minP / maxP;
  const isOverpressurized = Math.abs(deltaP) > 0.005 || maxP > P_BASE_BAR + 0.02;

  // Lightweight thermal convection speed (2.0-4.0 m/s for 100°C vs 20°C = 80 K diff)
  const tempDiff = Math.abs(spaceA.temperatureK - spaceB.temperatureK);
  const convectionSpeed = openingAreaM2 > 0 ? Math.min(6.0, tempDiff * 0.035) : 0;

  if (openingAreaM2 <= 0 || safeDt <= 0) {
    return {
      flowVelocity: 0,
      massFlowRate: 0,
      deltaP,
      ratio,
      rho: spaceA.densityKgM3,
      convectionSpeed: 0,
      choked: false,
      isOverpressurized,
    };
  }

  const aToB = deltaP >= 0;
  const src = aToB ? spaceA : spaceB;
  const dst = aToB ? spaceB : spaceA;
  const rho = Math.max(0.05, src.densityKgM3);

  const deltaPPa = Math.abs(deltaP) * BAR_TO_PA;
  const localSoundSpeed = Math.sqrt(1.4 * 287.05 * src.temperatureK);
  const speedCap = Math.min(maxSpeed, localSoundSpeed);
  let speed = deltaPPa > 1e-3 ? cd * Math.sqrt((2 * deltaPPa) / rho) : 0;
  const choked = speed >= speedCap || (ratio < 0.528 && deltaPPa > 1000);
  if (speed > speedCap) speed = speedCap;

  const massFlowRate = rho * openingAreaM2 * speed; // kg/s
  const molesWanted = (massFlowRate * safeDt) / MOLAR_MASS_AIR;

  // Implicit-style anti-overshoot clamp: compute exact moles dn to equalize P_src == P_dst
  const kSrc = src.temperatureK / src.volume;
  const kDst = dst.temperatureK / dst.volume;
  const maxEqualizeMoles = Math.max(
    0,
    (src.moles * kSrc - dst.moles * kDst) / Math.max(1e-9, kSrc + kDst)
  );

  const dn = Math.min(molesWanted, maxEqualizeMoles * 0.75, src.moles * 0.5);

  if (dn > 1e-9) {
    src.moles -= dn;
    const prevDstMoles = dst.moles;
    dst.moles += dn;
    // Mass-weighted temperature mixing
    dst.temperatureK = (prevDstMoles * dst.temperatureK + dn * src.temperatureK) / dst.moles;
  }

  // Lightweight convective mixing even when deltaP is small
  if (tempDiff > 0.25) {
    const convMoles = Math.min(
      src.moles * 0.1,
      dst.moles * 0.1,
      convectionSpeed * openingAreaM2 * safeDt * 0.5
    );
    if (convMoles > 1e-9) {
      const tA = spaceA.temperatureK;
      const tB = spaceB.temperatureK;
      spaceA.temperatureK = ((spaceA.moles - convMoles) * tA + convMoles * tB) / spaceA.moles;
      spaceB.temperatureK = ((spaceB.moles - convMoles) * tB + convMoles * tA) / spaceB.moles;
    }
  }

  updateGasState(spaceA);
  updateGasState(spaceB);

  return {
    flowVelocity: aToB ? speed : -speed,
    massFlowRate,
    deltaP,
    ratio,
    rho,
    convectionSpeed,
    choked,
    isOverpressurized,
  };
}

const CV_AIR_J_MOL_K = 20.8;

export interface FireRoomOptions {
  flameTempK?: number;
  ambientTempK?: number;
  wallConductanceWPerK?: number;
  wallRValue?: number;
  ambientCoolingWPerK?: number;
  airCoolingDamping?: number;
  oxygenFactor?: number;
}

export interface FireRoomResult {
  pressureBar: number;
  temperatureK: number;
  isOverpressurized: boolean;
  netHeatW: number;
  heatLossW: number;
  equilibriumTempK: number;
}

/**
 * Models fire-induced thermal expansion, combustion exhaust gas generation, and
 * wall/ambient heat losses inside a GasSpace so rooms reach thermal equilibrium
 * strictly below flame temperature.
 */
export function stepFireInGasSpace(
  space: GasSpace,
  heatRateW: number,
  dt: number,
  exhaustMolesPerS = 0,
  options: FireRoomOptions = {}
): FireRoomResult {
  updateGasState(space);
  const safeDt = Math.max(0, Math.min(0.1, Number.isFinite(dt) ? dt : 0));

  const flameTempK = Math.max(400, options.flameTempK ?? 900); // ~627°C flame
  const ambientTempK = Math.max(200, options.ambientTempK ?? T_BASE_K);
  const damping = Math.max(0.1, options.airCoolingDamping ?? DEFAULT_AIR_COOLING_DAMPING);
  const oxygenFactor = Math.max(0, Math.min(1, options.oxygenFactor ?? 1.0));

  const wallCond =
    options.wallConductanceWPerK ??
    (options.wallRValue !== undefined ? 140 / (1.5 + Math.max(0.1, options.wallRValue)) : 45);
  const ambientCoolWPerK = Math.max(0, options.ambientCoolingWPerK ?? 18);
  const totalLossG = Math.max(1e-3, wallCond + ambientCoolWPerK / damping);

  const baseHeatW = Math.max(0, Number.isFinite(heatRateW) ? heatRateW : 0) * oxygenFactor;
  const span = Math.max(50, flameTempK - ambientTempK);
  const equilibriumTempK = ambientTempK + (baseHeatW * span) / (baseHeatW + totalLossG * span);

  const tempFactor = Math.max(0, Math.min(1, (flameTempK - space.temperatureK) / span));
  const effectiveHeatInW = baseHeatW * tempFactor;
  const heatLossW = totalLossG * (space.temperatureK - ambientTempK);
  const netHeatW = effectiveHeatInW - heatLossW;

  if (safeDt <= 0) {
    return {
      pressureBar: space.pressureBar,
      temperatureK: space.temperatureK,
      isOverpressurized: space.pressureBar > P_BASE_BAR + 0.02,
      netHeatW,
      heatLossW,
      equilibriumTempK,
    };
  }

  const exhaustMoles = Math.max(0, Number.isFinite(exhaustMolesPerS) ? exhaustMolesPerS : 0) * safeDt;
  if (exhaustMoles > 0) {
    space.moles += exhaustMoles;
  }

  const heatCapJK = Math.max(20, space.moles * CV_AIR_J_MOL_K);
  const rawDT = (netHeatW * safeDt) / heatCapJK;
  const clampedDT = Math.max(-25, Math.min(25, rawDT));

  // Prevent overshoot past equilibriumTempK when heating
  let nextTempK = space.temperatureK + clampedDT;
  if (netHeatW > 0 && space.temperatureK <= equilibriumTempK && nextTempK > equilibriumTempK) {
    nextTempK = equilibriumTempK;
  }
  space.temperatureK = Math.max(150, Math.min(flameTempK - 1, nextTempK));

  updateGasState(space);
  return {
    pressureBar: space.pressureBar,
    temperatureK: space.temperatureK,
    isOverpressurized: space.pressureBar > P_BASE_BAR + 0.02,
    netHeatW,
    heatLossW,
    equilibriumTempK,
  };
}

/**
 * Pure 2D buoyancy & thermal mixing step matching the fixed solver in fields.ts.
 * Uses symmetric pair-wise convex-combination exchange so buoyant rise/mixing
 * never double-subtracts heat, never undershoots below min(tA, tB), and conserves total heat.
 */
export function step2DBuoyancyGrid(
  tempGrid: Float32Array,
  nextGrid: Float32Array,
  sealedMask: Uint8Array,
  w: number,
  h: number,
  ambientC: number = 20,
): void {
  for (let i = 0; i < w * h; i++) {
    let t = tempGrid[i];
    if (!Number.isFinite(t)) t = ambientC;
    if (t < -272.15) t = -272.15;
    nextGrid[i] = t;
  }

  // Vertical buoyant exchange (hotter air below rises into cooler air above)
  for (let y = 0; y < h - 1; y++) {
    for (let x = 0; x < w; x++) {
      const aboveIdx = y * w + x;
      const belowIdx = (y + 1) * w + x;
      if (sealedMask[aboveIdx] || sealedMask[belowIdx]) continue;

      const tAbove = nextGrid[aboveIdx];
      const tBelow = nextGrid[belowIdx];
      if (tBelow > tAbove) {
        const frac = Math.min(0.45, Math.max(0.02, (tBelow - tAbove) * 0.008));
        const delta = (tBelow - tAbove) * frac;
        nextGrid[aboveIdx] = tAbove + delta;
        nextGrid[belowIdx] = tBelow - delta;
      }
    }
  }

  // Horizontal diffusive mixing between adjacent open cells
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w - 1; x++) {
      const leftIdx = y * w + x;
      const rightIdx = leftIdx + 1;
      if (sealedMask[leftIdx] || sealedMask[rightIdx]) continue;

      const tLeft = nextGrid[leftIdx];
      const tRight = nextGrid[rightIdx];
      const delta = (tRight - tLeft) * 0.08;
      nextGrid[leftIdx] = tLeft + delta;
      nextGrid[rightIdx] = tRight - delta;
    }
  }

  for (let i = 0; i < w * h; i++) {
    let t = nextGrid[i];
    if (!Number.isFinite(t)) t = ambientC;
    if (t < -272.15) t = -272.15;
    tempGrid[i] = t;
  }
}
