export const DEFAULT_ENERGY_GRAPH_CAPACITY = 120; // 60s @ 0.5s per sample
export const DEFAULT_ENERGY_SAMPLE_INTERVAL_S = 0.5;
export const DEFAULT_ENERGY_GRAPH_FLOOR_W = 10;

export interface EnergyGraphStats {
  currentW: number;
  peakW: number;
  avgW: number;
  yMaxW: number;
  count: number;
}

export function sanitizeWatts(watts: number): number {
  if (!Number.isFinite(watts) || watts <= 0) return 0;
  return watts;
}

export function formatWattsLabel(watts: number): string {
  const safe = sanitizeWatts(watts);
  if (safe >= 1000) {
    return `${(safe / 1000).toFixed(2)} kW`;
  }
  return `${safe.toFixed(1)} W`;
}

export function formatResearchPowerWatts(watts: number): string {
  const safe = sanitizeWatts(watts);
  if (safe >= 1000) {
    return `${(safe / 1000).toFixed(2)} kW`;
  }
  if (Math.abs(safe - Math.round(safe)) < 0.05) {
    return `${Math.round(safe)} W`;
  }
  return `${safe.toFixed(1)} W`;
}

export function formatResearchPowerProgress(
  peakW: number,
  requiredW: number
): { text: string; ratio: number } {
  const safePeak = sanitizeWatts(peakW);
  const safeReq = Number.isFinite(requiredW) && requiredW > 0 ? requiredW : 1;
  const ratio = Math.max(0, Math.min(1, safePeak / safeReq));
  return {
    text: `(${formatResearchPowerWatts(safePeak)} / ${formatResearchPowerWatts(safeReq)})`,
    ratio,
  };
}

/**
 * Fixed-capacity pre-allocated ring buffer for live energy production (Watts).
 * Zero per-frame heap allocations; NaN and negative values are clamped to 0.
 */
export class EnergyProductionBuffer {
  readonly capacity: number;
  readonly sampleIntervalSec: number;
  readonly samples: Float32Array;
  private head = 0;
  private count = 0;
  private accumSec = 0;
  private lastWatts = 0;

  constructor(
    capacity = DEFAULT_ENERGY_GRAPH_CAPACITY,
    sampleIntervalSec = DEFAULT_ENERGY_SAMPLE_INTERVAL_S
  ) {
    this.capacity = Math.max(4, Math.floor(Number.isFinite(capacity) ? capacity : DEFAULT_ENERGY_GRAPH_CAPACITY));
    this.sampleIntervalSec =
      Number.isFinite(sampleIntervalSec) && sampleIntervalSec > 0
        ? sampleIntervalSec
        : DEFAULT_ENERGY_SAMPLE_INTERVAL_S;
    this.samples = new Float32Array(this.capacity);
  }

  clear(): void {
    this.samples.fill(0);
    this.head = 0;
    this.count = 0;
    this.accumSec = 0;
    this.lastWatts = 0;
  }

  recordSample(watts: number): void {
    const safe = sanitizeWatts(watts);
    this.lastWatts = safe;
    this.samples[this.head] = safe;
    this.head = (this.head + 1) % this.capacity;
    if (this.count < this.capacity) {
      this.count++;
    }
  }

  /**
   * Advances sampling timer by `dtSec`. Returns true whenever a new sample is recorded.
   */
  step(dtSec: number, watts: number): boolean {
    const safeWatts = sanitizeWatts(watts);
    this.lastWatts = safeWatts;
    const safeDt = Number.isFinite(dtSec) && dtSec > 0 ? Math.min(2.0, dtSec) : 0;
    if (safeDt <= 0) return false;
    this.accumSec += safeDt;
    if (this.accumSec < this.sampleIntervalSec) {
      return false;
    }
    this.accumSec %= this.sampleIntervalSec;
    this.recordSample(safeWatts);
    return true;
  }

  getSampleCount(): number {
    return this.count;
  }

  getSampleAt(oldestIndex: number): number {
    if (oldestIndex < 0 || oldestIndex >= this.count) return 0;
    const start = (this.head - this.count + this.capacity) % this.capacity;
    const idx = (start + oldestIndex) % this.capacity;
    return this.samples[idx];
  }

  getStats(minFloorW = DEFAULT_ENERGY_GRAPH_FLOOR_W): EnergyGraphStats {
    const safeFloor = Number.isFinite(minFloorW) && minFloorW > 0 ? minFloorW : DEFAULT_ENERGY_GRAPH_FLOOR_W;
    if (this.count === 0) {
      return {
        currentW: this.lastWatts,
        peakW: 0,
        avgW: 0,
        yMaxW: Math.max(safeFloor, this.lastWatts * 1.15),
        count: 0,
      };
    }
    let peakW = 0;
    let sumW = 0;
    for (let i = 0; i < this.count; i++) {
      const v = this.getSampleAt(i);
      if (v > peakW) peakW = v;
      sumW += v;
    }
    const avgW = sumW / this.count;
    const latest = this.getSampleAt(this.count - 1);
    const yMaxW = Math.max(safeFloor, peakW * 1.15);
    return {
      currentW: Number.isFinite(latest) ? latest : 0,
      peakW: Number.isFinite(peakW) ? peakW : 0,
      avgW: Number.isFinite(avgW) ? avgW : 0,
      yMaxW: Number.isFinite(yMaxW) && yMaxW > 0 ? yMaxW : safeFloor,
      count: this.count,
    };
  }

  /**
   * Computes bounded [x, y] coordinates into caller-provided preallocated Float32Array
   * `[x0, y0, x1, y1, ...]` to avoid per-frame allocations. Returns number of points written.
   */
  writePlotCoords(
    outXY: Float32Array,
    width: number,
    height: number,
    padX = 2,
    padY = 3,
    minFloorW = DEFAULT_ENERGY_GRAPH_FLOOR_W
  ): number {
    if (this.count === 0 || outXY.length < 2) return 0;
    const safeW = Number.isFinite(width) && width > padX * 2 ? width : padX * 2 + 10;
    const safeH = Number.isFinite(height) && height > padY * 2 ? height : padY * 2 + 10;
    const innerW = safeW - padX * 2;
    const innerH = safeH - padY * 2;
    const { yMaxW } = this.getStats(minFloorW);
    const invYMax = yMaxW > 0 ? 1 / yMaxW : 1 / DEFAULT_ENERGY_GRAPH_FLOOR_W;
    const maxPts = Math.min(this.count, Math.floor(outXY.length / 2));
    const denom = Math.max(1, this.capacity - 1);

    for (let i = 0; i < maxPts; i++) {
      const val = this.getSampleAt(i);
      const xNorm = (this.capacity - this.count + i) / denom;
      const yNorm = Math.max(0, Math.min(1, val * invYMax));
      const px = padX + xNorm * innerW;
      const py = padY + (1 - yNorm) * innerH;
      outXY[i * 2] = Number.isFinite(px) ? px : padX;
      outXY[i * 2 + 1] = Number.isFinite(py) ? py : safeH - padY;
    }
    return maxPts;
  }
}

export class EnergyGraphModalState {
  expanded = false;

  toggle(): boolean {
    this.expanded = !this.expanded;
    return this.expanded;
  }

  open(): void {
    this.expanded = true;
  }

  close(): void {
    this.expanded = false;
  }

  handleEscape(): boolean {
    if (!this.expanded) return false;
    this.expanded = false;
    return true;
  }
}
