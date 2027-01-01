/**
 * Taman Permainan, the park both minigames are played in.
 * Everything is cheap geometry, merged into one mesh per material and shadow class, so a
 * whole set costs a few dozen draw calls. Built in enter(), disposed in exit().
 *
 * Every surface says what it is made of (see Surface in the contracts). Lamps, lit windows
 * and the drinks stall are emissive geometry that blooms on high quality; they are on from
 * evening and dark by day. The sun stays the only real light. The sky, its clouds and the
 * fog come from setupSky() in the scenes: nothing here draws sky.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { EMISSIVE_GLOW } from '../core/contracts';
import type { SkyPreset, Surface } from '../core/contracts';
import { PALETTE, mat } from '../core/gfx';

const CAST = 1;
const RECEIVE = 2;
/** Standing things near the play: cast and receive shadows. */
const SOLID = CAST | RECEIVE;
/** Ground and markings: receive only. */
const FLAT = RECEIVE;
/** The town behind the park: outside the shadowed area. */
const FAR = 0;

/** A colour and what the surface is made of. `glow` makes it a light source. */
interface Tone {
  color: number;
  surface: Surface;
  glow: boolean;
  key: string;
}

const tone = (color: number, surface: Surface, glow = false): Tone => ({ color, surface, glow, key: `${color}|${surface}|${glow ? 1 : 0}` });

/** Tungsten light: lamps, windows, bulbs. */
const WARM = 0xffd9a0;

const T = {
  grass: tone(PALETTE.grass, 'grass'),
  grassDark: tone(PALETTE.grassDark, 'grass'),
  paving: tone(PALETTE.concrete, 'paving'),
  pavingDark: tone(PALETTE.concreteDark, 'paving'),
  concrete: tone(PALETTE.concrete, 'concrete'),
  concreteDark: tone(PALETTE.concreteDark, 'concrete'),
  line: tone(PALETTE.roadLine, 'paint'),
  courtBlue: tone(PALETTE.courtBlue, 'paint'),
  courtRed: tone(PALETTE.courtRed, 'paint'),
  sand: tone(PALETTE.tehTarik, 'sand'),
  bark: tone(PALETTE.trunk, 'bark'),
  leaf: tone(PALETTE.leaf, 'foliage'),
  leafDark: tone(PALETTE.leafDark, 'foliage'),
  wood: tone(PALETTE.wood, 'wood'),
  metal: tone(PALETTE.metal, 'metal'),
  rail: tone(PALETTE.roofZinc, 'metal'),
  frameBlue: tone(PALETTE.langit, 'metal'),
  red: tone(PALETTE.sambal, 'plastic'),
  white: tone(PALETTE.white, 'plastic'),
  gold: tone(PALETTE.kunyit, 'plastic'),
  purple: tone(PALETTE.ungu, 'plastic'),
  bottle: tone(PALETTE.langit, 'plastic'),
  rubber: tone(PALETTE.black, 'rubber'),
  wall: tone(PALETTE.wall, 'plaster'),
  wallWarm: tone(PALETTE.wallWarm, 'plaster'),
  wallCream: tone(PALETTE.cream, 'plaster'),
  tile: tone(PALETTE.roofRed, 'tile'),
  zinc: tone(PALETTE.roofZinc, 'zinc'),
  glass: tone(0x2f5d7c, 'glass'),
  glassDark: tone(0x46505c, 'glass'),
  clothRed: tone(PALETTE.sambal, 'fabric'),
  clothGold: tone(PALETTE.kunyit, 'fabric'),
  clothBlue: tone(PALETTE.langit, 'fabric'),
  bag: tone(PALETTE.ungu, 'fabric'),
  lightOn: tone(WARM, 'plain', true),
  lightOff: tone(WARM, 'glass'),
};

interface Bucket {
  tone: Tone;
  flags: number;
  geos: THREE.BufferGeometry[];
}

/** Collects simple shapes and merges them by material. */
class Kit {
  private readonly buckets = new Map<string, Bucket>();
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly e = new THREE.Euler();
  private readonly p = new THREE.Vector3();
  private readonly s = new THREE.Vector3();
  private readonly poolPos: number[] = [];
  private readonly poolCol: number[] = [];
  private readonly c = new THREE.Color();

  /** `lit`: evening or night, the lamps are on. */
  constructor(readonly lit: boolean) {}

  /** The tone of a lamp, a bulb or a lit sign at this time of day. */
  get light(): Tone {
    return this.lit ? T.lightOn : T.lightOff;
  }

  /** Takes ownership of `geo`. */
  addMatrix(geo: THREE.BufferGeometry, t: Tone, matrix: THREE.Matrix4, flags = SOLID): void {
    const flat = geo.index ? geo.toNonIndexed() : geo;
    if (flat !== geo) geo.dispose();
    flat.deleteAttribute('uv'); // surface detail is projected in world space
    flat.applyMatrix4(matrix);
    const key = `${t.key}|${t.glow ? 0 : flags}`;
    let b = this.buckets.get(key);
    if (!b) {
      b = { tone: t, flags: t.glow ? 0 : flags, geos: [] };
      this.buckets.set(key, b);
    }
    b.geos.push(flat);
  }

  add(
    geo: THREE.BufferGeometry,
    t: Tone,
    x: number,
    y: number,
    z: number,
    flags = SOLID,
    rx = 0,
    ry = 0,
    rz = 0,
    sx = 1,
    sy = 1,
    sz = 1,
  ): void {
    this.e.set(rx, ry, rz, 'YXZ');
    this.q.setFromEuler(this.e);
    this.p.set(x, y, z);
    this.s.set(sx, sy, sz);
    this.m.compose(this.p, this.q, this.s);
    this.addMatrix(geo, t, this.m, flags);
  }

  /** Box centred on (x, y, z). */
  box(t: Tone, w: number, h: number, d: number, x: number, y: number, z: number, ry = 0, flags = SOLID): void {
    this.add(new THREE.BoxGeometry(w, h, d), t, x, y, z, flags, 0, ry, 0);
  }

  /** Upright cylinder centred on (x, y, z). */
  cyl(t: Tone, rTop: number, rBottom: number, h: number, x: number, y: number, z: number, seg = 7, flags = SOLID): void {
    this.add(new THREE.CylinderGeometry(rTop, rBottom, h, seg), t, x, y, z, flags);
  }

  blob(t: Tone, r: number, x: number, y: number, z: number, sx = 1, sy = 1, sz = 1, flags = SOLID, detail = 1): void {
    this.add(new THREE.IcosahedronGeometry(r, detail), t, x, y, z, flags, 0, x * 1.7 + z, 0, sx, sy, sz);
  }

  /** Flat rectangle lying on the ground. */
  rect(t: Tone, w: number, d: number, x: number, y: number, z: number, ry = 0, flags = FLAT): void {
    this.add(new THREE.PlaneGeometry(w, d), t, x, y, z, flags, -Math.PI / 2, ry, 0);
  }

  /** Flat disc lying on the ground. */
  disc(t: Tone, r: number, x: number, y: number, z: number, seg = 32, flags = FLAT): void {
    this.add(new THREE.CircleGeometry(r, seg), t, x, y, z, flags, -Math.PI / 2, 0, 0);
  }

  /** Flat ring lying on the ground. */
  ring(t: Tone, r0: number, r1: number, x: number, y: number, z: number, seg = 40, arc = Math.PI * 2, start = 0): void {
    this.add(new THREE.RingGeometry(r0, r1, seg, 1, start, arc), t, x, y, z, FLAT, -Math.PI / 2, 0, 0);
  }

  /**
   * A pool of light on the ground under a lamp. Only when the lamps are on. All pools are
   * one additive mesh whose vertex colours carry the fall-off: no lighting cost, and it
   * works on low quality. `strength` is the linear light added at the centre.
   */
  pool(x: number, z: number, radius: number, strength = 0.1, y = 0.03): void {
    if (!this.lit) return;
    const seg = 16;
    const rings = [0, 0.32, 0.66, 1];
    const level = [1, 0.58, 0.18, 0];
    this.c.setHex(WARM).multiplyScalar(strength);
    const put = (ring: number, a: number): void => {
      const r = rings[ring] * radius;
      this.poolPos.push(x + Math.sin(a) * r, y, z + Math.cos(a) * r);
      this.poolCol.push(this.c.r * level[ring], this.c.g * level[ring], this.c.b * level[ring]);
    };
    for (let i = 0; i < seg; i++) {
      const a0 = (i / seg) * Math.PI * 2;
      const a1 = ((i + 1) / seg) * Math.PI * 2;
      put(0, a0);
      put(1, a0);
      put(1, a1);
      for (let ring = 1; ring < 3; ring++) {
        put(ring, a0);
        put(ring + 1, a0);
        put(ring + 1, a1);
        put(ring, a0);
        put(ring + 1, a1);
        put(ring, a1);
      }
    }
  }

  build(name: string): THREE.Group {
    const group = new THREE.Group();
    group.name = name;
    for (const b of this.buckets.values()) {
      const merged = mergeGeometries(b.geos, false);
      for (const g of b.geos) g.dispose();
      if (!merged) continue;
      const material = b.tone.glow
        ? mat(b.tone.color, { emissive: b.tone.color, emissiveIntensity: EMISSIVE_GLOW, surface: 'plain' })
        : mat(b.tone.color, { surface: b.tone.surface });
      const mesh = new THREE.Mesh(merged, material);
      mesh.castShadow = (b.flags & CAST) !== 0;
      mesh.receiveShadow = (b.flags & RECEIVE) !== 0;
      mesh.matrixAutoUpdate = false;
      group.add(mesh);
    }
    this.buckets.clear();
    if (this.poolPos.length > 0) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(this.poolPos, 3));
      geo.setAttribute('color', new THREE.Float32BufferAttribute(this.poolCol, 3));
      // Not from mat(): nothing in MatOptions describes added light. Owned by the park group.
      const pools = new THREE.Mesh(
        geo,
        new THREE.MeshBasicMaterial({ vertexColors: true, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, fog: false }),
      );
      pools.name = 'light-pools';
      pools.renderOrder = 1;
      pools.matrixAutoUpdate = false;
      group.add(pools);
      this.poolPos.length = 0;
      this.poolCol.length = 0;
    }
    group.matrixAutoUpdate = false;
    return group;
  }
}

/** Small repeatable generator so the park looks the same on every visit. */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a * 1664525 + 1013904223) >>> 0;
    return a / 4294967296;
  };
}

/* ------------------------------------------------------------------ */
/* Props                                                               */
/* ------------------------------------------------------------------ */

function leafyTree(k: Kit, x: number, z: number, h: number, rnd: () => number): void {
  const trunkH = h * 0.42;
  k.cyl(T.bark, 0.16, 0.24, trunkH, x, trunkH / 2, z, 6);
  const r = h * 0.3;
  k.blob(T.leaf, r, x, trunkH + r * 0.7, z, 1.15, 0.95, 1.15);
  k.blob(T.leafDark, r * 0.78, x + r * 0.55 * (rnd() - 0.5) * 2, trunkH + r * 1.45, z + r * 0.3, 1, 0.9, 1);
  k.blob(T.leaf, r * 0.6, x - r * 0.6, trunkH + r * 0.55, z + r * 0.45, 1, 0.85, 1);
}

const palmM = new THREE.Matrix4();
const palmQ = new THREE.Quaternion();
const palmE = new THREE.Euler();
const palmP = new THREE.Vector3();
const palmS = new THREE.Vector3();

function palm(k: Kit, x: number, z: number, h: number, lean: number): void {
  const topX = x + Math.sin(lean) * h * 0.18;
  // Two trunk sections, end to end, give the palm a gentle bend.
  const bendX = x + (topX - x) * 0.3;
  const bendY = h * 0.55;
  const section = (x0: number, y0: number, x1: number, y1: number, rTop: number, rBottom: number): void => {
    const len = Math.hypot(x1 - x0, y1 - y0) + 0.06;
    k.add(new THREE.CylinderGeometry(rTop, rBottom, len, 6), T.bark, (x0 + x1) / 2, (y0 + y1) / 2, z, SOLID, 0, 0, -Math.atan2(x1 - x0, y1 - y0));
  };
  section(x, 0, bendX, bendY, 0.15, 0.2);
  section(bendX, bendY, topX, h, 0.12, 0.15);
  const fronds = 7;
  for (let i = 0; i < fronds; i++) {
    const yaw = (i / fronds) * Math.PI * 2 + lean * 3;
    const droop = 1.95 + (i % 2) * 0.22;
    const len = 2.5 + (i % 3) * 0.3;
    const geo = new THREE.ConeGeometry(0.42, len, 4);
    geo.translate(0, len / 2, 0); // hinge at the base
    palmE.set(0, yaw, -droop, 'YXZ');
    palmQ.setFromEuler(palmE);
    palmP.set(topX, h, z);
    palmS.set(0.22, 1, 1);
    palmM.compose(palmP, palmQ, palmS);
    k.addMatrix(geo, i % 2 ? T.leaf : T.leafDark, palmM, SOLID);
  }
  // Coconuts.
  k.blob(T.bark, 0.16, topX + 0.12, h - 0.18, z + 0.1, 1, 1, 1, SOLID, 0);
  k.blob(T.bark, 0.15, topX - 0.14, h - 0.2, z - 0.05, 1, 1, 1, SOLID, 0);
}

function bush(k: Kit, x: number, z: number, r: number): void {
  k.blob(T.leafDark, r, x, r * 0.55, z, 1.3, 0.75, 1.1);
  k.blob(T.leaf, r * 0.7, x + r * 0.8, r * 0.45, z + r * 0.2, 1.1, 0.8, 1);
}

function bench(k: Kit, x: number, z: number, ry: number): void {
  const c = Math.cos(ry);
  const s = Math.sin(ry);
  k.box(T.wood, 1.7, 0.08, 0.5, x, 0.46, z, ry);
  k.box(T.wood, 1.7, 0.42, 0.07, x - s * 0.24, 0.78, z - c * 0.24, ry);
  k.box(T.metal, 0.08, 0.46, 0.46, x + c * 0.7, 0.23, z - s * 0.7, ry);
  k.box(T.metal, 0.08, 0.46, 0.46, x - c * 0.7, 0.23, z + s * 0.7, ry);
}

function lampPost(k: Kit, x: number, z: number, armDir: number): void {
  k.cyl(T.metal, 0.06, 0.09, 4.2, x, 2.1, z, 6);
  k.box(T.metal, 0.9, 0.07, 0.07, x + armDir * 0.4, 4.2, z);
  k.box(T.metal, 0.5, 0.06, 0.28, x + armDir * 0.78, 4.19, z);
  k.box(k.light, 0.42, 0.1, 0.22, x + armDir * 0.78, 4.11, z);
  k.pool(x + armDir * 0.78, z, 3.8, 0.11);
}

function cone(k: Kit, x: number, z: number): void {
  k.add(new THREE.ConeGeometry(0.14, 0.38, 8), T.red, x, 0.21, z);
  k.box(T.red, 0.34, 0.03, 0.34, x, 0.015, z);
  k.cyl(T.white, 0.085, 0.105, 0.07, x, 0.22, z, 8);
}

/** What a player leaves at the side: a string bag of kit and a water bottle. */
function kitBag(k: Kit, x: number, z: number): void {
  k.blob(T.bag, 0.34, x, 0.24, z, 1.25, 0.75, 1, SOLID, 0);
  k.cyl(T.bottle, 0.06, 0.07, 0.26, x - 0.55, 0.13, z + 0.35, 6);
  k.cyl(T.white, 0.035, 0.05, 0.06, x - 0.55, 0.29, z + 0.35, 6);
}

function swingSet(k: Kit, x: number, z: number, ry: number): void {
  const c = Math.cos(ry);
  const s = Math.sin(ry);
  const half = 1.5;
  for (const side of [-1, 1]) {
    const px = x + c * half * side;
    const pz = z - s * half * side;
    k.add(new THREE.CylinderGeometry(0.06, 0.06, 2.7, 6), T.frameBlue, px - s * 0.45, 1.25, pz - c * 0.45, SOLID, 0.34, ry, 0);
    k.add(new THREE.CylinderGeometry(0.06, 0.06, 2.7, 6), T.frameBlue, px + s * 0.45, 1.25, pz + c * 0.45, SOLID, -0.34, ry, 0);
  }
  k.add(new THREE.CylinderGeometry(0.06, 0.06, half * 2 + 0.3, 6), T.frameBlue, x, 2.5, z, SOLID, 0, ry, Math.PI / 2);
  for (const off of [-0.6, 0.6]) {
    const sx = x + c * off;
    const sz = z - s * off;
    k.box(T.red, 0.5, 0.05, 0.22, sx, 0.62, sz, ry);
    k.cyl(T.metal, 0.015, 0.015, 1.86, sx + c * 0.22, 1.56, sz - s * 0.22, 4);
    k.cyl(T.metal, 0.015, 0.015, 1.86, sx - c * 0.22, 1.56, sz + s * 0.22, 4);
  }
}

function slide(k: Kit, x: number, z: number): void {
  k.box(T.gold, 1.1, 0.1, 1.1, x, 1.7, z);
  for (const dx of [-0.5, 0.5]) for (const dz of [-0.5, 0.5]) k.cyl(T.purple, 0.05, 0.05, 1.7, x + dx, 0.85, z + dz, 5);
  k.add(new THREE.BoxGeometry(0.8, 0.07, 2.9), T.red, x, 0.92, z + 1.75, SOLID, 0.6, 0, 0);
  k.add(new THREE.BoxGeometry(0.06, 0.24, 2.9), T.gold, x - 0.42, 1.02, z + 1.75, SOLID, 0.6, 0, 0);
  k.add(new THREE.BoxGeometry(0.06, 0.24, 2.9), T.gold, x + 0.42, 1.02, z + 1.75, SOLID, 0.6, 0, 0);
  for (let i = 0; i < 5; i++) k.box(T.purple, 0.6, 0.05, 0.06, x, 0.3 + i * 0.3, z - 0.62 - (4 - i) * 0.06);
  k.box(T.red, 1.3, 0.08, 1.3, x, 2.75, z);
  for (const dx of [-0.5, 0.5]) for (const dz of [-0.5, 0.5]) k.cyl(T.purple, 0.035, 0.035, 1.0, x + dx, 2.22, z + dz, 4);
}

/**
 * A drinks stall at the edge of the park: cart, striped canopy, a lightbox sign and a row
 * of bulbs. It stands well to the side of where the ball is played.
 */
function stall(k: Kit, x: number, z: number, ry: number): void {
  const c = Math.cos(ry);
  const s = Math.sin(ry);
  const at = (lx: number, lz: number): [number, number] => [x + c * lx + s * lz, z - s * lx + c * lz];
  k.box(T.wood, 1.7, 0.75, 0.85, x, 0.62, z, ry);
  k.box(T.metal, 1.8, 0.05, 0.95, x, 1.02, z, ry);
  for (const side of [-1, 1]) {
    const [wx, wz] = at(side * 0.88, -0.1);
    k.add(new THREE.CylinderGeometry(0.28, 0.28, 0.07, 10), T.rubber, wx, 0.28, wz, SOLID, 0, ry, Math.PI / 2);
    for (const lz of [-0.4, 0.4]) {
      const [px, pz] = at(side * 0.82, lz);
      k.cyl(T.metal, 0.025, 0.025, 1.25, px, 1.65, pz, 4);
    }
  }
  // Canopy: red cloth with a gold valance toward the customers.
  k.box(T.clothRed, 2.1, 0.06, 1.3, x, 2.3, z, ry);
  const [vx, vz] = at(0, 0.66);
  k.box(T.clothGold, 2.1, 0.22, 0.03, vx, 2.18, vz, ry);
  // Drink jars on the counter.
  const jars = [T.gold, T.red, T.bottle];
  jars.forEach((t, i) => {
    const [jx, jz] = at(-0.5 + i * 0.5, 0.05);
    k.cyl(t, 0.13, 0.13, 0.34, jx, 1.22, jz, 8);
    k.cyl(T.white, 0.14, 0.14, 0.04, jx, 1.41, jz, 8);
  });
  // The sign and the bulbs.
  const [gx, gz] = at(0, 0.7);
  k.box(T.metal, 1.36, 0.36, 0.08, gx, 2.52, gz, ry);
  const [fx, fz] = at(0, 0.75);
  k.box(k.light, 1.24, 0.24, 0.03, fx, 2.52, fz, ry);
  for (let i = 0; i < 5; i++) {
    const [bx, bz] = at(-0.9 + i * 0.45, 0.7);
    k.add(new THREE.OctahedronGeometry(0.055, 0), k.light, bx, 2.0, bz);
  }
  // Two stools for the customers.
  for (const [lx, lz] of [
    [-0.7, 1.5],
    [0.5, 1.7],
  ]) {
    const [tx, tz] = at(lx, lz);
    k.add(new THREE.CylinderGeometry(0.15, 0.2, 0.42, 4), T.red, tx, 0.21, tz, SOLID, 0, ry + 0.6, 0);
  }
  const [lx, lz] = at(0, 1.3);
  k.pool(lx, lz, 3.0, 0.12);
}

/** A row of fence posts with three rails. Runs from (x0, z0) to (x1, z1). */
function fence(k: Kit, x0: number, z0: number, x1: number, z1: number, h = 1.5, flags = SOLID): void {
  const len = Math.hypot(x1 - x0, z1 - z0);
  const n = Math.max(2, Math.round(len / 2.4));
  for (let i = 0; i <= n; i++) {
    const f = i / n;
    k.box(T.metal, 0.09, h, 0.09, x0 + (x1 - x0) * f, h / 2, z0 + (z1 - z0) * f, 0, flags);
  }
  const ry = Math.atan2(-(z1 - z0), x1 - x0);
  const mx = (x0 + x1) / 2;
  const mz = (z0 + z1) / 2;
  k.box(T.rail, len, 0.06, 0.05, mx, h - 0.1, mz, ry, flags);
  k.box(T.rail, len, 0.06, 0.05, mx, h * 0.5, mz, ry, flags);
  k.box(T.rail, len, 0.06, 0.05, mx, 0.2, mz, ry, flags);
}

function terraceHouse(k: Kit, x: number, z: number, wall: Tone, w: number, rnd: () => number): void {
  const h = 3.2 + rnd() * 0.5;
  k.box(wall, w, h, 6, x, h / 2, z, 0, FAR);
  const roof = new THREE.ConeGeometry(w * 0.82, 1.7, 4);
  k.add(roof, rnd() < 0.5 ? T.tile : T.zinc, x, h + 0.85, z, FAR, 0, Math.PI / 4, 0, 1, 1, 1.05);
  k.box(T.wood, 0.9, 1.9, 0.1, x - w * 0.22, 0.95, z + 3.02, 0, FAR);
  // Most families are home by evening.
  const home = rnd() < 0.7;
  k.box(k.lit && home ? T.lightOn : T.glass, 1.2, 0.9, 0.1, x + w * 0.2, 1.9, z + 3.02, 0, FAR);
}

function flats(k: Kit, x: number, z: number, w: number, h: number, d: number, wall: Tone, seed: number): void {
  k.box(wall, w, h, d, x, h / 2, z, 0, FAR);
  const floors = Math.floor(h / 2.8);
  for (let f = 0; f < floors; f++) {
    const y = 1.9 + f * 2.8;
    k.box(T.glassDark, w * 0.92, 1.0, 0.12, x, y, z + d / 2 + 0.02, 0, FAR);
    k.box(T.wallCream, w * 0.96, 0.16, 0.5, x, y - 0.75, z + d / 2 + 0.2, 0, FAR);
    if (!k.lit) continue;
    for (let j = 0; j < 6; j++) {
      if ((seed + f * 5 + j * 3) % 7 > 2) continue;
      k.box(T.lightOn, w * 0.1, 0.7, 0.06, x + (j - 2.5) * w * 0.15, y + 0.05, z + d / 2 + 0.07, 0, FAR);
    }
  }
  // Laundry on the balconies gives it some life.
  const cloths = [T.clothRed, T.clothGold, T.clothBlue];
  for (let f = 0; f < floors; f++) {
    for (let i = 0; i < 3; i++) {
      const px = x - w * 0.4 + ((f * 7 + i * 5) % 9) * (w * 0.1);
      k.box(cloths[(f * 3 + i) % cloths.length], 0.7, 0.6, 0.06, px, 1.75 + f * 2.8, z + d / 2 + 0.48, 0, FAR);
    }
  }
  k.cyl(T.rail, 1.1, 1.1, 1.6, x + w * 0.28, h + 0.8, z, 8, FAR);
  k.box(T.concreteDark, w + 0.4, 0.3, d + 0.4, x, h + 0.15, z, 0, FAR);
}

/**
 * The tall concrete practice wall. Its front face is the plane z = `zFace`,
 * facing +z, centred on x = `x`. Also used as set dressing in the juggling park.
 */
function practiceWall(k: Kit, x: number, zFace: number, width: number, height: number, ry = 0): void {
  const c = Math.cos(ry);
  const s = Math.sin(ry);
  const at = (lx: number, lz: number): [number, number] => [x + c * lx + s * lz, zFace - s * lx + c * lz];
  const thick = 0.5;
  let [px, pz] = at(0, -thick / 2);
  k.box(T.concrete, width, height, thick, px, height / 2, pz, ry);
  // Cap and buttresses.
  k.box(T.concreteDark, width + 0.9, 0.22, thick + 0.25, px, height + 0.11, pz, ry);
  for (const side of [-1, 1]) {
    [px, pz] = at(side * (width / 2 + 0.22), -thick / 2 + 0.1);
    k.box(T.concreteDark, 0.55, height + 0.1, thick + 0.35, px, (height + 0.1) / 2, pz, ry);
  }
  // Panel seams.
  const panels = Math.round(width / 3);
  for (let i = 1; i < panels; i++) {
    [px, pz] = at(-width / 2 + (width / panels) * i, 0.004);
    k.box(T.concreteDark, 0.05, height, 0.02, px, height / 2, pz, ry, FLAT);
  }
  // Faded paint: a low blue band and the chalk outline of a goal.
  [px, pz] = at(0, 0.006);
  k.box(T.courtBlue, width, 0.42, 0.02, px, 0.21, pz, ry, FLAT);
  const goalW = Math.min(5, width * 0.56);
  const goalH = 2.1;
  k.box(T.line, goalW, 0.09, 0.02, px, goalH, pz, ry, FLAT);
  for (const side of [-1, 1]) {
    const [gx, gz] = at(side * (goalW / 2), 0.006);
    k.box(T.line, 0.09, goalH - 0.42, 0.02, gx, 0.42 + (goalH - 0.42) / 2, gz, ry, FLAT);
  }
}

function backdrop(k: Kit, zRow: number, rnd: () => number): void {
  // Terrace houses along the street behind the park.
  const walls = [T.wall, T.wallWarm, T.wallCream, T.wall];
  let x = -46;
  let i = 0;
  while (x < 46) {
    const w = 6 + rnd() * 1.5;
    if (i % 5 !== 3) terraceHouse(k, x + w / 2, zRow, walls[i % walls.length], w, rnd);
    x += w + 0.3;
    i++;
  }
  // Flat Seri Bayu and a lower block rise behind the roofs.
  flats(k, 19, zRow - 14, 17, 24, 9, T.wall, 1);
  flats(k, -24, zRow - 18, 13, 16, 8, T.wallWarm, 4);
}

function ground(k: Kit, zCentre: number): void {
  k.rect(T.grass, 260, 240, 0, 0, zCentre);
  // Mown stripes.
  for (let i = -5; i <= 5; i++) k.rect(T.grassDark, 7, 130, i * 14 + 3.5, 0.008, zCentre + 20);
}

/** A grated drain cover set into paving. */
function drainCover(k: Kit, x: number, z: number, ry = 0): void {
  const c = Math.cos(ry);
  const s = Math.sin(ry);
  k.rect(T.glassDark, 0.9, 0.42, x, 0.02, z, ry);
  for (let i = 0; i < 6; i++) {
    const lx = -0.375 + i * 0.15;
    k.box(T.metal, 0.05, 0.03, 0.4, x + c * lx, 0.03, z - s * lx, ry, FLAT);
  }
}

/* ------------------------------------------------------------------ */
/* The two sets                                                        */
/* ------------------------------------------------------------------ */

/**
 * Juggling park. The player stands at the origin facing +z (toward the camera).
 * Everything else is behind them, toward -z.
 */
export function buildJugglePark(sky: SkyPreset = 'day'): THREE.Group {
  const k = new Kit(sky !== 'day');
  const rnd = seeded(7);
  ground(k, -38);

  // The paved circle the player juggles on.
  k.disc(T.paving, 5.9, 0, 0.012, 0, 44);
  k.ring(T.pavingDark, 5.9, 6.35, 0, 0.014, 0, 44);
  k.ring(T.line, 2.35, 2.5, 0, 0.018, 0, 40);
  k.ring(T.courtBlue, 4.55, 4.75, 0, 0.018, 0, 44);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + 0.2;
    k.rect(T.line, 0.12, 0.9, Math.sin(a) * 3.55, 0.018, Math.cos(a) * 3.55, a);
  }
  // Paths into the park, and the drain covers where they meet the circle.
  k.rect(T.paving, 3, 20, 0, 0.01, -15.6);
  k.rect(T.paving, 26, 2.6, -18.5, 0.01, -1, 0.12);
  k.rect(T.paving, 26, 2.6, 18.5, 0.01, -1.5, -0.1);
  drainCover(k, 0.9, -7.2);
  drainCover(k, -7.6, -2.1, 0.12);

  bench(k, -4.2, -6.9, 0.3);
  bench(k, 4.4, -6.8, -0.32);
  kitBag(k, 5.9, -6.1);
  lampPost(k, -7.1, -4.6, 1);
  lampPost(k, 7.2, -4.9, -1);
  cone(k, -5.0, -1.6);
  cone(k, 5.2, -2.3);
  cone(k, -4.4, -3.4);

  swingSet(k, -11.5, -12.5, 0.35);
  slide(k, 10.5, -14.5);
  k.disc(T.sand, 3.4, -11.5, 0.011, -12.5, 20);
  k.disc(T.sand, 3.2, 10.5, 0.011, -13.4, 20);
  stall(k, 12.2, -9.2, -0.55);

  // The practice wall, across the park.
  practiceWall(k, 15, -19.5, 7, 4.2, -0.45);
  k.rect(T.concrete, 8, 6, 13.7, 0.011, -16.8, -0.45);

  const trees: [number, number, number][] = [
    [-8.6, -7.6, 6.2],
    [8.8, -8.4, 6.8],
    [-17, -9, 7.4],
    [-21, -17, 8],
    [-14, -21, 7],
    [-5.5, -21.5, 7.6],
    [4.5, -22, 6.6],
    [22, -22.5, 8.2],
    [24, -14, 7.2],
    [29, -21, 7.8],
    [-30, -13, 7.6],
    [-34, -21, 7],
  ];
  for (const [x, z, h] of trees) leafyTree(k, x, z, h, rnd);
  palm(k, -12.5, -4.2, 7.6, 0.5);
  palm(k, 12.6, -3.2, 8.4, -0.45);
  palm(k, -26, -7, 8.8, 0.3);
  palm(k, 27, -6, 7.8, -0.25);
  palm(k, 1.5, -24, 9.2, 0.2);

  for (let i = 0; i < 13; i++) bush(k, -36 + i * 6 + rnd() * 2, -24.6 - rnd() * 0.8, 0.9 + rnd() * 0.5);
  fence(k, -46, -26, 46, -26, 1.5, FAR);

  backdrop(k, -36, rnd);
  return k.build('juggle-park');
}

export interface WallSpec {
  /** Distance from the ball (at the origin) to the plane the ball meets. */
  dist: number;
  halfW: number;
  height: number;
  /** The wall's front face sits this far behind that plane (one ball radius). */
  inset: number;
}

/**
 * Target practice corner. The ball sits at the origin, the wall is ahead at -z,
 * the camera looks from +z.
 */
export function buildTargetsPark(wall: WallSpec, sky: SkyPreset = 'day'): THREE.Group {
  const k = new Kit(sky !== 'day');
  const rnd = seeded(23);
  const zFace = -wall.dist - wall.inset;
  ground(k, -30);

  // Concrete apron with faded court paint, a kerb at its near edge and a drain along the wall's foot.
  k.rect(T.concrete, wall.halfW * 2 + 5, wall.dist + 6.5, 0, 0.012, zFace + (wall.dist + 6.5) / 2 - 0.2);
  k.rect(T.concreteDark, wall.halfW * 2 + 5.6, 0.3, 0, 0.014, zFace + wall.dist + 6.4);
  k.ring(T.line, 0.42, 0.5, 0, 0.018, 0, 28);
  k.disc(T.line, 0.1, 0, 0.018, 0, 12);
  k.ring(T.line, 2.6, 2.7, 0, 0.018, 0, 40, Math.PI, 0);
  k.rect(T.line, wall.halfW * 2, 0.09, 0, 0.018, -wall.dist * 0.5);
  k.rect(T.courtRed, wall.halfW * 2, 1.1, 0, 0.016, zFace + 0.6);
  for (const side of [-1, 1]) k.rect(T.line, 0.09, wall.dist + 2, side * wall.halfW, 0.018, -wall.dist / 2 + 1);
  drainCover(k, -wall.halfW - 1.1, zFace + 0.5);
  drainCover(k, wall.halfW + 1.1, zFace + 0.5);

  practiceWall(k, 0, zFace, wall.halfW * 2, wall.height);

  // Sides: fences, benches, lamps, the kit left lying about, weeds at the foot of the fences.
  fence(k, -wall.halfW - 2.7, zFace - 0.2, -wall.halfW - 2.7, 7, 1.7);
  fence(k, wall.halfW + 2.7, zFace - 0.2, wall.halfW + 2.7, 7, 1.7);
  bench(k, -wall.halfW - 1.7, -2.2, Math.PI / 2);
  bench(k, wall.halfW + 1.7, -3.4, -Math.PI / 2);
  lampPost(k, -wall.halfW - 2.2, zFace + 1.2, 1);
  lampPost(k, wall.halfW + 2.2, zFace + 1.2, -1);
  cone(k, 2.3, 0.3);
  cone(k, -2.7, -0.5);
  cone(k, 4.0, -1.9);
  kitBag(k, 3.3, -0.7);
  for (let i = 0; i < 5; i++) {
    k.blob(T.leaf, 0.2, -wall.halfW - 2.55, 0.12, zFace + 1.6 + i * 2.3 + rnd(), 1, 0.9, 1, SOLID, 0);
    k.blob(T.leafDark, 0.22, wall.halfW + 2.55, 0.12, zFace + 2.4 + i * 2.1 + rnd(), 1, 0.9, 1, SOLID, 0);
  }

  // Behind the wall: trees, then the town.
  const behind = zFace - 0.5;
  const trees: [number, number, number][] = [
    [-9.5, behind - 2.5, 8.4],
    [-3.2, behind - 4.5, 9.2],
    [4.6, behind - 3.2, 8.8],
    [10.5, behind - 5, 9.4],
    [-15, behind - 7, 8],
    [16.5, behind - 1.5, 7.4],
    [-12.5, -2.5, 6.8],
    [13.5, 1.5, 7.2],
    [-20, behind - 1, 7.6],
    [22, behind - 8, 8.6],
  ];
  for (const [x, z, h] of trees) leafyTree(k, x, z, h, rnd);
  palm(k, -7.2, behind - 1.2, 9.6, 0.35);
  palm(k, 7.6, behind - 1.6, 10.4, -0.4);
  palm(k, 0.6, behind - 7, 11, 0.15);
  palm(k, -17.5, -6, 8.6, 0.45);
  palm(k, 18.5, -7.5, 9, -0.3);
  for (let i = 0; i < 9; i++) bush(k, -24 + i * 6 + rnd() * 2, behind - 9.5 - rnd(), 0.9 + rnd() * 0.5);
  for (let i = 0; i < 4; i++) {
    bush(k, -wall.halfW - 3.6 - rnd(), -6 + i * 3.4, 0.7 + rnd() * 0.3);
    bush(k, wall.halfW + 3.6 + rnd(), -5 + i * 3.2, 0.7 + rnd() * 0.3);
  }
  fence(k, -46, behind - 11, 46, behind - 11, 1.5, FAR);

  backdrop(k, behind - 22, rnd);
  return k.build('targets-park');
}
