import {
  GRID_H,
  GRID_W,
  MachineTile,
  MachineType,
  TILE_SIZE,
  TILES_H,
  TILES_W,
  createEmptyMachineTile,
  isMachineSolid,
} from './machines';
import {
  MATERIALS,
  Material,
  MaterialState,
  isDiggable,
  isSolidMovable,
  packColor,
  pixelColorFor,
} from './materials';

export interface Projectile {
  x: number;
  y: number;
  vx: number;
  vy: number;
  mat: Material;
  noise: number;
}

export interface SimulationCallbacks {
  onGoldCollected?: (x: number, y: number) => void;
  onReaction?: (type: 'wet' | 'burn' | 'press' | 'shaker') => void;
}

export class SandEngine {
  readonly width = GRID_W;
  readonly height = GRID_H;
  readonly tilesW = TILES_W;
  readonly tilesH = TILES_H;

  cells: Uint8Array;
  life: Uint8Array;
  noise: Uint8Array;
  updated: Uint8Array;
  pixels: Uint32Array;
  machines: MachineTile[];
  projectiles: Projectile[] = [];

  tick = 0;
  private rngState = 1337;
  callbacks: SimulationCallbacks = {};

  constructor() {
    const len = GRID_W * GRID_H;
    this.cells = new Uint8Array(len);
    this.life = new Uint8Array(len);
    this.noise = new Uint8Array(len);
    this.updated = new Uint8Array(len);
    this.pixels = new Uint32Array(len);

    for (let i = 0; i < len; i++) {
      this.noise[i] = (this.randInt(256)) & 0xff;
    }

    this.machines = new Array(TILES_W * TILES_H);
    for (let i = 0; i < this.machines.length; i++) {
      this.machines[i] = createEmptyMachineTile();
    }
  }

  setSeed(seed: number): void {
    this.rngState = (seed >>> 0) || 1;
  }

  /** Fast xorshift32 PRNG */
  rand(): number {
    let x = this.rngState;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    this.rngState = x >>> 0;
    return this.rngState / 4294967296;
  }

  randInt(max: number): number {
    return (this.rand() * max) | 0;
  }

  inBounds(x: number, y: number): boolean {
    return x >= 0 && x < GRID_W && y >= 0 && y < GRID_H;
  }

  idx(x: number, y: number): number {
    return y * GRID_W + x;
  }

  tileIdx(tx: number, ty: number): number {
    return ty * TILES_W + tx;
  }

  getCell(x: number, y: number): Material {
    if (!this.inBounds(x, y)) return Material.BEDROCK;
    return this.cells[y * GRID_W + x] as Material;
  }

  setCell(x: number, y: number, mat: Material, lifeVal = 0): void {
    if (!this.inBounds(x, y)) return;
    const i = y * GRID_W + x;
    this.cells[i] = mat;
    this.life[i] = lifeVal;
  }

  getMachineAtPixel(x: number, y: number): MachineTile | null {
    if (!this.inBounds(x, y)) return null;
    const tx = (x / TILE_SIZE) | 0;
    const ty = (y / TILE_SIZE) | 0;
    const m = this.machines[ty * TILES_W + tx];
    return m.type === MachineType.NONE ? null : m;
  }

  getMachineTile(tx: number, ty: number): MachineTile | null {
    if (tx < 0 || tx >= TILES_W || ty < 0 || ty >= TILES_H) return null;
    return this.machines[ty * TILES_W + tx];
  }

  isSolidBlocked(x: number, y: number): boolean {
    if (!this.inBounds(x, y)) return true;
    const tx = (x / TILE_SIZE) | 0;
    const ty = (y / TILE_SIZE) | 0;
    const m = this.machines[ty * TILES_W + tx];
    if (m.type !== MachineType.NONE && isMachineSolid(m.type)) {
      return true;
    }
    const mat = this.cells[y * GRID_W + x] as Material;
    return MATERIALS[mat].state === MaterialState.STATIC;
  }

  placeMachine(tx: number, ty: number, type: MachineType, dir: -1 | 1 = 1): boolean {
    if (tx < 0 || tx >= TILES_W || ty < 0 || ty >= TILES_H) return false;
    const tile = this.machines[ty * TILES_W + tx];
    tile.type = type;
    tile.dir = dir;
    tile.clogged = false;
    tile.activeTick = -100;

    // Clear non-bedrock particles inside solid machine footprint so it doesn't trap sand
    if (type !== MachineType.NONE && isMachineSolid(type)) {
      const x0 = tx * TILE_SIZE;
      const y0 = ty * TILE_SIZE;
      for (let dy = 0; dy < TILE_SIZE; dy++) {
        for (let dx = 0; dx < TILE_SIZE; dx++) {
          const i = (y0 + dy) * GRID_W + (x0 + dx);
          if (this.cells[i] !== Material.BEDROCK) {
            this.cells[i] = Material.EMPTY;
            this.life[i] = 0;
          }
        }
      }
    }
    return true;
  }

  removeMachine(tx: number, ty: number): boolean {
    if (tx < 0 || tx >= TILES_W || ty < 0 || ty >= TILES_H) return false;
    const tile = this.machines[ty * TILES_W + tx];
    if (tile.type === MachineType.NONE) return false;
    this.machines[ty * TILES_W + tx] = createEmptyMachineTile();
    return true;
  }

  /** Dig particles in a circular radius, returning count per material */
  digCircle(cx: number, cy: number, radius: number, maxCap: number, currentCount: number): Material[] {
    const collected: Material[] = [];
    const r2 = radius * radius;
    const x0 = Math.max(0, Math.floor(cx - radius));
    const x1 = Math.min(GRID_W - 1, Math.ceil(cx + radius));
    const y0 = Math.max(0, Math.floor(cy - radius));
    const y1 = Math.min(GRID_H - 1, Math.ceil(cy + radius));

    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        if (currentCount + collected.length >= maxCap) return collected;
        const dx = x - cx;
        const dy = y - cy;
        if (dx * dx + dy * dy > r2) continue;
        const i = y * GRID_W + x;
        const mat = this.cells[i] as Material;
        if (isDiggable(mat)) {
          // Stone turns into Sand when dug!
          const scooped = mat === Material.STONE ? Material.SAND : mat;
          collected.push(scooped);
          this.cells[i] = Material.EMPTY;
          this.life[i] = 0;
        }
      }
    }
    return collected;
  }

  /** Dump particles from buffer around (cx, cy) */
  dumpParticles(cx: number, cy: number, radius: number, buffer: Material[]): number {
    let dumped = 0;
    const r2 = radius * radius;
    const x0 = Math.max(0, Math.floor(cx - radius));
    const x1 = Math.min(GRID_W - 1, Math.ceil(cx + radius));
    const y0 = Math.max(0, Math.floor(cy - radius));
    const y1 = Math.min(GRID_H - 1, Math.ceil(cy + radius));

    for (let y = y1; y >= y0 && buffer.length > 0; y--) {
      for (let x = x0; x <= x1 && buffer.length > 0; x++) {
        const dx = x - cx;
        const dy = y - cy;
        if (dx * dx + dy * dy > r2) continue;
        if (this.isSolidBlocked(x, y)) continue;
        const i = y * GRID_W + x;
        if (this.cells[i] === Material.EMPTY || this.cells[i] === Material.WATER) {
          const mat = buffer.pop()!;
          this.cells[i] = mat;
          this.life[i] = 0;
          dumped++;
        }
      }
    }
    return dumped;
  }

  step(): void {
    this.tick++;
    const stamp = (this.tick & 1) + 1; // 1 or 2

    this.stepMachines();
    this.stepProjectiles();

    // 1. Bottom-to-top pass for falling powders & liquids
    for (let y = GRID_H - 1; y >= 0; y--) {
      const leftToRight = ((y + this.tick) & 1) === 0;
      if (leftToRight) {
        for (let x = 0; x < GRID_W; x++) {
          this.updateCellDown(x, y, stamp);
        }
      } else {
        for (let x = GRID_W - 1; x >= 0; x--) {
          this.updateCellDown(x, y, stamp);
        }
      }
    }

    // 2. Top-to-bottom pass for rising gases (FIRE, STEAM)
    for (let y = 0; y < GRID_H; y++) {
      const leftToRight = ((y + this.tick) & 1) === 1;
      if (leftToRight) {
        for (let x = 0; x < GRID_W; x++) {
          this.updateCellUp(x, y, stamp);
        }
      } else {
        for (let x = GRID_W - 1; x >= 0; x--) {
          this.updateCellUp(x, y, stamp);
        }
      }
    }
  }

  private canDisplace(mover: Material, targetX: number, targetY: number): boolean {
    if (!this.inBounds(targetX, targetY)) return false;
    if (this.isSolidBlocked(targetX, targetY)) return false;
    const targetMat = this.cells[targetY * GRID_W + targetX] as Material;
    if (targetMat === Material.EMPTY) return true;
    const mDef = MATERIALS[mover];
    const tDef = MATERIALS[targetMat];
    if (tDef.state === MaterialState.STATIC) return false;
    if (mDef.state === MaterialState.POWDER && tDef.state === MaterialState.LIQUID) {
      return mDef.density > tDef.density;
    }
    if (mDef.state === MaterialState.POWDER && tDef.state === MaterialState.GAS) {
      return true;
    }
    if (mDef.state === MaterialState.LIQUID && tDef.state === MaterialState.GAS) {
      return true;
    }
    // Heavy Gold can slowly settle through lighter powders like Residue
    if (mover === Material.GOLD && tDef.state === MaterialState.POWDER && targetMat !== Material.GOLD) {
      return this.rand() < 0.12;
    }
    return false;
  }

  private swapCells(x1: number, y1: number, x2: number, y2: number, stamp: number): void {
    const i1 = y1 * GRID_W + x1;
    const i2 = y2 * GRID_W + x2;
    const m1 = this.cells[i1];
    const l1 = this.life[i1];
    const n1 = this.noise[i1];

    this.cells[i1] = this.cells[i2];
    this.life[i1] = this.life[i2];
    this.noise[i1] = this.noise[i2];
    this.updated[i1] = stamp;

    this.cells[i2] = m1;
    this.life[i2] = l1;
    this.noise[i2] = n1;
    this.updated[i2] = stamp;
  }

  private updateCellDown(x: number, y: number, stamp: number): void {
    const i = y * GRID_W + x;
    if (this.updated[i] === stamp) return;
    const mat = this.cells[i] as Material;
    if (mat === Material.EMPTY) return;

    const def = MATERIALS[mat];
    if (def.state === MaterialState.STATIC || def.state === MaterialState.GAS) return;

    // Check wetting reactions: SAND/DIRT + WATER -> 2 WET_SAND, SEED + WATER -> 2 WET_SEED
    if (mat === Material.SAND || mat === Material.DIRT || mat === Material.SEED) {
      const dirs = [
        [0, 1],
        [-1, 0],
        [1, 0],
        [0, -1],
      ];
      for (let d = 0; d < 4; d++) {
        const nx = x + dirs[d][0];
        const ny = y + dirs[d][1];
        if (!this.inBounds(nx, ny)) continue;
        const ni = ny * GRID_W + nx;
        if (this.cells[ni] === Material.WATER) {
          const result = mat === Material.SEED ? Material.WET_SEED : Material.WET_SAND;
          this.cells[i] = result;
          this.cells[ni] = result;
          this.updated[i] = stamp;
          this.updated[ni] = stamp;
          this.callbacks.onReaction?.('wet');
          return;
        }
      }
    }

    if (def.state === MaterialState.POWDER) {
      // Try straight down
      if (this.canDisplace(mat, x, y + 1)) {
        this.swapCells(x, y, x, y + 1, stamp);
        return;
      }
      // Try diagonal down
      const dir = this.rand() < 0.5 ? -1 : 1;
      if (this.canDisplace(mat, x + dir, y + 1) && !this.isSolidBlocked(x + dir, y)) {
        this.swapCells(x, y, x + dir, y + 1, stamp);
        return;
      }
      if (this.canDisplace(mat, x - dir, y + 1) && !this.isSolidBlocked(x - dir, y)) {
        this.swapCells(x, y, x - dir, y + 1, stamp);
        return;
      }
    } else if (def.state === MaterialState.LIQUID) {
      // Try straight down
      if (this.canDisplace(mat, x, y + 1)) {
        this.swapCells(x, y, x, y + 1, stamp);
        return;
      }
      // Try diagonal down
      const dir = this.rand() < 0.5 ? -1 : 1;
      if (this.canDisplace(mat, x + dir, y + 1)) {
        this.swapCells(x, y, x + dir, y + 1, stamp);
        return;
      }
      if (this.canDisplace(mat, x - dir, y + 1)) {
        this.swapCells(x, y, x - dir, y + 1, stamp);
        return;
      }
      // Try horizontal dispersion
      const disp = def.dispersion;
      for (let step = 1; step <= disp; step++) {
        const tx = x + dir * step;
        if (!this.inBounds(tx, y) || this.isSolidBlocked(tx, y)) break;
        const ti = y * GRID_W + tx;
        if (this.cells[ti] === Material.EMPTY) {
          this.swapCells(x, y, tx, y, stamp);
          return;
        }
        if (this.cells[ti] !== Material.WATER) break;
      }
      for (let step = 1; step <= disp; step++) {
        const tx = x - dir * step;
        if (!this.inBounds(tx, y) || this.isSolidBlocked(tx, y)) break;
        const ti = y * GRID_W + tx;
        if (this.cells[ti] === Material.EMPTY) {
          this.swapCells(x, y, tx, y, stamp);
          return;
        }
        if (this.cells[ti] !== Material.WATER) break;
      }
    }
  }

  private updateCellUp(x: number, y: number, stamp: number): void {
    const i = y * GRID_W + x;
    if (this.updated[i] === stamp) return;
    const mat = this.cells[i] as Material;
    if (mat !== Material.FIRE && mat !== Material.STEAM) return;

    if (mat === Material.FIRE) {
      // Lifetime decay
      if (this.life[i] <= 1) {
        this.cells[i] = Material.EMPTY;
        this.life[i] = 0;
        return;
      }
      this.life[i]--;

      // Check reactions with neighbors
      const dirs = [
        [0, -1],
        [-1, 0],
        [1, 0],
        [0, 1],
      ];
      for (let d = 0; d < 4; d++) {
        const nx = x + dirs[d][0];
        const ny = y + dirs[d][1];
        if (!this.inBounds(nx, ny)) continue;
        const ni = ny * GRID_W + nx;
        const nMat = this.cells[ni] as Material;
        if (nMat === Material.WATER) {
          this.cells[ni] = Material.STEAM;
          this.life[ni] = 140;
          this.cells[i] = Material.EMPTY;
          this.life[i] = 0;
          return;
        }
        if (nMat === Material.RESIDUE) {
          // 25% conversion to BURNT_RESIDUE, 75% dissipates
          if (this.rand() < 0.25) {
            this.cells[ni] = Material.BURNT_RESIDUE;
            this.life[ni] = 0;
          } else {
            this.cells[ni] = Material.EMPTY;
            this.life[ni] = 0;
          }
          this.updated[ni] = stamp;
          this.callbacks.onReaction?.('burn');
          return;
        }
        if (nMat === Material.SEED) {
          this.cells[ni] = Material.FIRE;
          this.life[ni] = 15;
          this.updated[ni] = stamp;
          return;
        }
      }

      // Rise upward with slight flicker
      const dx = this.randInt(3) - 1;
      const ny = y - 1;
      const nx = x + dx;
      if (this.inBounds(nx, ny) && !this.isSolidBlocked(nx, ny) && this.cells[ny * GRID_W + nx] === Material.EMPTY) {
        this.swapCells(x, y, nx, ny, stamp);
      }
    } else if (mat === Material.STEAM) {
      if (this.life[i] <= 1) {
        // Condense back to water
        this.cells[i] = Material.WATER;
        this.life[i] = 0;
        return;
      }
      this.life[i]--;

      const dx = this.randInt(3) - 1;
      const ny = y - 1;
      const nx = x + dx;
      if (this.inBounds(nx, ny) && !this.isSolidBlocked(nx, ny) && this.cells[ny * GRID_W + nx] === Material.EMPTY) {
        this.swapCells(x, y, nx, ny, stamp);
      } else if (ny >= 0 && this.isSolidBlocked(x, ny) && this.rand() < 0.08) {
        // Condense on cool ceiling
        this.cells[i] = Material.WATER;
        this.life[i] = 0;
      }
    }
  }

  private stepProjectiles(): void {
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      p.vy += 0.14; // gravity
      const nextX = p.x + p.vx;
      const nextY = p.y + p.vy;
      const gx = Math.floor(nextX);
      const gy = Math.floor(nextY);

      if (!this.inBounds(gx, gy)) {
        this.projectiles.splice(i, 1);
        continue;
      }

      const hitSolid = this.isSolidBlocked(gx, gy);
      const cellMat = this.cells[gy * GRID_W + gx] as Material;
      if (hitSolid || (cellMat !== Material.EMPTY && cellMat !== Material.FIRE && cellMat !== Material.STEAM)) {
        // Deposit at previous position
        const px = Math.floor(p.x);
        const py = Math.floor(p.y);
        if (this.inBounds(px, py) && !this.isSolidBlocked(px, py) && this.cells[py * GRID_W + px] === Material.EMPTY) {
          const idx = py * GRID_W + px;
          this.cells[idx] = p.mat;
          this.noise[idx] = p.noise;
        } else {
          // Try nearby empty cell
          const offsets = [
            [0, -1],
            [-1, 0],
            [1, 0],
            [-1, -1],
            [1, -1],
          ];
          for (const [ox, oy] of offsets) {
            const tx = px + ox;
            const ty = py + oy;
            if (this.inBounds(tx, ty) && !this.isSolidBlocked(tx, ty) && this.cells[ty * GRID_W + tx] === Material.EMPTY) {
              const idx = ty * GRID_W + tx;
              this.cells[idx] = p.mat;
              this.noise[idx] = p.noise;
              break;
            }
          }
        }
        this.projectiles.splice(i, 1);
      } else {
        p.x = nextX;
        p.y = nextY;
      }
    }
  }

  private stepMachines(): void {
    const pumps: Array<{ tx: number; ty: number }> = [];

    for (let ty = 0; ty < TILES_H; ty++) {
      for (let tx = 0; tx < TILES_W; tx++) {
        const tile = this.machines[ty * TILES_W + tx];
        if (tile.type === MachineType.NONE) continue;

        const x0 = tx * TILE_SIZE;
        const y0 = ty * TILE_SIZE;

        switch (tile.type) {
          case MachineType.CONVEYOR: {
            if ((this.tick & 1) !== 0) break;
            const topY = y0 - 1;
            if (topY < 0) break;
            const startX = tile.dir === 1 ? x0 + TILE_SIZE - 1 : x0;
            const endX = tile.dir === 1 ? x0 - 1 : x0 + TILE_SIZE;
            const stepX = tile.dir === 1 ? -1 : 1;
            for (let x = startX; x !== endX; x += stepX) {
              const i = topY * GRID_W + x;
              const mat = this.cells[i] as Material;
              if (isSolidMovable(mat)) {
                const nx = x + tile.dir;
                if (this.inBounds(nx, topY) && !this.isSolidBlocked(nx, topY)) {
                  const ni = topY * GRID_W + nx;
                  if (this.cells[ni] === Material.EMPTY || this.cells[ni] === Material.WATER) {
                    const tmp = this.cells[ni];
                    this.cells[ni] = mat;
                    this.cells[i] = tmp;
                    tile.activeTick = this.tick;
                  }
                }
              }
            }
            break;
          }

          case MachineType.SHAKER: {
            const topY = y0 - 1;
            const botY = y0 + TILE_SIZE;
            if (topY < 0) break;

            // Side output coordinates along diagonal
            const outX = tile.dir === 1 ? x0 + TILE_SIZE : x0 - 1;
            let openOutY = -1;
            for (const candY of [y0 - 1, y0, y0 + 1]) {
              if (this.inBounds(outX, candY) && !this.isSolidBlocked(outX, candY)) {
                const om = this.cells[candY * GRID_W + outX] as Material;
                if (om === Material.EMPTY || om === Material.WATER) {
                  openOutY = candY;
                  break;
                }
              }
            }
            tile.clogged = openOutY === -1;

            for (let dx = 0; dx < TILE_SIZE; dx++) {
              const x = x0 + dx;
              const ti = topY * GRID_W + x;
              const mat = this.cells[ti] as Material;
              if (mat === Material.EMPTY) continue;

              // Gold falls straight through the grate
              if (mat === Material.GOLD) {
                if (this.inBounds(x, botY) && !this.isSolidBlocked(x, botY)) {
                  const bi = botY * GRID_W + x;
                  if (this.cells[bi] === Material.EMPTY || this.cells[bi] === Material.WATER) {
                    const tmp = this.cells[bi];
                    this.cells[bi] = Material.GOLD;
                    this.cells[ti] = tmp;
                    tile.activeTick = this.tick;
                  }
                }
                continue;
              }

              // Wet Sand / Wet Seed separation
              if (mat === Material.WET_SAND || mat === Material.WET_SEED) {
                if (tile.clogged) continue; // Clogged until side output cleared!
                const goldChance = mat === Material.WET_SEED ? 0.4 : 0.25;
                if (this.rand() < goldChance) {
                  // Needs space below for Gold AND side for Residue
                  if (this.inBounds(x, botY) && !this.isSolidBlocked(x, botY)) {
                    const bi = botY * GRID_W + x;
                    if (this.cells[bi] === Material.EMPTY || this.cells[bi] === Material.WATER) {
                      this.cells[bi] = Material.GOLD;
                      this.cells[ti] = Material.EMPTY;
                      this.cells[openOutY * GRID_W + outX] = Material.RESIDUE;
                      tile.activeTick = this.tick;
                      this.callbacks.onReaction?.('shaker');
                      // Re-check openOutY for next dx
                      openOutY = -1;
                      for (const candY of [y0 - 1, y0, y0 + 1]) {
                        if (this.inBounds(outX, candY) && !this.isSolidBlocked(outX, candY)) {
                          const om = this.cells[candY * GRID_W + outX] as Material;
                          if (om === Material.EMPTY || om === Material.WATER) {
                            openOutY = candY;
                            break;
                          }
                        }
                      }
                      tile.clogged = openOutY === -1;
                    }
                  }
                } else {
                  this.cells[ti] = Material.EMPTY;
                  this.cells[openOutY * GRID_W + outX] = Material.RESIDUE;
                  tile.activeTick = this.tick;
                  this.callbacks.onReaction?.('shaker');
                  openOutY = -1;
                  for (const candY of [y0 - 1, y0, y0 + 1]) {
                    if (this.inBounds(outX, candY) && !this.isSolidBlocked(outX, candY)) {
                      const om = this.cells[candY * GRID_W + outX] as Material;
                      if (om === Material.EMPTY || om === Material.WATER) {
                        openOutY = candY;
                        break;
                      }
                    }
                  }
                  tile.clogged = openOutY === -1;
                }
                continue;
              }

              // Other powders (Residue, Sand, Dirt) get kicked off sideways
              if (isSolidMovable(mat) && openOutY !== -1) {
                this.cells[ti] = Material.EMPTY;
                this.cells[openOutY * GRID_W + outX] = mat;
                tile.activeTick = this.tick;
                openOutY = -1;
              }
            }
            break;
          }

          case MachineType.COLLECTOR: {
            // Check grounded
            let isGrounded = ty === TILES_H - 1;
            if (!isGrounded) {
              const belowY = y0 + TILE_SIZE;
              for (let dx = 0; dx < TILE_SIZE; dx++) {
                if (this.isSolidBlocked(x0 + dx, belowY)) {
                  isGrounded = true;
                  break;
                }
              }
            }
            tile.grounded = isGrounded;
            if (!isGrounded) break;

            // Absorb GOLD touching top or sides of collector
            for (let dx = 0; dx < TILE_SIZE; dx++) {
              const x = x0 + dx;
              const topY = y0 - 1;
              if (topY >= 0 && this.cells[topY * GRID_W + x] === Material.GOLD) {
                this.cells[topY * GRID_W + x] = Material.EMPTY;
                tile.activeTick = this.tick;
                this.callbacks.onGoldCollected?.(x, topY);
              }
            }
            for (let dy = 0; dy < TILE_SIZE; dy++) {
              const y = y0 + dy;
              for (const sx of [x0 - 1, x0 + TILE_SIZE]) {
                if (this.inBounds(sx, y) && this.cells[y * GRID_W + sx] === Material.GOLD) {
                  this.cells[y * GRID_W + sx] = Material.EMPTY;
                  tile.activeTick = this.tick;
                  this.callbacks.onGoldCollected?.(sx, y);
                }
              }
            }
            break;
          }

          case MachineType.LAUNCHER: {
            if (this.tick % 3 !== 0 || this.projectiles.length >= 256) break;
            let launched = false;
            // Scan top and sides for a movable powder
            for (let dx = 0; dx < TILE_SIZE && !launched; dx++) {
              const x = x0 + dx;
              const y = y0 - 1;
              if (y >= 0) {
                const i = y * GRID_W + x;
                const mat = this.cells[i] as Material;
                if (isSolidMovable(mat)) {
                  this.cells[i] = Material.EMPTY;
                  this.projectiles.push({
                    x: x + 0.5,
                    y: y - 0.5,
                    vx: tile.dir * (1.35 + this.rand() * 0.4),
                    vy: -(2.35 + this.rand() * 0.45),
                    mat,
                    noise: this.noise[i],
                  });
                  tile.activeTick = this.tick;
                  launched = true;
                }
              }
            }
            if (!launched) {
              for (let dy = 0; dy < TILE_SIZE && !launched; dy++) {
                const y = y0 + dy;
                for (const sx of [x0 - 1, x0 + TILE_SIZE]) {
                  if (this.inBounds(sx, y)) {
                    const i = y * GRID_W + sx;
                    const mat = this.cells[i] as Material;
                    if (isSolidMovable(mat)) {
                      this.cells[i] = Material.EMPTY;
                      this.projectiles.push({
                        x: x0 + TILE_SIZE / 2,
                        y: y0 - 1,
                        vx: tile.dir * (1.35 + this.rand() * 0.4),
                        vy: -(2.35 + this.rand() * 0.45),
                        mat,
                        noise: this.noise[i],
                      });
                      tile.activeTick = this.tick;
                      launched = true;
                      break;
                    }
                  }
                }
              }
            }
            break;
          }

          case MachineType.FILTER: {
            const topY = y0 - 1;
            const botY = y0 + TILE_SIZE;
            if (topY < 0 || botY >= GRID_H) break;
            for (let dx = 0; dx < TILE_SIZE; dx++) {
              const x = x0 + dx;
              const ti = topY * GRID_W + x;
              const mat = this.cells[ti] as Material;
              if (mat === Material.EMPTY || MATERIALS[mat].state === MaterialState.STATIC) continue;
              const passes =
                tile.filterMode === 'ALLOW'
                  ? mat === tile.filterMaterial
                  : mat !== tile.filterMaterial;
              if (passes && !this.isSolidBlocked(x, botY)) {
                const bi = botY * GRID_W + x;
                if (this.cells[bi] === Material.EMPTY) {
                  this.cells[bi] = mat;
                  this.cells[ti] = Material.EMPTY;
                  tile.activeTick = this.tick;
                }
              }
            }
            break;
          }

          case MachineType.PUMP: {
            pumps.push({ tx, ty });
            break;
          }

          case MachineType.BURNER: {
            if (this.tick % 4 !== 0) break;
            const topY = y0 - 1;
            if (topY < 0) break;
            const dx = this.randInt(TILE_SIZE);
            const x = x0 + dx;
            const ti = topY * GRID_W + x;
            if (this.cells[ti] === Material.EMPTY) {
              this.cells[ti] = Material.FIRE;
              this.life[ti] = 18 + this.randInt(16);
              tile.activeTick = this.tick;
            }
            break;
          }

          case MachineType.KINETIC_PRESS: {
            const topY = y0 - 1;
            const botY = y0 + TILE_SIZE;
            if (topY < 0 || botY >= GRID_H) break;
            for (let dx = 0; dx < TILE_SIZE; dx++) {
              const x = x0 + dx;
              const ti = topY * GRID_W + x;
              if (this.cells[ti] === Material.BURNT_RESIDUE) {
                const x2 = dx + 1 < TILE_SIZE ? x + 1 : x - 1;
                if (
                  !this.isSolidBlocked(x, botY) &&
                  !this.isSolidBlocked(x2, botY) &&
                  (this.cells[botY * GRID_W + x] === Material.EMPTY || this.cells[botY * GRID_W + x] === Material.WATER) &&
                  (this.cells[botY * GRID_W + x2] === Material.EMPTY || this.cells[botY * GRID_W + x2] === Material.WATER)
                ) {
                  this.cells[ti] = Material.EMPTY;
                  this.cells[botY * GRID_W + x] = Material.GOLD;
                  this.cells[botY * GRID_W + x2] = Material.SEED;
                  tile.activeTick = this.tick;
                  this.callbacks.onReaction?.('press');
                }
              }
            }
            break;
          }

          case MachineType.WATER_SOURCE: {
            if (this.tick % 5 !== 0) break;
            const botY = y0 + TILE_SIZE;
            if (botY >= GRID_H) break;
            const x = x0 + 1 + this.randInt(2);
            if (!this.isSolidBlocked(x, botY) && this.cells[botY * GRID_W + x] === Material.EMPTY) {
              this.cells[botY * GRID_W + x] = Material.WATER;
              tile.activeTick = this.tick;
            }
            break;
          }
        }
      }
    }

    // Process Pump -> Pipe -> Liquid Vent network
    if (pumps.length > 0 && (this.tick & 1) === 0) {
      for (const pump of pumps) {
        this.processPump(pump.tx, pump.ty);
      }
    }
  }

  private processPump(ptx: number, pty: number): void {
    const px0 = ptx * TILE_SIZE;
    const py0 = pty * TILE_SIZE;
    // Find a WATER pixel touching the pump
    let waterIdx = -1;
    for (let dy = -1; dy <= TILE_SIZE && waterIdx === -1; dy++) {
      for (let dx = -1; dx <= TILE_SIZE && waterIdx === -1; dx++) {
        if (dx >= 0 && dx < TILE_SIZE && dy >= 0 && dy < TILE_SIZE) continue;
        const x = px0 + dx;
        const y = py0 + dy;
        if (this.inBounds(x, y) && this.cells[y * GRID_W + x] === Material.WATER) {
          waterIdx = y * GRID_W + x;
        }
      }
    }
    if (waterIdx === -1) return;

    // BFS through PIPE tiles to find a LIQUID_VENT with open output
    const visited = new Uint8Array(TILES_W * TILES_H);
    const queue: number[] = [pty * TILES_W + ptx];
    visited[pty * TILES_W + ptx] = 1;

    while (queue.length > 0) {
      const curr = queue.shift()!;
      const cx = curr % TILES_W;
      const cy = (curr / TILES_W) | 0;

      const neighbors = [
        [cx + 1, cy],
        [cx - 1, cy],
        [cx, cy + 1],
        [cx, cy - 1],
      ];
      for (const [nx, ny] of neighbors) {
        if (nx < 0 || nx >= TILES_W || ny < 0 || ny >= TILES_H) continue;
        const ni = ny * TILES_W + nx;
        if (visited[ni]) continue;
        const nt = this.machines[ni];
        if (nt.type === MachineType.PIPE) {
          visited[ni] = 1;
          queue.push(ni);
        } else if (nt.type === MachineType.LIQUID_VENT) {
          visited[ni] = 1;
          // Try to emit water below or beside vent
          const vx0 = nx * TILE_SIZE;
          const vy0 = ny * TILE_SIZE;
          const botY = vy0 + TILE_SIZE;
          for (let dx = 1; dx <= 2; dx++) {
            const ox = vx0 + dx;
            if (this.inBounds(ox, botY) && !this.isSolidBlocked(ox, botY) && this.cells[botY * GRID_W + ox] === Material.EMPTY) {
              this.cells[waterIdx] = Material.EMPTY;
              this.cells[botY * GRID_W + ox] = Material.WATER;
              this.machines[pty * TILES_W + ptx].activeTick = this.tick;
              nt.activeTick = this.tick;
              return;
            }
          }
        }
      }
    }
  }

  /** Render cellular automata pixels into this.pixels */
  renderPixels(): void {
    const len = GRID_W * GRID_H;
    const t = this.tick;
    for (let i = 0; i < len; i++) {
      const mat = this.cells[i] as Material;
      this.pixels[i] = pixelColorFor(mat, this.noise[i], t);
    }

    // Draw airborne projectiles into pixel buffer
    for (const p of this.projectiles) {
      const gx = Math.floor(p.x);
      const gy = Math.floor(p.y);
      if (this.inBounds(gx, gy)) {
        this.pixels[gy * GRID_W + gx] = pixelColorFor(p.mat, p.noise, t);
      }
    }

    // Subtle background pipe tint on empty cells
    for (let ty = 0; ty < TILES_H; ty++) {
      for (let tx = 0; tx < TILES_W; tx++) {
        const m = this.machines[ty * TILES_W + tx];
        if (m.type === MachineType.PIPE) {
          const x0 = tx * TILE_SIZE;
          const y0 = ty * TILE_SIZE;
          for (let dy = 1; dy <= 2; dy++) {
            for (let dx = 1; dx <= 2; dx++) {
              const idx = (y0 + dy) * GRID_W + (x0 + dx);
              if (this.cells[idx] === Material.EMPTY) {
                this.pixels[idx] = packColor(24, 78, 102, 255);
              }
            }
          }
        }
      }
    }
  }
}
