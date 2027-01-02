/**
 * Paint on concrete: stencil lettering, roller coats, drips, overspray, worn lines, pasted
 * paper and the dirt over all of it, as flat geometry. Used by the showcase scene.
 *
 * Everything is drawn in a flat painter's space (x right, y up, both in metres) and put on a
 * surface by a Place: a wall, the ground, or the side of a round plinth. Shapes face the
 * reader, so lettering is never mirrored.
 */
import * as THREE from 'three';
import type { CharacterLook } from '../core/contracts';
import { clamp } from '../core/gfx';
import { STENCIL, STENCIL_CAP, STENCIL_SPACE } from '../data/lettering';
import type { MeshBuilder } from './builder';

/* ------------------------------------------------------------------ */
/* Where the paint goes                                                */
/* ------------------------------------------------------------------ */

/** Puts a point of the painter's space into the scene. */
export type Place = (x: number, y: number) => readonly [number, number, number];

/** On a wall that faces +Z. `turn` tilts the work anticlockwise around its own origin. */
export function onWall(x0: number, y0: number, z: number, turn = 0): Place {
  const c = Math.cos(turn), s = Math.sin(turn);
  return (x, y) => [x0 + x * c - y * s, y0 + x * s + y * c, z];
}

/** On the ground, read by somebody who looks toward -Z. */
export function onGround(x0: number, z0: number, height: number, turn = 0): Place {
  const c = Math.cos(turn), s = Math.sin(turn);
  return (x, y) => [x0 + x * c - y * s, height, z0 - x * s - y * c];
}

/** On the side of an upright cylinder at the origin. x = 0 is the side that faces +Z. */
export function onDrum(radius: number, y0: number): Place {
  return (x, y) => [Math.sin(x / radius) * radius, y0 + y, Math.cos(x / radius) * radius];
}

/** Small repeatable hash in 0..1. */
export function hash(a: number, b: number): number {
  const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return s - Math.floor(s);
}

/** The same, in -1..1. */
const jitter = (a: number, b: number): number => hash(a, b) * 2 - 1;

/* ------------------------------------------------------------------ */
/* Shapes                                                              */
/* ------------------------------------------------------------------ */

/** Any outline without holes, [x, y] pairs in either direction. */
export function shape(b: MeshBuilder, at: Place, points: readonly (readonly [number, number])[]): void {
  const contour = points.map(([x, y]) => new THREE.Vector2(x, y));
  for (const [i, j, k] of THREE.ShapeUtils.triangulateShape(contour, [])) {
    const p = contour[i], q = contour[j], r = contour[k];
    const cross = (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
    const P = at(p.x, p.y), Q = at(q.x, q.y), R = at(r.x, r.y);
    if (cross >= 0) b.tri(P[0], P[1], P[2], Q[0], Q[1], Q[2], R[0], R[1], R[2]);
    else b.tri(P[0], P[1], P[2], R[0], R[1], R[2], Q[0], Q[1], Q[2]);
  }
}

export function rect(b: MeshBuilder, at: Place, x0: number, y0: number, x1: number, y1: number): void {
  const p = at(x0, y0), q = at(x1, y0), r = at(x1, y1), s = at(x0, y1);
  b.quad(p[0], p[1], p[2], q[0], q[1], q[2], r[0], r[1], r[2], s[0], s[1], s[2]);
}

/** A rectangle whose strength runs from one value at the bottom to another at the top. */
export function fadeUp(
  b: MeshBuilder, at: Place,
  x0: number, y0: number, x1: number, y1: number,
  hex: number, bottom: number, top: number,
): void {
  const p = at(x0, y0), q = at(x1, y0), r = at(x1, y1), s = at(x0, y1);
  b.gradQuad(p[0], p[1], p[2], q[0], q[1], q[2], r[0], r[1], r[2], s[0], s[1], s[2], hex, hex, bottom, top);
}

/** The same from left to right. */
export function fadeAcross(
  b: MeshBuilder, at: Place,
  x0: number, y0: number, x1: number, y1: number,
  hex: number, left: number, right: number,
): void {
  const p = at(x0, y1), q = at(x0, y0), r = at(x1, y0), s = at(x1, y1);
  b.gradQuad(p[0], p[1], p[2], q[0], q[1], q[2], r[0], r[1], r[2], s[0], s[1], s[2], hex, hex, left, right);
}

/** Soft oval spot: full strength in the middle, nothing at the edge. */
export function spot(
  b: MeshBuilder, at: Place,
  cx: number, cy: number, rx: number, ry: number,
  hex: number, strength: number, sides = 20,
): void {
  const c = at(cx, cy);
  // Two bands: a straight fade from the middle looks like a cone.
  const mid = 0.5;
  for (let i = 0; i < sides; i++) {
    const a0 = (i / sides) * Math.PI * 2, a1 = ((i + 1) / sides) * Math.PI * 2;
    const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
    const p = at(cx + c0 * rx * mid, cy + s0 * ry * mid), q = at(cx + c1 * rx * mid, cy + s1 * ry * mid);
    const r = at(cx + c1 * rx, cy + s1 * ry), s = at(cx + c0 * rx, cy + s0 * ry);
    b.gradQuad(p[0], p[1], p[2], q[0], q[1], q[2], c[0], c[1], c[2], c[0], c[1], c[2], hex, hex, strength * 0.42, strength);
    b.gradQuad(s[0], s[1], s[2], r[0], r[1], r[2], q[0], q[1], q[2], p[0], p[1], p[2], hex, hex, 0, strength * 0.42);
  }
}

/* ------------------------------------------------------------------ */
/* Lettering                                                           */
/* ------------------------------------------------------------------ */

/** Width of a line of lettering whose capitals are `cap` metres high. */
export function textWidth(text: string, cap: number): number {
  let w = 0;
  for (const ch of text) w += (STENCIL[ch]?.w ?? 0) + STENCIL_SPACE;
  return (Math.max(0, w - STENCIL_SPACE) * cap) / STENCIL_CAP;
}

/** A line of stencil lettering from (x, y), its lower left corner. Gives back its width. */
export function lettering(b: MeshBuilder, at: Place, text: string, x: number, y: number, cap: number): number {
  const k = cap / STENCIL_CAP;
  let pen = x;
  for (const ch of text) {
    const glyph = STENCIL[ch];
    if (!glyph) continue;
    for (const piece of glyph.p) {
      const points: [number, number][] = [];
      for (let i = 0; i < piece.length; i += 2) points.push([pen + piece[i] * k, y + piece[i + 1] * k]);
      shape(b, at, points);
    }
    pen += (glyph.w + STENCIL_SPACE) * k;
  }
  return pen - x - STENCIL_SPACE * k;
}

/** The same with its middle at x, made smaller if it would get wider than `most`. */
export function centred(b: MeshBuilder, at: Place, text: string, x: number, y: number, cap: number, most = Infinity): void {
  const size = cap * Math.min(1, most / textWidth(text, cap));
  lettering(b, at, text, x - textWidth(text, size) / 2, y, size);
}

/* ------------------------------------------------------------------ */
/* Ways to put paint on                                                */
/* ------------------------------------------------------------------ */

/**
 * One pass of a paint roller from (x0, y0) to (x1, y1), `w` wide. The roller lifts unevenly,
 * so both ends are ragged; the two outer slivers of a dry pass skip over the concrete.
 */
export function stroke(
  b: MeshBuilder, at: Place,
  x0: number, y0: number, x1: number, y1: number,
  w: number, seed: number, rag = 0.1, dry = 0,
): void {
  const len = Math.hypot(x1 - x0, y1 - y0) || 1;
  const ux = (x1 - x0) / len, uy = (y1 - y0) / len;
  const nx = uy, ny = -ux;
  const slivers = 7;
  const point = (side: number, along: number): readonly [number, number, number] =>
    at(x0 + nx * side + ux * along, y0 + ny * side + uy * along);
  const piece = (s0: number, s1: number, a0: number, b0: number, a1: number, b1: number): void => {
    const p = point(s0, a0), q = point(s1, b0), r = point(s1, b1), s = point(s0, a1);
    b.quad(p[0], p[1], p[2], q[0], q[1], q[2], r[0], r[1], r[2], s[0], s[1], s[2]);
  };
  for (let i = 0; i < slivers; i++) {
    const s0 = (i / slivers - 0.5) * w, s1 = ((i + 1) / slivers - 0.5) * w;
    const from = rag * jitter(seed + i * 0.7, 1.3), to = len + rag * jitter(seed + i * 0.9, 2.7);
    const fromB = from + rag * 0.25 * jitter(seed, i + 5), toB = to + rag * 0.25 * jitter(seed, i + 9);
    const edge = i === 0 || i === slivers - 1;
    if (edge && hash(seed, i + 20) < dry) {
      // The dry edge: two shorter pieces with bare wall between them.
      const gap = len * (0.25 + 0.5 * hash(seed, i + 30)), half = 0.05 + 0.13 * hash(seed, i + 40);
      piece(s0, s1, from, fromB, gap - half, gap - half * 0.7);
      piece(s0, s1, gap + half * 0.8, gap + half, to, toB);
    } else {
      piece(s0, s1, from, fromB, to, toB);
    }
  }
}

/** Wet paint that ran down from (x, y): a thin line with a drop at its end. */
export function drip(b: MeshBuilder, at: Place, x: number, y: number, len: number, w: number): void {
  shape(b, at, [
    [x - w * 0.9, y],
    [x - w * 0.35, y - len * 0.25],
    [x - w * 0.3, y - len + w],
    [x - w * 0.55, y - len],
    [x, y - len - w * 0.8],
    [x + w * 0.55, y - len],
    [x + w * 0.3, y - len + w],
    [x + w * 0.35, y - len * 0.25],
    [x + w * 0.9, y],
  ]);
}

/** Dots of paint thrown around the rim of an oval: the overspray of a can, or the spatter of a roller. */
export function speckle(
  b: MeshBuilder, at: Place,
  cx: number, cy: number, rx: number, ry: number,
  count: number, size: number, seed: number,
): void {
  for (let i = 0; i < count; i++) {
    const a = hash(seed, i) * Math.PI * 2;
    // Thickest at the rim, thinning out on both sides of it.
    const d = 1 + 0.24 * (hash(seed + 1, i) + hash(seed + 2, i) - 0.9);
    const x = cx + Math.cos(a) * rx * d, y = cy + Math.sin(a) * ry * d;
    const r = size * (0.35 + 1.1 * hash(seed + 3, i) * hash(seed + 4, i));
    const t = hash(seed + 5, i) * 1.5;
    const c = Math.cos(t) * r, s = Math.sin(t) * r;
    const p = at(x + c, y + s), q = at(x - s, y + c), u = at(x - c, y - s), v = at(x + s, y - c);
    b.quad(p[0], p[1], p[2], q[0], q[1], q[2], u[0], u[1], u[2], v[0], v[1], v[2]);
  }
}

/**
 * A painted line that feet have worn: short lengths with uneven edges, some of them gone.
 * `path` gives the middle of the line at 0..1, `across` the direction square to it.
 */
export function wornLine(
  b: MeshBuilder, at: Place,
  path: (t: number) => readonly [number, number],
  w: number, pieces: number, seed: number, wear = 0.16,
): void {
  const side = (t: number, s: number, n: number): readonly [number, number, number] => {
    const [x, y] = path(t);
    const [x2, y2] = path(t + 1e-3);
    const len = Math.hypot(x2 - x, y2 - y) || 1;
    const half = (w / 2) * (1 - 0.34 * hash(seed + s, n));
    return at(x + (-(y2 - y) / len) * half * s, y + ((x2 - x) / len) * half * s);
  };
  for (let i = 0; i < pieces; i++) {
    // Wear comes in stretches, not evenly: where one length went, its neighbours are going.
    const lost = 0.45 * hash(seed, i * 1.7) + 0.55 * hash(seed + 1, Math.floor(i / 6));
    if (lost < wear) continue;
    // Some lengths break off before their end.
    const t0 = i / pieces, t1 = (i + (lost < wear * 1.9 ? 0.55 : 1)) / pieces;
    const p = side(t0, -1, i), q = side(t1, -1, i + 1), r = side(t1, 1, i + 1), s = side(t0, 1, i);
    b.quad(p[0], p[1], p[2], q[0], q[1], q[2], r[0], r[1], r[2], s[0], s[1], s[2]);
  }
}

/** A crack: a thin jagged line that tapers off. */
export function crack(
  b: MeshBuilder, at: Place,
  x: number, y: number, angle: number, len: number, w: number, seed: number,
): void {
  const steps = 7;
  let px = x, py = y, a = angle;
  for (let i = 0; i < steps; i++) {
    a = angle + 0.75 * jitter(seed, i);
    const qx = px + (Math.cos(a) * len) / steps, qy = py + (Math.sin(a) * len) / steps;
    const h0 = (w / 2) * (1 - i / steps), h1 = (w / 2) * (1 - (i + 1) / steps);
    const nx = -Math.sin(a), ny = Math.cos(a);
    const p = at(px - nx * h0, py - ny * h0), q = at(qx - nx * h1, qy - ny * h1);
    const r = at(qx + nx * h1, qy + ny * h1), s = at(px + nx * h0, py + ny * h0);
    b.quad(p[0], p[1], p[2], q[0], q[1], q[2], r[0], r[1], r[2], s[0], s[1], s[2]);
    px = qx;
    py = qy;
  }
}

/* ------------------------------------------------------------------ */
/* The crew's colour                                                   */
/* ------------------------------------------------------------------ */

/** Lightness, and the two colour axes, of an sRGB colour in OKLab. */
type Lab = readonly [l: number, a: number, b: number];

const _c = new THREE.Color();

export function toLab(hex: number): Lab {
  _c.setHex(hex);
  const { r, g, b } = _c;
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function fromLab(L: number, a: number, b: number): number {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return _c
    .setRGB(
      clamp(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, 0, 1),
      clamp(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, 0, 1),
      clamp(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s, 0, 1),
      THREE.LinearSRGBColorSpace,
    )
    .getHex();
}

/** How far apart two colours look. Lightness counts most: it is what the eye keeps at phone size. */
export function apart(p: Lab, q: Lab): number {
  return Math.abs(p[0] - q[0]) + 0.55 * Math.hypot(p[1] - q[1], p[2] - q[2]);
}

export interface CrewPaint {
  /** The big roller coat behind the character. */
  coat: number;
  /** The lettering on it: the same paint, one step away. */
  letters: number;
}

/** Lightness steps the coat may take. Few, so the whole creator needs only a handful of paints. */
const COATS = [0.37, 0.42, 0.47, 0.52, 0.57, 0.62, 0.66];
/** Paint for a crew whose shirt has no colour of its own: the blue-grey of a shop shutter. */
const PLAIN_HUE = -2.3;

/**
 * The crew's paint: the hue of the shirt, in the lightness that stands farthest from this
 * character's hair, skin and shirt, so that none of them sinks into the wall.
 */
export function crewPaint(look: CharacterLook): CrewPaint {
  const kit = toLab(look.kitColor);
  const skin = toLab(look.skinTone);
  const hair = look.hairStyle === 'bald' ? skin : toLab(look.hairColor);
  const strength = Math.hypot(kit[1], kit[2]);
  const hue = strength < 0.02 ? PLAIN_HUE : Math.atan2(kit[2], kit[1]);
  const chroma = clamp(strength * 0.66, 0.035, 0.11);
  const paint = (L: number): Lab => {
    // Dark paint holds less colour, and paint lighter than the shirt is the same paint bleached
    // by the sun: a red crew gets dusty brick, not pink.
    const c = chroma * (1 - 0.9 * Math.abs(L - 0.56)) * (L > kit[0] ? 0.68 : 1);
    return [L, Math.cos(hue) * c, Math.sin(hue) * c];
  };
  const clear = (p: Lab): number => Math.min(apart(p, hair), apart(p, skin), apart(p, kit));

  let best = COATS[0], score = -1;
  for (const L of COATS) {
    // A strong shirt colour is itself in the dark and something else in the light, so the light
    // coats are for those who need them: dark skin with dark hair.
    const s = clear(paint(L)) - (L > kit[0] ? Math.min(0.045, strength * 0.3) : 0);
    if (s > score) {
      score = s;
      best = L;
    }
  }
  // The letters go to whichever side keeps them clear of the character as well. On a dark coat
  // they can only be lighter: darker ones would be lost in it.
  const step = 0.085;
  const up = paint(best + step), down = paint(best - step);
  const other = best < 0.45 || clear(up) > clear(down) ? up : down;
  const coat = paint(best);
  return { coat: fromLab(...coat), letters: fromLab(...other) };
}
