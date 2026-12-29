import { ClimateSystem } from '../game/climate';
import {
  AIR_STEAM_THRESHOLD_TEMP_C,
  canAirConvertToSteam,
  DEFAULT_AIR_COOLING_DAMPING,
  KELVIN_OFFSET,
  P_BASE_BAR,
  PhysicsMode,
  RHO_BASE,
  T_BASE_K,
} from './gasPhysics';
import { MACHINE_DEFS, MachineTile, MachineType, TILE_SIZE, TILES_H, TILES_W } from './machines';
import { Material, MaterialState, MATERIALS } from './materials';
import { ICE_MELT_TEMP_C, WATER_FREEZE_TEMP_C } from './waterBoiling';
import { ELECTROLYSIS_POWER_W, ROCK_CRUSHER_POWER_W } from './goldRefining';

export { DEFAULT_AIR_COOLING_DAMPING };
export const DEFAULT_BURN_HEAT_MULTIPLIER = 0.5;

export class AirFields {
  /** Relative air pressure in kPa (-50 to +5000, 0 = 1.0 bar ambient) */
  pressureGrid: Float32Array;
  pressureNext: Float32Array;
  /** Relative gas moles (n / n_base, 1.0 = normal 1 bar @ 20°C) */
  molesGrid: Float32Array;
  /** Air density in kg/m³ (1.2 at 1 bar, 20°C) */
  densityGrid: Float32Array;
  /** Air temperature in °C (-40 to +600) */
  airTempGrid: Float32Array;
  airTempNext: Float32Array;
  /** Solid/liquid cell tile temperature in °C (-40 to +600) */
  cellTempGrid: Float32Array;
  /** Airflow velocity vectors */
  airVelX: Float32Array;
  airVelY: Float32Array;
  /** Structural stress counter for overpressure rupture warnings */
  stressGrid: Uint8Array;
  /** Cached air-blocking mask per 4x4 tile (1 = sealed/blocked, 0 = open) */
  sealedMask: Uint8Array;
  /** Sky-exposed outdoor air mask (1 = open to sky above, 0 = roofed/enclosed/subterranean) */
  outdoorMask: Uint8Array;
  /** Active latent phase-change cooling/heating power in Watts per tile */
  phaseChangePowerGrid: Float32Array;

  physicsMode: PhysicsMode = 'arcade';
  airCoolingDamping = DEFAULT_AIR_COOLING_DAMPING;
  /** Multiplier applied to fire/combustion heat and exhaust output (0.8 = 80%) */
  burnHeatMultiplier = DEFAULT_BURN_HEAT_MULTIPLIER;
  /** Ambient heat-sink relaxation rate for sky-exposed outdoor air (distinct from indoor airCoolingDamping) */
  ambientSinkRate = 0.055;
  /** Upward buoyant plume velocity gain for hot air */
  plumeBuoyancyGain = 0.09;
  /** Natural height/travel-based cooling rate per 20Hz-equivalent tick for rising hot air */
  plumeCoolingPerTick = 0.028;
  /** Maximum thermal-expansion pressure delta (kPa) per tick to prevent low-roof blowouts */
  maxThermalPressureDeltaKpa = 2.5;
  /** Maximum horizontal ceiling-skimming velocity when hot air is blocked by a roof */
  maxCeilingSkimVx = 0.75;
  /** Minimum open-air temperature (°C) required for air itself to convert/spawn steam (200 °C / 473.15 K) */
  airSteamThresholdTempC = AIR_STEAM_THRESHOLD_TEMP_C;
  maxActivePressure = 0;
  leakDetected = false;
  gridSupplyW = 0;
  gridDemandW = 0;
  gridVoltageRatio = 1.0;

  canAirFormSteam(tx: number, ty: number): boolean {
    return canAirConvertToSteam(this.getAirTemp(tx, ty) + KELVIN_OFFSET);
  }

  constructor() {
    const len = TILES_W * TILES_H;
    this.pressureGrid = new Float32Array(len);
    this.pressureNext = new Float32Array(len);
    this.molesGrid = new Float32Array(len);
    this.densityGrid = new Float32Array(len);
    this.airTempGrid = new Float32Array(len);
    this.airTempNext = new Float32Array(len);
    this.cellTempGrid = new Float32Array(len);
    this.airVelX = new Float32Array(len);
    this.airVelY = new Float32Array(len);
    this.stressGrid = new Uint8Array(len);
    this.sealedMask = new Uint8Array(len);
    this.outdoorMask = new Uint8Array(len);
    this.phaseChangePowerGrid = new Float32Array(len);
    this.reset();
  }

  reset(ambient = 15): void {
    this.pressureGrid.fill(0);
    this.pressureNext.fill(0);
    this.molesGrid.fill(1.0);
    this.densityGrid.fill(RHO_BASE);
    this.airTempGrid.fill(ambient);
    this.airTempNext.fill(ambient);
    this.cellTempGrid.fill(ambient);
    this.airVelX.fill(0);
    this.airVelY.fill(0);
    this.stressGrid.fill(0);
    this.sealedMask.fill(0);
    this.phaseChangePowerGrid.fill(0);
    this.maxActivePressure = 0;
    this.leakDetected = false;
  }

  getDensity(tx: number, ty: number): number {
    if (tx < 0 || tx >= TILES_W || ty < 0 || ty >= TILES_H) return RHO_BASE;
    return this.densityGrid[ty * TILES_W + tx];
  }

  getPressure(tx: number, ty: number): number {
    if (tx < 0 || tx >= TILES_W || ty < 0 || ty >= TILES_H) return 0;
    return this.pressureGrid[ty * TILES_W + tx];
  }

  getPhaseChangePowerW(tx: number, ty: number): number {
    if (tx < 0 || tx >= TILES_W || ty < 0 || ty >= TILES_H) return 0;
    return this.phaseChangePowerGrid[ty * TILES_W + tx];
  }

  getAirTemp(tx: number, ty: number): number {
    if (tx < 0 || tx >= TILES_W || ty < 0 || ty >= TILES_H) return 15;
    return this.airTempGrid[ty * TILES_W + tx];
  }

  getCellTemp(tx: number, ty: number): number {
    if (tx < 0 || tx >= TILES_W || ty < 0 || ty >= TILES_H) return 15;
    return this.cellTempGrid[ty * TILES_W + tx];
  }

  getTileUValue(
    tx: number,
    ty: number,
    machines: MachineTile[],
    cells: Uint8Array,
    gridW: number
  ): number | null {
    if (tx < 0 || tx >= TILES_W || ty < 0 || ty >= TILES_H) return null;
    const ti = ty * TILES_W + tx;
    const m = machines[ti];
    const mDef = MACHINE_DEFS[m.type];
    if (mDef.uValue !== undefined) return mDef.uValue;
    if (!this.sealedMask[ti]) return null;
    const centerMat = cells[(ty * TILE_SIZE + 1) * gridW + (tx * TILE_SIZE + 1)] as Material;
    return Math.max(0.1, MATERIALS[centerMat].conductivity * 5.5);
  }

  /** Computes horizontal series effective U-value across consecutive sealed wall tiles */
  getEffectiveBarrierU(
    tx: number,
    ty: number,
    machines: MachineTile[],
    cells: Uint8Array,
    gridW: number
  ): number | null {
    const uCenter = this.getTileUValue(tx, ty, machines, cells, gridW);
    if (uCenter === null || uCenter <= 0) return null;
    let rTotal = 1 / uCenter;
    for (const dir of [-1, 1]) {
      for (let step = 1; step <= 6; step++) {
        const nx = tx + dir * step;
        if (nx < 0 || nx >= TILES_W || !this.sealedMask[ty * TILES_W + nx]) break;
        const nu = this.getTileUValue(nx, ty, machines, cells, gridW);
        if (nu && nu > 0) rTotal += 1 / nu;
      }
    }
    return rTotal > 0 ? 1 / rTotal : null;
  }

  addAirHeat(tx: number, ty: number, deltaTemp: number, deltaPressure = 0): void {
    if (tx < 0 || tx >= TILES_W || ty < 0 || ty >= TILES_H) return;
    const i = ty * TILES_W + tx;
    this.airTempGrid[i] = Math.max(-45, Math.min(600, this.airTempGrid[i] + deltaTemp));
    this.pressureGrid[i] = Math.max(-50, Math.min(5000, this.pressureGrid[i] + deltaPressure));
  }

  /**
   * Solve air pressure relaxation, airflow velocities, advection, and hot-air -> water heat transfer
   * within the active region [txMin..txMax] x [tyMin..tyMax].
   */
  stepWindow(
    txMin: number,
    tyMin: number,
    txMax: number,
    tyMax: number,
    cells: Uint8Array,
    machines: MachineTile[],
    gridW: number,
    climate: ClimateSystem,
    onLeak?: (tx: number, ty: number) => void,
    onRupture?: (tx: number, ty: number) => void,
    runSecondary = true,
    dt = 1 / 20,
    onWakeTile?: (tx: number, ty: number) => void,
    isMachineConnectedToSink?: (tx: number, ty: number) => boolean
  ): void {
    const x0 = Math.max(1, txMin);
    const x1 = Math.min(TILES_W - 2, txMax);
    const y0 = Math.max(1, tyMin);
    const y1 = Math.min(TILES_H - 2, tyMax);
    const ambient = climate.ambientTemp;
    const safeDt = Number.isFinite(dt) && dt > 0 ? Math.min(0.25, dt) : 1 / 20;
    const dtScale = Math.max(0.25, Math.min(2.0, safeDt * 20));

    this.maxActivePressure = 0;
    this.leakDetected = false;
    let stepSupplyW = 0;
    let stepDemandW = 0;
    const windSpeedMs = Math.abs(climate.wind) * 8.0 + 3.5;

    // 1. Update sealedMask & thermal/power sources/sinks in active window
    for (let ty = y0 - 1; ty <= y1 + 1; ty++) {
      const py0 = ty * TILE_SIZE;
      for (let tx = x0 - 1; tx <= x1 + 1; tx++) {
        const ti = ty * TILES_W + tx;
        const m = machines[ti];
        const mDef = MACHINE_DEFS[m.type];

        let blocked = false;
        let solidPixels = 0;
        let waterPixels = 0;
        let steamPixels = 0;
        let firePixels = 0;
        const px0 = tx * TILE_SIZE;
        for (let dy = 0; dy < TILE_SIZE; dy++) {
          const row = (py0 + dy) * gridW + px0;
          for (let dx = 0; dx < TILE_SIZE; dx++) {
            const mat = cells[row + dx] as Material;
            const st = MATERIALS[mat].state;
            if (st === MaterialState.STATIC || st === MaterialState.POWDER) solidPixels++;
            else if (mat === Material.WATER) waterPixels++;
            else if (mat === Material.STEAM) steamPixels++;
            else if (mat === Material.FIRE || mat === Material.BURNING_COAL || mat === Material.BURNING_WOOD) firePixels++;
          }
        }

        if (m.type === MachineType.AIRLOCK) {
          blocked = m.airlockClosed;
        } else if (m.type === MachineType.ONE_WAY_VALVE) {
          blocked = m.valveOpen === false;
        } else if (
          m.type === MachineType.DUCT ||
          m.type === MachineType.VALVE ||
          m.type === MachineType.NOZZLE ||
          m.type === MachineType.BLOWER ||
          m.type === MachineType.WIND_TURBINE ||
          m.type === MachineType.ELECTRIC_HEATER ||
          m.type === MachineType.STEAM_TURBINE ||
          m.type === MachineType.PURIFICATION_PYLON ||
          m.type === MachineType.AIR_CANNON ||
          m.type === MachineType.LASER_TURRET ||
          m.type === MachineType.HAND_CRANK ||
          m.type === MachineType.WATERWHEEL ||
          m.type === MachineType.RESEARCH_SINK ||
          m.type === MachineType.COPPER_WIRE ||
          m.type === MachineType.INSULATED_TANK ||
          m.type === MachineType.SLUICE_BOX
        ) {
          blocked = false; // Hollow/flow-through air machines & insulated vessels
        } else if (m.type !== MachineType.NONE && mDef.solidToSand) {
          blocked = true;
        } else if (solidPixels >= 8 || waterPixels >= 12) {
          blocked = true; // Dense walls or liquid plugs seal air
        }

        this.sealedMask[ti] = blocked ? 1 : 0;

        // Fire-induced thermal expansion + combustion gas pressure rise (rate-limited equilibrium)
        if (firePixels > 0 && !blocked) {
          const prevT = this.airTempGrid[ti];
          const maxFireAirTemp = 260;
          const tempHeadroom = Math.max(0, (maxFireAirTemp - prevT) / maxFireAirTemp);
          const safeMult = Number.isFinite(this.burnHeatMultiplier) ? Math.max(0, this.burnHeatMultiplier) : DEFAULT_BURN_HEAT_MULTIPLIER;
          const dT = Math.min(8, firePixels * 1.4 * tempHeadroom) * safeMult;
          const nextT = Math.min(maxFireAirTemp, prevT + dT);
          this.airTempGrid[ti] = nextT;
          this.cellTempGrid[ti] = Math.min(300, this.cellTempGrid[ti] + dT * 0.4);
          const expansionKPa = (100 * dT) / T_BASE_K;
          const exhaustKPa = firePixels * 0.16 * safeMult;
          this.pressureGrid[ti] = Math.min(5000, this.pressureGrid[ti] + expansionKPa + exhaustKPa);
        }

        // Apply active machine pressure/heat/power injections
        if (m.type === MachineType.BLOWER) {
          stepDemandW += 600;
          const rot = m.rotation ?? (m.dir < 0 ? 2 : 0);
          const fdx = rot === 0 ? 1 : rot === 2 ? -1 : 0;
          const fdy = rot === 1 ? 1 : rot === 3 ? -1 : 0;
          const outX = tx + fdx;
          const outY = ty + fdy;
          if (outX >= 0 && outX < TILES_W && outY >= 0 && outY < TILES_H) {
            const outIdx = outY * TILES_W + outX;
            const backP = this.pressureGrid[outIdx] ?? 0;
            const gain = Math.max(0.8, 6.5 - backP * 0.0012);
            if (!this.sealedMask[outIdx]) {
              this.pressureGrid[outIdx] = Math.min(5000, this.pressureGrid[outIdx] + gain);
              this.airVelX[ti] = fdx * 2.6;
              this.airVelY[ti] = fdy * 2.6;
            }
          }
          // Block reverse pressure bleed through the blower housing
          this.sealedMask[ti] = 1;
        } else if (m.type === MachineType.BURNER) {
          const prevT = this.airTempGrid[ti];
          const nextT = Math.min(480, prevT + (420 - prevT) * 0.18);
          const dT = Math.max(0, nextT - prevT);
          this.airTempGrid[ti] = nextT;
          this.cellTempGrid[ti] = Math.min(480, this.cellTempGrid[ti] + (420 - this.cellTempGrid[ti]) * 0.15);
          const upIdx = (ty - 1) * TILES_W + tx;
          if (ty > 1 && !this.sealedMask[upIdx]) {
            this.pressureGrid[upIdx] = Math.min(5000, this.pressureGrid[upIdx] + 0.8 + (100 * dT) / T_BASE_K);
          }
        } else if (m.type === MachineType.WIND_TURBINE) {
          const rho = Math.max(0.2, this.densityGrid[ti]);
          if (windSpeedMs >= 3.0 && windSpeedMs <= 25.0) {
            const effV = Math.min(windSpeedMs, 12.0);
            stepSupplyW += Math.min(8000, 0.5 * rho * 12 * 0.38 * effV * effV * effV * 0.9);
          }
        } else if (m.type === MachineType.STEAM_TURBINE) {
          const pDiff = Math.max(0, this.pressureGrid[ti]);
          const flowBoost = steamPixels * 320 + pDiff * 180;
          if (flowBoost > 20) {
            stepSupplyW += Math.min(12000, flowBoost * 0.85);
            this.pressureGrid[ti] *= 0.9; // Extract work from pressure differential
          }
        } else if (m.type === MachineType.HAND_CRANK) {
          const crankHold = Number.isFinite(m.crankedTick) ? Math.max(0, m.crankedTick!) : 0;
          const activelyCranked = crankHold > 0;
          m.crankedTick = Math.max(0, crankHold - 1);
          let spin = Number.isFinite(m.spinRate) ? Math.max(0, m.spinRate!) : 0;
          spin = activelyCranked ? Math.min(1, spin + 0.12) : Math.max(0, spin - 0.04);
          if (spin < 1e-4) spin = 0;
          const rawOutW = 450 * spin;
          const connected = isMachineConnectedToSink ? Boolean(isMachineConnectedToSink(tx, ty)) : false;
          const deliveredW = connected && Number.isFinite(rawOutW) ? Math.max(0, rawOutW) : 0;
          m.spinRate = spin;
          m.gridConnected = connected;
          m.outputW = deliveredW;
          stepSupplyW += deliveredW;
        } else if (m.type === MachineType.WATERWHEEL) {
          if (m.anchorDx === 0 && m.anchorDy === 0) {
            let flux = 0;
            // Sample 2x2 wheel footprint + 1 tile intake above for falling rain/water
            for (let dy = -1; dy <= 1; dy++) {
              for (let dx = 0; dx <= 1; dx++) {
                const sx = tx + dx;
                const sy = ty + dy;
                if (sx < 0 || sx >= TILES_W || sy < 0 || sy >= TILES_H) continue;
                const px0 = sx * TILE_SIZE;
                const py0 = sy * TILE_SIZE;
                for (let py = py0; py < py0 + TILE_SIZE; py++) {
                  const rowOff = py * gridW;
                  for (let px = px0; px < px0 + TILE_SIZE; px++) {
                    if (cells[rowOff + px] === Material.WATER) flux++;
                  }
                }
              }
            }
            const targetSpin = Math.min(1, flux / 12);
            let spin = Number.isFinite(m.spinRate) ? Math.max(0, m.spinRate!) : 0;
            const alpha = targetSpin > spin ? 0.14 : 0.05;
            spin = spin + (targetSpin - spin) * alpha;
            if (spin < 1e-4 && targetSpin === 0) spin = 0;
            spin = Math.max(0, Math.min(1, spin));
            const outW = Math.min(2400, 2400 * spin);
            m.waterFlux = flux;
            m.spinRate = spin;
            m.outputW = outW;
            stepSupplyW += outW;
          }
        } else if (m.type === MachineType.ELECTRIC_HEATER) {
          stepDemandW += 2000;
          const vRatio = this.gridVoltageRatio;
          if (vRatio > 0.05) {
            const targetT = 180 * vRatio;
            this.airTempGrid[ti] = Math.min(350, this.airTempGrid[ti] + Math.max(0, targetT - this.airTempGrid[ti]) * 0.22);
            this.cellTempGrid[ti] = Math.min(350, this.cellTempGrid[ti] + Math.max(0, targetT - this.cellTempGrid[ti]) * 0.22);
          }
        } else if (m.type === MachineType.ROCK_CRUSHER && m.anchorDx === 0 && m.anchorDy === 0) {
          stepDemandW += ROCK_CRUSHER_POWER_W;
        } else if (m.type === MachineType.ELECTROLYSIS_CELL && m.anchorDx === 0 && m.anchorDy === 0) {
          stepDemandW += ELECTROLYSIS_POWER_W;
        }

      }
    }

    // 1B. Identify sky-exposed outdoor air vs roofed/enclosed indoor rooms
    for (let tx = x0 - 1; tx <= x1 + 1; tx++) {
      let exposed = true;
      for (let ty = 0; ty <= y1 + 1; ty++) {
        const ti = ty * TILES_W + tx;
        let isSealed = this.sealedMask[ti] === 1;
        if (!isSealed && ty < y0 - 1) {
          const m = machines[ti];
          if (m.type !== MachineType.NONE && MACHINE_DEFS[m.type].solidToSand) {
            isSealed = true;
          } else {
            const cMat = cells[(ty * TILE_SIZE + 1) * gridW + (tx * TILE_SIZE + 1)] as Material;
            const cSt = MATERIALS[cMat].state;
            if (cSt === MaterialState.STATIC || cSt === MaterialState.POWDER) isSealed = true;
          }
          if (isSealed) this.sealedMask[ti] = 1;
        }
        if (isSealed) {
          exposed = false;
          this.outdoorMask[ti] = 0;
        } else {
          this.outdoorMask[ti] = exposed ? 1 : 0;
          // Sky / open outdoor boundary gently equalizes to 0 kPa & ambient temp
          if (ty < 35 && exposed && machines[ti].type === MachineType.NONE) {
            this.pressureGrid[ti] *= 0.72;
            this.airTempGrid[ti] += (ambient - this.airTempGrid[ti]) * Math.min(0.35, this.ambientSinkRate * 2.2);
          }
        }
      }
    }

    this.gridSupplyW = stepSupplyW;
    this.gridDemandW = stepDemandW;
    if (stepDemandW <= 1) {
      this.gridVoltageRatio = 1.0;
    } else if (stepSupplyW <= 0) {
      this.gridVoltageRatio = 0;
    } else {
      this.gridVoltageRatio = Math.max(0, Math.min(1, stepSupplyW / stepDemandW));
    }

    if (!runSecondary) return;

    // 2. Iterative Pressure Relaxation (6 Jacobi iterations)
    for (let iter = 0; iter < 6; iter++) {
      for (let ty = y0; ty <= y1; ty++) {
        for (let tx = x0; tx <= x1; tx++) {
          const ti = ty * TILES_W + tx;
          if (this.sealedMask[ti]) {
            this.pressureNext[ti] = 0;
            continue;
          }

          const pCenter = this.pressureGrid[ti];
          const m = machines[ti];

          const iR = ti + 1;
          const iL = ti - 1;
          const iD = ti + TILES_W;
          const iU = ti - TILES_W;

          const pR = this.sealedMask[iR] ? 0 : this.pressureGrid[iR];
          const pL = this.sealedMask[iL] ? 0 : this.pressureGrid[iL];
          const pD = this.sealedMask[iD] ? 0 : this.pressureGrid[iD];
          const pU = this.sealedMask[iU] ? 0 : this.pressureGrid[iU];

          // Skip completely idle zero-pressure regions
          if (pCenter === 0 && pR === 0 && pL === 0 && pD === 0 && pU === 0) {
            this.pressureNext[ti] = 0;
            continue;
          }

          let sumP = 0;
          let openCount = 0;
          const isValve = m.type === MachineType.VALVE;
          const isOneWay = m.type === MachineType.ONE_WAY_VALVE;
          const isDuct = m.type === MachineType.DUCT;

          if (isOneWay) {
            if (m.valveOpen === false) {
              this.pressureNext[ti] = pCenter;
              continue;
            }
            const rot = m.rotation ?? (m.dir < 0 ? 2 : 0);
            const fdx = rot === 0 ? 1 : rot === 2 ? -1 : 0;
            const fdy = rot === 1 ? 1 : rot === 3 ? -1 : 0;
            const inIdx = (ty - fdy) * TILES_W + (tx - fdx);
            const outIdx = (ty + fdy) * TILES_W + (tx + fdx);
            const pIn = this.pressureGrid[inIdx];
            const pOut = this.pressureGrid[outIdx];
            // Intake side: accept forward pressure (pIn >= pCenter), block reverse bleed (pCenter > pIn)
            if (!this.sealedMask[inIdx] && pIn >= pCenter) {
              sumP += pIn;
              openCount++;
            }
            // Output side: allow forward discharge (pCenter >= pOut), block reverse back-pressure (pOut > pCenter)
            if (!this.sealedMask[outIdx] && pCenter >= pOut) {
              sumP += pOut;
              openCount++;
            }
          } else {
            // Right (+1, 0)
            if (!this.sealedMask[iR]) {
              if (!isValve || !((1 === m.dir && pCenter < 18) || (1 === -m.dir && pR < pCenter))) {
                sumP += pR;
                openCount++;
              }
            }
            // Left (-1, 0)
            if (!this.sealedMask[iL]) {
              if (!isValve || !((-1 === m.dir && pCenter < 18) || (-1 === -m.dir && pL < pCenter))) {
                sumP += pL;
                openCount++;
              }
            }
            // Down (0, +1)
            if (!this.sealedMask[iD]) {
              if (!isDuct || machines[iD].type !== MachineType.NONE) {
                sumP += pD;
                openCount++;
              }
            }
            // Up (0, -1)
            if (!this.sealedMask[iU]) {
              if (!isDuct || machines[iU].type !== MachineType.NONE) {
                sumP += pU;
                openCount++;
              }
            }
          }

          if (openCount > 0) {
            const avg = sumP / openCount;
            this.pressureNext[ti] = pCenter + (avg - pCenter) * 0.65;
          } else {
            this.pressureNext[ti] = pCenter;
          }
        }
      }

      for (let ty = y0; ty <= y1; ty++) {
        for (let tx = x0; tx <= x1; tx++) {
          const ti = ty * TILES_W + tx;
          this.pressureGrid[ti] = this.pressureNext[ti];
        }
      }
    }

    // 3A. Compute airflow velocities (-∇P + buoyancy), structural stress, & solid conduction
    for (let ty = y0; ty <= y1; ty++) {
      for (let tx = x0; tx <= x1; tx++) {
        const ti = ty * TILES_W + tx;
        const pC = this.pressureGrid[ti];

        if (Math.abs(pC) > this.maxActivePressure) {
          this.maxActivePressure = Math.abs(pC);
        }

        if (this.sealedMask[ti]) {
          const m = machines[ti];
          const maxSafeP =
            m.type === MachineType.STEEL_BLOCK
              ? 5000
              : m.type === MachineType.COPPER_BLOCK
                ? 1500
                : m.type === MachineType.SEAL_WALL
                  ? 210
                  : 125;
          const adjMaxP = Math.max(
            this.pressureGrid[ti - 1],
            this.pressureGrid[ti + 1],
            this.pressureGrid[ti - TILES_W],
            this.pressureGrid[ti + TILES_W]
          );
          if (adjMaxP > maxSafeP) {
            this.stressGrid[ti] = Math.min(255, this.stressGrid[ti] + 3);
            if (this.stressGrid[ti] >= 180) {
              this.stressGrid[ti] = 0;
              onRupture?.(tx, ty);
            }
          } else if (this.stressGrid[ti] > 0) {
            this.stressGrid[ti]--;
          }
          this.airVelX[ti] = 0;
          this.airVelY[ti] = 0;

          // Solid conduction driven by U-values & specific heat capacity
          const centerMat = cells[(ty * TILE_SIZE + 1) * gridW + (tx * TILE_SIZE + 1)] as Material;
          const matDef = MATERIALS[centerMat];
          const uSelf =
            m.type === MachineType.COPPER_BLOCK
              ? 5.84
              : m.type === MachineType.STEEL_BLOCK
                ? 5.56
                : m.type === MachineType.SEAL_WALL
                  ? 2.15
                  : m.type === MachineType.INSULATION_BLOCK
                    ? 0.2
                    : m.type === MachineType.SUPER_INSULATION_BLOCK
                      ? 0.05
                      : Math.max(0.1, matDef.conductivity * 5.5);
          const cp =
            m.type === MachineType.STEEL_BLOCK
              ? 3.925
              : m.type === MachineType.COPPER_BLOCK
                ? 3.438
                : m.type === MachineType.SEAL_WALL
                  ? 2.11
                  : m.type === MachineType.INSULATION_BLOCK || m.type === MachineType.SUPER_INSULATION_BLOCK
                    ? 1.0
                    : Math.max(0.25, matDef.specificHeat);

          let cT = this.cellTempGrid[ti];
          let sumFlux = 0;
          for (const ni of [ti - 1, ti + 1, ti - TILES_W, ti + TILES_W]) {
            const isSolidN = this.sealedMask[ni] === 1;
            const nTemp = isSolidN ? this.cellTempGrid[ni] : this.airTempGrid[ni];
            let effU = uSelf;
            if (isSolidN) {
              const nm = machines[ni];
              const nty = (ni / TILES_W) | 0;
              const ntx = ni % TILES_W;
              const nMat = cells[(nty * TILE_SIZE + 1) * gridW + (ntx * TILE_SIZE + 1)] as Material;
              const uN =
                nm.type === MachineType.COPPER_BLOCK
                  ? 5.84
                  : nm.type === MachineType.STEEL_BLOCK
                    ? 5.56
                    : nm.type === MachineType.SEAL_WALL
                      ? 2.15
                      : nm.type === MachineType.INSULATION_BLOCK
                        ? 0.2
                        : nm.type === MachineType.SUPER_INSULATION_BLOCK
                          ? 0.05
                          : Math.max(0.1, MATERIALS[nMat].conductivity * 5.5);
              effU = 1 / (1 / uSelf + 1 / uN);
            }
            const cond = Math.min(0.45, effU * 0.14);
            sumFlux += (nTemp - cT) * cond;
          }
          const maxDT = Math.max(-15, Math.min(15, (sumFlux * 0.12) / cp));
          cT = Math.max(-45, Math.min(600, cT + maxDT));
          this.airTempNext[ti] = cT;
          if (cT > ICE_MELT_TEMP_C && cells[(ty * TILE_SIZE + 1) * gridW + (tx * TILE_SIZE + 1)] === Material.ICE) {
            onWakeTile?.(tx, ty);
          }
          continue;
        }

        const pL = this.sealedMask[ti - 1] ? pC : this.pressureGrid[ti - 1];
        const pR = this.sealedMask[ti + 1] ? pC : this.pressureGrid[ti + 1];
        const pU = this.sealedMask[ti - TILES_W] ? pC : this.pressureGrid[ti - TILES_W];
        const pD = this.sealedMask[ti + TILES_W] ? pC : this.pressureGrid[ti + TILES_W];

        let vx = (pL - pR) * 0.38;
        let vy = (pU - pD) * 0.38;

        // Thermal buoyancy: hot air under cold air rises in a tight vertical plume!
        const tCur = this.airTempGrid[ti];
        const roofBlocked = this.sealedMask[ti - TILES_W] === 1;
        const tAbove = !roofBlocked ? this.airTempGrid[ti - TILES_W] : tCur;
        const tBelow = !this.sealedMask[ti + TILES_W] ? this.airTempGrid[ti + TILES_W] : tCur;
        if (!roofBlocked && tCur > tAbove + 0.5) {
          vy -= Math.min(5.2, (tCur - tAbove) * (this.plumeBuoyancyGain * 1.35));
          vx *= 0.35;
        } else if (roofBlocked && tCur > ambient + 1) {
          // Blocked by roof: prevent upward momentum from blasting radially; gentle ceiling-skimming only
          if (vy < 0) vy = 0;
          vx = Math.max(-this.maxCeilingSkimVx, Math.min(this.maxCeilingSkimVx, vx * 0.55));
        } else if (tBelow > tCur + 0.5) {
          vy += Math.min(0.4, (tBelow - tCur) * 0.01);
        }

        // Upward buoyant plume in open outdoor air: bias strongly upward, damp lateral spread
        if (this.outdoorMask[ti] && tCur > ambient + 4) {
          vy -= Math.min(4.5, (tCur - ambient) * 0.08);
          vx *= 0.28;
        }

        const m = machines[ti];
        if (m.type === MachineType.NOZZLE) {
          const boost = Math.max(0.8, pC * 0.14);
          vx = m.dir * (2.2 + boost);
          vy = 1.8; // Aim hot-air jet downward onto water
        } else if (m.type === MachineType.BLOWER) {
          const rot = m.rotation ?? (m.dir < 0 ? 2 : 0);
          const fdx = rot === 0 ? 1 : rot === 2 ? -1 : 0;
          const fdy = rot === 1 ? 1 : rot === 3 ? -1 : 0;
          vx = fdx * 3.2;
          vy = fdy * 3.2;
        }

        vx = Math.max(-5.5, Math.min(5.5, vx));
        vy = Math.max(-5.5, Math.min(5.5, vy));
        this.airVelX[ti] = vx;
        this.airVelY[ti] = vy;

        const speed = Math.hypot(vx, vy);
        if (speed > 1.6 && pC > 12) {
          this.leakDetected = true;
          if (Math.random() < 0.03) onLeak?.(tx, ty);
        }
      }
    }

    for (let ty = y0; ty <= y1; ty++) {
      for (let tx = x0; tx <= x1; tx++) {
        const ti = ty * TILES_W + tx;
        if (this.sealedMask[ti]) {
          this.cellTempGrid[ti] = this.airTempNext[ti];
        }
      }
    }

    // 3B. Carry jet momentum into adjacent open tiles so airflow doesn't stall immediately past a doorway
    for (let pass = 0; pass < 2; pass++) {
      for (let ty = y0; ty <= y1; ty++) {
        for (let tx = x0; tx <= x1; tx++) {
          const ti = ty * TILES_W + tx;
          if (this.sealedMask[ti]) continue;
          const m = machines[ti];
          if (m.type === MachineType.BLOWER || m.type === MachineType.NOZZLE) continue;

          let vx = this.airVelX[ti];
          let vy = this.airVelY[ti];
          const horizDecay = this.airTempGrid[ti] > ambient + 4 ? 0.25 : 0.6;
          if (!this.sealedMask[ti - 1] && this.airVelX[ti - 1] > 0.2) {
            vx = Math.max(vx, this.airVelX[ti - 1] * horizDecay);
          }
          if (!this.sealedMask[ti + 1] && this.airVelX[ti + 1] < -0.2) {
            vx = Math.min(vx, this.airVelX[ti + 1] * horizDecay);
          }
          if (!this.sealedMask[ti - TILES_W] && this.airVelY[ti - TILES_W] > 0.2) {
            vy = Math.max(vy, this.airVelY[ti - TILES_W] * 0.65);
          }
          if (!this.sealedMask[ti + TILES_W] && this.airVelY[ti + TILES_W] < -0.2) {
            vy = Math.min(vy, this.airVelY[ti + TILES_W] * 0.78);
          }
          if (this.sealedMask[ti - TILES_W] && this.airTempGrid[ti] > ambient + 1) {
            vx = Math.max(-this.maxCeilingSkimVx, Math.min(this.maxCeilingSkimVx, vx));
          }
          this.airVelX[ti] = Math.max(-5.5, Math.min(5.5, vx));
          this.airVelY[ti] = Math.max(-5.5, Math.min(5.5, vy));
        }
      }
    }

    // 3C. Multi-substep upwind temperature advection + buoyancy + mixing
    for (let sub = 0; sub < 4; sub++) {
      for (let ty = y0; ty <= y1; ty++) {
        for (let tx = x0; tx <= x1; tx++) {
          const ti = ty * TILES_W + tx;
          if (this.sealedMask[ti]) continue;

          const tCur = this.airTempGrid[ti];
          const vxInL = !this.sealedMask[ti - 1] ? Math.max(0, this.airVelX[ti - 1]) : 0;
          const vxInR = !this.sealedMask[ti + 1] ? Math.max(0, -this.airVelX[ti + 1]) : 0;
          const vyInD = !this.sealedMask[ti + TILES_W] ? Math.max(0, -this.airVelY[ti + TILES_W]) : 0;
          const vyInU = !this.sealedMask[ti - TILES_W] ? Math.max(0, this.airVelY[ti - TILES_W]) : 0;

          let tAdv = tCur;
          if (vxInL > 0.02) tAdv += (this.airTempGrid[ti - 1] - tAdv) * Math.min(0.75, vxInL * 0.35);
          if (vxInR > 0.02) tAdv += (this.airTempGrid[ti + 1] - tAdv) * Math.min(0.75, vxInR * 0.35);
          if (vyInD > 0.02) tAdv += (this.airTempGrid[ti + TILES_W] - tAdv) * Math.min(0.75, vyInD * 0.38);
          if (vyInU > 0.02) tAdv += (this.airTempGrid[ti - TILES_W] - tAdv) * Math.min(0.75, vyInU * 0.35);

          // Buoyant rise: convex-combination mixing so temperatures can never undershoot below min(tAdv, tAbove)
          const isOutdoor = this.outdoorMask[ti] === 1;
          const tAbove = !this.sealedMask[ti - TILES_W] ? this.airTempGrid[ti - TILES_W] : tAdv;
          const tBelow = !this.sealedMask[ti + TILES_W] ? this.airTempGrid[ti + TILES_W] : tAdv;
          if (!this.sealedMask[ti + TILES_W] && tBelow > tAdv + 0.5) {
            const riseFrac = Math.min(isOutdoor ? 0.72 : 0.58, (tBelow - tAdv) * (isOutdoor ? 0.032 : 0.022));
            tAdv += (tBelow - tAdv) * riseFrac;
          }
          if (!this.sealedMask[ti - TILES_W] && tAdv > tAbove + 0.5) {
            const leaveFrac = Math.min(isOutdoor ? 0.72 : 0.58, (tAdv - tAbove) * (isOutdoor ? 0.032 : 0.022));
            tAdv += (tAbove - tAdv) * leaveFrac;
          }

          // Steep radial falloff: directional upward plume with minimal lateral/downward bleed
          let tSum = 0;
          let tCount = 0;
          let wallHeat = 0;
          for (const ni of [ti - 1, ti + 1, ti - TILES_W, ti + TILES_W]) {
            if (!this.sealedMask[ni]) {
              const isHoriz = ni === ti - 1 || ni === ti + 1;
              const isDown = ni === ti + TILES_W;
              const nT = this.airTempGrid[ni];
              const w = isHoriz
                ? isOutdoor
                  ? 0.08
                  : 0.14
                : isDown && nT < tAdv
                  ? 0.04
                  : 1.0;
              tSum += nT * w;
              tCount += w;
            } else if (sub === 0) {
              const nm = machines[ni];
              let uWall = 1.5;
              if (nm.type === MachineType.SEAL_WALL) uWall = 2.15;
              else if (nm.type === MachineType.INSULATION_BLOCK) uWall = 0.2;
              else if (nm.type === MachineType.SUPER_INSULATION_BLOCK) uWall = 0.05;
              else if (nm.type === MachineType.STEEL_BLOCK) uWall = 5.56;
              else if (nm.type === MachineType.COPPER_BLOCK) uWall = 5.84;
              else {
                const nty = (ni / TILES_W) | 0;
                const ntx = ni % TILES_W;
                const nMat = cells[(nty * TILE_SIZE + 1) * gridW + (ntx * TILE_SIZE + 1)] as Material;
                uWall = Math.max(0.1, MATERIALS[nMat].conductivity * 5.5);
              }
              wallHeat += (this.cellTempGrid[ni] - tAdv) * Math.min(0.12, uWall * 0.04);
            }
          }
          if (tCount > 0) {
            tAdv += (tSum / tCount - tAdv) * (isOutdoor ? 0.025 : 0.04);
          }
          tAdv += wallHeat;

          // Height-based & travel-based cooling as hot air rises away from the fire core
          if (tAdv > ambient + 0.5) {
            if (machines[ti].type === MachineType.INSULATED_TANK) {
              const tankCoolSub = Math.min(0.18, (this.plumeCoolingPerTick * dtScale * 0.1) / 4);
              tAdv += (ambient - tAdv) * tankCoolSub;
            } else {
              const plumeCoolSub = Math.min(0.18, (this.plumeCoolingPerTick * dtScale) / 4);
              tAdv += (ambient - tAdv) * plumeCoolSub;
            }
          }

          // Roof contact cooling: transfer a bounded fraction into the roof tile instead of trapping heat
          if (sub === 0 && this.sealedMask[ti - TILES_W] === 1 && tAdv > this.cellTempGrid[ti - TILES_W]) {
            const roofIdx = ti - TILES_W;
            const roofTransfer = Math.min(6, (tAdv - this.cellTempGrid[roofIdx]) * 0.06 * dtScale);
            if (roofTransfer > 0 && Number.isFinite(roofTransfer)) {
              this.cellTempGrid[roofIdx] = Math.min(600, this.cellTempGrid[roofIdx] + roofTransfer * 0.5);
              tAdv -= roofTransfer;
            }
          }

          if (!Number.isFinite(tAdv)) tAdv = ambient;
          this.airTempNext[ti] = Math.max(-272.15, Math.min(600, Math.max(-45, tAdv)));
        }
      }

      const maxSubstepDeltaP = Math.max(0.1, this.maxThermalPressureDeltaKpa / 4);
      for (let ty = y0; ty <= y1; ty++) {
        for (let tx = x0; tx <= x1; tx++) {
          const ti = ty * TILES_W + tx;
          if (!this.sealedMask[ti]) {
            const tOldK = Math.max(1, this.airTempGrid[ti] + KELVIN_OFFSET);
            const tNewC = this.airTempNext[ti];
            const tNewK = Math.max(1, tNewC + KELVIN_OFFSET);
            const pOldKpa = this.pressureGrid[ti];
            const pOldBar = Math.max(0.05, P_BASE_BAR + pOldKpa / 100);
            const pNewBar = Math.min(50.0, pOldBar * (tNewK / tOldK));
            const rawDeltaP = (pNewBar - P_BASE_BAR) * 100 - pOldKpa;
            const clampedDeltaP = Number.isFinite(rawDeltaP)
              ? Math.max(-maxSubstepDeltaP, Math.min(maxSubstepDeltaP, rawDeltaP))
              : 0;
            this.pressureGrid[ti] = Math.max(-50, Math.min(5000, pOldKpa + clampedDeltaP));
            this.airTempGrid[ti] = tNewC;
          }
        }
      }
    }

    // 3D. Convective heat transfer to solid/liquid cells & ideal gas pressure/density/moles update
    for (let ty = y0; ty <= y1; ty++) {
      for (let tx = x0; tx <= x1; tx++) {
        const ti = ty * TILES_W + tx;
        let tC = this.airTempGrid[ti];

        if (!this.sealedMask[ti]) {
          const tOldK = Math.max(1, tC + KELVIN_OFFSET);
          const pC = this.pressureGrid[ti];
          const pOldBar = Math.max(0.05, P_BASE_BAR + pC / 100);
          const molesBefore = Math.max(0.01, (pOldBar / P_BASE_BAR) * (T_BASE_K / tOldK));
          const m = machines[ti];
          const speed = Math.hypot(this.airVelX[ti], this.airVelY[ti]);

          if (m.type !== MachineType.BLOWER && m.type !== MachineType.BURNER) {
            if (this.outdoorMask[ti]) {
              const inShaft = this.sealedMask[ti - 1] === 1 || this.sealedMask[ti + 1] === 1;
              const atEdge = ty < 35 || tx <= x0 + 1 || tx >= x1 - 1;
              const sink = atEdge
                ? Math.min(0.35, this.ambientSinkRate * 2.5)
                : inShaft
                  ? this.ambientSinkRate * 0.15
                  : this.ambientSinkRate;
              tC += (ambient - tC) * sink;
              this.pressureGrid[ti] *= atEdge ? 0.72 : inShaft ? 0.98 : 0.92;
            } else {
              const baseCool = pC < 4 && speed < 0.35 ? 0.004 : 0.0025;
              tC += (ambient - tC) * (baseCool / Math.max(0.1, this.airCoolingDamping));
            }
          }

          const centerMat = cells[(ty * TILE_SIZE + 1) * gridW + (tx * TILE_SIZE + 1)] as Material;
          this.phaseChangePowerGrid[ti] = 0;
          if (centerMat === Material.EMPTY) {
            this.cellTempGrid[ti] = tC;
            if (canAirConvertToSteam(tC + KELVIN_OFFSET)) {
              const airExcessC = Math.min(20, (tC - this.airSteamThresholdTempC) * 0.15);
              if (airExcessC > 0) {
                this.pressureGrid[ti] = Math.min(5000, this.pressureGrid[ti] + 0.35);
                this.phaseChangePowerGrid[ti] = airExcessC * 60;
              }
            }
          } else {
            const cp = Math.max(0.25, MATERIALS[centerMat].specificHeat);
            const cTemp = this.cellTempGrid[ti];
            const transferRate = (0.18 + Math.min(0.4, speed * 0.14 + Math.max(0, pC) * 0.002)) / cp;
            const delta = (tC - cTemp) * Math.min(0.85, transferRate);
            this.cellTempGrid[ti] = Math.max(-45, Math.min(600, cTemp + delta));
            tC -= delta * cp * 0.04;
            if (centerMat === Material.ICE && (this.cellTempGrid[ti] > ICE_MELT_TEMP_C || tC > ICE_MELT_TEMP_C)) {
              onWakeTile?.(tx, ty);
            } else if (
              centerMat === Material.WATER &&
              (this.cellTempGrid[ti] < WATER_FREEZE_TEMP_C || tC < WATER_FREEZE_TEMP_C)
            ) {
              onWakeTile?.(tx, ty);
            }

            const pBar = Math.max(0.2, P_BASE_BAR + pC / 100);
            const boilC = 100 + Math.log(pBar) * 28.5;

            // Hot solid tile / heater in contact with water: sensible + latent vaporization cooling (never air-only)
            if (centerMat === Material.WATER) {
              let latentPowerW = 0;
              let hasHotMaterialContact =
                m.type === MachineType.BURNER || m.type === MachineType.ELECTRIC_HEATER;
              if (!hasHotMaterialContact) {
                for (const ni of [ti - 1, ti + 1, ti - TILES_W, ti + TILES_W]) {
                  if (this.sealedMask[ni] && this.cellTempGrid[ni] >= boilC) {
                    hasHotMaterialContact = true;
                    break;
                  }
                }
              }
              if (hasHotMaterialContact && this.cellTempGrid[ti] >= boilC && tC > boilC) {
                const airExcessC = Math.min(25, (tC - boilC) * 0.25);
                tC -= airExcessC;
                this.pressureGrid[ti] = Math.min(5000, this.pressureGrid[ti] + 0.6);
                latentPowerW += airExcessC * 120;
              }
              if (ty + 1 < TILES_H) {
                const belowTi = ti + TILES_W;
                if (this.sealedMask[belowTi]) {
                  const solidT = this.cellTempGrid[belowTi];
                  if (solidT >= boilC && solidT > this.cellTempGrid[ti]) {
                    const bm = machines[belowTi];
                    const solidU =
                      bm.type === MachineType.COPPER_BLOCK
                        ? 5.84
                        : bm.type === MachineType.STEEL_BLOCK
                          ? 5.56
                          : bm.type === MachineType.INSULATION_BLOCK
                            ? 0.2
                            : 2.15;
                    const heatTransfer = Math.min(
                      (solidT - Math.max(this.cellTempGrid[ti], boilC - 1)) * 0.35,
                      (solidT - this.cellTempGrid[ti]) * Math.min(0.45, solidU * 0.06)
                    );
                    if (heatTransfer > 0 && Number.isFinite(heatTransfer)) {
                      this.cellTempGrid[ti] = Math.min(600, this.cellTempGrid[ti] + heatTransfer * 0.85);
                      this.cellTempGrid[belowTi] = Math.max(-45, solidT - heatTransfer * 0.65);
                      if (this.cellTempGrid[ti] >= boilC) {
                        this.pressureGrid[ti] = Math.min(5000, this.pressureGrid[ti] + 1.2);
                        latentPowerW += heatTransfer * solidU * 85;
                      }
                    }
                  }
                }
              }
              this.phaseChangePowerGrid[ti] = latentPowerW;
            } else if (centerMat === Material.STEAM && tC < boilC && tC < 5) {
              // Condensation releases clamped latent heat into surrounding air
              const releaseC = Math.min(boilC - tC, 6);
              tC += releaseC * 0.25;
              this.phaseChangePowerGrid[ti] = releaseC * 45;
            }
          }

          if (m.type === MachineType.NOZZLE && pC > 4 && tC > 50) {
            const jx = tx + m.dir;
            const jy = ty + 1;
            const ji = jy * TILES_W + jx;
            if (jx >= 0 && jx < TILES_W && jy < TILES_H) {
              this.airTempGrid[ji] = Math.max(this.airTempGrid[ji], tC * 0.92);
              this.cellTempGrid[ji] += (tC - this.cellTempGrid[ji]) * 0.25;
            }
          }

          tC = Math.max(-45, Math.min(600, tC));
          this.airTempGrid[ti] = tC;
          const tNewK = Math.max(1, tC + KELVIN_OFFSET);
          const boilDeltaP = this.pressureGrid[ti] - pC;
          const pScaledBar = Math.max(0.05, P_BASE_BAR * molesBefore * (tNewK / T_BASE_K));
          const pScaledKpa = (pScaledBar - P_BASE_BAR) * 100 + boilDeltaP;
          this.pressureGrid[ti] = Math.max(-50, Math.min(5000, pScaledKpa));
        }

        const tK = Math.max(1, tC + KELVIN_OFFSET);
        const pBar = Math.max(0.05, P_BASE_BAR + this.pressureGrid[ti] / 100);
        this.molesGrid[ti] = Math.max(0.01, (pBar / P_BASE_BAR) * (T_BASE_K / tK));
        this.densityGrid[ti] = RHO_BASE * (pBar / P_BASE_BAR) * (T_BASE_K / tK);
      }
    }
  }
}
