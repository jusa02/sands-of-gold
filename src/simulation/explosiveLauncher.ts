export const EXPLOSIVE_DAMAGE_TIERS = [1, 2, 3, 5, 10] as const;
export const EXPLOSIVE_AREA_TIERS = [2, 3, 4, 5] as const;
export const EXPLOSIVE_DAMAGE_COSTS = [0, 15, 35, 75, 150] as const;
export const EXPLOSIVE_AREA_COSTS = [0, 25, 60, 120] as const;

export interface ExplosiveBullet {
  x: number;
  y: number;
  vx: number;
  vy: number;
  damage: number;
  areaSize: number;
  life: number;
}

export interface ExplosiveLauncherState {
  damageLevel: number;
  areaLevel: number;
  cooldownS: number;
}

export interface ExplosionEvent {
  tx: number;
  ty: number;
  areaSize: number;
  damage: number;
  damagedCount: number;
  brokenCount: number;
}

export interface ExplosiveWorldQuery {
  tilesW: number;
  tilesH: number;
  tileSize: number;
  isSolidTile(tx: number, ty: number): boolean;
  damageTile(tx: number, ty: number, damage: number): { damaged: boolean; broken: boolean };
}

export class ExplosiveLauncherSystem {
  bullets: ExplosiveBullet[] = [];
  state: ExplosiveLauncherState = {
    damageLevel: 0,
    areaLevel: 0,
    cooldownS: 0,
  };
  readonly maxBullets: number;

  constructor(maxBullets = 64) {
    this.maxBullets = Math.max(8, maxBullets);
  }

  reset(): void {
    this.bullets = [];
    this.state = { damageLevel: 0, areaLevel: 0, cooldownS: 0 };
  }

  getDamage(): number {
    return EXPLOSIVE_DAMAGE_TIERS[this.state.damageLevel] ?? 1;
  }

  getAreaSize(): number {
    return EXPLOSIVE_AREA_TIERS[this.state.areaLevel] ?? 2;
  }

  getNextDamageCost(): number | null {
    const next = this.state.damageLevel + 1;
    return next < EXPLOSIVE_DAMAGE_TIERS.length ? EXPLOSIVE_DAMAGE_COSTS[next] : null;
  }

  getNextAreaCost(): number | null {
    const next = this.state.areaLevel + 1;
    return next < EXPLOSIVE_AREA_TIERS.length ? EXPLOSIVE_AREA_COSTS[next] : null;
  }

  upgradeDamage(currentGold: number): { upgraded: boolean; newGold: number; cost: number } {
    const cost = this.getNextDamageCost();
    if (cost === null || currentGold < cost) {
      return { upgraded: false, newGold: currentGold, cost: cost ?? 0 };
    }
    this.state.damageLevel += 1;
    return { upgraded: true, newGold: Math.max(0, currentGold - cost), cost };
  }

  upgradeArea(currentGold: number): { upgraded: boolean; newGold: number; cost: number } {
    const cost = this.getNextAreaCost();
    if (cost === null || currentGold < cost) {
      return { upgraded: false, newGold: currentGold, cost: cost ?? 0 };
    }
    this.state.areaLevel += 1;
    return { upgraded: true, newGold: Math.max(0, currentGold - cost), cost };
  }

  fire(originX: number, originY: number, targetX: number, targetY: number, speed = 260): boolean {
    if (this.state.cooldownS > 0) return false;
    if (this.bullets.length >= this.maxBullets) return false;
    if (!Number.isFinite(originX) || !Number.isFinite(originY) || !Number.isFinite(targetX) || !Number.isFinite(targetY)) {
      return false;
    }

    const dx = targetX - originX;
    const dy = targetY - originY;
    const dist = Math.hypot(dx, dy);
    const nx = dist > 1e-4 ? dx / dist : 1;
    const ny = dist > 1e-4 ? dy / dist : 0;

    this.bullets.push({
      x: originX,
      y: originY,
      vx: nx * speed,
      vy: ny * speed,
      damage: this.getDamage(),
      areaSize: this.getAreaSize(),
      life: 2.5,
    });
    this.state.cooldownS = 0.16;
    return true;
  }

  step(dt: number, world: ExplosiveWorldQuery): ExplosionEvent[] {
    const safeDt = Number.isFinite(dt) && dt > 0 ? Math.min(0.05, dt) : 0;
    if (this.state.cooldownS > 0) {
      this.state.cooldownS = Math.max(0, this.state.cooldownS - safeDt);
    }

    const explosions: ExplosionEvent[] = [];
    for (let i = this.bullets.length - 1; i >= 0; i--) {
      const b = this.bullets[i];
      b.life -= safeDt;
      if (b.life <= 0) {
        this.bullets.splice(i, 1);
        continue;
      }

      b.vy += 65 * safeDt;
      // Sub-step movement to prevent tunneling through 1-tile walls
      const steps = 2;
      const subDt = safeDt / steps;
      let hitTx = -1;
      let hitTy = -1;

      for (let s = 0; s < steps; s++) {
        b.x += b.vx * subDt;
        b.y += b.vy * subDt;

        const tx = Math.floor(b.x / world.tileSize);
        const ty = Math.floor(b.y / world.tileSize);
        if (tx < 0 || tx >= world.tilesW || ty < 0 || ty >= world.tilesH) {
          b.life = 0;
          break;
        }
        if (world.isSolidTile(tx, ty)) {
          hitTx = tx;
          hitTy = ty;
          break;
        }
      }

      if (hitTx >= 0 && hitTy >= 0) {
        const size = Math.max(1, b.areaSize);
        const offsetStart = -Math.floor((size - 1) / 2);
        let damagedCount = 0;
        let brokenCount = 0;

        for (let dy = 0; dy < size; dy++) {
          for (let dx = 0; dx < size; dx++) {
            const ix = hitTx + offsetStart + dx;
            const iy = hitTy + offsetStart + dy;
            if (ix < 0 || ix >= world.tilesW || iy < 0 || iy >= world.tilesH) continue;
            const res = world.damageTile(ix, iy, b.damage);
            if (res.damaged) damagedCount++;
            if (res.broken) brokenCount++;
          }
        }

        explosions.push({
          tx: hitTx,
          ty: hitTy,
          areaSize: size,
          damage: b.damage,
          damagedCount,
          brokenCount,
        });
        this.bullets.splice(i, 1);
      } else if (b.life <= 0) {
        this.bullets.splice(i, 1);
      }
    }

    return explosions;
  }
}
