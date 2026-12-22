import { SandEngine } from '../simulation/engine';
import { GRID_H, GRID_W } from '../simulation/machines';
import { MATERIALS, Material, MaterialState } from '../simulation/materials';
import { SPAWN_X, SPAWN_Y } from './worldgen';

export interface PlayerInput {
  left: boolean;
  right: boolean;
  jump: boolean;
  down: boolean;
}

export class Player {
  x = SPAWN_X;
  y = SPAWN_Y;
  vx = 0;
  vy = 0;
  readonly w = 5;
  readonly h = 9;

  facing: -1 | 1 = 1;
  onGround = false;
  inWater = false;
  jetActive = false;
  flightFuelS = 1.5;
  maxFlightS = 1.5;
  walkAnim = 0;

  reset(engine: SandEngine): void {
    this.x = SPAWN_X;
    this.y = SPAWN_Y;
    this.vx = 0;
    this.vy = 0;
    this.facing = 1;
    this.onGround = false;
    this.flightFuelS = this.maxFlightS;
    // Drop onto surface cleanly
    for (let y = 600; y < 880; y++) {
      if (this.isSolidForBody(engine, Math.floor(this.x), y + this.h)) {
        this.y = y - 2;
        break;
      }
    }
  }

  private isStaticSolid(engine: SandEngine, gx: number, gy: number): boolean {
    if (gx < 0 || gx >= GRID_W || gy < 0 || gy >= GRID_H) return true;
    if (engine.isSolidBlocked(gx, gy)) return true;
    return false;
  }

  private isSolidForBody(engine: SandEngine, gx: number, gy: number): boolean {
    if (this.isStaticSolid(engine, gx, gy)) return true;
    const mat = engine.getCell(gx, gy);
    return MATERIALS[mat].state === MaterialState.POWDER;
  }

  private collidesBody(engine: SandEngine, px: number, py: number): boolean {
    const x0 = Math.floor(px);
    const x1 = Math.floor(px + this.w - 0.01);
    const y0 = Math.floor(py);
    const y1 = Math.floor(py + this.h - 0.01);
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        // Static walls/machines always block full body; powders only block lower half so falling sand doesn't trap head
        if (this.isStaticSolid(engine, x, y)) return true;
        if (y >= y0 + 5 && this.isSolidForBody(engine, x, y)) return true;
      }
    }
    return false;
  }

  private checkWater(engine: SandEngine): boolean {
    const cx = Math.floor(this.x + this.w / 2);
    const cy = Math.floor(this.y + this.h / 2);
    return engine.getCell(cx, cy) === Material.WATER;
  }

  step(
    engine: SandEngine,
    input: PlayerInput,
    maxFlightS = 1.5,
    rechargeMult = 1.0,
    moveMult = 1.0,
    godMode = false
  ): void {
    this.inWater = this.checkWater(engine);
    this.maxFlightS = Math.max(0.5, Number.isFinite(maxFlightS) ? maxFlightS : 1.5);
    if (this.flightFuelS > this.maxFlightS) this.flightFuelS = this.maxFlightS;

    if (this.onGround || this.inWater) {
      this.flightFuelS = Math.min(this.maxFlightS, this.flightFuelS + (1 / 60) * 1.6 * rechargeMult);
    }

    const safeMoveMult = Number.isFinite(moveMult) ? Math.max(0.5, moveMult) : 1.0;
    const moveSpeed = (this.inWater ? 0.85 : 1.35) * safeMoveMult;
    let targetVx = 0;
    if (input.left) {
      targetVx -= moveSpeed;
      this.facing = -1;
    }
    if (input.right) {
      targetVx += moveSpeed;
      this.facing = 1;
    }

    this.vx += (targetVx - this.vx) * 0.35;
    if (Math.abs(this.vx) < 0.03 && targetVx === 0) this.vx = 0;

    if (Math.abs(this.vx) > 0.1 && this.onGround) {
      this.walkAnim += 0.25;
    } else if (this.onGround) {
      this.walkAnim = 0;
    }

    // Gravity & Jump / Jetpack
    const gravity = this.inWater ? 0.05 : 0.14;
    this.vy += gravity;

    this.jetActive = false;
    if (input.jump) {
      if (this.onGround) {
        this.vy = -2.35 * (1 + (safeMoveMult - 1) * 0.5);
        this.onGround = false;
      } else if (this.inWater) {
        this.vy = Math.max(this.vy - 0.18, -1.35);
      } else if (godMode || this.flightFuelS > 0) {
        // Jetpack boost
        this.vy = Math.max(this.vy - 0.23, -2.0);
        this.jetActive = true;
        if (!godMode) {
          this.flightFuelS = Math.max(0, this.flightFuelS - 1 / 60);
        }
      }
    } else if (input.down && this.inWater) {
      this.vy = Math.min(this.vy + 0.12, 1.5);
    }

    const maxFall = this.inWater ? 1.2 : 3.2;
    if (this.vy > maxFall) this.vy = maxFall;

    // Horizontal move with 3px slope step-up
    if (this.vx !== 0) {
      const nextX = this.x + this.vx;
      if (!this.collidesBody(engine, nextX, this.y)) {
        this.x = nextX;
      } else {
        // Try stepping up 1..3 pixels for smooth sand hill walking
        let stepped = false;
        for (let stepUp = 1; stepUp <= 3; stepUp++) {
          if (!this.collidesBody(engine, nextX, this.y - stepUp)) {
            this.x = nextX;
            this.y -= stepUp;
            stepped = true;
            break;
          }
        }
        if (!stepped) {
          this.vx = 0;
        }
      }
    }

    // Clamp X
    this.x = Math.max(1, Math.min(GRID_W - this.w - 1, this.x));

    // Vertical move
    const nextY = this.y + this.vy;
    if (!this.collidesBody(engine, this.x, nextY)) {
      this.y = nextY;
      this.onGround = false;
    } else {
      if (this.vy > 0) {
        // Snap onto ground
        while (!this.collidesBody(engine, this.x, this.y + 0.25)) {
          this.y += 0.25;
        }
        this.onGround = true;
      }
      this.vy = 0;
    }

    this.y = Math.max(1, Math.min(GRID_H - this.h - 1, this.y));
  }

  render(ctx: CanvasRenderingContext2D, offsetX: number, offsetY: number, z: number, tick: number): void {
    const sx = offsetX + this.x * z;
    const sy = offsetY + this.y * z;
    const pw = this.w * z;
    const ph = this.h * z;

    // Jetpack flame
    if (this.jetActive) {
      const flameH = (2.5 + ((tick * 7) % 3)) * z;
      const fx = this.facing === 1 ? sx - z * 0.4 : sx + pw - z * 1.1;
      ctx.fillStyle = (tick & 1) === 0 ? '#f97316' : '#facc15';
      ctx.fillRect(fx, sy + ph * 0.55, z * 1.5, flameH);
    }

    // Jetpack pack
    const packX = this.facing === 1 ? sx - z * 0.8 : sx + pw - z * 0.7;
    ctx.fillStyle = '#475569';
    ctx.fillRect(packX, sy + z * 3, z * 1.5, z * 3.5);

    // Legs (animated)
    const legShift = this.onGround ? Math.sin(this.walkAnim) * z * 0.9 : z * 0.5;
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(sx + z * 0.6 + legShift, sy + z * 6.5, z * 1.4, z * 2.5);
    ctx.fillRect(sx + pw - z * 2.0 - legShift, sy + z * 6.5, z * 1.4, z * 2.5);

    // Suit torso
    ctx.fillStyle = '#0284c7';
    ctx.fillRect(sx + z * 0.5, sy + z * 3.2, pw - z * 1.0, z * 3.5);

    // Helmet
    ctx.fillStyle = '#facc15';
    ctx.fillRect(sx + z * 0.4, sy, pw - z * 0.8, z * 3.2);

    // Glowing Visor
    ctx.fillStyle = '#38bdf8';
    const visorX = this.facing === 1 ? sx + pw - z * 2.2 : sx + z * 0.6;
    ctx.fillRect(visorX, sy + z * 1.0, z * 1.6, z * 1.2);
  }
}
