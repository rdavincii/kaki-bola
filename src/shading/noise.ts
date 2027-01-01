/**
 * Shading department: procedural noise on the CPU. Everything here tiles seamlessly, because
 * its only use is to fill small repeating textures once, when a texture is first needed.
 * Nothing in this file runs per frame.
 */

function wrap(i: number, period: number): number {
  const m = i % period;
  return m < 0 ? m + period : m;
}

/** Integer lattice hash, 0 <= result < 1. */
export function hash2(ix: number, iy: number, seed: number): number {
  let h = Math.imul(ix, 374761393) ^ Math.imul(iy, 668265263) ^ Math.imul(seed + 1, 1274126177);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Value noise that repeats every `px` by `py` lattice cells. Result 0..1. */
export function vnoise(x: number, y: number, px: number, py: number, seed: number): number {
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const sx = fx * fx * (3 - 2 * fx);
  const sy = fy * fy * (3 - 2 * fy);
  const xa = wrap(x0, px);
  const xb = wrap(x0 + 1, px);
  const ya = wrap(y0, py);
  const yb = wrap(y0 + 1, py);
  const a = hash2(xa, ya, seed);
  const b = hash2(xb, ya, seed);
  const c = hash2(xa, yb, seed);
  const d = hash2(xb, yb, seed);
  const top = a + (b - a) * sx;
  const bottom = c + (d - c) * sx;
  return top + (bottom - top) * sy;
}

/**
 * Fractal noise over the unit square: `u`, `v` in 0..1, the first octave has `px` by `py`
 * cells, each next octave doubles them. Tiles at u, v = 1. Result 0..1.
 */
export function fbm(u: number, v: number, px: number, py: number, octaves: number, seed: number): number {
  let sum = 0;
  let norm = 0;
  let amp = 1;
  let fx = px;
  let fy = py;
  for (let o = 0; o < octaves; o++) {
    sum += amp * vnoise(u * fx, v * fy, fx, fy, seed + o * 31);
    norm += amp;
    amp *= 0.5;
    fx *= 2;
    fy *= 2;
  }
  return sum / norm;
}

/** Result of the last cells() call: nearest and second-nearest distance, and a 0..1 id of the nearest cell. */
export const CELL = { f1: 0, f2: 0, id: 0 };

/**
 * Cellular (Worley) noise over the unit square with `p` by `p` cells, tiling at 1.
 * Distances are in cell units. Fills CELL and returns f1.
 */
export function cells(u: number, v: number, p: number, seed: number): number {
  const x = u * p;
  const y = v * p;
  const cx = Math.floor(x);
  const cy = Math.floor(y);
  let f1 = 9;
  let f2 = 9;
  let id = 0;
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const ix = cx + dx;
      const iy = cy + dy;
      const wx = wrap(ix, p);
      const wy = wrap(iy, p);
      const px = ix + hash2(wx, wy, seed);
      const py = iy + hash2(wx, wy, seed + 57);
      const ddx = px - x;
      const ddy = py - y;
      const d = Math.sqrt(ddx * ddx + ddy * ddy);
      if (d < f1) {
        f2 = f1;
        f1 = d;
        id = hash2(wx, wy, seed + 113);
      } else if (d < f2) {
        f2 = d;
      }
    }
  }
  CELL.f1 = f1;
  CELL.f2 = f2;
  CELL.id = id;
  return f1;
}

export function smoothstep(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

export function clamp01(x: number): number {
  return x < 0 ? 0 : x > 1 ? 1 : x;
}
