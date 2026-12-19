export function computeNextHotbarIndex(currentIndex: number, deltaY: number, slotCount = 10): number {
  if (!Number.isFinite(deltaY) || deltaY === 0 || slotCount <= 0) {
    return ((currentIndex % slotCount) + slotCount) % slotCount;
  }
  const step = deltaY > 0 ? 1 : -1;
  return (((currentIndex + step) % slotCount) + slotCount) % slotCount;
}

export interface WheelTargetLike {
  closest?: (selector: string) => unknown;
}

export function shouldScrollHotbarForWheelTarget(
  target: WheelTargetLike | null | undefined,
  modalOpen: boolean
): boolean {
  if (modalOpen) return false;
  if (target && typeof target.closest === 'function') {
    if (target.closest('.modal-card, .modal-backdrop, .wiki-sidebar, .wiki-content, .scrollable-pane')) {
      return false;
    }
  }
  return true;
}
