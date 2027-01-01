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

/* Joint heights. */
export const Y_ANKLE = 0.075;
export const Y_KNEE = 0.42;
export const Y_HIP = 0.78;
export const Y_HIPS = 0.8;
export const Y_SPINE = 0.86;
export const Y_SHOULDER = 1.21;
export const Y_ELBOW = 0.95;
export const Y_NECK = 1.285;
/** Centre of the skull. */
export const Y_HEAD = 1.487;

export const THIGH_LEN = Y_HIP - Y_KNEE;
export const SHIN_LEN = Y_KNEE - Y_ANKLE;

/* Head size (the same for every build: a big head is the charm). */
export const HEAD_RX = 0.212;
export const HEAD_RY = 0.212;
export const HEAD_RZ = 0.204;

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
  slim: { w: 0.9, d: 0.9, limb: 0.98, belly: -0.06, shoulderX: 0.226, hipX: 0.09, shadow: 0.37 },
  normal: { w: 1, d: 1, limb: 1.14, belly: 0, shoulderX: 0.253, hipX: 0.1, shadow: 0.41 },
  stocky: { w: 1.16, d: 1.22, limb: 1.34, belly: 0.13, shoulderX: 0.294, hipX: 0.113, shadow: 0.48 },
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
