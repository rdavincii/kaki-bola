/**
 * Reusable town props. Each one appends its geometry to the batcher and, where it is
 * solid, registers a collider. Props that would crowd a named standing spot skip themselves.
 */
import { PALETTE } from '../core/gfx';
import { SPOTS } from '../data/locations';
import type { Batcher } from './batch';
import type { ColliderWorld } from './collide';
import { LIT_SIGNS, SIGNS, type SignId } from './signs';
import { BODY_PAINT, FABRIC, METAL, OPENING, PLASTIC, SHADE, WOOD, glow } from './surfaces';

const P = PALETTE;
const HALF_PI = Math.PI / 2;

export interface Kit {
  b: Batcher;
  w: ColliderWorld;
  rnd: () => number;
  /** Set while the backdrop beyond the boundary is built: props drop the detail nobody can see. */
  far?: boolean;
}

/**
 * Nothing opaque may hang between head height and this without a camera collider: the
 * follow camera flies at 2.3 to 2.85 m and treats poles and see-through fences as open air.
 */
export const CAMERA_CLEAR = 3.1;

/** Height of the soft ground patches: above every painted line, below the characters' blob shadows. */
const Y_SHADE = 0.023;
/** Where the day sun throws a shadow: this far along x and z for every metre of height. */
const SUN_X = -0.54;
const SUN_Z = -0.38;

/** Soft dark patch under something parked of height h, stretched the way the day sun would throw it. */
export function shade(k: Kit, x0: number, z0: number, x1: number, z1: number, h: number): void {
  const reach = h * 0.55;
  k.b.flat(P.ink, x0 + SUN_X * reach, z0 + SUN_Z * reach, x1 + 0.06, z1 + 0.06, Y_SHADE, SHADE);
}

/** Deterministic random numbers so the town is identical on every visit. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const SPOT_LIST = Object.values(SPOTS);
/** Radius every spot keeps free of props and colliders. */
export const SPOT_CLEAR = 3;

/** True when a prop of footprint radius r at (x, z) stays out of every spot's clear circle. */
export function clearOfSpots(x: number, z: number, r: number): boolean {
  for (const s of SPOT_LIST) {
    if (Math.hypot(s.x - x, s.z - z) < SPOT_CLEAR + r + 0.2) return false;
  }
  return true;
}

/* ------------------------------------------------------------------ */
/* Plants                                                              */
/* ------------------------------------------------------------------ */

/** Rain tree: the wide umbrella crown that shades every Malaysian field. */
export function rainTree(k: Kit, x: number, z: number, s = 1, solid = true): void {
  if (solid && !clearOfSpots(x, z, 0.5 * s)) return;
  const { b } = k;
  // The crown always starts above 3.3 m, whatever the size, so the camera passes under it.
  const base = 3.3;
  b.cyl(P.trunk, x, 0, z, 0.26 * s, 0.42 * s, base + 0.6 * s, 6, { open: true });
  const a = k.rnd() * Math.PI * 2;
  // The light crown throws the tree's shade. Beyond the boundary a coarse one is enough.
  b.blob(P.leaf, x, base + 1.75 * s, z, 4.1 * s, 1.75 * s, 4.1 * s, k.far ? 0 : 1, { ry: a });
  if (!k.far) {
    b.blob(P.leafDark, x + Math.cos(a) * 1.9 * s, base + 1.2 * s, z + Math.sin(a) * 1.9 * s, 2.5 * s, 1.15 * s, 2.5 * s, 0);
    b.blob(P.leafDark, x - Math.cos(a) * 1.7 * s, base + 1.3 * s, z - Math.sin(a) * 1.7 * s, 2.3 * s, 1.1 * s, 2.3 * s, 0, {
      ry: 1,
    });
  }
  if (solid) {
    k.w.addCircle(x, z, 0.45 * s, 3);
    k.w.addPost(x, z, 0.34 * s);
  }
}

/** Coconut palm with a slight lean. */
export function palm(k: Kit, x: number, z: number, h = 6.5, solid = true): void {
  if (solid && !clearOfSpots(x, z, 0.3)) return;
  const { b } = k;
  const a = k.rnd() * Math.PI * 2;
  const lean = 0.5 + k.rnd() * 0.7;
  const mx = x + Math.cos(a) * lean * 0.35;
  const mz = z + Math.sin(a) * lean * 0.35;
  const tx = x + Math.cos(a) * lean;
  const tz = z + Math.sin(a) * lean;
  b.strut(P.trunk, x, 0, z, mx, h * 0.5, mz, 0.2, 5);
  b.strut(P.trunk, mx, h * 0.5, mz, tx, h, tz, 0.15, 5);
  if (!k.far) b.blob(P.wood, tx + 0.1, h - 0.28, tz + 0.06, 0.26, 0.17, 0.22, 0);
  const fronds = 6;
  for (let i = 0; i < fronds; i++) {
    const f = a + (i / fronds) * Math.PI * 2 + k.rnd() * 0.3;
    const dx = Math.cos(f);
    const dz = Math.sin(f);
    const px = -dz;
    const pz = dx;
    // Every other frond is light and throws a shadow: enough for the pattern on the ground.
    const color = i % 2 === 0 && !k.far ? P.leaf : P.leafDark;
    const w0 = 0.22;
    const w1 = 0.42;
    const m = 1.5;
    const e = 2.9;
    const my = h + 0.45;
    const ey = h - 0.75 - k.rnd() * 0.4;
    b.quad2(color, [
      tx - px * w0, h, tz - pz * w0,
      tx + px * w0, h, tz + pz * w0,
      tx + dx * m + px * w1, my, tz + dz * m + pz * w1,
      tx + dx * m - px * w1, my, tz + dz * m - pz * w1,
    ]);
    b.quad2(color, [
      tx + dx * m - px * w1, my, tz + dz * m - pz * w1,
      tx + dx * m + px * w1, my, tz + dz * m + pz * w1,
      tx + dx * e + px * 0.06, ey, tz + dz * e + pz * 0.06,
      tx + dx * e - px * 0.06, ey, tz + dz * e - pz * 0.06,
    ]);
  }
  if (solid) {
    k.w.addCircle(x, z, 0.24, 3);
    k.w.addPost(x, z, 0.24);
  }
}

/** Banana plant: a clump of big leaves held up above the camera, so the grove can be walked through. */
export function bananaTree(k: Kit, x: number, z: number): void {
  if (!clearOfSpots(x, z, 0.3)) return;
  const { b } = k;
  b.cyl(P.leaf, x, 0, z, 0.1, 0.16, 2.7, 5, { open: true });
  const a0 = k.rnd() * 6;
  for (let i = 0; i < 4; i++) {
    const f = a0 + i * 1.6 + k.rnd() * 0.4;
    const dx = Math.cos(f);
    const dz = Math.sin(f);
    const px = -dz * 0.32;
    const pz = dx * 0.32;
    b.quad2(i % 2 === 0 ? P.leaf : P.leafDark, [
      x - px * 0.4, 2.65, z - pz * 0.4,
      x + px * 0.4, 2.65, z + pz * 0.4,
      x + dx * 1.5 + px, 3.75 - i * 0.12, z + dz * 1.5 + pz,
      x + dx * 1.5 - px, 3.75 - i * 0.12, z + dz * 1.5 - pz,
    ]);
  }
  k.w.addCircle(x, z, 0.22, 2.4);
  k.w.addPost(x, z, 0.35);
}

export function bush(k: Kit, x: number, z: number, r = 0.8): void {
  if (!clearOfSpots(x, z, r)) return;
  k.b.blob(k.rnd() < 0.5 ? P.leafDark : P.leaf, x, r * 0.55, z, r, r * 0.75, r, 0, { ry: k.rnd() * 3 });
  k.w.addCircle(x, z, r * 0.75, r * 1.2);
}

/** Clipped hedge between two corners. */
export function hedge(k: Kit, x0: number, z0: number, x1: number, z1: number, h = 1.1): void {
  const cx = (x0 + x1) / 2;
  const cz = (z0 + z1) / 2;
  const sx = Math.abs(x1 - x0);
  const sz = Math.abs(z1 - z0);
  k.b.boxB(P.leafDark, cx, 0, cz, sx, h, sz);
  k.b.boxB(P.leaf, cx, h, cz, sx * 0.92 + 0.02, 0.12, sz * 0.92 + 0.02);
  k.w.addBox(x0, z0, x1, z1, h + 0.12, false);
}

/* ------------------------------------------------------------------ */
/* Street furniture                                                    */
/* ------------------------------------------------------------------ */

/** Street lamp. The arm points along armYaw (yaw convention: 0 = +Z). */
export function lamp(k: Kit, x: number, z: number, armYaw: number, h = 5.4): void {
  if (!clearOfSpots(x, z, 0.15)) return;
  const { b } = k;
  const ax = Math.sin(armYaw);
  const az = Math.cos(armYaw);
  b.strut(P.metal, x, 0, z, x, h, z, 0.07, 5);
  b.strut(P.metal, x, h - 0.05, z, x + ax * 1.3, h + 0.25, z + az * 1.3, 0.05, 4);
  // Daylight: the lamp is off. A white plastic diffuser, not a glow.
  b.box(P.white, x + ax * 1.35, h + 0.18, z + az * 1.35, 0.32, 0.12, 0.32, { ...PLASTIC, ry: armYaw });
  k.w.addCircle(x, z, 0.13, h);
  k.w.addPost(x, z, 0.08);
}

/**
 * Pole with an atlas sign on both sides (street names, bus route).
 * The plate always hangs above CAMERA_CLEAR: a plate at eye height on a thin pole is a
 * board the follow camera ends up behind.
 */
export function signPost(k: Kit, x: number, z: number, id: SignId, ry: number, w = 1.5, h = 0.38, y = 3.4): void {
  if (!clearOfSpots(x, z, 0.12)) return;
  const { b } = k;
  const cy = Math.max(y, CAMERA_CLEAR + h / 2 + 0.05);
  b.strut(P.metal, x, 0, z, x, cy + h / 2 + 0.1, z, 0.045, 4);
  const nx = Math.sin(ry) * 0.03;
  const nz = Math.cos(ry) * 0.03;
  const lit = LIT_SIGNS.has(id);
  b.sign(SIGNS[id], x + nx, cy, z + nz, w, h, ry, lit);
  b.sign(SIGNS[id], x - nx, cy, z - nz, w, h, ry + Math.PI, lit);
  k.w.addCircle(x, z, 0.1, 3);
}

/** Park bench. alongX: the seat runs east-west. facing: +1 looks toward +Z / +X, -1 the other way. */
export function bench(k: Kit, x: number, z: number, alongX: boolean, facing: 1 | -1): void {
  if (!clearOfSpots(x, z, 1.0)) return;
  const { b } = k;
  const L = 1.8;
  const D = 0.5;
  const sx = alongX ? L : D;
  const sz = alongX ? D : L;
  b.boxB(P.wood, x, 0.4, z, sx, 0.08, sz);
  const bo = -facing * (D / 2 - 0.03);
  if (alongX) {
    b.boxB(P.wood, x, 0.55, z + bo, L, 0.42, 0.06);
    b.boxB(P.metal, x - 0.75, 0, z, 0.07, 0.42, D);
    b.boxB(P.metal, x + 0.75, 0, z, 0.07, 0.42, D);
  } else {
    b.boxB(P.wood, x + bo, 0.55, z, 0.06, 0.42, L);
    b.boxB(P.metal, x, 0, z - 0.75, D, 0.42, 0.07);
    b.boxB(P.metal, x, 0, z + 0.75, D, 0.42, 0.07);
  }
  k.w.addBox(x - sx / 2, z - sz / 2, x + sx / 2, z + sz / 2, 0.95, false);
}

export function bin(k: Kit, x: number, z: number, color: number = P.pandan): void {
  if (!clearOfSpots(x, z, 0.4)) return;
  k.b.boxB(color, x, 0, z, 0.6, 1.0, 0.7, PLASTIC);
  k.b.boxB(P.black, x, 1.0, z, 0.66, 0.08, 0.76, PLASTIC);
  k.w.addCircle(x, z, 0.42, 1.1);
}

/** A plastic drum (tong): blue, red or yellow, in every yard. */
export function drum(k: Kit, x: number, z: number, color: number): void {
  if (!clearOfSpots(x, z, 0.35)) return;
  k.b.cyl(color, x, 0, z, 0.3, 0.3, 0.9, 8, PLASTIC);
  k.w.addCircle(x, z, 0.32, 0.9);
}

/** Stack of old tyres. */
export function tyres(k: Kit, x: number, z: number, n = 3): void {
  if (!clearOfSpots(x, z, 0.4)) return;
  for (let i = 0; i < n; i++) k.b.cyl(P.black, x + (i % 2) * 0.05, i * 0.22, z, 0.36, 0.36, 0.2, 8);
  k.w.addCircle(x, z, 0.38, n * 0.22);
}

export function crate(k: Kit, x: number, z: number, s = 0.7, color: number = P.wood): void {
  if (!clearOfSpots(x, z, s * 0.7)) return;
  k.b.boxB(color, x, 0, z, s, s, s, { ...WOOD, ry: k.rnd() * 0.5 });
  k.w.addCircle(x, z, s * 0.62, s);
}

/** Round plastic table with four stools, mamak style. */
export function tableSet(k: Kit, x: number, z: number, top: number, stool: number): void {
  if (!clearOfSpots(x, z, 0.95)) return;
  const { b } = k;
  b.cyl(top, x, 0.68, z, 0.52, 0.52, 0.05, 8, PLASTIC);
  b.cyl(P.white, x, 0, z, 0.05, 0.12, 0.68, 4, { ...PLASTIC, open: true });
  const a0 = k.rnd() * 1.5;
  for (let i = 0; i < 4; i++) {
    const a = a0 + i * HALF_PI;
    b.cyl(stool, x + Math.cos(a) * 0.8, 0, z + Math.sin(a) * 0.8, 0.15, 0.19, 0.44, 6, PLASTIC);
  }
  k.w.addCircle(x, z, 0.98, 0.8);
}

/* ------------------------------------------------------------------ */
/* Vehicles                                                            */
/* ------------------------------------------------------------------ */

/**
 * Small hatchback. alongX: parked east-west. dir: which way the nose points along that axis.
 * Body colours: sambal, langit, cream or kunyit (one glossy material each).
 */
export function car(k: Kit, x: number, z: number, alongX: boolean, color: number, dir: 1 | -1 = 1): void {
  if (!clearOfSpots(x, z, 2.2)) return;
  const { b } = k;
  const L = 3.9;
  const Wd = 1.7;
  const sx = alongX ? L : Wd;
  const sz = alongX ? Wd : L;
  const ox = alongX ? dir : 0;
  const oz = alongX ? 0 : dir;
  b.boxB(color, x, 0.3, z, sx, 0.62, sz, BODY_PAINT);
  // Cabin sits toward the back.
  b.boxB(P.ink, x - ox * 0.2, 0.92, z - oz * 0.2, alongX ? 2.2 : 1.5, 0.52, alongX ? 1.5 : 2.2);
  b.boxB(color, x - ox * 0.2, 1.44, z - oz * 0.2, alongX ? 2.1 : 1.52, 0.07, alongX ? 1.52 : 2.1, BODY_PAINT);
  for (const a of [-1, 1]) {
    for (const s of [-1, 1]) {
      const wx = alongX ? x + a * 1.25 : x + s * 0.82;
      const wz = alongX ? z + s * 0.82 : z + a * 1.25;
      b.cyl(P.black, wx, 0.32 - 0.1, wz, 0.32, 0.32, 0.2, 8, alongX ? { rx: s * HALF_PI, oneCap: true } : { rz: -s * HALF_PI, oneCap: true });
    }
  }
  // Head and tail lights.
  const front = alongX ? (dir > 0 ? HALF_PI : -HALF_PI) : dir > 0 ? 0 : Math.PI;
  for (const s of [-1, 1]) {
    const lx = alongX ? x + dir * (L / 2 + 0.01) : x + s * 0.55;
    const lz = alongX ? z + s * 0.55 : z + dir * (L / 2 + 0.01);
    b.panel(P.white, lx, 0.68, lz, 0.32, 0.16, front, PLASTIC);
    const tx = alongX ? x - dir * (L / 2 + 0.01) : x + s * 0.55;
    const tz = alongX ? z + s * 0.55 : z - dir * (L / 2 + 0.01);
    b.panel(P.sambal, tx, 0.68, tz, 0.3, 0.14, front + Math.PI, PLASTIC);
  }
  shade(k, x - sx / 2, z - sz / 2, x + sx / 2, z + sz / 2, 1.3);
  k.w.addBox(x - sx / 2, z - sz / 2, x + sx / 2, z + sz / 2, 1.5, false);
}

const BIKE_COLORS = [P.sambal, P.langit, P.kunyit, P.cream];

/** A row of kapcai motorbikes. alongX: the row runs east-west (bikes point north-south). */
export function bikes(k: Kit, x: number, z: number, n: number, alongX: boolean): void {
  const gap = 0.95;
  const len = (n - 1) * gap;
  const hx = alongX ? len / 2 + 0.4 : 0.95;
  const hz = alongX ? 0.95 : len / 2 + 0.4;
  if (!clearOfSpots(x, z, Math.max(hx, hz))) return;
  const { b } = k;
  for (let i = 0; i < n; i++) {
    const t = i * gap - len / 2;
    const bx = alongX ? x + t : x;
    const bz = alongX ? z : z + t;
    const color = BIKE_COLORS[Math.floor(k.rnd() * BIKE_COLORS.length)];
    // Local axis "f" is the bike's length.
    const fx = alongX ? 0 : 1;
    const fz = alongX ? 1 : 0;
    const wheel = alongX ? { rz: HALF_PI } : { rx: HALF_PI };
    b.cyl(P.black, bx + fx * 0.6, 0.28 - 0.04, bz + fz * 0.6, 0.28, 0.28, 0.08, 8, wheel);
    b.cyl(P.black, bx - fx * 0.6, 0.28 - 0.04, bz - fz * 0.6, 0.28, 0.28, 0.08, 8, wheel);
    b.boxB(color, bx - fx * 0.05, 0.32, bz - fz * 0.05, alongX ? 0.24 : 0.95, 0.32, alongX ? 0.95 : 0.24, BODY_PAINT);
    b.boxB(P.black, bx - fx * 0.25, 0.68, bz - fz * 0.25, alongX ? 0.26 : 0.6, 0.1, alongX ? 0.6 : 0.26);
    // Fork and handlebar: black steel, too thin to throw a shadow worth drawing.
    b.strut(P.black, bx + fx * 0.6, 0.28, bz + fz * 0.6, bx + fx * 0.42, 1.05, bz + fz * 0.42, 0.035, 4, METAL);
    b.boxB(P.black, bx + fx * 0.42, 1.02, bz + fz * 0.42, alongX ? 0.56 : 0.05, 0.05, alongX ? 0.05 : 0.56, METAL);
    b.boxB(color, bx + fx * 0.5, 0.74, bz + fz * 0.5, 0.2, 0.2, 0.2, BODY_PAINT);
  }
  shade(k, x - (alongX ? hx - 0.3 : 0.75), z - (alongX ? 0.75 : hz - 0.3), x + (alongX ? hx - 0.3 : 0.75), z + (alongX ? 0.75 : hz - 0.3), 0.8);
  k.w.addBox(x - hx, z - hz, x + hx, z + hz, 1.1, false);
}

/* ------------------------------------------------------------------ */
/* Fences and walls                                                    */
/* ------------------------------------------------------------------ */

export interface FenceOpts {
  /** Upright steel bars instead of chain-link mesh. */
  bars?: boolean;
  /** Collider top. Default = h. */
  collide?: boolean;
}

/** Axis-aligned fence between two points (either x0 = x1 or z0 = z1). */
export function fence(
  k: Kit,
  x0: number,
  z0: number,
  x1: number,
  z1: number,
  h: number,
  color: number,
  o: FenceOpts = {},
): void {
  const { b } = k;
  const alongX = Math.abs(x1 - x0) > Math.abs(z1 - z0);
  const len = alongX ? Math.abs(x1 - x0) : Math.abs(z1 - z0);
  if (len < 0.05) return;
  const cx = (x0 + x1) / 2;
  const cz = (z0 + z1) / 2;
  // Galvanised posts are bare metal (and throw a shadow), a green fence is painted steel,
  // the rival cage is black steel.
  const steel = color === P.black ? METAL : undefined;
  const posts = Math.max(1, Math.round(len / 3.2));
  for (let i = 0; i <= posts; i++) {
    const t = i / posts;
    b.boxB(color, x0 + (x1 - x0) * t, 0, z0 + (z1 - z0) * t, 0.1, h + 0.08, 0.1, steel);
  }
  const rails = o.bars ? [0.12, h * 0.5, h] : [h];
  for (const y of rails) b.box(color, cx, y, cz, alongX ? len : 0.06, 0.06, alongX ? 0.06 : len, steel);
  if (o.bars) {
    const n = Math.max(1, Math.round(len / 0.55));
    for (let i = 1; i < n; i++) {
      const t = i / n;
      b.strut(color, x0 + (x1 - x0) * t, 0.1, z0 + (z1 - z0) * t, x0 + (x1 - x0) * t, h, z0 + (z1 - z0) * t, 0.022, 3, steel);
    }
  }
  // See-through mesh between the posts.
  b.panel(color, cx, h / 2 + 0.03, cz, len, h - 0.06, alongX ? 0 : HALF_PI, {
    mat: { transparent: true, opacity: o.bars ? 0.12 : 0.3, doubleSide: true },
  });
  if (o.collide !== false) {
    if (alongX) k.w.addBox(x0, cz - 0.1, x1, cz + 0.1, h, false);
    else k.w.addBox(cx - 0.1, z0, cx + 0.1, z1, h, false);
  }
}

/** Solid wall between two corners (gives it its own thickness from the corners). */
export function wall(
  k: Kit,
  x0: number,
  z0: number,
  x1: number,
  z1: number,
  h: number,
  color: number,
  cap: number | null = P.concreteDark,
): void {
  const cx = (x0 + x1) / 2;
  const cz = (z0 + z1) / 2;
  const sx = Math.abs(x1 - x0);
  const sz = Math.abs(z1 - z0);
  k.b.boxB(color, cx, 0, cz, sx, h, sz);
  if (cap !== null) k.b.boxB(cap, cx, h, cz, sx + 0.1, 0.1, sz + 0.1);
  k.w.addBox(x0, z0, x1, z1, h + 0.1);
}

const CLOTH_COLORS = [P.sambal, P.langit, P.kunyit, P.white];

/**
 * Washing line between two poles with a few bright cloths.
 * `screen`: the line stands in the open where the camera can get behind it (axis-aligned
 * lines only). The washing is a head-high opaque sheet, so it becomes a thin collider the
 * camera stays in front of. Nobody walks through a line of wet washing anyway.
 */
export function clothesLine(k: Kit, x0: number, z0: number, x1: number, z1: number, screen = false): void {
  const { b } = k;
  const y = 1.9;
  b.strut(P.metal, x0, 0, z0, x0, y + 0.1, z0, 0.04, 4);
  b.strut(P.metal, x1, 0, z1, x1, y + 0.1, z1, 0.04, 4);
  b.strut(P.white, x0, y, z0, x1, y, z1, 0.012, 3);
  const cloths = CLOTH_COLORS;
  const n = 4;
  for (let i = 0; i < n; i++) {
    const t0 = (i + 0.2) / n;
    const t1 = (i + 0.8) / n;
    const ax = x0 + (x1 - x0) * t0;
    const az = z0 + (z1 - z0) * t0;
    const bx = x0 + (x1 - x0) * t1;
    const bz = z0 + (z1 - z0) * t1;
    const drop = 0.55 + k.rnd() * 0.5;
    b.quad2(cloths[Math.floor(k.rnd() * cloths.length)], [ax, y - drop, az, bx, y - drop, bz, bx, y, bz, ax, y, az], FABRIC);
  }
  k.w.addCircle(x0, z0, 0.1, 2);
  k.w.addCircle(x1, z1, 0.1, 2);
  if (screen) {
    k.w.addBox(Math.min(x0, x1) - 0.06, Math.min(z0, z1) - 0.06, Math.max(x0, x1) + 0.06, Math.max(z0, z1) + 0.06, y + 0.1, true);
  }
}

/** Triangular bunting on a sagging string between two high points. */
export function bunting(k: Kit, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, sag = 0.9): void {
  const { b } = k;
  const len = Math.hypot(x1 - x0, z1 - z0);
  const n = Math.max(4, Math.round(len / 0.75));
  const colors = CLOTH_COLORS;
  const dx = (x1 - x0) / len;
  const dz = (z1 - z0) / len;
  let px = x0;
  let py = y0;
  let pz = z0;
  for (let i = 1; i <= n; i++) {
    const t = i / n;
    const x = x0 + (x1 - x0) * t;
    const z = z0 + (z1 - z0) * t;
    const y = y0 + (y1 - y0) * t - Math.sin(t * Math.PI) * sag;
    if (i % 3 === 0 || i === n) {
      // String in a few straight pieces.
      b.strut(P.white, px, py, pz, x, y, z, 0.012, 3);
      px = x;
      py = y;
      pz = z;
    }
    if (i < n) {
      b.tri2(colors[i % colors.length], [x - dx * 0.22, y, z - dz * 0.22, x + dx * 0.22, y, z + dz * 0.22, x, y - 0.5, z], FABRIC);
    }
  }
}

/* ------------------------------------------------------------------ */
/* Little touches                                                      */
/* ------------------------------------------------------------------ */

/** Spun-concrete utility poles with two sagging wires strung between them. */
export function powerLine(k: Kit, points: readonly (readonly [number, number])[], h = 7.2): void {
  const { b } = k;
  let prev: readonly [number, number] | null = null;
  let prevOk = false;
  for (let i = 0; i < points.length; i++) {
    const [x, z] = points[i];
    const ok = clearOfSpots(x, z, 0.16);
    const next = points[Math.min(i + 1, points.length - 1)];
    const last = points[Math.max(i - 1, 0)];
    // Cross-arm at right angles to the run.
    let dx = next[0] - last[0];
    let dz = next[1] - last[1];
    const l = Math.hypot(dx, dz) || 1;
    dx /= l;
    dz /= l;
    const ax = -dz * 0.55;
    const az = dx * 0.55;
    if (ok) {
      b.strut(P.concreteDark, x, 0, z, x, h, z, 0.1, 5);
      b.strut(P.metal, x - ax * 1.3, h - 0.5, z - az * 1.3, x + ax * 1.3, h - 0.5, z + az * 1.3, 0.05, 4);
      k.w.addCircle(x, z, 0.14, h);
      k.w.addPost(x, z, 0.1);
    }
    if (prev && ok && prevOk) {
      for (const s of [-1, 1]) {
        const x0 = prev[0] + ax * s;
        const z0 = prev[1] + az * s;
        const x1 = x + ax * s;
        const z1 = z + az * s;
        const y = h - 0.45;
        const segs = 4;
        let px = x0;
        let py = y;
        let pz = z0;
        for (let j = 1; j <= segs; j++) {
          const t = j / segs;
          const qx = x0 + (x1 - x0) * t;
          const qz = z0 + (z1 - z0) * t;
          const qy = y - Math.sin(t * Math.PI) * 0.7;
          b.strut(P.black, px, py, pz, qx, qy, qz, 0.015, 3);
          px = qx;
          py = qy;
          pz = qz;
        }
      }
    }
    prev = points[i];
    prevOk = ok;
  }
}

/**
 * A street cat, sitting. No collider: it is only there to be noticed.
 * Ginger (P.kunyit) or white: fur shares the cloth materials.
 */
export function cat(k: Kit, x: number, y: number, z: number, yaw: number, color: number): void {
  const { b } = k;
  const fx = Math.sin(yaw);
  const fz = Math.cos(yaw);
  const fur = { ...FABRIC, ry: yaw };
  b.box(color, x, y + 0.16, z, 0.2, 0.3, 0.34, fur);
  b.box(color, x + fx * 0.16, y + 0.38, z + fz * 0.16, 0.19, 0.17, 0.17, fur);
  const ex = fz * 0.06;
  const ez = -fx * 0.06;
  b.box(color, x + fx * 0.16 + ex, y + 0.49, z + fz * 0.16 + ez, 0.05, 0.07, 0.04, fur);
  b.box(color, x + fx * 0.16 - ex, y + 0.49, z + fz * 0.16 - ez, 0.05, 0.07, 0.04, fur);
  b.strut(color, x - fx * 0.17, y + 0.05, z - fz * 0.17, x - fx * 0.3 + ex * 3, y + 0.03, z - fz * 0.3 + ez * 3, 0.025, 4, FABRIC);
}

/** Roadside drinks stall under a big umbrella. */
export function stall(k: Kit, x: number, z: number, color: number): void {
  if (!clearOfSpots(x, z, 1.0)) return;
  const { b } = k;
  b.boxB(P.metal, x, 0.25, z, 1.7, 0.65, 0.9);
  b.boxB(color, x, 0.9, z, 1.8, 0.08, 1.0, PLASTIC);
  for (const sx of [-1, 1]) {
    b.cyl(P.black, x + sx * 0.7, 0.28 - 0.04, z + 0.48, 0.28, 0.28, 0.08, 8, { rx: HALF_PI });
  }
  b.cyl(P.langit, x - 0.45, 0.98, z, 0.2, 0.22, 0.4, 7, PLASTIC);
  b.cyl(P.kunyit, x + 0.1, 0.98, z - 0.1, 0.12, 0.12, 0.3, 6, PLASTIC);
  b.cyl(P.pandan, x + 0.5, 0.98, z + 0.1, 0.12, 0.12, 0.3, 6, PLASTIC);
  b.strut(P.metal, x, 0.9, z - 0.4, x, 3.6, z - 0.4, 0.035, 4);
  // The umbrella opens above CAMERA_CLEAR, so the camera passes under its rim.
  b.cyl(color, x, CAMERA_CLEAR + 0.06, z - 0.4, 0, 1.7, 0.55, 8, FABRIC);
  b.cyl(P.white, x, CAMERA_CLEAR, z - 0.4, 1.7, 1.7, 0.06, 8, { ...FABRIC, open: true });
  shade(k, x - 0.85, z - 0.45, x + 0.85, z + 0.45, 0.9);
  k.w.addCircle(x, z, 0.95, 1.1);
}

/* ------------------------------------------------------------------ */
/* The lived-in layer                                                  */
/* ------------------------------------------------------------------ */

/** A terracotta pot with a plant, the pride of every porch. Pass solid where people can walk. */
export function pot(k: Kit, x: number, z: number, s = 1, solid = false): void {
  if (solid && !clearOfSpots(x, z, 0.25 * s)) return;
  const { b } = k;
  b.cyl(P.roofRed, x, 0, z, 0.21 * s, 0.15 * s, 0.32 * s, 6, { open: true });
  b.blob(P.leafDark, x, 0.58 * s, z, 0.3 * s, 0.36 * s, 0.3 * s, 0, { ry: k.rnd() * 3 });
  if (solid) k.w.addCircle(x, z, 0.22 * s, 0.9 * s);
}

/**
 * Air-conditioner compressor: a white box with a dark fan grille, on a wall or on the
 * ground against it. `ry` is the way the grille faces (panel convention: 0 = +Z).
 * On a wall it must sit above CAMERA_CLEAR or low enough to be furniture.
 */
export function aircon(k: Kit, x: number, y0: number, z: number, ry: number): void {
  const { b } = k;
  const nx = Math.sin(ry);
  const nz = Math.cos(ry);
  b.boxB(P.white, x, y0, z, 0.8, 0.52, 0.34, { ...PLASTIC, ry });
  b.panel(P.ink, x + nx * 0.175, y0 + 0.26, z + nz * 0.175, 0.44, 0.4, ry, OPENING);
}

/** Black poly water tank on a flat roof. */
export function waterTank(k: Kit, x: number, y0: number, z: number, r = 0.7, h = 1.3): void {
  k.b.cyl(P.black, x, y0, z, r * 0.9, r, h, 8, PLASTIC);
}

/**
 * Drinks vending machine, facing `ry`. The strip of light along its top is on all day and
 * blooms; the window below is plain glass with rows of cans.
 */
export function vending(k: Kit, x: number, z: number, ry: number): void {
  if (!clearOfSpots(x, z, 0.7)) return;
  const { b } = k;
  const nx = Math.sin(ry);
  const nz = Math.cos(ry);
  const rx = Math.cos(ry);
  const rz = -Math.sin(ry);
  const W = 0.95;
  const D = 0.75;
  const H = 1.85;
  b.boxB(P.sambal, x, 0, z, W, H, D, { ...BODY_PAINT, ry });
  const f = D / 2 + 0.012;
  b.panel(P.cream, x + nx * f, H - 0.2, z + nz * f, W - 0.16, 0.24, ry, glow(P.cream));
  b.panel(P.ink, x + nx * f, 1.05, z + nz * f, W - 0.16, 0.95, ry);
  const cans = [P.kunyit, P.langit, P.white];
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 3; col++) {
      const u = (col - 1) * 0.22;
      b.panel(cans[(row + col) % 3], x + nx * (f + 0.006) + rx * u, 0.78 + row * 0.28, z + nz * (f + 0.006) + rz * u, 0.1, 0.17, ry, PLASTIC);
    }
  }
  b.panel(P.ink, x + nx * f, 0.32, z + nz * f, W - 0.3, 0.2, ry, OPENING);
  const hx = Math.abs(rx) * W * 0.5 + Math.abs(nx) * D * 0.5;
  const hz = Math.abs(rz) * W * 0.5 + Math.abs(nz) * D * 0.5;
  shade(k, x - hx, z - hz, x + hx, z + hz, 1.2);
  // Taller than the player: the camera stays on their side of it.
  k.w.addBox(x - hx, z - hz, x + hx, z + hz, H, true);
}

/**
 * School-crossing beacon: a striped pole with an amber lamp that is lit all day.
 * The one traffic light in Taman Harmoni.
 */
export function crossingBeacon(k: Kit, x: number, z: number): void {
  if (!clearOfSpots(x, z, 0.12)) return;
  const { b } = k;
  const h = 3.3;
  b.strut(P.white, x, 0, z, x, h, z, 0.055, 5);
  for (let i = 0; i < 3; i++) b.cyl(P.black, x, 0.5 + i * 0.9, z, 0.062, 0.062, 0.4, 5, { ...METAL, open: true });
  b.blob(P.kunyit, x, h + 0.16, z, 0.19, 0.19, 0.19, 1, glow(P.kunyit));
  k.w.addCircle(x, z, 0.1, h);
}
