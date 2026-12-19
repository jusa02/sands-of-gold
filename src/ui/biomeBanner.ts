export const BIOME_DISPLAY_NAMES: Record<string, string> = {
  SAFE_START: 'Baseline',
  TOXIC_WASTELAND: 'Toxic Wasteland',
  FROZEN_TUNDRA: 'Frozen Tundra',
  DEEP_CORRUPTION: 'Deep Corruption',
  ABYSSAL_GEOTHERMAL: 'Abyssal Geothermal',
};

export interface BiomeBannerSnapshot {
  visible: boolean;
  title: string;
  opacity: number;
}

/**
 * Pure controller for the Terraria-style centered biome entry banner:
 * - Triggers only when currentBiomeId !== previousBiomeId
 * - Holds at full opacity (1.0) for holdDurationS (default 2.0s)
 * - Smoothly fades out over fadeDurationS (default 0.6s) before hiding
 * - Replaces/restarts cleanly if another biome is entered mid-banner
 * - Uses unscaled UI dt so pausing/speed changes never leave a stuck banner
 */
export class BiomeBannerController {
  previousBiomeId: string | null = null;
  activeTitle: string | null = null;
  elapsedS = 0;
  readonly holdDurationS: number;
  readonly fadeDurationS: number;

  constructor(holdDurationS = 2.0, fadeDurationS = 0.6) {
    this.holdDurationS = Math.max(0.1, Number.isFinite(holdDurationS) ? holdDurationS : 2.0);
    this.fadeDurationS = Math.max(0.05, Number.isFinite(fadeDurationS) ? fadeDurationS : 0.6);
  }

  reset(): void {
    this.previousBiomeId = null;
    this.activeTitle = null;
    this.elapsedS = 0;
  }

  /**
   * Checks current biome against previousBiomeId.
   * Returns true if a new biome banner was triggered.
   */
  onBiomeSample(biomeId: string, customTitle?: string): boolean {
    if (!biomeId || biomeId === this.previousBiomeId) return false;
    this.previousBiomeId = biomeId;
    this.activeTitle = customTitle ?? BIOME_DISPLAY_NAMES[biomeId] ?? biomeId;
    this.elapsedS = 0;
    return true;
  }

  step(dtUnscaledS: number): BiomeBannerSnapshot {
    if (!this.activeTitle) {
      return { visible: false, title: '', opacity: 0 };
    }
    const safeDt = Number.isFinite(dtUnscaledS) && dtUnscaledS > 0 ? Math.min(0.25, dtUnscaledS) : 0;
    this.elapsedS += safeDt;

    if (this.elapsedS < this.holdDurationS) {
      return { visible: true, title: this.activeTitle, opacity: 1 };
    }

    const fadeElapsed = this.elapsedS - this.holdDurationS;
    if (fadeElapsed < this.fadeDurationS) {
      const opacity = Math.max(0, Math.min(1, 1 - fadeElapsed / this.fadeDurationS));
      return { visible: true, title: this.activeTitle, opacity };
    }

    this.activeTitle = null;
    return { visible: false, title: '', opacity: 0 };
  }
}
