import { SoundFX } from './audio/sfx';
import { RESOURCE_LABELS, ResourceKey } from './game/economy';
import { Player } from './game/player';
import { GameState, ToolId } from './game/state';
import { SPAWN_X, SPAWN_Y, generateWorld } from './game/worldgen';
import {
  MACHINE_CHUNKS_H,
  MACHINE_CHUNKS_W,
  MACHINE_CHUNK_TILES,
  MINIMAP_H,
  MINIMAP_W,
  SandEngine,
} from './simulation/engine';
import {
  FLINT_AND_STEEL_COOLDOWN_MS,
  computeAimedSparkCone,
} from './simulation/flintAndSteel';
let flintLastStrikeMs = 0;
import {
  GRID_H,
  GRID_W,
  MACHINE_DEFS,
  MachineType,
  TILE_SIZE,
  TILES_H,
  TILES_W,
  getRotatedMachineDimensions,
  isDirectionalMachine,
  isPowerConnectableMachine,
} from './simulation/machines';
import { MATERIALS, Material, MaterialState, isDiggable, packColor } from './simulation/materials';
import { getBlockMaxHpForCell } from './simulation/blockHealth';
import { BiomeWorld } from './simulation/biomes';
import { FlamethrowerSystem } from './simulation/coalFlamethrower';
import { applyWaterBrush } from './simulation/waterBrush';
import { STORAGE_ZONE_REFRESH_INTERVAL_TICKS } from './simulation/storageZone';
import { findItemIdForTool, pickupRemovedMachineIntoBag, tryConsumeForPlacement, tryPlaceMachineFromBagOrEconomy } from './game/machinePlacement';

const explicitTankIndices = new Int32Array(256);
import { GameHUD } from './ui/hud';
import { computeSolidNeighborMask, computeThermalGlowRatio, hash2D } from './ui/renderDetails';
import { isWireToolActive, stepWireOverlayAlpha } from './ui/wireOverlay';
import {
  canPlaceInventoryItemInWorld,
  collectDugMaterialsWithWoodConservation,
  getGatherProfile,
  WoodConservationTracker,
} from './game/dirtWoodRules';
import { tryStrikeFireAtCell } from './simulation/firstFireConcrete';
import { getReachCircleRadiusScreenPx, isWithinReachTiles } from './game/energyUpgrades';
import { computeNextHotbarIndex, computeZoomedCamera, resolveWheelAction, shouldScrollHotbarForWheelTarget } from './ui/hotbarWheel';
import { SimScheduler } from './simulation/scheduler';
import { createCameraViewport, isPointInViewport, VisualAnimationManager } from './ui/visualCulling';

const visualManager = new VisualAnimationManager();
const woodConservation = new WoodConservationTracker();

const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
const ctx = canvas.getContext('2d', { alpha: false })!;
const hudRoot = document.getElementById('hud-root')!;

// Dynamic offscreen buffer sized to visible grid viewport (with LOD downsampling)
const simCanvas = document.createElement('canvas');
let simCtx = simCanvas.getContext('2d')!;
let simImageData: ImageData | null = null;
let simPixels32: Uint32Array | null = null;
let lastBufW = 0;
let lastBufH = 0;

function ensureSimBuffer(w: number, h: number): void {
  if (w === lastBufW && h === lastBufH && simImageData && simPixels32) return;
  simCanvas.width = w;
  simCanvas.height = h;
  simCtx = simCanvas.getContext('2d')!;
  simImageData = simCtx.createImageData(w, h);
  simPixels32 = new Uint32Array(simImageData.data.buffer);
  lastBufW = w;
  lastBufH = h;
}

// Preallocated offscreen buffer for PRESSURE / HEAT tile overlays (zero per-tile fillRect/rgba strings)
const overlayCanvas = document.createElement('canvas');
let overlayCtx = overlayCanvas.getContext('2d')!;
let overlayImageData: ImageData | null = null;
let overlayPixels32: Uint32Array | null = null;
let lastOvW = 0;
let lastOvH = 0;

function ensureOverlayBuffer(w: number, h: number): void {
  if (w === lastOvW && h === lastOvH && overlayImageData && overlayPixels32) return;
  overlayCanvas.width = w;
  overlayCanvas.height = h;
  overlayCtx = overlayCanvas.getContext('2d')!;
  overlayImageData = overlayCtx.createImageData(w, h);
  overlayPixels32 = new Uint32Array(overlayImageData.data.buffer);
  lastOvW = w;
  lastOvH = h;
}

// Cached static machine chunk canvases (32x32 tiles = 128x128 px per chunk)
const CHUNK_PX = MACHINE_CHUNK_TILES * TILE_SIZE; // 128
const machineChunkCanvases: (HTMLCanvasElement | null)[] = new Array(MACHINE_CHUNKS_W * MACHINE_CHUNKS_H).fill(null);
const machineChunkHasContent = new Uint8Array(MACHINE_CHUNKS_W * MACHINE_CHUNKS_H);

function rebuildMachineChunk(engineRef: SandEngine, mcx: number, mcy: number): void {
  const idx = mcy * MACHINE_CHUNKS_W + mcx;
  engineRef.machineChunkDirty[idx] = 0;

  const tx0 = mcx * MACHINE_CHUNK_TILES;
  const ty0 = mcy * MACHINE_CHUNK_TILES;
  const tx1 = Math.min(TILES_W - 1, tx0 + MACHINE_CHUNK_TILES - 1);
  const ty1 = Math.min(TILES_H - 1, ty0 + MACHINE_CHUNK_TILES - 1);

  let hasAny = false;
  for (let ty = ty0; ty <= ty1 && !hasAny; ty++) {
    const row = ty * TILES_W;
    for (let tx = tx0; tx <= tx1; tx++) {
      if (engineRef.machines[row + tx].type !== MachineType.NONE) {
        hasAny = true;
        break;
      }
    }
  }

  if (!hasAny) {
    machineChunkHasContent[idx] = 0;
    return;
  }

  machineChunkHasContent[idx] = 1;
  let c = machineChunkCanvases[idx];
  if (!c) {
    c = document.createElement('canvas');
    c.width = CHUNK_PX;
    c.height = CHUNK_PX;
    machineChunkCanvases[idx] = c;
  }
  const cctx = c.getContext('2d')!;
  cctx.clearRect(0, 0, CHUNK_PX, CHUNK_PX);

  for (let ty = ty0; ty <= ty1; ty++) {
    const py = (ty - ty0) * TILE_SIZE;
    const row = ty * TILES_W;
    for (let tx = tx0; tx <= tx1; tx++) {
      const m = engineRef.machines[row + tx];
      if (m.type === MachineType.NONE) continue;
      const px = (tx - tx0) * TILE_SIZE;
      const def = MACHINE_DEFS[m.type];
      if (m.type === MachineType.PIPE) {
        cctx.strokeStyle = def.accent;
        cctx.lineWidth = 1;
        cctx.strokeRect(px + 1, py + 1, TILE_SIZE - 2, TILE_SIZE - 2);
      } else if (m.type === MachineType.COPPER_WIRE) {
        cctx.fillStyle = def.accent;
        cctx.fillRect(px + 1, py + 1, 2, 2);
      } else {
        cctx.fillStyle = def.color;
        cctx.fillRect(px, py, TILE_SIZE, TILE_SIZE);
        const h = hash2D(tx, ty);
        if (m.type === MachineType.SEAL_WALL) {
          // Concrete formwork seams & deterministic micro-pitting
          cctx.fillStyle = (h & 1) === 0 ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.12)';
          cctx.fillRect(px + (h & 3), py + ((h >> 2) & 3), 1, 1);
          cctx.fillStyle = 'rgba(15,23,42,0.28)';
          cctx.fillRect(px, py + TILE_SIZE - 1, TILE_SIZE, 1);
        } else if (m.type === MachineType.STEEL_BLOCK || m.type === MachineType.COPPER_BLOCK) {
          // Brushed metal sheen + corner rivets
          cctx.fillStyle = 'rgba(255,255,255,0.16)';
          cctx.fillRect(px, py + 1, TILE_SIZE, 1);
          cctx.fillStyle = def.accent;
          cctx.fillRect(px, py, 1, 1);
          cctx.fillRect(px + TILE_SIZE - 1, py + TILE_SIZE - 1, 1, 1);
        } else if (m.type === MachineType.INSULATION_BLOCK || m.type === MachineType.SUPER_INSULATION_BLOCK) {
          // Ribbed thermal insulation layers
          cctx.fillStyle = def.accent;
          cctx.fillRect(px, py + 1, TILE_SIZE, 1);
          cctx.fillStyle = 'rgba(15,23,42,0.25)';
          cctx.fillRect(px, py + 2, TILE_SIZE, 1);
        } else {
          cctx.fillStyle = def.accent;
          cctx.fillRect(px, py, TILE_SIZE, 1);
        }

        // Neighbor-aware solid-to-air framing & ambient occlusion
        if (def.solidToSand) {
          const nMask = computeSolidNeighborMask(
            (nx, ny) =>
              nx >= 0 &&
              nx < TILES_W &&
              ny >= 0 &&
              ny < TILES_H &&
              Boolean(MACHINE_DEFS[engineRef.machines[ny * TILES_W + nx].type]?.solidToSand),
            tx,
            ty
          );
          if ((nMask & 1) === 0) {
            cctx.fillStyle = 'rgba(255,255,255,0.18)';
            cctx.fillRect(px, py, TILE_SIZE, 1);
          }
          if ((nMask & 4) === 0) {
            cctx.fillStyle = 'rgba(0,0,0,0.28)';
            cctx.fillRect(px, py + TILE_SIZE - 1, TILE_SIZE, 1);
          }
          if ((nMask & 8) === 0) {
            cctx.fillStyle = 'rgba(255,255,255,0.08)';
            cctx.fillRect(px, py, 1, TILE_SIZE);
          }
          if ((nMask & 2) === 0) {
            cctx.fillStyle = 'rgba(0,0,0,0.2)';
            cctx.fillRect(px + TILE_SIZE - 1, py, 1, TILE_SIZE);
          }
        }
      }
    }
  }
}

// Toggleable performance debug stats (F3)
let showPerfHud = false;
let perfFps = 60;
let perfFrameMs = 0;
let perfSimMs = 0;
let perfRenderMs = 0;
let perfRenderTilesMs = 0;
let perfRenderOverlaysMs = 0;
let perfVisibleChunks = 0;
let perfDrawCalls = 0;
let perfFramesCount = 0;
let perfSimTicksCount = 0;
let perfActualSimHz = 20;
let perfLastFpsTime = performance.now();

const HEAT_GLOW_RED = Array.from({ length: 16 }, (_, i) => `rgba(239, 68, 68, ${((i + 1) * 0.03).toFixed(2)})`);
const HEAT_GLOW_ORANGE = Array.from({ length: 16 }, (_, i) => `rgba(251, 146, 60, ${((i + 1) * 0.03).toFixed(2)})`);
const CRACK_STROKES = Array.from({ length: 10 }, (_, i) => `rgba(15, 23, 42, ${Math.min(0.9, 0.35 + (i / 10) * 0.6).toFixed(2)})`);

const engine = new SandEngine();
const state = new GameState();
engine.scheduler.setTickRateHz(state.settings.simTickRateHz);
const sfx = new SoundFX();
const player = new Player();
let cameraPeeking = false;
let wireWorldAlpha = 1.0;

engine.callbacks.onGoldCollected = (x, y) => {
  if (!state.economy.godMode) {
    state.gold += 1;
    state.totalGoldEarned += 1;
  }
  state.tutorial.completeStep('wash_gold');
  state.tutorial.completeStep('collect_gold');
  state.addFloatingText(x, y - 2, '+1', '#facc15');
  sfx.playGoldChime();
  hud.renderTutorialGuide();
};

engine.callbacks.onReaction = (type) => {
  if (type === 'wet') sfx.playSplash();
};

engine.callbacks.onPressureLeak = () => {
  sfx.playPressureLeak();
};

engine.callbacks.onRupture = (x, y) => {
  state.addFloatingText(x, y - 2, 'RUPTURE!', '#ef4444');
};

const hud = new GameHUD(hudRoot, state, engine, sfx, {
  onNewGame: (seed) => {
    state.resetForNewGame(seed);
    generateWorld(engine, seed);
    engine.markAllMachineChunksDirty();
    player.reset(engine);
    cameraPeeking = false;
    state.camera.x = player.x + player.w / 2;
    state.camera.y = player.y + player.h / 2;
    state.camera.zoom = 5.5;
    hud.renderHotbar();
    hud.syncTopBar();
  },
  onContinueGame: () => {
    if (!state.loadFromLocalStorage(engine, 1)) {
      generateWorld(engine, state.seed);
    }
    engine.markAllMachineChunksDirty();
    player.reset(engine);
    cameraPeeking = false;
    sfx.setVolume(state.settings.volume, state.settings.muted);
    hud.renderHotbar();
    hud.syncTopBar();
  },
  onSaveNow: (slot) => {
    state.saveToLocalStorage(engine, slot);
  },
  onLoadSlot: (slot) => {
    if (state.loadFromLocalStorage(engine, slot)) {
      engine.markAllMachineChunksDirty();
      player.reset(engine);
      cameraPeeking = false;
      sfx.setVolume(state.settings.volume, state.settings.muted);
      hud.renderHotbar();
      hud.syncTopBar();
    }
  },
  onStateChanged: () => {
    sfx.setVolume(state.settings.volume, state.settings.muted);
  },
});

// Minimap offscreen buffer
const minimapCanvas = hud.getMinimapCanvas();
const minimapCtx = minimapCanvas.getContext('2d')!;
const minimapImg = minimapCtx.createImageData(MINIMAP_W, MINIMAP_H);
const minimapImg32 = new Uint32Array(minimapImg.data.buffer);

// Generate initial background world
generateWorld(engine, state.seed);
player.reset(engine);
state.camera.x = player.x + player.w / 2;
state.camera.y = player.y + player.h / 2;
state.camera.zoom = 5.5;

function getMinimapBounds() {
  const { vwGrid, vhGrid } = getVisibleBounds();
  const spanW = Math.min(GRID_W, vwGrid * 2);
  const spanH = Math.min(GRID_H, vhGrid * 2);
  const minX = Math.max(0, Math.min(GRID_W - spanW, state.camera.x - spanW / 2));
  const minY = Math.max(0, Math.min(GRID_H - spanH, state.camera.y - spanH / 2));
  return { minX, minY, spanW, spanH };
}

// Minimap click/drag to peek
let minimapDragging = false;
function peekFromMinimap(e: MouseEvent): void {
  const rect = minimapCanvas.getBoundingClientRect();
  const mx = Math.max(0, Math.min(MINIMAP_W - 1, ((e.clientX - rect.left) / rect.width) * MINIMAP_W));
  const my = Math.max(0, Math.min(MINIMAP_H - 1, ((e.clientY - rect.top) / rect.height) * MINIMAP_H));
  const { minX, minY, spanW, spanH } = getMinimapBounds();
  cameraPeeking = true;
  state.camera.x = minX + (mx / MINIMAP_W) * spanW;
  state.camera.y = minY + (my / MINIMAP_H) * spanH;
  clampCamera();
}
minimapCanvas.addEventListener('mousedown', (e) => {
  minimapDragging = true;
  peekFromMinimap(e);
});
window.addEventListener('mousemove', (e) => {
  if (minimapDragging) peekFromMinimap(e);
});
window.addEventListener('mouseup', () => {
  minimapDragging = false;
});

function resizeCanvas(): void {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = window.innerWidth;
  const h = window.innerHeight;
  canvas.width = Math.floor(w * dpr);
  canvas.height = Math.floor(h * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

window.addEventListener('resize', resizeCanvas);
resizeCanvas();

function screenToGrid(sx: number, sy: number): { gx: number; gy: number } {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const z = state.camera.zoom;
  const gx = Math.floor((sx - vw / 2) / z + state.camera.x);
  const gy = Math.floor((sy - vh / 2) / z + state.camera.y);
  return { gx, gy };
}

function toolToMachine(tool: ToolId): MachineType {
  switch (tool) {
    case 'CONVEYOR':
      return MachineType.CONVEYOR;
    case 'SHAKER':
      return MachineType.SHAKER;
    case 'LAUNCHER':
      return MachineType.LAUNCHER;
    case 'COLLECTOR':
      return MachineType.COLLECTOR;
    case 'FILTER':
      return MachineType.FILTER;
    case 'PUMP':
      return MachineType.PUMP;
    case 'PIPE':
      return MachineType.PIPE;
    case 'LIQUID_VENT':
      return MachineType.LIQUID_VENT;
    case 'BURNER':
      return MachineType.BURNER;
    case 'KINETIC_PRESS':
      return MachineType.KINETIC_PRESS;
    case 'WATER_SOURCE':
      return MachineType.WATER_SOURCE;
    case 'SEAL_WALL':
      return MachineType.SEAL_WALL;
    case 'BLOWER':
      return MachineType.BLOWER;
    case 'DUCT':
      return MachineType.DUCT;
    case 'VALVE':
      return MachineType.VALVE;
    case 'ONE_WAY_VALVE':
      return MachineType.ONE_WAY_VALVE;
    case 'INSULATED_TANK':
      return MachineType.INSULATED_TANK;
    case 'AIRLOCK':
      return MachineType.AIRLOCK;
    case 'NOZZLE':
      return MachineType.NOZZLE;
    case 'WIND_TURBINE':
      return MachineType.WIND_TURBINE;
    case 'HAND_CRANK':
      return MachineType.HAND_CRANK;
    case 'WATERWHEEL':
      return MachineType.WATERWHEEL;
    case 'COPPER_WIRE':
      return MachineType.COPPER_WIRE;
    case 'RESEARCH_SINK':
      return MachineType.RESEARCH_SINK;
    case 'ELECTRIC_HEATER':
      return MachineType.ELECTRIC_HEATER;
    case 'STEAM_TURBINE':
      return MachineType.STEAM_TURBINE;
    case 'PURIFICATION_PYLON':
      return MachineType.PURIFICATION_PYLON;
    case 'AIR_CANNON':
      return MachineType.AIR_CANNON;
    case 'LASER_TURRET':
      return MachineType.LASER_TURRET;
    case 'INSULATION_BLOCK':
      return MachineType.INSULATION_BLOCK;
    case 'STEEL_BLOCK':
      return MachineType.STEEL_BLOCK;
    case 'COPPER_BLOCK':
      return MachineType.COPPER_BLOCK;
    case 'SUPER_INSULATION_BLOCK':
      return MachineType.SUPER_INSULATION_BLOCK;
    case 'GOLD_BASIN':
      return MachineType.GOLD_BASIN;
    case 'GOLD_SHOP':
      return MachineType.GOLD_SHOP;
    case 'SLUICE_BOX':
      return MachineType.SLUICE_BOX;
    case 'STONE_MILL':
      return MachineType.STONE_MILL;
    case 'GRINDER':
      return MachineType.GRINDER;
    case 'ROCK_CRUSHER':
      return MachineType.ROCK_CRUSHER;
    case 'ELECTROLYSIS_CELL':
      return MachineType.ELECTROLYSIS_CELL;
    default:
      return MachineType.NONE;
  }
}

const keys = new Set<string>();
let mouseScreenX = window.innerWidth / 2;
let mouseScreenY = window.innerHeight / 2;
let leftDown = false;
let rightDown = false;
let middleDown = false;
let lastMouseX = 0;
let lastMouseY = 0;
let lastDragGridX = 0;
let lockedDigMaterial: Material | null = null;

function demolishAtTile(tx: number, ty: number): void {
  const existing = engine.getMachineTile(tx, ty);
  if (existing && existing.type === MachineType.RESEARCH_SINK) {
    state.addFloatingText(tx * TILE_SIZE + 2, ty * TILE_SIZE, 'Research Hub is indestructible', '#60a5fa');
    return;
  }
  const removed = engine.removeMachine(tx, ty);
  if (!removed) return;
  if (removed.storedGold && removed.storedGold > 0) {
    const refundGold = Math.floor(removed.storedGold);
    if (refundGold > 0) {
      state.bag.addItem({
        itemId: 'gold_dust',
        name: 'Gold Dust',
        icon: '✨',
        category: 'resource',
        stackCount: refundGold,
        maxStack: Number.MAX_SAFE_INTEGER,
        toolId: 'GOLD_DUST',
      });
      state.addFloatingText(tx * TILE_SIZE + 2, ty * TILE_SIZE - 8, `+${refundGold} Gold Dust`, '#fbbf24');
    }
  }
  const pickup = pickupRemovedMachineIntoBag(removed.type, removed.paidMaterials, state.bag, state.economy);
  state.pushUndo({
    tx,
    ty,
    prevType: removed.type,
    prevDir: 1,
    prevPaid: removed.paidMaterials,
    newType: MachineType.NONE,
  });
  const parts = Object.entries(pickup.refundedEconomy)
    .map(([k, v]) => `+${v} ${RESOURCE_LABELS[k as ResourceKey]}`)
    .join(' ');
  if (pickup.addedItem && pickup.itemName) {
    state.addFloatingText(tx * TILE_SIZE + 2, ty * TILE_SIZE, `+1 ${pickup.itemName}`, '#4ade80');
  } else if (parts) {
    state.addFloatingText(tx * TILE_SIZE + 2, ty * TILE_SIZE, parts, '#4ade80');
  }
  state.syncActiveToolFromHotbar();
  sfx.playPlace(true);
  hud.renderHotbar();
  hud.syncTopBar();
}

function performUndo(): void {
  const act = state.undoStack.pop();
  if (!act) return;
  if (act.newType !== MachineType.NONE) {
    const removed = engine.removeMachine(act.tx, act.ty);
    if (removed) {
      pickupRemovedMachineIntoBag(removed.type, removed.paidMaterials, state.bag, state.economy);
      state.syncActiveToolFromHotbar();
      sfx.playPlace(true);
    }
  } else if (act.prevType !== MachineType.NONE && state.economy.canAfford(act.prevType)) {
    const paid = state.economy.spendForMachine(act.prevType);
    engine.placeMachine(act.tx, act.ty, act.prevType, act.prevDir, paid);
    sfx.playPlace(false);
  }
  hud.renderHotbar();
}

function applyActiveToolAt(gx: number, gy: number, isRight: boolean): void {
  if (!state.started || hud.isModalOpen()) return;

  if (state.activeTool === 'STORAGE_ZONE_BRUSH') {
    if (engine.inBounds(gx, gy)) {
      const tx = Math.floor(gx / TILE_SIZE);
      const ty = Math.floor(gy / TILE_SIZE);
      if (isRight) {
        state.storageZone.eraseCircle(tx, ty, 1);
      } else {
        state.storageZone.paintCircle(tx, ty, 1);
      }
    }
    return;
  }

  const isRangedWeapon = state.activeTool === 'FLAMETHROWER' || state.activeTool === 'EXPLOSIVE_LAUNCHER';
  if (!isRangedWeapon) {
    const inReach = isWithinReachTiles(
      player.x + player.w / 2,
      player.y + player.h / 2,
      gx,
      gy,
      state.playerReachTiles,
      state.economy.godMode
    );
    if (!inReach) {
      return;
    }
  }

  if (state.activeTool === 'WATER_BRUSH') {
    if (engine.inBounds(gx, gy)) {
      const res = applyWaterBrush(
        {
          width: GRID_W,
          height: GRID_H,
          tileSize: TILE_SIZE,
          tilesW: TILES_W,
          cells: engine.cells,
          life: engine.life,
          cellTempGrid: engine.air.cellTempGrid,
          airTempGrid: engine.air.airTempGrid,
        },
        gx,
        gy,
        isRight ? 'erase' : 'place',
        state.waterBrush
      );
      if (res.changedCount > 0) {
        engine.wakeChunkAtPixel(gx, gy);
        sfx.playSplash();
      }
    }
    return;
  }

  // Clicking a placed Gold Shop within reach opens the Gold Shop modal
  if (!isRight && state.activeTool !== 'DEMOLISH' && engine.inBounds(gx, gy)) {
    const hoverTile = engine.getMachineAtPixel(gx, gy);
    if (hoverTile && hoverTile.type === MachineType.GOLD_SHOP) {
      hud.openGoldShop();
      leftDown = false;
      return;
    }
  }

  // Right-clicking a Gold Basin while holding Gold Dust or Gold Nugget deposits directly
  if (isRight && (state.activeTool === 'GOLD_DUST' || state.activeTool === 'GOLD_NUGGET') && engine.inBounds(gx, gy)) {
    const hoverTile = engine.getMachineAtPixel(gx, gy);
    if (hoverTile && hoverTile.type === MachineType.GOLD_BASIN) {
      const tx = Math.floor(gx / TILE_SIZE);
      const ty = Math.floor(gy / TILE_SIZE);
      const anchorTx = tx - (hoverTile.anchorDx ?? 0);
      const anchorTy = ty - (hoverTile.anchorDy ?? 0);
      const anchor = engine.getMachineTile(anchorTx, anchorTy);
      if (anchor) {
        const cap = anchor.maxGold ?? 500;
        const cur = anchor.storedGold ?? 0;
        const itemId = state.activeTool === 'GOLD_NUGGET' ? 'gold_nugget' : 'gold_dust';
        const goldVal = state.activeTool === 'GOLD_NUGGET' ? 2 : 1;
        if (cur < cap && (state.economy.godMode || state.bag.consumeItem(itemId, 1))) {
          anchor.storedGold = Math.min(cap, cur + goldVal);
          sfx.playPlace(false);
          hud.renderHotbar();
          hud.syncTopBar();
        }
      }
      return;
    }
  }

  // Left-clicking a Sluice Box with Hand collects trapped Gold Dust
  if (!isRight && state.activeTool === 'HAND' && engine.inBounds(gx, gy)) {
    const hoverTile = engine.getMachineAtPixel(gx, gy);
    if (hoverTile && hoverTile.type === MachineType.SLUICE_BOX) {
      const tx = Math.floor(gx / TILE_SIZE);
      const ty = Math.floor(gy / TILE_SIZE);
      const anchorTx = tx - (hoverTile.anchorDx ?? 0);
      const anchorTy = ty - (hoverTile.anchorDy ?? 0);
      const anchor = engine.getMachineTile(anchorTx, anchorTy);
      if (anchor && (anchor.storedGold ?? 0) > 0) {
        const take = Math.floor(anchor.storedGold!);
        anchor.storedGold = 0;
        state.bag.addItem({
          itemId: 'gold_dust',
          name: 'Gold Dust',
          icon: '✨',
          category: 'resource',
          stackCount: take,
          maxStack: Number.MAX_SAFE_INTEGER,
          toolId: 'GOLD_DUST',
        });
        state.addFloatingText(tx * TILE_SIZE + 2, ty * TILE_SIZE - 8, `+${take} Gold Dust`, '#fbbf24');
        sfx.playDig();
        hud.renderHotbar();
        leftDown = false;
        return;
      }
    }
  }

  const isPlaceableItem =
    state.activeTool === 'DIRT_BLOCK' ||
    state.activeTool === 'SAND_BLOCK' ||
    state.activeTool === 'GOLD_DUST' ||
    state.activeTool === 'LEAVES_BLOCK' ||
    state.activeTool === 'SAPLING' ||
    state.activeTool === 'WOOD_BLOCK' ||
    state.activeTool === 'STONE_BLOCK' ||
    state.activeTool === 'LOOSE_STONE' ||
    state.activeTool === 'CRUSHED_STONE' ||
    state.activeTool === 'FINE_STONE' ||
    state.activeTool === 'COAL_BLOCK';

  const heldMachineType = toolToMachine(state.activeTool);
  const heldMachineItemId = heldMachineType !== MachineType.NONE ? findItemIdForTool(state.activeTool) : null;
  const hasPlaceableMachine =
    heldMachineType !== MachineType.NONE &&
    heldMachineType !== MachineType.COPPER_WIRE &&
    (state.economy.godMode ||
      (heldMachineItemId !== null
        ? state.bag.getCount(heldMachineItemId) >= 1
        : state.economy.canAfford(heldMachineType)));

  if (isRight && !isPlaceableItem) {
    const tx = Math.floor(gx / TILE_SIZE);
    const ty = Math.floor(gy / TILE_SIZE);
    if (hasPlaceableMachine && state.isToolUnlocked(state.activeTool)) {
      const { w, h } = getRotatedMachineDimensions(heldMachineType, state.placeRotation);
      const res = tryPlaceMachineFromBagOrEconomy({
        tx,
        ty,
        w,
        h,
        toolId: state.activeTool,
        machineType: heldMachineType,
        bag: state.bag,
        economy: state.economy,
        grid: {
          tilesW: TILES_W,
          tilesH: TILES_H,
          isTileOccupied: (ox, oy) => {
            const occ = engine.getMachineTile(ox, oy);
            return Boolean(occ && occ.type !== MachineType.NONE);
          },
          placeMachine: (ptx, pty, paid) =>
            engine.placeMachine(ptx, pty, heldMachineType, state.placeDir, paid, state.placeRotation),
        },
      });
      if (res.placed) {
        if (
          heldMachineType === MachineType.HAND_CRANK ||
          heldMachineType === MachineType.WATERWHEEL ||
          heldMachineType === MachineType.WIND_TURBINE ||
          heldMachineType === MachineType.STEAM_TURBINE
        ) {
          state.tutorial.completeStep('place_generator');
        }
        state.pushUndo({
          tx,
          ty,
          prevType: MachineType.NONE,
          prevDir: 1,
          prevPaid: res.paid,
          newType: heldMachineType,
        });
        const placedTile = engine.getMachineTile(tx, ty);
        if (placedTile && heldMachineType === MachineType.FILTER) {
          placedTile.filterMaterial = state.filterMaterial;
          placedTile.filterMode = state.filterMode;
        }
        state.syncActiveToolFromHotbar();
        sfx.playPlace(false);
        hud.renderHotbar();
        hud.renderTutorialGuide();
      }
      return;
    }
    if (state.activeTool === 'COPPER_WIRE' && engine.hasWire(tx, ty) && engine.removeWire(tx, ty)) {
      pickupRemovedMachineIntoBag(MachineType.COPPER_WIRE, {}, state.bag, state.economy);
      state.syncActiveToolFromHotbar();
      sfx.playPlace(true);
      hud.renderHotbar();
      return;
    }
    demolishAtTile(tx, ty);
    return;
  }

  if (!state.isToolUnlocked(state.activeTool)) {
    return;
  }

  // Mouse 1 gathers when holding a placeable item (Mouse 2 places it)
  if (!isRight && isPlaceableItem) {
    if (engine.inBounds(gx, gy)) {
      if (lockedDigMaterial === null) {
        const mat = engine.getCell(gx, gy);
        if (isDiggable(mat)) {
          lockedDigMaterial = mat;
        }
      }
      if (lockedDigMaterial !== null) {
        const matKind =
          lockedDigMaterial === Material.STONE
            ? 'STONE'
            : lockedDigMaterial === Material.DIRT
              ? 'DIRT'
              : lockedDigMaterial === Material.WOOD_LOG
                ? 'WOOD_LOG'
                : 'OTHER';
        const profile = getGatherProfile(
          'HAND',
          matKind,
          state.researchSystem.isUnlocked('mining_efficiency'),
          state.energyUpgrades.getGatherSpeedMultiplier() * state.goldShop.getMiningSpeedMultiplier()
        );
        if (profile.cooldownTicks > 1 && engine.tick % profile.cooldownTicks !== 0) {
          return;
        }
        const digRadius = profile.radius + state.goldShop.getPickupRadiusBonus();
        const scooped = engine.digCircle(gx, gy, digRadius, lockedDigMaterial);
        if (scooped.length > 0) {
          for (const m of scooped) state.economy.addScoopedMaterial(m);
          collectDugMaterialsWithWoodConservation(
            scooped,
            engine.lastDugIndices,
            state.bag,
            woodConservation,
            profile.stoneYieldMultiplier + state.goldShop.getMiningYieldBonus()
          );
          state.syncActiveToolFromHotbar();
          sfx.playDig();
          hud.renderHotbar();
        }
      }
    }
    return;
  }

  if (state.activeTool === 'FLINT_AND_STEEL') {
    const now = performance.now();
    if (now - flintLastStrikeMs < FLINT_AND_STEEL_COOLDOWN_MS) return;
    flintLastStrikeMs = now;
    leftDown = false; // 1 click = 1 charge

    const px = player.x + player.w / 2;
    const py = player.y + player.h / 2;
    const sparks = computeAimedSparkCone(px, py, gx, gy, 4, 155, 0.2);
    for (const sp of sparks) {
      flamethrower.droplets.push({
        x: px,
        y: py,
        vx: sp.vx,
        vy: sp.vy,
        life: 0.28,
        maxLife: 0.28,
        temperatureC: 900,
      });
    }
    if (engine.inBounds(gx, gy) && Math.hypot(gx - px, gy - py) <= 64) {
      const strike = tryStrikeFireAtCell(engine.cells, engine.life, GRID_W, GRID_H, gx, gy, 3);
      if (strike.ignitedLeaves + strike.ignitedWood + strike.ignitedCoal + strike.sparksSpawned > 0) {
        engine.wakeChunkAtPixel(gx, gy);
      }
    }
    sfx.playPlace(false);

    if (!state.economy.godMode) {
      const dur = state.bag.consumeActiveSlotDurability(1);
      if (dur.destroyed) {
        sfx.playDig();
        state.addFloatingText(px, py - 10, 'Flint & Steel broke!', '#f87171');
        state.syncActiveToolFromHotbar();
      }
      hud.renderHotbar();
    }
    return;
  }

  if (state.activeTool === 'FLAMETHROWER') {
    flamethrower.fireStream(player.x + player.w / 2, player.y + player.h / 2, gx, gy, 3, 210);
    return;
  }

  if (state.activeTool === 'EXPLOSIVE_LAUNCHER') {
    state.explosiveLauncher.fire(player.x + player.w / 2, player.y + player.h / 2, gx, gy, 260);
    return;
  }

  if (state.activeTool === 'RAW_WOOD') {
    const check = canPlaceInventoryItemInWorld('wood_log');
    if (!check.allowed) {
      state.addFloatingText(gx, gy - 6, check.reason ?? 'Craft into Wood Block first', '#fbbf24');
      leftDown = false;
    }
    return;
  }

  if (state.activeTool === 'DIRT_BLOCK') {
    if (engine.inBounds(gx, gy)) {
      let hasEmpty = false;
      for (let dy = -1; dy <= 1 && !hasEmpty; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const px = gx + dx;
          const py = gy + dy;
          if (engine.inBounds(px, py) && engine.getCell(px, py) === Material.EMPTY && engine.getMachineAtPixel(px, py)?.type !== MachineType.RESEARCH_SINK) {
            hasEmpty = true;
            break;
          }
        }
      }
      if (hasEmpty && tryConsumeForPlacement(state.bag, 'dirt', state.economy.godMode)) {
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const px = gx + dx;
            const py = gy + dy;
            if (engine.inBounds(px, py) && engine.getCell(px, py) === Material.EMPTY && engine.getMachineAtPixel(px, py)?.type !== MachineType.RESEARCH_SINK) {
              engine.setCell(px, py, Material.DIRT);
              state.blockHealth.clearTile(Math.floor(px / TILE_SIZE), Math.floor(py / TILE_SIZE));
            }
          }
        }
        state.syncActiveToolFromHotbar();
        hud.renderHotbar();
        sfx.playPlace(false);
      }
    }
    return;
  }

  if (state.activeTool === 'SAND_BLOCK') {
    if (engine.inBounds(gx, gy)) {
      let hasEmpty = false;
      for (let dy = -1; dy <= 1 && !hasEmpty; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const px = gx + dx;
          const py = gy + dy;
          if (engine.inBounds(px, py) && engine.getCell(px, py) === Material.EMPTY && engine.getMachineAtPixel(px, py)?.type !== MachineType.RESEARCH_SINK) {
            hasEmpty = true;
            break;
          }
        }
      }
      if (hasEmpty && tryConsumeForPlacement(state.bag, 'sand', state.economy.godMode)) {
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const px = gx + dx;
            const py = gy + dy;
            if (engine.inBounds(px, py) && engine.getCell(px, py) === Material.EMPTY && engine.getMachineAtPixel(px, py)?.type !== MachineType.RESEARCH_SINK) {
              engine.setCell(px, py, Material.SAND);
            }
          }
        }
        state.syncActiveToolFromHotbar();
        hud.renderHotbar();
        sfx.playPlace(false);
      }
    }
    return;
  }

  if (state.activeTool === 'GOLD_DUST') {
    if (engine.inBounds(gx, gy)) {
      let hasEmpty = false;
      for (let dy = -1; dy <= 1 && !hasEmpty; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const px = gx + dx;
          const py = gy + dy;
          if (engine.inBounds(px, py) && engine.getCell(px, py) === Material.EMPTY && engine.getMachineAtPixel(px, py)?.type !== MachineType.RESEARCH_SINK) {
            hasEmpty = true;
            break;
          }
        }
      }
      if (hasEmpty && tryConsumeForPlacement(state.bag, 'gold_dust', state.economy.godMode)) {
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const px = gx + dx;
            const py = gy + dy;
            if (engine.inBounds(px, py) && engine.getCell(px, py) === Material.EMPTY && engine.getMachineAtPixel(px, py)?.type !== MachineType.RESEARCH_SINK) {
              engine.setCell(px, py, Material.GOLD);
              engine.wakeChunkAtPixel(px, py);
            }
          }
        }
        state.syncActiveToolFromHotbar();
        hud.renderHotbar();
        sfx.playPlace(false);
      }
    }
    return;
  }

  if (state.activeTool === 'LOOSE_STONE' || state.activeTool === 'CRUSHED_STONE' || state.activeTool === 'FINE_STONE') {
    const placeItemId =
      state.activeTool === 'LOOSE_STONE'
        ? 'stone'
        : state.activeTool === 'FINE_STONE'
          ? 'fine_stone'
          : 'crushed_stone';
    const placeMat =
      state.activeTool === 'LOOSE_STONE'
        ? Material.LOOSE_STONE
        : state.activeTool === 'FINE_STONE'
          ? Material.FINE_STONE
          : Material.CRUSHED_STONE;
    if (engine.inBounds(gx, gy)) {
      let hasEmpty = false;
      for (let dy = -1; dy <= 1 && !hasEmpty; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const px = gx + dx;
          const py = gy + dy;
          if (engine.inBounds(px, py) && engine.getCell(px, py) === Material.EMPTY && engine.getMachineAtPixel(px, py)?.type !== MachineType.RESEARCH_SINK) {
            hasEmpty = true;
            break;
          }
        }
      }
      if (hasEmpty && tryConsumeForPlacement(state.bag, placeItemId, state.economy.godMode)) {
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const px = gx + dx;
            const py = gy + dy;
            if (engine.inBounds(px, py) && engine.getCell(px, py) === Material.EMPTY && engine.getMachineAtPixel(px, py)?.type !== MachineType.RESEARCH_SINK) {
              engine.setCell(px, py, placeMat);
              engine.wakeChunkAtPixel(px, py);
            }
          }
        }
        state.syncActiveToolFromHotbar();
        hud.renderHotbar();
        sfx.playPlace(false);
      }
    }
    return;
  }

  if (state.activeTool === 'LEAVES_BLOCK') {
    if (engine.inBounds(gx, gy)) {
      let hasEmpty = false;
      for (let dy = -1; dy <= 1 && !hasEmpty; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const px = gx + dx;
          const py = gy + dy;
          if (engine.inBounds(px, py) && engine.getCell(px, py) === Material.EMPTY && engine.getMachineAtPixel(px, py)?.type !== MachineType.RESEARCH_SINK) {
            hasEmpty = true;
            break;
          }
        }
      }
      if (hasEmpty && tryConsumeForPlacement(state.bag, 'leaves', state.economy.godMode)) {
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const px = gx + dx;
            const py = gy + dy;
            if (engine.inBounds(px, py) && engine.getCell(px, py) === Material.EMPTY && engine.getMachineAtPixel(px, py)?.type !== MachineType.RESEARCH_SINK) {
              engine.setCell(px, py, Material.LEAF);
            }
          }
        }
        state.syncActiveToolFromHotbar();
        hud.renderHotbar();
        sfx.playPlace(false);
      }
    }
    return;
  }

  if (state.activeTool === 'SAPLING') {
    if (engine.inBounds(gx, gy) && engine.getMachineAtPixel(gx, gy)?.type !== MachineType.RESEARCH_SINK) {
      const sapCount = state.bag.getCount('sapling');
      if (state.economy.godMode || sapCount >= 1) {
        const res = state.treeFarm.dropOrPlantSapling(engine.cells, GRID_W, GRID_H, gx, gy, TILE_SIZE);
        if (!res.planted && !res.droppedLoose) {
          state.addFloatingText(gx, gy - 6, res.reason ?? 'Plant saplings on Dirt', '#f87171');
          rightDown = false;
          return;
        }
        engine.wakeChunkAtPixel(res.x, res.y);
        if (!state.economy.godMode) {
          state.bag.consumeItem('sapling', 1);
          state.syncActiveToolFromHotbar();
          hud.renderHotbar();
        }
        if (res.droppedLoose) {
          state.addFloatingText(res.x, res.y - 6, '1 sapling per tile', '#fbbf24');
        }
        rightDown = false;
        sfx.playPlace(false);
      }
    }
    return;
  }

  if (state.activeTool === 'WOOD_BLOCK') {
    if (engine.inBounds(gx, gy)) {
      let hasEmpty = false;
      for (let dy = -1; dy <= 1 && !hasEmpty; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const px = gx + dx;
          const py = gy + dy;
          if (engine.inBounds(px, py) && engine.getCell(px, py) === Material.EMPTY && engine.getMachineAtPixel(px, py)?.type !== MachineType.RESEARCH_SINK) {
            hasEmpty = true;
            break;
          }
        }
      }
      if (hasEmpty && tryConsumeForPlacement(state.bag, 'wood_block', state.economy.godMode)) {
        const placedIndices: number[] = [];
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const px = gx + dx;
            const py = gy + dy;
            if (engine.inBounds(px, py) && engine.getCell(px, py) === Material.EMPTY && engine.getMachineAtPixel(px, py)?.type !== MachineType.RESEARCH_SINK) {
              engine.setCell(px, py, Material.WOOD_LOG);
              placedIndices.push(py * GRID_W + px);
            }
          }
        }
        woodConservation.registerPlacedWoodUnit(placedIndices);
        state.syncActiveToolFromHotbar();
        hud.renderHotbar();
        sfx.playPlace(false);
      }
    }
    return;
  }

  if (state.activeTool === 'STONE_BLOCK') {
    if (engine.inBounds(gx, gy)) {
      let hasEmpty = false;
      for (let dy = -1; dy <= 1 && !hasEmpty; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const px = gx + dx;
          const py = gy + dy;
          if (engine.inBounds(px, py) && engine.getCell(px, py) === Material.EMPTY && engine.getMachineAtPixel(px, py)?.type !== MachineType.RESEARCH_SINK) {
            hasEmpty = true;
            break;
          }
        }
      }
      if (hasEmpty && tryConsumeForPlacement(state.bag, 'stone_block', state.economy.godMode)) {
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const px = gx + dx;
            const py = gy + dy;
            if (engine.inBounds(px, py) && engine.getCell(px, py) === Material.EMPTY && engine.getMachineAtPixel(px, py)?.type !== MachineType.RESEARCH_SINK) {
              engine.setCell(px, py, Material.STONE);
              state.blockHealth.clearTile(Math.floor(px / TILE_SIZE), Math.floor(py / TILE_SIZE));
            }
          }
        }
        state.syncActiveToolFromHotbar();
        hud.renderHotbar();
        sfx.playPlace(false);
      }
    }
    return;
  }

  if (state.activeTool === 'COAL_BLOCK') {
    if (engine.inBounds(gx, gy)) {
      let hasEmpty = false;
      for (let dy = -1; dy <= 1 && !hasEmpty; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const px = gx + dx;
          const py = gy + dy;
          if (engine.inBounds(px, py) && engine.getCell(px, py) === Material.EMPTY && engine.getMachineAtPixel(px, py)?.type !== MachineType.RESEARCH_SINK) {
            hasEmpty = true;
            break;
          }
        }
      }
      if (hasEmpty && tryConsumeForPlacement(state.bag, 'COAL', state.economy.godMode)) {
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const px = gx + dx;
            const py = gy + dy;
            if (engine.inBounds(px, py) && engine.getCell(px, py) === Material.EMPTY && engine.getMachineAtPixel(px, py)?.type !== MachineType.RESEARCH_SINK) {
              engine.setCell(px, py, Material.COAL);
            }
          }
        }
        state.syncActiveToolFromHotbar();
        hud.renderHotbar();
        sfx.playPlace(false);
      }
    }
    return;
  }

  if (state.activeTool !== 'DEMOLISH' && engine.inBounds(gx, gy)) {
    const hoverTile = engine.getMachineAtPixel(gx, gy);
    if (hoverTile && hoverTile.type === MachineType.ONE_WAY_VALVE) {
      hoverTile.valveOpen = !(hoverTile.valveOpen ?? true);
      leftDown = false;
      sfx.playPlace(false);
      return;
    }
  }

  if (state.activeTool === 'HAND' && engine.inBounds(gx, gy)) {
    const hoverTile = engine.getMachineAtPixel(gx, gy);
    if (hoverTile && hoverTile.type === MachineType.HAND_CRANK) {
      hoverTile.crankedTick = 4;
      return;
    }
  }

  if (state.activeTool === 'HAND') {
    if (engine.inBounds(gx, gy)) {
      if (lockedDigMaterial === null) {
        const mat = engine.getCell(gx, gy);
        const handAllowed =
          mat === Material.WOOD_LOG ||
          mat === Material.LEAF ||
          mat === Material.DIRT ||
          mat === Material.SAND ||
          mat === Material.SAND_GRAVEL ||
          mat === Material.GOLD ||
          mat === Material.STONE ||
          mat === Material.LOOSE_STONE ||
          mat === Material.CRUSHED_STONE ||
          mat === Material.FINE_STONE ||
          mat === Material.SNOW ||
          mat === Material.SEED ||
          mat === Material.WET_SEED ||
          mat === Material.RESIDUE ||
          mat === Material.BURNT_RESIDUE;
        if (isDiggable(mat) && handAllowed) {
          lockedDigMaterial = mat;
        }
      }
      if (lockedDigMaterial !== null) {
        const matKind =
          lockedDigMaterial === Material.STONE
            ? 'STONE'
            : lockedDigMaterial === Material.DIRT
              ? 'DIRT'
              : lockedDigMaterial === Material.WOOD_LOG
                ? 'WOOD_LOG'
                : 'OTHER';
        const profile = getGatherProfile(
          'HAND',
          matKind,
          state.researchSystem.isUnlocked('mining_efficiency'),
          state.energyUpgrades.getGatherSpeedMultiplier() * state.goldShop.getMiningSpeedMultiplier()
        );
        if (profile.cooldownTicks > 1 && engine.tick % profile.cooldownTicks !== 0) {
          return;
        }
        const digRadius = profile.radius + state.goldShop.getPickupRadiusBonus();
        const scooped = engine.digCircle(
          gx,
          gy,
          digRadius,
          lockedDigMaterial
        );
        if (scooped.length > 0) {
          for (const m of scooped) {
            state.economy.addScoopedMaterial(m);
          }
          collectDugMaterialsWithWoodConservation(
            scooped,
            engine.lastDugIndices,
            state.bag,
            woodConservation,
            profile.stoneYieldMultiplier + state.goldShop.getMiningYieldBonus()
          );
          state.syncActiveToolFromHotbar();
          sfx.playDig();
          hud.renderHotbar();
        }
      }
    }
    return;
  }

  if (state.activeTool === 'DEMOLISH') {
    demolishAtTile(Math.floor(gx / TILE_SIZE), Math.floor(gy / TILE_SIZE));
    return;
  }

  const mType = toolToMachine(state.activeTool);
  if (mType === MachineType.COPPER_WIRE) {
    const tx = Math.floor(gx / TILE_SIZE);
    const ty = Math.floor(gy / TILE_SIZE);
    if (engine.hasWire(tx, ty)) return;
    if (!state.economy.godMode && state.bag.getCount('copper_wire') < 1) return;
    if (!engine.placeWire(tx, ty)) return;
    tryConsumeForPlacement(state.bag, 'copper_wire', state.economy.godMode);
    state.tutorial.completeStep('route_copper_wire');
    state.syncActiveToolFromHotbar();
    sfx.playPlace(false);
    hud.renderHotbar();
    hud.renderTutorialGuide();
    return;
  }
  if (mType !== MachineType.NONE) {
    const tx = Math.floor(gx / TILE_SIZE);
    const ty = Math.floor(gy / TILE_SIZE);
    const existing = engine.getMachineTile(tx, ty);
    if (existing) {
      if (mType === MachineType.AIRLOCK && existing.type === MachineType.AIRLOCK) {
        existing.airlockClosed = !existing.airlockClosed;
        leftDown = false; // Toggle once per click
        sfx.playPlace(false);
        return;
      }
      if (existing.type === mType && existing.dir === state.placeDir && existing.rotation === state.placeRotation) return;
      const { w, h } = getRotatedMachineDimensions(mType, state.placeRotation);
      if (tx + w > TILES_W || ty + h > TILES_H) return;
      if (existing.type !== MachineType.NONE) {
        demolishAtTile(tx, ty);
      }
      const res = tryPlaceMachineFromBagOrEconomy({
        tx,
        ty,
        w,
        h,
        toolId: state.activeTool,
        machineType: mType,
        bag: state.bag,
        economy: state.economy,
        grid: {
          tilesW: TILES_W,
          tilesH: TILES_H,
          isTileOccupied: (ox, oy) => {
            const occ = engine.getMachineTile(ox, oy);
            return Boolean(occ && occ.type !== MachineType.NONE);
          },
          placeMachine: (tx, ty, paid) => engine.placeMachine(tx, ty, mType, state.placeDir, paid, state.placeRotation),
        },
      });
      if (!res.placed) return;
      if (
        mType === MachineType.HAND_CRANK ||
        mType === MachineType.WATERWHEEL ||
        mType === MachineType.WIND_TURBINE ||
        mType === MachineType.STEAM_TURBINE
      ) {
        state.tutorial.completeStep('place_generator');
      }
      state.pushUndo({
        tx,
        ty,
        prevType: MachineType.NONE,
        prevDir: 1,
        prevPaid: res.paid,
        newType: mType,
      });
      if (mType === MachineType.FILTER) {
        existing.filterMaterial = state.filterMaterial;
        existing.filterMode = state.filterMode;
      }
      state.syncActiveToolFromHotbar();
      sfx.playPlace(false);
      hud.renderHotbar();
      hud.renderTutorialGuide();
    }
  }
}

canvas.addEventListener('contextmenu', (e) => e.preventDefault());

canvas.addEventListener('mousedown', (e) => {
  mouseScreenX = e.clientX;
  mouseScreenY = e.clientY;
  lastMouseX = e.clientX;
  lastMouseY = e.clientY;
  const { gx, gy } = screenToGrid(e.clientX, e.clientY);
  lastDragGridX = gx;

  if (e.button === 1) {
    middleDown = true;
    cameraPeeking = true;
    return;
  }
  if (e.button === 0) {
    leftDown = true;
    applyActiveToolAt(gx, gy, false);
  } else if (e.button === 2) {
    rightDown = true;
    applyActiveToolAt(gx, gy, true);
  }
});

window.addEventListener('mousemove', (e) => {
  mouseScreenX = e.clientX;
  mouseScreenY = e.clientY;

  if (middleDown) {
    const dx = e.clientX - lastMouseX;
    const dy = e.clientY - lastMouseY;
    state.camera.x -= dx / state.camera.zoom;
    state.camera.y -= dy / state.camera.zoom;
    clampCamera();
    lastMouseX = e.clientX;
    lastMouseY = e.clientY;
    return;
  }

  const { gx, gy } = screenToGrid(e.clientX, e.clientY);
  if (leftDown) {
    if (Math.abs(gx - lastDragGridX) >= 2) {
      if (state.activeTool === 'CONVEYOR' || state.activeTool === 'SHAKER' || state.activeTool === 'LAUNCHER') {
        state.placeDir = gx > lastDragGridX ? 1 : -1;
        hud.renderHotbar();
      }
      lastDragGridX = gx;
    }
    if (state.activeTool !== 'FLAMETHROWER') {
      applyActiveToolAt(gx, gy, false);
    }
  } else if (rightDown) {
    applyActiveToolAt(gx, gy, true);
  }
  lastMouseX = e.clientX;
  lastMouseY = e.clientY;
});

window.addEventListener('mouseup', (e) => {
  if (e.button === 0) {
    leftDown = false;
    lockedDigMaterial = null;
  }
  if (e.button === 1) middleDown = false;
  if (e.button === 2) rightDown = false;
});

window.addEventListener(
  'wheel',
  (e) => {
    if (!state.started) return;
    if (!shouldScrollHotbarForWheelTarget(e.target as HTMLElement | null, hud.isModalOpen())) {
      return;
    }
    e.preventDefault();
    if (resolveWheelAction(e.shiftKey, e.ctrlKey) === 'zoom') {
      const nextCam = computeZoomedCamera(
        state.camera,
        e.deltaY,
        e.clientX,
        e.clientY,
        window.innerWidth,
        window.innerHeight,
        2.0,
        12.0
      );
      state.camera.x = nextCam.x;
      state.camera.y = nextCam.y;
      state.camera.zoom = nextCam.zoom;
      clampCamera();
      return;
    }
    if (e.deltaY !== 0) {
      const nextIdx = computeNextHotbarIndex(state.bag.activeHotbarIndex, e.deltaY, 10);
      state.selectHotbarSlot(nextIdx);
      hud.renderHotbar();
      hud.syncTopBar();
    }
  },
  { passive: false }
);

const KEY_TO_TOOL: Record<string, ToolId> = {
  '2': 'SHAKER',
  '3': 'COLLECTOR',
  '4': 'CONVEYOR',
  '5': 'LAUNCHER',
  '6': 'FILTER',
  '7': 'PUMP',
  '8': 'PIPE',
  '9': 'LIQUID_VENT',
  '0': 'BURNER',
  '-': 'KINETIC_PRESS',
  '=': 'WATER_SOURCE',
  q: 'SEAL_WALL',
  e: 'BLOWER',
  y: 'WIND_TURBINE',
  j: 'STEAM_TURBINE',
};

const HOTBAR_ACTIONS = [
  'hotbar1',
  'hotbar2',
  'hotbar3',
  'hotbar4',
  'hotbar5',
  'hotbar6',
  'hotbar7',
  'hotbar8',
  'hotbar9',
  'hotbar10',
] as const;

window.addEventListener('keydown', (e) => {
  if (hud.handleRebindKeyDown(e)) return;
  const activeEl = document.activeElement as HTMLElement | null;
  if (state.keybinds.shouldIgnoreHotkeys(activeEl?.tagName, activeEl?.isContentEditable)) return;

  const lower = e.key.toLowerCase();
  keys.add(lower);

  if ((e.ctrlKey || e.metaKey) && lower === 'z') {
    e.preventDefault();
    if (state.started) performUndo();
    return;
  }

  if (e.key === ' ') {
    e.preventDefault();
  }

  if (e.key === 'Escape') {
    if (hud.isModalOpen()) {
      hud.closeModals();
    } else if (state.bag.inventoryOpen) {
      state.bag.toggleInventory(false);
      hud.renderInventory();
    } else if (state.started) {
      hud.toggleSettings();
    }
    return;
  }
  if (!state.started) return;

  if (state.keybinds.matches('toggleTempOverlay', e.key)) {
    state.overlayMode = state.overlayMode === 'HEAT' ? 'NONE' : 'HEAT';
    hud.syncTopBar();
    return;
  }
  if (state.keybinds.matches('togglePressureOverlay', e.key)) {
    state.overlayMode = state.overlayMode === 'PRESSURE' ? 'NONE' : 'PRESSURE';
    hud.syncTopBar();
    return;
  }
  if (state.keybinds.matches('togglePause', e.key)) {
    state.paused = !state.paused;
    hud.syncTopBar();
    return;
  }
  if (e.key === 'F3') {
    e.preventDefault();
    showPerfHud = !showPerfHud;
    return;
  }
  if (state.keybinds.matches('toggleWiki', e.key) || e.key === 'F1') {
    e.preventDefault();
    const { gx, gy } = screenToGrid(mouseScreenX, mouseScreenY);
    hud.toggleWikiContextual(gx, gy);
    return;
  }
  if (state.keybinds.matches('toggleInventory', e.key) || lower === 'i' || lower === 'e') {
    e.preventDefault();
    state.bag.toggleInventory();
    hud.renderInventory();
    hud.syncTopBar();
    return;
  }
  for (let i = 0; i < HOTBAR_ACTIONS.length; i++) {
    if (state.keybinds.matches(HOTBAR_ACTIONS[i], e.key)) {
      state.selectHotbarSlot(i);
      hud.renderHotbar();
      hud.syncTopBar();
      return;
    }
  }
  if (state.keybinds.matches('toggleResearch', e.key)) {
    hud.toggleResearch();
    return;
  }
  if (state.keybinds.matches('rotatePlaceDir', e.key)) {
    state.rotatePlacement90();
    hud.renderHotbar();
    return;
  }

  const mappedTool = KEY_TO_TOOL[e.key];
  if (mappedTool && state.isToolUnlocked(mappedTool)) {
    state.activeTool = mappedTool;
    state.waterBrush.enabled = mappedTool === 'WATER_BRUSH';
    hud.renderHotbar();
  }
});

window.addEventListener('keyup', (e) => {
  keys.delete(e.key.toLowerCase());
});

function clampCamera(): void {
  const halfW = window.innerWidth / (2 * state.camera.zoom);
  const halfH = window.innerHeight / (2 * state.camera.zoom);
  state.camera.x = Math.max(Math.min(halfW, GRID_W / 2), Math.min(GRID_W - Math.min(halfW, GRID_W / 2), state.camera.x));
  state.camera.y = Math.max(Math.min(halfH, GRID_H / 2), Math.min(GRID_H - Math.min(halfH, GRID_H / 2), state.camera.y));
}

function getVisibleBounds() {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const z = state.camera.zoom;
  const vx0 = Math.floor(state.camera.x - vw / (2 * z)) - 1;
  const vy0 = Math.floor(state.camera.y - vh / (2 * z)) - 1;
  const vwGrid = Math.ceil(vw / z) + 3;
  const vhGrid = Math.ceil(vh / z) + 3;
  return { vx0, vy0, vwGrid, vhGrid };
}

function renderScene(): void {
  const rStart = performance.now();
  let drawCalls = 0;
  let visibleChunks = 0;

  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const z = state.camera.zoom;

  ctx.fillStyle = '#080b11';
  ctx.fillRect(0, 0, vw, vh);
  drawCalls++;

  const { vx0, vy0, vwGrid, vhGrid } = getVisibleBounds();
  const camVp = createCameraViewport(state.camera.x, state.camera.y, vw, vh, z, TILE_SIZE, 3);
  visualManager.stepVisuals(Math.min(0.05, Math.max(1 / 120, perfFrameMs / 1000)), camVp);
  const lodStep = z < 0.7 ? 3 : z < 1.2 ? 2 : 1;
  const bufW = Math.max(1, Math.ceil(vwGrid / lodStep));
  const bufH = Math.max(1, Math.ceil(vhGrid / lodStep));
  ensureSimBuffer(bufW, bufH);
  engine.renderViewport(vx0, vy0, bufW, bufH, simPixels32!, lodStep);
  simCtx.putImageData(simImageData!, 0, 0);

  const offsetX = vw / 2 - state.camera.x * z;
  const offsetY = vh / 2 - state.camera.y * z;

  const wireModeActive = isWireToolActive(state.activeTool, state.bag.getActiveHotbarItem());
  wireWorldAlpha = stepWireOverlayAlpha(wireWorldAlpha, wireModeActive, 1 / 60);

  ctx.save();
  ctx.globalAlpha = wireWorldAlpha;
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(simCanvas, offsetX + vx0 * z, offsetY + vy0 * z, bufW * lodStep * z, bufH * lodStep * z);
  drawCalls++;

  // World border
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
  ctx.lineWidth = 1;
  ctx.strokeRect(offsetX, offsetY, GRID_W * z, GRID_H * z);
  drawCalls++;

  const txMin = Math.max(0, Math.floor(vx0 / TILE_SIZE));
  const txMax = Math.min(TILES_W - 1, Math.ceil((vx0 + vwGrid) / TILE_SIZE));
  const tyMin = Math.max(0, Math.floor(vy0 / TILE_SIZE));
  const tyMax = Math.min(TILES_H - 1, Math.ceil((vy0 + vhGrid) / TILE_SIZE));

  // 1. Cached static machine chunks (32x32 tiles = 128x128 px per chunk)
  const mcxMin = Math.max(0, (txMin / MACHINE_CHUNK_TILES) | 0);
  const mcxMax = Math.min(MACHINE_CHUNKS_W - 1, (txMax / MACHINE_CHUNK_TILES) | 0);
  const mcyMin = Math.max(0, (tyMin / MACHINE_CHUNK_TILES) | 0);
  const mcyMax = Math.min(MACHINE_CHUNKS_H - 1, (tyMax / MACHINE_CHUNK_TILES) | 0);

  for (let mcy = mcyMin; mcy <= mcyMax; mcy++) {
    for (let mcx = mcxMin; mcx <= mcxMax; mcx++) {
      const cIdx = mcy * MACHINE_CHUNKS_W + mcx;
      visibleChunks++;
      if (engine.machineChunkDirty[cIdx]) {
        rebuildMachineChunk(engine, mcx, mcy);
      }
      if (!machineChunkHasContent[cIdx]) continue;
      const chunkCanvas = machineChunkCanvases[cIdx];
      if (!chunkCanvas) continue;
      ctx.drawImage(
        chunkCanvas,
        offsetX + mcx * CHUNK_PX * z,
        offsetY + mcy * CHUNK_PX * z,
        CHUNK_PX * z,
        CHUNK_PX * z
      );
      drawCalls++;
    }
  }

  // 2. Dynamic machine details (LOD: only when zoomed in >= 1.8)
  if (z >= 1.8) {
    const size = TILE_SIZE * z;
    for (let ty = tyMin; ty <= tyMax; ty++) {
      for (let tx = txMin; tx <= txMax; tx++) {
        const m = engine.machines[ty * TILES_W + tx];
        if (m.type === MachineType.NONE) continue;

        let shakeX = 0;
        let shakeY = 0;
        if (m.type === MachineType.SHAKER && engine.tick - m.activeTick < 6 && !m.clogged) {
          shakeX = Math.sin(engine.tick * 1.9 + tx) * 0.35 * z;
          shakeY = Math.cos(engine.tick * 2.3 + ty) * 0.2 * z;
        }
        const sx = offsetX + tx * TILE_SIZE * z + shakeX;
        const sy = offsetY + ty * TILE_SIZE * z + shakeY;

        if (m.type === MachineType.CONVEYOR) {
          const phase = ((engine.tick >> 2) % 3) * m.dir * (z * 0.45);
          ctx.fillStyle = '#e0f2fe';
          ctx.beginPath();
          const cx = sx + size / 2 + phase * 0.4;
          const cy = sy + size / 2;
          ctx.moveTo(cx + m.dir * z * 0.9, cy);
          ctx.lineTo(cx - m.dir * z * 0.6, cy - z * 0.7);
          ctx.lineTo(cx - m.dir * z * 0.6, cy + z * 0.7);
          ctx.closePath();
          ctx.fill();
          drawCalls++;
        } else if (m.type === MachineType.SHAKER) {
          ctx.strokeStyle = m.clogged ? '#ef4444' : '#fde047';
          ctx.lineWidth = Math.max(1, z * 0.35);
          ctx.beginPath();
          if (m.dir === 1) {
            ctx.moveTo(sx + z * 0.4, sy + z * 0.6);
            ctx.lineTo(sx + size - z * 0.4, sy + size - z * 0.6);
          } else {
            ctx.moveTo(sx + size - z * 0.4, sy + z * 0.6);
            ctx.lineTo(sx + z * 0.4, sy + size - z * 0.6);
          }
          ctx.stroke();
          drawCalls++;
          if (m.clogged) {
            ctx.strokeStyle = '#ef4444';
            ctx.lineWidth = 2;
            ctx.strokeRect(sx - 1, sy - 1, size + 2, size + 2);
            drawCalls++;
          }
        } else if (m.type === MachineType.COLLECTOR) {
          ctx.fillStyle = '#facc15';
          ctx.fillRect(sx + z * 0.7, sy + z * 0.4, size - z * 1.4, z * 0.8);
          drawCalls++;
          if (!m.grounded) {
            const pulse = 0.5 + 0.5 * Math.sin(engine.tick * 0.25);
            ctx.strokeStyle = `rgba(248, 113, 113, ${0.4 + pulse * 0.6})`;
            ctx.lineWidth = 2;
            ctx.strokeRect(sx - 1, sy - 1, size + 2, size + 2);
            drawCalls++;
          }
        } else if (m.type === MachineType.LAUNCHER) {
          ctx.fillStyle = '#fdba74';
          ctx.beginPath();
          ctx.moveTo(sx + size / 2 + m.dir * z * 1.1, sy + z * 0.5);
          ctx.lineTo(sx + size / 2 - m.dir * z * 0.5, sy + size - z * 0.6);
          ctx.lineTo(sx + size / 2 + m.dir * z * 0.4, sy + size - z * 0.6);
          ctx.closePath();
          ctx.fill();
          drawCalls++;
        } else if (m.type === MachineType.FILTER) {
          const fColor = MATERIALS[m.filterMaterial].color;
          ctx.fillStyle = `rgb(${fColor[0]},${fColor[1]},${fColor[2]})`;
          ctx.fillRect(sx + z * 1.1, sy + z * 1.1, size - z * 2.2, size - z * 2.2);
          drawCalls++;
        } else if (m.type === MachineType.BLOWER) {
          const rot = m.rotation ?? (m.dir < 0 ? 2 : 0);
          const angle = rot * (Math.PI / 2);
          ctx.save();
          ctx.translate(sx + size / 2, sy + size / 2);
          ctx.rotate(angle);
          // Intake grille on back + nozzle collar on front
          ctx.strokeStyle = 'rgba(251, 146, 60, 0.7)';
          ctx.lineWidth = Math.max(1, z * 0.2);
          ctx.strokeRect(-size * 0.42, -size * 0.42, size * 0.84, size * 0.84);
          ctx.fillStyle = '#64748b';
          ctx.fillRect(-size * 0.44, -size * 0.28, z * 0.45, size * 0.56);
          ctx.fillStyle = (engine.tick & 4) === 0 ? '#fdba74' : '#fb923c';
          ctx.beginPath();
          ctx.moveTo(z * 1.15, 0);
          ctx.lineTo(-z * 0.55, -z * 0.75);
          ctx.lineTo(-z * 0.55, z * 0.75);
          ctx.closePath();
          ctx.fill();
          ctx.restore();
          drawCalls++;
        } else if (m.type === MachineType.AIRLOCK) {
          ctx.fillStyle = m.airlockClosed ? '#3b82f6' : 'rgba(59, 130, 246, 0.2)';
          ctx.fillRect(sx + z * 0.6, sy + z * 0.6, size - z * 1.2, size - z * 1.2);
          drawCalls++;
        } else if (m.type === MachineType.ONE_WAY_VALVE) {
          const isOpen = m.valveOpen !== false;
          const rot = m.rotation ?? (m.dir < 0 ? 2 : 0);
          ctx.save();
          ctx.translate(sx + size / 2, sy + size / 2);
          ctx.rotate(rot * (Math.PI / 2));
          ctx.strokeStyle = isOpen ? '#4ade80' : '#ef4444';
          ctx.lineWidth = Math.max(1.2, z * 0.25);
          ctx.strokeRect(-size * 0.42, -size * 0.42, size * 0.84, size * 0.84);
          ctx.fillStyle = isOpen ? '#4ade80' : '#ef4444';
          ctx.beginPath();
          ctx.moveTo(z * 1.05, 0);
          ctx.lineTo(-z * 0.65, -z * 0.72);
          ctx.lineTo(-z * 0.65, z * 0.72);
          ctx.closePath();
          ctx.fill();
          if (!isOpen) {
            ctx.strokeStyle = '#f8fafc';
            ctx.lineWidth = Math.max(1.5, z * 0.3);
            ctx.beginPath();
            ctx.moveTo(z * 0.9, -z * 0.95);
            ctx.lineTo(z * 0.9, z * 0.95);
            ctx.stroke();
          }
          ctx.restore();
          drawCalls++;
        } else if (m.type === MachineType.INSULATED_TANK) {
          if (m.anchorDx === 0 && m.anchorDy === 0) {
            const mw = 2 * size;
            const mh = 2 * size;
            ctx.strokeStyle = '#fb923c';
            ctx.lineWidth = Math.max(1.5, z * 0.28);
            ctx.strokeRect(sx + 1, sy + 1, mw - 2, mh - 2);
            ctx.strokeStyle = 'rgba(226, 232, 240, 0.35)';
            ctx.lineWidth = Math.max(1, z * 0.14);
            ctx.strokeRect(sx + z * 0.6, sy + z * 0.6, mw - z * 1.2, mh - z * 1.2);
            // Thermal indicator strip on right wall of tank
            const tankTempC = engine.air.getAirTemp(tx, ty);
            const thermRatio = computeThermalGlowRatio(tankTempC);
            if (thermRatio > 0.01) {
              const barH = Math.max(2, (mh - z * 1.4) * thermRatio);
              ctx.fillStyle = thermRatio > 0.5 ? '#ef4444' : '#fb923c';
              ctx.fillRect(sx + mw - z * 0.9, sy + mh - z * 0.7 - barH, Math.max(2, z * 0.45), barH);
            }
            drawCalls++;
          }
        } else if (m.type === MachineType.GOLD_BASIN) {
          if (m.anchorDx === 0 && m.anchorDy === 0) {
            const mw = 2 * size;
            const mh = size;
            ctx.fillStyle = '#334155';
            ctx.fillRect(sx + 1, sy + 1, mw - 2, mh - 2);
            ctx.strokeStyle = '#fbbf24';
            ctx.lineWidth = Math.max(1.2, z * 0.22);
            ctx.strokeRect(sx + 1, sy + 1, mw - 2, mh - 2);
            const cap = m.maxGold ?? 500;
            const cur = m.storedGold ?? 0;
            const ratio = Math.max(0, Math.min(1, cur / Math.max(1, cap)));
            if (ratio > 0.001) {
              const fillH = Math.max(1.5, (mh - 4) * ratio);
              ctx.fillStyle = '#facc15';
              ctx.fillRect(sx + 3, sy + mh - 2 - fillH, mw - 6, fillH);
            }
            if (z >= 4) {
              ctx.fillStyle = '#fef08a';
              ctx.font = `bold ${Math.max(8, Math.floor(z * 1.1))}px sans-serif`;
              ctx.textAlign = 'center';
              ctx.fillText(`${Math.floor(cur)}g`, sx + mw / 2, sy + mh * 0.68);
            }
            drawCalls += 3;
          }
        } else if (m.type === MachineType.GOLD_SHOP) {
          if (m.anchorDx === 0 && m.anchorDy === 0) {
            const mw = 2 * size;
            const mh = 2 * size;
            ctx.fillStyle = '#451a03';
            ctx.fillRect(sx + 1, sy + 1, mw - 2, mh - 2);
            ctx.strokeStyle = '#f59e0b';
            ctx.lineWidth = Math.max(1.5, z * 0.26);
            ctx.strokeRect(sx + 1, sy + 1, mw - 2, mh - 2);
            // Striped awning
            ctx.fillStyle = '#fbbf24';
            ctx.fillRect(sx + 2, sy + 2, mw - 4, Math.max(2, mh * 0.24));
            if (z >= 3.5) {
              ctx.fillStyle = '#fef3c7';
              ctx.font = `bold ${Math.max(8, Math.floor(z * 1.15))}px sans-serif`;
              ctx.textAlign = 'center';
              ctx.fillText('SHOP', sx + mw / 2, sy + mh * 0.72);
            }
            drawCalls += 4;
          }
        } else if (m.type === MachineType.SLUICE_BOX) {
          if (m.anchorDx === 0 && m.anchorDy === 0) {
            const { w, h } = getRotatedMachineDimensions(m.type, m.rotation ?? 0);
            const mw = w * size;
            const mh = h * size;
            ctx.strokeStyle = '#d97706';
            ctx.lineWidth = Math.max(1.2, z * 0.22);
            ctx.strokeRect(sx + 1, sy + 1, mw - 2, mh - 2);
            // Riffles
            ctx.fillStyle = '#92400e';
            const ribs = 4;
            for (let r = 1; r <= ribs; r++) {
              const rx = sx + (mw * r) / (ribs + 1);
              ctx.fillRect(rx - 0.5, sy + mh * 0.55, Math.max(1, z * 0.22), mh * 0.4);
            }
            const trapped = m.storedGold ?? 0;
            if (trapped > 0) {
              ctx.fillStyle = '#facc15';
              const ratio = Math.min(1, trapped / 20);
              ctx.fillRect(sx + 2, sy + mh - 2 - (mh * 0.35) * ratio, mw - 4, Math.max(1.5, (mh * 0.35) * ratio));
            }
            drawCalls += 3;
          }
        } else if (m.type === MachineType.ROCK_CRUSHER) {
          if (m.anchorDx === 0 && m.anchorDy === 0) {
            const mw = 2 * size;
            const mh = 2 * size;
            ctx.fillStyle = '#334155';
            ctx.fillRect(sx + 1, sy + 1, mw - 2, mh - 2);
            ctx.strokeStyle = (m.outputW ?? 0) > 10 ? '#f97316' : '#64748b';
            ctx.lineWidth = Math.max(1.4, z * 0.24);
            ctx.strokeRect(sx + 1, sy + 1, mw - 2, mh - 2);
            // Animated crushing jaws
            const jawOffset = (m.outputW ?? 0) > 10 ? Math.abs(Math.sin(engine.tick * 0.25)) * z * 0.45 : 0;
            ctx.fillStyle = '#cbd5e1';
            ctx.fillRect(sx + z * 0.5 + jawOffset, sy + mh * 0.3, z * 0.6, mh * 0.4);
            ctx.fillRect(sx + mw - z * 1.1 - jawOffset, sy + mh * 0.3, z * 0.6, mh * 0.4);
            if ((m.spinRate ?? 0) > 0.02) {
              ctx.fillStyle = '#fb923c';
              ctx.fillRect(sx + 2, sy + mh - 4, (mw - 4) * Math.min(1, m.spinRate!), 2.5);
            }
            drawCalls += 5;
          }
        } else if (m.type === MachineType.ELECTROLYSIS_CELL) {
          if (m.anchorDx === 0 && m.anchorDy === 0) {
            const mw = 2 * size;
            const mh = 2 * size;
            ctx.fillStyle = '#134e4a';
            ctx.fillRect(sx + 1, sy + 1, mw - 2, mh - 2);
            const active = (m.outputW ?? 0) > 10;
            ctx.strokeStyle = active ? '#2dd4bf' : '#475569';
            ctx.lineWidth = Math.max(1.4, z * 0.24);
            ctx.strokeRect(sx + 1, sy + 1, mw - 2, mh - 2);
            // Anode/cathode plates
            ctx.fillStyle = '#fbbf24';
            ctx.fillRect(sx + z * 0.7, sy + z * 0.6, Math.max(1.5, z * 0.3), mh - z * 1.2);
            ctx.fillStyle = '#e2e8f0';
            ctx.fillRect(sx + mw - z * 1.0, sy + z * 0.6, Math.max(1.5, z * 0.3), mh - z * 1.2);
            // Active bubbling/electroplating feedback when powered and processing
            if (active && (m.spinRate ?? 0) > 0.01) {
              ctx.fillStyle = '#5eead4';
              for (let b = 0; b < 3; b++) {
                const bx = sx + mw * (0.3 + b * 0.2);
                const by = sy + mh * 0.75 - ((engine.tick * 0.3 + b * 5) % (mh * 0.45));
                ctx.fillRect(bx, by, Math.max(1.5, z * 0.25), Math.max(1.5, z * 0.25));
              }
              ctx.fillStyle = '#facc15';
              ctx.fillRect(sx + 2, sy + mh - 4, (mw - 4) * Math.min(1, m.spinRate!), 2.5);
            }
            drawCalls += 6;
          }
        } else if (m.type === MachineType.WIND_TURBINE || m.type === MachineType.STEAM_TURBINE) {
          if (m.anchorDx === 0 && m.anchorDy === 0) {
            const { w, h } = getRotatedMachineDimensions(m.type, m.rotation ?? 0);
            const mw = w * size;
            const mh = h * size;
            ctx.strokeStyle = m.type === MachineType.WIND_TURBINE ? '#38bdf8' : '#a78bfa';
            ctx.lineWidth = Math.max(1.5, z * 0.22);
            ctx.strokeRect(sx + 1, sy + 1, mw - 2, mh - 2);
            // Rotation/spin indicator
            const cx = sx + mw / 2;
            const cy = sy + mh / 2;
            const angle = (m.rotation ?? 0) * (Math.PI / 2) + engine.tick * 0.08;
            ctx.beginPath();
            ctx.moveTo(cx - Math.cos(angle) * z * 1.3, cy - Math.sin(angle) * z * 1.3);
            ctx.lineTo(cx + Math.cos(angle) * z * 1.3, cy + Math.sin(angle) * z * 1.3);
            ctx.stroke();
            drawCalls += 2;
          }
        } else if (m.type === MachineType.HAND_CRANK) {
          const cx = sx + size / 2;
          const cy = sy + size / 2;
          const spin = m.spinRate ?? 0;
          const angle = engine.tick * (0.04 + spin * 0.35);
          ctx.strokeStyle = spin > 0.01 ? '#fbbf24' : '#d97706';
          ctx.lineWidth = Math.max(1.5, z * 0.22);
          ctx.beginPath();
          ctx.arc(cx, cy, size * 0.35, 0, Math.PI * 2);
          ctx.moveTo(cx, cy);
          ctx.lineTo(cx + Math.cos(angle) * size * 0.42, cy + Math.sin(angle) * size * 0.42);
          ctx.stroke();
          drawCalls++;
        } else if (m.type === MachineType.GRINDER) {
          const cx = sx + size / 2;
          const cy = sy + size / 2;
          const ratio = m.waterFlux ?? 0;
          const angle = engine.tick * (ratio > 0 ? 0.06 + ratio * 0.45 : 0);
          ctx.strokeStyle = ratio > 0 ? '#38bdf8' : '#64748b';
          ctx.lineWidth = Math.max(1.5, z * 0.22);
          ctx.beginPath();
          ctx.arc(cx, cy, size * 0.34, 0, Math.PI * 2);
          ctx.moveTo(cx - Math.cos(angle) * size * 0.32, cy - Math.sin(angle) * size * 0.32);
          ctx.lineTo(cx + Math.cos(angle) * size * 0.32, cy + Math.sin(angle) * size * 0.32);
          ctx.moveTo(cx - Math.sin(angle) * size * 0.32, cy + Math.cos(angle) * size * 0.32);
          ctx.lineTo(cx + Math.sin(angle) * size * 0.32, cy - Math.cos(angle) * size * 0.32);
          ctx.stroke();
          drawCalls++;
        } else if (m.type === MachineType.WATERWHEEL) {
          if (m.anchorDx === 0 && m.anchorDy === 0) {
            const mw = 2 * size;
            const mh = 2 * size;
            const cx = sx + mw / 2;
            const cy = sy + mh / 2;
            const spin = m.spinRate ?? 0;
            const angle = engine.tick * (spin * 0.28);
            ctx.strokeStyle = spin > 0.02 ? '#38bdf8' : '#0e7490';
            ctx.lineWidth = Math.max(1.5, z * 0.22);
            ctx.beginPath();
            ctx.arc(cx, cy, mw * 0.44, 0, Math.PI * 2);
            for (let k = 0; k < 4; k++) {
              const a = angle + (k * Math.PI) / 4;
              ctx.moveTo(cx - Math.cos(a) * mw * 0.42, cy - Math.sin(a) * mw * 0.42);
              ctx.lineTo(cx + Math.cos(a) * mw * 0.42, cy + Math.sin(a) * mw * 0.42);
            }
            ctx.stroke();
            drawCalls++;
          }
        } else if (m.type === MachineType.COPPER_WIRE) {
          const cx = sx + size / 2;
          const cy = sy + size / 2;
          const powered = engine.air.gridSupplyW > 0;
          ctx.strokeStyle = powered ? '#fbbf24' : '#b45309';
          ctx.fillStyle = powered ? '#fde68a' : '#d97706';
          ctx.lineWidth = Math.max(2.2, Math.min(3.5, z * 0.55));
          ctx.lineCap = 'round';
          const hasL = tx > 0 && isPowerConnectableMachine(engine.getMachineTile(tx - 1, ty)?.type ?? MachineType.NONE);
          const hasR = tx + 1 < TILES_W && isPowerConnectableMachine(engine.getMachineTile(tx + 1, ty)?.type ?? MachineType.NONE);
          const hasU = ty > 0 && isPowerConnectableMachine(engine.getMachineTile(tx, ty - 1)?.type ?? MachineType.NONE);
          const hasD = ty + 1 < TILES_H && isPowerConnectableMachine(engine.getMachineTile(tx, ty + 1)?.type ?? MachineType.NONE);
          ctx.beginPath();
          if (hasL) { ctx.moveTo(cx, cy); ctx.lineTo(sx, cy); }
          if (hasR) { ctx.moveTo(cx, cy); ctx.lineTo(sx + size, cy); }
          if (hasU) { ctx.moveTo(cx, cy); ctx.lineTo(cx, sy); }
          if (hasD) { ctx.moveTo(cx, cy); ctx.lineTo(cx, sy + size); }
          ctx.stroke();
          const dotR = Math.max(1.5, ctx.lineWidth * 0.6);
          ctx.fillRect(cx - dotR, cy - dotR, dotR * 2, dotR * 2);
          drawCalls += 2;
        } else if (m.type === MachineType.RESEARCH_SINK) {
          if (m.anchorDx === 0 && m.anchorDy === 0) {
            const mw = 6 * size;
            const mh = 6 * size;
            ctx.fillStyle = engine.air.gridSupplyW > 0 ? 'rgba(59, 130, 246, 0.32)' : 'rgba(30, 58, 138, 0.35)';
            ctx.fillRect(sx + 1, sy + 1, mw - 2, mh - 2);
            ctx.strokeStyle = engine.air.gridSupplyW > 0 ? '#60a5fa' : '#3b82f6';
            ctx.lineWidth = Math.max(1.5, z * 0.22);
            ctx.strokeRect(sx + 1, sy + 1, mw - 2, mh - 2);
            drawCalls += 2;
          }
        }

        if (engine.air.stressGrid[ty * TILES_W + tx] > 60) {
          ctx.strokeStyle = (engine.tick & 4) === 0 ? '#ef4444' : '#facc15';
          ctx.lineWidth = 1.5;
          ctx.strokeRect(sx, sy, size, size);
          drawCalls++;
        }

        const tileTempC = engine.air.cellTempGrid[ty * TILES_W + tx];
        if (tileTempC >= 60) {
          const glowIdx = Math.min(15, Math.max(0, Math.floor((tileTempC - 55) / 20)));
          ctx.fillStyle = tileTempC >= 100 ? HEAT_GLOW_RED[glowIdx] : HEAT_GLOW_ORANGE[glowIdx];
          ctx.fillRect(sx, sy, size, size);
          drawCalls++;
        }
      }
    }

    if (state.activeTool === 'STORAGE_ZONE_BRUSH' || state.overlayMode !== 'NONE') {
      const { indices, count } = state.storageZone.getActiveIndices();
      if (count > 0) {
        ctx.fillStyle = 'rgba(34, 211, 238, 0.24)';
        ctx.strokeStyle = 'rgba(34, 211, 238, 0.7)';
        ctx.lineWidth = 1;
        for (let k = 0; k < count; k++) {
          const ti = indices[k];
          const tx = ti % TILES_W;
          const ty = (ti / TILES_W) | 0;
          if (tx < txMin || tx > txMax || ty < tyMin || ty > tyMax) continue;
          const sx = offsetX + tx * size;
          const sy = offsetY + ty * size;
          ctx.fillRect(sx, sy, size, size);
          ctx.strokeRect(sx + 0.5, sy + 0.5, Math.max(1, size - 1), Math.max(1, size - 1));
          drawCalls += 2;
        }
      }
    }

    // Subtle crack overlays on damaged solid blocks
    for (let ty = tyMin; ty <= tyMax; ty++) {
      for (let tx = txMin; tx <= txMax; tx++) {
        const dmgRatio = state.blockHealth.getDamageRatio(tx, ty);
        if (dmgRatio <= 0) continue;
        const sx = offsetX + tx * size;
        const sy = offsetY + ty * size;
        ctx.strokeStyle = CRACK_STROKES[Math.min(9, Math.max(0, Math.floor(dmgRatio * 9)))];
        ctx.lineWidth = Math.max(1, z * 0.22);
        ctx.beginPath();
        ctx.moveTo(sx + size * 0.15, sy + size * 0.2);
        ctx.lineTo(sx + size * 0.55, sy + size * 0.5);
        ctx.lineTo(sx + size * 0.85, sy + size * 0.82);
        if (dmgRatio > 0.45) {
          ctx.moveTo(sx + size * 0.8, sy + size * 0.2);
          ctx.lineTo(sx + size * 0.25, sy + size * 0.78);
        }
        ctx.stroke();
        drawCalls++;
      }
    }
  }
  perfRenderTilesMs = performance.now() - rStart;

  // 3. Batched Uint32Array Pressure / Heat Overlays (skipped completely when toggled off, downsampled when zoomed out)
  if (state.overlayMode === 'PRESSURE' || state.overlayMode === 'HEAT') {
    const ovStart = performance.now();
    const ovStep = z < 3.0 ? 2 : 1;
    const spanX = Math.max(1, txMax - txMin + 1);
    const spanY = Math.max(1, tyMax - tyMin + 1);
    const ow = Math.max(1, Math.ceil(spanX / ovStep));
    const oh = Math.max(1, Math.ceil(spanY / ovStep));
    ensureOverlayBuffer(ow, oh);
    const ov = overlayPixels32!;
    ov.fill(0);

    if (state.overlayMode === 'PRESSURE') {
      for (let oy = 0; oy < oh; oy++) {
        const ty = Math.min(tyMax, tyMin + oy * ovStep);
        const outRow = oy * ow;
        const tileRow = ty * TILES_W;
        for (let ox = 0; ox < ow; ox++) {
          const tx = Math.min(txMax, txMin + ox * ovStep);
          const p = engine.air.pressureGrid[tileRow + tx];
          if (p >= 2) {
            const a = Math.min(155, Math.round((0.1 + p / 220) * 255));
            ov[outRow + ox] = p > 120 ? packColor(239, 68, 68, a) : packColor(251, 146, 60, a);
          } else if (p <= -2) {
            const a = Math.min(140, Math.round((0.1 + Math.abs(p) / 80) * 255));
            ov[outRow + ox] = packColor(56, 189, 248, a);
          }
        }
      }
    } else {
      for (let oy = 0; oy < oh; oy++) {
        const ty = Math.min(tyMax, tyMin + oy * ovStep);
        const outRow = oy * ow;
        const tileRow = ty * TILES_W;
        for (let ox = 0; ox < ow; ox++) {
          const tx = Math.min(txMax, txMin + ox * ovStep);
          const ti = tileRow + tx;
          const t = engine.air.sealedMask[ti] ? engine.air.cellTempGrid[ti] : engine.air.airTempGrid[ti];
          if (t <= 10) {
            const a = Math.min(120, Math.round(((12 - t) / 40) * 255));
            ov[outRow + ox] = packColor(56, 189, 248, a);
          } else if (t >= 28 && t < 120) {
            const a = Math.min(120, Math.round(((t - 25) / 200) * 255));
            ov[outRow + ox] = packColor(251, 146, 60, a);
          } else if (t >= 120) {
            const a = Math.min(165, Math.round((0.25 + (t - 120) / 400) * 255));
            ov[outRow + ox] = packColor(239, 68, 68, a);
          }
        }
      }
    }

    overlayCtx.putImageData(overlayImageData!, 0, 0);
    ctx.drawImage(
      overlayCanvas,
      offsetX + txMin * TILE_SIZE * z,
      offsetY + tyMin * TILE_SIZE * z,
      ow * ovStep * TILE_SIZE * z,
      oh * ovStep * TILE_SIZE * z
    );
    drawCalls++;

    // Airflow velocity arrows (LOD: only when zoomed in >= 1.8)
    if (state.overlayMode === 'PRESSURE' && z >= 1.8) {
      const size = TILE_SIZE * z;
      ctx.strokeStyle = 'rgba(248, 250, 252, 0.8)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let ty = tyMin; ty <= tyMax; ty++) {
        for (let tx = txMin; tx <= txMax; tx++) {
          if (((tx + ty) & 1) !== 0) continue;
          const ti = ty * TILES_W + tx;
          const vx = engine.air.airVelX[ti];
          const vy = engine.air.airVelY[ti];
          if (vx * vx + vy * vy > 0.0625) {
            const cx = offsetX + tx * TILE_SIZE * z + size / 2;
            const cy = offsetY + ty * TILE_SIZE * z + size / 2;
            ctx.moveTo(cx, cy);
            ctx.lineTo(cx + vx * z * 1.4, cy + vy * z * 1.4);
          }
        }
      }
      ctx.stroke();
      drawCalls++;
    }
    perfRenderOverlaysMs = performance.now() - ovStart;
  } else if (state.overlayMode === 'WIND') {
    ctx.strokeStyle = 'rgba(167, 243, 208, 0.55)';
    ctx.lineWidth = 1.2;
    const wx = state.climate.wind;
    const wStep = z < 1.5 ? 48 : 20;
    ctx.beginPath();
    for (let gy = Math.max(8, vy0); gy < Math.min(260, vy0 + vhGrid); gy += wStep) {
      for (let gx = vx0; gx < vx0 + vwGrid; gx += wStep) {
        const cx = offsetX + gx * z;
        const cy = offsetY + gy * z;
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx + wx * z * 10, cy);
      }
    }
    ctx.stroke();
    drawCalls++;
  }

  // Render active laser / air-cannon beams
  for (const b of laserBeams) {
    ctx.strokeStyle = b.color;
    ctx.lineWidth = Math.max(1.5, z * 0.5);
    ctx.beginPath();
    ctx.moveTo(offsetX + b.x1 * z, offsetY + b.y1 * z);
    ctx.lineTo(offsetX + b.x2 * z, offsetY + b.y2 * z);
    ctx.stroke();
  }

  // Render brief visual-only ambient mist motes (viewport-culled, zero allocations)
  const mist = engine.mistMotes;
  for (let mi = 0; mi < mist.capacity; mi++) {
    const rem = mist.life[mi];
    if (rem <= 0) continue;
    const mx = mist.x[mi];
    const my = mist.y[mi];
    if (!isPointInViewport(mx, my, camVp)) continue;
    const alpha = Math.max(0, Math.min(0.32, (rem / Math.max(0.1, mist.maxLife[mi])) * 0.32));
    ctx.fillStyle = `rgba(210, 228, 245, ${alpha.toFixed(2)})`;
    ctx.fillRect(offsetX + mx * z, offsetY + my * z, Math.max(1.5, z * 0.9), Math.max(1.5, z * 0.9));
  }

  // Render gravity-affected burning flamethrower droplets (viewport-culled)
  for (const d of flamethrower.droplets) {
    if (!isPointInViewport(d.x, d.y, camVp)) continue;
    const dx = offsetX + d.x * z;
    const dy = offsetY + d.y * z;
    ctx.fillStyle = d.life > 0.7 ? '#fef08a' : '#f97316';
    ctx.beginPath();
    ctx.arc(dx, dy, Math.max(2, z * 0.7), 0, Math.PI * 2);
    ctx.fill();
  }

  // Render explosive launcher bullets (viewport-culled)
  for (const b of state.explosiveLauncher.bullets) {
    if (!isPointInViewport(b.x, b.y, camVp)) continue;
    const bx = offsetX + b.x * z;
    const by = offsetY + b.y * z;
    ctx.fillStyle = '#f43f5e';
    ctx.beginPath();
    ctx.arc(bx, by, Math.max(2.2, z * 0.65), 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#fef08a';
    ctx.beginPath();
    ctx.arc(bx, by, Math.max(1.0, z * 0.3), 0, Math.PI * 2);
    ctx.fill();
  }

  // Render planted saplings seated 1 tile into soil (viewport-culled)
  for (const s of state.treeFarm.saplings.values()) {
    if (!isPointInViewport(s.x, s.y, camVp)) continue;
    const sx = offsetX + (s.x + 0.5) * z;
    const sy = offsetY + (s.y + 0.5) * z;
    const stemH = Math.max(4, z * (2.5 + s.growthProgress * 2.5));
    ctx.strokeStyle = '#78350f';
    ctx.lineWidth = Math.max(1.2, z * 0.45);
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(sx, sy - stemH);
    ctx.stroke();
    ctx.fillStyle = '#4ade80';
    ctx.beginPath();
    ctx.arc(sx, sy - stemH, Math.max(1.8, z * 0.75), 0, Math.PI * 2);
    ctx.fill();
  }

  // Render playable character
  player.render(ctx, offsetX, offsetY, z, engine.tick);

  // Restore 100% opacity for cables, junctions, terminals, and placement previews
  ctx.globalAlpha = 1.0;
  {
    const size = TILE_SIZE * z;
    const powered = engine.air.gridSupplyW > 0;
    ctx.strokeStyle = powered ? '#fbbf24' : '#d97706';
    ctx.fillStyle = powered ? '#fde68a' : '#f59e0b';
    ctx.lineWidth = Math.max(2.2, Math.min(3.5, z * 0.55));
    ctx.lineCap = 'round';
    const dotR = Math.max(1.5, ctx.lineWidth * 0.6);
    ctx.beginPath();
    for (let ty = tyMin; ty <= tyMax; ty++) {
      const row = ty * TILES_W;
      for (let tx = txMin; tx <= txMax; tx++) {
        if (engine.wires[row + tx] !== 1) continue;
        const sx = offsetX + tx * size;
        const sy = offsetY + ty * size;
        const cx = sx + size / 2;
        const cy = sy + size / 2;
        const hasL = engine.hasPowerConnectionAt(tx - 1, ty);
        const hasR = engine.hasPowerConnectionAt(tx + 1, ty);
        const hasU = engine.hasPowerConnectionAt(tx, ty - 1);
        const hasD = engine.hasPowerConnectionAt(tx, ty + 1);
        if (hasL) { ctx.moveTo(cx, cy); ctx.lineTo(sx, cy); }
        if (hasR) { ctx.moveTo(cx, cy); ctx.lineTo(sx + size, cy); }
        if (hasU) { ctx.moveTo(cx, cy); ctx.lineTo(cx, sy); }
        if (hasD) { ctx.moveTo(cx, cy); ctx.lineTo(cx, sy + size); }
        ctx.fillRect(cx - dotR, cy - dotR, dotR * 2, dotR * 2);
      }
    }
    ctx.stroke();
    drawCalls++;
  }

  // Render circular grab/reach range indicator around player in world space
  if (state.started && !hud.isModalOpen() && !state.economy.godMode) {
    const reachRadiusPx = getReachCircleRadiusScreenPx(state.playerReachTiles, TILE_SIZE, z);
    if (Number.isFinite(reachRadiusPx) && reachRadiusPx > 0) {
      const pcx = offsetX + (player.x + player.w / 2) * z;
      const pcy = offsetY + (player.y + player.h / 2) * z;
      ctx.save();
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.28)';
      ctx.lineWidth = 1.25;
      ctx.setLineDash([5, 5]);
      ctx.beginPath();
      ctx.arc(pcx, pcy, reachRadiusPx, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // Placement ghost preview with 4-way directional arrow for rotatable machines
    const mType = toolToMachine(state.activeTool);
    const ghostItemId = findItemIdForTool(state.activeTool);
    const canShowMachineGhost =
      mType !== MachineType.NONE &&
      (state.economy.godMode ||
        (ghostItemId !== null ? state.bag.getCount(ghostItemId) >= 1 : state.economy.canAfford(mType)));
    if (canShowMachineGhost) {
      const { gx, gy } = screenToGrid(mouseScreenX, mouseScreenY);
      const tx = (gx / TILE_SIZE) | 0;
      const ty = (gy / TILE_SIZE) | 0;
      if (tx >= 0 && tx < TILES_W && ty >= 0 && ty < TILES_H) {
        const { w, h } = getRotatedMachineDimensions(mType, state.placeRotation);
        const inReach =
          state.economy.godMode ||
          isWithinReachTiles(
            (player.x + player.w / 2) / TILE_SIZE,
            (player.y + player.h / 2) / TILE_SIZE,
            tx + w * 0.5,
            ty + h * 0.5,
            state.playerReachTiles
          );
        const px = offsetX + tx * TILE_SIZE * z;
        const py = offsetY + ty * TILE_SIZE * z;
        const pw = w * TILE_SIZE * z;
        const ph = h * TILE_SIZE * z;
        ctx.save();
        ctx.fillStyle = inReach ? 'rgba(56, 189, 248, 0.16)' : 'rgba(248, 113, 113, 0.16)';
        ctx.strokeStyle = inReach ? 'rgba(56, 189, 248, 0.85)' : 'rgba(248, 113, 113, 0.85)';
        ctx.lineWidth = Math.max(1.2, z * 0.25);
        ctx.fillRect(px, py, pw, ph);
        ctx.strokeRect(px, py, pw, ph);
        if (isDirectionalMachine(mType)) {
          const cx = px + pw / 2;
          const cy = py + ph / 2;
          const r = Math.min(pw, ph) * 0.36;
          ctx.translate(cx, cy);
          ctx.rotate(state.placeRotation * (Math.PI / 2));
          ctx.fillStyle = inReach ? '#facc15' : '#f87171';
          ctx.beginPath();
          ctx.moveTo(r, 0);
          ctx.lineTo(-r * 0.65, -r * 0.72);
          ctx.lineTo(-r * 0.65, r * 0.72);
          ctx.closePath();
          ctx.fill();
        }
        ctx.restore();
      }
    } else if (
      state.activeTool === 'GOLD_DUST' ||
      state.activeTool === 'DIRT_BLOCK' ||
      state.activeTool === 'SAND_BLOCK' ||
      state.activeTool === 'WOOD_BLOCK' ||
      state.activeTool === 'STONE_BLOCK' ||
      state.activeTool === 'LOOSE_STONE' ||
      state.activeTool === 'CRUSHED_STONE' ||
      state.activeTool === 'FINE_STONE' ||
      state.activeTool === 'LEAVES_BLOCK' ||
      state.activeTool === 'COAL_BLOCK'
    ) {
      const canShowBlockGhost =
        state.economy.godMode || (ghostItemId !== null && state.bag.getCount(ghostItemId) >= 1);
      if (canShowBlockGhost) {
        const { gx, gy } = screenToGrid(mouseScreenX, mouseScreenY);
        const cx = gx | 0;
        const cy = gy | 0;
        if (cx >= 0 && cx < GRID_W && cy >= 0 && cy < GRID_H) {
          const inReach =
            state.economy.godMode ||
            isWithinReachTiles(
              (player.x + player.w / 2) / TILE_SIZE,
              (player.y + player.h / 2) / TILE_SIZE,
              (cx + 0.5) / TILE_SIZE,
              (cy + 0.5) / TILE_SIZE,
              state.playerReachTiles
            );
          const px = offsetX + (cx - 1) * z;
          const py = offsetY + (cy - 1) * z;
          const pw = 3 * z;
          const ph = 3 * z;
          ctx.save();
          ctx.fillStyle = inReach ? 'rgba(250, 204, 21, 0.16)' : 'rgba(248, 113, 113, 0.16)';
          ctx.strokeStyle = inReach ? 'rgba(250, 204, 21, 0.85)' : 'rgba(248, 113, 113, 0.85)';
          ctx.lineWidth = Math.max(1.0, z * 0.2);
          ctx.fillRect(px, py, pw, ph);
          ctx.strokeRect(px, py, pw, ph);
          ctx.restore();
        }
      }
    }
  }

  // Floating +1 / salvage texts (viewport-culled)
  ctx.font = `bold ${Math.max(11, Math.round(z * 2.8))}px sans-serif`;
  ctx.textAlign = 'center';
  for (const ft of state.floatingTexts) {
    if (!isPointInViewport(ft.x, ft.y, camVp)) continue;
    const alpha = Math.max(0, ft.life / ft.maxLife);
    ctx.globalAlpha = alpha;
    ctx.fillStyle = ft.color;
    ctx.fillText(ft.text, offsetX + ft.x * z, offsetY + ft.y * z);
  }
  ctx.globalAlpha = 1;

  ctx.restore();

  // Render top-right local Minimap (2x camera span)
  const { minX: mMinX, minY: mMinY, spanW: mSpanW, spanH: mSpanH } = getMinimapBounds();
  engine.renderLocalMinimap(mMinX, mMinY, mSpanW, mSpanH, minimapImg32);
  minimapCtx.putImageData(minimapImg, 0, 0);

  // Camera viewport box on minimap
  const mx0 = ((vx0 - mMinX) / mSpanW) * MINIMAP_W;
  const my0 = ((vy0 - mMinY) / mSpanH) * MINIMAP_H;
  const mw = (vwGrid / mSpanW) * MINIMAP_W;
  const mh = (vhGrid / mSpanH) * MINIMAP_H;
  minimapCtx.strokeStyle = 'rgba(248, 250, 252, 0.85)';
  minimapCtx.lineWidth = 1;
  minimapCtx.strokeRect(mx0, my0, Math.max(4, mw), Math.max(4, mh));

  // Player dot on minimap
  const pmx = ((player.x + player.w / 2 - mMinX) / mSpanW) * MINIMAP_W;
  const pmy = ((player.y + player.h / 2 - mMinY) / mSpanH) * MINIMAP_H;
  minimapCtx.fillStyle = (engine.tick & 8) === 0 ? '#38bdf8' : '#facc15';
  minimapCtx.fillRect(pmx - 2, pmy - 2, 4, 4);

  hud.updateMinimapCoords(player.x, player.y);
  perfRenderMs = performance.now() - rStart;
  perfVisibleChunks = visibleChunks;
  perfDrawCalls = drawCalls;

  if (showPerfHud) {
    ctx.save();
    ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
    ctx.fillRect(14, vh - 128, 495, 58);
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 1;
    ctx.strokeRect(14, vh - 128, 495, 58);
    ctx.font = '11px monospace';
    ctx.fillStyle = '#e2e8f0';
    ctx.textAlign = 'left';
    ctx.fillText(
      `FPS:${perfFps}  Frame:${perfFrameMs.toFixed(1)}ms  Sim:${perfSimMs.toFixed(1)}ms  Ren:${perfRenderMs.toFixed(1)}ms  Zoom:${z.toFixed(2)}  LOD:${lodStep}x  Chunks:${perfVisibleChunks}  Draws:${perfDrawCalls}`,
      22,
      vh - 108
    );
    ctx.fillStyle = '#93c5fd';
    ctx.fillText(
      SimScheduler.formatDebugLine({
        simCoreMs: engine.lastSimCoreMs,
        simSecondaryMs: engine.lastSimSecondaryMs,
        renderTilesMs: perfRenderTilesMs,
        renderOverlaysMs: perfRenderOverlaysMs,
        activeCells: engine.lastActiveCells,
        simTickRateHz: engine.scheduler.simHz,
        actualSimHz: perfActualSimHz,
      }),
      22,
      vh - 88
    );
    ctx.restore();
  }
}

// Decoupled fixed-timestep loop (configured via engine.scheduler.simHz)
let accumulator = 0;
let lastTime = performance.now();
let autoSaveTimer = 0;

const biomeWorld = new BiomeWorld();
const flamethrower = new FlamethrowerSystem(120, 240);
const laserBeams: { x1: number; y1: number; x2: number; y2: number; color: string; life: number }[] = [];

function stepEnemiesAndDefenses(vx0: number, vy0: number, vwGrid: number, vhGrid: number): void {
  const dt = 1 / 60;
  flamethrower.step(
    dt,
    {
      width: GRID_W,
      height: GRID_H,
      tileSize: TILE_SIZE,
      tilesW: TILES_W,
      cells: engine.cells,
      life: engine.life,
      airTempGrid: engine.air.airTempGrid,
    }
  );
  for (let i = laserBeams.length - 1; i >= 0; i--) {
    laserBeams[i].life--;
    if (laserBeams[i].life <= 0) laserBeams.splice(i, 1);
  }

  // Active purification pylons in active window
  if (engine.tick % 20 === 0) {
    const tx0 = Math.max(0, Math.floor(vx0 / TILE_SIZE) - 8);
    const ty0 = Math.max(0, Math.floor(vy0 / TILE_SIZE) - 8);
    const tx1 = Math.min(TILES_W - 1, Math.ceil((vx0 + vwGrid) / TILE_SIZE) + 8);
    const ty1 = Math.min(TILES_H - 1, Math.ceil((vy0 + vhGrid) / TILE_SIZE) + 8);

    for (let ty = ty0; ty <= ty1; ty++) {
      for (let tx = tx0; tx <= tx1; tx++) {
        const m = engine.machines[ty * TILES_W + tx];
        if (m.type === MachineType.PURIFICATION_PYLON) {
          const sample = biomeWorld.sampleTile(tx, ty);
          if (sample.corruption > 0 && engine.tick % 120 === 0) {
            biomeWorld.purifiedZones.push({ x: tx, y: ty, radius: 35 });
            state.addFloatingText(tx * TILE_SIZE, ty * TILE_SIZE - 8, 'PURIFIED!', '#34d399');
          }
        }
      }
    }
  }
}

function frame(now: number): void {
  const fStart = performance.now();
  const rawDelta = Math.max(0, now - lastTime);
  const delta = Math.min(engine.scheduler.maxFrameDeltaMs, rawDelta);
  lastTime = now;

  const sStart = performance.now();
  if (state.started && !state.paused) {
    const leftKey = state.keybinds.getKey('moveLeft').toLowerCase();
    const rightKey = state.keybinds.getKey('moveRight').toLowerCase();
    const jumpKey = state.keybinds.getKey('jump').toLowerCase();
    const downKey = state.keybinds.getKey('moveDown').toLowerCase();
    const input = {
      left: !hud.isModalOpen() && ((leftKey && keys.has(leftKey)) || keys.has('arrowleft')),
      right: !hud.isModalOpen() && ((rightKey && keys.has(rightKey)) || keys.has('arrowright')),
      jump: !hud.isModalOpen() && ((jumpKey && keys.has(jumpKey === 'space' ? ' ' : jumpKey)) || keys.has('arrowup') || keys.has(' ')),
      down: !hud.isModalOpen() && ((downKey && keys.has(downKey)) || keys.has('arrowdown')),
    };

    if (input.left || input.right || input.jump) {
      cameraPeeking = false;
    }

    const schedStep = engine.scheduler.computeAccumulatorSteps(accumulator, rawDelta, state.settings.simSpeed);
    accumulator = schedStep.nextAccumulatorMs;

    // Fixed, zoom-independent simulation window around the player (320x200)
    const simX0 = Math.max(0, Math.floor(player.x - 160));
    const simY0 = Math.max(0, Math.floor(player.y - 100));
    const simX1 = Math.min(GRID_W, simX0 + 320);
    const simY1 = Math.min(GRID_H, simY0 + 200);

    for (let substep = 0; substep < schedStep.steps; substep++) {
      perfSimTicksCount++;
      state.climate.step();
      player.step(
        engine,
        input,
        state.energyUpgrades.getFlightDurationS(),
        state.energyUpgrades.getFlightRechargeMultiplier(),
        state.energyUpgrades.getMoveSpeedMultiplier(),
        state.economy.godMode
      );
      if (state.started && !hud.isModalOpen()) {
        const { gx, gy } = screenToGrid(mouseScreenX, mouseScreenY);
        if (leftDown) {
          applyActiveToolAt(gx, gy, false);
        } else if (rightDown) {
          applyActiveToolAt(gx, gy, true);
        }
      }
      engine.panningLevel = state.goldShop.getLevel('panning_efficiency');
      engine.step(simX0, simY0, simX1, simY1, state.climate);
      if ((engine.tick & 15) === 0) {
        hud.syncTopBar();
      }
      if (engine.tick % STORAGE_ZONE_REFRESH_INTERVAL_TICKS === 0 || state.storageZone.isDirty()) {
        let tankCount = 0;
        const tx0 = Math.max(0, (simX0 / TILE_SIZE) | 0);
        const ty0 = Math.max(0, (simY0 / TILE_SIZE) | 0);
        const tx1 = Math.min(TILES_W - 1, (simX1 / TILE_SIZE) | 0);
        const ty1 = Math.min(TILES_H - 1, (simY1 / TILE_SIZE) | 0);
        const cx0 = (tx0 / MACHINE_CHUNK_TILES) | 0;
        const cy0 = (ty0 / MACHINE_CHUNK_TILES) | 0;
        const cx1 = (tx1 / MACHINE_CHUNK_TILES) | 0;
        const cy1 = (ty1 / MACHINE_CHUNK_TILES) | 0;
        for (let cy = cy0; cy <= cy1 && tankCount < explicitTankIndices.length; cy++) {
          for (let cx = cx0; cx <= cx1 && tankCount < explicitTankIndices.length; cx++) {
            if (engine.chunkMachineCount[cy * MACHINE_CHUNKS_W + cx] === 0) continue;
            const bx0 = Math.max(tx0, cx * MACHINE_CHUNK_TILES);
            const by0 = Math.max(ty0, cy * MACHINE_CHUNK_TILES);
            const bx1 = Math.min(tx1, (cx + 1) * MACHINE_CHUNK_TILES - 1);
            const by1 = Math.min(ty1, (cy + 1) * MACHINE_CHUNK_TILES - 1);
            for (let ty = by0; ty <= by1 && tankCount < explicitTankIndices.length; ty++) {
              for (let tx = bx0; tx <= bx1 && tankCount < explicitTankIndices.length; tx++) {
                const ti = ty * TILES_W + tx;
                if (engine.machines[ti].type === MachineType.INSULATED_TANK) {
                  explicitTankIndices[tankCount++] = ti;
                }
              }
            }
          }
        }
        const scoped = state.storageZone.computeScopedStorageEnergy(
          engine.air,
          state.climate.ambientTemp,
          explicitTankIndices,
          tankCount
        );
        state.storageZone.markClean();
        const prevSummary = state.storageRegistry.getSummary();
        const prevTotal = prevSummary.thermalJ + prevSummary.pressureJ;
        const nextTotal = scoped.thermalJ + scoped.pressureJ;
        const rateW = (nextTotal - prevTotal) / (STORAGE_ZONE_REFRESH_INTERVAL_TICKS / 60);
        state.storageRegistry.setWorldThermalStorage(scoped.thermalJ, rateW * 0.5);
        state.storageRegistry.setWorldPressureStorage(scoped.pressureJ, rateW * 0.5);
        hud.updateStoredEnergyHud();
      }
      hud.recordEnergySample(1 / Math.max(10, state.settings.simTickRateHz), engine.air.gridSupplyW);
      const autoRp = state.researchSystem.stepAutoResearchFromPower(engine.air.gridSupplyW);
      if (autoRp.awarded > 0) {
        state.tutorial.completeStep('earn_research_point');
        hud.renderTutorialGuide();
        sfx.playUnlock();
        state.addFloatingText(player.x + player.w / 2, player.y - 8, '🔬 +1 Research Point!', '#38bdf8');
      }
      const explosions = state.explosiveLauncher.step(1 / 60, {
        tilesW: TILES_W,
        tilesH: TILES_H,
        tileSize: TILE_SIZE,
        isSolidTile: (tx, ty) => {
          const m = engine.machines[ty * TILES_W + tx];
          if (m.type !== MachineType.NONE && MACHINE_DEFS[m.type].solidToSand) return true;
          const cx = tx * TILE_SIZE + 1;
          const cy = ty * TILE_SIZE + 1;
          const mat = engine.getCell(cx, cy);
          const st = MATERIALS[mat].state;
          return st === MaterialState.STATIC || st === MaterialState.POWDER;
        },
        damageTile: (tx, ty, dmg) => {
          const m = engine.machines[ty * TILES_W + tx];
          if (m.type === MachineType.RESEARCH_SINK) return { damaged: false, broken: false };
          const cx = tx * TILE_SIZE + 1;
          const cy = ty * TILE_SIZE + 1;
          const mat = engine.getCell(cx, cy);
          if (mat === Material.BEDROCK) return { damaged: false, broken: false };
          if (m.type === MachineType.NONE && MATERIALS[mat].state !== MaterialState.STATIC && MATERIALS[mat].state !== MaterialState.POWDER) {
            return { damaged: false, broken: false };
          }
          const maxHp = getBlockMaxHpForCell(mat, m.type);
          const res = state.blockHealth.damageTile(tx, ty, dmg, maxHp);
          if (res.broken) {
            if (m.type !== MachineType.NONE) {
              engine.removeMachine(tx, ty);
            }
            for (let dy = 0; dy < TILE_SIZE; dy++) {
              for (let dx = 0; dx < TILE_SIZE; dx++) {
                const px = tx * TILE_SIZE + dx;
                const py = ty * TILE_SIZE + dy;
                if (engine.inBounds(px, py) && engine.getCell(px, py) !== Material.BEDROCK) {
                  engine.setCell(px, py, Material.EMPTY);
                }
              }
            }
            state.blockHealth.clearTile(tx, ty);
            engine.wakeChunkAtPixel(cx, cy);
            if (mat === Material.DIRT) {
              state.bag.addItem({ itemId: 'dirt', name: 'Dirt', icon: '🟫', stackCount: 1, maxStack: 999, category: 'resource', toolId: 'DIRT_BLOCK' });
            } else if (mat === Material.WOOD_LOG || mat === Material.BURNING_WOOD) {
              state.bag.addItem({ itemId: 'wood_log', name: 'Wood Log', icon: '🪵', stackCount: 1, maxStack: 999, category: 'resource', toolId: 'RAW_WOOD' });
            } else if (mat === Material.STONE) {
              state.bag.addItem({ itemId: 'stone', name: 'Stone', icon: '🪨', stackCount: 1, maxStack: 999, category: 'resource' });
            }
          }
          return { damaged: res.damaged, broken: res.broken };
        },
      });
      for (const exp of explosions) {
        sfx.playDig();
        state.addFloatingText(exp.tx * TILE_SIZE, exp.ty * TILE_SIZE - 4, `💥 ${exp.areaSize}×${exp.areaSize}`, '#fb7185');
      }
      const surplusW = Math.max(0, engine.air.gridSupplyW - engine.air.gridDemandW);
      if (surplusW > 0) {
        state.powerGrid.surplusEnergyJ = Math.min(1e9, state.powerGrid.surplusEnergyJ + surplusW * (1 / 60));
      }
      if (engine.tick % engine.scheduler.secondaryIntervalTicks === 0 && state.treeFarm.saplings.size > 0) {
        const secDt = engine.scheduler.secondaryIntervalTicks / Math.max(10, state.settings.simTickRateHz);
        const farmRes = state.treeFarm.stepSaplings(
          engine.cells,
          GRID_W,
          GRID_H,
          secDt,
          (sx, sy) => engine.air.getAirTemp(Math.floor(sx / TILE_SIZE), Math.floor(sy / TILE_SIZE)),
          (sx, sy) => {
            for (let dy = -6; dy <= 2; dy++) {
              for (let dx = -3; dx <= 3; dx++) {
                if (engine.inBounds(sx + dx, sy + dy) && engine.getCell(sx + dx, sy + dy) === Material.WATER) {
                  return true;
                }
              }
            }
            return false;
          },
          (sx, sy) => engine.wakeChunkAtPixel(sx, sy),
          () => {
            state.bag.addItem({
              itemId: 'sapling',
              name: 'Sapling',
              icon: '🌱',
              stackCount: 1,
              maxStack: Number.MAX_SAFE_INTEGER,
              category: 'resource',
              toolId: 'SAPLING',
            });
            hud.renderHotbar();
          }
        );
        if (farmRes.grown > 0) {
          sfx.playPlace(false);
        }
      }
      stepEnemiesAndDefenses(simX0, simY0, simX1 - simX0, simY1 - simY0);
      state.stepFloatingTexts();
    }

    // Smooth camera follow on player
    if (!cameraPeeking) {
      const targetX = player.x + player.w / 2;
      const targetY = player.y + player.h / 2;
      state.camera.x += (targetX - state.camera.x) * 0.14;
      state.camera.y += (targetY - state.camera.y) * 0.14;
      clampCamera();
    }

    if (state.settings.autoSave) {
      autoSaveTimer += delta;
      if (autoSaveTimer >= 20000) {
        autoSaveTimer = 0;
        state.saveToLocalStorage(engine, state.activeSaveSlot);
      }
    }
  }
  perfSimMs = performance.now() - sStart;

  const { gx, gy } = screenToGrid(mouseScreenX, mouseScreenY);
  hud.updateInspector(gx, gy);
  hud.syncTopBar();
  if (state.started) {
    const ptx = Math.floor((player.x + player.w / 2) / TILE_SIZE);
    const pty = Math.floor((player.y + player.h / 2) / TILE_SIZE);
    hud.updateBiomeBanner(biomeWorld.sampleTile(ptx, pty).biome, delta / 1000);
  } else {
    hud.resetBiomeBanner();
  }

  renderScene();

  perfFrameMs = performance.now() - fStart;
  perfFramesCount++;
  if (now - perfLastFpsTime >= 500) {
    const elapsedMs = now - perfLastFpsTime;
    perfFps = Math.round((perfFramesCount * 1000) / elapsedMs);
    perfActualSimHz = Math.round((perfSimTicksCount * 1000) / elapsedMs);
    perfFramesCount = 0;
    perfSimTicksCount = 0;
    perfLastFpsTime = now;
  }
  requestAnimationFrame(frame);
}

// Keep SPAWN constants referenced
void SPAWN_X;
void SPAWN_Y;

requestAnimationFrame(frame);
