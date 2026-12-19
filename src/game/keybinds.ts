export type KeybindAction =
  | 'toggleTempOverlay'
  | 'togglePressureOverlay'
  | 'toggleInventory'
  | 'toggleWiki'
  | 'toggleResearch'
  | 'togglePause'
  | 'rotatePlaceDir'
  | 'moveLeft'
  | 'moveRight'
  | 'jump'
  | 'moveDown'
  | 'hotbar1'
  | 'hotbar2'
  | 'hotbar3'
  | 'hotbar4'
  | 'hotbar5'
  | 'hotbar6'
  | 'hotbar7'
  | 'hotbar8'
  | 'hotbar9'
  | 'hotbar10';

export interface KeybindMeta {
  action: KeybindAction;
  label: string;
  category: 'Overlays' | 'Menus' | 'Movement' | 'Hotbar' | 'Simulation';
  defaultKey: string;
}

export const KEYBIND_ACTIONS: KeybindMeta[] = [
  { action: 'toggleTempOverlay', label: 'Toggle Temperature Overlay', category: 'Overlays', defaultKey: 'Z' },
  { action: 'togglePressureOverlay', label: 'Toggle Pressure Overlay', category: 'Overlays', defaultKey: 'X' },
  { action: 'toggleInventory', label: 'Toggle Inventory', category: 'Menus', defaultKey: 'Tab' },
  { action: 'toggleWiki', label: 'Toggle In-Game Wiki', category: 'Menus', defaultKey: 'H' },
  { action: 'toggleResearch', label: 'Toggle Research & Craft', category: 'Menus', defaultKey: 'U' },
  { action: 'togglePause', label: 'Pause / Resume Simulation', category: 'Simulation', defaultKey: 'P' },
  { action: 'rotatePlaceDir', label: 'Rotate Machine Direction', category: 'Simulation', defaultKey: 'R' },
  { action: 'moveLeft', label: 'Move Left', category: 'Movement', defaultKey: 'A' },
  { action: 'moveRight', label: 'Move Right', category: 'Movement', defaultKey: 'D' },
  { action: 'jump', label: 'Jump / Jetpack', category: 'Movement', defaultKey: 'W' },
  { action: 'moveDown', label: 'Move Down', category: 'Movement', defaultKey: 'S' },
  { action: 'hotbar1', label: 'Hotbar Slot 1', category: 'Hotbar', defaultKey: '1' },
  { action: 'hotbar2', label: 'Hotbar Slot 2', category: 'Hotbar', defaultKey: '2' },
  { action: 'hotbar3', label: 'Hotbar Slot 3', category: 'Hotbar', defaultKey: '3' },
  { action: 'hotbar4', label: 'Hotbar Slot 4', category: 'Hotbar', defaultKey: '4' },
  { action: 'hotbar5', label: 'Hotbar Slot 5', category: 'Hotbar', defaultKey: '5' },
  { action: 'hotbar6', label: 'Hotbar Slot 6', category: 'Hotbar', defaultKey: '6' },
  { action: 'hotbar7', label: 'Hotbar Slot 7', category: 'Hotbar', defaultKey: '7' },
  { action: 'hotbar8', label: 'Hotbar Slot 8', category: 'Hotbar', defaultKey: '8' },
  { action: 'hotbar9', label: 'Hotbar Slot 9', category: 'Hotbar', defaultKey: '9' },
  { action: 'hotbar10', label: 'Hotbar Slot 10', category: 'Hotbar', defaultKey: '0' },
];

export const DEFAULT_KEYBINDS: Record<KeybindAction, string> = KEYBIND_ACTIONS.reduce(
  (acc, item) => {
    acc[item.action] = item.defaultKey;
    return acc;
  },
  {} as Record<KeybindAction, string>
);

export const CONTROLS_STORAGE_KEY = 'sands_of_gold_controls_v1';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

const MODIFIER_KEYS = new Set(['Shift', 'Control', 'Alt', 'Meta']);

export function isModifierOnlyKey(rawKey: string): boolean {
  return MODIFIER_KEYS.has(rawKey);
}

export function normalizeKey(rawKey: string): string {
  if (!rawKey) return '';
  if (rawKey === ' ' || rawKey === 'Spacebar') return 'Space';
  if (rawKey.length === 1) return rawKey.toUpperCase();
  return rawKey;
}

export class KeybindManager {
  private bindings: Record<KeybindAction, string>;
  private storage?: StorageLike;
  private listeningAction: KeybindAction | null = null;

  constructor(
    initial?: Partial<Record<KeybindAction, string>>,
    storage?: StorageLike
  ) {
    this.storage = storage ?? (typeof localStorage !== 'undefined' ? localStorage : undefined);
    this.bindings = { ...DEFAULT_KEYBINDS };
    this.loadFromStorage();
    if (initial) {
      for (const [k, v] of Object.entries(initial)) {
        if (k in this.bindings && typeof v === 'string') {
          this.bindings[k as KeybindAction] = normalizeKey(v);
        }
      }
    }
  }

  getKey(action: KeybindAction): string {
    return this.bindings[action] ?? '';
  }

  getAllBindings(): Record<KeybindAction, string> {
    return { ...this.bindings };
  }

  getListeningAction(): KeybindAction | null {
    return this.listeningAction;
  }

  isListening(): boolean {
    return this.listeningAction !== null;
  }

  startListening(action: KeybindAction): void {
    this.listeningAction = action;
  }

  cancelListening(): void {
    this.listeningAction = null;
  }

  setKey(
    action: KeybindAction,
    rawKey: string
  ): { assigned: string; swappedWith: KeybindAction | null } {
    const normalized = normalizeKey(rawKey);
    const prevKey = this.bindings[action];
    let swappedWith: KeybindAction | null = null;

    if (normalized) {
      for (const meta of KEYBIND_ACTIONS) {
        if (meta.action !== action && this.bindings[meta.action] === normalized) {
          this.bindings[meta.action] = prevKey;
          swappedWith = meta.action;
          break;
        }
      }
    }

    this.bindings[action] = normalized;
    this.listeningAction = null;
    this.saveToStorage();
    return { assigned: normalized, swappedWith };
  }

  resetToDefaults(): void {
    this.bindings = { ...DEFAULT_KEYBINDS };
    this.listeningAction = null;
    this.saveToStorage();
  }

  matches(action: KeybindAction, eventKey: string): boolean {
    const bound = this.bindings[action];
    if (!bound) return false;
    return normalizeKey(eventKey) === bound;
  }

  findActionForKey(eventKey: string): KeybindAction | null {
    const norm = normalizeKey(eventKey);
    if (!norm) return null;
    for (const meta of KEYBIND_ACTIONS) {
      if (this.bindings[meta.action] === norm) return meta.action;
    }
    return null;
  }

  shouldIgnoreHotkeys(activeTagName?: string | null, isContentEditable = false): boolean {
    if (this.listeningAction !== null) return true;
    if (isContentEditable) return true;
    if (!activeTagName) return false;
    const tag = activeTagName.toUpperCase();
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
  }

  saveToStorage(): void {
    try {
      this.storage?.setItem(CONTROLS_STORAGE_KEY, JSON.stringify(this.bindings));
    } catch {
      // Ignore storage quota / restricted context errors
    }
  }

  loadFromStorage(): void {
    try {
      const raw = this.storage?.getItem(CONTROLS_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<Record<KeybindAction, string>>;
      for (const meta of KEYBIND_ACTIONS) {
        const val = parsed[meta.action];
        if (typeof val === 'string') {
          this.bindings[meta.action] = normalizeKey(val);
        }
      }
    } catch {
      // Ignore malformed storage JSON
    }
  }
}
