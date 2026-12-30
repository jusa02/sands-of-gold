import { generateCoalClumps } from '../simulation/coalFlamethrower';
import { SandEngine } from '../simulation/engine';
import { GRID_H, GRID_W, TILE_SIZE, TILES_H, TILES_W, createEmptyMachineTile } from '../simulation/machines';
import { Material } from '../simulation/materials';
import { stageNearSpawnMetals, UNDERGROUND_ORE_PALETTE } from './spawnMetals';

/** Sky height offset (+576px = +144 tiles) for a 4x taller sky */
const SKY_Y = 576;

export const SPAWN_X = 1120;
export const SPAWN_Y = 172 + SKY_Y; // 748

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

function makeNoise1D(seed: number) {
  let s = seed >>> 0 || 1;
  const next = () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
  const table = new Float32Array(512);
  for (let i = 0; i < 512; i++) table[i] = next();

  return (x: number): number => {
    const xi = Math.floor(x);
    const xf = x - xi;
    const t = xf * xf * (3 - 2 * xf);
    const a = table[((xi % 512) + 512) % 512];
    const b = table[(((xi + 1) % 512) + 512) % 512];
    return a + (b - a) * t;
  };
}

export function generateWorld(engine: SandEngine, seed: number): void {
  engine.setSeed(seed);
  engine.cells.fill(Material.EMPTY);
  engine.life.fill(0);
  engine.projectiles = [];
  engine.chunkActive.fill(0);
  engine.chunkNext.fill(0);
  engine.chunkMachineCount.fill(0);

  for (let i = 0; i < TILES_W * TILES_H; i++) {
    engine.machines[i] = createEmptyMachineTile();
  }

  const noiseA = makeNoise1D(seed);
  const noiseB = makeNoise1D(seed ^ 0x9e3779b9);

  const surfaceY = new Int32Array(GRID_W);
  const rockTopY = new Int32Array(GRID_W);

  // 1. Surface terrain across 2400px width (shifted down for 4x taller sky)
  for (let x = 0; x < GRID_W; x++) {
    const h1 = noiseA(x * 0.008) * 55;
    const h2 = noiseB(x * 0.028) * 22;
    let sy = Math.round(SKY_Y + 155 + h1 + h2);

    if (x >= 1070 && x <= 1180) {
      sy = SKY_Y + 185;
    }

    if (x >= 970 && x <= 1069) {
      const dist = Math.abs(x - 1020) / 50;
      const hill = Math.max(0, 1 - dist * dist) * 38;
      sy = Math.round(sy - hill);
    }

    if (x >= 1180 && x <= 1295) {
      const dist = Math.abs(x - 1238) / 58;
      const basin = Math.max(0, 1 - dist * dist) * 34;
      sy = Math.round(SKY_Y + 192 + basin);
    }

    if (x >= 360 && x <= 480) {
      const dist = Math.abs(x - 420) / 60;
      sy = Math.round(SKY_Y + 195 + Math.max(0, 1 - dist * dist) * 32);
    }
    if (x >= 1840 && x <= 1970) {
      const dist = Math.abs(x - 1905) / 65;
      sy = Math.round(SKY_Y + 195 + Math.max(0, 1 - dist * dist) * 36);
    }

    surfaceY[x] = Math.max(SKY_Y + 80, Math.min(SKY_Y + 280, sy));
    rockTopY[x] = Math.min(GRID_H - 40, surfaceY[x] + 45 + Math.round(noiseB(x * 0.02) * 24));
  }

  // 2. Fill terrain layers
  for (let x = 0; x < GRID_W; x++) {
    const sy = surfaceY[x];
    const ry = rockTopY[x];

    for (let y = sy; y < GRID_H; y++) {
      if (y >= GRID_H - 5) {
        engine.setCellQuiet(x, y, Material.BEDROCK);
      } else if (y >= ry) {
        engine.setCellQuiet(x, y, Material.STONE);
      } else if (y < sy + 18 + Math.round(noiseA(x * 0.06) * 14)) {
        engine.setCellQuiet(x, y, Material.DIRT);
      } else {
        engine.setCellQuiet(x, y, Material.DIRT);
      }
    }
  }

  // 3. Fill surface water lakes lined with stone
  fillWaterBasin(engine, surfaceY, 1185, 1290, SKY_Y + 198);
  fillWaterBasin(engine, surfaceY, 368, 472, SKY_Y + 200);
  fillWaterBasin(engine, surfaceY, 1848, 1962, SKY_Y + 202);

  // 4. Carve starter cavern underneath the main water pool
  carveEllipse(engine, 1238, SKY_Y + 325, 115, 42);
  drawStoneShelf(engine, 1155, SKY_Y + 315, 52, 6);
  drawStoneShelf(engine, 1255, SKY_Y + 335, 56, 6);
  drawStoneShelf(engine, 1195, SKY_Y + 355, 76, 6);

  // 5. Carve dozens of underground caverns
  const cavernCount = 64;
  for (let c = 0; c < cavernCount; c++) {
    const cx = 80 + engine.randInt(GRID_W - 160);
    const cy = SKY_Y + 340 + engine.randInt(GRID_H - SKY_Y - 410);
    const rx = 45 + engine.randInt(85);
    const ry = 20 + engine.randInt(38);
    carveEllipse(engine, cx, cy, rx, ry);

    if (rx > 70) {
      drawStoneShelf(engine, cx - Math.floor(rx * 0.45), cy + Math.floor(ry * 0.2), Math.floor(rx * 0.45), 5);
    }
    if (c % 5 === 0) {
      const wy0 = cy + Math.floor(ry * 0.35);
      for (let x = cx - Math.floor(rx * 0.5); x <= cx + Math.floor(rx * 0.5); x++) {
        for (let y = wy0; y < cy + ry - 2; y++) {
          if (engine.inBounds(x, y) && engine.getCell(x, y) === Material.EMPTY) {
            engine.setCellQuiet(x, y, Material.WATER);
          }
        }
      }
    }
  }

  // 6. Scatter mineral/ore veins (no natural gold) and Coal clumps (10-50 tiles below spawn)
  const orePalette = UNDERGROUND_ORE_PALETTE as readonly Material[];
  for (let k = 0; k < 180; k++) {
    const cx = 40 + engine.randInt(GRID_W - 80);
    const cy = SKY_Y + 230 + engine.randInt(GRID_H - SKY_Y - 270);
    const r = 4 + engine.randInt(8);
    const veinMat = orePalette[k % orePalette.length];
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (dx * dx + dy * dy <= r * r) {
          const x = cx + dx;
          const y = cy + dy;
          const cur = engine.getCell(x, y);
          if (cur === Material.STONE || (cur === Material.DIRT && (veinMat === Material.LIMESTONE || veinMat === Material.SAND_GRAVEL))) {
            engine.setCellQuiet(x, y, veinMat);
          }
        }
      }
    }
  }
  generateCoalClumps(engine.cells, GRID_W, GRID_H, {
    seed: seed ^ 0xc0a1c0a1,
    spawnY: SPAWN_Y,
    tileSize: TILE_SIZE,
    minDepthTiles: 10,
    maxDepthTiles: 50,
    clumpCount: 32,
  });

  // 6B. Surface Trees (Tier 0/1 choppable wood fuel)
  for (let tx = 80; tx < GRID_W - 80; tx += 52 + engine.randInt(38)) {
    // Keep immediate spawn pad, near-spawn staging/metals, & water lakes clear
    if ((tx >= 990 && tx <= 1165) || (tx >= 1180 && tx <= 1295) || (tx >= 360 && tx <= 480) || (tx >= 1840 && tx <= 1970)) {
      continue;
    }
    const sy = surfaceY[tx];
    if (engine.getCell(tx, sy) === Material.WATER) continue;
    const trunkH = 14 + engine.randInt(10);
    for (let h = 1; h <= trunkH; h++) {
      for (let w = -1; w <= 1; w++) {
        if (engine.inBounds(tx + w, sy - h)) {
          engine.setCellQuiet(tx + w, sy - h, Material.WOOD_LOG);
        }
      }
    }
    const topY = sy - trunkH;
    const crownR = 8 + engine.randInt(4);
    for (let dy = -crownR; dy <= 3; dy++) {
      for (let dx = -crownR; dx <= crownR; dx++) {
        if (dx * dx + dy * dy <= crownR * crownR) {
          const lx = tx + dx;
          const ly = topY + dy;
          if (engine.inBounds(lx, ly) && engine.getCell(lx, ly) === Material.EMPTY) {
            engine.setCellQuiet(lx, ly, Material.LEAF);
          }
        }
      }
    }
  }

  // High-altitude clouds in the 4x taller sky
  for (let c = 0; c < 12; c++) {
    const cx = 120 + c * 180 + engine.randInt(60);
    const cy = 120 + engine.randInt(240);
    for (let dy = -6; dy <= 6; dy++) {
      for (let dx = -24; dx <= 24; dx++) {
        if ((dx * dx) / 576 + (dy * dy) / 36 <= 1 && engine.rand() < 0.75) {
          engine.setCellQuiet(cx + dx, cy + dy, Material.CLOUD, 220);
        }
      }
    }
  }

  const bottomTileY = (TILES_H - 1) * TILE_SIZE;
  for (let x = 0; x < GRID_W; x++) {
    for (let y = bottomTileY; y < GRID_H; y++) {
      engine.setCellQuiet(x, y, Material.BEDROCK);
    }
  }

  // Starter 6x6 Research Energy Sink placed flush on the flat starting clearing
  const sinkTx = Math.floor(1148 / TILE_SIZE);
  const sinkTy = Math.floor((SKY_Y + 185) / TILE_SIZE) - 6;
  engine.placeMachine(sinkTx, sinkTy, 30 /* MachineType.RESEARCH_SINK */, 1, {}, 0);

  // Starter 2x1 Gold Collection Basin & 2x2 Gold Shop on the starting clearing
  const groundTy = Math.floor((SKY_Y + 185) / TILE_SIZE);
  engine.placeMachine(sinkTx - 5, groundTy - 1, 34 /* MachineType.GOLD_BASIN */, 1, {}, 0);
  engine.placeMachine(sinkTx + 8, groundTy - 2, 35 /* MachineType.GOLD_SHOP */, 1, {}, 0);

  // Near-spawn resource staging deposits (left of the flat starter pad, 1032..1090)
  // 1. Stone-lined Water test cistern (1052..1068)
  const cisternY0 = surfaceY[1060];
  for (let x = 1051; x <= 1069; x++) {
    for (let y = cisternY0 - 4; y <= cisternY0 + 5; y++) {
      if (!engine.inBounds(x, y)) continue;
      if (x === 1051 || x === 1069 || y === cisternY0 + 5) {
        engine.setCellQuiet(x, y, Material.STONE);
      } else {
        engine.setCellQuiet(x, y, Material.WATER);
      }
    }
  }
  // 2. Sand & Dirt test piles on stone pads (1072..1089)
  const pileBaseY = surfaceY[1080];
  for (let x = 1072; x <= 1089; x++) {
    if (engine.inBounds(x, pileBaseY)) engine.setCellQuiet(x, pileBaseY, Material.STONE);
    const mat = x <= 1080 ? Material.SAND : Material.DIRT;
    for (let y = pileBaseY - 6; y < pileBaseY; y++) {
      if (engine.inBounds(x, y) && engine.getCell(x, y) === Material.EMPTY) {
        engine.setCellQuiet(x, y, mat);
      }
    }
  }
  // 3. Loose/minable Stone outcrop (1040..1048)
  const stoneOutY = surfaceY[1044];
  for (let x = 1040; x <= 1048; x++) {
    for (let y = stoneOutY - 7; y < stoneOutY; y++) {
      if (engine.inBounds(x, y) && engine.getCell(x, y) === Material.EMPTY) {
        engine.setCellQuiet(x, y, Material.STONE);
      }
    }
  }
  // 4. Starter Wood tree (1034)
  const treeBaseY = surfaceY[1034];
  for (let h = 1; h <= 12; h++) {
    for (let w = -1; w <= 1; w++) {
      if (engine.inBounds(1034 + w, treeBaseY - h)) {
        engine.setCellQuiet(1034 + w, treeBaseY - h, Material.WOOD_LOG);
      }
    }
  }
  for (let dy = -6; dy <= 2; dy++) {
    for (let dx = -6; dx <= 6; dx++) {
      if (dx * dx + dy * dy <= 36) {
        const lx = 1034 + dx;
        const ly = treeBaseY - 12 + dy;
        if (engine.inBounds(lx, ly) && engine.getCell(lx, ly) === Material.EMPTY) {
          engine.setCellQuiet(lx, ly, Material.LEAF);
        }
      }
    }
  }

  // 5. Near-spawn metal outcrops (iron_ore, copper_ore, lead_ore at x=996..1025)
  stageNearSpawnMetals(engine.cells, GRID_W, GRID_H, surfaceY, (x, y, mat) => {
    engine.setCellQuiet(x, y, mat as Material);
  });

  // Unified single-biome atmosphere (15°C ambient baseline, 1.0 bar)
  engine.air.reset(15);

  engine.rebuildMinimap();
}

function fillWaterBasin(
  engine: SandEngine,
  surfaceY: Int32Array,
  xStart: number,
  xEnd: number,
  waterLevel: number
): void {
  for (let x = xStart; x <= xEnd; x++) {
    const basinFloor = Math.max(waterLevel + 16, surfaceY[x] + 2);
    for (let y = waterLevel; y < basinFloor && y < GRID_H - 6; y++) {
      engine.setCellQuiet(x, y, Material.WATER);
    }
    for (let y = basinFloor; y < basinFloor + 6 && y < GRID_H - 5; y++) {
      engine.setCellQuiet(x, y, Material.STONE);
    }
  }
}

function carveEllipse(engine: SandEngine, cx: number, cy: number, rx: number, ry: number): void {
  for (let dy = -ry; dy <= ry; dy++) {
    for (let dx = -rx; dx <= rx; dx++) {
      if ((dx * dx) / (rx * rx) + (dy * dy) / (ry * ry) <= 1) {
        const x = cx + dx;
        const y = cy + dy;
        if (engine.inBounds(x, y) && y < GRID_H - 8) {
          const m = engine.getCell(x, y);
          if (m === Material.STONE || m === Material.DIRT) {
            engine.setCellQuiet(x, y, Material.EMPTY);
          }
        }
      }
    }
  }
}

function drawStoneShelf(engine: SandEngine, x0: number, y0: number, w: number, h: number): void {
  for (let y = y0; y < y0 + h; y++) {
    for (let x = x0; x < x0 + w; x++) {
      if (engine.inBounds(x, y) && y < GRID_H - 6) {
        engine.setCellQuiet(x, y, Material.STONE);
      }
    }
  }
}
