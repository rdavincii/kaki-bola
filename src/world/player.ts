/**
 * The user's character in free roam: stick movement relative to the camera,
 * walk / run / sprint, smooth turning, sliding collision against the town.
 */
import type { AnimState, CharacterRig } from '../core/contracts';
import { angleDelta, damp } from '../core/gfx';
import type { ColliderWorld } from './collide';
import { BOUNDS } from './town';

export const PLAYER_RADIUS = 0.35;

/** A round dynamic obstacle (a character standing in town). */
export interface Blocker {
  x: number;
  z: number;
  r: number;
  active: boolean;
}

const DEAD_ZONE = 0.12;
const WALK_LIMIT = 3.1;
const STEP_MAX = 0.18;

export class RoamPlayer {
  x = 0;
  z = 0;
  yaw = 0;
  /** Ground speed actually achieved this frame, after collisions. */
  speed = 0;
  /** Unit direction of the current movement (valid while speed > 0). */
  dirX = 0;
  dirZ = 1;
  runSpeed = 5.0;
  sprintSpeed = 7.2;
  rig: CharacterRig | null = null;
  /** Called on each footfall with the current speed. */
  onStep: ((speed: number) => void) | null = null;

  private vx = 0;
  private vz = 0;
  private anim: AnimState | null = null;
  private stride = 0;
  private pos = { x: 0, z: 0 };

  place(x: number, z: number, yaw: number): void {
    this.x = x;
    this.z = z;
    this.yaw = yaw;
    this.vx = 0;
    this.vz = 0;
    this.speed = 0;
    this.stride = 0;
    this.anim = null;
    this.syncRig();
  }

  /**
   * Nudge out of anything solid (used after spawning on a saved position).
   * Returns false when the position is still not free and should not be used.
   */
  settle(world: ColliderWorld): boolean {
    this.pos.x = this.x;
    this.pos.z = this.z;
    world.resolve(this.pos, PLAYER_RADIUS);
    this.x = Math.min(BOUNDS.x1, Math.max(BOUNDS.x0, this.pos.x));
    this.z = Math.min(BOUNDS.z1, Math.max(BOUNDS.z0, this.pos.z));
    this.syncRig();
    return !world.overlaps(this.x, this.z, PLAYER_RADIUS - 0.02);
  }

  /** Turn toward a point (used while talking). */
  faceToward(tx: number, tz: number, dt: number): void {
    const dx = tx - this.x;
    const dz = tz - this.z;
    if (dx * dx + dz * dz < 0.01) return;
    this.yaw += angleDelta(this.yaw, Math.atan2(dx, dz)) * damp(9, dt);
  }

  /**
   * @param mx stick right (+1) / left (-1)
   * @param my stick forward (+1) / back (-1)
   * @param camYaw direction the camera looks, yaw convention
   * @param frozen true while a modal is open: no input, stand idle
   */
  update(
    dt: number,
    mx: number,
    my: number,
    sprint: boolean,
    camYaw: number,
    world: ColliderWorld,
    blockers: readonly Blocker[],
    frozen: boolean,
  ): void {
    let m = frozen ? 0 : Math.hypot(mx, my);
    if (m > 1) m = 1;
    let wantX = 0;
    let wantZ = 0;
    let target = 0;
    if (m > DEAD_ZONE) {
      const fx = Math.sin(camYaw);
      const fz = Math.cos(camYaw);
      // Screen right for a camera looking along (fx, fz).
      let dx = fx * my - fz * mx;
      let dz = fz * my + fx * mx;
      const l = Math.hypot(dx, dz) || 1;
      dx /= l;
      dz /= l;
      const amount = (m - DEAD_ZONE) / (1 - DEAD_ZONE);
      target = sprint && amount > 0.35 ? this.sprintSpeed : amount * this.runSpeed;
      wantX = dx * target;
      wantZ = dz * target;
      this.yaw += angleDelta(this.yaw, Math.atan2(dx, dz)) * damp(13, dt);
    }

    if (frozen) {
      this.vx = 0;
      this.vz = 0;
    } else {
      const k = damp(target > 0 ? 11 : 15, dt);
      this.vx += (wantX - this.vx) * k;
      this.vz += (wantZ - this.vz) * k;
    }

    const v = Math.hypot(this.vx, this.vz);
    let moved = 0;
    if (v > 0.02) {
      const sx = this.x;
      const sz = this.z;
      const steps = Math.max(1, Math.ceil((v * dt) / STEP_MAX));
      const h = dt / steps;
      const p = this.pos;
      p.x = this.x;
      p.z = this.z;
      for (let s = 0; s < steps; s++) {
        const lastX = p.x;
        const lastZ = p.z;
        p.x += this.vx * h;
        p.z += this.vz * h;
        world.resolve(p, PLAYER_RADIUS);
        for (let i = 0; i < blockers.length; i++) {
          const b = blockers[i];
          if (!b.active) continue;
          const dx = p.x - b.x;
          const dz = p.z - b.z;
          const rr = PLAYER_RADIUS + b.r;
          const d2 = dx * dx + dz * dz;
          if (d2 >= rr * rr) continue;
          const d = Math.sqrt(d2);
          if (d < 1e-4) {
            p.x += rr;
          } else {
            p.x += (dx / d) * (rr - d);
            p.z += (dz / d) * (rr - d);
          }
        }
        if (p.x < BOUNDS.x0) p.x = BOUNDS.x0;
        else if (p.x > BOUNDS.x1) p.x = BOUNDS.x1;
        if (p.z < BOUNDS.z0) p.z = BOUNDS.z0;
        else if (p.z > BOUNDS.z1) p.z = BOUNDS.z1;
        // Squeezed into a gap too narrow to stand in (two props, or a character and a wall):
        // stay where we were. The last position was free, so the player can always walk away.
        if (world.overlaps(p.x, p.z, PLAYER_RADIUS - 0.02)) {
          p.x = lastX;
          p.z = lastZ;
          break;
        }
      }
      this.x = p.x;
      this.z = p.z;
      const mdx = this.x - sx;
      const mdz = this.z - sz;
      moved = Math.hypot(mdx, mdz);
      if (moved > 1e-5) {
        this.dirX = mdx / moved;
        this.dirZ = mdz / moved;
      }
    } else {
      this.vx = 0;
      this.vz = 0;
    }

    const measured = dt > 0 ? moved / dt : 0;
    this.speed += (measured - this.speed) * damp(16, dt);
    if (this.speed < 0.02) this.speed = 0;

    // Animation follows what the feet are really doing, so running into a wall slows the legs.
    const s = this.speed;
    const next: AnimState =
      s < 0.3 ? 'idle' : s < WALK_LIMIT ? 'walk' : s < this.runSpeed + 0.7 ? 'run' : 'sprint';
    if (this.rig) {
      if (next !== this.anim) {
        this.rig.setState(next);
        this.anim = next;
      }
      this.syncRig();
      this.rig.update(dt);
    }

    // Footfalls.
    if (s > 0.6) {
      this.stride += moved;
      const stride = s < WALK_LIMIT ? 0.72 : s < this.runSpeed + 0.7 ? 1.25 : 1.55;
      if (this.stride >= stride) {
        this.stride = 0;
        if (this.onStep) this.onStep(s);
      }
    } else {
      this.stride = 0;
    }
  }

  /** Force the looping animation to be re-sent (after a one-shot or a talk pose). */
  resetAnim(): void {
    this.anim = null;
  }

  private syncRig(): void {
    if (!this.rig) return;
    this.rig.root.position.set(this.x, 0, this.z);
    this.rig.root.rotation.y = this.yaw;
  }
}
