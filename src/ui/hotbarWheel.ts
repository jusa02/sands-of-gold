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
    if (
      target.closest(
        '.modal-card, .modal-backdrop, .wiki-sidebar, .wiki-content, .scrollable-pane, .terraria-craft-panel, .terraria-craft-list, .energy-graph-mini, .energy-graph-modal'
      )
    ) {
      return false;
    }
  }
  return true;
}

export interface CameraLike {
  x: number;
  y: number;
  zoom: number;
}

export function computeZoomedCamera(
  camera: CameraLike,
  deltaY: number,
  cursorScreenX: number,
  cursorScreenY: number,
  viewportW: number,
  viewportH: number,
  minZoom = 2.0,
  maxZoom = 12.0
): CameraLike {
  const safeZoom = Number.isFinite(camera.zoom) && camera.zoom > 0 ? camera.zoom : minZoom;
  const safeW = Number.isFinite(viewportW) && viewportW > 0 ? viewportW : 1;
  const safeH = Number.isFinite(viewportH) && viewportH > 0 ? viewportH : 1;
  if (!Number.isFinite(deltaY) || deltaY === 0) {
    return { x: camera.x, y: camera.y, zoom: Math.max(minZoom, Math.min(maxZoom, safeZoom)) };
  }

  const factor = deltaY < 0 ? 1.15 : 0.87;
  const nextZoom = Math.max(minZoom, Math.min(maxZoom, safeZoom * factor));
  const dxScreen = Number.isFinite(cursorScreenX) ? cursorScreenX - safeW / 2 : 0;
  const dyScreen = Number.isFinite(cursorScreenY) ? cursorScreenY - safeH / 2 : 0;

  const worldX = camera.x + dxScreen / safeZoom;
  const worldY = camera.y + dyScreen / safeZoom;

  return {
    x: worldX - dxScreen / nextZoom,
    y: worldY - dyScreen / nextZoom,
    zoom: nextZoom,
  };
}

export function resolveWheelAction(shiftKey: boolean, ctrlKey: boolean): 'zoom' | 'hotbar' {
  return shiftKey || ctrlKey ? 'zoom' : 'hotbar';
}
