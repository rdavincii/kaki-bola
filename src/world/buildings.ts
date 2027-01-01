/**
 * Row buildings that repeat around town: terrace houses and shoplots.
 * They are built in a local frame (u along the frontage, v from the front line into the lot)
 * so one builder serves rows facing any of the four directions.
 */
import { PALETTE } from '../core/gfx';
import type { PartOpts } from './batch';
import { CAMERA_CLEAR, aircon, pot, waterTank, type Kit } from './props';
import { LIT_SIGNS, SIGNS, type SignId } from './signs';
import { FABRIC, OPENING } from './surfaces';

const P = PALETTE;

export type Facing = 'N' | 'S' | 'E' | 'W';

export interface Frame {
  ox: number;
  oz: number;
  ux: number;
  uz: number;
  vx: number;
  vz: number;
  /** Yaw of a panel that looks out of the front. */
  ry: number;
}

/**
 * `start` is the low coordinate along the frontage (x for rows facing N/S, z for E/W).
 * `front` is the coordinate of the front line on the other axis.
 */
export function frame(facing: Facing, start: number, front: number): Frame {
  switch (facing) {
    case 'N':
      return { ox: start, oz: front, ux: 1, uz: 0, vx: 0, vz: 1, ry: Math.PI };
    case 'S':
      return { ox: start, oz: front, ux: 1, uz: 0, vx: 0, vz: -1, ry: 0 };
    case 'E':
      return { ox: front, oz: start, ux: 0, uz: 1, vx: -1, vz: 0, ry: Math.PI / 2 };
    case 'W':
      return { ox: front, oz: start, ux: 0, uz: 1, vx: 1, vz: 0, ry: -Math.PI / 2 };
  }
}

const fx = (f: Frame, u: number, v: number): number => f.ox + f.ux * u + f.vx * v;
const fz = (f: Frame, u: number, v: number): number => f.oz + f.uz * u + f.vz * v;

export function lbox(
  k: Kit,
  f: Frame,
  color: number,
  u: number,
  y0: number,
  v: number,
  su: number,
  sy: number,
  sv: number,
  o?: PartOpts,
): void {
  const sx = Math.abs(f.ux) * su + Math.abs(f.vx) * sv;
  const sz = Math.abs(f.uz) * su + Math.abs(f.vz) * sv;
  k.b.boxB(color, fx(f, u, v), y0, fz(f, u, v), sx, sy, sz, o);
}

/** Panel on the front face. `out` is how far it sits in front of the line v = `v`. */
export function lpanel(
  k: Kit,
  f: Frame,
  color: number,
  u: number,
  y: number,
  v: number,
  w: number,
  h: number,
  o?: PartOpts,
): void {
  k.b.panel(color, fx(f, u, v), y, fz(f, u, v), w, h, f.ry, o);
}

/** Sign on the front face. Light-box signs (LIT_SIGNS) are lit from inside. */
export function lsign(k: Kit, f: Frame, id: SignId, u: number, y: number, v: number, w: number, h: number): void {
  k.b.sign(SIGNS[id], fx(f, u, v), y, fz(f, u, v), w, h, f.ry, LIT_SIGNS.has(id));
}

export function lsolid(k: Kit, f: Frame, u0: number, v0: number, u1: number, v1: number, h: number, cam?: boolean): void {
  k.w.addBox(fx(f, u0, v0), fz(f, u0, v0), fx(f, u1, v1), fz(f, u1, v1), h, cam ?? h >= 2.4);
}

export function lroof(
  k: Kit,
  f: Frame,
  color: number,
  u: number,
  y0: number,
  v: number,
  su: number,
  h: number,
  sv: number,
): void {
  const sx = Math.abs(f.ux) * su + Math.abs(f.vx) * sv;
  const sz = Math.abs(f.uz) * su + Math.abs(f.vz) * sv;
  k.b.roof(color, fx(f, u, v), y0, fz(f, u, v), sx, h, sz, f.uz !== 0);
}

export interface TerraceOpts {
  storeys?: 1 | 2;
  /** Depth of the front yard (porch, low wall, gate). 0 = none. */
  yard?: number;
  colors?: number[];
  roof?: number;
  /** Unit whose yard is left open and free of colliders (the player's house). */
  home?: number;
  /** Register colliders. Default true. */
  solid?: boolean;
  /** The back of the row can be seen (from a back lane): give it doors, windows and compressors. */
  back?: boolean;
}

const HOUSE_COLORS = [P.cream, P.wallWarm, P.wall];

/** A row of terrace houses. */
export function terraceRow(k: Kit, f: Frame, n: number, unitW: number, depth: number, o: TerraceOpts = {}): void {
  const storeys = o.storeys ?? 1;
  const yard = o.yard ?? 0;
  const colors = o.colors ?? HOUSE_COLORS;
  const roofColor = o.roof ?? P.roofRed;
  const wallH = storeys === 1 ? 3.0 : 5.9;
  const total = n * unitW;

  for (let i = 0; i < n; i++) {
    const u0 = i * unitW;
    const uc = u0 + unitW / 2;
    const isHome = o.home === i;
    lbox(k, f, colors[i % colors.length], uc, 0, depth / 2, unitW, wallH, depth);

    // Door and window on the front face.
    lpanel(k, f, isHome ? P.sambal : P.wood, u0 + unitW * 0.27, 1.03, -0.04, 0.95, 2.06);
    lpanel(k, f, P.white, u0 + unitW * 0.68, 1.6, -0.04, 1.75, 1.3);
    lpanel(k, f, P.ink, u0 + unitW * 0.68, 1.6, -0.08, 1.5, 1.05);
    if (storeys === 2) {
      lpanel(k, f, P.white, uc, 4.45, -0.04, unitW * 0.66, 1.3);
      lpanel(k, f, P.ink, uc, 4.45, -0.08, unitW * 0.66 - 0.25, 1.05);
    }

    if (o.back) {
      // Back door, kitchen window and the air-con compressor on the ground beside them.
      const bv = depth + 0.04;
      const bry = f.ry + Math.PI;
      k.b.panel(P.wood, fx(f, u0 + unitW * 0.3, bv), 1.03, fz(f, u0 + unitW * 0.3, bv), 0.9, 2.06, bry);
      k.b.panel(P.white, fx(f, u0 + unitW * 0.7, bv), 1.75, fz(f, u0 + unitW * 0.7, bv), 1.3, 0.95, bry);
      k.b.panel(P.ink, fx(f, u0 + unitW * 0.7, bv + 0.04), 1.75, fz(f, u0 + unitW * 0.7, bv + 0.04), 1.08, 0.74, bry);
      if (i % 2 === 0) aircon(k, fx(f, u0 + unitW * 0.7, depth + 0.19), 0.06, fz(f, u0 + unitW * 0.7, depth + 0.19), bry);
    }

    if (yard > 0) {
      // Zinc porch roof on two slim posts. It sits above CAMERA_CLEAR: the camera can drift
      // into a neighbour's open yard, and must pass under the roof there, not through it.
      lbox(k, f, P.roofZinc, uc, CAMERA_CLEAR - 0.1, -yard / 2 + 0.05, unitW - 0.3, 0.12, yard - 0.1);
      const pv = -(yard - 0.3);
      lbox(k, f, P.white, u0 + 0.16, 0, pv, 0.12, CAMERA_CLEAR - 0.1, 0.12);
      lbox(k, f, P.white, u0 + unitW - 0.16, 0, pv, 0.12, CAMERA_CLEAR - 0.1, 0.12);
      // A potted plant under the window. Only the player's own yard can be walked into.
      pot(k, fx(f, u0 + unitW * 0.9, -0.5), fz(f, u0 + unitW * 0.9, -0.5), 0.9 + (i % 3) * 0.12, isHome && o.solid !== false);
      // Low dividing wall on the left of every unit.
      lbox(k, f, P.concrete, u0, 0, -(yard - 0.2) / 2, 0.16, 0.9, yard - 0.2);
      if (!isHome) {
        lbox(k, f, P.concrete, u0 + unitW * 0.225, 0, -yard + 0.08, unitW * 0.45, 0.9, 0.16);
        lbox(k, f, P.metal, u0 + unitW * 0.725, 0.06, -yard + 0.08, unitW * 0.55, 0.84, 0.06);
      }
    }
  }
  if (yard > 0) lbox(k, f, P.concrete, total, 0, -(yard - 0.2) / 2, 0.16, 0.9, yard - 0.2);

  lroof(k, f, roofColor, total / 2, wallH, depth / 2, total + 0.5, storeys === 1 ? 1.5 : 1.7, depth + 0.9);

  if (o.solid === false) return;
  lsolid(k, f, 0, 0, total, depth, wallH, true);
  if (yard > 0) {
    for (let i = 0; i < n; i++) {
      const u0 = i * unitW;
      if (o.home === i) {
        lsolid(k, f, u0 - 0.1, -(yard - 0.2), u0 + 0.1, 0, 0.9, false);
        lsolid(k, f, u0 + unitW - 0.1, -(yard - 0.2), u0 + unitW + 0.1, 0, 0.9, false);
      } else {
        lsolid(k, f, u0, -yard, u0 + unitW, 0, 2.9, false);
      }
    }
  }
}

export interface ShopOpts {
  /** Upper floor overhang over a five-foot way, in metres. 0 = flat front with awnings. */
  overhang?: number;
  signs?: (SignId | null)[];
  colors?: number[];
  height?: number;
}

const SHOP_COLORS = [P.wall, P.cream, P.wallWarm];
const AWNING_COLORS = [P.sambal, P.langit, P.kunyit];

/** A row of two-storey shoplots. */
export function shopRow(k: Kit, f: Frame, n: number, unitW: number, depth: number, o: ShopOpts = {}): void {
  const over = o.overhang ?? 0;
  const colors = o.colors ?? SHOP_COLORS;
  const H = o.height ?? 7.4;
  const total = n * unitW;
  const face = -over; // v of the upper-floor front face

  for (let i = 0; i < n; i++) {
    const u0 = i * unitW;
    const uc = u0 + unitW / 2;
    const color = colors[i % colors.length];
    lbox(k, f, color, uc, 0, depth / 2, unitW, H, depth);
    if (over > 0) {
      lbox(k, f, color, uc, 3.5, -over / 2, unitW, H - 3.5, over);
      lbox(k, f, P.white, u0, 0, -over + 0.2, 0.4, 3.5, 0.4);
      k.w.addCircle(fx(f, u0, -over + 0.2), fz(f, u0, -over + 0.2), 0.27, 3.5);
      k.w.addPost(fx(f, u0, -over + 0.2), fz(f, u0, -over + 0.2), 0.27);
    }

    // Ground floor: open shop (a dark interior behind a painted counter) or a zinc roller shutter.
    const open = o.signs ? o.signs[i] != null : i % 2 === 0;
    if (open) {
      lpanel(k, f, P.ink, uc, 1.5, -0.04, unitW - 1.1, 2.9, OPENING);
      lpanel(k, f, AWNING_COLORS[i % AWNING_COLORS.length], uc, 0.45, -0.08, unitW - 1.1, 0.8);
    } else {
      lpanel(k, f, P.roofZinc, uc, 1.5, -0.04, unitW - 1.1, 2.9);
      lpanel(k, f, P.metal, uc, 0.09, -0.07, unitW - 1.1, 0.14);
    }

    // Sign band.
    const sign = o.signs ? o.signs[i] : null;
    const sy = over > 0 ? 4.05 : 3.75;
    if (sign) lsign(k, f, sign, uc, sy, face - 0.05, unitW - 0.9, (unitW - 0.9) * 0.1875);
    else lpanel(k, f, P.concreteDark, uc, sy, face - 0.05, unitW - 0.9, 0.9);

    if (over <= 0) {
      // Canvas awning over the shop front, above CAMERA_CLEAR.
      lbox(k, f, AWNING_COLORS[i % AWNING_COLORS.length], uc, CAMERA_CLEAR, -0.55, unitW - 0.8, 0.1, 1.2, FABRIC);
    }

    // Upper floor windows.
    for (const s of [-1, 1]) {
      lpanel(k, f, P.white, uc + s * unitW * 0.24, 5.9, face - 0.04, 1.5, 1.5);
      lpanel(k, f, P.ink, uc + s * unitW * 0.24, 5.9, face - 0.08, 1.25, 1.25);
    }
    // Upstairs tenants: a compressor between the windows, a water tank behind the parapet.
    if (i % 3 !== 1) aircon(k, fx(f, uc, face - 0.17), 4.85, fz(f, uc, face - 0.17), f.ry);
    if (i % 2 === 1) waterTank(k, fx(f, uc + 0.6, depth * 0.62), H + 0.35, fz(f, uc + 0.6, depth * 0.62));
  }
  if (over > 0) {
    lbox(k, f, P.white, total, 0, -over + 0.2, 0.4, 3.5, 0.4);
    k.w.addCircle(fx(f, total, -over + 0.2), fz(f, total, -over + 0.2), 0.27, 3.5);
    k.w.addPost(fx(f, total, -over + 0.2), fz(f, total, -over + 0.2), 0.27);
  }
  // Parapet along the roof edge.
  lbox(k, f, P.concreteDark, total / 2, H, (depth - over) / 2, total + 0.2, 0.35, depth + over + 0.2);
  lsolid(k, f, 0, 0, total, depth, H, true);
}
