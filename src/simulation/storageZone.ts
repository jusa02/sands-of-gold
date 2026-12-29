export const DEFAULT_MAX_PAINTED_TILES = 4096;
export const STORAGE_ZONE_REFRESH_INTERVAL_TICKS = 20; // ~0.33s at 60 Hz

export interface ScopedStorageAirSample {
  pressureGrid: ArrayLike<number>;
  airTempGrid: ArrayLike<number>;
  sealedMask: ArrayLike<number>;
}

export class EnergyStorageZoneMask {
  readonly tilesW: number;
  readonly tilesH: number;
  readonly maxPaintedTiles: number;
  readonly mask: Uint8Array;
  private readonly cachedIndices: Int32Array;
  private cachedCount = 0;
  private cacheDirty = false;
  private dirty = false;

  constructor(tilesW: number, tilesH: number, maxPaintedTiles = DEFAULT_MAX_PAINTED_TILES) {
    this.tilesW = Math.max(1, Math.floor(tilesW));
    this.tilesH = Math.max(1, Math.floor(tilesH));
    this.maxPaintedTiles = Math.max(1, Math.floor(maxPaintedTiles));
    this.mask = new Uint8Array(this.tilesW * this.tilesH);
    this.cachedIndices = new Int32Array(this.maxPaintedTiles);
  }

  inBounds(tx: number, ty: number): boolean {
    return Number.isInteger(tx) && Number.isInteger(ty) && tx >= 0 && tx < this.tilesW && ty >= 0 && ty < this.tilesH;
  }

  hasTile(tx: number, ty: number): boolean {
    if (!this.inBounds(tx, ty)) return false;
    return this.mask[ty * this.tilesW + tx] === 1;
  }

  isDirty(): boolean {
    return this.dirty;
  }

  markClean(): void {
    this.dirty = false;
  }

  getPaintedCount(): number {
    this.rebuildCacheIfDirty();
    return this.cachedCount;
  }

  paintTile(tx: number, ty: number): boolean {
    if (!this.inBounds(tx, ty)) return false;
    const ti = ty * this.tilesW + tx;
    if (this.mask[ti] === 1) return false;
    this.rebuildCacheIfDirty();
    if (this.cachedCount >= this.maxPaintedTiles) return false;
    this.mask[ti] = 1;
    this.cachedIndices[this.cachedCount++] = ti;
    this.dirty = true;
    return true;
  }

  eraseTile(tx: number, ty: number): boolean {
    if (!this.inBounds(tx, ty)) return false;
    const ti = ty * this.tilesW + tx;
    if (this.mask[ti] === 0) return false;
    this.mask[ti] = 0;
    this.cacheDirty = true;
    this.dirty = true;
    return true;
  }

  paintCircle(cx: number, cy: number, radiusTiles = 1): number {
    const r = Number.isFinite(radiusTiles) ? Math.max(0, Math.min(8, Math.floor(radiusTiles))) : 0;
    const itx = Math.floor(cx);
    const ity = Math.floor(cy);
    let changed = 0;
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (dx * dx + dy * dy <= r * r + 1) {
          if (this.paintTile(itx + dx, ity + dy)) changed++;
        }
      }
    }
    return changed;
  }

  eraseCircle(cx: number, cy: number, radiusTiles = 1): number {
    const r = Number.isFinite(radiusTiles) ? Math.max(0, Math.min(8, Math.floor(radiusTiles))) : 0;
    const itx = Math.floor(cx);
    const ity = Math.floor(cy);
    let changed = 0;
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (dx * dx + dy * dy <= r * r + 1) {
          if (this.eraseTile(itx + dx, ity + dy)) changed++;
        }
      }
    }
    return changed;
  }

  clear(): void {
    this.mask.fill(0);
    this.cachedCount = 0;
    this.cacheDirty = false;
    this.dirty = true;
  }

  private rebuildCacheIfDirty(): void {
    if (!this.cacheDirty) return;
    let count = 0;
    const len = this.mask.length;
    for (let i = 0; i < len && count < this.maxPaintedTiles; i++) {
      if (this.mask[i] === 1) {
        this.cachedIndices[count++] = i;
      }
    }
    this.cachedCount = count;
    this.cacheDirty = false;
  }

  getActiveIndices(): { indices: Int32Array; count: number } {
    this.rebuildCacheIfDirty();
    return { indices: this.cachedIndices, count: this.cachedCount };
  }

  /**
   * Computes thermal and pressure stored energy strictly inside painted storage zones
   * (plus optional explicit insulated tank tile indices), with zero per-frame allocations.
   */
  computeScopedStorageEnergy(
    air: ScopedStorageAirSample,
    ambientTempC: number,
    explicitTankIndices?: Int32Array,
    explicitTankCount = 0
  ): { thermalJ: number; pressureJ: number } {
    this.rebuildCacheIfDirty();
    const safeAmbient = Number.isFinite(ambientTempC) ? ambientTempC : 20;
    let thermalJ = 0;
    let pressureJ = 0;

    for (let k = 0; k < this.cachedCount; k++) {
      const ti = this.cachedIndices[k];
      const p = air.pressureGrid[ti];
      if (Number.isFinite(p) && p > 0.5) {
        pressureJ += Math.min(5000, p) * 1000 * 0.12;
      }
      const tAir = air.airTempGrid[ti];
      if (Number.isFinite(tAir) && tAir > safeAmbient + 5) {
        thermalJ += (tAir - safeAmbient) * 180;
      }
    }

    if (explicitTankIndices && explicitTankCount > 0) {
      for (let k = 0; k < explicitTankCount; k++) {
        const ti = explicitTankIndices[k];
        if (ti < 0 || ti >= this.mask.length) continue;
        // Avoid double-counting if tank is already inside a painted zone
        if (this.mask[ti] === 1) continue;
        const p = air.pressureGrid[ti];
        if (Number.isFinite(p) && p > 0.5) {
          pressureJ += Math.min(5000, p) * 1000 * 0.12;
        }
        const tAir = air.airTempGrid[ti];
        if (Number.isFinite(tAir) && tAir > safeAmbient + 5) {
          thermalJ += (tAir - safeAmbient) * 1800;
        }
      }
    }

    return {
      thermalJ: Number.isFinite(thermalJ) ? Math.max(0, thermalJ) : 0,
      pressureJ: Number.isFinite(pressureJ) ? Math.max(0, pressureJ) : 0,
    };
  }

  toJSON(): number[] {
    this.rebuildCacheIfDirty();
    const out: number[] = [];
    for (let k = 0; k < this.cachedCount; k++) {
      out.push(this.cachedIndices[k]);
    }
    return out;
  }

  fromJSON(indices?: number[] | null): void {
    this.mask.fill(0);
    this.cachedCount = 0;
    this.dirty = false;
    if (!Array.isArray(indices)) return;
    const len = this.mask.length;
    for (let i = 0; i < indices.length && this.cachedCount < this.maxPaintedTiles; i++) {
      const ti = indices[i];
      if (Number.isInteger(ti) && ti >= 0 && ti < len && this.mask[ti] === 0) {
        this.mask[ti] = 1;
        this.cachedIndices[this.cachedCount++] = ti;
      }
    }
  }
}
