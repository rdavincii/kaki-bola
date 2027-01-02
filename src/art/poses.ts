/**
 * Procedural animation: every looping state and one-shot is a function that writes
 * a full pose into a Float32Array. Nothing here allocates.
 *
 * Pose layout: 3 floats (rx, ry, rz) per bone in skeleton order, then the hips offset
 * (x, y, z) in metres, then a spin of the whole body.
 *
 * Sign conventions (character faces +Z, its left is +X):
 * - Limbs hang down, so rx < 0 swings a limb FORWARD, rx > 0 backward.
 * - Knee (shin rx) > 0 bends the heel back. Elbow (forearm rx) < 0 bends the hand forward.
 * - Foot rx > 0 points the toe down.
 * - Limb rz > 0 is outward and limb ry > 0 turns the toe/palm outward, on BOTH sides:
 *   the rig mirrors ry and rz for right-side bones.
 * - Hips, spine, head: rx > 0 leans forward, ry > 0 turns left, rz > 0 tilts to the right.
 */
import type { AnimState, OneShot } from '../core/contracts';
import { SHIN_LEN, THIGH_LEN } from './skeleton';

export const POSE_SIZE = 43;

const HIPS = 0;
const SPINE = 3;
const HEAD = 6;
const ARM_L = 9;
const FORE_L = 12;
const ARM_R = 15;
const FORE_R = 18;
const THIGH_L = 21;
const SHIN_L = 24;
const FOOT_L = 27;
const THIGH_R = 30;
const SHIN_R = 33;
const FOOT_R = 36;
export const POSE_PX = 39;
export const POSE_PY = 40;
export const POSE_PZ = 41;
/** Whole body turned about the vertical axis, feet and all. Used by the roulette. */
export const POSE_SPIN = 42;
const PY = POSE_PY;
const PZ = POSE_PZ;
const Y = 1;
const Z = 2;

/** Channel of the hips pitch, read by the rig for the shadow. */
export const POSE_HIPS_RX = HIPS;
/** Channels of each leg, left and right, for the solver in gait.ts. */
export const LEG_THIGH = [THIGH_L, THIGH_R] as const;
export const LEG_SHIN = [SHIN_L, SHIN_R] as const;
export const LEG_FOOT = [FOOT_L, FOOT_R] as const;

const TAU = Math.PI * 2;

const sat = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
const smooth = (x: number): number => {
  const t = sat(x);
  return t * t * (3 - 2 * t);
};
/** 0 before a, 1 after b, eased in between. */
const ramp = (u: number, a: number, b: number): number => smooth((u - a) / (b - a));
/** 0 at a, 1 at m, back to 0 at b. */
const pulse = (u: number, a: number, m: number, b: number): number => (u < m ? ramp(u, a, m) : 1 - ramp(u, m, b));

/** Relaxed standing pose. Every other pose starts from this. */
function stand(o: Float32Array): void {
  o.fill(0);
  o[ARM_L + Z] = 0.1;
  o[ARM_R + Z] = 0.1;
  o[FORE_L] = -0.16;
  o[FORE_R] = -0.16;
}

/** Bend both knees by `a` with the feet staying flat where they are. Adds to the pose. */
function squat(o: Float32Array, a: number): void {
  o[THIGH_L] -= a;
  o[THIGH_R] -= a;
  o[SHIN_L] += 2 * a;
  o[SHIN_R] += 2 * a;
  o[FOOT_L] -= a;
  o[FOOT_R] -= a;
  o[PY] -= (THIGH_LEN + SHIN_LEN) * (1 - Math.cos(a));
  o[PZ] -= (THIGH_LEN - SHIN_LEN) * Math.sin(a);
}

/* ------------------------------------------------------------------ */
/* Looping states                                                      */
/* ------------------------------------------------------------------ */

function idle(o: Float32Array, t: number): void {
  stand(o);
  const br = Math.sin(t * 1.9);
  squat(o, 0.07 + 0.012 * br);
  o[THIGH_L + Z] = 0.04;
  o[THIGH_R + Z] = 0.04;
  o[FOOT_L + Z] = -0.04;
  o[FOOT_R + Z] = -0.04;
  o[SPINE] = 0.03 + 0.016 * br;
  o[SPINE + Z] = 0.018 * Math.sin(t * 0.6);
  o[HIPS + Y] = 0.03 * Math.sin(t * 0.43);
  o[HEAD] = -0.03 + 0.02 * Math.sin(t * 0.7);
  o[HEAD + Y] = 0.16 * Math.sin(t * 0.43 + 0.6) + 0.05 * Math.sin(t * 1.13);
  const sway = 0.02 * Math.sin(t * 0.9);
  o[ARM_L] = 0.03 + sway;
  o[ARM_R] = 0.03 - sway;
  o[ARM_L + Z] = 0.1 + 0.012 * br;
  o[ARM_R + Z] = 0.1 + 0.012 * br;
  o[FORE_L] = -0.2 - 0.02 * br;
  o[FORE_R] = -0.2 - 0.02 * br;
}

const mid = (a: number, b: number, k: number): number => a + (b - a) * k;

/** Upper body and hips height while moving over the ground. The legs come from gait.ts. */
const loose = new Float32Array(80);

export interface Motion {
  /** Body metres per second, and the parts along and across the body. */
  speed: number;
  forward: number;
  across: number;
  /** Cycle of the left foot, 0..1, and the share of it the foot is down. */
  cycle: number;
  share: number;
  /** Lean from speed and acceleration, radians: forward, and to the right. */
  pitch: number;
  roll: number;
  /** Hips turned toward the line of travel. */
  hipTurn: number;
  /** 0..1 with the ball at the feet. */
  ball: number;
  /** Heading of the ball as the character sees it, radians, + to the left. */
  ballYaw: number;
}

/** Standing, walking, running and sprinting in one: everything follows the speed. */
export function motionPose(o: Float32Array, t: number, m: Motion): void {
  idle(o, t);
  const go = smooth((m.speed - 0.1) / 0.9);
  const l = loose;
  if (go > 0) {
    const run = smooth((m.speed - 1.4) / 1.8);
    const k = smooth((m.speed - 4.4) / 2.2);
    stand(l);
    // +1 when the left foot lands in front, -1 when the right one does.
    const s = Math.cos(m.cycle * TAU);
    const c = Math.sin(m.cycle * TAU);
    // Backing off or stepping sideways: the arms hardly swing.
    const drive = m.speed > 0.1 ? Math.max(0.25, m.forward / m.speed) : 1;
    const arm = (mid(0.42, 0.8, run) + 0.25 * k) * drive * (1 - 0.18 * m.ball);
    l[HIPS + Y] = -mid(0.07, 0.1, run) * s;
    l[SPINE + Y] = mid(0.16, 0.27, run) * s * drive;
    l[HEAD + Y] = -mid(0.09, 0.17, run) * s * drive;
    l[SPINE + Z] = 0.035 * c;
    l[SPINE] = mid(0.05, 0.08, run) + 0.06 * k + 0.05 * m.ball;
    l[HEAD] = -0.04 - 0.08 * run;
    l[ARM_L] = mid(0.02, 0.12, run) + arm * s;
    l[ARM_R] = mid(0.02, 0.12, run) - arm * s;
    l[ARM_L + Y] = l[ARM_R + Y] = -0.3 * run;
    // Elbows out a little more on the ball, for balance and to keep others off.
    l[ARM_L + Z] = l[ARM_R + Z] = 0.1 + 0.07 * run + 0.16 * m.ball;
    l[FORE_L] = -mid(0.3, 1.5, run) - 0.1 * k + mid(0.14, 0.3, run) * s;
    l[FORE_R] = -mid(0.3, 1.5, run) - 0.1 * k - mid(0.14, 0.3, run) * s;
    // Lowest in the middle of a stance, floating between two steps.
    const hop = 0.5 - 0.5 * Math.cos(2 * TAU * (m.cycle - m.share * 0.5));
    l[PY] = mid(-0.02, -0.075, run) + (0.05 + 0.015 * k) * run * hop - 0.02 * m.ball;
    for (let i = 0; i < THIGH_L; i++) o[i] += (l[i] - o[i]) * go;
    o[PY] += (l[PY] - o[PY]) * go;
    o[PZ] *= 1 - go;
  }
  o[HIPS] += m.pitch * 0.6;
  o[SPINE] += m.pitch * 0.4;
  o[HIPS + Z] += m.roll * 0.6;
  o[SPINE + Z] += m.roll * 0.4;
  o[HIPS + Y] += m.hipTurn;
  o[SPINE + Y] -= m.hipTurn * 0.8;
  // The head stays level and the eyes drop to the ball.
  o[HEAD] += -m.pitch * 0.8 + 0.2 * m.ball;
  o[HEAD + Z] -= m.roll * 0.8;
  o[HEAD + Y] += clampTo(m.ballYaw, 0.7) * 0.5 * m.ball;
  // The arm on the outside of a turn comes up.
  const out = Math.min(0.5, Math.abs(m.roll) * 1.5);
  o[(m.roll > 0 ? ARM_L : ARM_R) + Z] += out;
}

const clampTo = (x: number, a: number): number => (x < -a ? -a : x > a ? a : x);

function talk(o: Float32Array, t: number): void {
  idle(o, t);
  // Both hands gesture in turn, the head nods along.
  const gR = 0.5 + 0.5 * Math.sin(t * 1.1);
  const gL = 0.5 + 0.5 * Math.sin(t * 1.1 + 2.4);
  const beat = Math.sin(t * 6.2);
  o[ARM_R] = -0.35 * gR;
  o[ARM_R + Z] = 0.12 + 0.18 * gR;
  o[ARM_R + Y] = -0.3 * gR;
  o[FORE_R] = -0.25 - 1.25 * gR + 0.12 * beat * gR;
  o[ARM_L] = -0.3 * gL;
  o[ARM_L + Z] = 0.12 + 0.14 * gL;
  o[ARM_L + Y] = -0.3 * gL;
  o[FORE_L] = -0.25 - 1.05 * gL - 0.1 * beat * gL;
  o[HEAD] = -0.02 + 0.06 * Math.sin(t * 3.1);
  o[HEAD + Z] = 0.05 * Math.sin(t * 0.8);
  o[SPINE] = 0.05 + 0.02 * Math.sin(t * 1.9);
}

function cheer(o: Float32Array, t: number): void {
  stand(o);
  const ph = t / 0.56;
  const h = Math.abs(Math.sin(Math.PI * ph));
  const land = 1 - h;
  squat(o, 0.3 * land * land);
  o[PY] += 0.15 * h;
  o[FOOT_L] += 0.35 * h;
  o[FOOT_R] += 0.35 * h;
  const wave = Math.sin(t * 11);
  o[ARM_L + Z] = 2.45 + 0.1 * wave;
  o[ARM_R + Z] = 2.45 - 0.1 * wave;
  o[ARM_L] = 0.18;
  o[ARM_R] = 0.18;
  o[FORE_L] = -0.35 - 0.25 * land;
  o[FORE_R] = -0.35 - 0.25 * land;
  o[SPINE] = -0.06;
  o[HEAD] = -0.2;
  o[SPINE + Z] = 0.05 * Math.sin(Math.PI * ph);
}

function sad(o: Float32Array, t: number): void {
  stand(o);
  const br = Math.sin(t * 1.3);
  squat(o, 0.1);
  o[SPINE] = 0.26 + 0.02 * br;
  o[HEAD] = 0.5 + 0.03 * br;
  // A slow shake of the head now and then.
  const shake = Math.max(0, Math.sin(t * 0.7)) ** 3;
  o[HEAD + Y] = 0.2 * shake * Math.sin(t * 4.2);
  o[ARM_L] = -0.14;
  o[ARM_R] = -0.14;
  o[ARM_L + Z] = 0.04;
  o[ARM_R + Z] = 0.04;
  o[FORE_L] = -0.08;
  o[FORE_R] = -0.08;
  o[SPINE + Z] = 0.02 * Math.sin(t * 0.5);
}

/** Sitting on a seat about 0.4 m high. The root is where the hips are; the feet are 0.4 m in front. */
function sit(o: Float32Array, t: number): void {
  stand(o);
  const br = Math.sin(t * 1.7);
  o[PY] = -0.385;
  // Thighs slope down a little so the soles reach the ground with the shins upright.
  o[THIGH_L] = -1.53;
  o[THIGH_R] = -1.53;
  o[THIGH_L + Z] = 0.1;
  o[THIGH_R + Z] = 0.1;
  o[SHIN_L] = 1.53;
  o[SHIN_R] = 1.53;
  o[SPINE] = 0.1 + 0.015 * br;
  o[HEAD] = -0.06;
  o[HEAD + Y] = 0.22 * Math.sin(t * 0.37) + 0.06 * Math.sin(t * 1.1);
  // Hands rest on the thighs.
  o[ARM_L] = -0.5;
  o[ARM_R] = -0.5;
  o[ARM_L + Z] = 0.06;
  o[ARM_R + Z] = 0.06;
  o[FORE_L] = -0.72 - 0.02 * br;
  o[FORE_R] = -0.72 - 0.02 * br;
}

/** Keepy-uppy loop. See JUGGLE_PERIOD for the timing of the touches. */
function juggle(o: Float32Array, t: number): void {
  stand(o);
  const w = Math.sin((t / JUGGLE_PERIOD) * TAU);
  const kR = w > 0 ? w * w : 0;
  const kL = w < 0 ? w * w : 0;
  squat(o, 0.09);
  o[PY] += 0.025 * Math.abs(w);
  o[THIGH_R] += -0.95 * kR;
  o[SHIN_R] += 0.5 * kR;
  o[FOOT_R] += -0.35 * kR;
  o[THIGH_L] += -0.95 * kL;
  o[SHIN_L] += 0.5 * kL;
  o[FOOT_L] += -0.35 * kL;
  o[ARM_L + Z] = 0.5 + 0.12 * kR;
  o[ARM_R + Z] = 0.5 + 0.12 * kL;
  o[ARM_L] = 0.15 - 0.3 * kR;
  o[ARM_R] = 0.15 - 0.3 * kL;
  o[FORE_L] = -0.55;
  o[FORE_R] = -0.55;
  o[SPINE] = 0.12;
  o[SPINE + Z] = 0.05 * (kR - kL);
  o[HEAD] = 0.3 - 0.12 * Math.abs(w);
}

/**
 * Length of one juggle loop in seconds, counted from setState('juggle').
 * The right foot meets the ball at 0.25 of the loop, the left foot at 0.75,
 * about 0.45 m in front of the root and 0.3 m above the ground.
 */
export const JUGGLE_PERIOD = 1.1;

/**
 * Write the pose of a looping state.
 * @param t seconds in this state (already offset per character so a crowd is not in sync)
 * @param m how the character moves, for the states that go over the ground
 */
export function poseState(state: AnimState, o: Float32Array, t: number, m: Motion): void {
  switch (state) {
    case 'idle':
    case 'walk':
    case 'run':
    case 'sprint':
    case 'stance':
      // The stance itself is a layer over this: layStance in clips.ts.
      motionPose(o, t, m);
      break;
    case 'talk':
      talk(o, t);
      break;
    case 'cheer':
      cheer(o, t);
      break;
    case 'sad':
      sad(o, t);
      break;
    case 'sit':
      sit(o, t);
      break;
    case 'juggle':
      juggle(o, t);
      break;
  }
}

/* ------------------------------------------------------------------ */
/* One-shots (right-footed)                                            */
/* ------------------------------------------------------------------ */

/** Slide tackle: drops onto the left hip, right leg out in front, then back to the feet. */
function tackle(o: Float32Array, u: number): void {
  stand(o);
  const e = ramp(u, 0, 0.2) * (1 - ramp(u, 0.66, 1));
  // Getting up: the knees fold under the body so the feet do not dig in.
  const rise = pulse(u, 0.66, 0.82, 1);
  o[PY] = -0.56 * e + 0.15 * rise + 0.14 * pulse(u, 0, 0.09, 0.2);
  o[HIPS] = -0.5 * e;
  o[HIPS + Y] = 0.22 * e;
  o[SPINE] = 0.12 * e;
  o[SPINE + Y] = -0.2 * e;
  o[HEAD] = 0.32 * e;
  o[THIGH_R] = -0.94 * e - 0.35 * rise;
  o[THIGH_R + Z] = 0.05 * e;
  o[SHIN_R] = 0.05 * e + 1.3 * rise;
  o[FOOT_R] = -0.45 * e - 0.3 * rise;
  o[THIGH_L] = -1.7 * e;
  o[THIGH_L + Z] = 0.28 * e;
  o[SHIN_L] = 2.2 * e + 0.5 * rise;
  o[ARM_L] = 0.5 * e;
  o[ARM_L + Z] = 0.1 + 0.4 * e;
  o[FORE_L] = -0.16 * (1 - e);
  o[ARM_R] = -0.5 * e;
  o[ARM_R + Z] = 0.1 + 0.95 * e;
  o[FORE_R] = -0.16 - 0.5 * e;
}

/** Goal celebration: crouch, leap with a fist in the air, land, both arms up. */
function celebrate(o: Float32Array, u: number, t: number): void {
  stand(o);
  const crouch = pulse(u, 0, 0.09, 0.18) + 0.8 * pulse(u, 0.46, 0.54, 0.64);
  const air = u > 0.14 && u < 0.5 ? Math.sin((Math.PI * (u - 0.14)) / 0.36) : 0;
  const armsUp = ramp(u, 0.1, 0.22) * (1 - ramp(u, 0.86, 1));
  const late = ramp(u, 0.52, 0.64) * (1 - ramp(u, 0.86, 1));
  const early = armsUp - late;
  squat(o, 0.5 * crouch);
  const bounce = late * Math.abs(Math.sin(t * 9.5));
  o[PY] += 0.42 * air + 0.05 * bounce;
  o[THIGH_L] += -0.95 * air;
  o[SHIN_L] += 1.35 * air;
  o[THIGH_R] += 0.35 * air;
  o[SHIN_R] += 0.75 * air;
  o[FOOT_L] += 0.3 * air;
  o[FOOT_R] += 0.4 * air;
  o[ARM_R + Z] = 0.1 + 2.65 * armsUp;
  o[ARM_R] = 0.15 * armsUp;
  o[FORE_R] = -0.16 - 0.2 * armsUp - 0.3 * bounce;
  o[ARM_L + Z] = 0.1 + 0.25 * early + 2.45 * late;
  o[ARM_L] = -0.55 * early + 0.15 * late;
  o[FORE_L] = -0.16 - 1.75 * early - 0.2 * late - 0.3 * bounce;
  o[SPINE] = 0.12 * crouch - 0.16 * air - 0.05 * late;
  o[SPINE + Z] = -0.1 * early;
  o[HEAD] = -0.28 * armsUp;
}

/** Knocked over: lands on the back with the legs in the air, then rocks up onto the feet. */
function fall(o: Float32Array, u: number): void {
  stand(o);
  const down = ramp(u, 0, 0.2);
  const up = ramp(u, 0.6, 1);
  const lying = down * (1 - up);
  const rise = pulse(u, 0.6, 0.8, 1);
  o[HIPS] = -1.42 * lying;
  o[PY] = -0.675 * lying + 0.05 * pulse(u, 0.18, 0.26, 0.36) + 0.04 * rise + 0.17 * pulse(u, 0, 0.07, 0.16);
  const legsUp = pulse(u, 0.04, 0.26, 0.56);
  o[THIGH_L] = -0.3 * lying - 1.0 * legsUp - 0.85 * rise;
  o[THIGH_R] = -0.3 * lying - 0.8 * legsUp - 0.85 * rise;
  o[SHIN_L] = 0.2 * lying + 0.5 * legsUp + 1.5 * rise;
  o[SHIN_R] = 0.3 * lying + 0.7 * legsUp + 1.5 * rise;
  o[FOOT_L] = -0.5 * rise;
  o[FOOT_R] = -0.5 * rise;
  o[SPINE] = 0.16 * lying + 0.45 * rise;
  o[HEAD] = 0.22 * lying;
  o[ARM_L + Z] = 0.1 + 1.25 * lying;
  o[ARM_R + Z] = 0.1 + 1.25 * lying;
  o[ARM_L] = -0.35 * lying - 0.5 * rise;
  o[ARM_R] = -0.35 * lying - 0.5 * rise;
  o[FORE_L] = -0.16 - 0.3 * lying;
  o[FORE_R] = -0.16 - 0.3 * lying;
}

/** One-shots that take the whole body, legs included. The others are layers: see clips.ts. */
export type WholeBody = 'tackle' | 'celebrate' | 'fall';

export function isWholeBody(anim: OneShot): anim is WholeBody {
  return anim === 'tackle' || anim === 'celebrate' || anim === 'fall';
}

/**
 * Write the pose of a whole-body one-shot.
 * @param u progress 0..1
 * @param t seconds since it started
 */
export function poseOneShot(anim: WholeBody, o: Float32Array, u: number, t: number): void {
  if (anim === 'tackle') tackle(o, u);
  else if (anim === 'celebrate') celebrate(o, u, t);
  else fall(o, u);
}
