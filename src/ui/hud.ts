import { SoundFX } from '../audio/sfx';
import { RESOURCE_LABELS, ResourceKey } from '../game/economy';
import { GameState, SaveDataV1, ToolId, UI_SCALE_PRESETS, clampUiScale } from '../game/state';
import { parseSeed } from '../game/worldgen';
import { SandEngine } from '../simulation/engine';
import { MACHINE_DEFS, MachineType } from '../simulation/machines';
import { MATERIALS, Material } from '../simulation/materials';
import {
  WIKI_CATEGORIES,
  WikiCategory,
  WikiVisibilityContext,
  getWikiEntry,
  getWikiUnlockCounts,
  groupWikiEntriesByCategory,
  isWikiEntryUnlocked,
  searchVisibleWikiEntries,
} from '../game/wiki';
import { STARTER_TUTORIAL_STEPS } from '../game/tutorial';
import { TIER1_RESEARCH_NODES } from '../game/research';
import { CRAFTING_RECIPES, canCraftRecipe, craftRecipe, getCraftableRecipes, recycleItemStack, resolveCraftBatchCount } from '../game/crafting';
import { BAG_COLS, BAG_ROWS, formatStackCount } from '../game/inventory';
import { KEYBIND_ACTIONS, KeybindAction, isModifierOnlyKey } from '../game/keybinds';
import { BiomeBannerController } from './biomeBanner';
import {
  DEFAULT_ENERGY_GRAPH_CAPACITY,
  EnergyGraphModalState,
  EnergyProductionBuffer,
  formatResearchPowerProgress,
  formatWattsLabel,
} from './energyGraph';
import { ENERGY_UPGRADE_DEFS, EnergyUpgradeId } from '../game/energyUpgrades';
import { GOLD_UPGRADE_DEFS, GoldUpgradeId, sanitizeGold } from '../game/goldShop';
import { formatStoredEnergy } from '../simulation/energyStorage';

interface HotbarDef {
  id: ToolId;
  key: string;
  label: string;
  color: string;
  machineType?: MachineType;
  directional?: boolean;
}

const HOTBAR_TOOLS: HotbarDef[] = [
  { id: 'CONVEYOR', key: '4', label: 'Conveyor', color: '#38bdf8', machineType: MachineType.CONVEYOR, directional: true },
  { id: 'PUMP', key: '7', label: 'Pump', color: '#22d3ee', machineType: MachineType.PUMP },
  { id: 'PIPE', key: '8', label: 'Pipe', color: '#0e7490', machineType: MachineType.PIPE },
  { id: 'BURNER', key: '0', label: 'Burner', color: '#f97316', machineType: MachineType.BURNER },
  { id: 'KINETIC_PRESS', key: '-', label: 'Press', color: '#c084fc', machineType: MachineType.KINETIC_PRESS },
  { id: 'WATER_SOURCE', key: '=', label: 'Spring', color: '#3b82f6', machineType: MachineType.WATER_SOURCE },
  { id: 'SEAL_WALL', key: 'q', label: 'Concrete', color: '#64748b', machineType: MachineType.SEAL_WALL },
  { id: 'INSULATION_BLOCK', key: '', label: 'Insulation', color: '#ca8a04', machineType: MachineType.INSULATION_BLOCK },
  { id: 'SUPER_INSULATION_BLOCK', key: '', label: 'Super Insul', color: '#0f766e', machineType: MachineType.SUPER_INSULATION_BLOCK },
  { id: 'STEEL_BLOCK', key: '', label: 'Steel', color: '#64748b', machineType: MachineType.STEEL_BLOCK },
  { id: 'COPPER_BLOCK', key: '', label: 'Copper', color: '#b45309', machineType: MachineType.COPPER_BLOCK },
  { id: 'BLOWER', key: 'e', label: 'Blower', color: '#fb923c', machineType: MachineType.BLOWER, directional: true },
  { id: 'WIND_TURBINE', key: 'y', label: 'Wind', color: '#38bdf8', machineType: MachineType.WIND_TURBINE },
  { id: 'ELECTRIC_HEATER', key: 'h', label: 'Heater', color: '#f87171', machineType: MachineType.ELECTRIC_HEATER },
  { id: 'STEAM_TURBINE', key: 'j', label: 'Turbine', color: '#a78bfa', machineType: MachineType.STEAM_TURBINE },
  { id: 'DEMOLISH', key: 'X', label: 'Salvage', color: '#ef4444' },
];

const FILTER_MATERIALS: Material[] = [
  Material.GOLD,
  Material.WET_SAND,
  Material.SAND,
  Material.RESIDUE,
  Material.BURNT_RESIDUE,
  Material.SEED,
  Material.WET_SEED,
  Material.WATER,
];

export interface HudCallbacks {
  onNewGame: (seed: number) => void;
  onContinueGame: () => void;
  onSaveNow: (slot: number) => void;
  onLoadSlot: (slot: number) => void;
  onStateChanged: () => void;
}

export class GameHUD {
  private root: HTMLElement;
  private state: GameState;
  private engine: SandEngine;
  private sfx: SoundFX;
  private callbacks: HudCallbacks;

  private researchOpen = false;
  private researchTab: 'tech' | 'exo' = 'tech';
  private settingsOpen = false;
  private wikiOpen = false;
  private goldShopOpen = false;
  private wikiSearch = '';
  private wikiSelectedId = 'SEAL_WALL';
  private wikiCollapsedCategories = new Set<WikiCategory>();
  private hoveredSlotItemId: string | null = null;
  private controlsStatusMsg = '';
  private legendEl!: HTMLElement;

  private goldEl!: HTMLElement;
  private climateEl!: HTMLElement;
  readonly energyGraph = new EnergyProductionBuffer();
  readonly energyGraphModal = new EnergyGraphModalState();
  private energyPlotCoords = new Float32Array(DEFAULT_ENERGY_GRAPH_CAPACITY * 2);
  private energyGraphMiniCanvas!: HTMLCanvasElement;
  private energyGraphMiniLabelEl!: HTMLElement;
  private researchPowerRatioEl!: HTMLElement;
  private researchPowerFillEl!: HTMLElement;
  private storedEnergyValEl!: HTMLElement;
  private storedEnergyRateEl!: HTMLElement;
  private pressureBtnEl!: HTMLButtonElement;
  private heatBtnEl!: HTMLButtonElement;
  private biomeBannerEl!: HTMLElement;
  private biomeBanner = new BiomeBannerController(2.0, 0.6);
  private inspectorTitleEl!: HTMLElement;
  private inspectorSubEl!: HTMLElement;
  private inspectorCostEl!: HTMLElement;
  private hintBoxEl!: HTMLElement;
  private tutorialGuideEl!: HTMLElement;
  private techToastEl!: HTMLElement;
  private terrariaPanelEl!: HTMLElement;
  private inventoryBarEl!: HTMLElement;
  private craftingPanelEl!: HTMLElement;
  private hotbarEl!: HTMLElement;
  private filterBarEl!: HTMLElement;
  private modalContainer!: HTMLElement;
  private titleOverlay!: HTMLElement;
  private minimapCanvas!: HTMLCanvasElement;
  private minimapCoordsEl!: HTMLElement;

  constructor(
    root: HTMLElement,
    state: GameState,
    engine: SandEngine,
    sfx: SoundFX,
    callbacks: HudCallbacks
  ) {
    this.root = root;
    this.state = state;
    this.engine = engine;
    this.sfx = sfx;
    this.callbacks = callbacks;
    this.buildDom();
    this.applyUiScale();
  }

  applyUiScale(): void {
    const scale = clampUiScale(this.state.settings.uiScale);
    this.root.style.setProperty('--ui-scale', String(scale));
  }

  private buildDom(): void {
    this.root.innerHTML = '';

    const topWrap = document.createElement('div');
    topWrap.style.display = 'flex';
    topWrap.style.flexDirection = 'column';

    const topBar = document.createElement('div');
    topBar.className = 'top-bar';

    const leftGroup = document.createElement('div');
    leftGroup.className = 'pill-group hud-interactive';
    leftGroup.innerHTML = `
      <span id="hud-climate" style="font-size:12px;font-weight:600;color:#bae6fd;">Spring • +15°C</span>
      <div style="width:1px;height:18px;background:rgba(148,163,184,0.2)"></div>
      <div class="gold-readout" title="Collected Gold">
        <span class="gold-dot"></span>
        <span id="hud-gold">0</span>
        <span style="font-size:11px;color:#cbd5e1;font-weight:500;">GOLD</span>
      </div>
    `;

    topBar.appendChild(leftGroup);

    const overlayGroup = document.createElement('div');
    overlayGroup.className = 'pill-group hud-interactive';
    overlayGroup.innerHTML = `
      <button type="button" class="energy-graph-mini hud-interactive" id="hud-energy-graph" title="Energy Production (60s) — Click to expand">
        <canvas id="energy-graph-mini-canvas" width="136" height="28"></canvas>
        <span class="energy-graph-mini-title">POWER</span>
        <span class="energy-graph-mini-label" id="energy-graph-mini-label">0.0 W</span>
      </button>
      <button type="button" class="stored-energy-hud hud-interactive" id="hud-stored-energy" title="Stored Energy (Thermal / Pressure / Electric) — Click to expand">
        <span id="hud-stored-energy-val">🔋 0 J</span>
        <span class="stored-energy-hud-rate" id="hud-stored-energy-rate">+0 W</span>
      </button>
      <button class="btn" id="hud-pressure" title="Toggle Pressure Overlay" aria-pressed="false">Pressure</button>
      <button class="btn" id="hud-heat" title="Toggle Temperature Overlay" aria-pressed="false">Temp</button>
    `;
    topBar.appendChild(overlayGroup);

    // Top-left anchored unified Terraria-style 10x3 inventory + row-1 hotbar
    const terrariaAnchor = document.createElement('div');
    terrariaAnchor.className = 'terraria-inv-anchor';

    const terrariaPanel = document.createElement('div');
    terrariaPanel.className = 'terraria-inv-panel hud-interactive';

    const hotbar = document.createElement('div');
    hotbar.className = 'hotbar';

    const inventoryBar = document.createElement('div');
    inventoryBar.className = 'terraria-inv-bag';
    inventoryBar.style.display = 'none';

    const craftingPanel = document.createElement('div');
    craftingPanel.className = 'terraria-craft-panel hud-interactive';
    craftingPanel.style.display = 'none';

    terrariaPanel.appendChild(hotbar);
    terrariaPanel.appendChild(inventoryBar);
    terrariaAnchor.appendChild(terrariaPanel);
    terrariaAnchor.appendChild(craftingPanel);

    topWrap.appendChild(topBar);
    topWrap.appendChild(terrariaAnchor);

    // Top-center Research Power progress readout (non-blocking, scales with #hud-root --ui-scale)
    const researchPowerHud = document.createElement('div');
    researchPowerHud.id = 'hud-research-power';
    researchPowerHud.className = 'research-power-hud';
    researchPowerHud.innerHTML = `
      <div class="research-power-row">
        <span class="research-power-title">🔬 Next RP</span>
        <span class="research-power-ratio" id="hud-research-power-ratio">(0 W / 100 W)</span>
      </div>
      <div class="research-power-bar-track">
        <div class="research-power-bar-fill" id="hud-research-power-fill"></div>
      </div>
    `;

    // Centered Terraria-style biome entry banner (pointer-events: none)
    const biomeBannerEl = document.createElement('div');
    biomeBannerEl.id = 'biome-entry-banner';
    biomeBannerEl.style.cssText =
      'position:fixed;top:14%;left:50%;transform:translateX(-50%);pointer-events:none;z-index:25;display:none;padding:8px 26px;border-radius:10px;background:rgba(15,23,42,0.82);border:1px solid rgba(52,211,153,0.55);color:#f8fafc;font-size:20px;font-weight:800;letter-spacing:0.06em;text-transform:uppercase;text-shadow:0 2px 8px rgba(0,0,0,0.85);box-shadow:0 8px 24px rgba(0,0,0,0.45);';

    // Top-right Minimap
    const minimapBox = document.createElement('div');
    minimapBox.className = 'minimap-box hud-interactive';
    minimapBox.innerHTML = `
      <canvas id="minimap-canvas" class="minimap-canvas" width="200" height="112" title="Click/drag to peek around the map"></canvas>
      <div class="minimap-label">
        <span>MINIMAP (2x)</span>
        <span id="minimap-coords">1140, 175</span>
      </div>
    `;

    // Mid layer: inspector + blueprint hint
    const midLayer = document.createElement('div');
    midLayer.className = 'mid-layer';

    const inspector = document.createElement('div');
    inspector.className = 'inspector-box';
    inspector.innerHTML = `
      <div class="inspector-title" id="hud-insp-title">Air</div>
      <div class="inspector-sub" id="hud-insp-sub">Hover over materials or machines</div>
      <div class="inspector-cost" id="hud-insp-cost"></div>
    `;

    const hintBox = document.createElement('div');
    hintBox.className = 'blueprint-hint';
    hintBox.innerHTML = `
      <h4>
        <span>Starter Blueprint</span>
        <button class="btn" id="btn-close-hint" style="padding:2px 6px;font-size:10px;">Hide</button>
      </h4>
      <p>
        1. Walk with <b>A/D</b> &amp; fly with <b>W/Space</b>.<br/>
        2. <b>Dig Sand/Stone</b> (L-drag) to gather build materials &amp; <b>Drop in Water</b> (R-drag) &rarr; <b>2x Wet Sand</b>.<br/>
        3. Place a <b>Shaker</b> (2) &amp; <b>Collector</b> (3) underneath for <b>Gold</b>! Right-click demolishes for <b>90% refund</b>.
      </p>
    `;

    midLayer.appendChild(inspector);
    midLayer.appendChild(hintBox);

    const bottomWrap = document.createElement('div');
    bottomWrap.className = 'bottom-wrap';

    const filterBar = document.createElement('div');
    filterBar.className = 'filter-bar hud-interactive';
    filterBar.style.display = 'none';

    const legend = document.createElement('div');
    legend.className = 'controls-mini';
    legend.textContent =
      '1-0: Hotbar • Tab/E/I: Inventory • Esc: Menu • H: Wiki • U: Research • A/D: Move • W/Space: Jump • L-Click: Use/Place • R-Click: Erase/Salvage';

    bottomWrap.appendChild(filterBar);
    bottomWrap.appendChild(legend);

    const modalContainer = document.createElement('div');
    modalContainer.style.display = 'none';

    const titleOverlay = document.createElement('div');
    titleOverlay.className = 'modal-backdrop hud-interactive';

    const tutorialGuideEl = document.createElement('div');
    tutorialGuideEl.id = 'tutorial-guide-card';
    tutorialGuideEl.className = 'hud-interactive';
    tutorialGuideEl.style.cssText =
      'position:fixed;top:156px;right:12px;width:254px;z-index:18;background:rgba(15,23,42,0.86);border:1px solid rgba(56,189,248,0.35);border-radius:10px;padding:8px 10px;color:#e2e8f0;font-size:11px;backdrop-filter:blur(6px);box-shadow:0 6px 20px rgba(0,0,0,0.4);';

    const techToastEl = document.createElement('div');
    techToastEl.id = 'tech-unlock-toast';
    techToastEl.className = 'hud-interactive';
    techToastEl.style.cssText =
      'position:fixed;bottom:76px;right:12px;width:274px;z-index:22;display:none;background:rgba(15,23,42,0.92);border:1px solid rgba(251,191,36,0.55);border-radius:10px;padding:10px 12px;color:#f8fafc;font-size:11px;backdrop-filter:blur(8px);box-shadow:0 8px 24px rgba(0,0,0,0.55);';

    this.root.appendChild(topWrap);
    this.root.appendChild(researchPowerHud);
    this.root.appendChild(biomeBannerEl);
    this.root.appendChild(minimapBox);
    this.root.appendChild(tutorialGuideEl);
    this.root.appendChild(techToastEl);
    this.root.appendChild(midLayer);
    this.root.appendChild(bottomWrap);
    this.root.appendChild(modalContainer);
    this.root.appendChild(titleOverlay);

    this.tutorialGuideEl = tutorialGuideEl;
    this.techToastEl = techToastEl;

    this.researchPowerRatioEl = researchPowerHud.querySelector('#hud-research-power-ratio')!;
    this.researchPowerFillEl = researchPowerHud.querySelector('#hud-research-power-fill')!;
    this.storedEnergyValEl = topBar.querySelector('#hud-stored-energy-val')!;
    this.storedEnergyRateEl = topBar.querySelector('#hud-stored-energy-rate')!;
    const storedEnergyBtn = topBar.querySelector('#hud-stored-energy') as HTMLButtonElement;
    storedEnergyBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.energyGraphModal.toggle();
      this.renderModal();
    });
    this.minimapCanvas = minimapBox.querySelector('#minimap-canvas')!;
    this.minimapCoordsEl = minimapBox.querySelector('#minimap-coords')!;
    this.climateEl = topBar.querySelector('#hud-climate')!;
    const energyGraphBtn = topBar.querySelector('#hud-energy-graph') as HTMLButtonElement;
    this.energyGraphMiniCanvas = topBar.querySelector('#energy-graph-mini-canvas')!;
    this.energyGraphMiniLabelEl = topBar.querySelector('#energy-graph-mini-label')!;
    this.pressureBtnEl = topBar.querySelector('#hud-pressure')!;
    this.heatBtnEl = topBar.querySelector('#hud-heat')!;
    this.goldEl = topBar.querySelector('#hud-gold')!;
    this.biomeBannerEl = biomeBannerEl;
    this.inspectorTitleEl = inspector.querySelector('#hud-insp-title')!;
    this.inspectorSubEl = inspector.querySelector('#hud-insp-sub')!;
    this.inspectorCostEl = inspector.querySelector('#hud-insp-cost')!;
    this.hintBoxEl = hintBox;
    this.terrariaPanelEl = terrariaPanel;
    this.inventoryBarEl = inventoryBar;
    this.craftingPanelEl = craftingPanel;
    this.hotbarEl = hotbar;
    this.filterBarEl = filterBar;
    this.legendEl = legend;
    this.modalContainer = modalContainer;
    this.titleOverlay = titleOverlay;

    const stopPtr = (e: Event) => e.stopPropagation();
    energyGraphBtn.addEventListener('mousedown', stopPtr);
    energyGraphBtn.addEventListener('pointerdown', stopPtr);
    energyGraphBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      this.energyGraphModal.toggle();
      this.renderModal();
    });

    this.pressureBtnEl.addEventListener('click', () => {
      this.state.overlayMode = this.state.overlayMode === 'PRESSURE' ? 'NONE' : 'PRESSURE';
      this.syncTopBar();
    });
    this.heatBtnEl.addEventListener('click', () => {
      this.state.overlayMode = this.state.overlayMode === 'HEAT' ? 'NONE' : 'HEAT';
      this.syncTopBar();
    });

    hintBox.querySelector('#btn-close-hint')!.addEventListener('click', () => {
      this.state.showHint = false;
      this.hintBoxEl.style.display = 'none';
    });

    this.renderFilterBar();
    this.renderHotbar();
    this.renderTitleOverlay();
  }

  cycleOverlay(): void {
    const order = ['NONE', 'PRESSURE', 'HEAT'] as const;
    const idx = order.indexOf(this.state.overlayMode as 'NONE' | 'PRESSURE' | 'HEAT');
    this.state.overlayMode = order[(idx + 1) % order.length];
    this.syncTopBar();
  }

  renderTitleOverlay(): void {
    if (this.state.started) {
      this.titleOverlay.style.display = 'none';
      return;
    }
    this.titleOverlay.style.display = 'flex';
    const hasSave = this.state.hasLocalSave(1);
    this.titleOverlay.innerHTML = `
      <div class="modal-card" style="max-width:480px;">
        <div class="title-hero">
          <h1>SANDS OF GOLD</h1>
          <p>Falling-Sand Factory Automation • Seasons, Mining, Refining &amp; Salvage</p>
        </div>
        <div class="seed-row">
          <input id="seed-input" type="text" placeholder="Optional World Seed (e.g. 42069 or oasis)" value="${this.state.seed}" />
          <button class="btn btn-primary" id="btn-new-game">New Game</button>
        </div>
        <div style="display:flex;gap:8px;justify-content:center;margin-top:8px;">
          <button class="btn btn-accent" id="btn-continue" ${hasSave ? '' : 'disabled'} style="flex:1;justify-content:center;padding:9px;">
            ${hasSave ? 'Continue Saved Factory' : 'No Local Save Found'}
          </button>
        </div>
        <div class="controls-grid">
          <div><span class="kbd">A / D</span> Walk Left / Right</div>
          <div><span class="kbd">W / Space</span> Jump &amp; Jetpack</div>
          <div><span class="kbd">L-Click</span> Dig / Place Machine</div>
          <div><span class="kbd">R-Click</span> Dump / Salvage (90%)</div>
          <div><span class="kbd">Ctrl+Z</span> Undo Last Build</div>
          <div><span class="kbd">Scroll</span> Zoom In / Out</div>
          <div><span class="kbd">U</span> Research Tree</div>
          <div><span class="kbd">P</span> Pause / Resume</div>
        </div>
      </div>
    `;

    this.titleOverlay.querySelector('#btn-new-game')!.addEventListener('click', () => {
      const input = this.titleOverlay.querySelector('#seed-input') as HTMLInputElement;
      const seed = parseSeed(input.value);
      this.state.started = true;
      this.renderTitleOverlay();
      this.callbacks.onNewGame(seed);
    });

    const contBtn = this.titleOverlay.querySelector('#btn-continue') as HTMLButtonElement;
    if (hasSave) {
      contBtn.addEventListener('click', () => {
        this.state.started = true;
        this.renderTitleOverlay();
        this.callbacks.onContinueGame();
      });
    }
  }

  private createSlotButton(slotIdx: number, isHotbar: boolean): HTMLButtonElement {
    const item = this.state.bag.slots[slotIdx];
    const isActive = isHotbar && this.state.bag.activeHotbarIndex === slotIdx;
    const keyLabel = isHotbar ? (slotIdx === 9 ? '0' : String(slotIdx + 1)) : '';
    const slot = document.createElement('button');
    slot.className = `tool-slot${isActive ? ' active' : ''}`;
    slot.style.position = 'relative';
    slot.draggable = Boolean(item);
    slot.title = item
      ? `${item.name}${item.stackCount > 1 ? ` (x${item.stackCount.toLocaleString()})` : ''}${isHotbar ? ` [${keyLabel}]` : ' — Drag to Hotbar or Click'}`
      : isHotbar
        ? `Empty Hotbar Slot [${keyLabel}]`
        : 'Empty Bag Slot';

    slot.innerHTML = item
      ? `
        ${isHotbar ? `<span class="tool-key">${keyLabel}</span>` : ''}
        <span class="slot-icon" data-icon-scale="0.8">${item.icon}</span>
        <span style="font-size:9px;line-height:1.1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:42px;pointer-events:none;">${item.name}</span>
        ${item.stackCount > 1 ? `<span style="position:absolute;bottom:1px;right:3px;font-size:9px;color:#fde047;font-weight:700;pointer-events:none;text-shadow:0 1px 2px #000;">${formatStackCount(item.stackCount)}</span>` : ''}
      `
      : `
        ${isHotbar ? `<span class="tool-key">${keyLabel}</span>` : ''}
        <span style="font-size:10px;opacity:0.35;pointer-events:none;">—</span>
      `;

    slot.ondragstart = (e) => {
      if (!item) return;
      e.dataTransfer?.setData('text/plain', String(slotIdx));
    };
    slot.ondragover = (e) => {
      e.preventDefault();
    };
    slot.ondrop = (e) => {
      e.preventDefault();
      const raw = e.dataTransfer?.getData('text/plain');
      const fromIdx = raw !== undefined ? Number(raw) : NaN;
      if (Number.isInteger(fromIdx) && fromIdx >= 0) {
        this.state.bag.moveOrSwapSlot(fromIdx, slotIdx);
        if (isHotbar && this.state.bag.activeHotbarIndex === slotIdx) {
          this.state.selectHotbarSlot(slotIdx);
        }
        this.renderHotbar();
        this.renderInventory();
        this.syncTopBar();
      }
    };

    slot.onclick = (e) => {
      if (e.shiftKey && this.state.bag.inventoryOpen) {
        if (this.state.bag.quickMoveSlot(slotIdx)) {
          this.renderHotbar();
          this.renderInventory();
          this.syncTopBar();
          return;
        }
      }
      if (this.state.bag.inventoryOpen) {
        if (this.state.bag.heldItem || !isHotbar) {
          this.state.bag.leftClickSlot(slotIdx);
          if (isHotbar && this.state.bag.activeHotbarIndex === slotIdx) {
            this.state.selectHotbarSlot(slotIdx);
          }
          this.renderHotbar();
          this.renderInventory();
          this.syncTopBar();
          return;
        }
      }
      if (isHotbar) {
        this.state.selectHotbarSlot(slotIdx);
        this.renderHotbar();
        this.syncTopBar();
      }
    };
    slot.oncontextmenu = (e) => {
      e.preventDefault();
      if (!this.state.bag.inventoryOpen) return;
      this.state.bag.rightClickSlot(slotIdx);
      this.renderHotbar();
      this.renderInventory();
    };

    return slot;
  }

  renderInventory(): void {
    this.terrariaPanelEl.classList.toggle('hotbar-bottom-center', !this.state.bag.inventoryOpen);
    if (!this.state.bag.inventoryOpen) {
      this.inventoryBarEl.style.display = 'none';
      this.inventoryBarEl.innerHTML = '';
      this.craftingPanelEl.style.display = 'none';
      this.craftingPanelEl.innerHTML = '';
      return;
    }

    this.inventoryBarEl.style.display = 'flex';
    this.inventoryBarEl.innerHTML = '';

    for (let row = 0; row < BAG_ROWS; row++) {
      const rowEl = document.createElement('div');
      rowEl.className = 'terraria-inv-row';
      for (let col = 0; col < BAG_COLS; col++) {
        const slotIdx = 10 + row * BAG_COLS + col;
        rowEl.appendChild(this.createSlotButton(slotIdx, false));
      }
      this.inventoryBarEl.appendChild(rowEl);
    }

    const header = document.createElement('div');
    header.style.cssText = 'display:flex;justify-content:space-between;align-items:center;font-size:10px;color:#94a3b8;width:100%;padding-top:4px;gap:8px;';
    const heldText = this.state.bag.heldItem
      ? `Holding: ${this.state.bag.heldItem.icon} ${this.state.bag.heldItem.name} (x${formatStackCount(this.state.bag.heldItem.stackCount)})`
      : 'L-Click: Pick/Swap • R-Click: Split • Shift-Click: Quick-Move';
    header.innerHTML = `<span style="font-weight:700;color:#38bdf8;">Inventory (10×3)</span><span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">${heldText}</span>`;

    const trashBtn = document.createElement('button');
    trashBtn.id = 'btn-inv-trash-recycle';
    trashBtn.className = 'btn';
    trashBtn.style.cssText = 'padding:3px 8px;font-size:10px;border-color:rgba(248,113,113,0.45);color:#fca5a5;flex-shrink:0;';
    trashBtn.textContent = '🗑 Recycle (50%)';
    trashBtn.title = 'Click with held item or drop a slot here to recycle (~50% material refund; cost 1 -> 0)';
    trashBtn.onclick = () => {
      if (!this.state.bag.heldItem) return;
      recycleItemStack(this.state.bag.heldItem, this.state.bag);
      this.state.bag.heldItem = null;
      this.sfx.playDig();
      this.renderHotbar();
    };
    trashBtn.ondragover = (e) => e.preventDefault();
    trashBtn.ondrop = (e) => {
      e.preventDefault();
      const raw = e.dataTransfer?.getData('text/plain');
      const fromIdx = raw !== undefined ? Number(raw) : NaN;
      if (Number.isInteger(fromIdx) && fromIdx >= 0 && fromIdx < this.state.bag.slots.length) {
        const src = this.state.bag.slots[fromIdx];
        if (!src) return;
        this.state.bag.slots[fromIdx] = null;
        recycleItemStack(src, this.state.bag);
        this.sfx.playDig();
        this.renderHotbar();
      }
    };
    header.appendChild(trashBtn);
    this.inventoryBarEl.appendChild(header);

    this.renderCraftingPanel();
  }

  private renderCraftingPanel(): void {
    const craftable = getCraftableRecipes(
      this.state.bag,
      this.state.researchSystem,
      this.state.economy.godMode
    );
    this.craftingPanelEl.style.display = 'flex';
    this.craftingPanelEl.innerHTML = '';

    const title = document.createElement('div');
    title.className = 'terraria-craft-header';
    title.innerHTML = `<span>Crafting <span style="color:#94a3b8;font-weight:500;">(Shift ×10 • Ctrl ×100)</span></span><span style="color:#94a3b8;font-weight:500;">${craftable.length} available</span>`;
    this.craftingPanelEl.appendChild(title);

    if (craftable.length === 0) {
      const empty = document.createElement('div');
      empty.style.cssText = 'font-size:11px;color:#64748b;padding:4px 2px;';
      empty.textContent = 'Gather materials to unlock recipes.';
      this.craftingPanelEl.appendChild(empty);
      return;
    }

    const list = document.createElement('div');
    list.className = 'terraria-craft-list';
    for (const entry of craftable) {
      const rec = entry.recipe;
      const btn = document.createElement('button');
      btn.className = 'terraria-craft-item';
      const ingText = rec.ingredients
        .map((i) => `${i.itemId} ${this.state.bag.getCount(i.itemId)}/${i.amount}`)
        .join(' • ');
      const ingHtml = rec.ingredients
        .map((i) => {
          const have = this.state.bag.getCount(i.itemId);
          const ok = this.state.economy.godMode || have >= i.amount;
          const color = ok ? '#4ade80' : '#f87171';
          return `<span style="color:${color};">${i.itemId} ${formatStackCount(have)}/${i.amount}</span>`;
        })
        .join(' · ');
      const updateTooltip = (mods?: { shiftKey?: boolean; ctrlKey?: boolean; metaKey?: boolean }) => {
        const info = resolveCraftBatchCount(rec, this.state.bag, this.state.researchSystem, mods, this.state.economy.godMode);
        const totalOut = info.executed * rec.outputAmount;
        const maxStr = entry.maxBatches === Number.MAX_SAFE_INTEGER ? '∞' : String(entry.maxBatches);
        btn.title = `${rec.outputName} (×${rec.outputAmount}) — Cost: ${ingText} • Mode: x${info.requested} (Crafts ${info.executed} batch${info.executed === 1 ? '' : 'es'} → +${totalOut}) • Max: ${maxStr}`;
      };
      updateTooltip();
      btn.onmouseenter = (e) => updateTooltip(e);
      btn.onmousemove = (e) => updateTooltip(e);
      btn.oncontextmenu = (e) => {
        if (e.ctrlKey || e.metaKey) e.preventDefault();
      };
      btn.innerHTML = `
        <span class="terraria-craft-icon">${rec.outputIcon}</span>
        <span class="terraria-craft-meta">
          <span class="terraria-craft-name">${rec.outputName}${rec.outputAmount > 1 ? ` ×${rec.outputAmount}` : ''}</span>
          <span class="terraria-craft-cost">${ingHtml}</span>
        </span>
        <span class="terraria-craft-qty">${entry.maxBatches === Number.MAX_SAFE_INTEGER ? '∞' : formatStackCount(entry.maxBatches)}</span>
      `;
      btn.onclick = (e: MouseEvent) => {
        e.preventDefault();
        e.stopPropagation();
        const info = resolveCraftBatchCount(rec, this.state.bag, this.state.researchSystem, e, this.state.economy.godMode);
        if (info.executed <= 0) return;
        const res = craftRecipe(rec.id, this.state.bag, this.state.researchSystem, info.executed, this.state.economy.godMode);
        if (res.success) {
          this.sfx.playUnlock();
          this.renderHotbar();
          this.syncTopBar();
        }
      };
      list.appendChild(btn);
    }
    this.craftingPanelEl.appendChild(list);
  }

  renderHotbar(): void {
    this.hotbarEl.innerHTML = '';
    for (let i = 0; i < 10; i++) {
      this.hotbarEl.appendChild(this.createSlotButton(i, true));
    }
    this.renderInventory();
    this.renderFilterBar();
  }

  private renderFilterBar(): void {
    if (this.state.activeTool === 'WATER_BRUSH') {
      this.filterBarEl.style.display = 'flex';
      this.filterBarEl.innerHTML = `
        <span style="color:#38bdf8;font-weight:700;">God Water Brush:</span>
        <label style="font-size:12px;">Radius
          <input id="wb-radius" type="number" min="1" max="20" value="${this.state.waterBrush.brushRadius}" style="width:46px;margin-left:4px;" />
        </label>
        <label style="font-size:12px;">Temp °C
          <input id="wb-temp" type="number" min="-30" max="200" value="${this.state.waterBrush.temperatureC}" style="width:54px;margin-left:4px;" />
        </label>
        <button class="btn ${this.state.waterBrush.allowSolidOverride ? 'btn-accent' : ''}" id="wb-override">
          Solid Override: ${this.state.waterBrush.allowSolidOverride ? 'ON' : 'OFF'}
        </button>
      `;
      this.filterBarEl.querySelector('#wb-radius')!.addEventListener('change', (e) => {
        this.state.waterBrush.brushRadius = Math.max(1, Math.min(20, Number((e.target as HTMLInputElement).value) || 4));
      });
      this.filterBarEl.querySelector('#wb-temp')!.addEventListener('change', (e) => {
        this.state.waterBrush.temperatureC = Math.max(-30, Math.min(200, Number((e.target as HTMLInputElement).value) || 20));
      });
      this.filterBarEl.querySelector('#wb-override')!.addEventListener('click', () => {
        this.state.waterBrush.allowSolidOverride = !this.state.waterBrush.allowSolidOverride;
        this.renderFilterBar();
      });
      return;
    }

    if (this.state.activeTool !== 'FILTER') {
      this.filterBarEl.style.display = 'none';
      return;
    }
    this.filterBarEl.style.display = 'flex';
    this.filterBarEl.innerHTML = `
      <span style="color:#93c5fd;font-weight:600;">Filter:</span>
      <select id="filter-mat-select">
        ${FILTER_MATERIALS.map(
          (m) => `<option value="${m}" ${m === this.state.filterMaterial ? 'selected' : ''}>${MATERIALS[m].name}</option>`
        ).join('')}
      </select>
      <button class="btn ${this.state.filterMode === 'ALLOW' ? 'btn-accent' : ''}" id="filter-mode-btn">
        Mode: ${this.state.filterMode}
      </button>
    `;

    this.filterBarEl.querySelector('#filter-mat-select')!.addEventListener('change', (e) => {
      this.state.filterMaterial = Number((e.target as HTMLSelectElement).value) as Material;
    });
    this.filterBarEl.querySelector('#filter-mode-btn')!.addEventListener('click', () => {
      this.state.filterMode = this.state.filterMode === 'ALLOW' ? 'BLOCK' : 'ALLOW';
      this.renderFilterBar();
    });
  }

  getMinimapCanvas(): HTMLCanvasElement {
    return this.minimapCanvas;
  }

  updateMinimapCoords(px: number, py: number): void {
    this.minimapCoordsEl.textContent = `${Math.round(px)}, ${Math.round(py)}`;
  }

  updateResearchPowerHud(): void {
    const prog = this.state.researchSystem.getNextResearchPowerProgress();
    const formatted = formatResearchPowerProgress(prog.peakW, prog.requiredW);
    this.researchPowerRatioEl.textContent = formatted.text;
    this.researchPowerFillEl.style.width = `${(formatted.ratio * 100).toFixed(1)}%`;
  }

  updateStoredEnergyHud(): void {
    const s = this.state.storageRegistry.getSummary();
    this.storedEnergyValEl.textContent = `🔋 ${formatStoredEnergy(s.totalJ)}`;
    const sign = s.netChargeRateW >= 0 ? '+' : '-';
    this.storedEnergyRateEl.textContent = `${sign}${formatWattsLabel(Math.abs(s.netChargeRateW))}`;
  }

  recordEnergySample(dtSec: number, watts: number): void {
    this.energyGraphMiniLabelEl.textContent = formatWattsLabel(watts);
    this.updateResearchPowerHud();
    const sampled = this.energyGraph.step(dtSec, watts);
    if (!sampled && this.energyGraph.getSampleCount() > 0) return;
    if (this.energyGraph.getSampleCount() === 0) {
      this.energyGraph.recordSample(watts);
    }
    this.drawEnergyGraphCanvas(this.energyGraphMiniCanvas, false);
    if (this.energyGraphModal.expanded) {
      const expCanvas = this.modalContainer.querySelector('#energy-graph-expanded-canvas') as HTMLCanvasElement | null;
      if (expCanvas) {
        this.drawEnergyGraphCanvas(expCanvas, true);
      }
    }
  }

  private drawEnergyGraphCanvas(canvas: HTMLCanvasElement, expanded: boolean): void {
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    const padL = expanded ? 52 : 2;
    const padR = expanded ? 12 : 2;
    const padT = expanded ? 14 : 10;
    const padB = expanded ? 24 : 2;
    const innerW = Math.max(10, w - padL - padR);
    const innerH = Math.max(10, h - padT - padB);
    const stats = this.energyGraph.getStats();

    if (expanded) {
      ctx.fillStyle = 'rgba(2, 6, 23, 0.72)';
      ctx.fillRect(padL, padT, innerW, innerH);
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
      ctx.lineWidth = 1;
      ctx.font = '10px monospace';
      ctx.fillStyle = '#94a3b8';
      ctx.textAlign = 'right';
      for (let g = 0; g <= 4; g++) {
        const frac = g / 4;
        const gy = padT + (1 - frac) * innerH;
        ctx.beginPath();
        ctx.moveTo(padL, gy);
        ctx.lineTo(padL + innerW, gy);
        ctx.stroke();
        ctx.fillText(formatWattsLabel(stats.yMaxW * frac), padL - 6, gy + 3);
      }

      // X-axis time markers
      ctx.textAlign = 'center';
      ctx.fillText('-60s', padL, h - 6);
      ctx.fillText('-30s', padL + innerW / 2, h - 6);
      ctx.fillText('Now', padL + innerW - 10, h - 6);

      // Next automatic Research Point threshold dashed line
      const nextRpW = this.state.researchSystem.powerThresholdForPoint();
      if (Number.isFinite(nextRpW) && nextRpW > 0 && nextRpW <= stats.yMaxW) {
        const ry = padT + (1 - nextRpW / stats.yMaxW) * innerH;
        ctx.save();
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.8)';
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.moveTo(padL, ry);
        ctx.lineTo(padL + innerW, ry);
        ctx.stroke();
        ctx.fillStyle = '#38bdf8';
        ctx.textAlign = 'left';
        ctx.fillText(`Next RP: ${formatWattsLabel(nextRpW)}`, padL + 6, Math.max(padT + 10, ry - 4));
        ctx.restore();
      }
    }

    const pts = this.energyGraph.writePlotCoords(this.energyPlotCoords, innerW, innerH, 0, 0);
    if (pts <= 0) return;

    ctx.save();
    ctx.strokeStyle = '#4ade80';
    ctx.lineWidth = expanded ? 2 : 1.5;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    for (let i = 0; i < pts; i++) {
      const px = padL + this.energyPlotCoords[i * 2];
      const py = padT + this.energyPlotCoords[i * 2 + 1];
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();

    // Subtle fill under curve
    const lastX = padL + this.energyPlotCoords[(pts - 1) * 2];
    const firstX = padL + this.energyPlotCoords[0];
    ctx.lineTo(lastX, padT + innerH);
    ctx.lineTo(firstX, padT + innerH);
    ctx.closePath();
    ctx.fillStyle = expanded ? 'rgba(74, 222, 128, 0.14)' : 'rgba(74, 222, 128, 0.18)';
    ctx.fill();
    ctx.restore();
  }

  syncTopBar(): void {
    const c = this.state.climate;
    const sign = c.ambientTemp >= 0 ? '+' : '';
    this.climateEl.textContent = `${c.season} • ${sign}${Math.round(c.ambientTemp)}°C • ${c.getWindLabel()}`;
    this.energyGraphMiniLabelEl.textContent = formatWattsLabel(this.engine.air.gridSupplyW);
    this.goldEl.textContent = this.state.economy.godMode
      ? '∞'
      : String(Math.floor(this.engine.getTotalBasinGold()));
    this.hintBoxEl.style.display = this.state.showHint ? 'block' : 'none';
    this.renderTutorialGuide();
    this.renderTechToast();
    const pressureActive = this.state.overlayMode === 'PRESSURE';
    const heatActive = this.state.overlayMode === 'HEAT';
    const pKey = this.state.keybinds.getKey('togglePressureOverlay') || '—';
    const tKey = this.state.keybinds.getKey('toggleTempOverlay') || '—';
    this.pressureBtnEl.textContent = `Pressure (${pKey})`;
    this.pressureBtnEl.title = `Toggle Pressure Overlay (${pKey})`;
    this.pressureBtnEl.classList.toggle('btn-accent', pressureActive);
    this.pressureBtnEl.setAttribute('aria-pressed', String(pressureActive));
    this.heatBtnEl.textContent = `Temp (${tKey})`;
    this.heatBtnEl.title = `Toggle Temperature Overlay (${tKey})`;
    this.heatBtnEl.classList.toggle('btn-accent', heatActive);
    this.heatBtnEl.setAttribute('aria-pressed', String(heatActive));

    const kb = this.state.keybinds;
    this.legendEl.textContent =
      `1-0/Scroll: Hotbar • Shift+Scroll: Zoom • ${kb.getKey('toggleInventory') || 'Tab'}: Inventory • ${tKey}: Temp • ${pKey}: Pressure • ${kb.getKey('toggleWiki') || 'H'}: Wiki • ${kb.getKey('toggleResearch') || 'U'}: Research • Esc: Menu`;
  }

  resetBiomeBanner(): void {
    this.biomeBanner.reset();
    this.biomeBannerEl.style.display = 'none';
    this.biomeBannerEl.style.opacity = '0';
  }

  updateBiomeBanner(biomeId: string | null, dtUnscaledS: number): void {
    if (biomeId) {
      this.biomeBanner.onBiomeSample(biomeId);
    }
    const snap = this.biomeBanner.step(dtUnscaledS);
    if (!snap.visible) {
      if (this.biomeBannerEl.style.display !== 'none') {
        this.biomeBannerEl.style.display = 'none';
      }
      return;
    }
    this.biomeBannerEl.textContent = snap.title;
    this.biomeBannerEl.style.opacity = snap.opacity.toFixed(3);
    if (this.biomeBannerEl.style.display !== 'block') {
      this.biomeBannerEl.style.display = 'block';
    }
  }

  updateInspector(gx: number, gy: number): void {
    const activeToolDef = HOTBAR_TOOLS.find((t) => t.id === this.state.activeTool);
    if (activeToolDef?.machineType) {
      const def = MACHINE_DEFS[activeToolDef.machineType];
      const missing = this.state.economy.getMissingMaterials(activeToolDef.machineType);
      const missingKeys = Object.keys(missing);
      if (this.state.economy.godMode) {
        this.inspectorCostEl.textContent = `Build ${def.name}: FREE (Godmode)`;
        this.inspectorCostEl.className = 'inspector-cost';
      } else if (missingKeys.length > 0) {
        const missText = missingKeys.map((k) => `${missing[k]} ${RESOURCE_LABELS[k as ResourceKey]}`).join(', ');
        this.inspectorCostEl.textContent = `Missing for ${def.name}: ${missText}`;
        this.inspectorCostEl.className = 'inspector-cost missing';
      } else {
        const costText = Object.entries(def.cost).map(([k, v]) => `${v} ${RESOURCE_LABELS[k as ResourceKey]}`).join(', ');
        this.inspectorCostEl.textContent = `Cost (${def.name}): ${costText}`;
        this.inspectorCostEl.className = 'inspector-cost';
      }
    } else {
      this.inspectorCostEl.textContent =
        this.state.activeTool === 'DEMOLISH' ? 'Click machine to salvage 90% materials' : '';
      this.inspectorCostEl.className = 'inspector-cost';
    }

    if (!this.engine.inBounds(gx, gy)) {
      this.inspectorTitleEl.textContent = 'Out of Bounds';
      this.inspectorSubEl.textContent = 'Walk or Middle-drag to explore';
      return;
    }

    const tx = Math.floor(gx / 4);
    const ty = Math.floor(gy / 4);
    const pKpa = Math.round(this.engine.air.getPressure(tx, ty));
    const airT = Math.round(this.engine.air.getAirTemp(tx, ty));
    const rho = this.engine.air.getDensity(tx, ty).toFixed(2);
    const tileTempC = this.engine.air.cellTempGrid[ty * this.engine.tilesW + tx];
    const tileTempK = (tileTempC + 273.15).toFixed(1);
    const pcW = this.engine.air.getPhaseChangePowerW(tx, ty);
    const pcText = pcW > 0.5 ? ` • Latent: ${pcW >= 1000 ? `${(pcW / 1000).toFixed(1)} kW` : `${Math.round(pcW)} W`}` : '';
    const uVal = this.engine.air.getTileUValue(tx, ty, this.engine.machines, this.engine.cells, this.engine.width);
    const effU = this.engine.air.getEffectiveBarrierU(tx, ty, this.engine.machines, this.engine.cells, this.engine.width);
    const uText =
      uVal !== null
        ? ` • U ${uVal.toFixed(2)}${effU !== null ? ` (Eff ${effU.toFixed(2)})` : ''} W/m²K`
        : '';
    const thermoLine = `Tile: ${tileTempC.toFixed(1)}°C (${tileTempK} K) • Air: ${airT}°C • ${pKpa >= 0 ? '+' : ''}${pKpa} kPa • ρ ${rho} kg/m³${uText}${pcText}`;

    const machine = this.engine.getMachineAtPixel(gx, gy);
    if (machine) {
      const def = MACHINE_DEFS[machine.type];
      let status = def.description;
      if (machine.type === MachineType.SHAKER && machine.clogged) {
        status = 'CLOGGED! Clear Residue from side output.';
      } else if (machine.type === MachineType.COLLECTOR && !machine.grounded) {
        status = 'UNGROUNDED! Place on solid stone/ground.';
      } else if (machine.type === MachineType.FILTER) {
        status = `${machine.filterMode} ${MATERIALS[machine.filterMaterial].name}`;
      } else if (machine.type === MachineType.AIRLOCK) {
        status = `${machine.airlockClosed ? 'SEALED (Closed)' : 'OPEN'} — Click with Airlock tool (G) to toggle.`;
      } else if (machine.type === MachineType.HAND_CRANK) {
        const w = Math.round(machine.outputW ?? 0);
        const pct = Math.round((machine.spinRate ?? 0) * 100);
        status = `Output: ${w} W • Spin: ${pct}% — Hold Left-Click with Hand to crank.`;
      } else if (machine.type === MachineType.WATERWHEEL) {
        const w = Math.round(machine.outputW ?? 0);
        const pct = Math.round((machine.spinRate ?? 0) * 100);
        const flux = Math.round(machine.waterFlux ?? 0);
        status = `Output: ${w} W • Spin: ${pct}% • Water Flux: ${flux} px`;
      } else if (machine.type === MachineType.RESEARCH_SINK) {
        const inW = Math.round(this.engine.air.gridSupplyW);
        const nextW = this.state.researchSystem.powerThresholdForPoint();
        const bufKJ = (this.state.powerGrid.getAvailableEnergyJ() / 1000).toFixed(1);
        status = `Incoming: ${inW} W / Next RP: ${nextW} W • Buffer: ${bufKJ} kJ (Indestructible)`;
      } else if (machine.type === MachineType.GOLD_BASIN) {
        const stored = Math.floor(machine.storedGold ?? 0);
        const cap = machine.maxGold ?? 500;
        status = `Stored Gold: ${stored} / ${cap} g — Right-Click with Gold Dust/Nugget to deposit.`;
      } else if (machine.type === MachineType.SLUICE_BOX) {
        const trapped = Math.floor(machine.storedGold ?? 0);
        const cap = machine.maxGold ?? 20;
        const flow = (machine.waterFlux ?? 0).toFixed(2);
        status = `Trapped Gold: ${trapped} / ${cap} g • Flow: ${flow} m/s — Left-Click with Hand to collect.`;
      } else if (machine.type === MachineType.ROCK_CRUSHER) {
        const drawW = Math.round(machine.outputW ?? 0);
        const pct = Math.round((machine.spinRate ?? 0) * 100);
        status = `Power Draw: ${drawW} / 450 W • Crush Progress: ${pct}%`;
      } else if (machine.type === MachineType.ELECTROLYSIS_CELL) {
        const drawW = Math.round(machine.outputW ?? 0);
        const pct = Math.round((machine.spinRate ?? 0) * 100);
        status = `Power Draw: ${drawW} / 1200 W • Refining Progress: ${pct}%`;
      }
      this.inspectorTitleEl.textContent = `${def.name} (${pKpa >= 0 ? '+' : ''}${pKpa} kPa)`;
      this.inspectorSubEl.textContent = `${thermoLine} — ${status}`;
      return;
    }

    const mat = this.engine.getCell(gx, gy);
    const def = MATERIALS[mat];
    this.inspectorTitleEl.textContent = `${def.name} (${pKpa >= 0 ? '+' : ''}${pKpa} kPa)`;
    const hasScanner = this.state.isResearchUnlocked('scanner');
    if (hasScanner) {
      this.inspectorSubEl.textContent = `${thermoLine} • Density ${def.density} • Cp ${def.specificHeat} • ${def.description}`;
    } else {
      this.inspectorSubEl.textContent = `${thermoLine} • Cp ${def.specificHeat} • ${def.description}`;
    }
  }

  toggleResearch(): void {
    this.settingsOpen = false;
    this.wikiOpen = false;
    this.researchOpen = !this.researchOpen;
    this.syncTopBar();
    this.renderModal();
  }

  toggleSettings(): void {
    this.researchOpen = false;
    this.wikiOpen = false;
    this.settingsOpen = !this.settingsOpen;
    this.syncTopBar();
    this.renderModal();
  }

  toggleWiki(targetId?: string): void {
    this.researchOpen = false;
    this.settingsOpen = false;
    this.wikiOpen = !this.wikiOpen;
    if (this.wikiOpen && targetId) {
      this.wikiSelectedId = getWikiEntry(targetId).id;
    }
    this.syncTopBar();
    this.renderModal();
  }

  openWikiForItem(targetId: string): void {
    this.researchOpen = false;
    this.settingsOpen = false;
    this.wikiOpen = true;
    this.wikiSelectedId = getWikiEntry(targetId).id;
    this.syncTopBar();
    this.renderModal();
  }

  toggleWikiContextual(gx: number, gy: number): void {
    if (this.wikiOpen) {
      this.toggleWiki();
      return;
    }
    if (this.hoveredSlotItemId) {
      this.openWikiForItem(this.hoveredSlotItemId);
      return;
    }
    if (this.engine.inBounds(gx, gy)) {
      const tx = Math.floor(gx / 4);
      const ty = Math.floor(gy / 4);
      const m = this.engine.machines[ty * this.engine.tilesW + tx];
      if (m && m.type !== MachineType.NONE) {
        const keyMap: Partial<Record<MachineType, string>> = {
          [MachineType.SEAL_WALL]: 'SEAL_WALL',
          [MachineType.INSULATION_BLOCK]: 'insulation_block',
          [MachineType.SUPER_INSULATION_BLOCK]: 'super_insulation_block',
          [MachineType.STEEL_BLOCK]: 'steel_block',
          [MachineType.COPPER_BLOCK]: 'copper_block',
          [MachineType.BLOWER]: 'BLOWER',
          [MachineType.DUCT]: 'DUCT',
          [MachineType.VALVE]: 'VALVE',
          [MachineType.ONE_WAY_VALVE]: 'ONE_WAY_VALVE',
          [MachineType.INSULATED_TANK]: 'INSULATED_TANK',
          [MachineType.AIRLOCK]: 'AIRLOCK',
          [MachineType.NOZZLE]: 'NOZZLE',
          [MachineType.SHAKER]: 'SHAKER',
          [MachineType.COLLECTOR]: 'COLLECTOR',
          [MachineType.CONVEYOR]: 'CONVEYOR',
          [MachineType.LAUNCHER]: 'LAUNCHER',
          [MachineType.FILTER]: 'FILTER',
          [MachineType.PUMP]: 'PUMP',
          [MachineType.PIPE]: 'PIPE',
          [MachineType.LIQUID_VENT]: 'LIQUID_VENT',
          [MachineType.BURNER]: 'BURNER',
          [MachineType.HAND_CRANK]: 'hand_crank',
          [MachineType.WATERWHEEL]: 'waterwheel',
          [MachineType.COPPER_WIRE]: 'copper_wire',
          [MachineType.RESEARCH_SINK]: 'research_sink',
          [MachineType.WIND_TURBINE]: 'WIND_TURBINE',
          [MachineType.ELECTRIC_HEATER]: 'ELECTRIC_HEATER',
          [MachineType.STEAM_TURBINE]: 'STEAM_TURBINE',
          [MachineType.PURIFICATION_PYLON]: 'PURIFICATION_PYLON',
          [MachineType.AIR_CANNON]: 'AIR_CANNON',
          [MachineType.LASER_TURRET]: 'LASER_TURRET',
          [MachineType.GOLD_BASIN]: 'gold_basin',
          [MachineType.GOLD_SHOP]: 'gold_shop',
          [MachineType.SLUICE_BOX]: 'sluice_box',
          [MachineType.ROCK_CRUSHER]: 'rock_crusher',
          [MachineType.ELECTROLYSIS_CELL]: 'electrolysis_cell',
        };
        const mapped = keyMap[m.type];
        if (mapped) {
          this.openWikiForItem(mapped);
          return;
        }
      }
      const mat = this.engine.getCell(gx, gy);
      if (mat === Material.COAL || mat === Material.BURNING_COAL) {
        this.openWikiForItem('COAL');
        return;
      }
      if (mat === Material.FIRE) {
        this.openWikiForItem('FIRE');
        return;
      }
      if (mat === Material.STEAM) {
        this.openWikiForItem('STEAM');
        return;
      }
      if (mat === Material.WATER) {
        this.openWikiForItem('WATER_BRUSH');
        return;
      }
    }
    const activeItem = this.state.bag.getActiveHotbarItem();
    this.openWikiForItem(activeItem?.itemId ?? 'SEAL_WALL');
  }

  openGoldShop(): void {
    this.researchOpen = false;
    this.settingsOpen = false;
    this.wikiOpen = false;
    this.energyGraphModal.close();
    this.goldShopOpen = true;
    this.state.tutorial.completeStep('open_gold_shop');
    this.syncTopBar();
    this.renderModal();
  }

  closeModals(): void {
    this.state.keybinds.cancelListening();
    this.controlsStatusMsg = '';
    this.researchOpen = false;
    this.settingsOpen = false;
    this.wikiOpen = false;
    this.goldShopOpen = false;
    this.energyGraphModal.close();
    this.syncTopBar();
    this.renderModal();
  }

  handleRebindKeyDown(e: KeyboardEvent): boolean {
    const action = this.state.keybinds.getListeningAction();
    if (!action) return false;
    e.preventDefault();
    e.stopPropagation();

    if (e.key === 'Escape') {
      this.state.keybinds.cancelListening();
      this.controlsStatusMsg = 'Rebind cancelled.';
      this.renderModal();
      return true;
    }

    if (isModifierOnlyKey(e.key)) {
      return true;
    }

    const { assigned, swappedWith } = this.state.keybinds.setKey(action, e.key);
    const meta = KEYBIND_ACTIONS.find((m) => m.action === action);
    if (swappedWith) {
      const otherMeta = KEYBIND_ACTIONS.find((m) => m.action === swappedWith);
      this.controlsStatusMsg = `Bound "${meta?.label ?? action}" to [${assigned}] (swapped with "${otherMeta?.label ?? swappedWith}").`;
    } else {
      this.controlsStatusMsg = `Bound "${meta?.label ?? action}" to [${assigned}].`;
    }
    this.syncTopBar();
    this.renderModal();
    return true;
  }

  isModalOpen(): boolean {
    return this.researchOpen || this.settingsOpen || this.wikiOpen || this.goldShopOpen || this.energyGraphModal.expanded;
  }

  getWikiVisibilityContext(): WikiVisibilityContext {
    const ownedItemIds = new Set<string>();
    for (const slot of this.state.bag.slots) {
      if (slot && slot.stackCount > 0) {
        ownedItemIds.add(slot.itemId);
      }
    }
    return {
      unlockedResearchIds: this.state.researchSystem.unlockedNodeIds,
      ownedItemIds,
      godMode: this.state.economy.godMode,
    };
  }

  renderTutorialGuide(): void {
    const tut = this.state.tutorial;
    if (!this.state.started || tut.dismissed) {
      this.tutorialGuideEl.style.display = 'none';
      return;
    }
    const prog = tut.getStarterProgress();
    this.tutorialGuideEl.style.display = 'block';
    if (tut.collapsed) {
      this.tutorialGuideEl.innerHTML = `
        <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
          <span style="font-weight:700;color:#38bdf8;">Guide (${prog.completed}/${prog.total})</span>
          <div style="display:flex;gap:4px;">
            <button class="btn" id="btn-tut-expand" style="padding:2px 6px;font-size:10px;">Show</button>
            <button class="btn" id="btn-tut-dismiss" style="padding:2px 6px;font-size:10px;">✕</button>
          </div>
        </div>
      `;
      this.tutorialGuideEl.querySelector('#btn-tut-expand')?.addEventListener('click', () => {
        tut.collapsed = false;
        this.renderTutorialGuide();
      });
      this.tutorialGuideEl.querySelector('#btn-tut-dismiss')?.addEventListener('click', () => {
        tut.dismissed = true;
        this.renderTutorialGuide();
      });
      return;
    }

    const groupsHtml = (['Getting Gold', 'Producing Energy'] as const)
      .map((cat) => {
        const steps = STARTER_TUTORIAL_STEPS.filter((s) => s.category === cat);
        const rows = steps
          .map((s) => {
            const done = tut.isStepCompleted(s.id);
            return `
              <div style="display:flex;gap:6px;align-items:flex-start;margin-top:3px;opacity:${done ? '0.6' : '1'};">
                <span style="color:${done ? '#4ade80' : '#fbbf24'};font-weight:700;">${done ? '☑' : '☐'}</span>
                <span style="line-height:1.3;${done ? 'text-decoration:line-through;color:#94a3b8;' : 'color:#e2e8f0;'}">${s.instruction}</span>
              </div>
            `;
          })
          .join('');
        return `<div style="margin-top:6px;"><div style="font-weight:700;color:#93c5fd;font-size:10px;text-transform:uppercase;">${cat}</div>${rows}</div>`;
      })
      .join('');

    this.tutorialGuideEl.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;border-bottom:1px solid rgba(148,163,184,0.2);padding-bottom:4px;">
        <span style="font-weight:700;color:#38bdf8;">Starter Guide (${prog.completed}/${prog.total})</span>
        <div style="display:flex;gap:4px;">
          <button class="btn" id="btn-tut-collapse" style="padding:2px 6px;font-size:10px;">Hide</button>
          <button class="btn" id="btn-tut-dismiss" style="padding:2px 6px;font-size:10px;">✕</button>
        </div>
      </div>
      ${groupsHtml}
    `;
    this.tutorialGuideEl.querySelector('#btn-tut-collapse')?.addEventListener('click', () => {
      tut.collapsed = true;
      this.renderTutorialGuide();
    });
    this.tutorialGuideEl.querySelector('#btn-tut-dismiss')?.addEventListener('click', () => {
      tut.dismissed = true;
      this.renderTutorialGuide();
    });
  }

  renderTechToast(): void {
    const toast = this.state.tutorial.activeTechToast;
    if (!toast || !this.state.started) {
      this.techToastEl.style.display = 'none';
      return;
    }
    this.techToastEl.style.display = 'block';
    const primaryWiki = toast.wikiEntryIds[0] ?? '';
    this.techToastEl.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;margin-bottom:4px;">
        <span style="font-weight:800;color:#fbbf24;">🔓 Tech Unlocked: ${toast.title}</span>
        <button class="btn" id="btn-tech-toast-close" style="padding:2px 6px;font-size:10px;">✕</button>
      </div>
      <ul style="margin:0 0 8px 0;padding-left:16px;color:#e2e8f0;line-height:1.35;">
        ${toast.bullets.map((b) => `<li>${b}</li>`).join('')}
      </ul>
      <div style="display:flex;justify-content:flex-end;gap:6px;">
        ${primaryWiki ? `<button class="btn btn-primary" id="btn-tech-toast-wiki" style="padding:3px 8px;font-size:10px;">Open in Wiki</button>` : ''}
        <button class="btn" id="btn-tech-toast-ok" style="padding:3px 8px;font-size:10px;">Got it</button>
      </div>
    `;
    this.techToastEl.querySelector('#btn-tech-toast-close')?.addEventListener('click', () => {
      this.state.tutorial.dismissTechToast();
      this.renderTechToast();
    });
    this.techToastEl.querySelector('#btn-tech-toast-ok')?.addEventListener('click', () => {
      this.state.tutorial.dismissTechToast();
      this.renderTechToast();
    });
    this.techToastEl.querySelector('#btn-tech-toast-wiki')?.addEventListener('click', () => {
      const target = primaryWiki;
      this.state.tutorial.dismissTechToast();
      this.renderTechToast();
      this.openWikiForItem(target);
    });
  }

  private renderWikiContent(): void {
    const ctx = this.getWikiVisibilityContext();
    const counts = getWikiUnlockCounts(ctx);
    const filtered = searchVisibleWikiEntries(this.wikiSearch, 'ALL', ctx);
    const grouped = groupWikiEntriesByCategory(filtered);
    let selected = getWikiEntry(this.wikiSelectedId);
    if (!isWikiEntryUnlocked(selected, ctx)) {
      selected = filtered[0] ?? getWikiEntry('dirt');
      this.wikiSelectedId = selected.id;
    }
    this.state.tutorial.markWikiViewed(selected.id);
    const liveStats = selected.getLiveStats();

    const listHtml = WIKI_CATEGORIES.map((cat) => {
      const items = grouped[cat];
      if (!items || items.length === 0) return '';
      const collapsed = this.wikiCollapsedCategories.has(cat) && !this.wikiSearch.trim();
      return `
        <div style="margin-bottom:8px;">
          <button class="wiki-cat-hdr" data-cat="${cat}" style="width:100%;display:flex;justify-content:space-between;align-items:center;padding:5px 8px;background:rgba(30,41,59,0.8);border:1px solid rgba(148,163,184,0.2);border-radius:6px;color:#93c5fd;font-size:11px;font-weight:700;cursor:pointer;">
            <span>${cat} (${items.length})</span>
            <span>${collapsed ? '▸' : '▾'}</span>
          </button>
          ${
            collapsed
              ? ''
              : `<div style="display:flex;flex-direction:column;gap:2px;margin-top:4px;padding-left:4px;">
                  ${items
                    .map((e) => {
                      const isNew = this.state.tutorial.isWikiNew(e.id);
                      return `
                    <button class="wiki-item-btn" data-id="${e.id}" style="text-align:left;padding:5px 8px;border-radius:5px;border:1px solid ${e.id === selected.id ? '#38bdf8' : 'transparent'};background:${e.id === selected.id ? 'rgba(56,189,248,0.18)' : 'transparent'};color:${e.id === selected.id ? '#f8fafc' : '#cbd5e1'};font-size:12px;cursor:pointer;display:flex;align-items:center;gap:6px;">
                      <span>${e.icon}</span>
                      <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap;flex:1;">${e.name}</span>
                      ${isNew ? '<span style="font-size:9px;font-weight:800;padding:1px 5px;border-radius:4px;background:#fbbf24;color:#0f172a;">NEW</span>' : ''}
                    </button>
                  `;
                    })
                    .join('')}
                </div>`
          }
        </div>
      `;
    }).join('');

    const statsHtml = liveStats
      .map(
        (s) => `
        <div style="background:rgba(15,23,42,0.75);border:1px solid rgba(148,163,184,0.2);border-radius:6px;padding:6px 8px;">
          <div style="font-size:10px;color:#94a3b8;text-transform:uppercase;">${s.label}</div>
          <div style="font-size:12px;color:#f8fafc;font-weight:700;margin-top:2px;">${s.value}</div>
        </div>
      `
      )
      .join('');

    const visibleRelated = selected.relatedIds
      .map((rid) => getWikiEntry(rid))
      .filter((rel) => isWikiEntryUnlocked(rel, ctx));

    const relatedHtml =
      visibleRelated.length > 0
        ? `<div style="margin-top:12px;">
            <div style="font-size:11px;font-weight:700;color:#94a3b8;margin-bottom:6px;text-transform:uppercase;">Related Items</div>
            <div style="display:flex;flex-wrap:wrap;gap:6px;">
              ${visibleRelated
                .map((rel) => `<button class="btn wiki-related-btn" data-id="${rel.id}" style="font-size:11px;padding:4px 8px;">${rel.icon} ${rel.name}</button>`)
                .join('')}
            </div>
          </div>`
        : '';

    this.modalContainer.innerHTML = `
      <div class="modal-card" style="max-width:860px;width:92vw;max-height:84vh;display:flex;flex-direction:column;">
        <div class="modal-header">
          <h2>In-Game Encyclopedia <span style="font-size:12px;color:#94a3b8;font-weight:400;margin-left:8px;">(${counts.unlocked} / ${counts.total} entries unlocked)</span></h2>
          <button class="btn" id="modal-close">Close (H / Esc)</button>
        </div>
        <div style="display:grid;grid-template-columns:250px 1fr;gap:14px;min-height:420px;max-height:68vh;">
          <div style="display:flex;flex-direction:column;gap:8px;overflow:hidden;border-right:1px solid rgba(148,163,184,0.2);padding-right:10px;">
            <input id="wiki-search" type="text" value="${this.wikiSearch.replace(/"/g, '&quot;')}" placeholder="Search insulation, steam, U-value..." style="width:100%;padding:7px 9px;border-radius:6px;border:1px solid rgba(148,163,184,0.3);background:rgba(15,23,42,0.85);color:#f8fafc;font-size:12px;box-sizing:border-box;" />
            <div style="overflow-y:auto;flex:1;padding-right:2px;">
              ${listHtml || '<div style="font-size:12px;color:#94a3b8;padding:8px;">No matching entries.</div>'}
            </div>
          </div>
          <div style="overflow-y:auto;padding-right:6px;">
            <div style="display:flex;align-items:center;gap:10px;margin-bottom:8px;">
              <span style="font-size:26px;">${selected.icon}</span>
              <div>
                <div style="font-size:18px;font-weight:700;color:#f8fafc;">${selected.name}</div>
                <span style="font-size:11px;padding:2px 8px;border-radius:999px;background:rgba(56,189,248,0.18);color:#38bdf8;border:1px solid rgba(56,189,248,0.35);">${selected.category}</span>
              </div>
            </div>
            <p style="font-size:13px;color:#e2e8f0;line-height:1.45;margin:8px 0 12px 0;">${selected.summary}</p>
            <div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(145px,1fr));gap:8px;margin-bottom:14px;">
              ${statsHtml}
            </div>
            <div style="margin-bottom:10px;">
              <div style="font-size:11px;font-weight:700;color:#93c5fd;margin-bottom:4px;text-transform:uppercase;">How to Use</div>
              <ul style="margin:0;padding-left:18px;font-size:12px;color:#cbd5e1;line-height:1.45;">
                ${selected.howToUse.map((x) => `<li>${x}</li>`).join('')}
              </ul>
            </div>
            <div style="margin-bottom:10px;">
              <div style="font-size:11px;font-weight:700;color:#34d399;margin-bottom:4px;text-transform:uppercase;">Physics Interactions</div>
              <ul style="margin:0;padding-left:18px;font-size:12px;color:#cbd5e1;line-height:1.45;">
                ${selected.interactions.map((x) => `<li>${x}</li>`).join('')}
              </ul>
            </div>
            ${
              selected.warnings.length > 0
                ? `<div style="margin-bottom:10px;padding:8px 10px;border-radius:6px;background:rgba(239,68,68,0.12);border:1px solid rgba(239,68,68,0.3);">
                    <div style="font-size:11px;font-weight:700;color:#fca5a5;margin-bottom:4px;text-transform:uppercase;">Warnings</div>
                    <ul style="margin:0;padding-left:18px;font-size:12px;color:#fecaca;line-height:1.45;">
                      ${selected.warnings.map((x) => `<li>${x}</li>`).join('')}
                    </ul>
                  </div>`
                : ''
            }
            ${relatedHtml}
          </div>
        </div>
      </div>
    `;

    this.modalContainer.querySelector('#modal-close')!.addEventListener('click', () => this.closeModals());
    const searchInput = this.modalContainer.querySelector('#wiki-search') as HTMLInputElement;
    searchInput.addEventListener('input', () => {
      this.wikiSearch = searchInput.value;
      const caret = searchInput.selectionStart ?? this.wikiSearch.length;
      this.renderWikiContent();
      const nextInput = this.modalContainer.querySelector('#wiki-search') as HTMLInputElement | null;
      if (nextInput) {
        nextInput.focus();
        nextInput.setSelectionRange(caret, caret);
      }
    });

    this.modalContainer.querySelectorAll('.wiki-cat-hdr').forEach((btn) => {
      btn.addEventListener('click', () => {
        const cat = (btn as HTMLElement).dataset.cat as WikiCategory;
        if (this.wikiCollapsedCategories.has(cat)) {
          this.wikiCollapsedCategories.delete(cat);
        } else {
          this.wikiCollapsedCategories.add(cat);
        }
        this.renderWikiContent();
      });
    });

    this.modalContainer.querySelectorAll('.wiki-item-btn, .wiki-related-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = (btn as HTMLElement).dataset.id;
        if (id) {
          this.wikiSelectedId = getWikiEntry(id).id;
          this.renderWikiContent();
        }
      });
    });
  }

  private renderModal(): void {
    if (!this.researchOpen && !this.settingsOpen && !this.wikiOpen && !this.goldShopOpen && !this.energyGraphModal.expanded) {
      this.modalContainer.style.display = 'none';
      this.modalContainer.innerHTML = '';
      return;
    }

    this.modalContainer.style.display = 'flex';
    this.modalContainer.className = 'modal-backdrop hud-interactive';

    if (this.goldShopOpen) {
      const god = this.state.economy.godMode;
      const totalGold = sanitizeGold(this.engine.getTotalBasinGold());
      const gs = this.state.goldShop;
      const cards = GOLD_UPGRADE_DEFS.map((def) => {
        const lvl = gs.getLevel(def.id);
        const maxed = lvl >= def.maxLevel;
        const cost = gs.getNextCostGold(def.id);
        const canBuy = !maxed && (god || totalGold >= cost);
        const curStat = def.formatStat(lvl);
        const nextStat = maxed ? 'MAX' : def.formatStat(lvl + 1);
        return `
          <div class="research-item ${lvl > 0 ? 'unlocked' : ''}">
            <div class="research-info">
              <h4>${def.icon} ${def.name} (Lv ${lvl}/${def.maxLevel})</h4>
              <p>${def.description} &bull; <b>${curStat}</b>${maxed ? '' : ` &rarr; <span style="color:#fbbf24;">${nextStat}</span>`}</p>
            </div>
            ${
              maxed
                ? `<span style="color:#4ade80;font-weight:700;font-size:12px;">MAX</span>`
                : `<button class="btn ${canBuy ? 'btn-primary' : ''}" data-gold-buy="${def.id}" ${canBuy ? '' : 'disabled'}>${god ? 'Free' : `🪙 ${cost}`}</button>`
            }
          </div>
        `;
      }).join('');

      this.modalContainer.innerHTML = `
        <div class="modal-card" style="max-width:540px;">
          <div class="modal-header">
            <h2>🏪 Gold Shop — Player Upgrades</h2>
            <button class="btn" id="modal-close">✕</button>
          </div>
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;padding:8px 10px;border-radius:8px;background:rgba(251,191,36,0.1);border:1px solid rgba(251,191,36,0.3);">
            <span style="font-size:12px;color:#fef3c7;">Physical Basin Gold Available:</span>
            <span style="font-size:15px;font-weight:800;color:#fbbf24;">🪙 ${god ? '∞' : Math.floor(totalGold)}</span>
          </div>
          <div style="display:flex;flex-direction:column;gap:8px;max-height:55vh;overflow-y:auto;">
            ${cards}
          </div>
          <p style="margin-top:10px;font-size:11px;color:#94a3b8;">Wash Dirt with Water over a Gold Collection Basin to collect Gold Dust.</p>
        </div>
      `;

      this.modalContainer.querySelector('#modal-close')!.addEventListener('click', () => this.closeModals());
      this.modalContainer.onclick = (e) => {
        if (e.target === this.modalContainer) this.closeModals();
      };
      this.modalContainer.querySelectorAll<HTMLButtonElement>('[data-gold-buy]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = btn.dataset.goldBuy as GoldUpgradeId | undefined;
          if (!id) return;
          if (god) {
            const def = GOLD_UPGRADE_DEFS.find((d) => d.id === id);
            if (def && gs.getLevel(id) < def.maxLevel) {
              gs.levels[id] = gs.getLevel(id) + 1;
              this.sfx.playUnlock();
            }
          } else {
            const basins = this.engine.machines.filter((m) => m.type === MachineType.GOLD_BASIN);
            if (gs.purchase(id, basins)) {
              this.sfx.playUnlock();
            }
          }
          this.syncTopBar();
          this.renderModal();
        });
      });
      return;
    }

    if (this.energyGraphModal.expanded) {
      const stats = this.energyGraph.getStats();
      const nextRpW = this.state.researchSystem.powerThresholdForPoint();
      const stored = this.state.storageRegistry.getSummary();
      const rateSign = stored.netChargeRateW >= 0 ? '+' : '-';
      const paintedCount = this.state.storageZone.getPaintedCount();
      const paintingActive = this.state.activeTool === 'STORAGE_ZONE_BRUSH';
      this.modalContainer.innerHTML = `
        <div class="modal-card energy-graph-modal">
          <div class="modal-header">
            <h2>⚡ Energy Production & Stored Reserves</h2>
            <button class="btn" id="modal-close">Close (Esc)</button>
          </div>
          <div class="energy-graph-stats">
            <div class="energy-graph-stat">Current Output<b>${formatWattsLabel(stats.currentW)}</b></div>
            <div class="energy-graph-stat">60s Peak<b>${formatWattsLabel(stats.peakW)}</b></div>
            <div class="energy-graph-stat">60s Average<b>${formatWattsLabel(stats.avgW)}</b></div>
            <div class="energy-graph-stat">Next RP Threshold<b>${formatWattsLabel(nextRpW)}</b></div>
          </div>
          <canvas id="energy-graph-expanded-canvas" width="640" height="230" style="width:100%;height:auto;border-radius:8px;border:1px solid rgba(148,163,184,0.2);"></canvas>
          <div class="stored-energy-breakdown" id="stored-energy-breakdown">
            <div class="energy-graph-stat">Total Stored<b>${formatStoredEnergy(stored.totalJ)}</b></div>
            <div class="energy-graph-stat">Thermal<b>${formatStoredEnergy(stored.thermalJ)}</b></div>
            <div class="energy-graph-stat">Pressure<b>${formatStoredEnergy(stored.pressureJ)}</b></div>
            <div class="energy-graph-stat">Electric / Mech<b>${formatStoredEnergy(stored.electricMechanicalJ)}</b></div>
          </div>
          <div style="margin-top:8px;display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
            <span style="font-size:11px;color:#94a3b8;">Paint a Storage Zone (${paintedCount} tiles) to track custom chambers — ambient water is ignored.</span>
            <div style="display:flex;gap:6px;">
              <button class="btn ${paintingActive ? 'btn-accent' : 'btn-primary'}" id="btn-paint-storage-zone" style="font-size:11px;padding:4px 10px;">🖌 ${paintingActive ? 'Painting Active' : 'Paint Storage Zone'}</button>
              <button class="btn" id="btn-clear-storage-zone" style="font-size:11px;padding:4px 10px;" ${paintedCount > 0 ? '' : 'disabled'}>Clear Zones</button>
            </div>
          </div>
          <div style="margin-top:6px;font-size:11px;color:#94a3b8;text-align:right;">Net Charge/Discharge Rate: <b style="color:#f8fafc;">${rateSign}${formatWattsLabel(Math.abs(stored.netChargeRateW))}</b></div>
        </div>
      `;
      const expCanvas = this.modalContainer.querySelector('#energy-graph-expanded-canvas') as HTMLCanvasElement;
      this.drawEnergyGraphCanvas(expCanvas, true);
      this.modalContainer.querySelector('#btn-paint-storage-zone')!.addEventListener('click', () => {
        this.state.activeTool = 'STORAGE_ZONE_BRUSH';
        this.closeModals();
        this.renderHotbar();
      });
      this.modalContainer.querySelector('#btn-clear-storage-zone')!.addEventListener('click', () => {
        this.state.storageZone.clear();
        this.state.storageRegistry.setWorldThermalStorage(0, 0);
        this.state.storageRegistry.setWorldPressureStorage(0, 0);
        this.updateStoredEnergyHud();
        this.renderModal();
      });
      this.modalContainer.querySelector('#modal-close')!.addEventListener('click', () => this.closeModals());
      this.modalContainer.onclick = (e) => {
        if (e.target === this.modalContainer) {
          this.closeModals();
        }
      };
      return;
    }

    if (this.wikiOpen) {
      this.renderWikiContent();
      return;
    }

    if (this.researchOpen) {
      const rs = this.state.researchSystem;
      const availKJ = (this.state.powerGrid.getAvailableEnergyJ() / 1000).toFixed(1);
      const nextCostJ = rs.costForPoint();
      const nextCostKJ = (nextCostJ / 1000).toFixed(1);
      const curWatts = Math.round(this.engine.air.gridSupplyW);
      const nextThresholdW = rs.powerThresholdForPoint();
      const canBuyRP = this.state.powerGrid.getAvailableEnergyJ() >= nextCostJ;
      const god = this.state.economy.godMode;

      const exo = this.state.energyUpgrades;
      const availJ = this.state.powerGrid.getAvailableEnergyJ();
      const exoCards = ENERGY_UPGRADE_DEFS.map((def) => {
        const lvl = exo.getLevel(def.id);
        const maxed = lvl >= def.maxLevel;
        const nextCostJ = exo.getNextCostJ(def.id);
        const prereqsMet = exo.hasMetPrerequisites(def.id);
        const canBuy = !maxed && (god || exo.canPurchase(def.id, this.state.powerGrid));
        const curStat = def.formatStat(lvl);
        const nextStat = maxed ? 'MAX' : def.formatStat(lvl + 1);
        const preNames = def.prerequisites
          .map((pid) => ENERGY_UPGRADE_DEFS.find((d) => d.id === pid)?.name ?? pid)
          .join(', ');
        return `
          <div class="research-item ${lvl > 0 ? 'unlocked' : ''}">
            <div class="research-info">
              <h4>${def.icon} ${def.name} (Lv ${lvl}/${def.maxLevel})</h4>
              <p>${def.description} &bull; <b>${curStat}</b>${maxed ? '' : ` &rarr; <span style="color:#38bdf8;">${nextStat}</span>`}</p>
              ${!prereqsMet ? `<p style="color:#f87171;">Requires: ${preNames}</p>` : ''}
            </div>
            ${
              maxed
                ? `<span style="color:#4ade80;font-weight:700;font-size:12px;">MAX</span>`
                : `<button class="btn ${canBuy ? 'btn-primary' : ''}" data-exo-buy="${def.id}" ${canBuy ? '' : 'disabled'}>${god ? 'Free' : `${((nextCostJ ?? 0) / 1000).toFixed(1)} kJ`}</button>`
            }
          </div>
        `;
      }).join('');

      this.modalContainer.innerHTML = `
        <div class="modal-card" style="max-height:85vh;overflow-y:auto;">
          <div class="modal-header">
            <h2>Research &amp; Exo-Upgrades <span style="color:#facc15;font-size:14px;margin-left:8px;">(${god ? '∞' : this.state.gold} Gold)</span></h2>
            <div style="display:flex;gap:6px;align-items:center;">
              <button class="btn ${this.researchTab === 'tech' ? 'btn-primary' : ''}" id="tab-res-tech">Tech Tree (${rs.researchPoints} RP)</button>
              <button class="btn ${this.researchTab === 'exo' ? 'btn-primary' : ''}" id="tab-res-exo">Exo-Upgrades (${(availJ / 1000).toFixed(1)} kJ)</button>
              <button class="btn" id="modal-close">Close</button>
            </div>
          </div>

          <div style="display:${this.researchTab === 'exo' ? 'block' : 'none'};margin-bottom:14px;">
            <div style="background:rgba(15,23,42,0.7);border:1px solid #334155;border-radius:8px;padding:10px 12px;margin-bottom:12px;display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;">
              <div>
                <div style="font-weight:700;color:#fbbf24;">Augments &amp; Exo-Systems (Energy-Purchased)</div>
                <div style="font-size:12px;color:#94a3b8;">Spend accumulated electrical energy directly &bull; Reach: <b>${exo.getReachTiles()} tiles</b> &bull; Flight: <b>${exo.getFlightDurationS().toFixed(1)} s</b> &bull; Available: <b>${(availJ / 1000).toFixed(1)} kJ</b></div>
              </div>
            </div>
            <div class="research-grid">${exoCards}</div>
          </div>

          <div style="display:${this.researchTab === 'tech' ? 'block' : 'none'};">
          <div style="background:rgba(15,23,42,0.7);border:1px solid #334155;border-radius:8px;padding:10px 12px;margin-bottom:12px;display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;">
            <div>
              <div style="font-weight:700;color:#38bdf8;">Tier 1 Energy Research (${rs.researchPoints} RP)</div>
              <div style="font-size:12px;color:#94a3b8;">Auto RP Power: <b>${curWatts} W</b> / <b>${nextThresholdW} W</b> (scale ^${rs.researchCostExponent}) &bull; Grid Energy: <b>${availKJ} kJ</b> (Next: ${nextCostKJ} kJ)</div>
            </div>
            <button class="btn ${canBuyRP ? 'btn-primary' : ''}" id="btn-buy-rp" ${canBuyRP ? '' : 'disabled'}>Convert Energy &rarr; +1 RP</button>
          </div>

          <div class="research-tree-wrap" style="margin-bottom:14px;">
            ${(() => {
              // Position nodes in a directed tree layout (col, row)
              const pos: Record<string, { x: number; y: number }> = {
                wood_combustion: { x: 20, y: 112 },
                concrete_batching: { x: 235, y: 12 },
                waterwheel_power: { x: 235, y: 112 },
                housing_trade: { x: 235, y: 212 },
                thermal_insulation: { x: 450, y: 12 },
                pressurized_steam: { x: 665, y: 12 },
              };
              const nodeW = 185;
              const nodeH = 92;
              const edges: string[] = [];
              for (const n of TIER1_RESEARCH_NODES) {
                const to = pos[n.id];
                if (!to) continue;
                for (const pid of n.prerequisites) {
                  const from = pos[pid];
                  if (!from) continue;
                  const x1 = from.x + nodeW;
                  const y1 = from.y + nodeH / 2;
                  const x2 = to.x;
                  const y2 = to.y + nodeH / 2;
                  const active = god || rs.isUnlocked(pid);
                  const stroke = active ? '#38bdf8' : '#475569';
                  const midX = (x1 + x2) / 2;
                  edges.push(
                    `<path d="M ${x1} ${y1} C ${midX} ${y1}, ${midX} ${y2}, ${x2} ${y2}" fill="none" stroke="${stroke}" stroke-width="2.2" marker-end="url(#rt-arrow-${active ? 'on' : 'off'})" />`
                  );
                }
              }
              const cards = TIER1_RESEARCH_NODES.map((n) => {
                const p = pos[n.id] ?? { x: 20, y: 20 };
                const unlocked = god || rs.isUnlocked(n.id);
                const unmet = rs.getUnmetPrerequisites(n.id);
                const prereqsMet = unmet.length === 0;
                const canUnlock = !unlocked && rs.canUnlockNode(n.id);
                const unmetNames = unmet
                  .map((uid) => TIER1_RESEARCH_NODES.find((x) => x.id === uid)?.name ?? uid)
                  .join(', ');
                return `
                  <div class="research-tree-node ${unlocked ? 'unlocked' : prereqsMet ? 'available' : 'locked'}" style="left:${p.x}px;top:${p.y}px;width:${nodeW}px;min-height:${nodeH}px;">
                    <div class="research-tree-title">${n.name}</div>
                    <div class="research-tree-desc">${n.description}</div>
                    <div class="research-tree-footer">
                      ${
                        unlocked
                          ? `<span style="color:#4ade80;font-weight:700;font-size:11px;">UNLOCKED</span>`
                          : !prereqsMet
                            ? `<span style="color:#f87171;font-size:10px;font-weight:600;">Requires: ${unmetNames}</span>`
                            : `<button class="btn ${canUnlock ? 'btn-primary' : ''}" style="padding:3px 8px;font-size:11px;" data-t1-unlock="${n.id}" ${canUnlock ? '' : 'disabled'}>Unlock (${n.pointCost} RP)</button>`
                      }
                    </div>
                  </div>
                `;
              }).join('');
              return `
                <div class="research-tree-canvas">
                  <svg class="research-tree-svg" viewBox="0 0 870 315" width="870" height="315">
                    <defs>
                      <marker id="rt-arrow-on" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
                        <path d="M0,0 L8,4 L0,8 Z" fill="#38bdf8" />
                      </marker>
                      <marker id="rt-arrow-off" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
                        <path d="M0,0 L8,4 L0,8 Z" fill="#475569" />
                      </marker>
                    </defs>
                    ${edges.join('')}
                  </svg>
                  ${cards}
                </div>
              `;
            })()}
          </div>

          <div style="font-weight:700;color:#fbbf24;margin:10px 0 6px;">Concrete Batching &amp; Crafting</div>
          <div class="research-grid" style="margin-bottom:14px;">
            ${CRAFTING_RECIPES.map((rec) => {
              const check = canCraftRecipe(rec.id, this.state.bag, rs, 1, god);
              const ingLabel = rec.ingredients.map((i) => `${i.amount} ${i.itemId}`).join(' + ');
              return `
                <div class="research-item">
                  <div class="research-info">
                    <h4>${rec.outputIcon} ${rec.name} (&rarr; ${rec.outputAmount}x ${rec.outputName})</h4>
                    <p>Cost: ${ingLabel}${check.reason ? ` &bull; <span style="color:#f87171;">${check.reason}</span>` : ''}</p>
                  </div>
                  <button class="btn ${check.canCraft ? 'btn-primary' : ''}" data-craft="${rec.id}" ${check.canCraft ? '' : 'disabled'}>Craft</button>
                </div>
              `;
            }).join('')}
          </div>

          <div style="font-weight:700;color:#34d399;margin:10px 0 6px;">Starter NPC Merchants (Housing &amp; Trade)</div>
          <div class="research-grid" style="margin-bottom:14px;">
            ${this.state.housingManager.npcs
              .map((npc) => {
                const housed = Boolean(npc.houseId) || god || rs.isUnlocked('housing_trade');
                return `
                  <div class="research-item ${npc.houseId ? 'unlocked' : ''}">
                    <div class="research-info">
                      <h4>${npc.icon} ${npc.name} (${npc.role})</h4>
                      <p>${npc.houseId ? `Housed (${npc.houseId})` : housed ? 'Ready to trade' : 'Requires Housing & Trade research'}</p>
                      <div style="display:flex;gap:4px;flex-wrap:wrap;margin-top:6px;">
                        ${npc.forSale
                          .slice(0, 3)
                          .map(
                            (o) =>
                              `<button class="btn" style="font-size:11px;padding:3px 6px;" data-npc-buy="${npc.id}:${o.itemId}" ${
                                housed && (god || this.state.gold >= o.priceGold) ? '' : 'disabled'
                              }>Buy ${o.name} (${o.priceGold}g)</button>`
                          )
                          .join('')}
                      </div>
                    </div>
                  </div>
                `;
              })
              .join('')}
          </div>

          <div style="font-weight:700;color:#fb7185;margin:10px 0 6px;">Explosive Bullet Launcher Upgrades</div>
          <div class="research-grid" style="margin-bottom:14px;">
            ${(() => {
              const el = this.state.explosiveLauncher;
              const nextDmgCost = el.getNextDamageCost();
              const nextAreaCost = el.getNextAreaCost();
              const curDmg = el.getDamage();
              const curArea = el.getAreaSize();
              const canDmg = nextDmgCost !== null && (god || this.state.gold >= nextDmgCost);
              const canArea = nextAreaCost !== null && (god || this.state.gold >= nextAreaCost);
              return `
                <div class="research-item">
                  <div class="research-info">
                    <h4>💥 Blast Damage (Lv ${el.state.damageLevel}: ${curDmg} HP/hit)</h4>
                    <p>Increases tile damage per detonation (1 &rarr; 2 &rarr; 3 &rarr; 5 &rarr; 10 HP).</p>
                  </div>
                  ${
                    nextDmgCost === null
                      ? `<span style="color:#4ade80;font-weight:700;font-size:12px;">MAX</span>`
                      : `<button class="btn ${canDmg ? 'btn-primary' : ''}" id="btn-upg-blast-dmg" ${canDmg ? '' : 'disabled'}>${god ? 'Free' : `${nextDmgCost} Gold`}</button>`
                  }
                </div>
                <div class="research-item">
                  <div class="research-info">
                    <h4>📐 Blast Area (Lv ${el.state.areaLevel}: ${curArea}×${curArea} tiles)</h4>
                    <p>Expands explosion footprint (2×2 &rarr; 3×3 &rarr; 4×4 &rarr; 5×5).</p>
                  </div>
                  ${
                    nextAreaCost === null
                      ? `<span style="color:#4ade80;font-weight:700;font-size:12px;">MAX</span>`
                      : `<button class="btn ${canArea ? 'btn-primary' : ''}" id="btn-upg-blast-area" ${canArea ? '' : 'disabled'}>${god ? 'Free' : `${nextAreaCost} Gold`}</button>`
                  }
                </div>
              `;
            })()}
          </div>

          <div style="font-weight:700;color:#cbd5e1;margin:10px 0 6px;">Factory Machinery Unlocks (Gold)</div>
          <div class="research-grid">
            ${this.state.research
              .map((r) => {
                const canAfford = god || this.state.gold >= r.cost;
                return `
                <div class="research-item ${r.unlocked ? 'unlocked' : ''}">
                  <div class="research-info">
                    <h4>${r.name}</h4>
                    <p>${r.description}</p>
                  </div>
                  ${
                    r.unlocked
                      ? `<span style="color:#4ade80;font-weight:700;font-size:12px;">UNLOCKED</span>`
                      : `<button class="btn ${canAfford ? 'btn-primary' : ''}" data-buy="${r.id}" ${canAfford ? '' : 'disabled'}>
                          ${r.cost} Gold
                        </button>`
                  }
                </div>
              `;
              })
              .join('')}
          </div>
          </div>
        </div>
      `;

      this.modalContainer.querySelector('#modal-close')!.addEventListener('click', () => this.closeModals());
      this.modalContainer.querySelector('#tab-res-tech')?.addEventListener('click', () => {
        this.researchTab = 'tech';
        this.renderModal();
      });
      this.modalContainer.querySelector('#tab-res-exo')?.addEventListener('click', () => {
        this.researchTab = 'exo';
        this.renderModal();
      });
      this.modalContainer.querySelectorAll('[data-exo-buy]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = (btn as HTMLElement).dataset.exoBuy as EnergyUpgradeId;
          const ok = this.state.economy.godMode
            ? (() => {
                this.state.powerGrid.surplusEnergyJ += 1_000_000;
                return this.state.energyUpgrades.purchase(id, this.state.powerGrid);
              })()
            : this.state.energyUpgrades.purchase(id, this.state.powerGrid);
          if (ok) {
            this.sfx.playUnlock();
            this.renderModal();
          }
        });
      });
      this.modalContainer.querySelector('#btn-buy-rp')?.addEventListener('click', () => {
        if (this.state.researchSystem.buyResearchPoint(this.state.powerGrid)) {
          this.sfx.playUnlock();
          this.renderModal();
        }
      });
      this.modalContainer.querySelectorAll('[data-t1-unlock]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = (btn as HTMLElement).dataset.t1Unlock!;
          if (this.state.researchSystem.unlockNode(id)) {
            this.state.tutorial.onTechUnlocked(id);
            this.sfx.playUnlock();
            this.renderTechToast();
            this.renderModal();
          }
        });
      });
      this.modalContainer.querySelectorAll('[data-craft]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = (btn as HTMLElement).dataset.craft!;
          const res = craftRecipe(id, this.state.bag, this.state.researchSystem, 1, this.state.economy.godMode);
          if (res.success) {
            this.sfx.playUnlock();
            this.renderInventory();
            this.renderHotbar();
            this.renderModal();
          }
        });
      });
      this.modalContainer.querySelectorAll('[data-npc-buy]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const [npcId, itemId] = (btn as HTMLElement).dataset.npcBuy!.split(':');
          const npc = this.state.housingManager.npcs.find((n) => n.id === npcId);
          const wasHoused = npc?.houseId;
          if (npc && !npc.houseId && (this.state.economy.godMode || this.state.researchSystem.isUnlocked('housing_trade'))) {
            npc.houseId = 'starter_trade';
          }
          const res = this.state.housingManager.buyFromMerchant(npcId, itemId, 1, this.state.gold, this.state.bag);
          if (npc && wasHoused === null && npc.houseId === 'starter_trade') npc.houseId = null;
          if (res.success) {
            this.state.gold = res.newGold;
            this.sfx.playUnlock();
            this.renderInventory();
            this.renderHotbar();
            this.syncTopBar();
            this.renderModal();
          }
        });
      });
      this.modalContainer.querySelector('#btn-upg-blast-dmg')?.addEventListener('click', () => {
        const res = this.state.explosiveLauncher.upgradeDamage(god ? 999999 : this.state.gold);
        if (res.upgraded) {
          if (!god) this.state.gold = res.newGold;
          this.sfx.playUnlock();
          this.syncTopBar();
          this.renderModal();
        }
      });
      this.modalContainer.querySelector('#btn-upg-blast-area')?.addEventListener('click', () => {
        const res = this.state.explosiveLauncher.upgradeArea(god ? 999999 : this.state.gold);
        if (res.upgraded) {
          if (!god) this.state.gold = res.newGold;
          this.sfx.playUnlock();
          this.syncTopBar();
          this.renderModal();
        }
      });
      this.modalContainer.querySelectorAll('[data-buy]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = (btn as HTMLElement).dataset.buy!;
          if (this.state.buyResearch(id)) {
            this.sfx.playUnlock();
            this.renderHotbar();
            this.syncTopBar();
            this.renderModal();
            this.callbacks.onStateChanged();
          }
        });
      });
    } else if (this.settingsOpen) {
      const s = this.state.settings;
      const slot = this.state.activeSaveSlot;
      const god = this.state.economy.godMode;
      const kb = this.state.keybinds;
      const listening = kb.getListeningAction();
      const invKey = kb.getKey('toggleInventory') || 'Tab';
      const resKey = kb.getKey('toggleResearch') || 'U';
      const wikiKey = kb.getKey('toggleWiki') || 'H';
      const pauseKey = kb.getKey('togglePause') || 'P';

      this.modalContainer.innerHTML = `
        <div class="modal-card" style="max-width:540px;max-height:85vh;overflow-y:auto;">
          <div class="modal-header">
            <h2>Game Menu (Esc)</h2>
            <button class="btn btn-primary" id="modal-close">Resume</button>
          </div>

          <div style="font-weight:700;color:#38bdf8;margin-bottom:6px;font-size:12px;">Tools, Overlays &amp; Panels</div>
          <div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:14px;">
            <button class="btn btn-god${god ? ' active' : ''}" id="esc-godmode">${god ? 'Godmode: ON' : 'Godmode'}</button>
            <button class="btn${this.state.activeTool === 'WATER_BRUSH' ? ' btn-accent' : ''}" id="esc-water-brush">Water Brush</button>
            <button class="btn${this.state.bag.inventoryOpen ? ' btn-accent' : ''}" id="esc-bag">Inventory (${invKey})</button>
            <button class="btn" id="esc-research">Research &amp; Craft (${resKey})</button>
            <button class="btn" id="esc-wiki">Wiki (${wikiKey})</button>
            <button class="btn${this.state.paused ? ' btn-accent' : ''}" id="esc-pause">${this.state.paused ? 'Resume Sim' : `Pause (${pauseKey})`}</button>
            <button class="btn" id="esc-speed">Speed: ${s.simSpeed}x</button>
            <button class="btn${this.state.showHint ? ' btn-accent' : ''}" id="esc-hint">Starter Blueprint (?)</button>
          </div>

          <div class="setting-row">
            <span>Active Save Slot</span>
            <div style="display:flex;gap:6px;">
              ${[1, 2, 3].map((n) => `<button class="btn ${slot === n ? 'btn-primary' : ''}" data-slot="${n}">Slot ${n}</button>`).join('')}
            </div>
          </div>
          <div class="setting-row">
            <span>Sound Volume (${Math.round(s.volume * 100)}%)</span>
            <div style="display:flex;align-items:center;gap:8px;">
              <input id="set-vol" type="range" min="0" max="1" step="0.05" value="${s.volume}" />
              <button class="btn" id="set-mute">${s.muted ? 'Unmute' : 'Mute'}</button>
            </div>
          </div>
          <div class="setting-row">
            <span>Gas Physics Mode</span>
            <button class="btn" id="set-physmode">${this.engine.air.physicsMode === 'arcade' ? 'Arcade (60 m/s)' : 'Realistic (310 m/s)'}</button>
          </div>
          <div class="setting-row">
            <span>Auto-Save (every 20s)</span>
            <button class="btn" id="set-autosave">${s.autoSave ? 'ON' : 'OFF'}</button>
          </div>
          <div class="setting-row">
            <span>UI Scale (${Math.round(s.uiScale * 100)}%)</span>
            <div style="display:flex;gap:4px;flex-wrap:wrap;justify-content:flex-end;">
              ${UI_SCALE_PRESETS.map((sc) => `<button class="btn ${Math.abs(s.uiScale - sc) < 0.01 ? 'btn-primary' : ''}" data-uiscale="${sc}">${Math.round(sc * 100)}%</button>`).join('')}
            </div>
          </div>
          <div class="setting-row">
            <span>Current Seed: <b>${this.state.seed}</b></span>
            <button class="btn" id="set-newseed">Quit to Title</button>
          </div>

          <div style="margin-top:14px;padding-top:12px;border-top:1px solid rgba(148,163,184,0.2);">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">
              <span style="font-weight:700;color:#38bdf8;font-size:12px;">Controls (Click to Rebind)</span>
              <button class="btn" id="btn-reset-controls" style="font-size:11px;padding:3px 8px;">Reset to Defaults</button>
            </div>
            <div id="controls-status" style="font-size:11px;color:#fde047;min-height:16px;margin-bottom:6px;">${this.controlsStatusMsg}</div>
            <div style="display:grid;grid-template-columns:1fr;gap:4px;max-height:185px;overflow-y:auto;padding-right:4px;" class="scrollable-pane">
              ${KEYBIND_ACTIONS.map((meta) => {
                const isThis = listening === meta.action;
                const keyText = isThis ? 'Press any key...' : kb.getKey(meta.action) || 'Unbound';
                return `
                  <div style="display:flex;justify-content:space-between;align-items:center;font-size:12px;padding:3px 6px;border-radius:6px;background:rgba(30,41,59,0.5);">
                    <span>${meta.label} <span style="color:#64748b;font-size:10px;">(${meta.category})</span></span>
                    <button class="btn${isThis ? ' btn-accent' : ''}" data-rebind-action="${meta.action}" style="min-width:110px;padding:3px 8px;font-size:11px;">${keyText}</button>
                  </div>
                `;
              }).join('')}
            </div>
          </div>
          <div style="display:flex;gap:8px;margin-top:14px;flex-wrap:wrap;">
            <button class="btn btn-primary" id="btn-save-now">Save Slot ${slot}</button>
            <button class="btn btn-accent" id="btn-load-now" ${this.state.hasLocalSave(slot) ? '' : 'disabled'}>Load Slot ${slot}</button>
            <button class="btn" id="btn-export-json">Export JSON</button>
            <button class="btn" id="btn-import-json">Import JSON</button>
            <input type="file" id="import-file-input" accept=".json" style="display:none" />
          </div>
          <div id="save-status" style="margin-top:10px;font-size:12px;color:#4ade80;"></div>
        </div>
      `;

      const statusEl = this.modalContainer.querySelector('#save-status')!;
      this.modalContainer.querySelector('#modal-close')!.addEventListener('click', () => this.closeModals());

      this.modalContainer.querySelector('#esc-godmode')!.addEventListener('click', () => {
        this.state.activateGodMode();
        this.sfx.playUnlock();
        this.renderHotbar();
        this.syncTopBar();
        this.renderModal();
      });
      this.modalContainer.querySelector('#esc-water-brush')!.addEventListener('click', () => {
        if (this.state.activeTool === 'WATER_BRUSH') {
          this.state.waterBrush.enabled = false;
          this.state.selectHotbarSlot(0);
        } else {
          this.state.activeTool = 'WATER_BRUSH';
          this.state.waterBrush.enabled = true;
        }
        this.renderHotbar();
        this.syncTopBar();
        this.renderModal();
      });
      this.modalContainer.querySelector('#esc-bag')!.addEventListener('click', () => {
        this.state.bag.toggleInventory();
        this.closeModals();
        this.renderInventory();
      });
      this.modalContainer.querySelector('#esc-research')!.addEventListener('click', () => this.toggleResearch());
      this.modalContainer.querySelector('#esc-wiki')!.addEventListener('click', () => {
        const activeItem = this.state.bag.getActiveHotbarItem();
        this.toggleWiki(activeItem?.itemId);
      });
      this.modalContainer.querySelector('#esc-pause')!.addEventListener('click', () => {
        this.state.paused = !this.state.paused;
        this.syncTopBar();
        this.renderModal();
      });
      this.modalContainer.querySelector('#esc-speed')!.addEventListener('click', () => {
        s.simSpeed = s.simSpeed === 1 ? 2 : 1;
        this.syncTopBar();
        this.renderModal();
      });
      this.modalContainer.querySelector('#esc-hint')!.addEventListener('click', () => {
        this.state.showHint = !this.state.showHint;
        this.syncTopBar();
        this.renderModal();
      });

      this.modalContainer.querySelectorAll('[data-rebind-action]').forEach((b) => {
        b.addEventListener('click', () => {
          const action = (b as HTMLElement).dataset.rebindAction as KeybindAction;
          this.state.keybinds.startListening(action);
          this.controlsStatusMsg = 'Press any key (Esc to cancel)...';
          this.renderModal();
        });
      });

      this.modalContainer.querySelector('#btn-reset-controls')!.addEventListener('click', () => {
        this.state.keybinds.resetToDefaults();
        this.controlsStatusMsg = 'Controls reset to defaults.';
        this.syncTopBar();
        this.renderModal();
      });

      this.modalContainer.querySelectorAll('[data-uiscale]').forEach((b) => {
        b.addEventListener('click', () => {
          const sc = Number((b as HTMLElement).dataset.uiscale);
          this.state.setUiScale(sc);
          this.applyUiScale();
          this.renderModal();
        });
      });

      this.modalContainer.querySelectorAll('[data-slot]').forEach((b) => {
        b.addEventListener('click', () => {
          this.state.activeSaveSlot = Number((b as HTMLElement).dataset.slot);
          this.renderModal();
        });
      });

      this.modalContainer.querySelector('#set-vol')!.addEventListener('input', (e) => {
        s.volume = Number((e.target as HTMLInputElement).value);
        this.sfx.setVolume(s.volume, s.muted);
      });
      this.modalContainer.querySelector('#set-mute')!.addEventListener('click', () => {
        s.muted = !s.muted;
        this.sfx.setVolume(s.volume, s.muted);
        this.renderModal();
      });
      this.modalContainer.querySelector('#set-physmode')!.addEventListener('click', () => {
        this.engine.air.physicsMode = this.engine.air.physicsMode === 'arcade' ? 'realistic' : 'arcade';
        this.renderModal();
      });
      this.modalContainer.querySelector('#set-autosave')!.addEventListener('click', () => {
        s.autoSave = !s.autoSave;
        this.renderModal();
      });
      this.modalContainer.querySelector('#set-newseed')!.addEventListener('click', () => {
        this.closeModals();
        this.state.started = false;
        this.renderTitleOverlay();
      });
      this.modalContainer.querySelector('#btn-save-now')!.addEventListener('click', () => {
        this.callbacks.onSaveNow(slot);
        statusEl.textContent = `Saved to Slot ${slot}!`;
      });
      this.modalContainer.querySelector('#btn-load-now')!.addEventListener('click', () => {
        this.callbacks.onLoadSlot(slot);
        statusEl.textContent = `Loaded Slot ${slot}!`;
      });
      this.modalContainer.querySelector('#btn-export-json')!.addEventListener('click', () => {
        const data = this.state.exportSave(this.engine);
        const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `sands-of-gold-seed-${this.state.seed}.json`;
        a.click();
        URL.revokeObjectURL(url);
        statusEl.textContent = 'Exported save JSON!';
      });

      const fileInput = this.modalContainer.querySelector('#import-file-input') as HTMLInputElement;
      this.modalContainer.querySelector('#btn-import-json')!.addEventListener('click', () => fileInput.click());
      fileInput.addEventListener('change', async () => {
        const file = fileInput.files?.[0];
        if (!file) return;
        try {
          const text = await file.text();
          const parsed = JSON.parse(text) as SaveDataV1;
          if (this.state.importSave(parsed, this.engine)) {
            this.renderHotbar();
            this.syncTopBar();
            this.callbacks.onStateChanged();
            statusEl.textContent = 'Save imported successfully!';
          } else {
            statusEl.textContent = 'Invalid save file format.';
          }
        } catch {
          statusEl.textContent = 'Failed to parse JSON save.';
        }
      });
    }
  }
}
