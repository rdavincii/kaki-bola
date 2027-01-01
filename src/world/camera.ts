/**
 * Third-person follow camera for free roam.
 * Sits behind and above the player, turns with the look input, drifts back behind
 * the player while they run, and pulls in so it never ends up inside a building
 * or behind a character who is standing in the way.
 */
import type * as THREE from 'three';
import { angleDelta, clamp, damp } from '../core/gfx';
import type { ColliderWorld } from './collide';
import type { Blocker } from './player';

const DIST = 5.8;
/** With the player's back to a wall the camera comes right in over their head. */
const MIN_DIST = 0.06;
/** The camera keeps this far from walls. */
const WALL_PAD = 0.25;
const HEIGHT_NEAR = 2.3;
const HEIGHT_FAR = 2.85;
const LOOK_HEIGHT = 1.3;
/** Seconds after the last manual look before the camera starts drifting behind the player. */
const DRIFT_DELAY = 0.9;

/*
 * Characters between the camera and the player. The camera is above head height, so only
 * someone within BODY_FAR of the player hides them; further back the view passes overhead.
 */
/** Half the width a standing character takes out of the view. */
const BODY_RADIUS = 0.45;
/** The effect fades in over this much sideways distance, so nobody pops into the way. */
const BODY_SOFT = 0.3;
/** Closer to the focus than this is the player's own space. */
const BODY_NEAR = 0.6;
const BODY_FAR = 4.1;
/** ...and fades in over the last stretch before BODY_FAR. */
const BODY_FADE = 0.8;
/** The camera stops this far in front of the character. */
const BODY_PAD = 0.35;
const NO_BLOCKERS: readonly Blocker[] = [];

/*
 * Trunks, gate pillars and columns (ColliderWorld.posts) reach up past the camera, so they
 * hide the player at any distance: no BODY_FAR for them.
 */
/** Half the width of the player that has to stay in view beside a post. */
const POST_VIEW = 0.12;
const POST_SOFT = 0.3;
/** The camera stops this far in front of the post. More than the near plane. */
const POST_PAD = 0.3;
/** Thinner than this (lamp posts, roof posts) only matters right in front of the lens. */
const POST_THIN = 0.15;
const POST_LENS = 1.6;
const POST_LENS_FADE = 0.5;

export class RoamCamera {
  /** Direction the camera looks, yaw convention (0 = +Z). */
  yaw = 0;
  private dist = DIST;
  private fx = 0;
  private fz = 0;
  private sinceLook = 10;

  constructor(private readonly camera: THREE.PerspectiveCamera) {}

  /** Jump straight behind the player (on spawn). */
  snap(x: number, z: number, yaw: number, world: ColliderWorld, people: readonly Blocker[] = NO_BLOCKERS): void {
    this.yaw = yaw;
    this.fx = x;
    this.fz = z;
    this.sinceLook = 10;
    this.dist = DIST;
    this.place(world, people, 1);
  }

  update(
    dt: number,
    px: number,
    pz: number,
    playerYaw: number,
    playerSpeed: number,
    lookX: number,
    world: ColliderWorld,
    people: readonly Blocker[] = NO_BLOCKERS,
  ): void {
    if (lookX !== 0) {
      this.yaw += lookX;
      this.sinceLook = 0;
    } else {
      this.sinceLook += dt;
    }

    // Lazy follow: swing round behind a running player, unless they run at the camera.
    if (this.sinceLook > DRIFT_DELAY && playerSpeed > 1.2) {
      const d = angleDelta(this.yaw, playerYaw);
      if (Math.abs(d) < 2.5) this.yaw += d * damp(0.5 + playerSpeed * 0.14, dt);
    }
    if (this.yaw > Math.PI * 2 || this.yaw < -Math.PI * 2) this.yaw %= Math.PI * 2;

    const f = damp(22, dt);
    this.fx += (px - this.fx) * f;
    this.fz += (pz - this.fz) * f;
    // The focus trails the player and can cut a corner through a building: pull it back out.
    // (The player itself is never closer than its own radius to anything solid.)
    if (world.blocksCamera(this.fx, this.fz, WALL_PAD + 0.02)) {
      let t = 0.25;
      let qx = this.fx;
      let qz = this.fz;
      for (; t < 1; t += 0.25) {
        qx = this.fx + (px - this.fx) * t;
        qz = this.fz + (pz - this.fz) * t;
        if (!world.blocksCamera(qx, qz, WALL_PAD + 0.02)) break;
      }
      if (t >= 1) {
        qx = px;
        qz = pz;
      }
      this.fx = qx;
      this.fz = qz;
    }
    this.place(world, people, dt);
  }

  /**
   * How far back the camera may sit before a character stands between it and the player.
   * `bx, bz` is the unit direction from the focus to the camera.
   */
  private bodyLimit(people: readonly Blocker[], bx: number, bz: number): number {
    let limit = DIST;
    for (let i = 0; i < people.length; i++) {
      const b = people[i];
      if (!b.active) continue;
      const dx = b.x - this.fx;
      const dz = b.z - this.fz;
      const along = dx * bx + dz * bz;
      if (along <= BODY_NEAR || along >= BODY_FAR) continue;
      const side = Math.sqrt(Math.max(0, dx * dx + dz * dz - along * along));
      if (side >= BODY_RADIUS + BODY_SOFT) continue;
      // 1 = squarely in the way, 0 = only just mattering: the limit moves without a jump.
      const weight =
        clamp((BODY_RADIUS + BODY_SOFT - side) / BODY_SOFT, 0, 1) * clamp((BODY_FAR - along) / BODY_FADE, 0, 1);
      const stop = Math.max(MIN_DIST, along - BODY_RADIUS - BODY_PAD);
      const want = DIST + (stop - DIST) * weight;
      if (want < limit) limit = want;
    }
    return limit;
  }

  /** The same for trunks and pillars. */
  private postLimit(world: ColliderWorld, bx: number, bz: number): number {
    let limit = DIST;
    const posts = world.posts;
    for (let i = 0; i < posts.length; i++) {
      const p = posts[i];
      const dx = p.x - this.fx;
      const dz = p.z - this.fz;
      const along = dx * bx + dz * bz;
      const stop = along - p.r - POST_PAD;
      if (along <= 0.3 || stop >= limit) continue;
      const side = Math.sqrt(Math.max(0, dx * dx + dz * dz - along * along));
      const clear = p.r + POST_VIEW + POST_SOFT - side;
      if (clear <= 0) continue;
      let weight = clamp(clear / POST_SOFT, 0, 1);
      if (p.r < POST_THIN) weight *= clamp((along - DIST + POST_LENS) / POST_LENS_FADE, 0, 1);
      const want = DIST + (Math.max(MIN_DIST, stop) - DIST) * weight;
      if (want < limit) limit = want;
    }
    return limit;
  }

  private place(world: ColliderWorld, people: readonly Blocker[], dt: number): void {
    const sx = Math.sin(this.yaw);
    const sz = Math.cos(this.yaw);
    const bx = -sx;
    const bz = -sz;
    // One ray up the middle and one at each shoulder, so corners do not clip the view.
    const rx = -sz * 0.28;
    const rz = sx * 0.28;
    const reach = DIST + 0.4;
    let hit = world.camRay(this.fx, this.fz, bx, bz, reach, WALL_PAD);
    const left = world.camRay(this.fx - rx, this.fz - rz, bx, bz, reach, 0.02);
    const right = world.camRay(this.fx + rx, this.fz + rz, bx, bz, reach, 0.02);
    if (left < hit) hit = left;
    if (right < hit) hit = right;

    // `hit` already stops WALL_PAD short of the wall.
    const wall = clamp(hit - 0.08, MIN_DIST, DIST);
    // A wall: pull in at once, or the camera is inside it.
    if (wall < this.dist) this.dist = wall;
    // A person or a trunk: step in front of it quickly but without a cut. Then ease back out.
    const want = Math.min(wall, this.bodyLimit(people, bx, bz), this.postLimit(world, bx, bz));
    this.dist += (want - this.dist) * damp(want < this.dist ? 10 : 3.2, dt);

    const k = this.dist / DIST;
    const cam = this.camera;
    cam.position.set(this.fx + bx * this.dist, HEIGHT_NEAR + (HEIGHT_FAR - HEIGHT_NEAR) * k, this.fz + bz * this.dist);
    // Pulled in tight, keep looking ahead rather than straight down at the player's head.
    const ahead = 1.0 + 0.5 * k;
    cam.lookAt(this.fx + sx * ahead, LOOK_HEIGHT + 0.25 * (1 - k), this.fz + sz * ahead);
  }
}
