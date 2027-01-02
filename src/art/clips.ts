/**
 * One-shots laid over the run: Call, passes, shots and every skill move. The legs keep running
 * underneath (gait.ts); a clip moves the upper body and borrows one foot, or both, for the work.
 *
 * Every clip is written right-footed and leaves to the character's LEFT. The rig mirrors the
 * pose and the feet for the other side. Same pose layout and signs as poses.ts. Foot places
 * are ankles in body space: x to the left, y up, z ahead. No allocation.
 */
import type { OneShot } from '../core/contracts';
import type { Stride } from './gait';
import { POSE_PX, POSE_PY, POSE_SPIN, type WholeBody } from './poses';
import { SHIN_LEN, THIGH_LEN } from './skeleton';

export type LayerClip = Exclude<OneShot, WholeBody>;

const HIPS = 0;
const SPINE = 3;
const HEAD = 6;
const ARM_L = 9;
const ARM_R = 15;
const Y = 1;
const Z = 2;
const PY = POSE_PY;
const TAU = Math.PI * 2;

/** What a clip asks of the feet this frame. `act` is the working foot, `other` the standing one. */
export interface FootPlan {
  w: number;
  x: number;
  y: number;
  z: number;
  pitch: number;
}
export interface ClipFrame {
  act: FootPlan;
  other: FootPlan;
  /** The ball as the character sees it, already mirrored with the clip. */
  ballX: number;
  ballZ: number;
}

export const makeClipFrame = (): ClipFrame => ({
  act: { w: 0, x: 0, y: 0, z: 0, pitch: 0 },
  other: { w: 0, x: 0, y: 0, z: 0, pitch: 0 },
  ballX: 0,
  ballZ: 0.46,
});

const smooth = (x: number): number => {
  const t = x < 0 ? 0 : x > 1 ? 1 : x;
  return t * t * (3 - 2 * t);
};
/** 0 before a, 1 after b. */
const ramp = (t: number, a: number, b: number): number => smooth((t - a) / (b - a));
/** 0 at a, 1 at m, 0 at b. */
const pulse = (t: number, a: number, m: number, b: number): number => (t < m ? ramp(t, a, m) : 1 - ramp(t, m, b));

/** Bring an arm to this pose by weight w: swing, turn, lift, elbow. */
function arm(o: Float32Array, i: number, rx: number, ry: number, rz: number, elbow: number, w: number): void {
  o[i] += (rx - o[i]) * w;
  o[i + Y] += (ry - o[i + Y]) * w;
  o[i + Z] += (rz - o[i + Z]) * w;
  o[i + 3] += (elbow - o[i + 3]) * w;
  o[i + 3 + Z] *= 1 - w;
}

function foot(f: FootPlan, w: number, x: number, y: number, z: number, pitch: number): void {
  f.w = w;
  f.x = x;
  f.y = y;
  f.z = z;
  f.pitch = pitch;
}

/** Move a foot plan on toward another place. */
function toward(f: FootPlan, k: number, x: number, y: number, z: number, pitch: number): void {
  f.x += (x - f.x) * k;
  f.y += (y - f.y) * k;
  f.z += (z - f.z) * k;
  f.pitch += (pitch - f.pitch) * k;
}

/** Ankle height with the sole resting on top of the ball. */
const ON_BALL = 0.43;

/* ------------------------------------------------------------------ */
/* The clips. t = seconds since the start, c = when the boot meets the  */
/* ball, d = how long the clip lasts.                                   */
/* ------------------------------------------------------------------ */

/** Laces shot. */
function kick(o: Float32Array, f: ClipFrame, t: number, c: number): void {
  const k = t - c;
  const wind = pulse(k, -c, -c * 0.4, 0.01) * smooth(c / 0.14);
  const swing = ramp(k, -0.05, 0.07) * (1 - ramp(k, 0.16, 0.36));
  const all = ramp(t, 0, Math.min(0.06, c)) * (1 - ramp(k, 0.16, 0.34));
  foot(f.act, ramp(t, 0, Math.min(0.06, c)) * (1 - ramp(k, 0.17, 0.3)), -0.1, 0.44, -0.4, 1.1);
  toward(f.act, ramp(k, Math.max(-0.08, -c), 0), -0.05, 0.14, 0.42, 0.75);
  toward(f.act, ramp(k, 0, 0.13), 0.04, 0.5, 0.56, 0.35);
  o[PY] -= 0.04 * all;
  o[HIPS + Y] += -0.3 * wind + 0.34 * swing;
  o[SPINE + Y] += 0.34 * wind - 0.42 * swing;
  o[SPINE] += -0.14 * wind + 0.2 * swing;
  o[HEAD] += 0.14 * all;
  arm(o, ARM_L, -0.95 * wind + 0.5 * swing, 0, 0.3 + 0.5 * wind + 0.45 * swing, -0.5 - 0.3 * wind, all);
  arm(o, ARM_R, 0.75 * wind - 0.55 * swing, 0, 0.35 + 0.4 * swing, -0.5, all);
}

/** Side-foot pass: low and short. */
function pass(o: Float32Array, f: ClipFrame, t: number, c: number): void {
  const k = t - c;
  const wind = pulse(k, -c, -c * 0.4, 0.01) * smooth(c / 0.12);
  const push = ramp(k, -0.04, 0.06) * (1 - ramp(k, 0.1, 0.28));
  const all = ramp(t, 0, Math.min(0.06, c)) * (1 - ramp(k, 0.1, 0.28));
  foot(f.act, ramp(t, 0, Math.min(0.06, c)) * (1 - ramp(k, 0.11, 0.23)), -0.1, 0.24, -0.26, 0.5);
  toward(f.act, ramp(k, Math.max(-0.07, -c), 0), -0.05, 0.12, 0.36, -0.05);
  toward(f.act, ramp(k, 0, 0.1), 0.05, 0.22, 0.52, -0.15);
  o[PY] -= 0.025 * all;
  o[HIPS + Y] += -0.16 * wind + 0.2 * push;
  o[SPINE + Y] += 0.16 * wind - 0.22 * push;
  o[SPINE] += 0.06 * all;
  o[HEAD] += 0.12 * all;
  arm(o, ARM_L, -0.5 * wind + 0.3 * push, 0, 0.45, -0.6, all * 0.9);
  arm(o, ARM_R, 0.45 * wind - 0.35 * push, 0, 0.45, -0.6, all * 0.9);
}

/** Right arm up and waving, legs free. */
function wave(o: Float32Array, t: number, d: number): void {
  const e = ramp(t, 0, 0.13) * (1 - ramp(t, d - 0.22, d));
  arm(o, ARM_R, 0.05, 0, 2.68 + 0.1 * Math.sin(t * 15), -0.05, e);
  o[ARM_R + 3 + Z] += 0.5 * Math.sin(t * 15) * e;
  o[SPINE + Z] -= 0.08 * e;
  o[HEAD] -= 0.1 * e;
}

/** The right foot circles the ball from the inside out, the shoulders go with it, then off to the left. */
function stepover(o: Float32Array, f: ClipFrame, t: number): void {
  const bx = f.ballX, bz = Math.min(0.5, f.ballZ);
  foot(f.act, ramp(t, 0, 0.05) * (1 - ramp(t, 0.3, 0.4)), bx + 0.17, 0.3, bz - 0.14, 0.2);
  toward(f.act, ramp(t, 0.04, 0.15), bx + 0.04, 0.49, bz + 0.07, 0.1);
  toward(f.act, ramp(t, 0.13, 0.25), bx - 0.3, 0.3, bz + 0.02, 0.1);
  toward(f.act, ramp(t, 0.24, 0.36), bx - 0.3, 0.11, bz - 0.24, 0);
  const sell = pulse(t, 0.02, 0.2, 0.38);
  const burst = pulse(t, 0.28, 0.42, 0.66);
  o[PY] -= 0.05 * pulse(t, 0, 0.22, 0.5);
  o[HIPS + Y] += -0.3 * sell + 0.28 * burst;
  o[SPINE + Z] += 0.34 * sell - 0.26 * burst;
  o[SPINE + Y] += -0.26 * sell + 0.2 * burst;
  o[HEAD + Y] += -0.3 * sell + 0.35 * burst;
  arm(o, ARM_R, 0.25, 0, 1.05, -0.5, sell * 0.9);
  arm(o, ARM_L, -0.6, 0, 0.55, -0.8, sell * 0.8);
  arm(o, ARM_L, 0.3, 0, 0.9, -0.6, burst * 0.6);
}

/** Body feint: a wide plant to the right with the shoulder dropped over it, then away to the left. */
function feint(o: Float32Array, t: number): void {
  const sell = pulse(t, 0, 0.1, 0.25);
  const burst = pulse(t, 0.14, 0.3, 0.52);
  o[PY] -= 0.11 * sell + 0.03 * burst;
  o[HIPS + Z] += 0.12 * sell - 0.1 * burst;
  o[SPINE + Z] += 0.38 * sell - 0.3 * burst;
  o[SPINE + Y] += -0.4 * sell + 0.3 * burst;
  o[HEAD + Y] += -0.45 * sell + 0.4 * burst;
  o[HEAD + Z] -= 0.2 * sell;
  arm(o, ARM_R, 0.3, 0, 0.95, -0.7, sell);
  arm(o, ARM_L, -0.8, 0, 0.5, -1, sell * 0.9);
  arm(o, ARM_L, 0.4, 0, 0.8, -0.8, burst * 0.7);
}

/** One sole rolls the ball across to the left and the body hops after it, hips square. */
function lanechange(o: Float32Array, f: ClipFrame, t: number): void {
  foot(f.act, ramp(t, 0, 0.04) * (1 - ramp(t, 0.15, 0.25)), f.ballX - 0.03, ON_BALL, Math.min(0.48, f.ballZ) - 0.05, 0.15);
  const roll = pulse(t, 0, 0.1, 0.3);
  o[PY] += -0.05 * pulse(t, 0, 0.06, 0.16) + 0.07 * pulse(t, 0.08, 0.18, 0.3) - 0.05 * pulse(t, 0.26, 0.34, 0.46);
  o[SPINE + Z] += 0.22 * roll - 0.18 * pulse(t, 0.2, 0.33, 0.46);
  o[HIPS + Y] += -0.12 * roll;
  o[HEAD] += 0.1 * roll;
  arm(o, ARM_L, -0.1, 0, 1.1, -0.45, roll * 0.9);
  arm(o, ARM_R, 0.1, 0, 1, -0.45, roll * 0.9);
}

/** The right sole stops the ball and pulls it back under the body; the weight sits back. */
function dragback(o: Float32Array, f: ClipFrame, t: number): void {
  foot(f.act, ramp(t, 0, 0.05) * (1 - ramp(t, 0.24, 0.36)), f.ballX - 0.02, ON_BALL, Math.min(0.5, f.ballZ) - 0.03, 0.1);
  const stop = pulse(t, 0, 0.1, 0.3);
  const pull = pulse(t, 0.1, 0.24, 0.48);
  o[PY] -= 0.07 * pulse(t, 0, 0.14, 0.44);
  o[SPINE] += 0.2 * stop - 0.22 * pull;
  o[HIPS] -= 0.1 * pull;
  o[HEAD] += 0.16 * stop + 0.1 * pull;
  arm(o, ARM_L, -0.9 * stop + 0.2 * pull, 0, 0.5 + 0.4 * pull, -0.5, Math.max(stop, pull) * 0.9);
  arm(o, ARM_R, 0.5 * stop - 0.5 * pull, 0, 0.5 + 0.4 * pull, -0.5, Math.max(stop, pull) * 0.9);
}

/** One full turn to the left over the ball: right sole, turn the back, left sole. */
function roulette(o: Float32Array, f: ClipFrame, t: number, d: number): void {
  const u = t / d;
  o[POSE_SPIN] = TAU * ramp(u, 0, 1);
  const near = Math.hypot(f.ballX, f.ballZ) > 0.4 ? 0.4 / Math.hypot(f.ballX, f.ballZ) : 1;
  const bx = f.ballX * near, bz = f.ballZ * near;
  foot(f.act, ramp(u, 0, 0.06) * (1 - ramp(u, 0.24, 0.36)), bx, ON_BALL, bz - 0.04, 0.1);
  foot(f.other, ramp(u, 0.42, 0.52) * (1 - ramp(u, 0.68, 0.8)), bx, ON_BALL, bz - 0.04, 0.1);
  const on = pulse(u, 0, 0.45, 1);
  o[PY] -= 0.06 * on;
  o[SPINE] += 0.12 * on;
  // Into the turn.
  o[SPINE + Z] -= 0.16 * on;
  o[HEAD + Y] += 0.5 * pulse(u, 0.1, 0.5, 0.95);
  o[HEAD] += 0.1 * on;
  arm(o, ARM_L, 0.2, 0, 1.15, -0.5, on);
  arm(o, ARM_R, -0.2, 0, 1.15, -0.5, on);
}

/** Both heels whip the ball up and over from behind; a hop, and the eyes follow it. */
function rainbow(o: Float32Array, f: ClipFrame, t: number): void {
  foot(f.act, ramp(t, 0, 0.03) * (1 - ramp(t, 0.24, 0.38)), -0.05, 0.16, 0.2, 0.3);
  toward(f.act, ramp(t, 0.01, 0.14), -0.1, 0.58, -0.36, 1.5);
  foot(f.other, ramp(t, 0.03, 0.1) * (1 - ramp(t, 0.2, 0.34)), 0.1, 0.34, -0.3, 1.3);
  const bend = pulse(t, 0, 0.07, 0.3);
  const look = pulse(t, 0.14, 0.34, 0.8);
  o[PY] += 0.15 * pulse(t, 0.04, 0.2, 0.38) - 0.06 * pulse(t, 0.34, 0.44, 0.6);
  o[SPINE] += 0.32 * bend - 0.14 * look;
  o[HEAD] += -0.45 * look;
  arm(o, ARM_L, 0.5 * bend - 0.5 * look, 0, 0.9, -0.6, Math.max(bend, look) * 0.9);
  arm(o, ARM_R, 0.5 * bend - 0.5 * look, 0, 0.9, -0.6, Math.max(bend, look) * 0.9);
}

/** A dip, a toe poke between the legs in front, and a lean into the run around. */
function nutmeg(o: Float32Array, f: ClipFrame, t: number, c: number): void {
  const k = t - c;
  foot(f.act, ramp(t, 0, Math.min(0.05, c)) * (1 - ramp(k, 0.1, 0.2)), -0.03, 0.12, 0.34, 0.15);
  toward(f.act, ramp(k, 0, 0.08), 0.0, 0.13, 0.56, 0.35);
  const dip = pulse(t, 0, 0.08, 0.26);
  const round = pulse(t, 0.12, 0.28, 0.6);
  o[PY] -= 0.08 * dip + 0.03 * round;
  o[SPINE] += 0.22 * dip + 0.06 * round;
  o[SPINE + Z] += 0.1 * dip - 0.28 * round;
  o[HIPS + Z] -= 0.08 * round;
  o[HEAD] += 0.25 * dip - 0.05 * round;
  o[HEAD + Y] -= 0.3 * round;
  arm(o, ARM_L, -0.5, 0, 0.8, -0.7, dip * 0.9);
  arm(o, ARM_R, 0.5, 0, 0.8, -0.7, dip * 0.9);
  arm(o, ARM_R, -0.7, 0, 0.75, -0.9, round * 0.6);
}

/** Legs wide and too late: looks down between them, knees together, then round at where it went. */
function nutmegged(o: Float32Array, t: number, d: number): void {
  const wide = pulse(t, 0, 0.1, 0.5);
  const down = pulse(t, 0.03, 0.2, 0.52);
  const back = ramp(t, 0.38, 0.6) * (1 - ramp(t, d - 0.2, d));
  o[PY] -= 0.13 * wide + 0.03 * back;
  o[SPINE] += 0.5 * down + 0.1 * back;
  o[HEAD] += 0.45 * down;
  o[HIPS + Y] += 0.25 * back;
  o[SPINE + Y] += 0.75 * back;
  o[HEAD + Y] += 0.75 * back;
  const both = Math.max(wide, down);
  arm(o, ARM_L, -0.7, 0, 0.55, -0.5, both * 0.9);
  arm(o, ARM_R, -0.7, 0, 0.55, -0.5, both * 0.9);
  arm(o, ARM_L, 0.2, 0, 1.2, -0.7, back * 0.7);
  arm(o, ARM_R, 0.1, 0, 1.2, -0.7, back * 0.7);
}

/** Wrong-footed: the weight goes right, the arms fight for balance. */
function stumble(o: Float32Array, t: number): void {
  const sway = pulse(t, 0, 0.14, 0.42);
  const save = pulse(t, 0.2, 0.36, 0.6);
  o[PY] -= 0.1 * sway;
  o[HIPS + Z] += 0.14 * sway;
  o[SPINE + Z] += 0.36 * sway - 0.16 * save;
  o[SPINE + Y] += -0.3 * sway + 0.3 * save;
  o[HEAD + Z] -= 0.22 * sway;
  arm(o, ARM_L, -0.3, 0, 1.55, -0.35, Math.max(sway, save));
  arm(o, ARM_R, 0.35, 0, 1.0, -0.5, Math.max(sway, save));
}

/* ------------------------------------------------------------------ */

/** Seconds each one-shot lasts. A kick or a pass lasts this long after the contact. */
export const CLIP_DURATION: Record<OneShot, number> = {
  kick: 0.36,
  pass: 0.28,
  tackle: 0.7,
  stepover: 0.66,
  roulette: 0.7,
  rainbow: 0.8,
  lanechange: 0.46,
  dragback: 0.48,
  feint: 0.52,
  nutmeg: 0.6,
  nutmegged: 1,
  stumble: 0.6,
  celebrate: 1.7,
  wave: 1.5,
  fall: 1.4,
};

/** Wind-up before the boot meets the ball, unless the caller knows better. */
export const CLIP_CONTACT: Partial<Record<OneShot, number>> = { kick: 0.17, pass: 0.14, nutmeg: 0.05 };

/** A clip begins: send the feet where it needs them. `act` is the working foot, `m` -1 when mirrored. */
export function startClip(anim: LayerClip, stride: Stride, act: number, m: number, yaw: number): void {
  switch (anim) {
    case 'wave':
      break;
    case 'feint':
      stride.stepTo(act, -0.36 * m, 0.1, yaw, 0.09);
      break;
    case 'stumble':
      stride.stepTo(act, -0.36 * m, 0.02, yaw, 0.13);
      break;
    case 'nutmegged':
      stride.stepTo(0, 0.32, 0.02, yaw, 0.09);
      stride.stepTo(1, -0.32, 0.02, yaw, 0.11);
      break;
    default:
      stride.takeFoot(act);
  }
}

/** Lay a clip over the pose `o` and fill the foot plans in `f`. */
export function layClip(anim: LayerClip, o: Float32Array, f: ClipFrame, t: number, c: number, d: number): void {
  switch (anim) {
    case 'kick':
      kick(o, f, t, c);
      break;
    case 'pass':
      pass(o, f, t, c);
      break;
    case 'wave':
      wave(o, t, d);
      break;
    case 'stepover':
      stepover(o, f, t);
      break;
    case 'feint':
      feint(o, t);
      break;
    case 'lanechange':
      lanechange(o, f, t);
      break;
    case 'dragback':
      dragback(o, f, t);
      break;
    case 'roulette':
      roulette(o, f, t, d);
      break;
    case 'rainbow':
      rainbow(o, f, t);
      break;
    case 'nutmeg':
      nutmeg(o, f, t, c);
      break;
    case 'nutmegged':
      nutmegged(o, t, d);
      break;
    case 'stumble':
      stumble(o, t);
      break;
  }
}

/** How far the knees bend in the street stance, radians, and what that takes off the height of the hips. */
const STANCE_BEND = 0.72;
const STANCE_LOW = (THIGH_LEN + SHIN_LEN) * (1 - Math.cos(STANCE_BEND));

/**
 * Street stance, laid over the run by weight w like a clip but for as long as it is held. The ball
 * is under the right sole, the opponent is to the left: weight on the left leg, chest over the
 * knees, near arm out toward them, far arm back, eyes on them. `creep` (0..1) is how much the body
 * is moving, t only breathes. The foot on the ball is planned by the rig.
 */
export function layStance(o: Float32Array, w: number, hipX: number, creep: number, t: number): void {
  const sway = Math.sin(t * 3.1);
  const to = (i: number, v: number): void => {
    o[i] += (v - o[i]) * w;
  };
  to(PY, -STANCE_LOW + 0.012 * sway);
  to(POSE_PX, hipX * (0.75 - 0.35 * creep));
  to(HIPS, 0.14);
  to(HIPS + Y, 0.2);
  to(HIPS + Z, -0.05);
  to(SPINE, 0.3);
  to(SPINE + Y, 0.38 + 0.03 * sway);
  to(SPINE + Z, 0.06);
  to(HEAD, -0.2);
  to(HEAD + Y, 0.62);
  to(HEAD + Z, 0);
  arm(o, ARM_L, -0.35, 0, 1.12 + 0.05 * sway, -0.5, w);
  arm(o, ARM_R, 0.5, 0, 0.95 - 0.05 * sway, -0.7, w);
}

/** Swap left and right in the upper body, in place. Done before and after a mirrored clip. */
export function mirrorUpper(o: Float32Array): void {
  for (let i = HIPS; i <= HEAD; i += 3) {
    o[i + Y] = -o[i + Y];
    o[i + Z] = -o[i + Z];
  }
  for (let i = 0; i < 6; i++) {
    const a = o[ARM_L + i];
    o[ARM_L + i] = o[ARM_R + i];
    o[ARM_R + i] = a;
  }
  o[POSE_PX] = -o[POSE_PX];
  o[POSE_SPIN] = -o[POSE_SPIN];
}
