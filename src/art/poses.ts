/**
 * Procedural animation: every looping state and one-shot is a function that writes
 * a full pose into a Float32Array. Nothing here allocates.
 *
 * Pose layout: 3 floats (rx, ry, rz) per bone in skeleton order, then the hips offset
 * (x, y, z) in metres.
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
import { SHIN_LEN, THIGH_LEN, Y_ANKLE, Y_HIP } from './skeleton';

export const POSE_SIZE = 42;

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
const PY = POSE_PY;
const PZ = POSE_PZ;
const Y = 1;
const Z = 2;

/** Channel of the hips pitch and yaw, read by the rig for the shadow and for unwinding spins. */
export const POSE_HIPS_RX = HIPS;
export const POSE_HIPS_RY = HIPS + Y;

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

/** Sole of the boot relative to the ankle: how far the heel and the toe reach along Z. */
const HEEL_Z = 0.088;
const TOE_Z = 0.188;

/** Lowest point of one leg's sole below the hip joint, for a leg swinging in the forward plane. */
function legReach(thighPitch: number, knee: number, foot: number): number {
  const shinPitch = thighPitch + knee;
  const footPitch = shinPitch + foot;
  const c = Math.cos(footPitch);
  const s = Math.sin(footPitch);
  const heel = -Y_ANKLE * c + HEEL_Z * s;
  const toe = -Y_ANKLE * c - TOE_Z * s;
  return -THIGH_LEN * Math.cos(thighPitch) - SHIN_LEN * Math.cos(shinPitch) + (heel < toe ? heel : toe);
}

/**
 * The hips offset that puts the lower foot exactly on the ground for the leg angles in the pose.
 * `lean` is the forward pitch of the hips.
 */
export function groundedHipsY(o: Float32Array, lean: number): number {
  const l = legReach(lean + o[THIGH_L], o[SHIN_L], o[FOOT_L]);
  const r = legReach(lean + o[THIGH_R], o[SHIN_R], o[FOOT_R]);
  return -Y_HIP - (l < r ? l : r);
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

function walk(o: Float32Array, p: number): void {
  stand(o);
  const s = Math.sin(p);
  const swL = 0.5 + 0.5 * Math.cos(p + 0.35);
  const swR = 1 - swL;
  o[THIGH_L] = -0.05 - 0.42 * s;
  o[THIGH_R] = -0.05 + 0.42 * s;
  o[SHIN_L] = 0.1 + 0.8 * swL * swL;
  o[SHIN_R] = 0.1 + 0.8 * swR * swR;
  o[FOOT_L] = -(o[THIGH_L] + o[SHIN_L]) * 0.75;
  o[FOOT_R] = -(o[THIGH_R] + o[SHIN_R]) * 0.75;
  o[ARM_L] = 0.02 + 0.42 * s;
  o[ARM_R] = 0.02 - 0.42 * s;
  o[FORE_L] = -0.3 + 0.14 * s;
  o[FORE_R] = -0.3 - 0.14 * s;
  o[HIPS + Y] = -0.07 * s;
  o[SPINE + Y] = 0.16 * s;
  o[HEAD + Y] = -0.09 * s;
  o[HIPS + Z] = 0.025 * Math.cos(p);
  o[SPINE + Z] = -0.03 * Math.cos(p);
  o[SPINE] = 0.05;
  o[HEAD] = -0.04;
  // The lower foot is always on the ground: the bob comes from the legs themselves.
  o[PY] = groundedHipsY(o, 0);
}

/** k = 0 is a run, k = 1 a flat-out sprint. */
function run(o: Float32Array, p: number, k: number): void {
  stand(o);
  const s = Math.sin(p);
  const c = Math.cos(p);
  const amp = 0.62 + 0.2 * k;
  // Swing: the knee folds just after the foot leaves the ground. Stance: it gives a little under the body.
  const swL = 0.5 + 0.5 * Math.cos(p + 0.7);
  const swR = 1 - swL;
  const stL = c < 0 ? c * c : 0;
  const stR = c > 0 ? c * c : 0;
  const lean = 0.1 + 0.07 * k;
  o[HIPS] = lean;
  o[THIGH_L] = -0.22 - lean - amp * s;
  o[THIGH_R] = -0.22 - lean + amp * s;
  const flex = 1.25 + 0.25 * k;
  o[SHIN_L] = 0.3 + flex * swL * Math.sqrt(swL) + 0.45 * stL;
  o[SHIN_R] = 0.3 + flex * swR * Math.sqrt(swR) + 0.45 * stR;
  // Flat on the ground under the body, toes trailing in the air.
  o[FOOT_L] = -(lean + o[THIGH_L] + o[SHIN_L]) * (0.5 + 0.5 * stL) + 0.12 * (1 - stL);
  o[FOOT_R] = -(lean + o[THIGH_R] + o[SHIN_R]) * (0.5 + 0.5 * stR) + 0.12 * (1 - stR);
  o[SPINE] = 0.12 + 0.12 * k;
  o[HEAD] = -0.2 - 0.16 * k;
  o[HIPS + Y] = -0.1 * s;
  o[SPINE + Y] = 0.27 * s;
  o[HEAD + Y] = -0.17 * s;
  o[SPINE + Z] = -0.04 * c;
  const arm = 0.8 + 0.25 * k;
  o[ARM_L] = 0.12 + arm * s;
  o[ARM_R] = 0.12 - arm * s;
  o[ARM_L + Y] = -0.3;
  o[ARM_R + Y] = -0.3;
  o[ARM_L + Z] = 0.16;
  o[ARM_R + Z] = 0.16;
  o[FORE_L] = -1.5 - 0.1 * k + 0.3 * s;
  o[FORE_R] = -1.5 - 0.1 * k - 0.3 * s;
  // Never below the ground. Lowest under the standing leg, floating a little between strides.
  const grounded = groundedHipsY(o, lean);
  const flight = RUN_BASE + RUN_BASE_K * k + (RUN_HOP + RUN_HOP_K * k) * s * s;
  o[PY] = grounded > flight ? grounded : flight;
}

/* Hips height of the run between ground contacts: base at mid-stance plus a hop, by sprint amount k. */
const RUN_BASE = -0.07;
const RUN_BASE_K = -0.01;
const RUN_HOP = 0.045;
const RUN_HOP_K = 0.015;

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

/** Sitting on a seat about 0.4 m high. The root is where the hips are; the feet are 0.37 m in front. */
function sit(o: Float32Array, t: number): void {
  stand(o);
  const br = Math.sin(t * 1.7);
  o[PY] = -0.3;
  // Thighs slope down a little so the soles reach the ground with the shins upright.
  o[THIGH_L] = -1.4;
  o[THIGH_R] = -1.4;
  o[THIGH_L + Z] = 0.1;
  o[THIGH_R + Z] = 0.1;
  o[SHIN_L] = 1.4;
  o[SHIN_R] = 1.4;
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

/** Full stride cycles per second for the three gaits. */
const CADENCE: Partial<Record<AnimState, number>> = { walk: 1.35, run: 1.95, sprint: 2.4 };

export function cadenceOf(state: AnimState): number {
  return CADENCE[state] ?? 0;
}

/**
 * Write the pose of a looping state.
 * @param t seconds in this state (already offset per character so a crowd is not in sync)
 * @param phase stride phase in radians, shared by walk, run and sprint
 */
export function poseState(state: AnimState, o: Float32Array, t: number, phase: number): void {
  switch (state) {
    case 'idle':
      idle(o, t);
      break;
    case 'walk':
      walk(o, phase);
      break;
    case 'run':
      run(o, phase, 0);
      break;
    case 'sprint':
      run(o, phase, 1);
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

/** Laces shot: wind up, whip through, follow through with a small hop. Contact at u = 0.36. */
function kick(o: Float32Array, u: number): void {
  stand(o);
  const wind = pulse(u, 0, 0.18, 0.36);
  const swing = pulse(u, 0.2, 0.44, 1);
  const plant = pulse(u, 0, 0.3, 1);
  o[THIGH_L] = -0.22 * plant;
  o[SHIN_L] = 0.5 * plant;
  o[FOOT_L] = -0.28 * plant;
  // The hips rise through contact so the pointed toe clears the ground.
  o[PY] = -0.035 * plant + 0.05 * pulse(u, 0.4, 0.58, 0.85) + 0.075 * pulse(u, 0.2, 0.33, 0.48);
  o[THIGH_R] = 0.8 * wind - 1.25 * swing;
  o[THIGH_R + Z] = 0.08 * plant;
  o[SHIN_R] = 1.55 * wind + 0.3 * pulse(u, 0.5, 0.75, 1) + 0.3 * pulse(u, 0.24, 0.33, 0.44);
  o[FOOT_R] = 0.5 * pulse(u, 0.05, 0.4, 0.8);
  o[HIPS + Y] = -0.28 * wind + 0.32 * swing;
  o[SPINE + Y] = 0.3 * wind - 0.4 * swing;
  o[SPINE] = -0.14 * wind + 0.26 * swing;
  o[HEAD] = 0.22 * plant - 0.12 * swing;
  o[HEAD + Y] = -(o[HIPS + Y] + o[SPINE + Y]) * 0.8;
  o[ARM_L] = -0.95 * wind + 0.55 * swing;
  o[ARM_L + Z] = 0.25 + 0.5 * wind + 0.35 * swing;
  o[FORE_L] = -0.5 - 0.3 * wind;
  o[ARM_R] = 0.75 * wind - 0.45 * swing;
  o[ARM_R + Z] = 0.3 + 0.45 * swing;
  o[FORE_R] = -0.4;
}

/** Side-foot pass: the foot opens out and pushes through low. Contact at u = 0.38. */
function pass(o: Float32Array, u: number): void {
  stand(o);
  const wind = pulse(u, 0, 0.18, 0.38);
  const push = pulse(u, 0.2, 0.46, 1);
  const open = pulse(u, 0, 0.35, 1);
  const plant = pulse(u, 0, 0.3, 1);
  o[THIGH_L] = -0.14 * plant;
  o[SHIN_L] = 0.32 * plant;
  o[FOOT_L] = -0.18 * plant;
  o[PY] = -0.016 * plant;
  o[THIGH_R] = 0.42 * wind - 0.62 * push;
  o[THIGH_R + Y] = 0.95 * open;
  o[THIGH_R + Z] = 0.1 * open;
  o[SHIN_R] = 0.55 * wind + 0.12 * push;
  o[FOOT_R] = -0.15 * open;
  o[HIPS + Y] = -0.12 * wind + 0.14 * push;
  o[SPINE + Y] = 0.14 * wind - 0.18 * push;
  o[SPINE] = 0.1 * plant;
  o[HEAD] = 0.14 * plant;
  o[ARM_L] = -0.45 * wind + 0.3 * push;
  o[ARM_L + Z] = 0.25 + 0.25 * open;
  o[FORE_L] = -0.5;
  o[ARM_R] = 0.4 * wind - 0.25 * push;
  o[ARM_R + Z] = 0.25 + 0.3 * open;
  o[FORE_R] = -0.4;
}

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

/** Step-over: the right foot circles over the ball from inside to outside, then a burst off it to the left. */
function stepover(o: Float32Array, u: number): void {
  stand(o);
  const lift = pulse(u, 0, 0.27, 0.56);
  const feint = pulse(u, 0.08, 0.4, 0.72);
  const burst = pulse(u, 0.56, 0.8, 1);
  squat(o, 0.16 * pulse(u, 0, 0.5, 1));
  o[THIGH_R] += -0.8 * lift;
  o[THIGH_R + Z] = -0.38 * pulse(u, 0, 0.12, 0.3) + 0.62 * pulse(u, 0.2, 0.44, 0.72);
  o[SHIN_R] += 0.75 * lift;
  o[FOOT_R] += -0.2 * lift;
  o[THIGH_L] += -0.55 * burst;
  o[SHIN_L] += 0.7 * burst;
  o[THIGH_L + Z] = 0.3 * burst;
  o[SPINE + Z] = 0.26 * feint - 0.26 * burst;
  o[HIPS + Y] = -0.38 * feint + 0.34 * burst;
  o[SPINE + Y] = -0.2 * feint + 0.22 * burst;
  o[HEAD + Y] = 0.45 * feint - 0.4 * burst;
  o[SPINE] = 0.16;
  o[HEAD] = 0.1;
  o[ARM_R + Z] = 0.25 + 0.75 * feint;
  o[ARM_R] = 0.3 * feint - 0.5 * burst;
  o[ARM_L + Z] = 0.25 + 0.6 * burst;
  o[ARM_L] = -0.6 * feint + 0.35 * burst;
  o[FORE_L] = -0.7;
  o[FORE_R] = -0.7;
}

/** Roulette: one full turn to the left, dragging the ball with the right sole and then the left. */
function roulette(o: Float32Array, u: number): void {
  stand(o);
  const spin = ramp(u, 0.04, 0.94);
  const mid = pulse(u, 0, 0.5, 1);
  squat(o, 0.14 * mid);
  o[HIPS + Y] = TAU * spin;
  o[PY] += 0.03 * pulse(u, 0.3, 0.5, 0.7);
  const dragR = pulse(u, 0, 0.2, 0.46);
  const dragL = pulse(u, 0.42, 0.66, 0.92);
  o[THIGH_R] += -0.62 * dragR;
  o[SHIN_R] += 0.5 * dragR;
  o[FOOT_R] += 0.25 * dragR;
  o[THIGH_L] += -0.62 * dragL;
  o[SHIN_L] += 0.55 * dragL;
  o[FOOT_L] += 0.25 * dragL;
  o[SPINE] = 0.16 * mid;
  o[SPINE + Z] = -0.12 * mid;
  o[HEAD] = 0.12 * mid;
  o[ARM_L + Z] = 0.1 + 0.8 * mid;
  o[ARM_R + Z] = 0.1 + 0.8 * mid;
  o[ARM_L] = 0.2 * mid;
  o[ARM_R] = -0.2 * mid;
  o[FORE_L] = -0.16 - 0.35 * mid;
  o[FORE_R] = -0.16 - 0.35 * mid;
}

/** Rainbow flick: crouch over the ball, hop and whip both heels up behind, look up after it. */
function rainbow(o: Float32Array, u: number): void {
  stand(o);
  const crouch = pulse(u, 0, 0.18, 0.32) + 0.7 * pulse(u, 0.66, 0.8, 1);
  const flick = pulse(u, 0.2, 0.44, 0.72);
  const air = pulse(u, 0.24, 0.47, 0.72);
  squat(o, 0.42 * crouch);
  o[PY] += 0.15 * air;
  o[THIGH_L] += 0.3 * flick;
  o[THIGH_R] += 0.22 * flick;
  o[SHIN_L] += 1.75 * flick;
  o[SHIN_R] += 1.9 * flick;
  o[FOOT_L] += 0.5 * flick;
  o[FOOT_R] += 0.5 * flick;
  o[SPINE] = 0.34 * pulse(u, 0, 0.26, 0.6) - 0.1 * pulse(u, 0.5, 0.72, 1);
  o[HEAD] = 0.2 * pulse(u, 0, 0.2, 0.42) - 0.42 * pulse(u, 0.42, 0.68, 1);
  const armsBack = pulse(u, 0, 0.2, 0.4);
  const armsUp = pulse(u, 0.28, 0.52, 0.92);
  o[ARM_L] = 0.6 * armsBack - 1.5 * armsUp;
  o[ARM_R] = 0.6 * armsBack - 1.5 * armsUp;
  o[ARM_L + Z] = 0.16 + 0.3 * armsUp;
  o[ARM_R + Z] = 0.16 + 0.3 * armsUp;
  o[FORE_L] = -0.3 - 0.4 * armsUp;
  o[FORE_R] = -0.3 - 0.4 * armsUp;
}

/** Lane change: one sole rolls the ball across, a hop sideways off the other foot, hips stay square. */
function lanechange(o: Float32Array, u: number): void {
  stand(o);
  const roll = pulse(u, 0, 0.35, 0.8);
  const land = pulse(u, 0.45, 0.75, 1);
  squat(o, 0.18 * pulse(u, 0, 0.3, 1));
  o[PY] += 0.07 * pulse(u, 0.15, 0.45, 0.75);
  o[THIGH_R] += -0.5 * roll;
  o[THIGH_R + Z] = 0.42 * roll;
  o[SHIN_R] += 0.55 * roll;
  o[THIGH_L] += -0.25 * land;
  o[THIGH_L + Z] = 0.42 * land + 0.2 * roll;
  o[SHIN_L] += 0.35 * land;
  o[SPINE] = 0.2 * roll;
  o[HEAD] = 0.1 * roll;
  o[ARM_L + Z] = 0.15 + 0.85 * roll;
  o[ARM_R + Z] = 0.15 + 0.85 * roll;
  o[FORE_L] = -0.45;
  o[FORE_R] = -0.45;
}

/** Drag back: the right sole pulls the ball under the body while the weight rocks backward. */
function dragback(o: Float32Array, u: number): void {
  stand(o);
  const reach = pulse(u, 0, 0.18, 0.5);
  const pull = pulse(u, 0.25, 0.6, 1);
  squat(o, 0.2 * pulse(u, 0, 0.45, 1));
  o[THIGH_R] += -0.85 * reach + 0.35 * pull;
  o[SHIN_R] += 0.35 * reach + 0.8 * pull;
  o[FOOT_R] += -0.35 * reach + 0.3 * pull;
  o[THIGH_L] += -0.2 * pull;
  o[SPINE] = 0.28 * reach - 0.06 * pull;
  o[HEAD] = 0.16 * reach;
  o[ARM_L] = -0.7 * reach + 0.3 * pull;
  o[ARM_R] = 0.4 * reach - 0.4 * pull;
  o[ARM_L + Z] = 0.2 + 0.6 * pull;
  o[ARM_R + Z] = 0.2 + 0.6 * pull;
  o[FORE_L] = -0.5;
  o[FORE_R] = -0.5;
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

/** Friendly wave with the right hand. */
function wave(o: Float32Array, u: number, t: number): void {
  stand(o);
  const e = ramp(u, 0, 0.16) * (1 - ramp(u, 0.82, 1));
  squat(o, 0.05);
  o[ARM_R + Z] = 0.1 + 1.65 * e;
  o[ARM_R] = 0.1 * e;
  o[FORE_R] = -0.16 * (1 - e);
  o[FORE_R + Z] = (1.1 + 0.42 * Math.sin(t * 15)) * e;
  o[SPINE + Z] = -0.07 * e;
  o[HEAD + Z] = 0.1 * e;
  o[HEAD] = -0.06 * e;
  o[ARM_L + Z] = 0.1 + 0.05 * e;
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

/** Seconds each one-shot lasts. */
export const ONE_SHOT_DURATION: Record<OneShot, number> = {
  kick: 0.46,
  pass: 0.36,
  tackle: 0.7,
  stepover: 0.66,
  roulette: 0.7,
  rainbow: 0.8,
  lanechange: 0.42,
  dragback: 0.45,
  celebrate: 1.7,
  wave: 1.5,
  fall: 1.4,
};

/** Seconds to blend from the current pose into each one-shot. */
export const ONE_SHOT_BLEND_IN: Record<OneShot, number> = {
  kick: 0.06,
  pass: 0.05,
  tackle: 0.07,
  stepover: 0.07,
  roulette: 0.07,
  rainbow: 0.08,
  lanechange: 0.04,
  dragback: 0.05,
  celebrate: 0.12,
  wave: 0.14,
  fall: 0.06,
};

/**
 * Write the pose of a one-shot.
 * @param u progress 0..1
 * @param t seconds since it started
 */
export function poseOneShot(anim: OneShot, o: Float32Array, u: number, t: number): void {
  switch (anim) {
    case 'kick':
      kick(o, u);
      break;
    case 'pass':
      pass(o, u);
      break;
    case 'tackle':
      tackle(o, u);
      break;
    case 'stepover':
      stepover(o, u);
      break;
    case 'roulette':
      roulette(o, u);
      break;
    case 'rainbow':
      rainbow(o, u);
      break;
    case 'lanechange':
      lanechange(o, u);
      break;
    case 'dragback':
      dragback(o, u);
      break;
    case 'celebrate':
      celebrate(o, u, t);
      break;
    case 'wave':
      wave(o, u, t);
      break;
    case 'fall':
      fall(o, u);
      break;
  }
}
