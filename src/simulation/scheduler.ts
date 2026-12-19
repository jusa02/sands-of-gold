export const SIM_TICK_RATE_PRESETS = [15, 20, 30, 60] as const;
export const DEFAULT_SIM_TICK_RATE_HZ = 20;
export const DEFAULT_MAX_FRAME_DELTA_MS = 100;

export interface SimSchedulerConfig {
  simHz: number;
  secondaryIntervalTicks: number;
  secondaryRadiusTiles: number;
  maxFrameDeltaMs: number;
  maxSubstepsPerFrame: number;
}

export interface SimProfileMetrics {
  simCoreMs: number;
  simSecondaryMs: number;
  renderTilesMs: number;
  renderOverlaysMs: number;
  activeCells: number;
  simTickRateHz?: number;
  actualSimHz?: number;
}

export const DEFAULT_SCHEDULER_CONFIG: SimSchedulerConfig = {
  simHz: DEFAULT_SIM_TICK_RATE_HZ,
  secondaryIntervalTicks: 4,
  secondaryRadiusTiles: 64,
  maxFrameDeltaMs: DEFAULT_MAX_FRAME_DELTA_MS,
  maxSubstepsPerFrame: 2,
};

export function clampSimTickRateHz(hz: number): number {
  if (!Number.isFinite(hz)) return DEFAULT_SIM_TICK_RATE_HZ;
  return Math.max(10, Math.min(120, Math.round(hz)));
}

export class SimScheduler {
  simHz: number;
  secondaryIntervalTicks: number;
  secondaryRadiusTiles: number;
  maxFrameDeltaMs: number;
  maxSubstepsPerFrame: number;
  tickCount = 0;
  coreTicks = 0;
  secondaryTicks = 0;

  constructor(config: Partial<SimSchedulerConfig> = {}) {
    this.simHz = clampSimTickRateHz(config.simHz ?? DEFAULT_SCHEDULER_CONFIG.simHz);
    this.secondaryIntervalTicks = Math.max(
      1,
      Math.floor(config.secondaryIntervalTicks ?? DEFAULT_SCHEDULER_CONFIG.secondaryIntervalTicks)
    );
    this.secondaryRadiusTiles = Math.max(
      8,
      config.secondaryRadiusTiles ?? DEFAULT_SCHEDULER_CONFIG.secondaryRadiusTiles
    );
    this.maxFrameDeltaMs = Math.max(
      16,
      config.maxFrameDeltaMs ?? DEFAULT_SCHEDULER_CONFIG.maxFrameDeltaMs
    );
    this.maxSubstepsPerFrame = Math.max(
      1,
      Math.floor(config.maxSubstepsPerFrame ?? DEFAULT_SCHEDULER_CONFIG.maxSubstepsPerFrame)
    );
  }

  setTickRateHz(hz: number): number {
    this.simHz = clampSimTickRateHz(hz);
    return this.simHz;
  }

  resetToDefaultTickRate(): number {
    this.simHz = DEFAULT_SIM_TICK_RATE_HZ;
    return this.simHz;
  }

  getFixedStepMs(): number {
    return 1000 / this.simHz;
  }

  computeAccumulatorSteps(
    accumulatorMs: number,
    frameDeltaMs: number,
    simSpeed = 1
  ): { nextAccumulatorMs: number; steps: number; clampedDeltaMs: number } {
    const safeDelta = Number.isFinite(frameDeltaMs) ? Math.max(0, frameDeltaMs) : 0;
    const clampedDeltaMs = Math.min(this.maxFrameDeltaMs, safeDelta);
    const speed = Number.isFinite(simSpeed) ? Math.max(0, simSpeed) : 1;
    let acc = (Number.isFinite(accumulatorMs) ? Math.max(0, accumulatorMs) : 0) + clampedDeltaMs * speed;

    const stepMs = this.getFixedStepMs();
    let steps = 0;
    while (acc >= stepMs && steps < this.maxSubstepsPerFrame) {
      acc -= stepMs;
      steps++;
    }
    if (steps >= this.maxSubstepsPerFrame && acc >= stepMs) {
      acc = 0; // Drop excess backlog cleanly instead of spiraling
    }
    return { nextAccumulatorMs: acc, steps, clampedDeltaMs };
  }

  advanceTick(): { runCore: true; runSecondary: boolean } {
    this.tickCount++;
    this.coreTicks++;
    const runSecondary = this.tickCount % this.secondaryIntervalTicks === 0;
    if (runSecondary) {
      this.secondaryTicks++;
    }
    return { runCore: true, runSecondary };
  }

  shouldRunSecondaryTile(
    tx: number,
    ty: number,
    playerTx: number,
    playerTy: number,
    isDirtyOrHot: boolean
  ): boolean {
    if (isDirtyOrHot) return true;
    const dx = tx - playerTx;
    const dy = ty - playerTy;
    return dx * dx + dy * dy <= this.secondaryRadiusTiles * this.secondaryRadiusTiles;
  }

  static formatDebugLine(m: SimProfileMetrics): string {
    const targetHz = m.simTickRateHz !== undefined ? `  simHz:${m.simTickRateHz}` : '';
    const actualHz = m.actualSimHz !== undefined ? `(${m.actualSimHz})` : '';
    return `simCore:${m.simCoreMs.toFixed(1)}ms  simSecondary:${m.simSecondaryMs.toFixed(1)}ms  renderTiles:${m.renderTilesMs.toFixed(1)}ms  renderOverlays:${m.renderOverlaysMs.toFixed(1)}ms  activeCells:${m.activeCells}${targetHz}${actualHz}`;
  }
}
