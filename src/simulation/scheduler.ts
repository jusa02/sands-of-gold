export interface SimSchedulerConfig {
  simHz: number;
  secondaryIntervalTicks: number;
  secondaryRadiusTiles: number;
}

export interface SimProfileMetrics {
  simCoreMs: number;
  simSecondaryMs: number;
  renderTilesMs: number;
  renderOverlaysMs: number;
  activeCells: number;
}

export const DEFAULT_SCHEDULER_CONFIG: SimSchedulerConfig = {
  simHz: 60,
  secondaryIntervalTicks: 4,
  secondaryRadiusTiles: 64,
};

export class SimScheduler {
  simHz: number;
  secondaryIntervalTicks: number;
  secondaryRadiusTiles: number;
  tickCount = 0;
  coreTicks = 0;
  secondaryTicks = 0;

  constructor(config: Partial<SimSchedulerConfig> = {}) {
    this.simHz = Math.max(10, Math.min(120, config.simHz ?? DEFAULT_SCHEDULER_CONFIG.simHz));
    this.secondaryIntervalTicks = Math.max(
      1,
      Math.floor(config.secondaryIntervalTicks ?? DEFAULT_SCHEDULER_CONFIG.secondaryIntervalTicks)
    );
    this.secondaryRadiusTiles = Math.max(
      8,
      config.secondaryRadiusTiles ?? DEFAULT_SCHEDULER_CONFIG.secondaryRadiusTiles
    );
  }

  getFixedStepMs(): number {
    return 1000 / this.simHz;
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
    return `simCore:${m.simCoreMs.toFixed(1)}ms  simSecondary:${m.simSecondaryMs.toFixed(1)}ms  renderTiles:${m.renderTilesMs.toFixed(1)}ms  renderOverlays:${m.renderOverlaysMs.toFixed(1)}ms  activeCells:${m.activeCells}`;
  }
}
