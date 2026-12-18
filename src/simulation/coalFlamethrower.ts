import { type EnemyUnit } from './defense.ts';
import { type FireRoomOptions, type GasSpace, stepFireInGasSpace } from './gasPhysics.ts';

const MAT_EMPTY = 0;
const MAT_DIRT = 1;
const MAT_SAND = 2;
const MAT_WATER = 3;
const MAT_STONE = 8;
const MAT_BEDROCK = 9;
const MAT_FIRE = 10;
const MAT_STEAM = 11;
const MAT_COAL = 17;
const MAT_BURNING_COAL = 18;

// ---------------------------------------------------------------------------
// 1. Underground Coal Clump Generation (10–50 tiles below spawn)
// ---------------------------------------------------------------------------

export interface CoalGenConfig {
  seed?: number;
  spawnY: number; // pixel Y of spawn
  tileSize?: number; // default 4
  minDepthTiles?: number; // default 10
  maxDepthTiles?: number; // default 50
  clumpCount?: number; // default 28
  minRadiusPx?: number; // default 4
  maxRadiusPx?: number; // default 9
}

export interface CoalClumpInfo {
  cx: number;
  cy: number;
  radius: number;
  pixelsPlaced: number;
}

export function generateCoalClumps(
  cells: Uint8Array,
  gridW: number,
  gridH: number,
  config: CoalGenConfig
): CoalClumpInfo[] {
  const tileSize = Math.max(1, config.tileSize ?? 4);
  const minDepth = Math.max(1, config.minDepthTiles ?? 10);
  const maxDepth = Math.max(minDepth, config.maxDepthTiles ?? 50);
  const clumpCount = Math.max(1, config.clumpCount ?? 28);
  const minR = Math.max(2, config.minRadiusPx ?? 4);
  const maxR = Math.max(minR, config.maxRadiusPx ?? 9);

  const minY = Math.max(0, Math.floor(config.spawnY + minDepth * tileSize));
  const maxY = Math.min(gridH - 6, Math.floor(config.spawnY + maxDepth * tileSize));
  if (maxY <= minY) return [];

  let s = (config.seed ?? 1337) >>> 0 || 1;
  const rand = () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };

  const clumps: CoalClumpInfo[] = [];

  for (let c = 0; c < clumpCount; c++) {
    const r = minR + Math.floor(rand() * (maxR - minR + 1));
    const cx = 30 + Math.floor(rand() * Math.max(1, gridW - 60));
    const cy = minY + r + Math.floor(rand() * Math.max(1, maxY - minY - r * 2));

    let pixelsPlaced = 0;
    // Two overlapping lobes per clump for organic vein shape
    const lobes = [
      [cx, cy, r],
      [cx + Math.round((rand() - 0.5) * r), cy + Math.round((rand() - 0.5) * r * 0.6), Math.max(2, r - 1)],
    ];

    for (const [lx, ly, lr] of lobes) {
      for (let dy = -lr; dy <= lr; dy++) {
        const y = ly + dy;
        if (y < minY || y > maxY || y < 0 || y >= gridH) continue;
        for (let dx = -lr; dx <= lr; dx++) {
          const x = lx + dx;
          if (x < 0 || x >= gridW) continue;
          if (dx * dx + dy * dy <= lr * lr * (0.75 + rand() * 0.35)) {
            const idx = y * gridW + x;
            const cur = cells[idx];
            if (cur === MAT_STONE || cur === MAT_DIRT || cur === MAT_SAND) {
              cells[idx] = MAT_COAL;
              pixelsPlaced++;
            }
          }
        }
      }
    }

    if (pixelsPlaced > 0) {
      clumps.push({ cx, cy, radius: r, pixelsPlaced });
    }
  }

  return clumps;
}

// ---------------------------------------------------------------------------
// 2. Slow-Burning Coal Fuel Physics
// ---------------------------------------------------------------------------

export interface CoalBurnState {
  fuelMassKg: number;
  burnRateKgPerS: number; // Slow steady rate (e.g. 0.008 kg/s vs quick fuel 0.06 kg/s)
  ignitionTempK: number;
  temperatureK: number;
  isBurning: boolean;
  burnHeatW: number;
  exhaustMolesPerS: number;
  ashMassKg: number;
  depleted: boolean;
}

export function createCoalBurnState(
  fuelMassKg = 2.5,
  burnRateKgPerS = 0.008,
  ignitionTempK = 533.15 // 260°C
): CoalBurnState {
  return {
    fuelMassKg: Math.max(0, fuelMassKg),
    burnRateKgPerS: Math.max(0.0005, burnRateKgPerS),
    ignitionTempK: Math.max(350, ignitionTempK),
    temperatureK: 293.15,
    isBurning: false,
    burnHeatW: 0,
    exhaustMolesPerS: 0,
    ashMassKg: 0,
    depleted: fuelMassKg <= 0,
  };
}

export function igniteCoal(coal: CoalBurnState): void {
  if (coal.fuelMassKg > 1e-6 && !coal.depleted) {
    coal.isBurning = true;
    coal.temperatureK = Math.max(coal.temperatureK, coal.ignitionTempK + 40);
  }
}

export function stepCoalBurn(
  coal: CoalBurnState,
  dt: number,
  waterPresent = false,
  roomSpace?: GasSpace,
  roomOptions?: FireRoomOptions
): { heatW: number; roomTempK: number; roomPressureBar: number } {
  const safeDt = Math.max(0, Math.min(0.1, Number.isFinite(dt) ? dt : 0));
  if (safeDt <= 0) {
    return {
      heatW: coal.burnHeatW,
      roomTempK: roomSpace?.temperatureK ?? coal.temperatureK,
      roomPressureBar: roomSpace?.pressureBar ?? 1.0,
    };
  }

  if (waterPresent) {
    coal.isBurning = false;
    coal.burnHeatW = 0;
    coal.exhaustMolesPerS = 0;
    coal.temperatureK = Math.max(293.15, coal.temperatureK - 120 * safeDt);
  }

  if (!coal.isBurning && !waterPresent && coal.temperatureK >= coal.ignitionTempK && coal.fuelMassKg > 1e-6) {
    coal.isBurning = true;
  }

  if (coal.isBurning && coal.fuelMassKg > 1e-6) {
    const burnedKg = Math.min(coal.fuelMassKg, coal.burnRateKgPerS * safeDt);
    coal.fuelMassKg = Math.max(0, coal.fuelMassKg - burnedKg);
    coal.ashMassKg += burnedKg * 0.14;
    // Steady, moderate heat output (~8.5 MJ/kg effective convective heat)
    coal.burnHeatW = ((burnedKg * 8_500_000) / safeDt) * 0.25;
    coal.exhaustMolesPerS = (burnedKg / safeDt) * 8.0;
    coal.temperatureK = Math.min(920, coal.temperatureK + (780 - coal.temperatureK) * 0.5 * safeDt);

    if (coal.fuelMassKg <= 1e-6) {
      coal.isBurning = false;
      coal.depleted = true;
      coal.burnHeatW = 0;
      coal.exhaustMolesPerS = 0;
    }
  } else {
    coal.burnHeatW = 0;
    coal.exhaustMolesPerS = 0;
    coal.temperatureK = Math.max(293.15, coal.temperatureK - 15 * safeDt);
  }

  let roomTempK = coal.temperatureK;
  let roomPressureBar = 1.0;
  if (roomSpace) {
    const res = stepFireInGasSpace(roomSpace, coal.burnHeatW, safeDt, coal.exhaustMolesPerS, roomOptions);
    roomTempK = res.temperatureK;
    roomPressureBar = res.pressureBar;
  }

  return { heatW: coal.burnHeatW, roomTempK, roomPressureBar };
}

// ---------------------------------------------------------------------------
// 3. Liquid-Fuel Flamethrower (Ballistic Gravity-Driven Droplets)
// ---------------------------------------------------------------------------

export interface FlamethrowerDroplet {
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
  temperatureC: number;
}

export interface FlamethrowerGrid {
  width: number;
  height: number;
  tileSize: number;
  tilesW: number;
  cells: Uint8Array;
  life: Uint8Array;
  airTempGrid?: Float32Array;
}

export class FlamethrowerSystem {
  readonly maxDroplets: number;
  readonly gravity: number; // +Y downward acceleration (px/s^2)
  readonly droplets: FlamethrowerDroplet[] = [];
  private seed = 918273;

  constructor(maxDroplets = 160, gravity = 240) {
    this.maxDroplets = Math.max(10, maxDroplets);
    this.gravity = Math.max(20, gravity);
  }

  private rand(): number {
    this.seed ^= this.seed << 13;
    this.seed ^= this.seed >>> 17;
    this.seed ^= this.seed << 5;
    return (this.seed >>> 0) / 4294967296;
  }

  fireStream(originX: number, originY: number, targetX: number, targetY: number, count = 3, speed = 195): void {
    if (!Number.isFinite(originX) || !Number.isFinite(originY)) return;
    const dx = targetX - originX;
    const dy = targetY - originY;
    const baseAngle = Math.atan2(dy, dx);

    for (let i = 0; i < count; i++) {
      if (this.droplets.length >= this.maxDroplets) {
        this.droplets.shift();
      }
      const spread = (this.rand() - 0.5) * 0.22;
      const spd = speed * (0.85 + this.rand() * 0.3);
      const angle = baseAngle + spread;
      this.droplets.push({
        x: originX,
        y: originY,
        vx: Math.cos(angle) * spd,
        vy: Math.sin(angle) * spd,
        life: 1.4,
        maxLife: 1.4,
        temperatureC: 340,
      });
    }
  }

  step(
    dt: number,
    grid: FlamethrowerGrid,
    enemies?: EnemyUnit[]
  ): { ignitedCoal: number; extinguished: number; enemyHits: number } {
    const safeDt = Math.max(0, Math.min(0.05, Number.isFinite(dt) ? dt : 0));
    let ignitedCoal = 0;
    let extinguished = 0;
    let enemyHits = 0;

    if (safeDt <= 0) return { ignitedCoal, extinguished, enemyHits };

    for (let i = this.droplets.length - 1; i >= 0; i--) {
      const d = this.droplets[i];
      d.life -= safeDt;
      if (d.life <= 0) {
        this.droplets.splice(i, 1);
        continue;
      }

      // Gravity pulls burning liquid droplets downward (+Y)
      d.vy += this.gravity * safeDt;
      d.x += d.vx * safeDt;
      d.y += d.vy * safeDt;

      const gx = Math.floor(d.x);
      const gy = Math.floor(d.y);
      if (gx < 0 || gx >= grid.width || gy < 0 || gy >= grid.height) {
        this.droplets.splice(i, 1);
        continue;
      }

      // Lightly warm nearby air cell along trajectory
      if (grid.airTempGrid) {
        const tx = Math.floor(gx / grid.tileSize);
        const ty = Math.floor(gy / grid.tileSize);
        const ti = ty * grid.tilesW + tx;
        if (ti >= 0 && ti < grid.airTempGrid.length) {
          grid.airTempGrid[ti] = Math.min(280, grid.airTempGrid[ti] + 18 * safeDt);
        }
      }

      // Enemy hit check
      if (enemies) {
        let hitEnemy = false;
        for (const e of enemies) {
          if (e.hp > 0 && Math.hypot(e.x - d.x, e.y - d.y) <= 8) {
            e.hp = Math.max(0, e.hp - 14);
            e.burnDps = Math.max(e.burnDps, 16);
            enemyHits++;
            hitEnemy = true;
            break;
          }
        }
        if (hitEnemy) {
          this.droplets.splice(i, 1);
          continue;
        }
      }

      const idx = gy * grid.width + gx;
      const cell = grid.cells[idx];

      // Water extinguishes burning droplet -> puff of steam
      if (cell === MAT_WATER) {
        grid.cells[idx] = MAT_STEAM;
        grid.life[idx] = 110;
        extinguished++;
        this.droplets.splice(i, 1);
        continue;
      }

      // Solid impact: ignite Coal or splash Fire
      if (cell !== MAT_EMPTY && cell !== MAT_FIRE && cell !== MAT_STEAM) {
        if (cell === MAT_COAL) {
          grid.cells[idx] = MAT_BURNING_COAL;
          grid.life[idx] = 255;
          ignitedCoal++;
        }
        // Splash fire on adjacent empty cells & ignite adjacent coal
        for (const [ox, oy] of [[0, -1], [-1, 0], [1, 0], [0, 1]]) {
          const nx = gx + ox;
          const ny = gy + oy;
          if (nx < 0 || nx >= grid.width || ny < 0 || ny >= grid.height) continue;
          const nIdx = ny * grid.width + nx;
          if (grid.cells[nIdx] === MAT_COAL) {
            grid.cells[nIdx] = MAT_BURNING_COAL;
            grid.life[nIdx] = 255;
            ignitedCoal++;
          } else if (grid.cells[nIdx] === MAT_EMPTY && cell !== MAT_BEDROCK) {
            grid.cells[nIdx] = MAT_FIRE;
            grid.life[nIdx] = 35;
          }
        }
        this.droplets.splice(i, 1);
      }
    }

    return { ignitedCoal, extinguished, enemyHits };
  }
}
