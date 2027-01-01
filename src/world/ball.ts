/**
 * The loose football on the kampung court: the "kick about for fun" toy.
 * Run into it to dribble, press shoot to strike it. It bounces off the fences,
 * the low wall, the goal nets and anything else solid in town.
 */
import { BALL_RADIUS, type BallRig } from '../core/contracts';
import type { ColliderWorld } from './collide';
import { PLAYER_RADIUS, type Blocker, type RoamPlayer } from './player';
import { BALL_HOME, BOUNDS, COURT, type GoalZone } from './town';

const R = BALL_RADIUS;
const GRAVITY = 17;
const STEP_MAX = 0.12;
/** The shoot button reaches a ball this close. */
export const KICK_RANGE = 1.45;

export interface BallEvents {
  kick(power: number): void;
  touch(): void;
  bounce(speed: number): void;
  goal(): void;
}

export class LooseBall {
  x = BALL_HOME.x;
  y = R;
  z = BALL_HOME.z;
  rig: BallRig | null = null;

  private vx = 0;
  private vy = 0;
  private vz = 0;
  private p = { x: 0, z: 0 };
  private sinceTouch = 99;
  private touchCooldown = 0;
  private kickCooldown = 0;
  /** Counts down after a goal, then the ball goes back to its spot. */
  private resetTimer = -1;
  private strayTime = 0;
  private bounceCooldown = 0;

  reset(): void {
    this.x = BALL_HOME.x;
    this.y = R;
    this.z = BALL_HOME.z;
    this.vx = 0;
    this.vy = 0;
    this.vz = 0;
    this.resetTimer = -1;
    this.strayTime = 0;
    this.sinceTouch = 99;
    this.syncRig(0, 0);
  }

  /** Horizontal distance to a point. */
  distanceTo(x: number, z: number): number {
    return Math.hypot(this.x - x, this.z - z);
  }

  update(
    dt: number,
    player: RoamPlayer,
    shootPressed: boolean,
    world: ColliderWorld,
    goals: readonly GoalZone[],
    blockers: readonly Blocker[],
    fx: BallEvents,
  ): void {
    const startX = this.x;
    const startZ = this.z;
    this.sinceTouch += dt;
    this.touchCooldown -= dt;
    this.kickCooldown -= dt;
    this.bounceCooldown -= dt;

    /* The player's feet. */
    const dx = this.x - player.x;
    const dz = this.z - player.z;
    const d = Math.hypot(dx, dz);
    const fxDir = Math.sin(player.yaw);
    const fzDir = Math.cos(player.yaw);
    if (shootPressed && this.kickCooldown <= 0 && this.y < 1.1 && d < KICK_RANGE) {
      // A clean strike: along the player's facing, bent a little toward where the ball really is.
      const inFront = d > 0.05 ? (dx * fxDir + dz * fzDir) / d : 1;
      if (inFront > -0.25 || d < 0.7) {
        let kx = fxDir;
        let kz = fzDir;
        if (d > 0.05 && inFront > 0.2) {
          kx = fxDir * 0.8 + (dx / d) * 0.2;
          kz = fzDir * 0.8 + (dz / d) * 0.2;
          const l = Math.hypot(kx, kz) || 1;
          kx /= l;
          kz /= l;
        }
        const power = 13.5 + Math.min(player.speed, 7.5) * 0.7;
        this.vx = kx * power;
        this.vz = kz * power;
        this.vy = 4.4;
        this.kickCooldown = 0.45;
        this.touchCooldown = 0.2;
        this.sinceTouch = 0;
        fx.kick(power);
      }
    } else if (d < PLAYER_RADIUS + R + 0.03 && this.y < 0.75) {
      // Dribble: the ball is knocked a little ahead of a moving player.
      let nx = fxDir;
      let nz = fzDir;
      if (d > 1e-4) {
        nx = dx / d;
        nz = dz / d;
      }
      const sep = PLAYER_RADIUS + R + 0.03;
      this.x = player.x + nx * sep;
      this.z = player.z + nz * sep;
      // Pinned between the feet and a wall, the wall wins: the ball never sinks into it.
      const q = this.p;
      q.x = this.x;
      q.z = this.z;
      if (world.resolve(q, R, this.y - R * 0.5)) {
        this.x = q.x;
        this.z = q.z;
      }
      if (player.speed > 0.5) {
        let tx = player.dirX * 0.78 + nx * 0.22;
        let tz = player.dirZ * 0.78 + nz * 0.22;
        const l = Math.hypot(tx, tz) || 1;
        tx /= l;
        tz /= l;
        const push = player.speed * 1.16 + 1.1;
        if (this.vx * tx + this.vz * tz < push) {
          this.vx = tx * push;
          this.vz = tz * push;
        }
        if (this.touchCooldown <= 0) {
          this.touchCooldown = 0.28;
          fx.touch();
        }
      } else {
        // Standing in its way: the ball just stops against the feet.
        const vn = this.vx * nx + this.vz * nz;
        if (vn < 0) {
          this.vx -= 1.3 * vn * nx;
          this.vz -= 1.3 * vn * nz;
        }
      }
      this.sinceTouch = 0;
    }

    /* Flight, rolling and bouncing, in small steps so a hard shot cannot tunnel through a fence. */
    const speed = Math.hypot(this.vx, this.vy, this.vz);
    if (speed > 0.01 || this.y > R + 0.001) {
      const steps = Math.max(1, Math.min(12, Math.ceil((speed * dt) / STEP_MAX)));
      const h = dt / steps;
      const p = this.p;
      for (let s = 0; s < steps; s++) {
        const airborne = this.y > R + 0.001 || this.vy > 0;
        if (airborne) this.vy -= GRAVITY * h;
        this.x += this.vx * h;
        this.y += this.vy * h;
        this.z += this.vz * h;

        if (this.y <= R) {
          this.y = R;
          if (this.vy < -1.6) {
            if (this.bounceCooldown <= 0) {
              fx.bounce(-this.vy);
              this.bounceCooldown = 0.08;
            }
            this.vy = -this.vy * 0.52;
            this.vx *= 0.9;
            this.vz *= 0.9;
          } else {
            this.vy = 0;
          }
        }
        if (this.y <= R + 0.001 && this.vy === 0) {
          // Rolling resistance on concrete.
          const hs = Math.hypot(this.vx, this.vz);
          if (hs > 0) {
            const drop = (1.5 + hs * 0.42) * h;
            const k = hs > drop ? (hs - drop) / hs : 0;
            this.vx *= k;
            this.vz *= k;
          }
        }

        p.x = this.x;
        p.z = this.z;
        if (world.resolve(p, R, this.y - R * 0.5)) {
          const nx = world.hitNx;
          const nz = world.hitNz;
          const vn = this.vx * nx + this.vz * nz;
          if (vn < 0) {
            this.vx -= 1.62 * vn * nx;
            this.vz -= 1.62 * vn * nz;
            this.vx *= 0.94;
            this.vz *= 0.94;
            if (vn < -2.2 && this.bounceCooldown <= 0) {
              fx.bounce(-vn);
              this.bounceCooldown = 0.08;
            }
          }
          this.x = p.x;
          this.z = p.z;
        }
        for (let i = 0; i < blockers.length; i++) {
          const b = blockers[i];
          if (!b.active || this.y > 1.7) continue;
          const bx = this.x - b.x;
          const bz = this.z - b.z;
          const rr = b.r + R;
          const d2 = bx * bx + bz * bz;
          if (d2 >= rr * rr || d2 < 1e-8) continue;
          const bd = Math.sqrt(d2);
          const nx = bx / bd;
          const nz = bz / bd;
          this.x = b.x + nx * rr;
          this.z = b.z + nz * rr;
          const vn = this.vx * nx + this.vz * nz;
          if (vn < 0) {
            this.vx -= 1.35 * vn * nx;
            this.vz -= 1.35 * vn * nz;
          }
        }

        // In the net: the mesh kills the pace.
        if (this.inGoal(goals)) {
          const k = Math.exp(-7 * h);
          this.vx *= k;
          this.vz *= k;
          if (this.resetTimer < 0) {
            this.resetTimer = 1.9;
            if (this.sinceTouch < 8) fx.goal();
          }
        }
      }
    }

    /* Housekeeping: back to the spot after a goal, or when it has strayed and nobody is watching. */
    if (this.resetTimer >= 0) {
      this.resetTimer -= dt;
      if (this.resetTimer < 0) this.reset();
    }
    const out =
      this.x < BOUNDS.x0 - 0.5 || this.x > BOUNDS.x1 + 0.3 || this.z < BOUNDS.z0 - 0.5 || this.z > BOUNDS.z1 + 0.5;
    if (out) {
      this.reset();
    } else {
      const offCourt =
        this.x < COURT.x0 - 6 || this.x > COURT.x1 + 6 || this.z < COURT.z0 - 8 || this.z > COURT.z1 + 6;
      const resting = Math.abs(this.vx) + Math.abs(this.vz) < 0.2 && this.y <= R + 0.01;
      if (offCourt && resting && d > 14) {
        this.strayTime += dt;
        if (this.strayTime > 5) this.reset();
      } else {
        this.strayTime = 0;
      }
    }

    this.syncRig(this.x - startX, this.z - startZ);
  }

  private inGoal(goals: readonly GoalZone[]): boolean {
    for (let i = 0; i < goals.length; i++) {
      const g = goals[i];
      if (this.z <= g.z0 || this.z >= g.z1 || this.y >= g.h) continue;
      const depth = (this.x - g.x) * g.side;
      if (depth > R * 0.9 && depth < g.depth + 0.2) return true;
    }
    return false;
  }

  private syncRig(dx: number, dz: number): void {
    if (!this.rig) return;
    this.rig.root.position.set(this.x, this.y, this.z);
    if (dx !== 0 || dz !== 0) this.rig.roll(dx, dz);
  }
}
