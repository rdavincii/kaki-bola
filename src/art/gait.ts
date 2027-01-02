/**
 * Where the feet go. One stride for every speed from a shuffle to a sprint, driven by how far
 * the character has really moved, so a foot on the ground stays where it was put down.
 *
 * Each foot is either planted (held at a spot on the ground) or swinging to the next spot,
 * which is predicted from the current speed. The legs are then solved backwards from the
 * ankles (solveLegs). Nothing here allocates per frame.
 *
 * Lengths are body metres: world metres divided by the character's scale. Foot 0 is the left
 * one (+X), foot 1 the right one.
 */
import * as THREE from 'three';
import { SHIN_LEN, THIGH_LEN, Y_ANKLE, Y_HIP, Y_HIPS } from './skeleton';

const TAU = Math.PI * 2;

export const GAIT = {
  /** Metres covered by a full cycle (two steps) = BASE + PER_SPEED * speed. */
  CYCLE_BASE: 0.55,
  CYCLE_PER_SPEED: 0.33,
  CYCLE_MIN: 0.7,
  CYCLE_MAX: 3.1,
  /** Steps are this much shorter with the ball at the feet. */
  CYCLE_BALL: 0.85,
  /** ...and much shorter in the street stance, where one foot does all the walking. */
  CYCLE_CREEP: 0.62,
  /**
   * Legs shut (jockeying): short quick steps, each foot this far from the middle, and a low lift.
   * Going sideways the two feet follow each other at once, so that the legs never open.
   */
  SHUT_CYCLE_BASE: 0.34,
  SHUT_CYCLE_PER_SPEED: 0.13,
  SHUT_STANCE: 0.36,
  SHUT_WIDTH: 0.062,
  SHUT_LIFT: 0.075,
  SHUT_FOLLOW: 0.13,
  /** Never fewer cycles per second than this while moving. */
  CADENCE_MIN: 1.2,
  /** How far the body travels over a planted foot; it sets how long a foot stays down. */
  STANCE: 0.6,
  STANCE_SHARE_MIN: 0.19,
  STANCE_SHARE_MAX: 0.62,
  /** A foot lands this fraction of the stance ahead of the hip. */
  LEAD: 0.42,
  LEAD_MAX: 0.42,
  /** Braking puts the foot further ahead: metres per m/s^2, and the most it adds. */
  BRACE: 0.008,
  BRACE_MAX: 0.26,
  /** Starts and stops walking at these speeds, m/s. */
  MOVE_ON: 0.32,
  MOVE_OFF: 0.18,
  /** A planted foot this far from its hip, or turned this far, is picked up early. */
  REACH: 0.47,
  TWIST: 1.0,
  /** Standing still: take a small step when a foot is this far out of place. */
  IDLE_ERR: 0.15,
  IDLE_TWIST: 0.55,
  IDLE_STEP: 0.2,
  /** Ankle lift in the middle of a swing, walking and sprinting. */
  LIFT_WALK: 0.05,
  LIFT_SPRINT: 0.24,
  /** A root that jumps this far in one frame was placed, not run. */
  TELEPORT: 0.7,
  /** Leftover of a changed plan fades at this rate, 1/s. */
  SETTLE: 22,
} as const;

/** The boot pivots on the ball of the foot with the heel up and on the heel with the toe up. */
const BALL_Z = 0.12;
const HEEL_Z = 0.088;
/** Longest leg the solver uses: never quite straight. */
const LEG_MAX = (THIGH_LEN + SHIN_LEN) * 0.992;
const LEG_MIN = 0.24;

const clamp = (v: number, a: number, b: number): number => (v < a ? a : v > b ? b : v);
const smooth = (x: number): number => {
  const t = x < 0 ? 0 : x > 1 ? 1 : x;
  return t * t * (3 - 2 * t);
};
const wrap = (a: number): number => a - TAU * Math.round(a / TAU);
const frac = (x: number): number => x - Math.floor(x);

/** Height of the ankle and how far it moves forward when the boot is pitched by `p` on the ground. */
const ankleUp = (p: number): number => Y_ANKLE * Math.cos(p) + (p >= 0 ? BALL_Z : -HEEL_Z) * Math.sin(p);
const ankleOn = (p: number): number =>
  p >= 0 ? BALL_Z + Y_ANKLE * Math.sin(p) - BALL_Z * Math.cos(p) : -HEEL_Z + Y_ANKLE * Math.sin(p) + HEEL_Z * Math.cos(p);

export interface Foot {
  planted: boolean;
  /** Spot under the ankle with the boot flat, and the boot's heading. World axes, body metres. */
  x: number;
  z: number;
  yaw: number;
  /** Where the swing started. */
  sx: number;
  sz: number;
  syaw: number;
  sPitch: number;
  /** Progress of the swing, 0..1, and seconds it takes when it does not follow the stride. */
  u: number;
  time: number;
  /** A step to a fixed spot (a wide plant). Otherwise the spot is predicted. */
  aimed: boolean;
  ax: number;
  az: number;
  /** Seconds since it was put down. */
  age: number;
  /** What is left of the last change of plan, fading out. */
  ex: number;
  ey: number;
  ez: number;
  /** Result: ankle in body space (x, y, z), boot pitch and boot heading relative to the body. */
  bx: number;
  by: number;
  bz: number;
  pitch: number;
  turn: number;
  /** An action takes the foot to this place in body space by this much. Cleared every frame. */
  ow: number;
  ox: number;
  oy: number;
  oz: number;
  opitch: number;
  /** The knee turned out round the line from hip to ankle, radians. Cleared every frame. */
  splay: number;
  /** That place may be reached this many times faster than a step allows: a strike. Cleared every frame. */
  rush: number;
  held: boolean;
}

function makeFoot(): Foot {
  return {
    planted: true, x: 0, z: 0, yaw: 0, sx: 0, sz: 0, syaw: 0, sPitch: 0, u: 0, time: 0, aimed: false, ax: 0, az: 0,
    age: 1, ex: 0, ey: 0, ez: 0, bx: 0, by: Y_ANKLE, bz: 0, pitch: 0, turn: 0, ow: 0, ox: 0, oy: 0, oz: 0, opitch: 0, splay: 0, rush: 1, held: false,
  };
}

export class Stride {
  readonly feet: readonly [Foot, Foot] = [makeFoot(), makeFoot()];
  /** Speed over the ground, and its parts along and across the body. */
  speed = 0;
  forward = 0;
  across = 0;
  /** Acceleration along and across the body (+ = to the left), smoothed. */
  accForward = 0;
  accAcross = 0;
  /** Cycle of the left foot, 0 when it lands. Steady version for the arms and the bob. */
  phase = 0;
  armPhase = 0;
  /** Share of the cycle a foot is down. */
  share: number = GAIT.STANCE_SHARE_MAX;
  moving = false;
  /** Dribble rhythm to fall in with, 0..1, or -1. Set by the rig. */
  touch = -1;
  /** With the ball: shorter steps. 0..1. */
  ball = 0;
  /** Street stance: one foot is on the ball, the other takes small steps alone. 0..1. */
  creep = 0;
  /** Jockeying: feet together, short quick steps. 0..1. */
  shut = 0;
  /**
   * Steps in time with something else (the touches of a ball kept up): cycles per second, 0 = at
   * the character's own pace, and where in the cycle the left foot should be now.
   */
  beat = 0;
  beatPhase = 0;
  /** Braking hard to turn round: bring the next foot down in front at once. */
  planting = false;
  /** Distance between hip and the line of travel when standing. */
  hipX = 0.1;

  /** Where the right foot is in its cycle when the left one lands. Half a cycle, but for a shuffle. */
  private offset = 0.5;
  private placed = false;
  private px = 0;
  private pz = 0;
  private vx = 0;
  private vz = 0;
  private ax = 0;
  private az = 0;

  /** Forget where the feet are: the next update puts them under the body. */
  reset(): void {
    this.placed = false;
  }

  /** Both feet under the body, at rest. */
  private place(x: number, z: number, yaw: number): void {
    this.placed = true;
    this.px = x;
    this.pz = z;
    this.vx = this.vz = this.ax = this.az = 0;
    this.speed = this.forward = this.across = this.accForward = this.accAcross = 0;
    this.moving = false;
    for (let i = 0; i < 2; i++) {
      const f = this.feet[i];
      const side = i === 0 ? 1 : -1;
      const w = side * (this.hipX + 0.03);
      f.planted = true;
      f.x = x + Math.cos(yaw) * w;
      f.z = z - Math.sin(yaw) * w;
      f.yaw = yaw + side * 0.12;
      f.ex = f.ey = f.ez = 0;
      f.age = 1;
      f.u = 0;
      f.aimed = false;
      f.held = false;
      f.pitch = 0;
    }
  }

  /** Start a swing from where the foot is now. time 0 = at the pace of the stride. */
  private lift(f: Foot, time: number): void {
    f.planted = false;
    f.u = 0;
    f.time = time;
    f.aimed = false;
    f.sx = f.x;
    f.sz = f.z;
    f.syaw = f.yaw;
    f.sPitch = f.pitch;
  }

  /**
   * An action needs foot `i`: it leaves the ground now and the other one takes the weight.
   * The stride carries on from there.
   */
  takeFoot(i: number): void {
    const act = this.feet[i];
    const other = this.feet[1 - i];
    if (act.planted) this.lift(act, 0);
    if (!other.planted && other.u > 0.35) this.land(other, 1 - i);
  }

  /** Put foot `i` down at a place relative to the body (metres left, metres forward) in `time` seconds. */
  stepTo(i: number, left: number, ahead: number, yaw: number, time: number): void {
    const f = this.feet[i];
    this.lift(f, time);
    f.aimed = true;
    const tx = this.px + this.vx * time;
    const tz = this.pz + this.vz * time;
    const s = Math.sin(yaw), c = Math.cos(yaw);
    f.ax = tx + c * left + s * ahead;
    f.az = tz - s * left + c * ahead;
  }

  private land(f: Foot, i: number): void {
    f.planted = true;
    f.age = 0;
    f.aimed = false;
    this.phase = i === 0 ? 0 : 1 - this.offset;
  }

  /** A foot an action can use: the one in the air, else the one further behind. */
  freeFoot(): number {
    const [l, r] = this.feet;
    if (l.planted !== r.planted) return l.planted ? 1 : 0;
    return l.bz < r.bz ? 0 : 1;
  }

  /**
   * @param x,z root position in body metres
   * @param yaw heading of the body, including a spin of an action
   * @param hipTurn how far the hips are turned toward the line of travel
   */
  update(dt: number, x: number, z: number, yaw: number, hipTurn: number): void {
    const jump = Math.abs(x - this.px) + Math.abs(z - this.pz);
    if (!this.placed || jump > GAIT.TELEPORT) this.place(x, z, yaw);
    if (dt <= 0) return;

    /* ---- how the body moves ---- */
    const mvx = (x - this.px) / dt;
    const mvz = (z - this.pz) / dt;
    this.px = x;
    this.pz = z;
    const kv = 1 - Math.exp(-38 * dt);
    const ovx = this.vx, ovz = this.vz;
    this.vx += (mvx - this.vx) * kv;
    this.vz += (mvz - this.vz) * kv;
    const ka = 1 - Math.exp(-26 * dt);
    this.ax += ((this.vx - ovx) / dt - this.ax) * ka;
    this.az += ((this.vz - ovz) / dt - this.az) * ka;
    const vx = this.vx, vz = this.vz;
    const sin = Math.sin(yaw), cos = Math.cos(yaw);
    const v = Math.sqrt(vx * vx + vz * vz);
    this.speed = v;
    this.forward = vx * sin + vz * cos;
    this.across = vx * cos - vz * sin;
    this.accForward = this.ax * sin + this.az * cos;
    this.accAcross = this.ax * cos - this.az * sin;

    const feet = this.feet;
    const wasMoving = this.moving;
    this.moving = v > (wasMoving ? GAIT.MOVE_OFF : GAIT.MOVE_ON);

    /* ---- the stride ---- */
    const shut = this.shut;
    let len = clamp(GAIT.CYCLE_BASE + GAIT.CYCLE_PER_SPEED * v, GAIT.CYCLE_MIN, GAIT.CYCLE_MAX) * (1 - (1 - GAIT.CYCLE_BALL) * this.ball) * (1 - (1 - GAIT.CYCLE_CREEP) * this.creep);
    len += (GAIT.SHUT_CYCLE_BASE + GAIT.SHUT_CYCLE_PER_SPEED * v - len) * shut;
    if (this.beat > 0 && v > 0.1) len = v / this.beat;
    const share = clamp((GAIT.STANCE + (GAIT.SHUT_STANCE - GAIT.STANCE) * shut) / len, GAIT.STANCE_SHARE_MIN, GAIT.STANCE_SHARE_MAX);
    this.share = share;
    // Shuffling sideways the foot in front goes first and the other one closes up behind it.
    const aside = v > 0.3 ? this.across / v : 0;
    this.offset += (0.5 + shut * aside * (0.5 - GAIT.SHUT_FOLLOW) - this.offset) * (1 - Math.exp(-14 * dt));
    const offset = this.offset;
    let rate = Math.max(v / len, GAIT.CADENCE_MIN);
    if (this.beat > 0) {
      let err = this.beatPhase - this.phase;
      err -= Math.round(err);
      rate = this.beat * (1 + clamp(err * 1.8, -0.35, 0.35));
    } else if (this.touch >= 0 && this.moving) {
      // Fall in with the dribble: the right foot comes through as the ball is touched.
      let err = frac(this.touch + 0.42) - this.phase;
      err -= Math.round(err);
      rate *= 1 + clamp(err * 1.6, -0.2, 0.2);
    }

    if (this.moving && !wasMoving) {
      // Set off with the foot that is further behind.
      const d0 = (feet[0].x - x) * vx + (feet[0].z - z) * vz;
      const d1 = (feet[1].x - x) * vx + (feet[1].z - z) * vz;
      const first = shut > 0.5 && Math.abs(aside) > 0.6 ? aside > 0 : d0 < d1;
      this.phase = first ? share : frac(share - offset);
      this.armPhase = this.phase;
    }
    if (this.moving) {
      this.phase = frac(this.phase + rate * dt);
      let lag = this.phase - this.armPhase;
      lag -= Math.round(lag);
      this.armPhase = frac(this.armPhase + lag * (1 - Math.exp(-20 * dt)) + 0);
    }

    const stance = share / rate;
    const swing = (1 - share) / rate;
    const decel = v > 0.3 ? -(this.ax * vx + this.az * vz) / v : 0;
    let lead = v * stance * GAIT.LEAD;
    if (lead > GAIT.LEAD_MAX) lead = GAIT.LEAD_MAX;
    lead += clamp((decel - 6) * GAIT.BRACE, 0, GAIT.BRACE_MAX) * (1 - 0.8 * shut);
    const lx = v > 0.05 ? (vx / v) * lead : 0;
    const lz = v > 0.05 ? (vz / v) * lead : 0;
    const run = smooth((v - 1.4) / 1.8);
    const sprint = smooth((v - 4.4) / 2.2);
    const sideways = Math.abs(aside);
    const footYaw = yaw + hipTurn;
    const settle = Math.exp(-GAIT.SETTLE * dt);

    for (let i = 0; i < 2; i++) {
      const f = feet[i];
      const other = feet[1 - i];
      const side = i === 0 ? 1 : -1;
      const q = frac(this.phase + (i === 0 ? 0 : offset));
      const open = this.moving ? this.hipX * (1 - 0.45 * run) + 0.07 * sideways : this.hipX + 0.03;
      const width = side * (open + (GAIT.SHUT_WIDTH - open) * shut);
      /** Under the hip, where a standing foot belongs. */
      const nx = x + cos * width;
      const nz = z - sin * width;
      const out = side * (this.moving ? 0.05 : 0.12) * (1 - shut);

      f.age += dt;
      if (f.ow > 0.4) {
        // In the hands of an action: follow it, and swing on from there when it lets go.
        f.planted = false;
        f.held = true;
        const gx = f.ox, gz = f.oz - ankleOn(f.opitch);
        f.x = x + cos * gx + sin * gz;
        f.z = z - sin * gx + cos * gz;
        f.yaw = footYaw;
        f.ex = f.ey = f.ez = 0;
      } else if (f.held) {
        f.held = false;
        this.lift(f, 0);
        f.u = this.beat > 0 ? 0.5 : 0.3;
        f.sPitch = f.opitch;
      }

      // Time to pick it up?
      if (f.planted) {
        const dx = f.x - nx, dz = f.z - nz;
        const off = Math.sqrt(dx * dx + dz * dz);
        const twist = Math.abs(wrap(f.yaw - footYaw - out));
        if (this.moving) {
          const due = q >= share && q < share + (1 - share) * 0.6 && f.age > 0.04;
          const late = (off > GAIT.REACH || twist > GAIT.TWIST) && f.age > 0.04;
          if (due) this.lift(f, 0);
          else if (late) {
            this.lift(f, 0);
            // The stride follows the foot, unless the other one is still on its way.
            if (other.planted || other.u > 0.5) this.phase = frac(share - (i === 0 ? 0 : offset));
          } else if (this.planting && other.planted && other.age < f.age && f.age > 0.05) {
            this.lift(f, 0.09);
          }
        } else if ((other.planted && other.age > 0.02) || (this.creep > 0.5 && other.held)) {
          if (off > GAIT.IDLE_ERR * (1 - 0.75 * shut) || twist > GAIT.IDLE_TWIST) this.lift(f, GAIT.IDLE_STEP * (1 - 0.4 * shut));
        }
      }

      let gx: number, gz: number, lifted = 0, pitch: number;
      if (!f.planted && !f.held) {
        /* swinging */
        let total = f.time > 0 ? f.time : this.moving ? swing : GAIT.IDLE_STEP;
        if (this.planting && f.time === 0) total *= 0.55;
        f.u += dt / total;
        const left = Math.max(0, 1 - f.u) * total;
        const tx = f.aimed ? f.ax : this.moving ? nx + vx * left + lx : nx;
        const tz = f.aimed ? f.az : this.moving ? nz + vz * left + lz : nz;
        // Near the end the spot is settled: a late change of mind is for the next step.
        if (!f.aimed && f.u > 0.7 && this.moving) {
          f.aimed = true;
          f.ax = tx;
          f.az = tz;
        }
        // Over the spot a little before it touches down, so it lands without skidding.
        const e = smooth(f.u * 1.14);
        gx = f.sx + (tx - f.sx) * e;
        gz = f.sz + (tz - f.sz) * e;
        f.x = gx;
        f.z = gz;
        f.yaw = f.syaw + wrap(footYaw + out - f.syaw) * e;
        const arc = Math.sin(Math.PI * Math.min(1, f.u));
        const high = GAIT.LIFT_WALK + (GAIT.LIFT_SPRINT - GAIT.LIFT_WALK) * (run * 0.55 + sprint * 0.45);
        lifted = arc * (high + (GAIT.SHUT_LIFT - high) * shut) * (f.time > 0 ? 0.6 : 1);
        // Toe trails after push-off, then the boot levels out for the landing.
        const trail = f.sPitch + (0.35 + 0.75 * run) * (1 - 0.6 * shut) * smooth(f.u / 0.35);
        const landing = this.moving ? -0.22 * (1 - run * 0.7) : 0;
        pitch = trail + (landing - trail) * smooth((f.u - 0.3) / 0.65);
        if (f.u >= 1) {
          this.land(f, i);
          f.x = tx;
          f.z = tz;
          lifted = 0;
        }
      } else if (f.planted) {
        gx = f.x;
        gz = f.z;
        // The heel comes up as the body passes over the foot; a raised toe comes down at once.
        const behind = (nx - f.x) * Math.sin(f.yaw) + (nz - f.z) * Math.cos(f.yaw);
        const want = this.moving ? clamp((behind - 0.06) * 2.6, 0, 0.85) : 0;
        pitch = f.pitch + (want - f.pitch) * (1 - Math.exp(-(want > f.pitch ? 40 : 24) * dt));
      } else {
        gx = f.x;
        gz = f.z;
        pitch = f.opitch;
      }

      /* ---- into body space, with the action's wish mixed in ---- */
      const on = ankleOn(pitch);
      const wx = gx + Math.sin(f.yaw) * on - x;
      const wz = gz + Math.cos(f.yaw) * on - z;
      let bx = wx * cos - wz * sin;
      let bz = wx * sin + wz * cos;
      let by = ankleUp(pitch) + lifted;
      if (f.ow > 0) {
        bx += (f.ox - bx) * f.ow;
        by += (f.oy - by) * f.ow;
        bz += (f.oz - bz) * f.ow;
        pitch += (f.opitch - pitch) * f.ow;
      }
      // A plan that changed between two frames must not show as a jump.
      const step = dt * (9 + 2.6 * v) * f.rush;
      const jx = f.bx - bx, jy = f.by - by, jz = f.bz - bz;
      const jumpLen = Math.sqrt(jx * jx + jy * jy + jz * jz);
      if (jumpLen > step + 0.03 && f.age > 0) {
        const keep = (jumpLen - step) / jumpLen;
        f.ex = jx * keep;
        f.ey = jy * keep;
        f.ez = jz * keep;
      } else {
        f.ex *= settle;
        f.ey *= settle;
        f.ez *= settle;
      }
      f.bx = bx + f.ex;
      f.by = Math.max(ankleUp(pitch), by + f.ey);
      f.bz = bz + f.ez;
      f.pitch = pitch;
      f.turn = wrap(f.yaw - yaw);
    }
  }
}

/* ------------------------------------------------------------------ */
/* Legs from ankles                                                    */
/* ------------------------------------------------------------------ */

const _hips = new THREE.Quaternion();
const _inv = new THREE.Quaternion();
const _leg = new THREE.Quaternion();
const _thigh = new THREE.Quaternion();
const _q = new THREE.Quaternion();
const _euler = new THREE.Euler();
const _d = new THREE.Vector3();
const _joint = new THREE.Vector3();
const AXIS_X = new THREE.Vector3(1, 0, 0);
const AXIS_Y = new THREE.Vector3(0, 1, 0);

/**
 * Bend both legs so the ankles are where the stride wants them, lowering the hips when a leg
 * would be too short. Reads the hips channels of the pose `o`, writes the hips height and the
 * leg channels.
 *
 * @param thigh,shin,foot channel offsets of the left and the right leg
 */
export function solveLegs(
  o: Float32Array,
  feet: readonly [Foot, Foot],
  hipX: number,
  px: number,
  thigh: readonly [number, number],
  shin: readonly [number, number],
  foot: readonly [number, number],
): void {
  const py = px + 1, pz = px + 2;
  _hips.setFromEuler(_euler.set(o[0], o[1], o[2]));
  _inv.copy(_hips).invert();

  // The hips can only be as high as the shorter reach allows.
  let low = o[py];
  for (let i = 0; i < 2; i++) {
    const f = feet[i];
    _joint.set(i === 0 ? hipX : -hipX, Y_HIP - Y_HIPS, 0).applyQuaternion(_hips);
    const dx = f.bx - o[px] - _joint.x;
    const dz = f.bz - o[pz] - _joint.z;
    const flat = Math.min(0.58, Math.sqrt(dx * dx + dz * dz));
    const top = f.by + Math.sqrt(LEG_MAX * LEG_MAX - flat * flat) - Y_HIPS - _joint.y;
    if (top < low) low = top;
  }
  o[py] = Math.max(low, -0.32);

  for (let i = 0; i < 2; i++) {
    const f = feet[i];
    const mirror = i === 0 ? 1 : -1;
    _d.set(f.bx - o[px], f.by - o[py] - Y_HIPS, f.bz - o[pz]).applyQuaternion(_inv);
    _d.x -= i === 0 ? hipX : -hipX;
    _d.y -= Y_HIP - Y_HIPS;
    let len = _d.length();
    if (len > LEG_MAX || len < LEG_MIN) {
      const fit = len > LEG_MAX ? LEG_MAX : LEG_MIN;
      _d.multiplyScalar(fit / Math.max(len, 1e-4));
      len = fit;
    }
    const cosKnee = clamp((len * len - THIGH_LEN * THIGH_LEN - SHIN_LEN * SHIN_LEN) / (2 * THIGH_LEN * SHIN_LEN), -1, 1);
    const knee = Math.acos(cosKnee);
    const along = THIGH_LEN + SHIN_LEN * cosKnee;
    const back = -SHIN_LEN * Math.sin(knee);
    const roll = Math.asin(clamp(_d.x / Math.max(along, 1e-3), -0.9, 0.9));
    const pitch = wrap(Math.atan2(_d.z, _d.y) - Math.atan2(back, -along * Math.cos(roll)));
    _thigh.setFromEuler(_euler.set(pitch, 0, roll));
    o[thigh[i]] = pitch;
    o[thigh[i] + 1] = 0;
    o[thigh[i] + 2] = roll * mirror;
    if (f.splay !== 0) {
      // Hip and ankle stay, the knee swings out between them.
      _thigh.premultiply(_q.setFromAxisAngle(_d.multiplyScalar(1 / len), -mirror * f.splay));
      _euler.setFromQuaternion(_thigh);
      o[thigh[i]] = _euler.x;
      o[thigh[i] + 1] = _euler.y * mirror;
      o[thigh[i] + 2] = _euler.z * mirror;
    }
    o[shin[i]] = knee;
    o[shin[i] + 1] = 0;
    o[shin[i] + 2] = 0;

    // The boot keeps its own pitch and heading whatever the leg does.
    _leg.copy(_hips).multiply(_thigh).multiply(_q.setFromAxisAngle(AXIS_X, knee));
    _leg.invert();
    _leg.multiply(_q.setFromAxisAngle(AXIS_Y, clamp(f.turn, -1.2, 1.2))).multiply(_q.setFromAxisAngle(AXIS_X, f.pitch));
    _euler.setFromQuaternion(_leg);
    o[foot[i]] = _euler.x;
    o[foot[i] + 1] = _euler.y * mirror;
    o[foot[i] + 2] = _euler.z * mirror;
  }
}
