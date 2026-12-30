import { ClimateSystem } from '../game/climate';
import { AirFields } from './fields';
import { FLAME_TEMP_C, stepFireWaterExtinguish } from './fireExtinguish';
import {
  canWaterBoilInContact,
  getWaterColumnDepth,
  getWaterDepthBoilRateMultiplier,
  ICE_MELT_TEMP_C,
  resolveIcePhaseChange,
  resolveWaterFreezePhaseChange,
} from './waterBoiling';
import { MOLTEN_METAL_MELT_TEMP_C, stepMoltenMetalWaterTransfer } from './moltenMetal';
import { applyDeltaToAbgr, getDeterministicMicroShade } from '../ui/renderDetails';
import { canPassDiagonalCorner } from './cornerSeal';
import { SimScheduler } from './scheduler';
import { getGoldPanningYieldChance } from './goldPanning';
import {
  computeSlagSplitOnSmelt,
  computeSluiceCaptureEfficiency,
  ELECTROLYSIS_POWER_W,
  GOLD_FREEZE_TEMP_C,
  ROCK_CRUSHER_POWER_W,
  SLAG_FREEZE_TEMP_C,
  SLUICE_MAX_STORED_GOLD,
  stepElectrolysisRate,
} from './goldRefining';
import { traceWireNetwork, WireNetworkTraceResult } from './wireLayer';
import {
  createDirtToSandAccumulator,
  DIRT_WATER_SOAK_TICKS,
  stepDirtWaterSoak,
} from '../game/dirtWoodRules';
import { stepWaterMotion } from './waterConvection';
import { stepStoneMillProgress } from './stoneMill';
import { GRINDER_MAX_WATTS, stepGrinderProgress } from './grinder';
import { stepSandGoldEntry } from './sandGoldEntry';
import {
  CostMap,
  GRID_H,
  GRID_W,
  MachineTile,
  MachineType,
  MachineRotation,
  TILE_SIZE,
  TILES_H,
  TILES_W,
  createEmptyMachineTile,
  getRotatedMachineDimensions,
  isMachineSolid,
  isPowerConnectableMachine,
} from './machines';
import {
  COLOR_LUT,
  MATERIALS,
  Material,
  MaterialState,
  isDiggable,
  isSolidMovable,
  packColor,
  pixelColorFor,
} from './materials';
import {
  evaluateSteamCellState,
  isCondensableSolidMaterial,
  MistMoteBuffer,
} from './vaporCondensation';

export const CHUNK_SIZE = 32;
export const CHUNKS_W = GRID_W / CHUNK_SIZE; // 75
export const CHUNKS_H = GRID_H / CHUNK_SIZE; // 42
export const MACHINE_CHUNK_TILES = 32;
export const MACHINE_CHUNKS_W = Math.ceil(TILES_W / MACHINE_CHUNK_TILES); // 19
export const MACHINE_CHUNKS_H = Math.ceil(TILES_H / MACHINE_CHUNK_TILES); // 15

export const MINIMAP_W = 200;
export const MINIMAP_H = 112;
export const MINIMAP_SCALE = 12; // 200 * 12 = 2400, 112 * 12 = 1344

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
  onPressureLeak?: () => void;
  onRupture?: (x: number, y: number) => void;
}

export class SandEngine {
  readonly width = GRID_W;
  readonly height = GRID_H;
  readonly tilesW = TILES_W;
  readonly tilesH = TILES_H;

  cells: Uint8Array;
  temp: Int16Array;
  life: Uint8Array;
  fireWaterExposure: Float32Array;
  noise: Uint8Array;
  updated: Uint8Array;
  machines: MachineTile[];
  projectiles: Projectile[] = [];

  chunkActive: Uint8Array;
  chunkNext: Uint8Array;
  chunkMachineCount: Uint16Array;
  wires: Uint8Array;

  minimapPixels: Uint32Array;
  private minimapScanRow = 0;
  air: AirFields;

  tick = 0;
  scheduler = new SimScheduler();
  readonly mistMotes = new MistMoteBuffer();
  private condensationsThisTick = 0;
  lastSimCoreMs = 0;
  lastSimSecondaryMs = 0;
  lastActiveCells = 0;
  panningLevel = 0;
  private rngState = 1337;
  private dirtSoakState = createDirtToSandAccumulator();
  callbacks: SimulationCallbacks = {};

  constructor() {
    const len = GRID_W * GRID_H;
    this.cells = new Uint8Array(len);
    this.temp = new Int16Array(len);
    this.temp.fill(15);
    this.life = new Uint8Array(len);
    this.fireWaterExposure = new Float32Array(len);
    this.noise = new Uint8Array(len);
    this.updated = new Uint8Array(len);
    this.air = new AirFields();

    for (let i = 0; i < len; i++) {
      this.noise[i] = (this.randInt(256)) & 0xff;
    }

    this.machines = new Array(TILES_W * TILES_H);
    this.wires = new Uint8Array(TILES_W * TILES_H);
    for (let i = 0; i < this.machines.length; i++) {
      this.machines[i] = createEmptyMachineTile();
    }

    const numChunks = CHUNKS_W * CHUNKS_H;
    this.chunkActive = new Uint8Array(numChunks);
    this.chunkNext = new Uint8Array(numChunks);
    this.chunkMachineCount = new Uint16Array(numChunks);
    this.machineChunkDirty = new Uint8Array(MACHINE_CHUNKS_W * MACHINE_CHUNKS_H);
    this.machineChunkDirty.fill(1);

    this.minimapPixels = new Uint32Array(MINIMAP_W * MINIMAP_H);
  }

  readonly machineChunkDirty: Uint8Array;

  markMachineChunkDirty(tx: number, ty: number): void {
    const mcx = Math.max(0, Math.min(MACHINE_CHUNKS_W - 1, (tx / MACHINE_CHUNK_TILES) | 0));
    const mcy = Math.max(0, Math.min(MACHINE_CHUNKS_H - 1, (ty / MACHINE_CHUNK_TILES) | 0));
    this.machineChunkDirty[mcy * MACHINE_CHUNKS_W + mcx] = 1;
  }

  markAllMachineChunksDirty(): void {
    this.machineChunkDirty.fill(1);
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

  wakeChunkAtPixel(x: number, y: number): void {
    if (x < 0 || x >= GRID_W || y < 0 || y >= GRID_H) return;
    const cx = (x / CHUNK_SIZE) | 0;
    const cy = (y / CHUNK_SIZE) | 0;
    this.chunkNext[cy * CHUNKS_W + cx] = 1;
    const lx = x % CHUNK_SIZE;
    const ly = y % CHUNK_SIZE;
    if (lx <= 1 && cx > 0) this.chunkNext[cy * CHUNKS_W + cx - 1] = 1;
    if (lx >= CHUNK_SIZE - 2 && cx + 1 < CHUNKS_W) this.chunkNext[cy * CHUNKS_W + cx + 1] = 1;
    if (ly <= 1 && cy > 0) this.chunkNext[(cy - 1) * CHUNKS_W + cx] = 1;
    if (ly >= CHUNK_SIZE - 2 && cy + 1 < CHUNKS_H) this.chunkNext[(cy + 1) * CHUNKS_W + cx] = 1;
  }

  wakeAllChunks(): void {
    this.chunkNext.fill(1);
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
    this.wakeChunkAtPixel(x, y);
  }

  setCellQuiet(x: number, y: number, mat: Material, lifeVal = 0): void {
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

  placeMachine(
    tx: number,
    ty: number,
    type: MachineType,
    dir: -1 | 1 = 1,
    paidMaterials: CostMap = {},
    rotation: MachineRotation = 0
  ): boolean {
    const { w, h } = getRotatedMachineDimensions(type, rotation);
    if (tx < 0 || ty < 0 || tx + w > TILES_W || ty + h > TILES_H) return false;

    if (w > 1 || h > 1) {
      for (let dy = 0; dy < h; dy++) {
        for (let dx = 0; dx < w; dx++) {
          if (this.machines[(ty + dy) * TILES_W + (tx + dx)].type !== MachineType.NONE) {
            return false;
          }
        }
      }
    }
    for (let dy = 0; dy < h; dy++) {
      for (let dx = 0; dx < w; dx++) {
        const occ = this.machines[(ty + dy) * TILES_W + (tx + dx)];
        if (occ && occ.type === MachineType.RESEARCH_SINK) return false;
      }
    }

    for (let dy = 0; dy < h; dy++) {
      for (let dx = 0; dx < w; dx++) {
        const curTx = tx + dx;
        const curTy = ty + dy;
        const tile = this.machines[curTy * TILES_W + curTx];
        const wasEmpty = tile.type === MachineType.NONE;
        tile.type = type;
        tile.dir = dir;
        tile.rotation = rotation;
        tile.anchorDx = dx;
        tile.anchorDy = dy;
        tile.clogged = false;
        tile.paidMaterials = dx === 0 && dy === 0 ? { ...paidMaterials } : {};
        tile.activeTick = -100;

        const x0 = curTx * TILE_SIZE;
        const y0 = curTy * TILE_SIZE;
        if (wasEmpty && type !== MachineType.NONE) {
          const cx = (x0 / CHUNK_SIZE) | 0;
          const cy = (y0 / CHUNK_SIZE) | 0;
          this.chunkMachineCount[cy * CHUNKS_W + cx]++;
        }

        if (type !== MachineType.NONE && isMachineSolid(type)) {
          for (let pdy = 0; pdy < TILE_SIZE; pdy++) {
            for (let pdx = 0; pdx < TILE_SIZE; pdx++) {
              const i = (y0 + pdy) * GRID_W + (x0 + pdx);
              if (this.cells[i] !== Material.BEDROCK) {
                this.cells[i] = Material.EMPTY;
                this.life[i] = 0;
              }
            }
          }
        }
        this.wakeChunkAtPixel(x0, y0);
        this.markMachineChunkDirty(curTx, curTy);
      }
    }
    return true;
  }

  removeMachine(tx: number, ty: number): { type: MachineType; paidMaterials: CostMap; storedGold?: number } | null {
    if (tx < 0 || tx >= TILES_W || ty < 0 || ty >= TILES_H) return null;
    const clicked = this.machines[ty * TILES_W + tx];
    if (clicked.type === MachineType.NONE) return null;

    const ax = Math.max(0, tx - (clicked.anchorDx ?? 0));
    const ay = Math.max(0, ty - (clicked.anchorDy ?? 0));
    const anchor = this.machines[ay * TILES_W + ax];
    const type = anchor.type !== MachineType.NONE ? anchor.type : clicked.type;
    if (type === MachineType.RESEARCH_SINK) return null;
    const storedGold = type === MachineType.GOLD_BASIN ? Math.max(0, Math.floor(anchor.storedGold ?? 0)) : 0;
    const info = {
      type,
      paidMaterials: { ...(anchor.type !== MachineType.NONE ? anchor.paidMaterials : clicked.paidMaterials) },
      storedGold,
    };
    const { w, h } = getRotatedMachineDimensions(type, anchor.rotation ?? clicked.rotation ?? 0);

    for (let dy = 0; dy < h; dy++) {
      for (let dx = 0; dx < w; dx++) {
        const curTx = ax + dx;
        const curTy = ay + dy;
        if (curTx < 0 || curTx >= TILES_W || curTy < 0 || curTy >= TILES_H) continue;
        const t = this.machines[curTy * TILES_W + curTx];
        if (t.type !== type) continue;
        this.machines[curTy * TILES_W + curTx] = createEmptyMachineTile();
        const x0 = curTx * TILE_SIZE;
        const y0 = curTy * TILE_SIZE;
        const cx = (x0 / CHUNK_SIZE) | 0;
        const cy = (y0 / CHUNK_SIZE) | 0;
        if (this.chunkMachineCount[cy * CHUNKS_W + cx] > 0) {
          this.chunkMachineCount[cy * CHUNKS_W + cx]--;
        }
        this.wakeChunkAtPixel(x0, y0);
        this.markMachineChunkDirty(curTx, curTy);
      }
    }
    return info;
  }

  getTotalBasinGold(): number {
    let total = 0;
    for (let i = 0; i < this.machines.length; i++) {
      const m = this.machines[i];
      if (m.type === MachineType.GOLD_BASIN && m.anchorDx === 0 && m.anchorDy === 0) {
        const g = m.storedGold ?? 0;
        if (Number.isFinite(g) && g > 0) total += Math.floor(g);
      }
    }
    return total;
  }

  deductBasinGold(amount: number): boolean {
    if (!Number.isFinite(amount) || amount <= 0) return true;
    const cost = Math.floor(amount);
    if (this.getTotalBasinGold() < cost) return false;
    let remaining = cost;
    for (let i = 0; i < this.machines.length; i++) {
      const m = this.machines[i];
      if (m.type === MachineType.GOLD_BASIN && m.anchorDx === 0 && m.anchorDy === 0) {
        const cur = Number.isFinite(m.storedGold) && m.storedGold! > 0 ? Math.floor(m.storedGold!) : 0;
        if (cur <= 0) continue;
        const take = Math.min(cur, remaining);
        m.storedGold = cur - take;
        remaining -= take;
        if (remaining <= 0) break;
      }
    }
    return remaining === 0;
  }

  hasWire(tx: number, ty: number): boolean {
    if (tx < 0 || tx >= TILES_W || ty < 0 || ty >= TILES_H) return false;
    return this.wires[ty * TILES_W + tx] === 1;
  }

  /**
   * Places a wire in the dedicated background wiring sub-layer without overwriting
   * or unsealing foreground solid blocks (concrete, stone, dirt, or machines).
   */
  placeWire(tx: number, ty: number): boolean {
    if (tx < 0 || tx >= TILES_W || ty < 0 || ty >= TILES_H) return false;
    const ti = ty * TILES_W + tx;
    if (this.wires[ti] === 1) return false;
    this.wires[ti] = 1;
    this.markMachineChunkDirty(tx, ty);
    return true;
  }

  removeWire(tx: number, ty: number): boolean {
    if (tx < 0 || tx >= TILES_W || ty < 0 || ty >= TILES_H) return false;
    const ti = ty * TILES_W + tx;
    if (this.wires[ti] === 0) return false;
    this.wires[ti] = 0;
    this.markMachineChunkDirty(tx, ty);
    return true;
  }

  hasPowerConnectionAt(tx: number, ty: number): boolean {
    if (tx < 0 || tx >= TILES_W || ty < 0 || ty >= TILES_H) return false;
    const ti = ty * TILES_W + tx;
    if (this.wires[ti] === 1) return true;
    return isPowerConnectableMachine(this.machines[ti].type);
  }

  tracePowerNetworkFrom(tx: number, ty: number): WireNetworkTraceResult {
    return traceWireNetwork(
      {
        tilesW: TILES_W,
        tilesH: TILES_H,
        wires: this.wires,
        isPowerNode: (x, y) => isPowerConnectableMachine(this.machines[y * TILES_W + x].type),
        isSinkNode: (x, y) => this.machines[y * TILES_W + x].type === MachineType.RESEARCH_SINK,
        isProducerNode: (x, y) => {
          const t = this.machines[y * TILES_W + x].type;
          return (
            t === MachineType.HAND_CRANK ||
            t === MachineType.WATERWHEEL ||
            t === MachineType.WIND_TURBINE ||
            t === MachineType.STEAM_TURBINE
          );
        },
      },
      tx,
      ty
    );
  }

  lastDugIndices: number[] = [];

  /** Dig particles in a circular radius, optionally restricted to a single material */
  digCircle(
    cx: number,
    cy: number,
    radius: number,
    onlyMat: Material | null = null
  ): Material[] {
    const collected: Material[] = [];
    this.lastDugIndices = [];
    const r2 = radius * radius;
    const x0 = Math.max(0, Math.floor(cx - radius));
    const x1 = Math.min(GRID_W - 1, Math.ceil(cx + radius));
    const y0 = Math.max(0, Math.floor(cy - radius));
    const y1 = Math.min(GRID_H - 1, Math.ceil(cy + radius));

    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const dx = x - cx;
        const dy = y - cy;
        if (dx * dx + dy * dy > r2) continue;
        const tx = Math.floor(x / TILE_SIZE);
        const ty = Math.floor(y / TILE_SIZE);
        if (this.machines[ty * TILES_W + tx]?.type === MachineType.RESEARCH_SINK) continue;
        const i = y * GRID_W + x;
        const mat = this.cells[i] as Material;
        if (onlyMat !== null && mat !== onlyMat) continue;
        if (isDiggable(mat)) {
          collected.push(mat);
          this.lastDugIndices.push(i);
          this.cells[i] = Material.EMPTY;
          this.life[i] = 0;
          this.wakeChunkAtPixel(x, y);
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
          this.wakeChunkAtPixel(x, y);
          dumped++;
        }
      }
    }
    return dumped;
  }

  step(
    viewMinX = 0,
    viewMinY = 0,
    viewMaxX = GRID_W,
    viewMaxY = GRID_H,
    climate?: ClimateSystem
  ): void {
    this.tick++;
    const stamp = (this.tick & 1) + 1;
    const { runSecondary } = this.scheduler.advanceTick();
    const tCore0 = performance.now();

    // Wake chunks in the visible viewport (+1 chunk margin) and chunks with machines
    const cMinX = Math.max(0, Math.floor(viewMinX / CHUNK_SIZE) - 1);
    const cMaxX = Math.min(CHUNKS_W - 1, Math.floor(viewMaxX / CHUNK_SIZE) + 1);
    const cMinY = Math.max(0, Math.floor(viewMinY / CHUNK_SIZE) - 1);
    const cMaxY = Math.min(CHUNKS_H - 1, Math.floor(viewMaxY / CHUNK_SIZE) + 1);

    for (let cy = cMinY; cy <= cMaxY; cy++) {
      for (let cx = cMinX; cx <= cMaxX; cx++) {
        this.chunkNext[cy * CHUNKS_W + cx] = 1;
      }
    }

    let activeChunks = 0;
    for (let i = 0; i < this.chunkActive.length; i++) {
      if (this.chunkMachineCount[i] > 0) this.chunkNext[i] = 1;
      this.chunkActive[i] = this.chunkNext[i];
      if (this.chunkActive[i] !== 0) activeChunks++;
      this.chunkNext[i] = 0;
    }
    this.lastActiveCells = activeChunks * CHUNK_SIZE * CHUNK_SIZE;

    const txMin = Math.floor(viewMinX / TILE_SIZE) - 10;
    const tyMin = Math.floor(viewMinY / TILE_SIZE) - 10;
    const txMax = Math.ceil(viewMaxX / TILE_SIZE) + 10;
    const tyMax = Math.ceil(viewMaxY / TILE_SIZE) + 10;
    const fallbackClimate = climate ?? new ClimateSystem();

    // Core always-on pass: machines, projectiles, water/powder flow, fire/evaporation, power grid
    this.condensationsThisTick = 0;
    this.mistMotes.step(1 / 60, fallbackClimate.wind * 12);
    this.stepMachines();
    this.stepProjectiles();

    // 1. Bottom-to-top chunked pass for falling powders & liquids
    for (let cy = CHUNKS_H - 1; cy >= 0; cy--) {
      const yStart = cy * CHUNK_SIZE;
      const yEnd = yStart + CHUNK_SIZE - 1;
      const leftToRightChunk = ((cy + this.tick) & 1) === 0;

      for (let cStep = 0; cStep < CHUNKS_W; cStep++) {
        const cx = leftToRightChunk ? cStep : CHUNKS_W - 1 - cStep;
        if (this.chunkActive[cy * CHUNKS_W + cx] === 0) continue;

        const xStart = cx * CHUNK_SIZE;
        const xEnd = xStart + CHUNK_SIZE - 1;
        for (let y = yEnd; y >= yStart; y--) {
          const leftToRight = ((y + this.tick) & 1) === 0;
          if (leftToRight) {
            for (let x = xStart; x <= xEnd; x++) {
              this.updateCellDown(x, y, stamp, climate);
            }
          } else {
            for (let x = xEnd; x >= xStart; x--) {
              this.updateCellDown(x, y, stamp, climate);
            }
          }
        }
      }
    }

    // 2. Top-to-bottom chunked pass for rising gases (FIRE, STEAM, CLOUD)
    for (let cy = 0; cy < CHUNKS_H; cy++) {
      const yStart = cy * CHUNK_SIZE;
      const yEnd = yStart + CHUNK_SIZE - 1;
      const leftToRightChunk = ((cy + this.tick) & 1) === 1;

      for (let cStep = 0; cStep < CHUNKS_W; cStep++) {
        const cx = leftToRightChunk ? cStep : CHUNKS_W - 1 - cStep;
        if (this.chunkActive[cy * CHUNKS_W + cx] === 0) continue;

        const xStart = cx * CHUNK_SIZE;
        const xEnd = xStart + CHUNK_SIZE - 1;
        for (let y = yStart; y <= yEnd; y++) {
          const leftToRight = ((y + this.tick) & 1) === 1;
          if (leftToRight) {
            for (let x = xStart; x <= xEnd; x++) {
              this.updateCellUp(x, y, stamp, climate);
            }
          } else {
            for (let x = xEnd; x >= xStart; x--) {
              this.updateCellUp(x, y, stamp, climate);
            }
          }
        }
      }
    }

    // Always-on core fire/power/machine thermo pass
    this.air.stepWindow(
      txMin,
      tyMin,
      txMax,
      tyMax,
      this.cells,
      this.machines,
      GRID_W,
      fallbackClimate,
      () => this.callbacks.onPressureLeak?.(),
      (rtx, rty) => {
        const m = this.machines[rty * TILES_W + rtx];
        if (m.type !== MachineType.NONE) {
          this.removeMachine(rtx, rty);
        } else {
          const rx0 = rtx * TILE_SIZE;
          const ry0 = rty * TILE_SIZE;
          for (let dy = 0; dy < TILE_SIZE; dy++) {
            for (let dx = 0; dx < TILE_SIZE; dx++) {
              if (this.cells[(ry0 + dy) * GRID_W + (rx0 + dx)] !== Material.BEDROCK) {
                this.cells[(ry0 + dy) * GRID_W + (rx0 + dx)] = Material.STEAM;
                this.life[(ry0 + dy) * GRID_W + (rx0 + dx)] = 90;
              }
            }
          }
        }
        this.wakeChunkAtPixel(rtx * TILE_SIZE, rty * TILE_SIZE);
        this.callbacks.onPressureLeak?.();
        this.callbacks.onRupture?.(rtx * TILE_SIZE + 2, rty * TILE_SIZE + 2);
      },
      false,
      1 / Math.max(10, this.scheduler.simHz),
      undefined,
      (gx, gy) => this.tracePowerNetworkFrom(gx, gy).connectedToSink
    );
    this.lastSimCoreMs = performance.now() - tCore0;

    // Secondary throttled pass: bulk gas equalization, ambient conduction, minimap refresh
    if (runSecondary) {
      const tSec0 = performance.now();
      this.air.stepWindow(
        txMin,
        tyMin,
        txMax,
        tyMax,
        this.cells,
        this.machines,
        GRID_W,
        fallbackClimate,
        () => this.callbacks.onPressureLeak?.(),
        undefined,
        true,
        1 / Math.max(10, this.scheduler.simHz),
        (wtx, wty) => this.wakeChunkAtPixel(wtx * TILE_SIZE, wty * TILE_SIZE),
        (gx, gy) => this.tracePowerNetworkFrom(gx, gy).connectedToSink
      );
      this.refreshMinimapRows(4);
      this.lastSimSecondaryMs = performance.now() - tSec0;
    } else {
      this.lastSimSecondaryMs = 0;
    }
  }

  private isCellSolidBarrier(cx: number, cy: number): boolean {
    if (!this.inBounds(cx, cy)) return true;
    if (this.isSolidBlocked(cx, cy)) return true;
    return MATERIALS[this.cells[cy * GRID_W + cx] as Material].state === MaterialState.STATIC;
  }

  private canMoveDiagonally(x: number, y: number, nx: number, ny: number): boolean {
    return canPassDiagonalCorner(x, y, nx, ny, (cx, cy) => this.isCellSolidBarrier(cx, cy));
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
    if (mover === Material.GOLD && tDef.state === MaterialState.POWDER && targetMat !== Material.GOLD) {
      return this.rand() < 0.12;
    }
    if (
      mDef.state === MaterialState.POWDER &&
      tDef.state === MaterialState.POWDER &&
      (targetMat === Material.LOOSE_STONE ||
        targetMat === Material.CRUSHED_STONE ||
        targetMat === Material.FINE_STONE) &&
      mDef.density > tDef.density
    ) {
      return true;
    }
    return false;
  }

  private isValveBlockedMove(x1: number, y1: number, x2: number, y2: number): boolean {
    const tx1 = (x1 / TILE_SIZE) | 0;
    const ty1 = (y1 / TILE_SIZE) | 0;
    const tx2 = (x2 / TILE_SIZE) | 0;
    const ty2 = (y2 / TILE_SIZE) | 0;
    if (tx1 === tx2 && ty1 === ty2) return false;
    const m1 = this.machines[ty1 * TILES_W + tx1];
    const m2 = this.machines[ty2 * TILES_W + tx2];
    const dtx = tx2 - tx1;
    const dty = ty2 - ty1;
    if (m1 && m1.type === MachineType.ONE_WAY_VALVE) {
      if (m1.valveOpen === false) return true;
      const rot = m1.rotation ?? (m1.dir < 0 ? 2 : 0);
      const fdx = rot === 0 ? 1 : rot === 2 ? -1 : 0;
      const fdy = rot === 1 ? 1 : rot === 3 ? -1 : 0;
      if (dtx !== fdx || dty !== fdy) return true;
    }
    if (m2 && m2.type === MachineType.ONE_WAY_VALVE) {
      if (m2.valveOpen === false) return true;
      const rot = m2.rotation ?? (m2.dir < 0 ? 2 : 0);
      const fdx = rot === 0 ? 1 : rot === 2 ? -1 : 0;
      const fdy = rot === 1 ? 1 : rot === 3 ? -1 : 0;
      if (dtx !== fdx || dty !== fdy) return true;
    }
    return false;
  }

  private swapCells(x1: number, y1: number, x2: number, y2: number, stamp: number): void {
    const i1 = y1 * GRID_W + x1;
    const i2 = y2 * GRID_W + x2;
    const m1 = this.cells[i1];
    const m2 = this.cells[i2];
    if (
      (m1 === Material.WATER ||
        m1 === Material.STEAM ||
        m1 === Material.MOLTEN_METAL ||
        m2 === Material.WATER ||
        m2 === Material.STEAM ||
        m2 === Material.MOLTEN_METAL) &&
      this.isValveBlockedMove(x1, y1, x2, y2)
    ) {
      return;
    }
    const l1 = this.life[i1];
    const n1 = this.noise[i1];
    const t1 = this.temp[i1];

    this.cells[i1] = this.cells[i2];
    this.life[i1] = this.life[i2];
    this.noise[i1] = this.noise[i2];
    this.temp[i1] = this.temp[i2];
    this.updated[i1] = stamp;

    this.cells[i2] = m1;
    this.life[i2] = l1;
    this.noise[i2] = n1;
    this.temp[i2] = t1;
    this.updated[i2] = stamp;

    this.wakeChunkAtPixel(x1, y1);
    this.wakeChunkAtPixel(x2, y2);
  }

  private updateCellDown(x: number, y: number, stamp: number, climate?: ClimateSystem): void {
    const i = y * GRID_W + x;
    if (this.updated[i] === stamp) return;
    const mat = this.cells[i] as Material;
    if (mat === Material.EMPTY) return;

    const ambient = climate ? climate.ambientTemp : 15;
    const tileTemp = this.air.getCellTemp((x / TILE_SIZE) | 0, (y / TILE_SIZE) | 0);
    // Sync pixel temperature with its local tile temperature
    this.temp[i] = Math.round(this.temp[i] + (tileTemp - this.temp[i]) * 0.15);
    const pTemp = this.temp[i];

    if (mat === Material.WATER) {
      const tx = (x / TILE_SIZE) | 0;
      const ty = (y / TILE_SIZE) | 0;
      const localPressureKpa = this.air.getPressure(tx, ty);
      let hasHotContact = false;
      let maxContactTempC = -Infinity;
      for (const [ox, oy] of [
        [0, 1],
        [-1, 0],
        [1, 0],
        [0, -1],
      ]) {
        const nx = x + ox;
        const ny = y + oy;
        if (!this.inBounds(nx, ny)) continue;
        const ni = ny * GRID_W + nx;
        const nMat = this.cells[ni] as Material;
        const isThermalContact =
          this.isSolidBlocked(nx, ny) ||
          (nMat !== Material.EMPTY &&
            nMat !== Material.WATER &&
            nMat !== Material.STEAM &&
            nMat !== Material.CLOUD &&
            nMat !== Material.SNOW &&
            nMat !== Material.ICE);
        if (isThermalContact) {
          hasHotContact = true;
          const nTileTemp = this.air.getCellTemp((nx / TILE_SIZE) | 0, (ny / TILE_SIZE) | 0);
          const cTemp = Math.max(this.temp[ni], nTileTemp);
          if (cTemp > maxContactTempC) maxContactTempC = cTemp;
        }
      }
      if (canWaterBoilInContact(pTemp, hasHotContact, maxContactTempC, localPressureKpa)) {
        const waterDepth = getWaterColumnDepth(this.cells, GRID_W, x, y, Material.WATER);
        if (this.rand() < getWaterDepthBoilRateMultiplier(waterDepth)) {
          this.cells[i] = Material.STEAM;
          this.life[i] = 160;
          this.temp[i] = 115;
          this.updated[i] = stamp;
          this.wakeChunkAtPixel(x, y);
          return;
        }
      }
      const effectiveWaterTempC = Math.min(pTemp, tileTemp, this.air.getAirTemp(tx, ty));
      const freezePhase = resolveWaterFreezePhaseChange(effectiveWaterTempC);
      if (freezePhase.nextState === 'ICE') {
        this.cells[i] = Material.ICE;
        this.temp[i] = Math.round(freezePhase.nextTempC);
        this.updated[i] = stamp;
        this.wakeChunkAtPixel(x, y);
        if (y + 1 < GRID_H && !this.isSolidBlocked(x, y + 1)) {
          const belowMat = this.cells[(y + 1) * GRID_W + x] as Material;
          const belowState = MATERIALS[belowMat].state;
          if (belowMat === Material.EMPTY || belowState === MaterialState.GAS) {
            this.swapCells(x, y, x, y + 1, stamp);
          }
        }
        return;
      }
      // Fluid thermal buoyancy: warmer water under colder water rises!
      if (y > 0) {
        const aboveIdx = (y - 1) * GRID_W + x;
        if (this.cells[aboveIdx] === Material.WATER && pTemp > this.temp[aboveIdx] + 3 && this.rand() < 0.4) {
          this.swapCells(x, y, x, y - 1, stamp);
          return;
        }
      }
    } else if (mat === Material.MOLTEN_METAL) {
      const tx = (x / TILE_SIZE) | 0;
      const ty = (y / TILE_SIZE) | 0;
      const localPressureKpa = this.air.getPressure(tx, ty);
      let waterIdx = -1;
      let waterX = x;
      let waterY = y;
      for (const [ox, oy] of [
        [0, -1],
        [-1, 0],
        [1, 0],
        [0, 1],
      ]) {
        const nx = x + ox;
        const ny = y + oy;
        if (!this.inBounds(nx, ny)) continue;
        const ni = ny * GRID_W + nx;
        if (this.cells[ni] === Material.WATER) {
          waterIdx = ni;
          waterX = nx;
          waterY = ny;
          break;
        }
      }
      const stepDt = 1 / Math.max(10, this.scheduler.simHz);
      const waterDepth = waterIdx >= 0 ? getWaterColumnDepth(this.cells, GRID_W, waterX, waterY, Material.WATER) : 1;
      const res = stepMoltenMetalWaterTransfer(
        pTemp,
        waterIdx >= 0 ? this.temp[waterIdx] : tileTemp,
        waterIdx >= 0,
        stepDt,
        waterDepth,
        localPressureKpa,
        this.rand()
      );
      this.temp[i] = Math.round(res.nextMetalTempC);
      if (res.boilSteam && waterIdx >= 0) {
        this.cells[waterIdx] = Material.STEAM;
        this.life[waterIdx] = 180;
        this.temp[waterIdx] = Math.round(res.steamTempC);
        this.updated[waterIdx] = stamp;
        this.wakeChunkAtPixel(waterX, waterY);
      }
      if (res.solidify) {
        this.cells[i] = Material.COPPER_ORE;
        this.updated[i] = stamp;
        this.wakeChunkAtPixel(x, y);
        return;
      }
    } else if (mat === Material.COPPER_ORE && pTemp >= MOLTEN_METAL_MELT_TEMP_C) {
      this.cells[i] = Material.MOLTEN_METAL;
      this.updated[i] = stamp;
      this.wakeChunkAtPixel(x, y);
      return;
    } else if (mat === Material.CRUSHED_ORE) {
      const smelt = computeSlagSplitOnSmelt(pTemp, this.rand());
      if (smelt.melted) {
        this.cells[i] = smelt.phase === 'molten_gold' ? Material.MOLTEN_GOLD : Material.MOLTEN_SLAG;
        this.updated[i] = stamp;
        this.wakeChunkAtPixel(x, y);
        return;
      }
    } else if (mat === Material.MOLTEN_GOLD) {
      const tx = (x / TILE_SIZE) | 0;
      const ty = (y / TILE_SIZE) | 0;
      const localPressureKpa = this.air.getPressure(tx, ty);
      let waterIdx = -1;
      let waterX = x;
      let waterY = y;
      for (const [ox, oy] of [
        [0, -1],
        [-1, 0],
        [1, 0],
        [0, 1],
      ]) {
        const nx = x + ox;
        const ny = y + oy;
        if (!this.inBounds(nx, ny)) continue;
        const ni = ny * GRID_W + nx;
        if (this.cells[ni] === Material.WATER) {
          waterIdx = ni;
          waterX = nx;
          waterY = ny;
          break;
        }
      }
      const stepDt = 1 / Math.max(10, this.scheduler.simHz);
      const waterDepth = waterIdx >= 0 ? getWaterColumnDepth(this.cells, GRID_W, waterX, waterY, Material.WATER) : 1;
      const res = stepMoltenMetalWaterTransfer(
        pTemp,
        waterIdx >= 0 ? this.temp[waterIdx] : tileTemp,
        waterIdx >= 0,
        stepDt,
        waterDepth,
        localPressureKpa,
        this.rand()
      );
      const nextT = Number.isFinite(res.nextMetalTempC) ? res.nextMetalTempC : pTemp;
      this.temp[i] = Math.round(nextT);
      if (res.boilSteam && waterIdx >= 0) {
        this.cells[waterIdx] = Material.STEAM;
        this.life[waterIdx] = 180;
        this.temp[waterIdx] = Math.round(res.steamTempC);
        this.updated[waterIdx] = stamp;
        this.wakeChunkAtPixel(waterX, waterY);
      }
      if (nextT < GOLD_FREEZE_TEMP_C) {
        this.cells[i] = Material.GOLD_NUGGET;
        this.updated[i] = stamp;
        this.wakeChunkAtPixel(x, y);
        return;
      }
    } else if (mat === Material.MOLTEN_SLAG) {
      if (pTemp < SLAG_FREEZE_TEMP_C) {
        this.cells[i] = Material.STONE;
        this.updated[i] = stamp;
        this.wakeChunkAtPixel(x, y);
        return;
      }
    }
    if (mat === Material.SNOW && ambient > 1 && this.rand() < 0.03) {
      this.cells[i] = Material.WATER;
      this.updated[i] = stamp;
      this.wakeChunkAtPixel(x, y);
      return;
    }
    if (mat === Material.ICE) {
      const tx = (x / TILE_SIZE) | 0;
      const ty = (y / TILE_SIZE) | 0;
      const effectiveIceTempC = Math.max(pTemp, tileTemp, this.air.getAirTemp(tx, ty));
      if (effectiveIceTempC > ICE_MELT_TEMP_C) {
        let hasHotContact = false;
        let maxContactTempC = effectiveIceTempC;
        for (const [ox, oy] of [
          [0, 1],
          [-1, 0],
          [1, 0],
          [0, -1],
        ]) {
          const nx = x + ox;
          const ny = y + oy;
          if (!this.inBounds(nx, ny)) continue;
          const ni = ny * GRID_W + nx;
          const nMat = this.cells[ni] as Material;
          const isThermalContact =
            this.isSolidBlocked(nx, ny) ||
            (nMat !== Material.EMPTY &&
              nMat !== Material.WATER &&
              nMat !== Material.STEAM &&
              nMat !== Material.CLOUD &&
              nMat !== Material.SNOW &&
              nMat !== Material.ICE);
          if (isThermalContact) {
            hasHotContact = true;
            const nTileTemp = this.air.getCellTemp((nx / TILE_SIZE) | 0, (ny / TILE_SIZE) | 0);
            const cTemp = Math.max(this.temp[ni], nTileTemp);
            if (cTemp > maxContactTempC) maxContactTempC = cTemp;
          }
        }
        const phase = resolveIcePhaseChange(
          effectiveIceTempC,
          hasHotContact,
          maxContactTempC,
          this.air.getPressure(tx, ty)
        );
        if (phase.nextState === 'STEAM') {
          this.cells[i] = Material.STEAM;
          this.life[i] = 160;
          this.temp[i] = Math.round(phase.nextTempC);
        } else {
          this.cells[i] = Material.WATER;
          this.temp[i] = Math.round(phase.nextTempC);
        }
        this.updated[i] = stamp;
        this.wakeChunkAtPixel(x, y);
        return;
      }
      if (y + 1 < GRID_H && !this.isSolidBlocked(x, y + 1)) {
        const belowMat = this.cells[(y + 1) * GRID_W + x] as Material;
        const belowState = MATERIALS[belowMat].state;
        if (belowMat === Material.EMPTY || belowState === MaterialState.GAS) {
          this.swapCells(x, y, x, y + 1, stamp);
          return;
        }
      }
      return;
    }
    if ((mat === Material.SNOW || mat === Material.WATER) && y < 800 && climate && Math.abs(climate.wind) > 0.25) {
      if (this.rand() < Math.abs(climate.wind) * (mat === Material.SNOW ? 0.45 : 0.15)) {
        const wx = x + (climate.wind >= 0 ? 1 : -1);
        if (this.inBounds(wx, y) && !this.isSolidBlocked(wx, y) && this.cells[y * GRID_W + wx] === Material.EMPTY) {
          this.swapCells(x, y, wx, y, stamp);
          return;
        }
      }
    }

    if (mat === Material.DIRT) {
      const prevLife = this.life[i];
      const soakRes = stepDirtWaterSoak(
        this.cells,
        this.life,
        GRID_W,
        GRID_H,
        x,
        y,
        DIRT_WATER_SOAK_TICKS,
        this.dirtSoakState
      );
      if (soakRes.converted) {
        this.updated[i] = stamp;
        if (soakRes.consumedWater && soakRes.waterIdx >= 0) {
          this.updated[soakRes.waterIdx] = stamp;
          this.wakeChunkAtPixel(soakRes.waterIdx % GRID_W, (soakRes.waterIdx / GRID_W) | 0);
        }
        this.wakeChunkAtPixel(x, y);
        this.callbacks.onReaction?.('wet');
        return;
      }
      if (this.life[i] !== prevLife && this.life[i] > 0) {
        this.wakeChunkAtPixel(x, y);
      }
    } else if (mat === Material.SAND) {
      const washRes = stepSandGoldEntry(
        this.cells,
        this.life,
        GRID_W,
        GRID_H,
        x,
        y,
        getGoldPanningYieldChance(this.panningLevel),
        () => this.rand()
      );
      if (washRes.spawnedGold && washRes.waterIdx >= 0) {
        this.updated[washRes.waterIdx] = stamp;
        this.wakeChunkAtPixel(x, y);
        this.wakeChunkAtPixel(washRes.waterIdx % GRID_W, (washRes.waterIdx / GRID_W) | 0);
        this.callbacks.onReaction?.('wet');
        return;
      }
    }

    const def = MATERIALS[mat];
    if (def.state === MaterialState.STATIC || def.state === MaterialState.GAS) return;

    if (mat === Material.SEED) {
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
          const result = Material.WET_SEED;
          this.cells[i] = result;
          this.cells[ni] = result;
          this.updated[i] = stamp;
          this.updated[ni] = stamp;
          this.wakeChunkAtPixel(x, y);
          this.wakeChunkAtPixel(nx, ny);
          this.callbacks.onReaction?.('wet');
          return;
        }
      }
    }

    if (def.state === MaterialState.POWDER) {
      if (this.canDisplace(mat, x, y + 1)) {
        this.swapCells(x, y, x, y + 1, stamp);
        return;
      }
      const dir = this.rand() < 0.5 ? -1 : 1;
      if (this.canDisplace(mat, x + dir, y + 1) && this.canMoveDiagonally(x, y, x + dir, y + 1)) {
        this.swapCells(x, y, x + dir, y + 1, stamp);
        return;
      }
      if (this.canDisplace(mat, x - dir, y + 1) && this.canMoveDiagonally(x, y, x - dir, y + 1)) {
        this.swapCells(x, y, x - dir, y + 1, stamp);
        return;
      }
    } else if (mat === Material.WATER) {
      stepWaterMotion({
        x,
        y,
        width: GRID_W,
        height: GRID_H,
        cells: this.cells,
        temp: this.temp,
        getEffectiveTempC: (wx, wy) => {
          const wi = wy * GRID_W + wx;
          const pT = this.temp[wi];
          const cT = this.air.getCellTemp((wx / TILE_SIZE) | 0, (wy / TILE_SIZE) | 0);
          return Math.max(pT, cT);
        },
        isSolidBlocked: (wx, wy) => this.isSolidBlocked(wx, wy),
        canDisplaceWater: (nx, ny) => this.canDisplace(mat, nx, ny),
        canMoveDiagonally: (x1, y1, x2, y2) => this.canMoveDiagonally(x1, y1, x2, y2),
        rand: () => this.rand(),
        swapCells: (x1, y1, x2, y2) => this.swapCells(x1, y1, x2, y2, stamp),
      });
      return;
    } else if (def.state === MaterialState.LIQUID) {
      if (this.canDisplace(mat, x, y + 1)) {
        this.swapCells(x, y, x, y + 1, stamp);
        return;
      }
      const dir = this.rand() < 0.5 ? -1 : 1;
      if (this.canDisplace(mat, x + dir, y + 1) && this.canMoveDiagonally(x, y, x + dir, y + 1)) {
        this.swapCells(x, y, x + dir, y + 1, stamp);
        return;
      }
      if (this.canDisplace(mat, x - dir, y + 1) && this.canMoveDiagonally(x, y, x - dir, y + 1)) {
        this.swapCells(x, y, x - dir, y + 1, stamp);
        return;
      }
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

  private updateCellUp(x: number, y: number, stamp: number, climate?: ClimateSystem): void {
    const i = y * GRID_W + x;
    if (this.updated[i] === stamp) return;
    const mat = this.cells[i] as Material;
    if (
      mat !== Material.FIRE &&
      mat !== Material.STEAM &&
      mat !== Material.CLOUD &&
      mat !== Material.BURNING_COAL &&
      mat !== Material.BURNING_WOOD
    )
      return;

    if (mat === Material.FIRE) {
      if (this.life[i] <= 1) {
        this.cells[i] = Material.EMPTY;
        this.life[i] = 0;
        this.fireWaterExposure[i] = 0;
        this.wakeChunkAtPixel(x, y);
        return;
      }

      const dirs = [
        [0, -1],
        [-1, 0],
        [1, 0],
        [0, 1],
      ];
      let waterIdx = -1;
      for (let d = 0; d < 4; d++) {
        const nx = x + dirs[d][0];
        const ny = y + dirs[d][1];
        if (!this.inBounds(nx, ny)) continue;
        const ni = ny * GRID_W + nx;
        const nMat = this.cells[ni] as Material;
        if (nMat === Material.WATER) {
          waterIdx = ni;
          break;
        }
      }

      const stepDt = 1 / Math.max(10, this.scheduler.simHz);
      const ext = stepFireWaterExtinguish(this.fireWaterExposure[i], waterIdx >= 0, stepDt, this.life[i]);
      this.fireWaterExposure[i] = ext.exposureSec;
      if (ext.extinguished) {
        this.cells[i] = Material.EMPTY;
        this.life[i] = 0;
        this.fireWaterExposure[i] = 0;
        this.wakeChunkAtPixel(x, y);
        return;
      }
      if (waterIdx >= 0) {
        this.life[i] = ext.nextLife;
        this.temp[i] = Math.round(this.temp[i] + (20 - this.temp[i]) * 0.35);
        if (this.temp[i] >= 100 && this.rand() < 0.08) {
          this.cells[waterIdx] = Material.STEAM;
          this.life[waterIdx] = 140;
          this.wakeChunkAtPixel(x, y);
        }
      } else {
        this.life[i]--;
        this.temp[i] = FLAME_TEMP_C;
      }
      this.wakeChunkAtPixel(x, y);

      for (let d = 0; d < 4; d++) {
        const nx = x + dirs[d][0];
        const ny = y + dirs[d][1];
        if (!this.inBounds(nx, ny)) continue;
        const ni = ny * GRID_W + nx;
        const nMat = this.cells[ni] as Material;
        if (nMat === Material.ICE || nMat === Material.SNOW) {
          this.cells[ni] = Material.STEAM;
          this.life[ni] = 140;
          this.cells[i] = Material.EMPTY;
          this.life[i] = 0;
          this.fireWaterExposure[i] = 0;
          this.wakeChunkAtPixel(nx, ny);
          return;
        }
        if (nMat === Material.RESIDUE) {
          if (this.rand() < 0.25) {
            this.cells[ni] = Material.BURNT_RESIDUE;
            this.life[ni] = 0;
          } else {
            this.cells[ni] = Material.EMPTY;
            this.life[ni] = 0;
          }
          this.updated[ni] = stamp;
          this.wakeChunkAtPixel(nx, ny);
          this.callbacks.onReaction?.('burn');
          return;
        }
        if (nMat === Material.SEED) {
          this.cells[ni] = Material.FIRE;
          this.life[ni] = 15;
          this.updated[ni] = stamp;
          this.wakeChunkAtPixel(nx, ny);
          return;
        }
        if (nMat === Material.COAL) {
          this.cells[ni] = Material.BURNING_COAL;
          this.life[ni] = 255;
          this.updated[ni] = stamp;
          this.wakeChunkAtPixel(nx, ny);
          return;
        }
        if (nMat === Material.WOOD_LOG || nMat === Material.LEAF) {
          this.cells[ni] = Material.BURNING_WOOD;
          this.life[ni] = nMat === Material.LEAF ? 16 : 180;
          this.updated[ni] = stamp;
          this.wakeChunkAtPixel(nx, ny);
          return;
        }
      }

      const dx = this.randInt(3) - 1;
      const ny = y - 1;
      const nx = x + dx;
      if (this.inBounds(nx, ny) && !this.isSolidBlocked(nx, ny) && this.cells[ny * GRID_W + nx] === Material.EMPTY) {
        this.swapCells(x, y, nx, ny, stamp);
      }
    } else if (mat === Material.BURNING_COAL || mat === Material.BURNING_WOOD) {
      const isWood = mat === Material.BURNING_WOOD;
      let waterIdx = -1;
      // Check water exposure or neighbor fuel ignition
      for (const [ox, oy] of [[0, -1], [-1, 0], [1, 0], [0, 1]]) {
        const nx = x + ox;
        const ny = y + oy;
        if (!this.inBounds(nx, ny)) continue;
        const ni = ny * GRID_W + nx;
        const nMat = this.cells[ni] as Material;
        if (nMat === Material.WATER) {
          if (waterIdx === -1) waterIdx = ni;
          continue;
        }
        if (nMat === Material.COAL && this.rand() < 0.015) {
          this.cells[ni] = Material.BURNING_COAL;
          this.life[ni] = 255;
          this.wakeChunkAtPixel(nx, ny);
        } else if ((nMat === Material.WOOD_LOG || nMat === Material.LEAF) && this.rand() < 0.04) {
          this.cells[ni] = Material.BURNING_WOOD;
          this.life[ni] = nMat === Material.LEAF ? 16 : 180;
          this.wakeChunkAtPixel(nx, ny);
        } else if (isWood && nMat === Material.EMPTY && oy === -1 && this.rand() < 0.06) {
          this.cells[ni] = Material.FIRE;
          this.life[ni] = 22;
          this.temp[ni] = FLAME_TEMP_C;
          this.wakeChunkAtPixel(nx, ny);
        }
      }
      const stepDt = 1 / Math.max(10, this.scheduler.simHz);
      const ext = stepFireWaterExtinguish(this.fireWaterExposure[i], waterIdx >= 0, stepDt, this.life[i]);
      this.fireWaterExposure[i] = ext.exposureSec;
      if (ext.extinguished) {
        this.cells[i] = isWood ? Material.WOOD_LOG : Material.COAL;
        this.life[i] = 0;
        this.fireWaterExposure[i] = 0;
        this.wakeChunkAtPixel(x, y);
        return;
      }
      if (waterIdx >= 0) {
        this.life[i] = ext.nextLife;
        this.temp[i] = Math.round(this.temp[i] + (20 - this.temp[i]) * 0.35);
        if (this.temp[i] >= 100 && this.rand() < 0.08) {
          this.cells[waterIdx] = Material.STEAM;
          this.life[waterIdx] = 120;
        }
        this.wakeChunkAtPixel(x, y);
        return;
      }
      // Wood burns faster (every 2nd tick) than slow-burning coal (every 8th tick)
      const mask = isWood ? 1 : 7;
      if ((this.tick & mask) === 0) {
        if (this.life[i] <= 1) {
          this.cells[i] = this.rand() < (isWood ? 0.15 : 0.35) ? Material.BURNT_RESIDUE : Material.EMPTY;
          this.life[i] = 0;
        } else {
          this.life[i]--;
        }
      }
      if (y > 0 && this.cells[(y - 1) * GRID_W + x] === Material.EMPTY && this.rand() < 0.04) {
        this.cells[(y - 1) * GRID_W + x] = Material.FIRE;
        this.life[(y - 1) * GRID_W + x] = 18;
        this.temp[(y - 1) * GRID_W + x] = FLAME_TEMP_C;
      }
      this.wakeChunkAtPixel(x, y);
    } else if (mat === Material.STEAM) {
      const tx = (x / TILE_SIZE) | 0;
      const ty = (y / TILE_SIZE) | 0;
      const airT = this.air.getAirTemp(tx, ty);

      let hasCoolSolidContact = false;
      let contactSurfaceTempC = airT;
      for (let d = 0; d < 4; d++) {
        const sx = d === 0 ? x - 1 : d === 1 ? x + 1 : x;
        const sy = d === 2 ? y - 1 : d === 3 ? y + 1 : y;
        if (!this.inBounds(sx, sy)) continue;
        const sMat = this.cells[sy * GRID_W + sx];
        const isSolidMach = this.isSolidBlocked(sx, sy);
        if (isSolidMach || isCondensableSolidMaterial(sMat)) {
          hasCoolSolidContact = true;
          const surfT = this.temp[sy * GRID_W + sx];
          if (Number.isFinite(surfT)) {
            contactSurfaceTempC = surfT;
          }
          break;
        }
      }

      const res = evaluateSteamCellState({
        y,
        cellTempC: this.temp[i],
        airTempC: airT,
        life: this.life[i],
        hasCoolSolidContact,
        contactSurfaceTempC,
        condensationsThisTick: this.condensationsThisTick,
      });

      if (res.action === 'despawn_top') {
        this.cells[i] = Material.EMPTY;
        this.life[i] = 0;
        return;
      }
      if (res.action === 'condense_surface') {
        this.cells[i] = Material.WATER;
        this.life[i] = 0;
        this.condensationsThisTick++;
        this.wakeChunkAtPixel(x, y);
        return;
      }
      if (res.action === 'dissipate') {
        this.cells[i] = Material.EMPTY;
        this.life[i] = 0;
        if (res.spawnMistMote && (this.tick & 3) === 0) {
          this.mistMotes.spawn(x, y, (this.rand() - 0.5) * 8, -4 - this.rand() * 6, 1.2);
        }
        return;
      }

      this.temp[i] = Math.round(res.nextTempC);
      this.life[i] = res.nextLife;
      this.wakeChunkAtPixel(x, y);

      const ti = ty * TILES_W + tx;
      const vx = this.air.airVelX[ti];
      const vy = this.air.airVelY[ti];
      const flowSpeed = Math.hypot(vx, vy);

      let dx = 0;
      let dy = -1; // Default buoyancy upward near equilibrium

      if (flowSpeed > 0.35) {
        // Strong pressure-driven bulk advection dominates buoyancy (e.g. floor venting pulls ceiling steam down)
        dx = Math.abs(vx) > 0.25 ? (vx > 0 ? 1 : -1) : this.randInt(3) - 1;
        dy = vy > 0.25 ? 1 : vy < -0.25 ? -1 : 0;
        // Turbulent/convective mixing when venting strongly
        if (dy === 0 && this.rand() < 0.35) {
          dy = vy >= 0 ? 1 : -1;
        }
      } else {
        dx =
          climate && Math.abs(climate.wind) > 0.2 && this.rand() < 0.25
            ? climate.wind >= 0
              ? 1
              : -1
            : this.randInt(3) - 1;
      }

      const nx = x + dx;
      const ny = y + dy;
      if (
        this.inBounds(nx, ny) &&
        !this.isSolidBlocked(nx, ny) &&
        this.cells[ny * GRID_W + nx] === Material.EMPTY &&
        this.canMoveDiagonally(x, y, nx, ny)
      ) {
        this.swapCells(x, y, nx, ny, stamp);
      } else {
        const sx = x + (dx !== 0 ? dx : this.rand() < 0.5 ? -1 : 1);
        if (this.inBounds(sx, y) && !this.isSolidBlocked(sx, y) && this.cells[y * GRID_W + sx] === Material.EMPTY) {
          this.swapCells(x, y, sx, y, stamp);
        }
      }
    } else if (mat === Material.CLOUD) {
      if (this.life[i] <= 1 || (this.rand() < 0.005)) {
        this.cells[i] = climate && climate.getPrecipitationType() === 'SNOW' ? Material.SNOW : Material.WATER;
        this.life[i] = 0;
        this.wakeChunkAtPixel(x, y);
        return;
      }
      this.life[i]--;
      this.wakeChunkAtPixel(x, y);
      if ((this.tick & 1) === 0 && climate && Math.abs(climate.wind) > 0.05) {
        const nx = x + (climate.wind >= 0 ? 1 : -1);
        if (this.inBounds(nx, y) && this.cells[y * GRID_W + nx] === Material.EMPTY) {
          this.swapCells(x, y, nx, y, stamp);
          return;
        }
      }
      if (y > 15 && this.rand() < 0.12 && this.cells[(y - 1) * GRID_W + x] === Material.EMPTY) {
        this.swapCells(x, y, x, y - 1, stamp);
      }
    }
  }

  private stepProjectiles(): void {
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const p = this.projectiles[i];
      p.vy += 0.14;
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
        const px = Math.floor(p.x);
        const py = Math.floor(p.y);
        if (this.inBounds(px, py) && !this.isSolidBlocked(px, py) && this.cells[py * GRID_W + px] === Material.EMPTY) {
          const idx = py * GRID_W + px;
          this.cells[idx] = p.mat;
          this.noise[idx] = p.noise;
          this.wakeChunkAtPixel(px, py);
        } else {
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
              this.wakeChunkAtPixel(tx, ty);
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
    const tilesPerChunk = CHUNK_SIZE / TILE_SIZE; // 8

    for (let cy = 0; cy < CHUNKS_H; cy++) {
      for (let cx = 0; cx < CHUNKS_W; cx++) {
        if (this.chunkMachineCount[cy * CHUNKS_W + cx] === 0) continue;

        const tyStart = cy * tilesPerChunk;
        const txStart = cx * tilesPerChunk;

        for (let ty = tyStart; ty < tyStart + tilesPerChunk; ty++) {
          for (let tx = txStart; tx < txStart + tilesPerChunk; tx++) {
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
                        this.wakeChunkAtPixel(nx, topY);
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

                  if (mat === Material.GOLD) {
                    if (this.inBounds(x, botY) && !this.isSolidBlocked(x, botY)) {
                      const bi = botY * GRID_W + x;
                      if (this.cells[bi] === Material.EMPTY || this.cells[bi] === Material.WATER) {
                        const tmp = this.cells[bi];
                        this.cells[bi] = Material.GOLD;
                        this.cells[ti] = tmp;
                        tile.activeTick = this.tick;
                        this.wakeChunkAtPixel(x, botY);
                      }
                    }
                    continue;
                  }

                  if (mat === Material.WET_SEED) {
                    if (tile.clogged) continue;
                    const goldChance = 0.4;
                    if (this.rand() < goldChance) {
                      if (this.inBounds(x, botY) && !this.isSolidBlocked(x, botY)) {
                        const bi = botY * GRID_W + x;
                        if (this.cells[bi] === Material.EMPTY || this.cells[bi] === Material.WATER) {
                          this.cells[bi] = Material.GOLD;
                          this.cells[ti] = Material.EMPTY;
                          this.cells[openOutY * GRID_W + outX] = Material.RESIDUE;
                          tile.activeTick = this.tick;
                          this.wakeChunkAtPixel(x, botY);
                          this.wakeChunkAtPixel(outX, openOutY);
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
                      }
                    } else {
                      this.cells[ti] = Material.EMPTY;
                      this.cells[openOutY * GRID_W + outX] = Material.RESIDUE;
                      tile.activeTick = this.tick;
                      this.wakeChunkAtPixel(outX, openOutY);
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

                  if (isSolidMovable(mat) && openOutY !== -1) {
                    this.cells[ti] = Material.EMPTY;
                    this.cells[openOutY * GRID_W + outX] = mat;
                    tile.activeTick = this.tick;
                    this.wakeChunkAtPixel(outX, openOutY);
                    openOutY = -1;
                  }
                }
                break;
              }

              case MachineType.COLLECTOR: {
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

              case MachineType.GOLD_BASIN: {
                const ax = Math.max(0, tx - (tile.anchorDx ?? 0));
                const ay = Math.max(0, ty - (tile.anchorDy ?? 0));
                const anchor = this.machines[ay * TILES_W + ax];
                const cap = Number.isFinite(anchor.maxGold) && anchor.maxGold! > 0 ? anchor.maxGold! : 500;
                let cur = Number.isFinite(anchor.storedGold) && anchor.storedGold! > 0 ? Math.floor(anchor.storedGold!) : 0;
                if (cur >= cap) break;
                for (let dy = -1; dy < TILE_SIZE && cur < cap; dy++) {
                  const py = y0 + dy;
                  if (py < 0 || py >= GRID_H) continue;
                  for (let dx = 0; dx < TILE_SIZE && cur < cap; dx++) {
                    const px = x0 + dx;
                    const gi = py * GRID_W + px;
                    const cm = this.cells[gi] as Material;
                    if (cm === Material.GOLD || cm === Material.GOLD_NUGGET) {
                      const val = cm === Material.GOLD_NUGGET ? 2 : 1;
                      this.cells[gi] = Material.EMPTY;
                      cur = Math.min(cap, cur + val);
                      anchor.storedGold = cur;
                      anchor.maxGold = cap;
                      tile.activeTick = this.tick;
                      this.wakeChunkAtPixel(px, py);
                      this.callbacks.onGoldCollected?.(px, py);
                    }
                  }
                }
                break;
              }

              case MachineType.SLUICE_BOX: {
                if (tile.anchorDx !== 0 || tile.anchorDy !== 0) break;
                const rot = tile.rotation ?? 0;
                const flowDirX = rot === 2 ? -1 : rot === 0 ? 1 : 0;
                const flowDirY = rot === 1 ? 1 : rot === 3 ? -1 : 0;
                const mw = rot === 1 || rot === 3 ? TILE_SIZE : 2 * TILE_SIZE;
                const mh = rot === 1 || rot === 3 ? 2 * TILE_SIZE : TILE_SIZE;
                const airVx = this.air.airVelX[ty * TILES_W + tx] ?? 0;
                const airVy = this.air.airVelY[ty * TILES_W + tx] ?? 0;
                const flowSpeed = Math.hypot(airVx, airVy) * 0.4 + 0.8;
                const captureEff = computeSluiceCaptureEfficiency(flowSpeed);
                tile.waterFlux = flowSpeed;
                tile.maxGold = SLUICE_MAX_STORED_GOLD;
                let trapped = Number.isFinite(tile.storedGold) ? Math.max(0, Math.floor(tile.storedGold!)) : 0;

                // Check for a GOLD_BASIN directly below the sluice
                let basinBelow: MachineTile | null = null;
                const belowTy = ty + (rot === 1 || rot === 3 ? 2 : 1);
                if (belowTy < TILES_H) {
                  for (let bdx = 0; bdx < (rot === 1 || rot === 3 ? 1 : 2); bdx++) {
                    const bm = this.machines[belowTy * TILES_W + tx + bdx];
                    if (bm && bm.type === MachineType.GOLD_BASIN) {
                      const bax = Math.max(0, tx + bdx - (bm.anchorDx ?? 0));
                      const bay = Math.max(0, belowTy - (bm.anchorDy ?? 0));
                      basinBelow = this.machines[bay * TILES_W + bax];
                      break;
                    }
                  }
                }

                let hasWater = false;
                for (let py = y0; py < y0 + mh && !hasWater; py++) {
                  for (let px = x0; px < x0 + mw; px++) {
                    if (this.inBounds(px, py) && this.cells[py * GRID_W + px] === Material.WATER) {
                      hasWater = true;
                      break;
                    }
                  }
                }

                if (hasWater) {
                  for (let py = y0; py < y0 + mh; py++) {
                    for (let px = x0; px < x0 + mw; px++) {
                      if (!this.inBounds(px, py)) continue;
                      const ci = py * GRID_W + px;
                      const cm = this.cells[ci] as Material;
                      if (cm === Material.GOLD || cm === Material.GOLD_NUGGET) {
                        const val = cm === Material.GOLD_NUGGET ? 2 : 1;
                        if (this.rand() < captureEff) {
                          if (basinBelow && (basinBelow.storedGold ?? 0) < (basinBelow.maxGold ?? 500)) {
                            const bCap = basinBelow.maxGold ?? 500;
                            basinBelow.storedGold = Math.min(bCap, (basinBelow.storedGold ?? 0) + val);
                            this.cells[ci] = Material.EMPTY;
                            tile.activeTick = this.tick;
                            this.wakeChunkAtPixel(px, py);
                            this.callbacks.onGoldCollected?.(px, py);
                          } else if (trapped < SLUICE_MAX_STORED_GOLD) {
                            trapped = Math.min(SLUICE_MAX_STORED_GOLD, trapped + val);
                            tile.storedGold = trapped;
                            this.cells[ci] = Material.EMPTY;
                            tile.activeTick = this.tick;
                            this.wakeChunkAtPixel(px, py);
                          }
                        } else {
                          // Excessive surge velocity washes uncaptured gold past the trap
                          const ox = px + flowDirX * 2;
                          const oy = py + flowDirY * 2;
                          if (this.inBounds(ox, oy) && !this.isSolidBlocked(ox, oy) && this.cells[oy * GRID_W + ox] === Material.EMPTY) {
                            this.cells[oy * GRID_W + ox] = cm;
                            this.cells[ci] = Material.EMPTY;
                            this.wakeChunkAtPixel(ox, oy);
                          }
                        }
                      } else if ((cm === Material.DIRT || cm === Material.SAND) && this.rand() < 0.08) {
                        // Wash lighter dirt/sand onward while releasing gold only from sand
                        if (cm === Material.SAND && this.rand() < getGoldPanningYieldChance(this.panningLevel)) {
                          if (basinBelow && (basinBelow.storedGold ?? 0) < (basinBelow.maxGold ?? 500)) {
                            basinBelow.storedGold = Math.min(basinBelow.maxGold ?? 500, (basinBelow.storedGold ?? 0) + 1);
                            this.callbacks.onGoldCollected?.(px, py);
                          } else if (trapped < SLUICE_MAX_STORED_GOLD) {
                            trapped = Math.min(SLUICE_MAX_STORED_GOLD, trapped + 1);
                            tile.storedGold = trapped;
                          }
                        }
                        const ox = px + flowDirX * TILE_SIZE;
                        const oy = py + flowDirY * TILE_SIZE;
                        if (this.inBounds(ox, oy) && !this.isSolidBlocked(ox, oy) && this.cells[oy * GRID_W + ox] === Material.EMPTY) {
                          this.cells[oy * GRID_W + ox] = cm;
                          this.cells[ci] = Material.EMPTY;
                          tile.activeTick = this.tick;
                          this.wakeChunkAtPixel(ox, oy);
                        }
                      }
                    }
                  }
                }
                break;
              }

              case MachineType.ROCK_CRUSHER: {
                if (tile.anchorDx !== 0 || tile.anchorDy !== 0) break;
                const vRatio = Number.isFinite(this.air.gridVoltageRatio) ? Math.max(0, this.air.gridVoltageRatio) : 0;
                tile.outputW = vRatio > 0.05 ? Math.round(ROCK_CRUSHER_POWER_W * Math.min(1, vRatio)) : 0;
                if (vRatio < 0.05) {
                  tile.spinRate = 0;
                  break;
                }
                const topY = y0 - 1;
                const outY = y0 + 2 * TILE_SIZE;
                let crushed = false;
                if (topY >= 0 && outY < GRID_H) {
                  for (let dx = 0; dx < 2 * TILE_SIZE; dx++) {
                    const px = x0 + dx;
                    const ti = topY * GRID_W + px;
                    const mat = this.cells[ti] as Material;
                    if (
                      mat === Material.STONE ||
                      mat === Material.LIMESTONE ||
                      mat === Material.IRON_ORE ||
                      mat === Material.COPPER_ORE ||
                      mat === Material.LEAD_ORE ||
                      mat === Material.SAND_GRAVEL ||
                      mat === Material.LOOSE_STONE
                    ) {
                      let prog = Number.isFinite(tile.spinRate) ? tile.spinRate! : 0;
                      prog += vRatio * 0.05;
                      if (prog >= 1) {
                        const bi = outY * GRID_W + px;
                        if (this.cells[bi] === Material.EMPTY || this.cells[bi] === Material.WATER) {
                          this.cells[ti] = Material.EMPTY;
                          this.cells[bi] = Material.CRUSHED_ORE;
                          prog = 0;
                          tile.activeTick = this.tick;
                          this.wakeChunkAtPixel(px, topY);
                          this.wakeChunkAtPixel(px, outY);
                        } else {
                          prog = 1;
                        }
                      }
                      tile.spinRate = prog;
                      crushed = true;
                      break;
                    }
                  }
                }
                if (!crushed && (tile.spinRate ?? 0) > 0) {
                  tile.spinRate = Math.max(0, (tile.spinRate ?? 0) - 0.02);
                }
                break;
              }

              case MachineType.STONE_MILL: {
                if (tile.anchorDx !== 0 || tile.anchorDy !== 0) break;
                const rot = tile.rotation ?? 0;
                const hasPower =
                  this.tracePowerNetworkFrom(tx, ty).connectedToSink &&
                  Number.isFinite(this.air.gridVoltageRatio) &&
                  this.air.gridVoltageRatio > 0.05;
                const vRatio = hasPower ? Math.max(0, this.air.gridVoltageRatio) : 0;
                tile.gridConnected = hasPower;

                let processed = false;
                for (let slot = 0; slot < TILE_SIZE; slot++) {
                  const inX =
                    rot === 0 || rot === 2 ? x0 + slot : rot === 1 ? x0 - 1 : x0 + TILE_SIZE;
                  const inY =
                    rot === 0 ? y0 - 1 : rot === 2 ? y0 + TILE_SIZE : y0 + slot;
                  const outX =
                    rot === 0 || rot === 2 ? x0 + slot : rot === 1 ? x0 + TILE_SIZE : x0 - 1;
                  const outY =
                    rot === 0 ? y0 + TILE_SIZE : rot === 2 ? y0 - 1 : y0 + slot;
                  if (!this.inBounds(inX, inY) || !this.inBounds(outX, outY)) continue;
                  const ti = inY * GRID_W + inX;
                  const bi = outY * GRID_W + outX;
                  const inMat = this.cells[ti] as Material;
                  if (inMat !== Material.LOOSE_STONE && inMat !== Material.STONE) continue;
                  const outMat = this.cells[bi] as Material;
                  const res = stepStoneMillProgress(tile.spinRate ?? 0, inMat, outMat, vRatio);
                  tile.spinRate = res.nextProg;
                  if (res.crushed) {
                    this.cells[ti] = Material.EMPTY;
                    this.cells[bi] = Material.CRUSHED_STONE;
                    tile.activeTick = this.tick;
                    this.wakeChunkAtPixel(inX, inY);
                    this.wakeChunkAtPixel(outX, outY);
                    this.callbacks.onReaction?.('shaker');
                  }
                  processed = true;
                  break;
                }
                if (!processed && (tile.spinRate ?? 0) > 0) {
                  tile.spinRate = Math.max(0, (tile.spinRate ?? 0) - 0.02);
                }
                break;
              }

              case MachineType.GRINDER: {
                if (tile.anchorDx !== 0 || tile.anchorDy !== 0) break;
                const rot = tile.rotation ?? 0;
                const connected = this.tracePowerNetworkFrom(tx, ty).connectedToSink;
                const vScale = Number.isFinite(this.air.gridVoltageRatio)
                  ? Math.max(0, Math.min(1, this.air.gridVoltageRatio))
                  : 0;
                const rawW = Number.isFinite(this.air.gridSupplyW) ? Math.max(0, this.air.gridSupplyW) : 0;
                const suppliedW = connected ? Math.min(GRINDER_MAX_WATTS, rawW * (vScale > 0 ? vScale : 1)) : 0;
                tile.gridConnected = connected;
                tile.outputW = Math.round(suppliedW);

                let activeRatio = 0;
                let processed = false;
                for (let slot = 0; slot < TILE_SIZE; slot++) {
                  const inX =
                    rot === 0 || rot === 2 ? x0 + slot : rot === 1 ? x0 - 1 : x0 + TILE_SIZE;
                  const inY =
                    rot === 0 ? y0 - 1 : rot === 2 ? y0 + TILE_SIZE : y0 + slot;
                  const outX =
                    rot === 0 || rot === 2 ? x0 + slot : rot === 1 ? x0 + TILE_SIZE : x0 - 1;
                  const outY =
                    rot === 0 ? y0 + TILE_SIZE : rot === 2 ? y0 - 1 : y0 + slot;
                  if (!this.inBounds(inX, inY) || !this.inBounds(outX, outY)) continue;
                  const ti = inY * GRID_W + inX;
                  const bi = outY * GRID_W + outX;
                  const inMat = this.cells[ti] as Material;
                  if (inMat !== Material.LOOSE_STONE && inMat !== Material.STONE) continue;
                  const outMat = this.cells[bi] as Material;
                  const res = stepGrinderProgress(tile.spinRate ?? 0, inMat, outMat, suppliedW, connected);
                  tile.spinRate = res.nextProg;
                  activeRatio = res.throughputRatio;
                  if (res.crushed) {
                    this.cells[ti] = Material.EMPTY;
                    this.cells[bi] = Material.FINE_STONE;
                    tile.activeTick = this.tick;
                    this.wakeChunkAtPixel(inX, inY);
                    this.wakeChunkAtPixel(outX, outY);
                    this.callbacks.onReaction?.('shaker');
                  }
                  processed = true;
                  break;
                }
                if (!processed) {
                  activeRatio = connected && suppliedW >= 200 ? Math.min(1, suppliedW / GRINDER_MAX_WATTS) : 0;
                  if ((tile.spinRate ?? 0) > 0) {
                    tile.spinRate = Math.max(0, (tile.spinRate ?? 0) - 0.02);
                  }
                }
                tile.waterFlux = activeRatio;
                break;
              }

              case MachineType.ELECTROLYSIS_CELL: {
                if (tile.anchorDx !== 0 || tile.anchorDy !== 0) break;
                const vRatio = Number.isFinite(this.air.gridVoltageRatio) ? Math.max(0, this.air.gridVoltageRatio) : 0;
                const stepDt = 1 / Math.max(10, this.scheduler.simHz);
                const rate = stepElectrolysisRate(vRatio, stepDt);
                tile.outputW = rate.active ? Math.round(ELECTROLYSIS_POWER_W * Math.min(1, vRatio)) : 0;
                if (!rate.active) break;

                const topY = y0 - 1;
                const outY = y0 + 2 * TILE_SIZE;
                let hasOreIdx = -1;
                let hasWaterIdx = -1;
                if (topY >= 0) {
                  for (let dx = 0; dx < 2 * TILE_SIZE; dx++) {
                    const px = x0 + dx;
                    const ti = topY * GRID_W + px;
                    const m = this.cells[ti] as Material;
                    if (hasOreIdx === -1 && m === Material.CRUSHED_ORE) hasOreIdx = ti;
                    if (hasWaterIdx === -1 && m === Material.WATER) hasWaterIdx = ti;
                  }
                }
                if (hasOreIdx !== -1 && outY < GRID_H) {
                  let prog = Number.isFinite(tile.spinRate) ? tile.spinRate! : 0;
                  prog += rate.progressDelta * (hasWaterIdx !== -1 ? 1.25 : 0.75);
                  if (prog >= 1) {
                    for (let dx = 0; dx < 2 * TILE_SIZE; dx++) {
                      const px = x0 + dx;
                      const bi = outY * GRID_W + px;
                      if (this.cells[bi] === Material.EMPTY || this.cells[bi] === Material.WATER) {
                        this.cells[hasOreIdx] = Material.EMPTY;
                        if (hasWaterIdx !== -1 && this.rand() < 0.35) {
                          this.cells[hasWaterIdx] = Material.STEAM;
                          this.life[hasWaterIdx] = 90;
                        }
                        this.cells[bi] = Material.GOLD_NUGGET;
                        prog = 0;
                        tile.activeTick = this.tick;
                        this.wakeChunkAtPixel(px, outY);
                        break;
                      }
                    }
                  }
                  tile.spinRate = Math.min(1, prog);
                } else if ((tile.spinRate ?? 0) > 0) {
                  tile.spinRate = Math.max(0, (tile.spinRate ?? 0) - 0.01);
                }
                break;
              }

              case MachineType.LAUNCHER: {
                if (this.tick % 3 !== 0 || this.projectiles.length >= 256) break;
                let launched = false;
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
                      this.wakeChunkAtPixel(x, botY);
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
                  this.wakeChunkAtPixel(x, topY);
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
                      this.wakeChunkAtPixel(x, botY);
                      this.wakeChunkAtPixel(x2, botY);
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
                  this.wakeChunkAtPixel(x, botY);
                }
                break;
              }
            }
          }
        }
      }
    }

    if (pumps.length > 0 && (this.tick & 1) === 0) {
      for (const pump of pumps) {
        this.processPump(pump.tx, pump.ty);
      }
    }
  }

  private processPump(ptx: number, pty: number): void {
    const px0 = ptx * TILE_SIZE;
    const py0 = pty * TILE_SIZE;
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

    const visited = new Set<number>();
    const queue: number[] = [pty * TILES_W + ptx];
    visited.add(pty * TILES_W + ptx);

    while (queue.length > 0 && visited.size < 400) {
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
        if (visited.has(ni)) continue;
        const nt = this.machines[ni];
        if (nt.type === MachineType.PIPE) {
          visited.add(ni);
          queue.push(ni);
        } else if (nt.type === MachineType.LIQUID_VENT) {
          visited.add(ni);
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
              this.wakeChunkAtPixel(ox, botY);
              return;
            }
          }
        }
      }
    }
  }

  /** Render only the visible viewport [vx0..vx0+vw) x [vy0..vy0+vh) into outPixels at stride lodStep */
  renderViewport(
    vx0: number,
    vy0: number,
    outW: number,
    outH: number,
    outPixels: Uint32Array,
    lodStep = 1
  ): void {
    const t = this.tick;
    const bg = packColor(10, 14, 20, 255);
    const step = lodStep < 1 ? 1 : lodStep | 0;

    for (let y = 0; y < outH; y++) {
      const gy = vy0 + y * step;
      const rowOut = y * outW;
      if (gy < 0 || gy >= GRID_H) {
        outPixels.fill(bg, rowOut, rowOut + outW);
        continue;
      }
      const rowGrid = gy * GRID_W;
      for (let x = 0; x < outW; x++) {
        const gx = vx0 + x * step;
        if (gx < 0 || gx >= GRID_W) {
          outPixels[rowOut + x] = bg;
        } else {
          const gi = rowGrid + gx;
          const mat = this.cells[gi] as Material;
          if (
            mat === Material.FIRE ||
            mat === Material.BURNING_COAL ||
            mat === Material.WATER ||
            mat === Material.GOLD ||
            mat === Material.MOLTEN_METAL
          ) {
            outPixels[rowOut + x] = pixelColorFor(mat, this.noise[gi], t);
          } else {
            const baseCol = COLOR_LUT[(mat << 5) | (this.noise[gi] & 0x1f)];
            const shade = getDeterministicMicroShade(mat, gx, gy);
            outPixels[rowOut + x] = shade !== 0 ? applyDeltaToAbgr(baseCol, shade) : baseCol;
          }
        }
      }
    }

    // Airborne projectiles within viewport
    for (const p of this.projectiles) {
      const px = Math.floor((p.x - vx0) / step);
      const py = Math.floor((p.y - vy0) / step);
      if (px >= 0 && px < outW && py >= 0 && py < outH) {
        outPixels[py * outW + px] = pixelColorFor(p.mat, p.noise, t);
      }
    }
  }

  rebuildMinimap(): void {
    this.minimapScanRow = 0;
    this.refreshMinimapRows(MINIMAP_H);
  }

  /** Render a local minimap covering [minX..minX+spanW) x [minY..minY+spanH) into outPixels */
  renderLocalMinimap(
    minX: number,
    minY: number,
    spanW: number,
    spanH: number,
    outPixels: Uint32Array
  ): void {
    const bg = packColor(10, 14, 20, 255);
    for (let my = 0; my < MINIMAP_H; my++) {
      const gy = Math.floor(minY + ((my + 0.5) / MINIMAP_H) * spanH);
      const rowOut = my * MINIMAP_W;
      if (gy < 0 || gy >= GRID_H) {
        outPixels.fill(bg, rowOut, rowOut + MINIMAP_W);
        continue;
      }
      const ty = (gy / TILE_SIZE) | 0;
      const rowGrid = gy * GRID_W;
      const rowTiles = ty * TILES_W;
      for (let mx = 0; mx < MINIMAP_W; mx++) {
        const gx = Math.floor(minX + ((mx + 0.5) / MINIMAP_W) * spanW);
        if (gx < 0 || gx >= GRID_W) {
          outPixels[rowOut + mx] = bg;
          continue;
        }
        const mTile = this.machines[rowTiles + ((gx / TILE_SIZE) | 0)];
        if (mTile && mTile.type !== MachineType.NONE) {
          outPixels[rowOut + mx] = packColor(56, 189, 248, 255);
        } else {
          const mat = this.cells[rowGrid + gx] as Material;
          const c = MATERIALS[mat].color;
          outPixels[rowOut + mx] = packColor(c[0], c[1], c[2], 255);
        }
      }
    }
  }

  refreshMinimapRows(rowCount: number): void {
    for (let r = 0; r < rowCount; r++) {
      const my = this.minimapScanRow;
      this.minimapScanRow = (this.minimapScanRow + 1) % MINIMAP_H;
      const gy = my * MINIMAP_SCALE + 6;
      const rowOut = my * MINIMAP_W;

      for (let mx = 0; mx < MINIMAP_W; mx++) {
        const gx = mx * MINIMAP_SCALE + 6;
        // Sample center, or prioritize non-empty/gold/water
        let mat = this.cells[gy * GRID_W + gx] as Material;
        if (mat === Material.EMPTY) {
          mat = this.cells[(gy - 3) * GRID_W + gx] as Material;
        }
        const mTile = this.machines[((gy / TILE_SIZE) | 0) * TILES_W + ((gx / TILE_SIZE) | 0)];
        if (mTile && mTile.type !== MachineType.NONE) {
          this.minimapPixels[rowOut + mx] = packColor(56, 189, 248, 255);
        } else {
          const c = MATERIALS[mat].color;
          this.minimapPixels[rowOut + mx] = packColor(c[0], c[1], c[2], 255);
        }
      }
    }
  }
}
