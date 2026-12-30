import { SandEngine } from '../simulation/engine';
import { createDefaultWaterBrushConfig, WaterBrushConfig } from '../simulation/waterBrush';
import { createDefaultInventory, createEmptyInventory, InventorySystem } from './inventory';
import {
  CostMap,
  FilterMode,
  GRID_H,
  GRID_W,
  MachineType,
  MachineRotation,
  TILES_H,
  TILES_W,
  createEmptyMachineTile,
} from '../simulation/machines';
import { Material } from '../simulation/materials';
import { ClimateSystem } from './climate';
import { EconomyManager, ResourceKey } from './economy';
import { PowerGrid } from '../simulation/powerSystem';
import { isToolUnlockedByResearch, ResearchSaveState, ResearchSystem } from './research';
import { HousingManager } from './housing';
import { BlockHealthGrid } from '../simulation/blockHealth';
import { ExplosiveLauncherSystem } from '../simulation/explosiveLauncher';
import { clampSimTickRateHz, DEFAULT_SIM_TICK_RATE_HZ } from '../simulation/scheduler';
import { KeybindManager } from './keybinds';
import { PlantedSapling, TreeFarmManager } from '../simulation/treeFarming';
import { EnergyStorageRegistry } from '../simulation/energyStorage';
import { EnergyUpgradeSystem, EnergyUpgradesSaveState } from './energyUpgrades';
import { GoldShopSaveState, GoldShopSystem } from './goldShop';
import { TutorialSaveState, TutorialSystem } from './tutorial';
import { EnergyStorageZoneMask } from '../simulation/storageZone';

export type ToolId =
  | 'HAND'
  | 'FLINT_AND_STEEL'
  | 'WOOD_BLOCK'
  | 'STONE_BLOCK'
  | 'DIRT_BLOCK'
  | 'SAND_BLOCK'
  | 'LEAVES_BLOCK'
  | 'SAPLING'
  | 'RAW_WOOD'
  | 'CONVEYOR'
  | 'SHAKER'
  | 'LAUNCHER'
  | 'COLLECTOR'
  | 'FILTER'
  | 'PUMP'
  | 'PIPE'
  | 'LIQUID_VENT'
  | 'BURNER'
  | 'KINETIC_PRESS'
  | 'WATER_SOURCE'
  | 'SEAL_WALL'
  | 'BLOWER'
  | 'DUCT'
  | 'VALVE'
  | 'AIRLOCK'
  | 'NOZZLE'
  | 'WIND_TURBINE'
  | 'HAND_CRANK'
  | 'WATERWHEEL'
  | 'COPPER_WIRE'
  | 'RESEARCH_SINK'
  | 'ELECTRIC_HEATER'
  | 'STEAM_TURBINE'
  | 'PURIFICATION_PYLON'
  | 'AIR_CANNON'
  | 'LASER_TURRET'
  | 'WATER_BRUSH'
  | 'FLAMETHROWER'
  | 'EXPLOSIVE_LAUNCHER'
  | 'COAL_BLOCK'
  | 'INSULATION_BLOCK'
  | 'STEEL_BLOCK'
  | 'COPPER_BLOCK'
  | 'SUPER_INSULATION_BLOCK'
  | 'INSULATED_TANK'
  | 'ONE_WAY_VALVE'
  | 'GOLD_BASIN'
  | 'GOLD_SHOP'
  | 'GOLD_DUST'
  | 'SLUICE_BOX'
  | 'ROCK_CRUSHER'
  | 'ELECTROLYSIS_CELL'
  | 'CRUSHED_ORE'
  | 'CRUSHED_STONE'
  | 'FINE_STONE'
  | 'LOOSE_STONE'
  | 'STONE_MILL'
  | 'GRINDER'
  | 'GOLD_NUGGET'
  | 'STORAGE_ZONE_BRUSH'
  | 'DEMOLISH';

export type OverlayMode = 'NONE' | 'PRESSURE' | 'HEAT' | 'WIND';

export interface ResearchItem {
  id: string;
  name: string;
  description: string;
  cost: number;
  unlocked: boolean;
  unlocksTool?: ToolId;
}

export interface FloatingText {
  x: number;
  y: number;
  vy: number;
  text: string;
  life: number;
  maxLife: number;
  color: string;
}

export interface UndoAction {
  tx: number;
  ty: number;
  prevType: MachineType;
  prevDir: -1 | 1;
  prevPaid: CostMap;
  newType: MachineType;
}

export const SETTINGS_STORAGE_KEY = 'sands_of_gold_settings_v1';
export const UI_SCALE_PRESETS = [0.75, 1, 1.25, 1.5, 2] as const;
export const DEFAULT_UI_SCALE = 1;

export function clampUiScale(scale: number): number {
  if (!Number.isFinite(scale)) return DEFAULT_UI_SCALE;
  const clamped = Math.max(0.75, Math.min(2, scale));
  return Math.round(clamped * 100) / 100;
}

export interface GameSettings {
  volume: number;
  muted: boolean;
  simSpeed: 1 | 2;
  autoSave: boolean;
  simTickRateHz: number;
  uiScale: number;
}

export interface CameraState {
  x: number;
  y: number;
  zoom: number;
}

export interface SaveDataV1 {
  version: 1;
  savedAt: string;
  seed: number;
  climateTicks?: number;
  gold: number;
  totalGoldEarned: number;
  godMode?: boolean;
  inventory?: Record<ResourceKey, number>;
  refundRemainder?: Record<ResourceKey, number>;
  shovelCapacity?: number;
  shovelRadius?: number;
  unlockedIds: string[];
  tier1Research?: ResearchSaveState;
  energyUpgrades?: EnergyUpgradesSaveState;
  goldShop?: GoldShopSaveState;
  tutorial?: TutorialSaveState;
  showHint?: boolean;
  saplings?: PlantedSapling[];
  gridEnergyJ?: number;
  settings: GameSettings;
  camera: CameraState;
  cellsRle: number[];
  machinesList: Array<{
    tx: number;
    ty: number;
    type: MachineType;
    dir: -1 | 1;
    filterMaterial: Material;
    filterMode: FilterMode;
    paidMaterials?: CostMap;
    storedGold?: number;
  }>;
  wireIndices?: number[];
  storageZoneIndices?: number[];
}

export const SAVE_STORAGE_KEY = 'sands_of_gold_save_v1';

export function saveKeyForSlot(slot: number): string {
  return slot === 1 ? SAVE_STORAGE_KEY : `sands_of_gold_save_slot_${slot}`;
}

export function createInitialResearch(): ResearchItem[] {
  return [
    {
      id: 'conveyor',
      name: 'Conveyor Belt',
      description: 'Unlocks Conveyor Belts to move solids horizontally.',
      cost: 15,
      unlocked: false,
      unlocksTool: 'CONVEYOR',
    },
    {
      id: 'launcher',
      name: 'Parabolic Launcher',
      description: 'Unlocks Launchers to throw sand and residue onto higher shelves.',
      cost: 30,
      unlocked: false,
      unlocksTool: 'LAUNCHER',
    },
    {
      id: 'filter',
      name: 'Basic Filter',
      description: 'Unlocks Filters (Allow/Block mode) to separate mixed particle streams.',
      cost: 40,
      unlocked: false,
      unlocksTool: 'FILTER',
    },
    {
      id: 'scanner',
      name: 'Material Scanner',
      description: 'Shows detailed density, state, and production hints on hover.',
      cost: 20,
      unlocked: false,
    },
    {
      id: 'hydraulics',
      name: 'Pump, Pipe & Vent',
      description: 'Unlocks Water Pumps, Pipes, and Liquid Vents to route water anywhere.',
      cost: 60,
      unlocked: false,
      unlocksTool: 'PUMP',
    },
    {
      id: 'burner',
      name: 'Slag Burner',
      description: 'Unlocks Burners to combust Residue into Burnt Residue.',
      cost: 80,
      unlocked: false,
      unlocksTool: 'BURNER',
    },
    {
      id: 'press',
      name: 'Kinetic Press',
      description: 'Unlocks Kinetic Press to crush Burnt Residue into Seed + Gold.',
      cost: 120,
      unlocked: false,
      unlocksTool: 'KINETIC_PRESS',
    },
    {
      id: 'spring',
      name: 'Infinite Spring',
      description: 'Unlocks a self-sustaining Water Source tile.',
      cost: 150,
      unlocked: false,
      unlocksTool: 'WATER_SOURCE',
    },
  ];
}

export class GameState {
  seed = 42069;
  gold = 0;
  totalGoldEarned = 0;
  paused = false;
  started = false;
  activeSaveSlot = 1;
  readonly storageRegistry = new EnergyStorageRegistry();
  readonly goldShop = new GoldShopSystem();
  readonly tutorial = new TutorialSystem();
  readonly storageZone = new EnergyStorageZoneMask(TILES_W, TILES_H);

  activeTool: ToolId = 'HAND';
  placeDir: -1 | 1 = 1;
  placeRotation: MachineRotation = 0;

  rotatePlacement90(): MachineRotation {
    const cur = Number.isFinite(this.placeRotation) ? Math.floor(this.placeRotation) : 0;
    this.placeRotation = ((((cur + 1) % 4) + 4) % 4) as MachineRotation;
    this.placeDir = this.placeRotation === 2 ? -1 : 1;
    return this.placeRotation;
  }
  overlayMode: OverlayMode = 'NONE';
  rectMode = false;
  filterMaterial: Material = Material.GOLD;
  filterMode: FilterMode = 'ALLOW';

  economy = new EconomyManager();
  climate = new ClimateSystem();
  bag: InventorySystem = createEmptyInventory();
  waterBrush: WaterBrushConfig = createDefaultWaterBrushConfig();
  research: ResearchItem[] = createInitialResearch();
  researchSystem = new ResearchSystem();
  housingManager = new HousingManager();
  powerGrid = new PowerGrid();
  blockHealth = new BlockHealthGrid(TILES_W, TILES_H);
  explosiveLauncher = new ExplosiveLauncherSystem();
  treeFarm = new TreeFarmManager();
  energyUpgrades = new EnergyUpgradeSystem();
  keybinds = new KeybindManager();

  get playerReachTiles(): number {
    return this.energyUpgrades.getReachTiles();
  }
  floatingTexts: FloatingText[] = [];
  undoStack: UndoAction[] = [];

  camera: CameraState = {
    x: 1120,
    y: 748,
    zoom: 5.5,
  };

  settings: GameSettings = {
    volume: 0.45,
    muted: false,
    simSpeed: 1,
    autoSave: true,
    simTickRateHz: DEFAULT_SIM_TICK_RATE_HZ,
    uiScale: DEFAULT_UI_SCALE,
  };

  showHint = true;

  constructor() {
    this.loadSettingsFromStorage();
    this.bag.onChange = () => this.syncActiveToolFromHotbar();
  }

  setSimTickRateHz(hz: number): number {
    this.settings.simTickRateHz = clampSimTickRateHz(hz);
    this.saveSettingsToStorage();
    return this.settings.simTickRateHz;
  }

  setUiScale(scale: number): number {
    this.settings.uiScale = clampUiScale(scale);
    this.saveSettingsToStorage();
    return this.settings.uiScale;
  }

  resetSettingsToDefaults(): void {
    this.settings = {
      volume: 0.45,
      muted: false,
      simSpeed: 1,
      autoSave: true,
      simTickRateHz: DEFAULT_SIM_TICK_RATE_HZ,
      uiScale: DEFAULT_UI_SCALE,
    };
    this.saveSettingsToStorage();
  }

  saveSettingsToStorage(): void {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(
          SETTINGS_STORAGE_KEY,
          JSON.stringify({
            simTickRateHz: clampSimTickRateHz(this.settings.simTickRateHz),
            uiScale: clampUiScale(this.settings.uiScale),
          })
        );
      }
    } catch {
      // Ignore storage errors
    }
  }

  loadSettingsFromStorage(): void {
    try {
      if (typeof localStorage === 'undefined') return;
      const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<GameSettings>;
      if (typeof parsed.simTickRateHz === 'number') {
        this.settings.simTickRateHz = clampSimTickRateHz(parsed.simTickRateHz);
      }
      if (typeof parsed.uiScale === 'number') {
        this.settings.uiScale = clampUiScale(parsed.uiScale);
      }
    } catch {
      // Ignore malformed storage JSON
    }
  }

  selectHotbarSlot(index: number): void {
    this.bag.selectHotbarSlot(index);
    const item = this.bag.getActiveHotbarItem();
    if (item?.toolId) {
      this.activeTool = item.toolId as ToolId;
      this.waterBrush.enabled = this.activeTool === 'WATER_BRUSH';
    } else {
      this.activeTool = 'HAND';
      this.waterBrush.enabled = false;
    }
  }

  syncActiveToolFromHotbar(): void {
    this.selectHotbarSlot(this.bag.activeHotbarIndex);
  }

  isToolUnlocked(tool: ToolId): boolean {
    return isToolUnlockedByResearch(tool, this.researchSystem, this.economy.godMode);
  }

  isResearchUnlocked(id: string): boolean {
    if (this.economy.godMode) return true;
    return this.researchSystem.isUnlocked(id) || (this.research.find((r) => r.id === id)?.unlocked ?? false);
  }

  buyResearch(id: string): boolean {
    const item = this.research.find((r) => r.id === id);
    if (!item || item.unlocked) return false;
    if (!this.economy.godMode && this.gold < item.cost) return false;
    if (!this.economy.godMode) this.gold -= item.cost;
    item.unlocked = true;
    return true;
  }

  activateGodMode(): void {
    this.economy.enableGodMode();
    this.gold = 999999;
    for (const r of this.research) {
      r.unlocked = true;
    }
    this.researchSystem.unlockAll();
    this.bag = createDefaultInventory();
  }

  pushUndo(action: UndoAction): void {
    if (this.undoStack.length >= 40) this.undoStack.shift();
    this.undoStack.push(action);
  }

  addFloatingText(x: number, y: number, text: string, color = '#facc15'): void {
    if (this.floatingTexts.length > 60) this.floatingTexts.shift();
    this.floatingTexts.push({
      x,
      y,
      vy: -0.28,
      text,
      life: 48,
      maxLife: 48,
      color,
    });
  }

  stepFloatingTexts(): void {
    for (let i = this.floatingTexts.length - 1; i >= 0; i--) {
      const ft = this.floatingTexts[i];
      ft.y += ft.vy;
      ft.life--;
      if (ft.life <= 0) {
        this.floatingTexts.splice(i, 1);
      }
    }
  }

  resetForNewGame(seed: number): void {
    this.seed = seed;
    this.gold = 0;
    this.totalGoldEarned = 0;
    this.economy.reset();
    this.climate.reset();
    this.bag = createEmptyInventory();
    this.bag.onChange = () => this.syncActiveToolFromHotbar();
    this.research = createInitialResearch();
    this.researchSystem.reset();
    this.housingManager.reset();
    this.powerGrid.surplusEnergyJ = 0;
    this.blockHealth.reset();
    this.explosiveLauncher.reset();
    this.treeFarm.clear();
    this.energyUpgrades.reset();
    this.floatingTexts = [];
    this.undoStack = [];
    this.activeTool = 'HAND';
    this.placeDir = 1;
    this.overlayMode = 'NONE';
    this.showHint = true;
    this.camera = { x: 1120, y: 748, zoom: 5.5 };
  }

  exportSave(engine: SandEngine): SaveDataV1 {
    const cellsRle: number[] = [];
    const cells = engine.cells;
    let cur = cells[0];
    let count = 1;
    for (let i = 1; i < cells.length; i++) {
      if (cells[i] === cur) count++;
      else {
        cellsRle.push(count, cur);
        cur = cells[i];
        count = 1;
      }
    }
    cellsRle.push(count, cur);

    const machinesList: SaveDataV1['machinesList'] = [];
    for (let ty = 0; ty < TILES_H; ty++) {
      for (let tx = 0; tx < TILES_W; tx++) {
        const m = engine.machines[ty * TILES_W + tx];
        if (m.type !== MachineType.NONE) {
          machinesList.push({
            tx,
            ty,
            type: m.type,
            dir: m.dir,
            filterMaterial: m.filterMaterial,
            filterMode: m.filterMode,
            paidMaterials: { ...m.paidMaterials },
            ...(m.storedGold ? { storedGold: m.storedGold } : {}),
          });
        }
      }
    }

    const wireIndices: number[] = [];
    for (let i = 0; i < engine.wires.length; i++) {
      if (engine.wires[i] === 1) wireIndices.push(i);
    }

    return {
      version: 1,
      savedAt: new Date().toISOString(),
      seed: this.seed,
      climateTicks: this.climate.elapsedTicks,
      gold: this.gold,
      totalGoldEarned: this.totalGoldEarned,
      godMode: this.economy.godMode,
      inventory: { ...this.economy.inventory },
      refundRemainder: { ...this.economy.refundRemainder },
      unlockedIds: this.research.filter((r) => r.unlocked).map((r) => r.id),
      tier1Research: this.researchSystem.toJSON(),
      energyUpgrades: this.energyUpgrades.toJSON(),
      goldShop: this.goldShop.toJSON(),
      tutorial: this.tutorial.toJSON(),
      showHint: this.showHint,
      saplings: this.treeFarm.toJSON(),
      gridEnergyJ: this.powerGrid.getAvailableEnergyJ(),
      settings: { ...this.settings },
      camera: { ...this.camera },
      cellsRle,
      machinesList,
      wireIndices,
      storageZoneIndices: this.storageZone.toJSON(),
    };
  }

  importSave(data: SaveDataV1, engine: SandEngine): boolean {
    if (!data || data.version !== 1 || !Array.isArray(data.cellsRle)) return false;

    this.seed = data.seed ?? 42069;
    this.climate.reset();
    this.climate.elapsedTicks = data.climateTicks ?? 0;

    this.economy.reset();
    if (data.inventory) this.economy.inventory = { ...this.economy.inventory, ...data.inventory };
    if (data.refundRemainder) {
      this.economy.refundRemainder = { ...this.economy.refundRemainder, ...data.refundRemainder };
    }

    this.gold = data.gold ?? 0;
    this.totalGoldEarned = data.totalGoldEarned ?? this.gold;
    this.floatingTexts = [];
    this.undoStack = [];
    this.showHint = Boolean(data.showHint ?? false);

    this.research = createInitialResearch();
    const unlockedSet = new Set(data.unlockedIds ?? []);
    for (const r of this.research) {
      if (unlockedSet.has(r.id) || data.godMode) r.unlocked = true;
    }
    this.researchSystem.fromJSON(data.tier1Research);
    this.energyUpgrades.fromJSON(data.energyUpgrades);
    this.goldShop.fromJSON(data.goldShop);
    this.tutorial.fromJSON(data.tutorial);
    this.storageZone.fromJSON(data.storageZoneIndices);
    this.treeFarm.fromJSON(data.saplings);
    this.powerGrid.surplusEnergyJ = Math.max(0, data.gridEnergyJ ?? 0);
    if (data.godMode) {
      this.activateGodMode();
      this.researchSystem.unlockAll();
    }

    if (data.settings) {
      this.settings = { ...this.settings, ...data.settings };
      this.settings.simTickRateHz = clampSimTickRateHz(this.settings.simTickRateHz);
      this.settings.uiScale = clampUiScale(this.settings.uiScale);
    }
    engine.scheduler.setTickRateHz(this.settings.simTickRateHz);
    if (data.camera) this.camera = { ...this.camera, ...data.camera };

    engine.cells.fill(Material.EMPTY);
    engine.life.fill(0);
    engine.projectiles = [];
    let writeIdx = 0;
    for (let i = 0; i + 1 < data.cellsRle.length; i += 2) {
      const rawCount = data.cellsRle[i];
      const rawMat = data.cellsRle[i + 1];
      const count = Number.isFinite(rawCount) && rawCount > 0 ? Math.floor(rawCount) : 0;
      const mat = rawMat === 4 ? Material.SAND : Number.isFinite(rawMat) && rawMat >= 0 ? rawMat : Material.EMPTY;
      for (let k = 0; k < count && writeIdx < GRID_W * GRID_H; k++) {
        engine.cells[writeIdx++] = mat;
      }
    }

    engine.chunkMachineCount.fill(0);
    engine.wires.fill(0);
    for (let i = 0; i < TILES_W * TILES_H; i++) {
      engine.machines[i] = createEmptyMachineTile();
    }
    for (const m of data.machinesList ?? []) {
      if (m.tx >= 0 && m.tx < TILES_W && m.ty >= 0 && m.ty < TILES_H) {
        if (m.type === MachineType.COPPER_WIRE) {
          engine.placeWire(m.tx, m.ty);
          continue;
        }
        engine.placeMachine(m.tx, m.ty, m.type, m.dir, m.paidMaterials ?? {});
        const tile = engine.machines[m.ty * TILES_W + m.tx];
        tile.filterMaterial = (m.filterMaterial as number) === 4 ? Material.SAND : m.filterMaterial;
        tile.filterMode = m.filterMode;
        if (typeof m.storedGold === 'number' && Number.isFinite(m.storedGold)) {
          tile.storedGold = Math.max(0, Math.min(tile.maxGold ?? 500, m.storedGold));
        }
        // Safe migration for legacy saves without tier1Research that already placed industrial hardware
        if (!data.tier1Research) {
          if (
            m.type === MachineType.PUMP ||
            m.type === MachineType.PIPE ||
            m.type === MachineType.ONE_WAY_VALVE ||
            m.type === MachineType.BLOWER
          ) {
            this.researchSystem.unlockedNodeIds.add('wood_combustion');
            this.researchSystem.unlockedNodeIds.add('concrete_batching');
            this.researchSystem.unlockedNodeIds.add('thermal_insulation');
            this.researchSystem.unlockedNodeIds.add('pressurized_steam');
          } else if (m.type === MachineType.INSULATED_TANK) {
            this.researchSystem.unlockedNodeIds.add('wood_combustion');
            this.researchSystem.unlockedNodeIds.add('concrete_batching');
            this.researchSystem.unlockedNodeIds.add('thermal_insulation');
          } else if (m.type === MachineType.SLUICE_BOX) {
            this.researchSystem.unlockedNodeIds.add('wood_combustion');
            this.researchSystem.unlockedNodeIds.add('sluice_refining');
          } else if (m.type === MachineType.ROCK_CRUSHER) {
            this.researchSystem.unlockedNodeIds.add('wood_combustion');
            this.researchSystem.unlockedNodeIds.add('concrete_batching');
            this.researchSystem.unlockedNodeIds.add('sluice_refining');
            this.researchSystem.unlockedNodeIds.add('ore_crushing_smelting');
          }
        }
      }
    }
    for (const wIdx of data.wireIndices ?? []) {
      if (Number.isInteger(wIdx) && wIdx >= 0 && wIdx < engine.wires.length) {
        engine.wires[wIdx] = 1;
      }
    }
    engine.rebuildMinimap();

    return true;
  }

  saveToLocalStorage(engine: SandEngine, slot = this.activeSaveSlot): boolean {
    try {
      const json = JSON.stringify(this.exportSave(engine));
      localStorage.setItem(saveKeyForSlot(slot), json);
      return true;
    } catch {
      return false;
    }
  }

  hasLocalSave(slot = this.activeSaveSlot): boolean {
    try {
      return Boolean(localStorage.getItem(saveKeyForSlot(slot)));
    } catch {
      return false;
    }
  }

  loadFromLocalStorage(engine: SandEngine, slot = this.activeSaveSlot): boolean {
    try {
      const raw = localStorage.getItem(saveKeyForSlot(slot));
      if (!raw) return false;
      const parsed = JSON.parse(raw) as SaveDataV1;
      return this.importSave(parsed, engine);
    } catch {
      return false;
    }
  }
}
