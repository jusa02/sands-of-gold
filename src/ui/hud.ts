import { SoundFX } from '../audio/sfx';
import { GameState, SaveDataV1, ToolId } from '../game/state';
import { parseSeed } from '../game/worldgen';
import { SandEngine } from '../simulation/engine';
import { MACHINE_DEFS, MachineType } from '../simulation/machines';
import { MATERIALS, Material } from '../simulation/materials';

interface HotbarDef {
  id: ToolId;
  key: string;
  label: string;
  color: string;
  directional?: boolean;
}

const HOTBAR_TOOLS: HotbarDef[] = [
  { id: 'SHOVEL', key: '1', label: 'Shovel', color: '#eab308' },
  { id: 'SHAKER', key: '2', label: 'Shaker', color: '#d97706', directional: true },
  { id: 'COLLECTOR', key: '3', label: 'Collector', color: '#facc15' },
  { id: 'CONVEYOR', key: '4', label: 'Conveyor', color: '#38bdf8', directional: true },
  { id: 'LAUNCHER', key: '5', label: 'Launcher', color: '#fb923c', directional: true },
  { id: 'FILTER', key: '6', label: 'Filter', color: '#60a5fa' },
  { id: 'PUMP', key: '7', label: 'Pump', color: '#22d3ee' },
  { id: 'PIPE', key: '8', label: 'Pipe', color: '#0e7490' },
  { id: 'LIQUID_VENT', key: '9', label: 'Vent', color: '#38bdf8' },
  { id: 'BURNER', key: '0', label: 'Burner', color: '#f97316' },
  { id: 'KINETIC_PRESS', key: '-', label: 'Press', color: '#c084fc' },
  { id: 'WATER_SOURCE', key: '=', label: 'Spring', color: '#3b82f6' },
  { id: 'DEMOLISH', key: 'X', label: 'Demolish', color: '#ef4444' },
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
  onSaveNow: () => void;
  onStateChanged: () => void;
}

export class GameHUD {
  private root: HTMLElement;
  private state: GameState;
  private engine: SandEngine;
  private sfx: SoundFX;
  private callbacks: HudCallbacks;

  private researchOpen = false;
  private settingsOpen = false;

  // Cached DOM refs for fast per-frame updates
  private goldEl!: HTMLElement;
  private scoopTextEl!: HTMLElement;
  private scoopFillEl!: HTMLElement;
  private pauseBtn!: HTMLButtonElement;
  private speedBtn!: HTMLButtonElement;
  private inspectorTitleEl!: HTMLElement;
  private inspectorSubEl!: HTMLElement;
  private hintBoxEl!: HTMLElement;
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
  }

  private buildDom(): void {
    this.root.innerHTML = '';

    // Top bar
    const topBar = document.createElement('div');
    topBar.className = 'top-bar';

    const leftGroup = document.createElement('div');
    leftGroup.className = 'pill-group hud-interactive';
    leftGroup.innerHTML = `
      <div class="gold-readout" title="Collected Gold">
        <span class="gold-dot"></span>
        <span id="hud-gold">0</span>
        <span style="font-size:11px;color:#cbd5e1;font-weight:500;">GOLD</span>
      </div>
      <div style="width:1px;height:18px;background:rgba(148,163,184,0.2)"></div>
      <div class="scoop-bar-wrap" title="Shovel Buffer (Left-drag to dig, Right-drag to dump)">
        <span>Scoop</span>
        <div class="scoop-bar"><div class="scoop-bar-fill" id="hud-scoop-fill" style="width:0%"></div></div>
        <span id="hud-scoop-text">0/160</span>
      </div>
    `;

    const rightGroup = document.createElement('div');
    rightGroup.className = 'pill-group hud-interactive';
    rightGroup.innerHTML = `
      <button class="btn" id="btn-pause" title="P">Pause</button>
      <button class="btn" id="btn-speed">1x</button>
      <button class="btn btn-primary" id="btn-research" title="U">Research (U)</button>
      <button class="btn" id="btn-settings" title="Settings & Save">Save / Settings</button>
      <button class="btn" id="btn-hint" title="Toggle Starter Blueprint">?</button>
    `;

    topBar.appendChild(leftGroup);
    topBar.appendChild(rightGroup);

    // Top-right Minimap
    const minimapBox = document.createElement('div');
    minimapBox.className = 'minimap-box hud-interactive';
    minimapBox.innerHTML = `
      <canvas id="minimap-canvas" class="minimap-canvas" width="200" height="112" title="Click/drag to peek around the map"></canvas>
      <div class="minimap-label">
        <span>MAP (2400×1344)</span>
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
        2. <b>Dig Sand</b> (L-drag) &amp; <b>Drop in Water</b> (R-drag) &rarr; <b>2x Wet Sand</b>.<br/>
        3. Place a <b>Shaker</b> (2) on a shelf &amp; <b>Collector</b> (3) underneath for <b>Gold</b>!
      </p>
    `;

    midLayer.appendChild(inspector);
    midLayer.appendChild(hintBox);

    // Bottom wrap: filter bar + hotbar + controls legend
    const bottomWrap = document.createElement('div');
    bottomWrap.className = 'bottom-wrap';

    const filterBar = document.createElement('div');
    filterBar.className = 'filter-bar hud-interactive';
    filterBar.style.display = 'none';

    const hotbar = document.createElement('div');
    hotbar.className = 'hotbar hud-interactive';

    const legend = document.createElement('div');
    legend.className = 'controls-mini';
    legend.textContent =
      'A/D: Move • W/Space: Jump & Jetpack • L-Click: Dig/Place • R-Click: Dump/Demolish • R: Flip • Scroll: Zoom • P: Pause • U: Research';

    bottomWrap.appendChild(filterBar);
    bottomWrap.appendChild(hotbar);
    bottomWrap.appendChild(legend);

    // Modal & Title containers
    const modalContainer = document.createElement('div');
    modalContainer.style.display = 'none';

    const titleOverlay = document.createElement('div');
    titleOverlay.className = 'modal-backdrop hud-interactive';

    this.root.appendChild(topBar);
    this.root.appendChild(minimapBox);
    this.root.appendChild(midLayer);
    this.root.appendChild(bottomWrap);
    this.root.appendChild(modalContainer);
    this.root.appendChild(titleOverlay);

    // Cache refs
    this.minimapCanvas = minimapBox.querySelector('#minimap-canvas')!;
    this.minimapCoordsEl = minimapBox.querySelector('#minimap-coords')!;
    this.goldEl = topBar.querySelector('#hud-gold')!;
    this.scoopTextEl = topBar.querySelector('#hud-scoop-text')!;
    this.scoopFillEl = topBar.querySelector('#hud-scoop-fill')!;
    this.pauseBtn = topBar.querySelector('#btn-pause')!;
    this.speedBtn = topBar.querySelector('#btn-speed')!;
    this.inspectorTitleEl = inspector.querySelector('#hud-insp-title')!;
    this.inspectorSubEl = inspector.querySelector('#hud-insp-sub')!;
    this.hintBoxEl = hintBox;
    this.hotbarEl = hotbar;
    this.filterBarEl = filterBar;
    this.modalContainer = modalContainer;
    this.titleOverlay = titleOverlay;

    // Bind top bar events
    this.pauseBtn.onclick = () => {
      this.state.paused = !this.state.paused;
      this.syncTopBar();
    };
    this.speedBtn.onclick = () => {
      this.state.settings.simSpeed = this.state.settings.simSpeed === 1 ? 2 : 1;
      this.syncTopBar();
    };
    topBar.querySelector('#btn-research')!.addEventListener('click', () => this.toggleResearch());
    topBar.querySelector('#btn-settings')!.addEventListener('click', () => this.toggleSettings());
    topBar.querySelector('#btn-hint')!.addEventListener('click', () => {
      this.state.showHint = !this.state.showHint;
      this.hintBoxEl.style.display = this.state.showHint ? 'block' : 'none';
    });
    hintBox.querySelector('#btn-close-hint')!.addEventListener('click', () => {
      this.state.showHint = false;
      this.hintBoxEl.style.display = 'none';
    });

    this.renderFilterBar();
    this.renderHotbar();
    this.renderTitleOverlay();
  }

  renderTitleOverlay(): void {
    if (this.state.started) {
      this.titleOverlay.style.display = 'none';
      return;
    }
    this.titleOverlay.style.display = 'flex';
    const hasSave = this.state.hasLocalSave();
    this.titleOverlay.innerHTML = `
      <div class="modal-card" style="max-width:480px;">
        <div class="title-hero">
          <h1>SANDS OF GOLD</h1>
          <p>Falling-Sand Factory Automation • Dig, Wash, Shake &amp; Automate</p>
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
          <div><span class="kbd">R-Click</span> Dump / Demolish</div>
          <div><span class="kbd">R</span> Flip Direction</div>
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

  renderHotbar(): void {
    this.hotbarEl.innerHTML = '';
    for (const tool of HOTBAR_TOOLS) {
      const unlocked = this.state.isToolUnlocked(tool.id);
      const slot = document.createElement('button');
      slot.className = `tool-slot${this.state.activeTool === tool.id ? ' active' : ''}${unlocked ? '' : ' locked'}`;
      slot.title = unlocked ? `${tool.label} (${tool.key})` : `${tool.label} — Unlock in Research (U)`;
      slot.innerHTML = `
        <span class="tool-key">${tool.key}</span>
        ${tool.directional ? `<span class="tool-dir">${this.state.placeDir === 1 ? '→' : '←'}</span>` : ''}
        <span class="tool-swatch" style="background:${tool.color}"></span>
        <span>${tool.label}</span>
      `;
      if (unlocked) {
        slot.onclick = () => {
          this.state.activeTool = tool.id;
          this.renderHotbar();
          this.renderFilterBar();
        };
      }
      this.hotbarEl.appendChild(slot);
    }
    this.renderFilterBar();
  }

  private renderFilterBar(): void {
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

  syncTopBar(): void {
    this.goldEl.textContent = String(this.state.gold);
    const count = this.state.shovelBuffer.length;
    const cap = this.state.shovelCapacity;
    this.scoopTextEl.textContent = `${count}/${cap}`;
    this.scoopFillEl.style.width = `${Math.min(100, (count / cap) * 100)}%`;
    this.pauseBtn.textContent = this.state.paused ? 'Resume' : 'Pause';
    this.speedBtn.textContent = `${this.state.settings.simSpeed}x`;
    this.hintBoxEl.style.display = this.state.showHint ? 'block' : 'none';
  }

  updateInspector(gx: number, gy: number): void {
    if (!this.engine.inBounds(gx, gy)) {
      this.inspectorTitleEl.textContent = 'Out of Bounds';
      this.inspectorSubEl.textContent = 'Pan camera with WASD or Middle-drag';
      return;
    }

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
      }
      this.inspectorTitleEl.textContent = def.name;
      this.inspectorSubEl.textContent = status;
      return;
    }

    const mat = this.engine.getCell(gx, gy);
    const def = MATERIALS[mat];
    this.inspectorTitleEl.textContent = def.name;
    const hasScanner = this.state.isResearchUnlocked('scanner');
    if (hasScanner) {
      this.inspectorSubEl.textContent = `Density ${def.density} • ${def.description}`;
    } else {
      this.inspectorSubEl.textContent = def.description;
    }
  }

  toggleResearch(): void {
    this.settingsOpen = false;
    this.researchOpen = !this.researchOpen;
    this.renderModal();
  }

  toggleSettings(): void {
    this.researchOpen = false;
    this.settingsOpen = !this.settingsOpen;
    this.renderModal();
  }

  closeModals(): void {
    this.researchOpen = false;
    this.settingsOpen = false;
    this.renderModal();
  }

  isModalOpen(): boolean {
    return this.researchOpen || this.settingsOpen;
  }

  private renderModal(): void {
    if (!this.researchOpen && !this.settingsOpen) {
      this.modalContainer.style.display = 'none';
      this.modalContainer.innerHTML = '';
      return;
    }

    this.modalContainer.style.display = 'flex';
    this.modalContainer.className = 'modal-backdrop hud-interactive';

    if (this.researchOpen) {
      this.modalContainer.innerHTML = `
        <div class="modal-card">
          <div class="modal-header">
            <h2>Research &amp; Upgrades <span style="color:#facc15;font-size:14px;margin-left:8px;">(${this.state.gold} Gold)</span></h2>
            <button class="btn" id="modal-close">Close</button>
          </div>
          <div class="research-grid">
            ${this.state.research
              .map((r) => {
                const canAfford = this.state.gold >= r.cost;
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
      `;

      this.modalContainer.querySelector('#modal-close')!.addEventListener('click', () => this.closeModals());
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
      this.modalContainer.innerHTML = `
        <div class="modal-card" style="max-width:460px;">
          <div class="modal-header">
            <h2>Settings &amp; Save</h2>
            <button class="btn" id="modal-close">Close</button>
          </div>
          <div class="setting-row">
            <span>Sound Volume (${Math.round(s.volume * 100)}%)</span>
            <div style="display:flex;align-items:center;gap:8px;">
              <input id="set-vol" type="range" min="0" max="1" step="0.05" value="${s.volume}" />
              <button class="btn" id="set-mute">${s.muted ? 'Unmute' : 'Mute'}</button>
            </div>
          </div>
          <div class="setting-row">
            <span>Simulation Speed</span>
            <button class="btn" id="set-speed">${s.simSpeed}x</button>
          </div>
          <div class="setting-row">
            <span>Auto-Save (every 20s)</span>
            <button class="btn" id="set-autosave">${s.autoSave ? 'ON' : 'OFF'}</button>
          </div>
          <div class="setting-row">
            <span>Current Seed: <b>${this.state.seed}</b></span>
            <button class="btn" id="set-newseed">New World</button>
          </div>
          <div style="display:flex;gap:8px;margin-top:16px;flex-wrap:wrap;">
            <button class="btn btn-primary" id="btn-save-now">Save Now</button>
            <button class="btn btn-accent" id="btn-export-json">Export JSON</button>
            <button class="btn" id="btn-import-json">Import JSON</button>
            <input type="file" id="import-file-input" accept=".json" style="display:none" />
          </div>
          <div id="save-status" style="margin-top:10px;font-size:12px;color:#4ade80;"></div>
        </div>
      `;

      const statusEl = this.modalContainer.querySelector('#save-status')!;
      this.modalContainer.querySelector('#modal-close')!.addEventListener('click', () => this.closeModals());

      this.modalContainer.querySelector('#set-vol')!.addEventListener('input', (e) => {
        s.volume = Number((e.target as HTMLInputElement).value);
        this.sfx.setVolume(s.volume, s.muted);
      });
      this.modalContainer.querySelector('#set-mute')!.addEventListener('click', () => {
        s.muted = !s.muted;
        this.sfx.setVolume(s.volume, s.muted);
        this.renderModal();
      });
      this.modalContainer.querySelector('#set-speed')!.addEventListener('click', () => {
        s.simSpeed = s.simSpeed === 1 ? 2 : 1;
        this.syncTopBar();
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
        this.callbacks.onSaveNow();
        statusEl.textContent = 'Saved to browser storage!';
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
