/**
 * The character skeleton: bone order, joint heights and per-build proportions.
 * Shared by the geometry builder (which bone a part belongs to) and the rig
 * (where the joints are and how the pose channels map onto them).
 *
 * All numbers are metres in body space at scale 1: origin at the feet, +Y up,
 * +Z forward. The character's LEFT is +X.
 */
import type { Build } from '../core/contracts';

/* Bone indices. Pose channel offset = index * 3 (rx, ry, rz). */
export const B_HIPS = 0;
export const B_SPINE = 1;
export const B_HEAD = 2;
export const B_ARM_L = 3;
export const B_FORE_L = 4;
export const B_ARM_R = 5;
export const B_FORE_R = 6;
export const B_THIGH_L = 7;
export const B_SHIN_L = 8;
export const B_FOOT_L = 9;
export const B_THIGH_R = 10;
export const B_SHIN_R = 11;
export const B_FOOT_R = 12;
export const BONE_COUNT = 13;

/** Parent of each bone, -1 for the root. */
export const BONE_PARENT = [-1, B_HIPS, B_SPINE, B_SPINE, B_ARM_L, B_SPINE, B_ARM_R, B_HIPS, B_THIGH_L, B_SHIN_L, B_HIPS, B_THIGH_R, B_SHIN_R];

/** True for right-side bones: their ry and rz are mirrored when a pose is applied. */
export const BONE_MIRROR = [false, false, false, false, false, true, true, false, false, false, true, true, true];

/**
 * Bones of the Blender model, in the order its vertices count them. The pose drives the first
 * BONE_COUNT of them. The last two fold the eyes shut: the eyes are squeezed flat and the
 * lashes come down.
 */
export const MODEL_BONES = [
  'hips', 'spine', 'head', 'arm.L', 'fore.L', 'arm.R', 'fore.R',
  'thigh.L', 'shin.L', 'foot.L', 'thigh.R', 'shin.R', 'foot.R', 'eyes', 'lids',
];
export const B_EYES = 13;
export const B_LIDS = 14;

/* Joint heights. The same numbers stand at the top of scripts/art/blender/build_character.py. */
export const Y_ANKLE = 0.08;
export const Y_KNEE = 0.465;
export const Y_HIP = 0.865;
export const Y_HIPS = 0.885;
export const Y_SPINE = 0.95;
export const Y_SHOULDER = 1.29;
export const Y_ELBOW = 1.042;
export const Y_NECK = 1.385;
/** Middle of the eyes. */
export const Y_EYES = 1.402 + 0.124 * 1.1;
export const Z_EYES = 0.11;
/** How far the lashes drop to close the eyes. */
export const LID_DROP = 0.034;

export const THIGH_LEN = Y_HIP - Y_KNEE;
export const SHIN_LEN = Y_KNEE - Y_ANKLE;

export interface BuildDims {
  /** Torso width multiplier. */
  w: number;
  /** Torso depth multiplier. */
  d: number;
  /** Limb girth multiplier. */
  limb: number;
  /** Extra waist girth: negative = narrow waist, positive = belly. */
  belly: number;
  /** Shoulder joint x. */
  shoulderX: number;
  /** Hip joint x. */
  hipX: number;
  /** Blob shadow radius. */
  shadow: number;
}

export const BUILD_DIMS: Record<Build, BuildDims> = {
  slim: { w: 0.91, d: 0.92, limb: 0.9, belly: -0.03, shoulderX: 0.173, hipX: 0.088, shadow: 0.36 },
  normal: { w: 1, d: 1, limb: 1, belly: 0, shoulderX: 0.19, hipX: 0.095, shadow: 0.4 },
  stocky: { w: 1.16, d: 1.2, limb: 1.17, belly: 0.12, shoulderX: 0.222, hipX: 0.111, shadow: 0.47 },
};

/** Rest position of every bone in body space, written into `out` as x, y, z triples. */
export function restPositions(dims: BuildDims, out: Float32Array): void {
  const set = (bone: number, x: number, y: number, z: number): void => {
    out[bone * 3] = x;
    out[bone * 3 + 1] = y;
    out[bone * 3 + 2] = z;
  };
  set(B_HIPS, 0, Y_HIPS, 0);
  set(B_SPINE, 0, Y_SPINE, 0);
  set(B_HEAD, 0, Y_NECK, 0);
  set(B_ARM_L, dims.shoulderX, Y_SHOULDER, 0);
  set(B_FORE_L, dims.shoulderX, Y_ELBOW, 0);
  set(B_ARM_R, -dims.shoulderX, Y_SHOULDER, 0);
  set(B_FORE_R, -dims.shoulderX, Y_ELBOW, 0);
  set(B_THIGH_L, dims.hipX, Y_HIP, 0);
  set(B_SHIN_L, dims.hipX, Y_KNEE, 0);
  set(B_FOOT_L, dims.hipX, Y_ANKLE, 0);
  set(B_THIGH_R, -dims.hipX, Y_HIP, 0);
  set(B_SHIN_R, -dims.hipX, Y_KNEE, 0);
  set(B_FOOT_R, -dims.hipX, Y_ANKLE, 0);
}
