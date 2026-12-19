export const BLOCK_EXPLICIT_HP: Record<string, number> = {
  dirt: 2,
  stone: 5,
  concrete: 10,
};

export const BLOCK_DENSITY_KG_M3: Record<string, number> = {
  super_insulation_block: 80,
  insulation_block: 160,
  wood_log: 600,
  wood_block: 600,
  COAL: 1300,
  coal: 1300,
  sand_gravel: 1800,
  sulfur: 2070,
  concrete: 2400,
  limestone: 2500,
  quartz_silicon: 2650,
  copper_ore: 4500,
  iron_ore: 5100,
  steel_block: 7850,
  copper_block: 8930,
  lead_ore: 11340,
  lead: 11340,
  URANIUM: 19100,
  uranium: 19100,
};

/**
 * Computes placeable block max HP:
 * - Explicit overrides for dirt (2), stone (5), concrete (10)
 * - Density-based formula anchored to concrete (2400 kg/m³ -> 10 HP):
 *   round((density / 240) * multiplier), clamped >= 1
 */
export function computeBlockMaxHp(blockId: string, multiplier = 1.0): number {
  const mult = Number.isFinite(multiplier) && multiplier > 0 ? multiplier : 1.0;
  if (blockId in BLOCK_EXPLICIT_HP) {
    return Math.max(1, Math.round(BLOCK_EXPLICIT_HP[blockId] * mult));
  }
  const density = BLOCK_DENSITY_KG_M3[blockId];
  if (Number.isFinite(density) && density > 0) {
    return Math.max(1, Math.round((density / 240) * mult));
  }
  return Math.max(1, Math.round(5 * mult));
}

export function getBlockMaxHpForCell(mat: number, machineType: number): number {
  if (machineType === 12) return computeBlockMaxHp('concrete'); // SEAL_WALL
  if (machineType === 24) return computeBlockMaxHp('insulation_block'); // INSULATION_BLOCK
  if (machineType === 27) return computeBlockMaxHp('super_insulation_block'); // SUPER_INSULATION_BLOCK
  if (machineType === 25) return computeBlockMaxHp('steel_block'); // STEEL_BLOCK
  if (machineType === 26) return computeBlockMaxHp('copper_block'); // COPPER_BLOCK
  if (machineType !== 0) return 8;

  switch (mat) {
    case 1: // DIRT
    case 28: // LEAF
      return computeBlockMaxHp('dirt');
    case 8: // STONE
      return computeBlockMaxHp('stone');
    case 19: // WOOD_LOG
    case 27: // BURNING_WOOD
      return computeBlockMaxHp('wood_log');
    case 17: // COAL
    case 18: // BURNING_COAL
      return computeBlockMaxHp('COAL');
    case 20: // LIMESTONE
      return computeBlockMaxHp('limestone');
    case 21: // SAND_GRAVEL
    case 2: // SAND
      return computeBlockMaxHp('sand_gravel');
    case 22: // IRON_ORE
      return computeBlockMaxHp('iron_ore');
    case 23: // COPPER_ORE
      return computeBlockMaxHp('copper_ore');
    case 24: // SULFUR
      return computeBlockMaxHp('sulfur');
    case 25: // LEAD_ORE
      return computeBlockMaxHp('lead_ore');
    case 26: // QUARTZ_SILICON
      return computeBlockMaxHp('quartz_silicon');
    case 9: // BEDROCK
      return 9999;
    default:
      return 2;
  }
}

export class BlockHealthGrid {
  readonly width: number;
  readonly height: number;
  readonly maxHp: Int16Array;
  readonly currentHp: Int16Array;

  constructor(width: number, height: number) {
    this.width = Math.max(1, Math.floor(width));
    this.height = Math.max(1, Math.floor(height));
    const len = this.width * this.height;
    this.maxHp = new Int16Array(len);
    this.currentHp = new Int16Array(len);
  }

  inBounds(tx: number, ty: number): boolean {
    return tx >= 0 && tx < this.width && ty >= 0 && ty < this.height;
  }

  reset(): void {
    this.maxHp.fill(0);
    this.currentHp.fill(0);
  }

  setTileHp(tx: number, ty: number, hp: number): void {
    if (!this.inBounds(tx, ty)) return;
    const safeHp = Math.max(1, Math.min(32000, Math.round(Number.isFinite(hp) ? hp : 1)));
    const idx = ty * this.width + tx;
    this.maxHp[idx] = safeHp;
    this.currentHp[idx] = safeHp;
  }

  ensureTileHp(tx: number, ty: number, defaultMaxHp: number): void {
    if (!this.inBounds(tx, ty)) return;
    const idx = ty * this.width + tx;
    if (this.maxHp[idx] <= 0) {
      this.setTileHp(tx, ty, defaultMaxHp);
    }
  }

  clearTile(tx: number, ty: number): void {
    if (!this.inBounds(tx, ty)) return;
    const idx = ty * this.width + tx;
    this.maxHp[idx] = 0;
    this.currentHp[idx] = 0;
  }

  damageTile(
    tx: number,
    ty: number,
    damage: number,
    defaultMaxHp: number
  ): { damaged: boolean; broken: boolean; currentHp: number; maxHp: number } {
    if (!this.inBounds(tx, ty)) {
      return { damaged: false, broken: false, currentHp: 0, maxHp: 0 };
    }
    const dmg = Math.max(0, Number.isFinite(damage) ? damage : 0);
    if (dmg <= 0) {
      const idx = ty * this.width + tx;
      return { damaged: false, broken: false, currentHp: this.currentHp[idx], maxHp: this.maxHp[idx] };
    }

    this.ensureTileHp(tx, ty, defaultMaxHp);
    const idx = ty * this.width + tx;
    const mHp = this.maxHp[idx];
    const nextHp = Math.max(0, this.currentHp[idx] - Math.round(dmg));
    this.currentHp[idx] = nextHp;

    return {
      damaged: true,
      broken: nextHp <= 0,
      currentHp: nextHp,
      maxHp: mHp,
    };
  }

  /** Returns 0 if undamaged, or 0..1 fraction of missing HP for crack rendering */
  getDamageRatio(tx: number, ty: number): number {
    if (!this.inBounds(tx, ty)) return 0;
    const idx = ty * this.width + tx;
    const mHp = this.maxHp[idx];
    const cHp = this.currentHp[idx];
    if (mHp <= 0 || cHp >= mHp) return 0;
    return Math.max(0, Math.min(1, (mHp - cHp) / mHp));
  }
}
