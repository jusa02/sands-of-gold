import { generateCoalClumps } from '../simulation/coalFlamethrower';
import { SandEngine } from '../simulation/engine';
import { GRID_H, GRID_W, MachineType, TILE_SIZE, TILES_H, TILES_W, createEmptyMachineTile } from '../simulation/machines';
import { Material } from '../simulation/materials';

/** Sky height offset (+576px = +144 tiles) for a 4x taller sky */
const SKY_Y = 576;
const SKY_TILE_Y = SKY_Y / TILE_SIZE; // 144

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

    if (x >= 1090 && x <= 1175) {
      const dist = Math.abs(x - 1135) / 45;
      const blend = Math.max(0, 1 - dist * dist);
      sy = Math.round(sy * (1 - blend) + (SKY_Y + 185) * blend);
    }

    if (x >= 970 && x <= 1090) {
      const dist = Math.abs(x - 1030) / 60;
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

  // 6. Scatter rich Sand pockets, Gold veins, and Coal clumps (10-50 tiles below spawn)
  for (let k = 0; k < 95; k++) {
    const cx = 40 + engine.randInt(GRID_W - 80);
    const cy = SKY_Y + 280 + engine.randInt(GRID_H - SKY_Y - 320);
    const r = 4 + engine.randInt(8);
    const isGold = k < 32;
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (dx * dx + dy * dy <= r * r) {
          const x = cx + dx;
          const y = cy + dy;
          if (engine.getCell(x, y) === Material.STONE) {
            engine.setCellQuiet(x, y, isGold ? Material.GOLD : Material.DIRT);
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

  // 6B. Biome terrain features: Left = Toxic Wasteland, Right = Frozen Tundra
  for (let x = 0; x < GRID_W; x++) {
    const sy = surfaceY[x];
    if (x < 980) {
      // Toxic Wasteland: burnt/residue crust on top
      for (let y = sy; y < Math.min(GRID_H - 5, sy + 14); y++) {
        const cur = engine.getCell(x, y);
        if (cur === Material.SAND || cur === Material.DIRT) {
          engine.setCellQuiet(x, y, engine.rand() < 0.5 ? Material.BURNT_RESIDUE : Material.RESIDUE);
        }
      }
    } else if (x > 1340) {
      // Frozen Tundra: snow layer on surface, ice over water
      for (let y = Math.max(0, sy - 5); y < Math.min(GRID_H - 5, sy + 14); y++) {
        const cur = engine.getCell(x, y);
        if (cur === Material.WATER) {
          engine.setCellQuiet(x, y, Material.ICE);
        } else if (cur === Material.SAND || cur === Material.DIRT || (y >= sy - 4 && y < sy && cur === Material.EMPTY)) {
          engine.setCellQuiet(x, y, y < sy + 5 ? Material.SNOW : Material.ICE);
        }
      }
    }
  }

  // Starter Pressurized Hot-Air Chamber next to the main water pool
  engine.air.reset(15);
  for (let ty = 0; ty < TILES_H; ty++) {
    for (let tx = 0; tx < TILES_W; tx++) {
      const ti = ty * TILES_W + tx;
      if (tx < 245 && ty < 270) {
        engine.air.airTempGrid[ti] = 42;
        engine.air.cellTempGrid[ti] = 42;
      } else if (tx > 335 && ty < 270) {
        engine.air.airTempGrid[ti] = -22;
        engine.air.cellTempGrid[ti] = -22;
      } else if (ty >= 270) {
        const depth = (ty - 270) / (TILES_H - 270);
        const tC = 32 + depth * 65;
        engine.air.airTempGrid[ti] = tC;
        engine.air.cellTempGrid[ti] = tC;
        if (engine.getCell(tx * TILE_SIZE + 1, ty * TILE_SIZE + 1) === Material.EMPTY) {
          engine.air.pressureGrid[ti] = 25 + depth * 65; // Pressurized underground caverns
        }
      }
    }
  }

  // Starter Steam Power Plant & Working Electrical Grid (left of spawn, tx = 262..275)
  const pTop = SKY_TILE_Y + 41; // 185
  const pBot = SKY_TILE_Y + 45; // 189
  // Clear open sky space above the plant
  for (let ty = SKY_TILE_Y + 34; ty < pTop; ty++) {
    for (let tx = 262; tx <= 276; tx++) {
      for (let dy = 0; dy < TILE_SIZE; dy++) {
        for (let dx = 0; dx < TILE_SIZE; dx++) {
          engine.setCellQuiet(tx * TILE_SIZE + dx, ty * TILE_SIZE + dy, Material.EMPTY);
        }
      }
    }
  }
  // Insulated Boiler Chamber (tx = 263..271, ty = 185..189)
  for (let ty = pTop; ty <= pBot; ty++) {
    for (let tx = 263; tx <= 271; tx++) {
      const isBorder = ty === pTop || ty === pBot || tx === 263 || tx === 271;
      const isChimney = ty === pTop && tx === 267;
      if (isBorder && !isChimney) {
        engine.placeMachine(tx, ty, MachineType.INSULATION_BLOCK, 1);
      } else {
        for (let dy = 0; dy < TILE_SIZE; dy++) {
          for (let dx = 0; dx < TILE_SIZE; dx++) {
            engine.setCellQuiet(tx * TILE_SIZE + dx, ty * TILE_SIZE + dy, Material.EMPTY);
          }
        }
      }
    }
  }
  // Burners at boiler floor + auto-feed Water Source
  engine.placeMachine(265, pBot - 1, MachineType.BURNER, 1);
  engine.placeMachine(267, pBot - 1, MachineType.BURNER, 1);
  engine.placeMachine(269, pBot - 1, MachineType.BURNER, 1);
  engine.placeMachine(264, pTop + 1, MachineType.WATER_SOURCE, 1);

  // Pre-seed boiling water, steam, heat, and pressure so the plant runs from tick 1
  for (let tx = 264; tx <= 270; tx++) {
    const waterTi = (pBot - 2) * TILES_W + tx;
    const steamTi = (pTop + 1) * TILES_W + tx;
    engine.air.airTempGrid[waterTi] = 145;
    engine.air.cellTempGrid[waterTi] = 145;
    engine.air.pressureGrid[waterTi] = 45;
    engine.air.airTempGrid[steamTi] = 155;
    engine.air.cellTempGrid[steamTi] = 155;
    engine.air.pressureGrid[steamTi] = 48;
    for (let dy = 0; dy < TILE_SIZE; dy++) {
      for (let dx = 0; dx < TILE_SIZE; dx++) {
        engine.setCellQuiet(tx * TILE_SIZE + dx, (pBot - 2) * TILE_SIZE + dy, Material.WATER);
        if (tx >= 265) {
          engine.setCellQuiet(tx * TILE_SIZE + dx, (pTop + 1) * TILE_SIZE + dy, Material.STEAM, 160);
        }
      }
    }
  }

  // Steam Chimney + Dual Steam Turbines
  engine.placeMachine(267, pTop, MachineType.DUCT, 1);
  engine.placeMachine(267, pTop - 1, MachineType.STEAM_TURBINE, 1);
  engine.placeMachine(267, pTop - 2, MachineType.STEAM_TURBINE, 1);
  for (const ty of [pTop, pTop - 1, pTop - 2]) {
    const ti = ty * TILES_W + 267;
    engine.air.airTempGrid[ti] = 135;
    engine.air.pressureGrid[ti] = 28;
    for (let dy = 0; dy < TILE_SIZE; dy++) {
      for (let dx = 0; dx < TILE_SIZE; dx++) {
        engine.setCellQuiet(267 * TILE_SIZE + dx, ty * TILE_SIZE + dy, Material.STEAM, 160);
      }
    }
  }

  // Wind Turbine on support mast
  engine.placeMachine(264, pTop - 1, MachineType.SEAL_WALL, 1);
  engine.placeMachine(264, pTop - 2, MachineType.SEAL_WALL, 1);
  engine.placeMachine(264, pTop - 3, MachineType.SEAL_WALL, 1);
  engine.placeMachine(264, pTop - 4, MachineType.WIND_TURBINE, 1);

  // Electric Heater warming an adjacent mini water tank (active electrical load)
  for (let ty = pTop + 1; ty <= pBot; ty++) {
    for (let tx = 272; tx <= 275; tx++) {
      const isWall = ty === pBot || tx === 275;
      if (isWall) {
        engine.placeMachine(tx, ty, MachineType.SEAL_WALL, 1);
      } else {
        for (let dy = 0; dy < TILE_SIZE; dy++) {
          for (let dx = 0; dx < TILE_SIZE; dx++) {
            engine.setCellQuiet(
              tx * TILE_SIZE + dx,
              ty * TILE_SIZE + dy,
              ty >= pBot - 2 ? Material.WATER : Material.EMPTY
            );
          }
        }
      }
    }
  }
  engine.placeMachine(273, pBot - 1, MachineType.ELECTRIC_HEATER, 1);

  // Starter Pressurized Hot-Air Chamber next to the main water pool
  const cTop = SKY_TILE_Y + 45;
  const cBot = SKY_TILE_Y + 49;
  for (let ty = cTop; ty <= cBot; ty++) {
    for (let tx = 287; tx <= 295; tx++) {
      const isBorder = ty === cTop || ty === cBot || tx === 287 || tx === 295;
      if (isBorder) {
        engine.placeMachine(tx, ty, MachineType.SEAL_WALL, 1);
      } else {
        for (let dy = 0; dy < TILE_SIZE; dy++) {
          for (let dx = 0; dx < TILE_SIZE; dx++) {
            engine.setCellQuiet(tx * TILE_SIZE + dx, ty * TILE_SIZE + dy, Material.EMPTY);
          }
        }
      }
    }
  }
  engine.placeMachine(287, SKY_TILE_Y + 47, MachineType.BLOWER, 1);
  engine.placeMachine(295, SKY_TILE_Y + 48, MachineType.VALVE, 1);
  engine.placeMachine(296, SKY_TILE_Y + 48, MachineType.NOZZLE, 1);
  engine.placeMachine(291, cTop, MachineType.AIRLOCK, 1);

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
