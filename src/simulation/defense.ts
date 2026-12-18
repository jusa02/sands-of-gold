import { CoolingLoop, GridStability, ReliefValve } from './cogenerationFailures.ts';
import { CompressedAirStorage } from './energyStorage.ts';
import { type GasSpace, MOLAR_MASS_AIR, P_BASE_BAR, updateGasState } from './gasPhysics.ts';
import { type FluidVesselState, PowerGrid, recomputeVesselPressure } from './powerSystem.ts';

export type EnemyKind = 'heat_seeker' | 'saboteur' | 'emp_drain' | 'coolant_blocker';

export interface EnemyUnit {
  id: string;
  kind: EnemyKind;
  x: number;
  y: number;
  hp: number;
  maxHp: number;
  speed: number;
  slowTimerS: number;
  burnDps: number;
}

export function createEnemy(id: string, kind: EnemyKind, x: number, y: number, hp = 100): EnemyUnit {
  return {
    id,
    kind,
    x,
    y,
    hp,
    maxHp: hp,
    speed: kind === 'heat_seeker' ? 14 : kind === 'saboteur' ? 11 : 9,
    slowTimerS: 0,
    burnDps: 0,
  };
}

// ---------------------------------------------------------------------------
// Tier 1: Mechanical / Air
// ---------------------------------------------------------------------------

export class CompressedAirCannon {
  readonly id: string;
  readonly storage: CompressedAirStorage;
  minPressureBar: number;
  baseFireRateHz: number;
  shotDamage: number;
  airPerShotKg: number;
  cooldownS = 0;
  currentFireRateHz = 0;
  shotsFired = 0;

  constructor(
    id: string,
    storage: CompressedAirStorage,
    baseFireRateHz = 4.0,
    shotDamage = 25,
    minPressureBar = 1.5,
    airPerShotKg = 0.25
  ) {
    this.id = id;
    this.storage = storage;
    this.baseFireRateHz = Math.max(0.2, baseFireRateHz);
    this.shotDamage = Math.max(1, shotDamage);
    this.minPressureBar = Math.max(1.05, minPressureBar);
    this.airPerShotKg = Math.max(0.01, airPerShotKg);
  }

  step(enemies: EnemyUnit[], dt: number): number {
    if (dt <= 0 || this.storage.ruptured) {
      this.currentFireRateHz = 0;
      return 0;
    }

    updateGasState(this.storage.vessel);
    const pExcess = Math.max(0, this.storage.vessel.pressureBar - P_BASE_BAR);
    if (this.storage.vessel.pressureBar < this.minPressureBar) {
      this.currentFireRateHz = 0;
      return 0;
    }

    // Fire rate scales cleanly with tank pressure
    const pressureFactor = Math.min(1.5, pExcess / 6.0);
    this.currentFireRateHz = this.baseFireRateHz * pressureFactor;
    this.cooldownS = Math.max(0, this.cooldownS - dt);

    const target = enemies.find((e) => e.hp > 0);
    if (!target || this.cooldownS > 0 || this.currentFireRateHz <= 0) {
      return 0;
    }

    const molesNeeded = this.airPerShotKg / MOLAR_MASS_AIR;
    if (this.storage.vessel.moles <= molesNeeded + 1) {
      this.currentFireRateHz = 0;
      return 0;
    }

    this.storage.vessel.moles -= molesNeeded;
    updateGasState(this.storage.vessel);
    target.hp = Math.max(0, target.hp - this.shotDamage);
    this.shotsFired++;
    this.cooldownS = 1 / this.currentFireRateHz;
    return this.shotDamage;
  }
}

export class SteamVentTrap {
  readonly id: string;
  readonly vessel: FluidVesselState;
  steamPerSecondKg: number;
  damageDps: number;
  active = false;

  constructor(id: string, vessel: FluidVesselState, steamPerSecondKg = 0.2, damageDps = 18) {
    this.id = id;
    this.vessel = vessel;
    this.steamPerSecondKg = Math.max(0.01, steamPerSecondKg);
    this.damageDps = Math.max(1, damageDps);
  }

  step(enemies: EnemyUnit[], dt: number): number {
    if (dt <= 0 || this.vessel.ruptured || this.vessel.steamMassKg <= 0.01 || this.vessel.pressureBar <= 1.1) {
      this.active = false;
      return 0;
    }

    const living = enemies.filter((e) => e.hp > 0);
    if (living.length === 0) {
      this.active = false;
      return 0;
    }

    this.active = true;
    const usedKg = Math.min(this.vessel.steamMassKg * 0.25, this.steamPerSecondKg * dt);
    this.vessel.steamMassKg -= usedKg;
    recomputeVesselPressure(this.vessel);

    let totalDmg = 0;
    for (const e of living) {
      const dmg = this.damageDps * dt;
      e.hp = Math.max(0, e.hp - dmg);
      e.slowTimerS = Math.max(e.slowTimerS, 1.5);
      e.burnDps = Math.max(e.burnDps, 4);
      totalDmg += dmg;
    }
    return totalDmg;
  }
}

// ---------------------------------------------------------------------------
// Tier 2: Thermal / Mid-Grid
// ---------------------------------------------------------------------------

export class FlamethrowerTurret {
  readonly id: string;
  readonly gasTank: GasSpace;
  fuelKgPerS: number;
  dps: number;

  constructor(id: string, gasTank: GasSpace, fuelKgPerS = 0.08, dps = 45) {
    this.id = id;
    this.gasTank = gasTank;
    this.fuelKgPerS = Math.max(0.005, fuelKgPerS);
    this.dps = Math.max(1, dps);
  }

  step(enemies: EnemyUnit[], dt: number): number {
    if (dt <= 0 || this.gasTank.pressureBar <= 1.15) return 0;
    const target = enemies.find((e) => e.hp > 0);
    if (!target) return 0;

    const usedKg = Math.min((this.gasTank.moles * MOLAR_MASS_AIR) * 0.2, this.fuelKgPerS * dt);
    if (usedKg <= 1e-6) return 0;
    this.gasTank.moles = Math.max(1e-4, this.gasTank.moles - usedKg / MOLAR_MASS_AIR);
    updateGasState(this.gasTank);

    const dmg = this.dps * dt;
    target.hp = Math.max(0, target.hp - dmg);
    target.burnDps = Math.max(target.burnDps, 12);
    return dmg;
  }
}

export class TeslaCoil {
  readonly id: string;
  ratedPowerW: number;
  inrushSurgeW: number;
  damage: number;
  cooldownS = 0;

  constructor(id: string, ratedPowerW = 4500, inrushSurgeW = 3500, damage = 65) {
    this.id = id;
    this.ratedPowerW = ratedPowerW;
    this.inrushSurgeW = inrushSurgeW;
    this.damage = damage;
  }

  step(grid: PowerGrid, stability: GridStability, enemies: EnemyUnit[], dt: number): number {
    if (dt <= 0) return 0;
    this.cooldownS = Math.max(0, this.cooldownS - dt);
    grid.setConsumer(this.id, this.ratedPowerW);

    const target = enemies.find((e) => e.hp > 0);
    if (!target || this.cooldownS > 0 || grid.voltageRatio < 0.6) return 0;

    stability.triggerInrushSurge(this.inrushSurgeW);
    const dmg = this.damage * grid.voltageRatio;
    target.hp = Math.max(0, target.hp - dmg);
    this.cooldownS = 1.25;
    return dmg;
  }
}

// ---------------------------------------------------------------------------
// Tier 3: High-Power / Storage & Cooling-Dependent
// ---------------------------------------------------------------------------

export class Railgun {
  readonly id: string;
  chargeCapacityJ: number;
  storedChargeJ = 0;
  chargeRateW: number;
  shotDamage: number;

  constructor(id: string, chargeCapacityJ = 12_000, chargeRateW = 4000, shotDamage = 250) {
    this.id = id;
    this.chargeCapacityJ = Math.max(1000, chargeCapacityJ);
    this.chargeRateW = Math.max(100, chargeRateW);
    this.shotDamage = Math.max(10, shotDamage);
  }

  step(grid: PowerGrid, enemies: EnemyUnit[], dt: number): number {
    if (dt <= 0) return 0;
    if (this.storedChargeJ < this.chargeCapacityJ) {
      grid.setConsumer(this.id, this.chargeRateW);
      this.storedChargeJ = Math.min(
        this.chargeCapacityJ,
        this.storedChargeJ + this.chargeRateW * grid.voltageRatio * dt
      );
    } else {
      grid.setConsumer(this.id, 0);
    }

    const target = enemies.find((e) => e.hp > 0);
    if (!target || this.storedChargeJ < this.chargeCapacityJ) return 0;

    this.storedChargeJ = 0;
    target.hp = Math.max(0, target.hp - this.shotDamage);
    return this.shotDamage;
  }
}

export class LaserTurret {
  readonly id: string;
  ratedPowerW: number;
  wasteHeatW: number;
  dps: number;
  temperatureK = 293.15;
  overheatTempK = 390;
  overheated = false;
  cooldownRecoveryTempK = 330;

  constructor(id: string, ratedPowerW = 6000, wasteHeatW = 3600, dps = 90) {
    this.id = id;
    this.ratedPowerW = ratedPowerW;
    this.wasteHeatW = wasteHeatW;
    this.dps = dps;
  }

  step(grid: PowerGrid, coolingLoop: CoolingLoop, enemies: EnemyUnit[], dt: number): number {
    if (dt <= 0) return 0;

    if (this.overheated) {
      grid.setConsumer(this.id, 0);
      const coolPower = coolingLoop.coolingEfficiency * 2800;
      this.temperatureK = Math.max(290, this.temperatureK - (coolPower * dt) / 1200);
      if (this.temperatureK <= this.cooldownRecoveryTempK) {
        this.overheated = false;
      }
      return 0;
    }

    const target = enemies.find((e) => e.hp > 0);
    if (!target) {
      grid.setConsumer(this.id, 0);
      this.temperatureK = Math.max(293.15, this.temperatureK - 10 * dt);
      return 0;
    }

    grid.setConsumer(this.id, this.ratedPowerW);
    const vRatio = grid.voltageRatio;
    const actualHeatW = this.wasteHeatW * vRatio;
    const coolingCapW = coolingLoop.coolingEfficiency * 4200;
    coolingLoop.step(Math.min(actualHeatW, coolingCapW), dt);

    const netHeatW = actualHeatW - coolingCapW;
    this.temperatureK = Math.max(290, this.temperatureK + (netHeatW * dt) / 600);

    if (this.temperatureK >= this.overheatTempK) {
      this.overheated = true;
      grid.setConsumer(this.id, 0);
      return 0;
    }

    const dmg = this.dps * vRatio * dt;
    target.hp = Math.max(0, target.hp - dmg);
    return dmg;
  }
}

// ---------------------------------------------------------------------------
// Tier 4: Endgame / Nuclear
// ---------------------------------------------------------------------------

export class PlasmaCannon {
  readonly id: string;
  ratedPowerW: number;
  wasteHeatW: number;
  dps: number;
  overheated = false;

  constructor(id: string, ratedPowerW = 25_000, wasteHeatW = 14_000, dps = 400) {
    this.id = id;
    this.ratedPowerW = ratedPowerW;
    this.wasteHeatW = wasteHeatW;
    this.dps = dps;
  }

  step(grid: PowerGrid, coolingLoops: CoolingLoop[], enemies: EnemyUnit[], dt: number): number {
    if (dt <= 0) return 0;
    const totalCoolEff = coolingLoops.reduce((acc, c) => acc + c.coolingEfficiency, 0);
    if (totalCoolEff < 1.2) {
      this.overheated = true;
      grid.setConsumer(this.id, 0);
      return 0;
    }
    this.overheated = false;
    const target = enemies.find((e) => e.hp > 0);
    if (!target) {
      grid.setConsumer(this.id, 0);
      return 0;
    }

    grid.setConsumer(this.id, this.ratedPowerW);
    const shareW = (this.wasteHeatW * grid.voltageRatio) / Math.max(1, coolingLoops.length);
    for (const c of coolingLoops) c.step(shareW, dt);

    const dmg = this.dps * grid.voltageRatio * dt;
    target.hp = Math.max(0, target.hp - dmg);
    return dmg;
  }
}

// ---------------------------------------------------------------------------
// Enemy Physics Interactions
// ---------------------------------------------------------------------------

export function stepEnemyPhysicsActions(
  enemies: EnemyUnit[],
  dt: number,
  targets: {
    hottestTile?: { x: number; y: number };
    valves?: ReliefValve[];
    stability?: GridStability;
    coolingLoop?: CoolingLoop;
  }
): void {
  if (dt <= 0) return;

  for (const e of enemies) {
    if (e.hp <= 0) continue;

    if (e.burnDps > 0) {
      e.hp = Math.max(0, e.hp - e.burnDps * dt);
      e.burnDps = Math.max(0, e.burnDps - 2 * dt);
    }
    if (e.slowTimerS > 0) {
      e.slowTimerS = Math.max(0, e.slowTimerS - dt);
    }

    const effSpeed = e.slowTimerS > 0 ? e.speed * 0.4 : e.speed;

    if (e.kind === 'heat_seeker' && targets.hottestTile) {
      const dx = targets.hottestTile.x - e.x;
      const dy = targets.hottestTile.y - e.y;
      const dist = Math.hypot(dx, dy);
      if (dist > 0.5) {
        e.x += (dx / dist) * effSpeed * dt;
        e.y += (dy / dist) * effSpeed * dt;
      }
    } else if (e.kind === 'saboteur' && targets.valves && targets.valves.length > 0) {
      targets.valves[0].blocked = true;
    } else if (e.kind === 'emp_drain' && targets.stability) {
      targets.stability.triggerInrushSurge(1200 * dt);
    } else if (e.kind === 'coolant_blocker' && targets.coolingLoop) {
      targets.coolingLoop.ambientDissipationWPerK = Math.max(2, targets.coolingLoop.ambientDissipationWPerK * (1 - 0.1 * dt));
    }
  }
}
