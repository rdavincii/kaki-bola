/**
 * Rules of the target shooting minigame ("Sasar"). Pure: no three.js, no DOM.
 * The scene draws this state; scripts/minigames/calibrate.ts plays it headless.
 *
 * Coordinates are the scene's own: the ball starts at (0, ballRadius, 0) and the
 * practice wall is the plane z = -wallDist. On the wall, x is left/right and y is height.
 *
 * Aim and power:
 *   The stick moves a reticle over the wall. The ball is launched along the straight
 *   line to a point `loft` metres above the reticle, and gravity pulls it down on the
 *   way. Power sets the launch speed, so it sets how far the ball has dropped when it
 *   reaches the wall: too soft lands low, too hard lands high. Higher and wider
 *   targets need more power. The flight to a well-struck target always lasts
 *   sqrt(2 * loft / gravity) seconds.
 *
 * A round is a fixed number of balls. Consecutive hits build a combo.
 */
import { type Rng, attributeBonus, clamp, gauss, lerp } from './common';

export type TargetKind = 'big' | 'mid' | 'small' | 'mover' | 'gold';

export interface TargetDef {
  radius: number;
  value: number;
  /** Metres per second along its path. 0 = fixed. */
  speed: number;
}

export const TARGET_DEFS: Record<TargetKind, TargetDef> = {
  big: { radius: 0.6, value: 3, speed: 0 },
  mid: { radius: 0.42, value: 4, speed: 0 },
  small: { radius: 0.27, value: 7, speed: 0 },
  mover: { radius: 0.34, value: 6, speed: 0.9 },
  gold: { radius: 0.25, value: 10, speed: 0.7 },
};

/** One target per slot. The gold one only shows for the bonus balls. */
export const SLOT_KINDS: readonly TargetKind[] = ['big', 'mid', 'mid', 'small', 'mover', 'gold'];
export const GOLD_SLOT = 5;

export interface Target {
  slot: number;
  kind: TargetKind;
  radius: number;
  value: number;
  active: boolean;
  x: number;
  y: number;
  /** Path of a moving target: from (ax, ay) to (bx, by). Fixed targets have both ends equal. */
  ax: number;
  ay: number;
  bx: number;
  by: number;
  /** Position along the path, 0..1, and the direction of travel. */
  s: number;
  dir: number;
  speed: number;
  /** Seconds since it appeared. */
  age: number;
  /** Seconds until it comes back. Only counts down while it is waiting to respawn. */
  respawn: number;
  waiting: boolean;
}

export type TargetsPhase = 'aim' | 'charge' | 'flight' | 'wait' | 'over';
export type MissKind = 'wall' | 'short' | 'out' | 'timeout';
export type TargetsEventType =
  | 'ready'
  | 'charge'
  | 'cancel'
  | 'shot'
  | 'hit'
  | 'miss'
  | 'spawn'
  | 'despawn'
  | 'over';

export interface TargetsEvent {
  type: TargetsEventType;
  /** hit, spawn, despawn. */
  slot: number;
  /** hit. */
  points: number;
  bullseye: boolean;
  streak: number;
  /** miss. */
  miss: MissKind;
  /** shot. */
  power: number;
  /** Where it happened (hit, miss). */
  x: number;
  y: number;
  z: number;
}

export interface TargetsConfig {
  ballRadius: number;
  wallDist: number;
  wallHalfW: number;
  wallH: number;

  /** Reticle limits on the wall. */
  aimHalfW: number;
  aimMinY: number;
  aimMaxY: number;
  /** Reticle speed at full stick, metres per second on the wall. */
  reticleSpeed: number;
  /** Stick response curve. Above 1 gives fine control near the centre. */
  stickCurve: number;
  /** Reticle speed factor while it is over a target. */
  sticky: number;

  loft: number;
  gravity: number;
  /** Launch speed at zero and at full charge. */
  vMin: number;
  vMax: number;
  /** Seconds from empty to full charge. The charge then falls back and repeats. */
  chargeUp: number;
  /** A release below this charge is a cancelled tap, not a shot. */
  minCharge: number;

  balls: number;
  /** Seconds to take each ball. The first ball has no clock. */
  shotClock: number;
  /** Pause between a ball landing and the next one being ready. */
  readyDelay: number;
  /** Seconds before a hit target comes back somewhere else. */
  respawnDelay: number;

  /** Random spread of a shot, in metres at the wall, for a new player and at the shooting cap. */
  scatterBase: number;
  scatterBest: number;

  /** Extra score per step of the combo, as a fraction of the target's value. */
  comboStep: number;
  /** Steps at which the combo stops growing. */
  comboCap: number;
  /** Inner part of a target that counts as a bullseye, as a fraction of its radius. */
  bullseyeFrac: number;
  bullseyeBonus: number;
  /** A ball whose centre lands this far outside a target still counts. */
  hitSlack: number;

  /** Where targets may sit. */
  spawnHalfW: number;
  spawnMinY: number;
  spawnMaxY: number;
  spawnGap: number;
}

export const TARGETS_CONFIG: TargetsConfig = {
  ballRadius: 0.18,
  wallDist: 7,
  wallHalfW: 4.5,
  wallH: 4.4,

  aimHalfW: 4.25,
  aimMinY: 0.45,
  aimMaxY: 4.15,
  reticleSpeed: 3.8,
  stickCurve: 1.5,
  sticky: 0.55,

  loft: 2.0,
  gravity: 9.8,
  vMin: 6,
  vMax: 18,
  chargeUp: 1.0,
  minCharge: 0.12,

  balls: 12,
  shotClock: 10,
  readyDelay: 0.4,
  respawnDelay: 0.45,

  scatterBase: 0.13,
  scatterBest: 0.03,

  comboStep: 0.1,
  comboCap: 5,
  bullseyeFrac: 0.35,
  bullseyeBonus: 2,
  hitSlack: 0.03,

  spawnHalfW: 4.0,
  spawnMinY: 0.95,
  spawnMaxY: 3.85,
  spawnGap: 0.22,
};

export interface TargetsOptions {
  /** The player's effective shooting attribute (1..99). */
  shooting: number;
  rng: Rng;
  config?: Partial<TargetsConfig>;
}

export interface Impact {
  x: number;
  y: number;
  z: number;
  /** The ball reaches the ground before the wall. */
  short: boolean;
  /** The ball passes over or beside the wall. */
  out: boolean;
}

const MAX_EVENTS = 12;

function blankEvent(): TargetsEvent {
  return { type: 'ready', slot: -1, points: 0, bullseye: false, streak: 0, miss: 'wall', power: 0, x: 0, y: 0, z: 0 };
}

export class TargetsGame {
  readonly cfg: TargetsConfig;
  /** 0 for a new player, 1 at the shooting cap. */
  readonly skill: number;
  /** Random spread of this player's shots, in metres at the wall. */
  readonly scatter: number;
  private readonly rng: Rng;

  phase: TargetsPhase = 'aim';
  score = 0;
  /** Consecutive hits. */
  streak = 0;
  bestStreak = 0;
  ballsKicked = 0;
  hits = 0;
  bullseyes = 0;

  reticleX = 0;
  reticleY = 2;
  /** Seconds the shoot button has been held for the current charge. */
  chargeTime = 0;
  /** Seconds left to take this ball. Infinity while there is no clock. */
  clock = Infinity;
  private waitTimer = 0;
  private prevDown = false;
  private goldTaken = false;

  /** The ball in the air. */
  flightT = 0;
  flightEnd = 0;
  flightShort = false;
  flightPower = 0;
  velX = 0;
  velY = 0;
  velZ = 0;

  readonly targets: Target[] = [];
  /** Filled by update(). Only the first `eventCount` entries are valid this frame. */
  readonly events: TargetsEvent[] = [];
  eventCount = 0;

  constructor(opts: TargetsOptions) {
    this.cfg = { ...TARGETS_CONFIG, ...(opts.config ?? {}) };
    this.skill = attributeBonus(opts.shooting);
    this.scatter =
      this.skill >= 0
        ? lerp(this.cfg.scatterBase, this.cfg.scatterBest, this.skill)
        : this.cfg.scatterBase * (1 - this.skill * 0.6);
    this.rng = opts.rng;
    for (let i = 0; i < MAX_EVENTS; i++) this.events.push(blankEvent());
    for (let slot = 0; slot < SLOT_KINDS.length; slot++) {
      const kind = SLOT_KINDS[slot];
      const def = TARGET_DEFS[kind];
      this.targets.push({
        slot,
        kind,
        radius: def.radius,
        value: def.value,
        active: false,
        x: 0,
        y: 0,
        ax: 0,
        ay: 0,
        bx: 0,
        by: 0,
        s: 0,
        dir: 1,
        speed: def.speed,
        age: 0,
        respawn: 0,
        waiting: false,
      });
    }
    this.reset();
  }

  reset(): void {
    this.phase = 'aim';
    this.score = 0;
    this.streak = 0;
    this.bestStreak = 0;
    this.ballsKicked = 0;
    this.hits = 0;
    this.bullseyes = 0;
    this.reticleX = 0;
    this.reticleY = 2;
    this.chargeTime = 0;
    this.clock = Infinity;
    this.waitTimer = 0;
    this.prevDown = false;
    this.goldTaken = false;
    this.flightT = 0;
    this.flightEnd = 0;
    this.eventCount = 0;
    for (const t of this.targets) {
      t.active = false;
      t.waiting = false;
    }
    for (const t of this.targets) if (t.slot !== GOLD_SLOT) this.spawn(t, false);
    this.eventCount = 0;
  }

  get ballsLeft(): number {
    return this.cfg.balls - this.ballsKicked;
  }

  /** 0..1. Rises to full over chargeUp seconds, falls back, and repeats. */
  get charge(): number {
    if (this.phase !== 'charge') return 0;
    return chargeAt(this.chargeTime, this.cfg.chargeUp);
  }

  /** Score multiplier the next hit would get. */
  get comboMultiplier(): number {
    const steps = this.streak < this.cfg.comboCap ? this.streak : this.cfg.comboCap;
    return 1 + this.cfg.comboStep * steps;
  }

  launchSpeed(charge: number): number {
    return this.cfg.vMin + clamp(charge, 0, 1) * (this.cfg.vMax - this.cfg.vMin);
  }

  /** Where a shot at the current reticle lands for a given charge (no random spread). */
  impactAt(charge: number, out: Impact): Impact {
    return this.impactFrom(this.reticleX, this.reticleY, charge, out);
  }

  impactFrom(rx: number, ry: number, charge: number, out: Impact): Impact {
    const c = this.cfg;
    const v = this.launchSpeed(charge);
    const up = ry + c.loft - c.ballRadius;
    const len2 = rx * rx + up * up + c.wallDist * c.wallDist;
    const y = ry + c.loft - (c.gravity * len2) / (2 * v * v);
    if (y < c.ballRadius) {
      // Lands before the wall: find the spot on the ground.
      const len = Math.sqrt(len2);
      const tGround = (2 * v * (up / len)) / c.gravity;
      const f = (v * tGround) / len;
      out.x = rx * f;
      out.y = c.ballRadius;
      out.z = -c.wallDist * f;
      out.short = true;
      out.out = false;
      return out;
    }
    out.x = rx;
    out.y = y;
    out.z = -c.wallDist;
    out.short = false;
    out.out = y > c.wallH || rx > c.wallHalfW || rx < -c.wallHalfW;
    return out;
  }

  /** Charge that lands the ball at height `targetY` for a reticle at (rx, ry). May fall outside 0..1. */
  chargeFor(rx: number, ry: number, targetY: number): number {
    const c = this.cfg;
    const up = ry + c.loft - c.ballRadius;
    const len2 = rx * rx + up * up + c.wallDist * c.wallDist;
    const drop = ry + c.loft - targetY;
    if (drop <= 0.01) return 2;
    const v = Math.sqrt((c.gravity * len2) / (2 * drop));
    return (v - c.vMin) / (c.vMax - c.vMin);
  }

  /**
   * The previewed path of a shot at the current reticle: `count` points spread evenly
   * between the ball and where it lands, ends excluded, written as x, y, z triples.
   */
  pathInto(charge: number, out: Float32Array, count: number): void {
    const c = this.cfg;
    const v = this.launchSpeed(charge);
    const up = this.reticleY + c.loft - c.ballRadius;
    const len = Math.sqrt(this.reticleX * this.reticleX + up * up + c.wallDist * c.wallDist);
    const vx = (v * this.reticleX) / len;
    const vy = (v * up) / len;
    const vz = (-v * c.wallDist) / len;
    const tWall = len / v;
    const tGround = (2 * vy) / c.gravity;
    const tEnd = tGround < tWall ? tGround : tWall;
    for (let i = 0; i < count; i++) {
      const t = (tEnd * (i + 1)) / (count + 1);
      out[i * 3] = vx * t;
      out[i * 3 + 1] = c.ballRadius + vy * t - 0.5 * c.gravity * t * t;
      out[i * 3 + 2] = vz * t;
    }
  }

  /** Position of the ball in the air. Valid during the 'flight' phase. */
  flightPos(out: { x: number; y: number; z: number }): void {
    const t = this.flightT;
    out.x = this.velX * t;
    out.y = this.cfg.ballRadius + this.velY * t - 0.5 * this.cfg.gravity * t * t;
    out.z = this.velZ * t;
  }

  /** Where a target will be `ahead` seconds from now. */
  targetAt(t: Target, ahead: number, out: { x: number; y: number }): void {
    const len = Math.hypot(t.bx - t.ax, t.by - t.ay);
    if (len < 1e-6 || t.speed <= 0) {
      out.x = t.x;
      out.y = t.y;
      return;
    }
    // Unfold the ping-pong motion.
    let u = t.s + (t.dir * t.speed * ahead) / len;
    u = u % 2;
    if (u < 0) u += 2;
    if (u > 1) u = 2 - u;
    out.x = lerp(t.ax, t.bx, u);
    out.y = lerp(t.ay, t.by, u);
  }

  /** Slot of the active target that covers the wall point (x, y), or -1. */
  targetUnder(x: number, y: number): number {
    for (let i = 0; i < this.targets.length; i++) {
      const t = this.targets[i];
      if (!t.active) continue;
      const dx = x - t.x;
      const dy = y - t.y;
      if (dx * dx + dy * dy <= t.radius * t.radius) return i;
    }
    return -1;
  }

  /** Stop charging without shooting (the game was paused). */
  cancelCharge(): void {
    if (this.phase === 'charge') {
      this.phase = 'aim';
      this.chargeTime = 0;
    }
    this.prevDown = false;
  }

  /**
   * Advance the game.
   * @param stickX stick, -1 (left) to 1 (right)
   * @param stickY stick, -1 (down) to 1 (up)
   * @param shootDown the shoot button is held
   */
  update(dt: number, stickX: number, stickY: number, shootDown: boolean): void {
    this.eventCount = 0;
    const c = this.cfg;
    if (this.phase === 'over') {
      this.prevDown = shootDown;
      return;
    }

    this.moveTargets(dt);
    this.moveReticle(dt, stickX, stickY);

    const pressed = shootDown && !this.prevDown;
    const released = !shootDown && this.prevDown;
    this.prevDown = shootDown;

    if (this.phase === 'aim' || this.phase === 'charge') {
      this.clock -= dt;
      if (this.clock <= 0) {
        this.phase = 'aim';
        this.chargeTime = 0;
        this.ballsKicked++;
        this.streak = 0;
        const e = this.emit('miss');
        e.miss = 'timeout';
        e.x = 0;
        e.y = c.ballRadius;
        e.z = 0;
        this.beginWait();
        return;
      }
    }

    if (this.phase === 'aim') {
      if (pressed) {
        this.phase = 'charge';
        this.chargeTime = 0;
        this.emit('charge');
      }
    } else if (this.phase === 'charge') {
      if (released) {
        const power = chargeAt(this.chargeTime, c.chargeUp);
        if (power < c.minCharge) {
          this.phase = 'aim';
          this.chargeTime = 0;
          this.emit('cancel');
        } else {
          this.launch(power);
        }
      } else {
        this.chargeTime += dt;
      }
    } else if (this.phase === 'flight') {
      this.flightT += dt;
      if (this.flightT >= this.flightEnd) {
        this.flightT = this.flightEnd;
        this.resolve();
        this.beginWait();
      }
    } else if (this.phase === 'wait') {
      this.waitTimer -= dt;
      if (this.waitTimer <= 0) {
        if (this.ballsKicked >= c.balls) {
          this.phase = 'over';
          this.emit('over');
        } else {
          this.phase = 'aim';
          this.clock = c.shotClock;
          this.updateGold();
          this.emit('ready');
        }
      }
    }
  }

  private emit(type: TargetsEventType): TargetsEvent {
    const i = this.eventCount < MAX_EVENTS ? this.eventCount++ : MAX_EVENTS - 1;
    const e = this.events[i];
    e.type = type;
    e.slot = -1;
    e.points = 0;
    e.bullseye = false;
    e.streak = this.streak;
    e.power = 0;
    return e;
  }

  private beginWait(): void {
    this.phase = 'wait';
    this.waitTimer = this.cfg.readyDelay;
  }

  private moveReticle(dt: number, stickX: number, stickY: number): void {
    const c = this.cfg;
    let mag = Math.sqrt(stickX * stickX + stickY * stickY);
    if (mag < 0.001) return;
    const nx = stickX / mag;
    const ny = stickY / mag;
    if (mag > 1) mag = 1;
    let speed = c.reticleSpeed * Math.pow(mag, c.stickCurve);
    if (this.targetUnder(this.reticleX, this.reticleY) >= 0) speed *= c.sticky;
    this.reticleX = clamp(this.reticleX + nx * speed * dt, -c.aimHalfW, c.aimHalfW);
    this.reticleY = clamp(this.reticleY + ny * speed * dt, c.aimMinY, c.aimMaxY);
  }

  private moveTargets(dt: number): void {
    for (let i = 0; i < this.targets.length; i++) {
      const t = this.targets[i];
      if (t.waiting) {
        t.respawn -= dt;
        if (t.respawn <= 0) this.spawn(t, true);
        continue;
      }
      if (!t.active) continue;
      t.age += dt;
      if (t.speed <= 0) continue;
      const len = Math.hypot(t.bx - t.ax, t.by - t.ay);
      if (len < 1e-6) continue;
      t.s += (t.dir * t.speed * dt) / len;
      if (t.s > 1) {
        t.s = 2 - t.s;
        t.dir = -1;
      } else if (t.s < 0) {
        t.s = -t.s;
        t.dir = 1;
      }
      t.x = lerp(t.ax, t.bx, t.s);
      t.y = lerp(t.ay, t.by, t.s);
    }
  }

  /** The gold target shows for the third and fourth ball of every four. */
  private updateGold(): void {
    const gold = this.targets[GOLD_SLOT];
    const wanted = this.ballsKicked % 4 >= 2;
    if (!wanted) {
      this.goldTaken = false;
      if (gold.active) {
        gold.active = false;
        const e = this.emit('despawn');
        e.slot = gold.slot;
        e.x = gold.x;
        e.y = gold.y;
      }
      return;
    }
    if (!gold.active && !this.goldTaken) this.spawn(gold, true);
  }

  private launch(power: number): void {
    const c = this.cfg;
    const ax = this.reticleX + gauss(this.rng) * this.scatter;
    const ay = this.reticleY + c.loft + gauss(this.rng) * this.scatter;
    const up = ay - c.ballRadius;
    const len = Math.sqrt(ax * ax + up * up + c.wallDist * c.wallDist);
    const v = this.launchSpeed(power);
    this.velX = (v * ax) / len;
    this.velY = (v * up) / len;
    this.velZ = (-v * c.wallDist) / len;
    const tWall = len / v;
    const tGround = (2 * this.velY) / c.gravity;
    this.flightShort = tGround < tWall;
    this.flightEnd = this.flightShort ? tGround : tWall;
    this.flightT = 0;
    this.flightPower = power;
    this.chargeTime = 0;
    this.ballsKicked++;
    this.phase = 'flight';
    const e = this.emit('shot');
    e.power = power;
  }

  private resolve(): void {
    const c = this.cfg;
    const t = this.flightEnd;
    const x = this.velX * t;
    const y = c.ballRadius + this.velY * t - 0.5 * c.gravity * t * t;
    const z = this.velZ * t;

    let best: Target | null = null;
    let bestDist = 0;
    if (!this.flightShort && y <= c.wallH && x <= c.wallHalfW && x >= -c.wallHalfW) {
      for (const tg of this.targets) {
        if (!tg.active) continue;
        const d = Math.hypot(x - tg.x, y - tg.y);
        if (d > tg.radius + c.hitSlack) continue;
        if (!best || tg.value > best.value) {
          best = tg;
          bestDist = d;
        }
      }
    }

    if (best) {
      const bullseye = bestDist <= best.radius * c.bullseyeFrac;
      const points = Math.round(best.value * this.comboMultiplier) + (bullseye ? c.bullseyeBonus : 0);
      this.streak++;
      if (this.streak > this.bestStreak) this.bestStreak = this.streak;
      this.hits++;
      if (bullseye) this.bullseyes++;
      this.score += points;
      best.active = false;
      if (best.slot === GOLD_SLOT) {
        this.goldTaken = true;
      } else {
        best.waiting = true;
        best.respawn = c.respawnDelay;
      }
      const e = this.emit('hit');
      e.slot = best.slot;
      e.points = points;
      e.bullseye = bullseye;
      e.streak = this.streak;
      e.x = x;
      e.y = y;
      e.z = z;
      return;
    }

    this.streak = 0;
    const e = this.emit('miss');
    e.streak = 0;
    e.miss = this.flightShort ? 'short' : y > c.wallH || x > c.wallHalfW || x < -c.wallHalfW ? 'out' : 'wall';
    e.x = x;
    e.y = y;
    e.z = z;
  }

  /** Put a target somewhere that does not overlap the others. */
  private spawn(t: Target, announce: boolean): void {
    const c = this.cfg;
    const rng = this.rng;
    const r = t.radius;
    let ax = 0;
    let ay = 2;
    let bx = 0;
    let by = 2;
    for (let attempt = 0; attempt < 40; attempt++) {
      if (t.speed > 0) {
        // Moving targets sweep sideways, sometimes up and down.
        const vertical = rng() < 0.3;
        const half = vertical ? 0.75 : 1.3;
        const cx = lerp(-c.spawnHalfW + r + (vertical ? 0 : half), c.spawnHalfW - r - (vertical ? 0 : half), rng());
        const cy = lerp(c.spawnMinY + r + (vertical ? half : 0), c.spawnMaxY - r - (vertical ? half : 0), rng());
        ax = vertical ? cx : cx - half;
        bx = vertical ? cx : cx + half;
        ay = vertical ? cy - half : cy;
        by = vertical ? cy + half : cy;
      } else {
        ax = bx = lerp(-c.spawnHalfW + r, c.spawnHalfW - r, rng());
        ay = by = lerp(c.spawnMinY + r, c.spawnMaxY - r, rng());
      }
      if (this.pathIsClear(t, ax, ay, bx, by)) break;
    }
    t.ax = ax;
    t.ay = ay;
    t.bx = bx;
    t.by = by;
    t.s = t.speed > 0 ? rng() : 0;
    t.dir = rng() < 0.5 ? -1 : 1;
    t.x = lerp(ax, bx, t.s);
    t.y = lerp(ay, by, t.s);
    t.age = 0;
    t.active = true;
    t.waiting = false;
    if (announce) {
      const e = this.emit('spawn');
      e.slot = t.slot;
      e.x = t.x;
      e.y = t.y;
    }
  }

  private pathIsClear(self: Target, ax: number, ay: number, bx: number, by: number): boolean {
    const gap = this.cfg.spawnGap;
    for (const o of this.targets) {
      if (o === self || !o.active) continue;
      const need = self.radius + o.radius + gap;
      if (segmentDistance(ax, ay, bx, by, o.ax, o.ay, o.bx, o.by) < need) return false;
    }
    return true;
  }
}

function chargeAt(time: number, up: number): number {
  const u = (time / up) % 2;
  return u <= 1 ? u : 2 - u;
}

function pointSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let u = len2 > 1e-9 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
  u = u < 0 ? 0 : u > 1 ? 1 : u;
  return Math.hypot(px - (ax + dx * u), py - (ay + dy * u));
}

/** Smallest distance between two segments. Sampled: the segments here are short and axis-aligned. */
function segmentDistance(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number,
): number {
  let best = Infinity;
  for (let i = 0; i <= 6; i++) {
    const f = i / 6;
    const d1 = pointSegment(lerp(ax, bx, f), lerp(ay, by, f), cx, cy, dx, dy);
    if (d1 < best) best = d1;
    const d2 = pointSegment(lerp(cx, dx, f), lerp(cy, dy, f), ax, ay, bx, by);
    if (d2 < best) best = d2;
  }
  return best;
}
