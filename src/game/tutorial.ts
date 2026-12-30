export type StarterTutorialCategory = 'Getting Gold' | 'Producing Energy';

export interface StarterTutorialStep {
  id: string;
  category: StarterTutorialCategory;
  title: string;
  instruction: string;
}

export const STARTER_TUTORIAL_STEPS: StarterTutorialStep[] = [
  {
    id: 'wash_gold',
    category: 'Getting Gold',
    title: 'Wash Sand for Gold',
    instruction: 'Wash sand with water to release heavy gold_dust.',
  },
  {
    id: 'collect_gold',
    category: 'Getting Gold',
    title: 'Collect in Gold Basin',
    instruction: 'Collect sinking gold inside a gold_basin (or with a sluice_box).',
  },
  {
    id: 'open_gold_shop',
    category: 'Getting Gold',
    title: 'Buy Gold Upgrades',
    instruction: 'Open the gold_shop block to buy permanent player upgrades (Mining Power, etc.).',
  },
  {
    id: 'place_generator',
    category: 'Producing Energy',
    title: 'Place a Generator',
    instruction: 'Craft/place a hand_crank (or waterwheel).',
  },
  {
    id: 'route_copper_wire',
    category: 'Producing Energy',
    title: 'Route Copper Wire',
    instruction: 'Equip copper_wire (auto-enables Underground/Wire Mode) and route it to the energy-sink machine.',
  },
  {
    id: 'earn_research_point',
    category: 'Producing Energy',
    title: 'Earn Research Points',
    instruction: 'Generate power to raise your all-time peak and earn automatic Research Points.',
  },
];

export interface TechTutorialDef {
  techId: string;
  title: string;
  bullets: string[];
  wikiEntryIds: string[];
}

export const TECH_TUTORIAL_DEFS: Record<string, TechTutorialDef> = {
  wood_combustion: {
    techId: 'wood_combustion',
    title: 'Wood Combustion & Boilers',
    bullets: [
      'Ignite leaves or wood with Fire Striker to build early heat.',
      'Boil water in contact with >= 100 °C surfaces to make steam.',
    ],
    wikiEntryIds: ['BURNER', 'STEAM', 'COAL'],
  },
  waterwheel_power: {
    techId: 'waterwheel_power',
    title: 'Waterwheel Power',
    bullets: [
      'Place a Waterwheel in falling water or rain streams.',
      'Connect copper_wire to the Research Hub to raise peak W.',
    ],
    wikiEntryIds: ['waterwheel', 'copper_wire'],
  },
  mining_efficiency: {
    techId: 'mining_efficiency',
    title: 'Kinetic Mining & Yield',
    bullets: [
      'Bare-handed gathering now mines faster with bonus stone yield.',
      'Stack with Gold Shop Mining Power upgrades for rapid digging.',
    ],
    wikiEntryIds: ['stone_block'],
  },
  concrete_batching: {
    techId: 'concrete_batching',
    title: 'Concrete Batching',
    bullets: [
      'Craft sealed Concrete walls (U = 2.15 W/(m²·K)) from Cement, Sand, Stone, and Water.',
      'Build airtight chambers to trap pressure and heat.',
    ],
    wikiEntryIds: ['SEAL_WALL', 'cement_powder'],
  },
  thermal_insulation: {
    techId: 'thermal_insulation',
    title: 'Thermal Insulation & Tanks',
    bullets: [
      'Place Insulation (U = 0.2) or Super Insulation (U = 0.05) to cut heat loss.',
      'Use Insulated Tanks or paint a Storage Zone in the Stored Energy panel to track reserves.',
    ],
    wikiEntryIds: ['insulation_block', 'super_insulation_block', 'INSULATED_TANK'],
  },
  pressurized_steam: {
    techId: 'pressurized_steam',
    title: 'Pressurized Steam & Valves',
    bullets: [
      'Press R to rotate One-Way Valves & Blowers. Click a valve to toggle OPEN/CLOSED.',
      'Route pressurized steam through Steam Turbines for high power.',
    ],
    wikiEntryIds: ['PUMP', 'PIPE', 'ONE_WAY_VALVE', 'BLOWER', 'STEAM_TURBINE', 'ELECTRIC_HEATER'],
  },
  sluice_refining: {
    techId: 'sluice_refining',
    title: 'Tier 1: Sluice Box',
    bullets: [
      'Press R to rotate the Sluice Box and place it in flowing water.',
      'Place a Gold Basin underneath to auto-catch trapped gold_dust.',
    ],
    wikiEntryIds: ['sluice_box'],
  },
  stone_milling: {
    techId: 'stone_milling',
    title: 'Early Stone Milling',
    bullets: [
      'Drop mined loose Stone onto a Stone Mill to crush it passively (0 W) into Crushed Stone.',
      'Connect copper_wire for 4.5× faster milling; craft Crushed Stone into Sand.',
    ],
    wikiEntryIds: ['stone_mill', 'crushed_stone'],
  },
  grinder_crushing: {
    techId: 'grinder_crushing',
    title: 'Powered Grinder (200–2000 W)',
    bullets: [
      'Route copper_wire to the Grinder (requires >= 200 W; scales up to 2000 W).',
      'Drop Loose Stone onto the top face to output Fine Stone underneath.',
    ],
    wikiEntryIds: ['grinder', 'fine_stone'],
  },
  ore_crushing_smelting: {
    techId: 'ore_crushing_smelting',
    title: 'Tier 2: Rock Crusher & Smelting',
    bullets: [
      'Connect Rock Crusher (450 W) via copper_wire and feed Stone/Ores on top.',
      'Heat Crushed Ore above 1064 °C to separate floating slag from sinking Gold Nuggets.',
    ],
    wikiEntryIds: ['rock_crusher', 'crushed_ore', 'gold_nugget'],
  },
  electrolysis_refining: {
    techId: 'electrolysis_refining',
    title: 'Tier 3: Electrolysis Cell',
    bullets: [
      'Supply 1200 W via copper_wire and feed Crushed Ore + Water on top.',
      'Refines pure Gold Nuggets (worth 2 Gold each) scaled by grid voltage.',
    ],
    wikiEntryIds: ['electrolysis_cell', 'gold_nugget'],
  },
  housing_trade: {
    techId: 'housing_trade',
    title: 'Housing & Trade',
    bullets: [
      'Build enclosed rooms with light and furniture for NPC villagers.',
    ],
    wikiEntryIds: ['AIRLOCK'],
  },
  one_way_valve: {
    techId: 'one_way_valve',
    title: 'One-Way Check Valve',
    bullets: [
      'Press R to rotate. Click the valve to toggle OPEN/CLOSED.',
    ],
    wikiEntryIds: ['ONE_WAY_VALVE'],
  },
  blower: {
    techId: 'blower',
    title: 'Directional Blower',
    bullets: [
      'Press R to rotate. Pushes directional overpressure without adding heat.',
    ],
    wikiEntryIds: ['BLOWER'],
  },
  insulated_tank: {
    techId: 'insulated_tank',
    title: 'Insulated Thermal Tank',
    bullets: [
      'Stores hot water, steam, or molten metal with minimal thermal loss.',
    ],
    wikiEntryIds: ['INSULATED_TANK'],
  },
};

export interface TutorialSaveState {
  completedSteps: string[];
  seenTechTutorials: string[];
  dismissedToastIds?: string[];
  viewedWikiIds: string[];
  newWikiIds: string[];
  collapsed?: boolean;
  dismissed?: boolean;
  starterGuideHidden?: boolean;
}

export class TutorialSystem {
  readonly completedStepIds = new Set<string>();
  readonly seenTechIds = new Set<string>();
  readonly dismissedToastIds = new Set<string>();
  readonly viewedWikiIds = new Set<string>();
  readonly newWikiIds = new Set<string>();
  readonly techQueue: TechTutorialDef[] = [];
  activeTechToast: TechTutorialDef | null = null;
  collapsed = false;
  dismissed = false;

  get starterGuideHidden(): boolean {
    return this.dismissed;
  }

  set starterGuideHidden(v: boolean) {
    this.dismissed = Boolean(v);
  }

  dismissStarterGuide(): void {
    this.dismissed = true;
  }

  completeStep(stepId: string): boolean {
    if (!STARTER_TUTORIAL_STEPS.some((s) => s.id === stepId)) return false;
    if (this.completedStepIds.has(stepId)) return false;
    this.completedStepIds.add(stepId);
    if (this.getStarterProgress().allDone) {
      this.dismissed = true;
    }
    return true;
  }

  isStepCompleted(stepId: string): boolean {
    return this.completedStepIds.has(stepId);
  }

  getStarterProgress(): { completed: number; total: number; allDone: boolean } {
    const total = STARTER_TUTORIAL_STEPS.length;
    const completed = STARTER_TUTORIAL_STEPS.filter((s) => this.completedStepIds.has(s.id)).length;
    return { completed, total, allDone: completed >= total };
  }

  onTechUnlocked(techId: string): TechTutorialDef | null {
    const def = TECH_TUTORIAL_DEFS[techId];
    if (!def) return null;

    // Reveal associated wiki entries with "NEW" badge if not yet viewed
    for (const wid of def.wikiEntryIds) {
      if (!this.viewedWikiIds.has(wid)) {
        this.newWikiIds.add(wid);
      }
    }

    if (this.seenTechIds.has(techId) || this.dismissedToastIds.has(techId)) {
      return null;
    }
    this.seenTechIds.add(techId);
    if (!this.activeTechToast) {
      this.activeTechToast = def;
    } else if (this.activeTechToast.techId !== def.techId && !this.techQueue.some((t) => t.techId === def.techId)) {
      this.techQueue.push(def);
    }
    return def;
  }

  dismissTechToast(): void {
    if (this.activeTechToast) {
      this.dismissedToastIds.add(this.activeTechToast.techId);
      this.seenTechIds.add(this.activeTechToast.techId);
    }
    let next = this.techQueue.shift() ?? null;
    while (next && this.dismissedToastIds.has(next.techId)) {
      next = this.techQueue.shift() ?? null;
    }
    this.activeTechToast = next;
  }

  markWikiViewed(wikiId: string): boolean {
    if (!wikiId) return false;
    this.viewedWikiIds.add(wikiId);
    return this.newWikiIds.delete(wikiId);
  }

  isWikiNew(wikiId: string): boolean {
    return this.newWikiIds.has(wikiId);
  }

  reset(): void {
    this.completedStepIds.clear();
    this.seenTechIds.clear();
    this.dismissedToastIds.clear();
    this.viewedWikiIds.clear();
    this.newWikiIds.clear();
    this.techQueue.length = 0;
    this.activeTechToast = null;
    this.collapsed = false;
    this.dismissed = false;
  }

  toJSON(): TutorialSaveState {
    return {
      completedSteps: [...this.completedStepIds],
      seenTechTutorials: [...this.seenTechIds],
      dismissedToastIds: [...this.dismissedToastIds],
      viewedWikiIds: [...this.viewedWikiIds],
      newWikiIds: [...this.newWikiIds],
      collapsed: this.collapsed,
      dismissed: this.dismissed,
      starterGuideHidden: this.dismissed,
    };
  }

  fromJSON(data?: TutorialSaveState | null): void {
    this.reset();
    if (!data || typeof data !== 'object') return;
    if (Array.isArray(data.completedSteps)) {
      for (const id of data.completedSteps) {
        if (typeof id === 'string') this.completedStepIds.add(id);
      }
    }
    if (Array.isArray(data.seenTechTutorials)) {
      for (const id of data.seenTechTutorials) {
        if (typeof id === 'string') this.seenTechIds.add(id);
      }
    }
    if (Array.isArray(data.dismissedToastIds)) {
      for (const id of data.dismissedToastIds) {
        if (typeof id === 'string') {
          this.dismissedToastIds.add(id);
          this.seenTechIds.add(id);
        }
      }
    }
    if (Array.isArray(data.viewedWikiIds)) {
      for (const id of data.viewedWikiIds) {
        if (typeof id === 'string') this.viewedWikiIds.add(id);
      }
    }
    if (Array.isArray(data.newWikiIds)) {
      for (const id of data.newWikiIds) {
        if (typeof id === 'string' && !this.viewedWikiIds.has(id)) {
          this.newWikiIds.add(id);
        }
      }
    }
    this.collapsed = Boolean(data.collapsed);
    this.dismissed = Boolean(data.dismissed ?? data.starterGuideHidden) || this.getStarterProgress().allDone;
  }
}
