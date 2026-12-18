export interface CameraViewport {
  /** Visible world bounds in simulation pixels */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  tileSize: number;
  viewPaddingTiles: number;
}

export interface AnimatedVisualEntity {
  id: string;
  /** Tile coordinates in world grid */
  tx: number;
  ty: number;
  animTime: number;
  frameIndex: number;
  frameCount: number;
  frameDuration: number;
  glowPhase: number;
  emitterCooldown: number;
  emittedParticles: number;
  paused: boolean;
}

export function createCameraViewport(
  camX: number,
  camY: number,
  viewportW: number,
  viewportH: number,
  zoom: number,
  tileSize = 4,
  viewPaddingTiles = 3
): CameraViewport {
  const z = Math.max(0.1, Number.isFinite(zoom) ? zoom : 1);
  const halfW = viewportW / (2 * z);
  const halfH = viewportH / (2 * z);
  return {
    x0: camX - halfW,
    y0: camY - halfH,
    x1: camX + halfW,
    y1: camY + halfH,
    tileSize: Math.max(1, tileSize),
    viewPaddingTiles: Math.max(0, viewPaddingTiles),
  };
}

export function isPointInViewport(wx: number, wy: number, vp: CameraViewport): boolean {
  const padPx = vp.viewPaddingTiles * vp.tileSize;
  return wx >= vp.x0 - padPx && wx <= vp.x1 + padPx && wy >= vp.y0 - padPx && wy <= vp.y1 + padPx;
}

export function isTileInViewport(tx: number, ty: number, vp: CameraViewport): boolean {
  const tx0 = Math.floor(vp.x0 / vp.tileSize) - vp.viewPaddingTiles;
  const ty0 = Math.floor(vp.y0 / vp.tileSize) - vp.viewPaddingTiles;
  const tx1 = Math.ceil(vp.x1 / vp.tileSize) + vp.viewPaddingTiles;
  const ty1 = Math.ceil(vp.y1 / vp.tileSize) + vp.viewPaddingTiles;
  return tx >= tx0 && tx <= tx1 && ty >= ty0 && ty <= ty1;
}

/**
 * Manages visual-only animation state (sprite frames, glow/flicker, particle emitters)
 * separately from core simulation physics so off-screen entities pause cleanly
 * outside the camera margin without affecting temperature, pressure, or timers.
 */
export class VisualAnimationManager {
  private readonly entities = new Map<string, AnimatedVisualEntity>();
  activeCount = 0;
  culledCount = 0;

  register(
    id: string,
    tx: number,
    ty: number,
    frameCount = 4,
    frameDuration = 0.12
  ): AnimatedVisualEntity {
    const existing = this.entities.get(id);
    if (existing) {
      existing.tx = tx;
      existing.ty = ty;
      return existing;
    }
    const entity: AnimatedVisualEntity = {
      id,
      tx,
      ty,
      animTime: 0,
      frameIndex: 0,
      frameCount: Math.max(1, frameCount),
      frameDuration: Math.max(0.01, frameDuration),
      glowPhase: 0,
      emitterCooldown: 0,
      emittedParticles: 0,
      paused: true,
    };
    this.entities.set(id, entity);
    return entity;
  }

  get(id: string): AnimatedVisualEntity | undefined {
    return this.entities.get(id);
  }

  remove(id: string): void {
    this.entities.delete(id);
  }

  clear(): void {
    this.entities.clear();
    this.activeCount = 0;
    this.culledCount = 0;
  }

  stepVisuals(dt: number, vp: CameraViewport): void {
    const safeDt = Number.isFinite(dt) && dt > 0 ? Math.min(0.1, dt) : 0;
    let active = 0;
    let culled = 0;

    for (const entity of this.entities.values()) {
      if (!isTileInViewport(entity.tx, entity.ty, vp)) {
        entity.paused = true;
        culled++;
        continue;
      }

      entity.paused = false;
      active++;
      if (safeDt <= 0) continue;

      entity.animTime += safeDt;
      entity.frameIndex = Math.floor(entity.animTime / entity.frameDuration) % entity.frameCount;
      entity.glowPhase = (entity.glowPhase + safeDt * 4.5) % (Math.PI * 2);

      entity.emitterCooldown -= safeDt;
      if (entity.emitterCooldown <= 0) {
        entity.emitterCooldown = 0.15;
        entity.emittedParticles++;
      }
    }

    this.activeCount = active;
    this.culledCount = culled;
  }
}
