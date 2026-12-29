export const WIRE_OVERLAY_DIM_ALPHA = 0.3;
export const WIRE_OVERLAY_NORMAL_ALPHA = 1.0;

export interface WireItemTag {
  itemId?: string;
  isCable?: boolean;
  wiringLayer?: boolean;
}

export function isWireToolActive(
  activeTool: string,
  activeItem?: WireItemTag | null
): boolean {
  if (activeTool === 'COPPER_WIRE') return true;
  if (!activeItem) return false;
  return Boolean(
    activeItem.isCable ||
      activeItem.wiringLayer ||
      activeItem.itemId === 'copper_wire'
  );
}

/**
 * Smoothly interpolates world opacity between normal (1.0) and wire-mode dimmed (0.3).
 */
export function stepWireOverlayAlpha(
  currentAlpha: number,
  wireModeActive: boolean,
  dtSec: number
): number {
  const safeCur = Number.isFinite(currentAlpha)
    ? Math.max(WIRE_OVERLAY_DIM_ALPHA, Math.min(WIRE_OVERLAY_NORMAL_ALPHA, currentAlpha))
    : WIRE_OVERLAY_NORMAL_ALPHA;
  const target = wireModeActive ? WIRE_OVERLAY_DIM_ALPHA : WIRE_OVERLAY_NORMAL_ALPHA;
  const safeDt = Number.isFinite(dtSec) && dtSec > 0 ? Math.min(0.25, dtSec) : 1 / 60;
  const blend = Math.min(1, safeDt * 12);
  const next = safeCur + (target - safeCur) * blend;
  return Math.abs(next - target) < 0.005 ? target : next;
}
