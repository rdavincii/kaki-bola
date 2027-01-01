/**
 * Shading department: the procedural textures. Every one is a small tiling square filled
 * from noise on the CPU the first time it is needed, and shared by every material after.
 *
 * Detail tiles pack four maps into one RGBA texel so a surface costs one read for them:
 *   R, G  tangent-space normal x, y (0.5 = flat)
 *   B     roughness offset (0.5 = the surface's own roughness)
 *   A     ambient occlusion (1 = open, lower in cracks and joints)
 *
 * Creating a texture here needs no GL context: the pixels are uploaded by three.js when a
 * material that uses it is first drawn.
 */
import * as THREE from 'three';
import { CELL, cells, clamp01, fbm, hash2, smoothstep, vnoise } from './noise';
import { STATE, TUNE } from './state';

export type TileId =
  | 'grain'
  | 'concrete'
  | 'brick'
  | 'tile'
  | 'wood'
  | 'corrugated'
  | 'organic'
  | 'weave'
  | 'metal'
  | 'bark';

interface Texel {
  /** Height, 0..1. */
  h: number;
  /** Roughness offset, 0..1 with 0.5 neutral. */
  r: number;
}

interface TileSpec {
  size: number;
  /** Relief depth as a fraction of the tile's width: turns height into slope. */
  depth: number;
  /** Radius in texels of the blur that finds cavities for the AO channel. */
  aoRadius: number;
  aoGain: number;
  fill(u: number, v: number, out: Texel): void;
}

const TAU = Math.PI * 2;

const SPECS: Record<TileId, TileSpec> = {
  /* Aggregate in a binder: asphalt, rubber crumb, soil, sand. */
  grain: {
    size: 128,
    depth: 0.012,
    aoRadius: 3,
    aoGain: 2.2,
    fill(u, v, out) {
      const f1 = cells(u, v, 22, 11);
      const stone = 1 - smoothstep(0.15, 0.5, f1);
      const body = fbm(u, v, 8, 8, 4, 21);
      const fine = vnoise(u * 64, v * 64, 64, 64, 33);
      out.h = 0.45 * stone + 0.4 * body + 0.15 * fine;
      out.r = 0.5 + 0.3 * (0.5 - stone) + 0.2 * (fine - 0.5);
    },
  },

  /* Trowelled and cast surfaces: concrete, plaster, paint, plastic, the generic default. */
  concrete: {
    size: 128,
    depth: 0.008,
    aoRadius: 3,
    aoGain: 2.6,
    fill(u, v, out) {
      const base = fbm(u, v, 5, 5, 5, 41);
      const fine = vnoise(u * 96, v * 96, 96, 96, 43);
      cells(u, v, 18, 47);
      const pit = CELL.id > 0.45 ? 1 - smoothstep(0.05, 0.14, CELL.f1) : 0;
      out.h = 0.3 + 0.55 * base + 0.12 * fine - 0.5 * pit;
      out.r = 0.5 + 0.45 * (base - 0.5) + 0.3 * pit;
    },
  },

  /* Running bond: 12 courses by 4 bricks per tile. */
  brick: {
    size: 256,
    depth: 0.012,
    aoRadius: 3,
    aoGain: 2.4,
    fill(u, v, out) {
      const rows = 12;
      const cols = 4;
      const rv = v * rows;
      const row = Math.floor(rv);
      const fv = rv - row;
      const ru = u * cols + (row % 2) * 0.5;
      const col = Math.floor(ru);
      const fu = ru - col;
      const d = Math.min(Math.min(fu, 1 - fu) / cols, Math.min(fv, 1 - fv) / rows);
      const face = smoothstep(0.006, 0.014, d);
      const tone = hash2(((col % cols) + cols) % cols, row, 61);
      const body = fbm(u, v, 12, 12, 3, 63);
      const fine = vnoise(u * 96, v * 96, 96, 96, 67);
      const brickH = 0.78 + 0.12 * (tone - 0.5) + 0.12 * (body - 0.5) + 0.05 * (fine - 0.5);
      const mortarH = 0.3 + 0.12 * fine;
      out.h = mortarH + (brickH - mortarH) * face;
      out.r = 0.85 + (0.42 + 0.2 * tone + 0.15 * (body - 0.5) - 0.85) * face;
    },
  },

  /* Square units with joints, 4 by 4 per tile: glazed tiles, concrete pavers. */
  tile: {
    size: 256,
    depth: 0.01,
    aoRadius: 3,
    aoGain: 2.6,
    fill(u, v, out) {
      const grid = 4;
      const gu = u * grid;
      const gv = v * grid;
      const ix = Math.floor(gu);
      const iy = Math.floor(gv);
      const fu = gu - ix;
      const fv = gv - iy;
      const d = Math.min(Math.min(fu, 1 - fu), Math.min(fv, 1 - fv)) / grid;
      const face = smoothstep(0.004, 0.011, d);
      // Each unit is laid a little out of level, so glossy tiles catch the light one by one.
      const tiltU = hash2(ix, iy, 71) - 0.5;
      const tiltV = hash2(ix, iy, 73) - 0.5;
      const body = fbm(u, v, 16, 16, 3, 77);
      const faceH = 0.75 + 0.22 * (tiltU * (fu - 0.5) + tiltV * (fv - 0.5)) + 0.05 * (body - 0.5);
      out.h = 0.35 + (faceH - 0.35) * face;
      out.r = 0.92 + (0.5 + 0.16 * (hash2(ix, iy, 79) - 0.5) + 0.12 * (body - 0.5) - 0.92) * face;
    },
  },

  /* Eight planks per tile, grain along u, staggered butt joints. */
  wood: {
    size: 256,
    depth: 0.008,
    aoRadius: 2,
    aoGain: 2.6,
    fill(u, v, out) {
      const planks = 8;
      const pv = v * planks;
      const k = Math.floor(pv);
      const fv = pv - k;
      const grain = fbm(u + hash2(k, 0, 83), v, 3, 40, 3, 85 + k);
      const gap = smoothstep(0.003, 0.009, Math.min(fv, 1 - fv) / planks);
      const jointAt = hash2(k, 1, 87);
      let du = Math.abs(u - jointAt);
      if (du > 0.5) du = 1 - du;
      const joint = smoothstep(0.002, 0.006, du);
      const face = gap * joint;
      const plankH = 0.62 + 0.1 * (hash2(k, 2, 89) - 0.5) + 0.32 * (grain - 0.5);
      out.h = 0.18 + (plankH - 0.18) * face;
      out.r = 0.5 + 0.4 * (grain - 0.5) + 0.3 * (1 - face);
    },
  },

  /* Corrugated sheet: eight ridges per tile running along v, a lap joint at the tile edge. */
  corrugated: {
    size: 256,
    depth: 0.036,
    aoRadius: 5,
    aoGain: 1.1,
    fill(u, v, out) {
      const weather = fbm(u, v, 6, 6, 4, 91);
      const lap = 1 - smoothstep(0, 0.015, Math.min(v, 1 - v));
      out.h = 0.5 + 0.42 * Math.sin(TAU * 8 * u) + 0.06 * (weather - 0.5) - 0.25 * lap;
      out.r = 0.5 + 0.8 * (weather - 0.5);
    },
  },

  /* Clumps and blades: grass, foliage. */
  organic: {
    size: 128,
    depth: 0.02,
    aoRadius: 3,
    aoGain: 2.0,
    fill(u, v, out) {
      const f1 = cells(u, v, 14, 101);
      const clump = 1 - smoothstep(0, 0.6, f1);
      const blades = fbm(u, v, 24, 24, 3, 103);
      out.h = 0.5 * clump + 0.5 * blades;
      out.r = 0.5 + 0.3 * (0.5 - out.h);
    },
  },

  /* Plain weave, 24 threads per tile. */
  weave: {
    size: 256,
    depth: 0.01,
    aoRadius: 2,
    aoGain: 1.6,
    fill(u, v, out) {
      const threads = 24;
      const fuzz = vnoise(u * 96, v * 96, 96, 96, 107);
      out.h = 0.5 + 0.4 * Math.sin(TAU * threads * u) * Math.sin(TAU * threads * v) + 0.1 * (fuzz - 0.5);
      out.r = 0.5 + 0.2 * (fuzz - 0.5);
    },
  },

  /* Brushed sheet with shallow dents: poles, rails, fences, goal frames. */
  metal: {
    size: 128,
    depth: 0.004,
    aoRadius: 4,
    aoGain: 0.8,
    fill(u, v, out) {
      const streak = fbm(u, v, 2, 48, 2, 109);
      const dent = fbm(u, v, 3, 3, 3, 113);
      out.h = 0.5 + 0.15 * (streak - 0.5) + 0.5 * (dent - 0.5);
      out.r = 0.5 + 0.8 * (streak - 0.5) + 0.35 * (dent - 0.5);
    },
  },

  /* Furrowed bark: ridges along v. */
  bark: {
    size: 128,
    depth: 0.03,
    aoRadius: 3,
    aoGain: 2.2,
    fill(u, v, out) {
      const n = fbm(u, v, 10, 2, 4, 127);
      const ridge = 1 - Math.abs(2 * n - 1);
      const fine = vnoise(u * 48, v * 48, 48, 48, 131);
      out.h = clamp01(1 - 0.85 * ridge * ridge + 0.2 * (fine - 0.5));
      out.r = 0.5 + 0.25 * (fine - 0.5);
    },
  },
};

function finish(tex: THREE.DataTexture, mipmaps: boolean): THREE.DataTexture {
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = mipmaps ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
  tex.generateMipmaps = mipmaps;
  tex.colorSpace = THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function dataTexture(data: Uint8Array, size: number, mipmaps = true): THREE.DataTexture {
  return finish(new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType), mipmaps);
}

function byte(x: number): number {
  return Math.round(clamp01(x) * 255);
}

/** Box blur with wrap-around, used to find cavities. */
function blurWrapped(src: Float32Array, n: number, radius: number): Float32Array {
  const tmp = new Float32Array(n * n);
  const out = new Float32Array(n * n);
  const span = radius * 2 + 1;
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      let s = 0;
      for (let k = -radius; k <= radius; k++) s += src[y * n + ((x + k + n) % n)];
      tmp[y * n + x] = s / span;
    }
  }
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      let s = 0;
      for (let k = -radius; k <= radius; k++) s += tmp[((y + k + n) % n) * n + x];
      out[y * n + x] = s / span;
    }
  }
  return out;
}

function bakeTile(spec: TileSpec): THREE.DataTexture {
  const n = spec.size;
  const height = new Float32Array(n * n);
  const rough = new Float32Array(n * n);
  const texel: Texel = { h: 0, r: 0.5 };
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      texel.h = 0;
      texel.r = 0.5;
      spec.fill(x / n, y / n, texel);
      height[y * n + x] = clamp01(texel.h);
      rough[y * n + x] = clamp01(texel.r);
    }
  }
  const blurred = blurWrapped(height, n, spec.aoRadius);
  const data = new Uint8Array(n * n * 4);
  // Central difference gives height change per texel; times n/2 it is per tile width.
  const slope = spec.depth * n * 0.5;
  for (let y = 0; y < n; y++) {
    const ya = ((y + n - 1) % n) * n;
    const yb = ((y + 1) % n) * n;
    for (let x = 0; x < n; x++) {
      const i = y * n + x;
      const dx = (height[y * n + ((x + 1) % n)] - height[y * n + ((x + n - 1) % n)]) * slope;
      const dy = (height[yb + x] - height[ya + x]) * slope;
      const inv = 1 / Math.sqrt(dx * dx + dy * dy + 1);
      const ao = 1 - spec.aoGain * Math.max(0, blurred[i] - height[i]);
      data[i * 4] = byte(0.5 - 0.5 * dx * inv);
      data[i * 4 + 1] = byte(0.5 - 0.5 * dy * inv);
      data[i * 4 + 2] = byte(rough[i]);
      data[i * 4 + 3] = byte(Math.max(0.25, ao));
    }
  }
  const tex = dataTexture(data, n);
  const caps = STATE.renderer ? STATE.renderer.capabilities.getMaxAnisotropy() : 1;
  tex.anisotropy = Math.max(1, Math.min(TUNE.anisotropy, caps));
  return tex;
}

const tiles = new Map<TileId, THREE.DataTexture>();

/** The packed detail tile of one pattern. Baked on first use. */
export function getTile(id: TileId): THREE.DataTexture {
  let t = tiles.get(id);
  if (!t) {
    t = bakeTile(SPECS[id]);
    t.name = 'kb-tile-' + id;
    tiles.set(id, t);
  }
  return t;
}

/** Stretch a noise value away from 0.5 so it uses the whole 0..1 range. */
function contrast(x: number, k: number): number {
  return clamp01(0.5 + (x - 0.5) * k);
}

let macro: THREE.DataTexture | null = null;

/**
 * Large-scale variation, four independent low-frequency noises:
 * R stains, G blotches, B patch mask, A streaks and wear.
 */
export function getMacroTexture(): THREE.DataTexture {
  if (macro) return macro;
  const n = 128;
  const data = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const u = x / n;
      const v = y / n;
      const i = (y * n + x) * 4;
      data[i] = byte(contrast(fbm(u, v, 3, 3, 5, 201), 2.4));
      data[i + 1] = byte(contrast(fbm(u, v, 5, 5, 4, 203), 2.4));
      data[i + 2] = byte(contrast(fbm(u, v, 2, 2, 4, 205), 2.6));
      const streak = fbm(u, v, 4, 4, 4, 207);
      data[i + 3] = byte(contrast(1 - Math.abs(2 * streak - 1), 1.6));
    }
  }
  macro = dataTexture(data, n);
  macro.name = 'kb-macro';
  return macro;
}

let clouds: THREE.DataTexture | null = null;

/**
 * Cloud noise: R the cloud body, G a finer layer that erodes the edge,
 * B and A the gradient of R (0.5 = none), used to tell the lit side from the shaded side.
 */
export function getCloudTexture(): THREE.DataTexture {
  if (clouds) return clouds;
  const n = 256;
  const body = new Float32Array(n * n);
  const data = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const u = x / n;
      const v = y / n;
      body[y * n + x] = contrast(fbm(u, v, 4, 4, 5, 301), 2.2);
      data[(y * n + x) * 4 + 1] = byte(contrast(fbm(u, v, 8, 8, 4, 303), 2.0));
    }
  }
  const soft = blurWrapped(body, n, 4);
  const step = 4;
  let peak = 1e-6;
  const gx = new Float32Array(n * n);
  const gy = new Float32Array(n * n);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const i = y * n + x;
      gx[i] = soft[y * n + ((x + step) % n)] - soft[y * n + ((x + n - step) % n)];
      gy[i] = soft[((y + step) % n) * n + x] - soft[((y + n - step) % n) * n + x];
      peak = Math.max(peak, Math.abs(gx[i]), Math.abs(gy[i]));
    }
  }
  for (let i = 0; i < n * n; i++) {
    data[i * 4] = byte(body[i]);
    data[i * 4 + 2] = byte(0.5 + (0.5 * gx[i]) / peak);
    data[i * 4 + 3] = byte(0.5 + (0.5 * gy[i]) / peak);
  }
  clouds = dataTexture(data, n);
  clouds.name = 'kb-clouds';
  return clouds;
}

let ripples: THREE.DataTexture | null = null;

/** Water ripples: R, G the surface slope along u and v (0.5 = level), B the height. */
export function getRippleTexture(): THREE.DataTexture {
  if (ripples) return ripples;
  const n = 128;
  const height = new Float32Array(n * n);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) height[y * n + x] = fbm(x / n, y / n, 4, 4, 4, 401);
  }
  const data = new Uint8Array(n * n * 4);
  let peak = 1e-6;
  const sx = new Float32Array(n * n);
  const sy = new Float32Array(n * n);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const i = y * n + x;
      sx[i] = height[y * n + ((x + 1) % n)] - height[y * n + ((x + n - 1) % n)];
      sy[i] = height[((y + 1) % n) * n + x] - height[((y + n - 1) % n) * n + x];
      peak = Math.max(peak, Math.abs(sx[i]), Math.abs(sy[i]));
    }
  }
  for (let i = 0; i < n * n; i++) {
    data[i * 4] = byte(0.5 + (0.5 * sx[i]) / peak);
    data[i * 4 + 1] = byte(0.5 + (0.5 * sy[i]) / peak);
    data[i * 4 + 2] = byte(height[i]);
    data[i * 4 + 3] = 255;
  }
  ripples = dataTexture(data, n);
  ripples.name = 'kb-ripples';
  return ripples;
}

let caustics: THREE.DataTexture | null = null;

/**
 * Water bed: R and G two caustic nets (bright lines where light is focused), to be scrolled
 * against each other and combined with min(); B pebbles and silt on the bed.
 */
export function getCausticTexture(): THREE.DataTexture {
  if (caustics) return caustics;
  const n = 256;
  const data = new Uint8Array(n * n * 4);
  for (let y = 0; y < n; y++) {
    for (let x = 0; x < n; x++) {
      const u = x / n;
      const v = y / n;
      const i = (y * n + x) * 4;
      // Bend the cell pattern so the net looks like light through moving water, not a honeycomb.
      const wu = (fbm(u, v, 3, 3, 3, 501) - 0.5) * 0.09;
      const wv = (fbm(u, v, 3, 3, 3, 503) - 0.5) * 0.09;
      const ua = u + wu - Math.floor(u + wu);
      const va = v + wv - Math.floor(v + wv);
      cells(ua, va, 6, 505);
      const a = 1 - smoothstep(0.0, 0.3, CELL.f2 - CELL.f1);
      cells(va, ua, 7, 507);
      const b = 1 - smoothstep(0.0, 0.3, CELL.f2 - CELL.f1);
      data[i] = byte(a * a);
      data[i + 1] = byte(b * b);
      const f1 = cells(u, v, 20, 509);
      const pebble = 1 - smoothstep(0.1, 0.5, f1);
      const silt = fbm(u, v, 4, 4, 4, 511);
      data[i + 2] = byte(0.35 + 0.3 * pebble * (0.6 + 0.8 * CELL.id) + 0.4 * (silt - 0.5) + 0.2);
      data[i + 3] = 255;
    }
  }
  caustics = dataTexture(data, n);
  caustics.name = 'kb-caustics';
  return caustics;
}

/** Re-apply the anisotropy setting to the detail tiles (dev tuning). */
export function refreshTileFilters(): void {
  const caps = STATE.renderer ? STATE.renderer.capabilities.getMaxAnisotropy() : 1;
  const a = Math.max(1, Math.min(TUNE.anisotropy, caps));
  for (const t of tiles.values()) {
    if (t.anisotropy !== a) {
      t.anisotropy = a;
      t.needsUpdate = true;
    }
  }
}
