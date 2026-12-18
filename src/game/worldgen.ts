import { SandEngine } from '../simulation/engine';
import { GRID_H, GRID_W, TILE_SIZE, TILES_H, TILES_W, createEmptyMachineTile } from '../simulation/machines';
import { Material } from '../simulation/materials';

function hashString(str: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0 || 1;
}

export function parseSeed(seedInput: string | number): number {
  if (typeof seedInput === 'number') return (seedInput >>> 0) || 1;
  const trimmed = seedInput.trim();
  if (!trimmed) return (Date.now() & 0xffffff) || 42069;
  const num = Number(trimmed);
  if (Number.isFinite(num) && trimmed.match(/^\d+$/)) {
    return (num >>> 0) || 1;
  }
  return hashString(trimmed);
}

/** 1D value noise for smooth terrain */
function makeNoise1D(seed: number) {
  let s = seed >>> 0 || 1;
  const next = () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
  const table = new Float32Array(256);
  for (let i = 0; i < 256; i++) table[i] = next();

  return (x: number): number => {
    const xi = Math.floor(x);
    const xf = x - xi;
    const t = xf * xf * (3 - 2 * xf);
    const a = table[((xi % 256) + 256) % 256];
    const b = table[(((xi + 1) % 256) + 256) % 256];
    return a + (b - a) * t;
  };
}

export function generateWorld(engine: SandEngine, seed: number): void {
  engine.setSeed(seed);
  engine.cells.fill(Material.EMPTY);
  engine.life.fill(0);
  engine.projectiles = [];
  for (let i = 0; i < TILES_W * TILES_H; i++) {
    engine.machines[i] = createEmptyMachineTile();
  }

  const noiseA = makeNoise1D(seed);
  const noiseB = makeNoise1D(seed ^ 0x9e3779b9);

  // 1. Base surface height profile across X
  const surfaceY = new Int32Array(GRID_W);
  const rockTopY = new Int32Array(GRID_W);

  for (let x = 0; x < GRID_W; x++) {
    const h1 = noiseA(x * 0.025) * 26;
    const h2 = noiseB(x * 0.07) * 10;
    let sy = Math.round(72 + h1 + h2);

    // Carve a natural water basin around x = 195..255
    if (x >= 188 && x <= 262) {
      const dist = Math.abs(x - 225) / 37;
      const basinDepth = Math.max(0, 1 - dist * dist) * 26;
      sy = Math.round(86 + basinDepth);
    }

    // Create an abundant sand hill on the left (x = 75..165)
    if (x >= 75 && x <= 165) {
      const dist = Math.abs(x - 120) / 45;
      const hill = Math.max(0, 1 - dist * dist) * 24;
      sy = Math.round(sy - hill);
    }

    surfaceY[x] = Math.max(36, Math.min(130, sy));
    rockTopY[x] = Math.min(GRID_H - 12, surfaceY[x] + 28 + Math.round(noiseB(x * 0.04) * 12));
  }

  // 2. Fill terrain layers
  for (let x = 0; x < GRID_W; x++) {
    const sy = surfaceY[x];
    const ry = rockTopY[x];

    for (let y = sy; y < GRID_H; y++) {
      if (y >= GRID_H - 3) {
        engine.setCell(x, y, Material.BEDROCK);
      } else if (y >= ry) {
        engine.setCell(x, y, Material.STONE);
      } else if (y < sy + 10 + Math.round(noiseA(x * 0.15) * 8)) {
        engine.setCell(x, y, Material.SAND);
      } else {
        engine.setCell(x, y, Material.DIRT);
      }
    }
  }

  // 3. Carve natural surface water pool in the basin (x = 196..254)
  const waterLevel = 92;
  for (let x = 194; x <= 256; x++) {
    // Ensure stone basin floor so water doesn't leak immediately
    const basinFloor = Math.max(waterLevel + 14, surfaceY[x] + 2);
    for (let y = waterLevel; y < basinFloor; y++) {
      if (y < GRID_H - 4) {
        engine.setCell(x, y, Material.WATER);
      }
    }
    // Line the basin bottom with stone so water stays pooled
    for (let y = basinFloor; y < basinFloor + 5 && y < GRID_H - 3; y++) {
      engine.setCell(x, y, Material.STONE);
    }
  }

  // 4. Carve underground stone shelves & caverns (gravity-friendly factory space!)
  // Main starter cavern underneath the water pool (x = 165..285, y = 128..185)
  carveEllipse(engine, 225, 158, 58, 22);
  // Secondary cavern to the left (x = 65..145, y = 148..195)
  carveEllipse(engine, 105, 168, 40, 18);
  // Right cavern (x = 295..365, y = 138..190)
  carveEllipse(engine, 330, 162, 34, 20);

  // Add flat stone shelves inside the main cavern so players can place shakers & collectors
  drawStoneShelf(engine, 176, 154, 32, 4);
  drawStoneShelf(engine, 236, 168, 36, 4);
  drawStoneShelf(engine, 196, 180, 48, 4);

  // 5. Scatter small pockets of raw Sand & rare Gold flecks underground
  for (let k = 0; k < 14; k++) {
    const cx = 30 + engine.randInt(GRID_W - 60);
    const cy = 120 + engine.randInt(GRID_H - 140);
    const r = 3 + engine.randInt(4);
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (dx * dx + dy * dy <= r * r) {
          const x = cx + dx;
          const y = cy + dy;
          if (engine.getCell(x, y) === Material.STONE) {
            engine.setCell(x, y, k < 4 ? Material.GOLD : Material.SAND);
          }
        }
      }
    }
  }

  // Ensure tile-aligned bedrock at bottom
  const bottomTileY = (TILES_H - 1) * TILE_SIZE;
  for (let x = 0; x < GRID_W; x++) {
    for (let y = bottomTileY + 2; y < GRID_H; y++) {
      engine.setCell(x, y, Material.BEDROCK);
    }
  }
}

function carveEllipse(engine: SandEngine, cx: number, cy: number, rx: number, ry: number): void {
  for (let dy = -ry; dy <= ry; dy++) {
    for (let dx = -rx; dx <= rx; dx++) {
      if ((dx * dx) / (rx * rx) + (dy * dy) / (ry * ry) <= 1) {
        const x = cx + dx;
        const y = cy + dy;
        if (engine.inBounds(x, y) && y < GRID_H - 5) {
          const m = engine.getCell(x, y);
          if (m === Material.STONE || m === Material.DIRT) {
            engine.setCell(x, y, Material.EMPTY);
          }
        }
      }
    }
  }
}

function drawStoneShelf(engine: SandEngine, x0: number, y0: number, w: number, h: number): void {
  for (let y = y0; y < y0 + h; y++) {
    for (let x = x0; x < x0 + w; x++) {
      if (engine.inBounds(x, y) && y < GRID_H - 4) {
        engine.setCell(x, y, Material.STONE);
      }
    }
  }
}
