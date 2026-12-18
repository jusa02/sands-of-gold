import { SoundFX } from './audio/sfx';
import { GameState, ToolId } from './game/state';
import { generateWorld } from './game/worldgen';
import { SandEngine } from './simulation/engine';
import {
  GRID_H,
  GRID_W,
  MACHINE_DEFS,
  MachineType,
  TILE_SIZE,
  TILES_H,
  TILES_W,
} from './simulation/machines';
import { MATERIALS } from './simulation/materials';
import { GameHUD } from './ui/hud';

const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
const ctx = canvas.getContext('2d', { alpha: false })!;
const hudRoot = document.getElementById('hud-root')!;

// Offscreen 400x224 buffer for crisp pixel blitting
const simCanvas = document.createElement('canvas');
simCanvas.width = GRID_W;
simCanvas.height = GRID_H;
const simCtx = simCanvas.getContext('2d')!;
const simImageData = simCtx.createImageData(GRID_W, GRID_H);
const simPixels32 = new Uint32Array(simImageData.data.buffer);

const engine = new SandEngine();
const state = new GameState();
const sfx = new SoundFX();

engine.callbacks.onGoldCollected = (x, y) => {
  state.gold += 1;
  state.totalGoldEarned += 1;
  state.addFloatingText(x, y - 2, '+1', '#facc15');
  sfx.playGoldChime();
};

engine.callbacks.onReaction = (type) => {
  if (type === 'wet') sfx.playSplash();
};

const hud = new GameHUD(hudRoot, state, engine, sfx, {
  onNewGame: (seed) => {
    state.resetForNewGame(seed);
    generateWorld(engine, seed);
    fitCameraToViewport();
    hud.renderHotbar();
    hud.syncTopBar();
  },
  onContinueGame: () => {
    if (!state.loadFromLocalStorage(engine)) {
      generateWorld(engine, state.seed);
    }
    sfx.setVolume(state.settings.volume, state.settings.muted);
    hud.renderHotbar();
    hud.syncTopBar();
  },
  onSaveNow: () => {
    state.saveToLocalStorage(engine);
  },
  onStateChanged: () => {
    sfx.setVolume(state.settings.volume, state.settings.muted);
  },
});

// Generate initial background world so title screen looks alive
generateWorld(engine, state.seed);

// DPR-aware canvas resize
function resizeCanvas(): void {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = window.innerWidth;
  const h = window.innerHeight;
  canvas.width = Math.floor(w * dpr);
  canvas.height = Math.floor(h * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

function fitCameraToViewport(): void {
  const w = window.innerWidth;
  const h = window.innerHeight;
  const zoomX = w / GRID_W;
  const zoomY = h / GRID_H;
  state.camera.zoom = Math.max(1.5, Math.min(6, Math.min(zoomX, zoomY) * 0.96));
  state.camera.x = GRID_W / 2;
  state.camera.y = GRID_H / 2;
}

window.addEventListener('resize', resizeCanvas);
resizeCanvas();
fitCameraToViewport();

// Coordinate conversion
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
    default:
      return MachineType.NONE;
  }
}

// Input state
const keys = new Set<string>();
let mouseScreenX = window.innerWidth / 2;
let mouseScreenY = window.innerHeight / 2;
let leftDown = false;
let rightDown = false;
let middleDown = false;
let lastMouseX = 0;
let lastMouseY = 0;
let lastDragGridX = 0;

function applyActiveToolAt(gx: number, gy: number, isRight: boolean): void {
  if (!state.started || hud.isModalOpen()) return;

  if (isRight) {
    if (state.activeTool === 'SHOVEL') {
      if (state.shovelBuffer.length > 0 && engine.inBounds(gx, gy)) {
        const dumped = engine.dumpParticles(gx, gy, state.shovelRadius, state.shovelBuffer);
        if (dumped > 0) sfx.playDig();
      }
    } else {
      const tx = Math.floor(gx / TILE_SIZE);
      const ty = Math.floor(gy / TILE_SIZE);
      if (engine.removeMachine(tx, ty)) {
        sfx.playPlace(true);
      }
    }
    return;
  }

  // Left click
  if (state.activeTool === 'SHOVEL') {
    if (engine.inBounds(gx, gy)) {
      const scooped = engine.digCircle(
        gx,
        gy,
        state.shovelRadius,
        state.shovelCapacity,
        state.shovelBuffer.length
      );
      if (scooped.length > 0) {
        state.shovelBuffer.push(...scooped);
        sfx.playDig();
      }
    }
    return;
  }

  if (state.activeTool === 'DEMOLISH') {
    const tx = Math.floor(gx / TILE_SIZE);
    const ty = Math.floor(gy / TILE_SIZE);
    if (engine.removeMachine(tx, ty)) {
      sfx.playPlace(true);
    }
    return;
  }

  const mType = toolToMachine(state.activeTool);
  if (mType !== MachineType.NONE) {
    const tx = Math.floor(gx / TILE_SIZE);
    const ty = Math.floor(gy / TILE_SIZE);
    const existing = engine.getMachineTile(tx, ty);
    if (existing) {
      if (existing.type !== mType || existing.dir !== state.placeDir) {
        engine.placeMachine(tx, ty, mType, state.placeDir);
        sfx.playPlace(false);
      }
      if (mType === MachineType.FILTER) {
        existing.filterMaterial = state.filterMaterial;
        existing.filterMode = state.filterMode;
      }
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
    applyActiveToolAt(gx, gy, false);
  } else if (rightDown) {
    applyActiveToolAt(gx, gy, true);
  }
  lastMouseX = e.clientX;
  lastMouseY = e.clientY;
});

window.addEventListener('mouseup', (e) => {
  if (e.button === 0) leftDown = false;
  if (e.button === 1) middleDown = false;
  if (e.button === 2) rightDown = false;
});

canvas.addEventListener(
  'wheel',
  (e) => {
    e.preventDefault();
    const before = screenToGrid(e.clientX, e.clientY);
    const factor = e.deltaY < 0 ? 1.14 : 0.88;
    state.camera.zoom = Math.max(1.2, Math.min(8, state.camera.zoom * factor));
    const after = screenToGrid(e.clientX, e.clientY);
    state.camera.x += before.gx - after.gx;
    state.camera.y += before.gy - after.gy;
    clampCamera();
  },
  { passive: false }
);

const KEY_TO_TOOL: Record<string, ToolId> = {
  '1': 'SHOVEL',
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
  x: 'DEMOLISH',
  X: 'DEMOLISH',
};

window.addEventListener('keydown', (e) => {
  if (document.activeElement?.tagName === 'INPUT') return;
  keys.add(e.key.toLowerCase());

  if (e.key === 'Escape') {
    hud.closeModals();
    return;
  }
  if (!state.started) return;

  if (e.key === ' ') {
    e.preventDefault();
    state.paused = !state.paused;
    hud.syncTopBar();
    return;
  }
  if (e.key === 'u' || e.key === 'U') {
    hud.toggleResearch();
    return;
  }
  if (e.key === 'r' || e.key === 'R') {
    state.placeDir = state.placeDir === 1 ? -1 : 1;
    hud.renderHotbar();
    return;
  }

  const mappedTool = KEY_TO_TOOL[e.key];
  if (mappedTool && state.isToolUnlocked(mappedTool)) {
    state.activeTool = mappedTool;
    hud.renderHotbar();
  }
});

window.addEventListener('keyup', (e) => {
  keys.delete(e.key.toLowerCase());
});

function clampCamera(): void {
  state.camera.x = Math.max(20, Math.min(GRID_W - 20, state.camera.x));
  state.camera.y = Math.max(15, Math.min(GRID_H - 15, state.camera.y));
}

// Rendering
function renderScene(): void {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const z = state.camera.zoom;

  ctx.fillStyle = '#080b11';
  ctx.fillRect(0, 0, vw, vh);

  // Blit simulation pixels to offscreen canvas
  engine.renderPixels();
  simPixels32.set(engine.pixels);
  simCtx.putImageData(simImageData, 0, 0);

  const offsetX = vw / 2 - state.camera.x * z;
  const offsetY = vh / 2 - state.camera.y * z;

  ctx.save();
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(simCanvas, offsetX, offsetY, GRID_W * z, GRID_H * z);

  // World border
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
  ctx.lineWidth = 1;
  ctx.strokeRect(offsetX, offsetY, GRID_W * z, GRID_H * z);

  // Render machine tiles overlay
  for (let ty = 0; ty < TILES_H; ty++) {
    for (let tx = 0; tx < TILES_W; tx++) {
      const m = engine.machines[ty * TILES_W + tx];
      if (m.type === MachineType.NONE) continue;

      const def = MACHINE_DEFS[m.type];
      let shakeX = 0;
      let shakeY = 0;
      if (m.type === MachineType.SHAKER && engine.tick - m.activeTick < 6 && !m.clogged) {
        shakeX = Math.sin(engine.tick * 1.9 + tx) * 0.35 * z;
        shakeY = Math.cos(engine.tick * 2.3 + ty) * 0.2 * z;
      }

      const sx = offsetX + tx * TILE_SIZE * z + shakeX;
      const sy = offsetY + ty * TILE_SIZE * z + shakeY;
      const size = TILE_SIZE * z;

      if (m.type === MachineType.PIPE) {
        ctx.strokeStyle = def.accent;
        ctx.lineWidth = Math.max(1, z * 0.5);
        ctx.strokeRect(sx + z * 0.8, sy + z * 0.8, size - z * 1.6, size - z * 1.6);
        continue;
      }

      ctx.fillStyle = def.color;
      ctx.fillRect(sx, sy, size, size);

      ctx.strokeStyle = def.accent;
      ctx.lineWidth = Math.max(1, z * 0.35);
      ctx.strokeRect(sx + 0.5, sy + 0.5, size - 1, size - 1);

      // Machine-specific icons/indicators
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
      } else if (m.type === MachineType.SHAKER) {
        // Diagonal grate bars
        ctx.strokeStyle = m.clogged ? '#ef4444' : '#fde047';
        ctx.lineWidth = Math.max(1, z * 0.4);
        ctx.beginPath();
        if (m.dir === 1) {
          ctx.moveTo(sx + z * 0.4, sy + z * 0.6);
          ctx.lineTo(sx + size - z * 0.4, sy + size - z * 0.6);
        } else {
          ctx.moveTo(sx + size - z * 0.4, sy + z * 0.6);
          ctx.lineTo(sx + z * 0.4, sy + size - z * 0.6);
        }
        ctx.stroke();

        if (m.clogged) {
          ctx.strokeStyle = '#ef4444';
          ctx.lineWidth = 2;
          ctx.strokeRect(sx - 1, sy - 1, size + 2, size + 2);
        }
      } else if (m.type === MachineType.COLLECTOR) {
        // Funnel top
        ctx.fillStyle = '#facc15';
        ctx.fillRect(sx + z * 0.7, sy + z * 0.4, size - z * 1.4, z * 0.8);
        if (!m.grounded) {
          const pulse = 0.5 + 0.5 * Math.sin(engine.tick * 0.25);
          ctx.strokeStyle = `rgba(248, 113, 113, ${0.4 + pulse * 0.6})`;
          ctx.lineWidth = 2;
          ctx.strokeRect(sx - 1, sy - 1, size + 2, size + 2);
        }
      } else if (m.type === MachineType.LAUNCHER) {
        ctx.fillStyle = '#fdba74';
        ctx.beginPath();
        ctx.moveTo(sx + size / 2 + m.dir * z * 1.1, sy + z * 0.5);
        ctx.lineTo(sx + size / 2 - m.dir * z * 0.5, sy + size - z * 0.6);
        ctx.lineTo(sx + size / 2 + m.dir * z * 0.4, sy + size - z * 0.6);
        ctx.closePath();
        ctx.fill();
      } else if (m.type === MachineType.FILTER) {
        const fColor = MATERIALS[m.filterMaterial].color;
        ctx.fillStyle = `rgb(${fColor[0]},${fColor[1]},${fColor[2]})`;
        ctx.fillRect(sx + z * 1.1, sy + z * 1.1, size - z * 2.2, size - z * 2.2);
      }
    }
  }

  // Cursor preview
  if (state.started && !hud.isModalOpen()) {
    const { gx, gy } = screenToGrid(mouseScreenX, mouseScreenY);
    if (engine.inBounds(gx, gy)) {
      if (state.activeTool === 'SHOVEL') {
        ctx.strokeStyle = 'rgba(250, 204, 21, 0.75)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(offsetX + (gx + 0.5) * z, offsetY + (gy + 0.5) * z, state.shovelRadius * z, 0, Math.PI * 2);
        ctx.stroke();
      } else {
        const tx = Math.floor(gx / TILE_SIZE);
        const ty = Math.floor(gy / TILE_SIZE);
        ctx.strokeStyle = state.activeTool === 'DEMOLISH' ? '#ef4444' : '#38bdf8';
        ctx.lineWidth = 1.5;
        ctx.strokeRect(offsetX + tx * TILE_SIZE * z, offsetY + ty * TILE_SIZE * z, TILE_SIZE * z, TILE_SIZE * z);
      }
    }
  }

  // Floating +1 texts
  ctx.font = `bold ${Math.max(11, Math.round(z * 3.5))}px sans-serif`;
  ctx.textAlign = 'center';
  for (const ft of state.floatingTexts) {
    const alpha = Math.max(0, ft.life / ft.maxLife);
    ctx.fillStyle = `rgba(250, 204, 21, ${alpha.toFixed(2)})`;
    ctx.fillText(ft.text, offsetX + ft.x * z, offsetY + ft.y * z);
  }

  ctx.restore();
}

// Fixed-timestep loop (60 ticks/sec)
const FIXED_DT = 1000 / 60;
let accumulator = 0;
let lastTime = performance.now();
let autoSaveTimer = 0;

function frame(now: number): void {
  const delta = Math.min(100, now - lastTime);
  lastTime = now;

  // Camera keyboard pan
  if (state.started && !hud.isModalOpen()) {
    const panSpeed = (2.8 / state.camera.zoom) * (delta / 16.67);
    if (keys.has('a') || keys.has('arrowleft')) state.camera.x -= panSpeed;
    if (keys.has('d') || keys.has('arrowright')) state.camera.x += panSpeed;
    if (keys.has('w') || keys.has('arrowup')) state.camera.y -= panSpeed;
    if (keys.has('s') || keys.has('arrowdown')) state.camera.y += panSpeed;
    clampCamera();
  }

  if (state.started && !state.paused) {
    accumulator += delta * state.settings.simSpeed;
    let substeps = 0;
    while (accumulator >= FIXED_DT && substeps < 6) {
      engine.step();
      state.stepFloatingTexts();
      accumulator -= FIXED_DT;
      substeps++;
    }
    if (substeps >= 6) accumulator = 0;

    if (state.settings.autoSave) {
      autoSaveTimer += delta;
      if (autoSaveTimer >= 20000) {
        autoSaveTimer = 0;
        state.saveToLocalStorage(engine);
      }
    }
  }

  // Update inspector & HUD
  const { gx, gy } = screenToGrid(mouseScreenX, mouseScreenY);
  hud.updateInspector(gx, gy);
  hud.syncTopBar();

  renderScene();
  requestAnimationFrame(frame);
}

requestAnimationFrame(frame);
