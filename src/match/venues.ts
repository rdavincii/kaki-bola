/**
 * KAKI BOLA — match venues. Owned by the Match Systems engineer (Gameplay); dressed by Sets.
 *
 * The static court for each VenueId, built from cheap shapes and merged into one mesh
 * per material and shadow class (about thirty draw calls a venue). Pitch coordinates: the
 * camera sits on +Z looking toward -Z, so scenery goes on the far side (-Z) and behind the
 * two ends; the near side only ever gets a kerb and a low rail so it never hides the play.
 *
 * What the match camera sees while play is on: the pitch, about 8 m of ground behind the
 * far touchline (and only what is lower than roughly 2.5 m there), and about 5 m behind
 * each goal line. Everything taller or further away belongs to the opening sweep. Small
 * things meant to be noticed during play are placed inside that band.
 *
 * Every lit surface says what it is made of (see Surface in the contracts). Lamps, signs,
 * windows and fires are emissive geometry that blooms on high quality: the sun stays the
 * only real light. They are switched on for evening and night, and are dark by day.
 *
 * Each venue has a `...Paint()` function beside it that says whose court it is: lettering, murals,
 * posters and wear, drawn with the tools in paint.ts. Paint on the floor stays a shade away from
 * the floor, because the ball and the rings come first; walls, and ground nobody plays on, may
 * use full colour.
 *
 * The goals themselves come from ctx.art.createGoal and are placed by view.ts. Each
 * end boundary leaves a gap for the goal mouth with a recess behind it for the net.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { EMISSIVE_GLOW } from '../core/contracts';
import type { SkyPreset, Surface, VenueId, WaterOptions, WaterRig } from '../core/contracts';
import { PALETTE, createWater, mat } from '../core/gfx';
import { PaintFace, textWidth } from './paint';
import type { PitchDims } from './types';

/* ------------------------------------------------------------------ */
/* Materials                                                           */
/* ------------------------------------------------------------------ */

type Paint = THREE.Material;

/** A lit, physically based surface: a colour and what it is made of. */
const lit = (color: number, surface: Surface): Paint => mat(color, { surface });

/**
 * A light source. On: emissive, so it blooms on high quality and still reads as the
 * brightest thing in the frame on low. Off (daytime): the same fitting, dark.
 */
const lightMat = (color: number, on: boolean): Paint =>
  on ? mat(color, { emissive: color, emissiveIntensity: EMISSIVE_GLOW, surface: 'plain' }) : mat(color, { surface: 'glass' });

/** Colours of light. */
const LIGHT = {
  /** Tungsten: house windows, lanterns, festive bulbs. */
  warm: 0xffd9a0,
  /** Sodium street lamps. */
  sodium: 0xffb347,
  /** Fluorescent tubes. */
  cool: 0xd8ecff,
  fire: 0xff8a2a,
} as const;

/* ------------------------------------------------------------------ */
/* Geometry batching                                                   */
/* ------------------------------------------------------------------ */

const UP = new THREE.Vector3(0, 1, 0);

/** Collects transformed shapes and merges them into one mesh per material. */
class Batch {
  private readonly parts = new Map<THREE.Material, THREE.BufferGeometry[]>();
  private readonly m = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly e = new THREE.Euler();
  private readonly p = new THREE.Vector3();
  private readonly s = new THREE.Vector3(1, 1, 1);

  private push(paint: Paint, geo: THREE.BufferGeometry): void {
    let list = this.parts.get(paint);
    if (!list) {
      list = [];
      this.parts.set(paint, list);
    }
    list.push(geo);
  }

  /** Takes ownership of `geo`. Rotation order is yaw, then pitch, then roll. */
  add(paint: Paint, geo: THREE.BufferGeometry, x: number, y: number, z: number, ry = 0, rx = 0, rz = 0): void {
    this.e.set(rx, ry, rz, 'YXZ');
    this.q.setFromEuler(this.e);
    this.m.compose(this.p.set(x, y, z), this.q, this.s);
    geo.applyMatrix4(this.m);
    this.push(paint, geo);
  }

  /** A box centred on (x, y, z). */
  box(paint: Paint, w: number, h: number, d: number, x: number, y: number, z: number, ry = 0, rx = 0, rz = 0): void {
    this.add(paint, new THREE.BoxGeometry(w, h, d), x, y, z, ry, rx, rz);
  }

  /** A box standing on the ground (or on `base`). */
  block(paint: Paint, w: number, h: number, d: number, x: number, z: number, base = 0, ry = 0): void {
    this.add(paint, new THREE.BoxGeometry(w, h, d), x, base + h / 2, z, ry);
  }

  /** A thin square bar from a to b: wires, strings, braces. */
  beam(paint: Paint, thick: number, ax: number, ay: number, az: number, bx: number, by: number, bz: number): void {
    const dx = bx - ax;
    const dy = by - ay;
    const dz = bz - az;
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-4) return;
    const geo = new THREE.BoxGeometry(thick, len, thick);
    this.q.setFromUnitVectors(UP, this.p.set(dx / len, dy / len, dz / len));
    this.m.compose(this.p.set((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2), this.q, this.s);
    geo.applyMatrix4(this.m);
    this.push(paint, geo);
  }

  /** A flat rectangle lying at height y. w runs along X, d along Z (before ry). */
  slab(paint: Paint, w: number, d: number, x: number, z: number, y = 0, ry = 0): void {
    const g = new THREE.PlaneGeometry(w, d);
    g.rotateX(-Math.PI / 2);
    this.add(paint, g, x, y, z, ry);
  }

  /** A flat rectangle given by its edges. */
  span(paint: Paint, x0: number, x1: number, z0: number, z1: number, y = 0): void {
    if (x1 - x0 < 0.01 || z1 - z0 < 0.01) return;
    this.slab(paint, x1 - x0, z1 - z0, (x0 + x1) / 2, (z0 + z1) / 2, y);
  }

  /** A flat disc lying at height y, stretched by sx / sz, then turned by ry. */
  disc(paint: Paint, r: number, x: number, z: number, y = 0, sx = 1, sz = 1, seg = 20, ry = 0): void {
    const g = new THREE.CircleGeometry(r, seg);
    g.rotateX(-Math.PI / 2);
    g.scale(sx, 1, sz);
    this.add(paint, g, x, y, z, ry);
  }

  /** A flat patch with a ragged edge: worn paint, puddle shores, repairs. `seed` changes the outline. */
  patch(paint: Paint, r: number, x: number, z: number, y: number, sx: number, sz: number, ry: number, seed: number): void {
    const seg = 18;
    const g = new THREE.CircleGeometry(r, seg);
    g.rotateX(-Math.PI / 2);
    const pos = g.attributes.position;
    for (let i = 1; i <= seg + 1; i++) {
      // Whole numbers of waves, so the outline closes on itself.
      const a = ((i - 1) / seg) * Math.PI * 2;
      const k = 0.84 + 0.13 * Math.sin(2 * a + seed * 1.9) + 0.1 * Math.sin(3 * a + seed * 2.7) + 0.08 * Math.sin(7 * a + seed * 4.1);
      pos.setXYZ(i, pos.getX(i) * k, 0, pos.getZ(i) * k);
    }
    g.scale(sx, 1, sz);
    this.add(paint, g, x, y, z, ry);
  }

  /** A flat ring lying at height y. */
  ring(paint: Paint, inner: number, outer: number, x: number, z: number, y = 0, seg = 40): void {
    const g = new THREE.RingGeometry(inner, outer, seg);
    g.rotateX(-Math.PI / 2);
    this.add(paint, g, x, y, z);
  }

  /** An upright cylinder centred on (x, y, z). */
  cyl(paint: Paint, rTop: number, rBottom: number, h: number, x: number, y: number, z: number, seg = 8, rx = 0, rz = 0, ry = 0): void {
    this.add(paint, new THREE.CylinderGeometry(rTop, rBottom, h, seg), x, y, z, ry, rx, rz);
  }

  /** A cone or pyramid (seg = 4) centred on (x, y, z). */
  cone(paint: Paint, r: number, h: number, x: number, y: number, z: number, seg = 6, ry = 0, rx = 0, rz = 0): void {
    this.add(paint, new THREE.ConeGeometry(r, h, seg), x, y, z, ry, rx, rz);
  }

  /** A faceted blob: tree crowns, bushes, bags. */
  blob(paint: Paint, r: number, x: number, y: number, z: number, sy = 1): void {
    const g = new THREE.IcosahedronGeometry(r, 0);
    if (sy !== 1) g.scale(1, sy, 1);
    this.add(paint, g, x, y, z);
  }

  build(cast: boolean, receive: boolean): THREE.Group {
    const group = new THREE.Group();
    for (const [material, list] of this.parts) {
      const flat: THREE.BufferGeometry[] = [];
      for (const g of list) {
        const one = g.index ? g.toNonIndexed() : g;
        if (one !== g) g.dispose();
        one.deleteAttribute('uv');
        flat.push(one);
      }
      const merged = mergeGeometries(flat, false);
      for (const g of flat) g.dispose();
      if (!merged) continue;
      const mesh = new THREE.Mesh(merged, material);
      mesh.castShadow = cast;
      mesh.receiveShadow = receive;
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      group.add(mesh);
    }
    this.parts.clear();
    return group;
  }
}

/**
 * Pools of light on the ground under the lamps: the fall-off is in the vertex colours and
 * the whole lot is one additive mesh. They cost no lighting and work on low quality.
 */
class Pools {
  private readonly pos: number[] = [];
  private readonly col: number[] = [];
  private readonly c = new THREE.Color();

  /** `strength` is the linear light added at the centre (about 0.1 reads as a lit patch). */
  add(x: number, z: number, radius: number, color: number, strength = 0.1, y = 0.02, sx = 1, sz = 1): void {
    const seg = 16;
    const rings = [0, 0.32, 0.66, 1];
    const level = [1, 0.58, 0.18, 0];
    this.c.setHex(color).multiplyScalar(strength);
    const put = (ring: number, a: number): void => {
      const r = rings[ring] * radius;
      this.pos.push(x + Math.sin(a) * r * sx, y, z + Math.cos(a) * r * sz);
      this.col.push(this.c.r * level[ring], this.c.g * level[ring], this.c.b * level[ring]);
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

  build(): THREE.Mesh | null {
    if (this.pos.length === 0) return null;
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    // Not from mat(): nothing in MatOptions describes added light. Owned by the venue group.
    const material = new THREE.MeshBasicMaterial({
      vertexColors: true,
      blending: THREE.AdditiveBlending,
      transparent: true,
      depthWrite: false,
      fog: false,
    });
    const mesh = new THREE.Mesh(geo, material);
    mesh.name = 'light-pools';
    mesh.renderOrder = 1;
    mesh.matrixAutoUpdate = false;
    mesh.updateMatrix();
    this.pos.length = 0;
    this.col.length = 0;
    return mesh;
  }
}

/* ------------------------------------------------------------------ */
/* Shared pieces                                                       */
/* ------------------------------------------------------------------ */

interface Kit {
  /** Flat ground, painted markings and distant scenery: receives shadows, casts none. */
  ground: Batch;
  /** Everything standing near the pitch: casts and receives shadows. */
  props: Batch;
  /** Light sources: no shadows either way. */
  glow: Batch;
  pools: Pools;
  water: WaterRig[];
  /** Evening or night: lamps, signs and windows are on. */
  lit: boolean;
  hl: number;
  hw: number;
  ghw: number;
  gh: number;
  /** Depth of the goal net behind the line. */
  depth: number;
  /** Half width of the gap the boundary leaves for a goal. */
  gap: number;
}

interface Flora {
  bark: Paint;
  leaf: Paint;
  leafDark: Paint;
}

const flora = (): Flora => ({
  bark: lit(PALETTE.trunk, 'bark'),
  leaf: lit(PALETTE.leaf, 'foliage'),
  leafDark: lit(PALETTE.leafDark, 'foliage'),
});

/**
 * Flat layers on a court floor, in metres above it. The gaps are what keeps paint on paint from
 * flickering, so a new layer needs a height of its own, and things on the same height must not
 * overlap. Light pools lie at 0.02, above everything.
 */
const FLOOR = {
  /** Two-tone shapes: a shade away from the floor. */
  shape: 0.002,
  /** A second tone on those, and the asphalt patches. */
  shape2: 0.004,
  /** Lettering. The goal areas and the centre circle share this height, so letters stay clear of them. */
  text: 0.006,
  /** Chips in the floor's own colour: where the paint below has come off. */
  chips: 0.0075,
  /** wornPaint(). */
  worn: 0.009,
  /** courtLines(). */
  line: 0.014,
  /** Chips out of the lines. */
  lineChips: 0.016,
} as const;

/** A surface to paint on. The paint goes with the ground: it lies flat, so it casts no shadow. */
const paintFace = (k: Kit, x: number, y: number, z: number, ry = 0, rx = 0): PaintFace =>
  new PaintFace((paint, geo) => k.ground.add(paint, geo, 0, 0, 0), x, y, z, ry, rx);

/** The floor at height y: u is pitch x, v is away from the camera (-z). */
const floorFace = (k: Kit, y = 0): PaintFace => paintFace(k, 0, y, 0, 0, -Math.PI / 2);

/** The side of a wall that faces the pitch, at the far touchline: u is pitch x, v is height. */
const farFace = (k: Kit, out = 0): PaintFace => paintFace(k, 0, 0, -k.hw + out);

/**
 * The side of an end wall that faces the pitch, `out` metres beyond the goal line. u runs to the
 * right for somebody looking at it from the court, so the far half is u > 0 on the left wall
 * (side -1) and u < 0 on the right one.
 */
const endFace = (k: Kit, side: number, out = 0): PaintFace => paintFace(k, side * (k.hl + out), 0, 0, (-side * Math.PI) / 2);

/**
 * A line of lettering on the strip of ground in front of the near kerb, which is in frame all
 * through a match and never played on, so it can shout. Any further from the touchline and the
 * bottom of the screen cuts it; any nearer and the kerb does. y is just above the ground there.
 */
function nearLine(k: Kit, paint: Paint, text: string, y: number): void {
  floorFace(k, y).text(paint, text, 0.39, 0, -k.hw - 0.82, 0, { tall: 1.15 });
}

/** The biggest capitals, up to `cap`, that fit a line of lettering into `width`. */
const fit = (text: string, cap: number, width: number): number => Math.min(cap, (cap * width) / textWidth(text, cap));

/**
 * Two words on a board behind an end cage, one either side of the post in the middle of it, so
 * the post never stands in a letter. `mid` and `half` give the board; the words share one size.
 */
function words(f: PaintFace, paint: Paint, first: string, second: string, cap: number, mid: number, half: number, v: number, lift: number): void {
  const size = Math.min(fit(first, cap, half - 0.35), fit(second, cap, half - 0.35));
  f.text(paint, first, size, mid - half / 2, v + (cap - size) / 2, lift);
  f.text(paint, second, size, mid + half / 2, v + (cap - size) / 2, lift);
}

/** How many bays the posts of a barBoundary() make along the far side. */
const bays = (k: Kit, postGap: number): number => Math.max(1, Math.round((2 * k.hl) / postGap));

function addWater(k: Kit, opts: WaterOptions, x: number, y: number, z: number): void {
  const rig = createWater(opts);
  rig.root.position.set(x, y, z);
  k.water.push(rig);
}

/** Touchlines, halfway line, centre circle and the two goal areas. Lit paint: shadows fall across them like on the court. */
function courtLines(k: Kit, paint: Paint): void {
  const { ground: g, hl, hw, ghw } = k;
  const w = 0.09;
  const y = 0.014;
  const inset = 0.1;
  g.slab(paint, 2 * hl - 2 * inset, w, 0, -(hw - inset), y);
  g.slab(paint, 2 * hl - 2 * inset, w, 0, hw - inset, y);
  g.slab(paint, w, 2 * hw - 2 * inset, -(hl - inset), 0, y);
  g.slab(paint, w, 2 * hw - 2 * inset, hl - inset, 0, y);
  g.slab(paint, w, 2 * hw - 2 * inset, 0, 0, y);
  const r = Math.min(2.4, hw * 0.32);
  g.ring(paint, r - w / 2, r + w / 2, 0, 0, y);
  g.disc(paint, 0.17, 0, 0, y, 1, 1, 12);
  const boxDepth = Math.min(3.2, hl * 0.24);
  const boxHalf = Math.min(ghw + 1.8, hw - 1);
  for (const s of [-1, 1]) {
    g.slab(paint, w, 2 * boxHalf, s * (hl - boxDepth), 0, y);
    g.slab(paint, boxDepth, w, s * (hl - boxDepth / 2), -boxHalf, y);
    g.slab(paint, boxDepth, w, s * (hl - boxDepth / 2), boxHalf, y);
  }
}

/** Filled goal areas and centre circle, under the lines. */
function courtPaint(k: Kit, area: Paint, circle: Paint | null): void {
  const { ground: g, hl, hw, ghw } = k;
  const boxDepth = Math.min(3.2, hl * 0.24);
  const boxHalf = Math.min(ghw + 1.8, hw - 1);
  for (const s of [-1, 1]) g.slab(area, boxDepth, 2 * boxHalf, s * (hl - boxDepth / 2), 0, 0.006);
  if (circle !== null) g.disc(circle, Math.min(2.4, hw * 0.32), 0, 0, 0.006, 1, 1, 32);
}

/**
 * Patches where feet have worn the court paint thin. Large, ragged and close to the court
 * colour, in the open court between the centre circle and the goal areas: nothing the eye
 * could take for the ball.
 */
function wornPaint(k: Kit, paint: Paint): void {
  const { ground: g, hl, hw } = k;
  const f = hl / 14;
  const spots: number[][] = [
    // x and z as fractions of the half pitch, radius, stretch, turn
    [-0.46, 0.42, 1.0, 1.7, 0.3],
    [0.32, -0.5, 0.8, 1.9, -0.5],
    [0.52, 0.34, 1.1, 1.5, 0.9],
    [-0.58, -0.3, 0.75, 1.8, 0.1],
    [-0.3, -0.62, 0.6, 2.1, -0.2],
    [0.3, 0.64, 0.6, 1.9, 0.15],
  ];
  spots.forEach((s, i) => g.patch(paint, s[2] * f, s[0] * hl, s[1] * hw, 0.009, s[3], 0.66, s[4], i + 1));
}

/** Small chips out of the lines, in the floor's colour: these courts are played on every evening. */
function wornLines(k: Kit, floor: Paint, seed: number): void {
  const f = floorFace(k);
  const { hl, hw } = k;
  for (const s of [-1, 1]) f.chips(floor, -hl + 0.2, hl - 0.2, s * (hw - 0.1) - 0.07, s * (hw - 0.1) + 0.07, 12, 0.16, seed + s, FLOOR.lineChips);
  f.chips(floor, -0.07, 0.07, -hw + 0.3, hw - 0.3, 10, 0.16, seed + 4, FLOOR.lineChips, 1.4);
  for (const s of [-1, 1]) f.chips(floor, s * (hl - 0.1) - 0.07, s * (hl - 0.1) + 0.07, -hw + 0.3, hw - 0.3, 8, 0.16, seed + 6 + s, FLOOR.lineChips, 1.4);
}

/** The near side: a kerb and a thin rail, low enough never to hide the play. */
function nearRail(k: Kit, kerb: Paint, rail: Paint, thick: number): void {
  const { props: p, hl, hw } = k;
  p.block(kerb, 2 * hl + 2 * thick, 0.28, thick, 0, hw + thick / 2);
  const zr = hw + thick / 2;
  const count = Math.max(2, Math.round((2 * hl) / 3.5));
  for (let i = 0; i <= count; i++) {
    const x = -hl + (2 * hl * i) / count;
    p.block(rail, 0.07, 0.8, 0.07, x, zr, 0.28);
  }
  p.box(rail, 2 * hl + 2 * thick, 0.06, 0.06, 0, 1.08, zr);
}

/**
 * A solid low wall on the far side and both ends, with a recess behind each goal.
 * `skirt` paints a band along the foot of the inner faces.
 */
function solidBoundary(k: Kit, height: number, thick: number, wallPaint: Paint, cap: Paint, skirt: Paint | null = null): void {
  const { props: p, hl, hw, gap, depth } = k;
  const t = thick;
  const capH = 0.07;
  const wall = (w: number, d: number, x: number, z: number): void => {
    p.block(wallPaint, w, height, d, x, z);
    p.block(cap, w + 0.06, capH, d + 0.06, x, z, height);
  };
  wall(2 * hl + 2 * t, t, 0, -hw - t / 2);
  const seg = hw - gap;
  if (skirt) p.box(skirt, 2 * hl, 0.2, 0.012, 0, 0.1, -hw + 0.006);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      wall(t, seg, sx * (hl + t / 2), sz * (gap + seg / 2));
      if (skirt) p.box(skirt, 0.012, 0.2, seg, sx * (hl - 0.006), 0.1, sz * (gap + seg / 2));
    }
    // The recess: a back wall and a far-side wall. The camera side stays open so the net shows.
    const reach = depth + 0.3;
    wall(t, 2 * gap + t, sx * (hl + reach + t / 2), -t / 2);
    wall(reach, t, sx * (hl + reach / 2), -(gap + t / 2));
  }
}

/** Posts, rails and thin bars: wire cages and fences. */
function barBoundary(
  k: Kit,
  o: { height: number; post: number; postGap: number; posts: Paint; rails: number[]; railPaint: Paint; barGap: number; bars: Paint },
): void {
  const { props: p, hl, hw, gap, depth, gh } = k;
  const H = o.height;

  const run = (x0: number, z0: number, x1: number, z1: number, base = 0): void => {
    const len = Math.hypot(x1 - x0, z1 - z0);
    if (len < 0.05) return;
    const alongX = Math.abs(x1 - x0) > Math.abs(z1 - z0);
    const cx = (x0 + x1) / 2;
    const cz = (z0 + z1) / 2;
    const posts = Math.max(1, Math.round(len / o.postGap));
    if (base === 0) {
      for (let i = 0; i <= posts; i++) {
        const f = i / posts;
        p.block(o.posts, o.post, H, o.post, x0 + (x1 - x0) * f, z0 + (z1 - z0) * f);
      }
    }
    for (const h of o.rails) {
      if (h < base) continue;
      p.box(o.railPaint, alongX ? len : 0.05, 0.05, alongX ? 0.05 : len, cx, h, cz);
    }
    if (o.barGap > 0) {
      const bars = Math.max(1, Math.round(len / o.barGap));
      for (let i = 1; i < bars; i++) {
        const f = i / bars;
        p.block(o.bars, 0.025, H - base, 0.025, x0 + (x1 - x0) * f, z0 + (z1 - z0) * f, base);
      }
    }
  };

  run(-hl, -hw, hl, -hw);
  for (const sx of [-1, 1]) {
    const x = sx * hl;
    run(x, -hw, x, -gap);
    run(x, gap, x, hw);
    // Above the goal mouth, and round the back of the net.
    run(x, -gap, x, gap, gh + 0.12);
    const back = sx * (hl + depth + 0.3);
    run(back, -gap, back, gap);
    run(x, -gap, back, -gap);
  }
}

function tree(b: Batch, f: Flora, x: number, z: number, h: number, swap = false): void {
  const a = swap ? f.leafDark : f.leaf;
  const c = swap ? f.leaf : f.leafDark;
  b.cyl(f.bark, 0.16, 0.24, h * 0.5, x, h * 0.25, z, 6);
  b.blob(a, h * 0.34, x, h * 0.62, z, 0.9);
  b.blob(c, h * 0.26, x + h * 0.16, h * 0.82, z - h * 0.08, 0.9);
  b.blob(a, h * 0.22, x - h * 0.18, h * 0.8, z + h * 0.1, 0.9);
}

function palm(b: Batch, f: Flora, x: number, z: number, h: number, lean: number): void {
  const topX = x + Math.sin(lean) * h;
  const topY = Math.cos(lean) * h;
  b.cyl(f.bark, 0.13, 0.2, h, (x + topX) / 2, topY / 2, z, 6, 0, -lean);
  const frond = 2.3;
  const droop = 1.95;
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + 0.3;
    const ax = Math.sin(a) * Math.sin(droop);
    const ay = Math.cos(droop);
    const az = Math.cos(a) * Math.sin(droop);
    b.cone(i % 2 ? f.leaf : f.leafDark, 0.34, frond, topX + (ax * frond) / 2, topY + (ay * frond) / 2 + 0.15, z + (az * frond) / 2, 4, a, droop);
  }
  // Coconuts.
  b.blob(f.bark, 0.2, topX, topY - 0.15, z);
}

/**
 * A tall street lamp with its head on an arm. Too tall for the match camera: it belongs to
 * the opening sweep, and during play it is the pool of light at its foot that shows. `floor`
 * is the height that pool lies at: just above whatever the lamp stands on.
 */
function lamp(k: Kit, x: number, z: number, h: number, pole: Paint, head: Paint, color: number, arm = 1, floor = 0.02): void {
  k.props.cyl(pole, 0.06, 0.09, h, x, h / 2, z, 6);
  k.props.box(pole, 0.9, 0.07, 0.07, x + arm * 0.4, h, z);
  k.props.box(pole, 0.58, 0.07, 0.32, x + arm * 0.75, h - 0.03, z);
  k.glow.box(head, 0.5, 0.1, 0.26, x + arm * 0.75, h - 0.11, z);
  if (k.lit) k.pools.add(x + arm * 0.75, z, h * 0.85, color, 0.1, floor);
}

/** A short lantern on a post: low enough to glow inside the match camera's frame. */
function lantern(k: Kit, x: number, z: number, h: number, pole: Paint, head: Paint, color: number): void {
  k.props.cyl(pole, 0.05, 0.07, h, x, h / 2, z, 6);
  k.glow.cyl(head, 0.13, 0.1, 0.24, x, h + 0.12, z, 8);
  k.props.cyl(pole, 0.2, 0.17, 0.05, x, h + 0.27, z, 8);
  if (k.lit) k.pools.add(x, z, 3.0, color, 0.1);
}

/** A floodlight mast behind a goal: two heads tilted down at the court. `aim` is +1 or -1 along X. */
function floodMast(k: Kit, x: number, z: number, h: number, aim: number, pole: Paint, head: Paint, color: number): void {
  const p = k.props;
  p.cyl(pole, 0.07, 0.1, h, x, h / 2, z, 6);
  p.box(pole, 0.08, 0.08, 1.3, x, h, z);
  for (const dz of [-0.42, 0.42]) {
    p.box(pole, 0.14, 0.34, 0.46, x + aim * 0.03, h - 0.24, z + dz, 0, 0, -aim * 0.35);
    k.glow.box(head, 0.04, 0.26, 0.38, x + aim * 0.11, h - 0.27, z + dz, 0, 0, -aim * 0.35);
  }
  if (k.lit) k.pools.add(x + aim * 2.6, z, 3.6, color, 0.07);
}

/** A sagging wire with small bulbs hanging from it. */
function bulbString(k: Kit, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, count: number, sag: number, wire: Paint, bulb: Paint): void {
  let px = x0;
  let py = y0;
  let pz = z0;
  for (let i = 1; i <= count + 1; i++) {
    const t = i / (count + 1);
    const x = x0 + (x1 - x0) * t;
    const y = y0 + (y1 - y0) * t - sag * 4 * t * (1 - t);
    const z = z0 + (z1 - z0) * t;
    k.props.beam(wire, 0.014, px, py, pz, x, y, z);
    if (i <= count) {
      const g = new THREE.OctahedronGeometry(0.06, 0);
      g.scale(1, 1.25, 1);
      k.glow.add(bulb, g, x, y - 0.08, z);
    }
    px = x;
    py = y;
    pz = z;
  }
}

/** A string of pennants. Run it along X so the flags face the camera. */
function bunting(b: Batch, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, count: number, sag: number, wire: Paint, flags: Paint[]): void {
  const ry = Math.atan2(-(z1 - z0), x1 - x0);
  let px = x0;
  let py = y0;
  let pz = z0;
  for (let i = 1; i <= count + 1; i++) {
    const t = i / (count + 1);
    const x = x0 + (x1 - x0) * t;
    const y = y0 + (y1 - y0) * t - sag * 4 * t * (1 - t);
    const z = z0 + (z1 - z0) * t;
    b.beam(wire, 0.014, px, py, pz, x, y, z);
    if (i <= count) {
      // A flattened pyramid, point down: a pennant with a little thickness, seen from both sides.
      const g = new THREE.ConeGeometry(0.15, 0.3, 4);
      g.rotateX(Math.PI);
      g.scale(1, 1, 0.1);
      b.add(flags[i % flags.length], g, x, y - 0.16, z, ry);
    }
    px = x;
    py = y;
    pz = z;
  }
}

function bench(b: Batch, x: number, z: number, ry: number, seat: Paint, leg: Paint): void {
  const c = Math.cos(ry);
  const s = Math.sin(ry);
  b.box(seat, 1.8, 0.08, 0.45, x, 0.46, z, ry);
  b.box(seat, 1.8, 0.45, 0.07, x - s * 0.2, 0.78, z - c * 0.2, ry);
  for (const side of [-0.75, 0.75]) b.block(leg, 0.07, 0.46, 0.4, x + c * side, z - s * side, 0, ry);
}

/** What players leave at the side: a kit bag and two water bottles. */
function kitPile(b: Batch, x: number, z: number, bag: Paint, bottle: Paint, base = 0): void {
  b.blob(bag, 0.28, x, base + 0.17, z, 0.62);
  b.cyl(bottle, 0.04, 0.05, 0.24, x + 0.42, base + 0.12, z + 0.1, 6);
  b.cyl(bottle, 0.04, 0.05, 0.24, x + 0.5, base + 0.12, z - 0.14, 6);
}

/** A hand-turned scoreboard on two posts, facing `ry`. */
function scoreboard(k: Kit, x: number, z: number, ry: number, post: Paint, board: Paint, card: Paint, digit: Paint, score: string): void {
  const b = k.props;
  const c = Math.cos(ry);
  const s = Math.sin(ry);
  for (const side of [-1.1, 1.1]) b.block(post, 0.12, 2.4, 0.12, x + c * side, z - s * side, 0, ry);
  b.box(board, 2.8, 1.5, 0.12, x, 2.5, z, ry);
  for (const side of [-0.62, 0.62]) b.box(card, 0.7, 0.9, 0.05, x + c * side + s * 0.08, 2.5, z - s * side + c * 0.08, ry);
  b.box(card, 0.16, 0.08, 0.05, x + s * 0.08, 2.5, z + c * 0.08, ry);
  const f = paintFace(k, x + s * 0.11, 2.5, z + c * 0.11, ry);
  f.text(digit, score[0], 0.66, -0.62, -0.33, 0);
  f.text(digit, score[1], 0.66, 0.62, -0.33, 0);
}

/** A tall net on poles behind a goal, for courts whose walls are low. */
function backstop(k: Kit, paint: Paint, height: number, halfWidth: number): void {
  const { props: p, hl, depth } = k;
  for (const sx of [-1, 1]) {
    const x = sx * (hl + depth + 0.75);
    for (let i = 0; i <= 4; i++) {
      const z = -halfWidth + (2 * halfWidth * i) / 4;
      p.cyl(paint, 0.05, 0.05, height, x, height / 2, z, 5);
    }
    for (const h of [1.2, 2.1, height]) p.box(paint, 0.04, 0.04, 2 * halfWidth, x, h, 0);
  }
}

/**
 * A building seen from above or far away: a block with a roof slab and window bands toward
 * the camera. With `light`, some of the windows are lit.
 */
function tower(k: Kit, x: number, z: number, w: number, d: number, top: number, bottom: number, wall: Paint, roof: Paint, pane: Paint, light: Paint | null, seed: number): void {
  const b = k.ground;
  const h = top - bottom;
  b.box(wall, w, h, d, x, bottom + h / 2, z);
  b.box(roof, w + 0.5, 0.5, d + 0.5, x, top + 0.25, z);
  b.box(roof, w * 0.28, 1.6, d * 0.3, x - w * 0.2, top + 1.3, z - d * 0.15);
  const rows = Math.min(6, Math.floor(h / 4));
  const face = z + d / 2;
  for (let i = 1; i <= rows; i++) {
    const y = top - i * 3.4;
    b.box(pane, w * 0.86, 0.9, 0.08, x, y, face + 0.03);
    if (!light) continue;
    for (let j = 0; j < 5; j++) {
      if ((seed * 7 + i * 3 + j * 5) % 7 > 2) continue;
      k.glow.box(light, w * 0.11, 0.62, 0.05, x + (j - 2) * w * 0.17, y, face + 0.09);
    }
  }
}

/* ------------------------------------------------------------------ */
/* Venues                                                              */
/* ------------------------------------------------------------------ */

/**
 * Gelanggang Taman is the home court, and it is laid out like a songket: pucuk rebung along the
 * hem, a wau bulan with the centre circle for its moon, the court's name along the near side.
 * The far wall carries the name again and the nicknames of the crew who grew up here.
 */
function kampungPaint(k: Kit, c: { floor: Paint; deep: Paint; tone: Paint; red: Paint; cream: Paint; gold: Paint; mend: Paint }): void {
  const { hl, hw, gap, depth } = k;
  const s = hl / 14;
  const big = hl > 11;
  const floor = floorFace(k);
  const r = Math.min(2.4, hw * 0.32);

  floor.wau(c.tone, c.floor, 0, 0, r, FLOOR.shape);
  floor.pucukRebung(c.tone, c.deep, -hl, hl, hw, -hw * 0.24, big ? 14 : 10, FLOOR.shape);
  const name = 'GELANGGANG TAMAN';
  const cap = fit(name, 9, 2 * hl * 0.84);
  floor.text(c.deep, name, cap, 0, -hw * 0.9, FLOOR.text, { tall: 1.3 });
  floor.chips(c.floor, -hl * 0.84, hl * 0.84, -hw * 0.9, -hw * 0.9 + cap * 1.3, big ? 90 : 60, 0.3, 3, FLOOR.chips);
  floor.chips(c.floor, -hl + 0.3, hl - 0.3, hw * 0.78, hw - 0.3, 18, 0.34, 5, FLOOR.chips);

  // The far wall. The skirt is 0.2 high and the cap sits at 1.0.
  const wall = farFace(k);
  const mid = 4.3 * s;
  wall.slant(c.red, -mid, mid - 0.2, 0.2, 1.0, 0.2, 0.004);
  wall.text(c.cream, name, fit(name, 0.56, 2 * mid - 1.1), 0, 0.32, 0.008);
  for (const e of [-1, 1]) {
    const x0 = e < 0 ? -hl : hl - 4.2 * s;
    wall.rect(c.deep, x0, x0 + 4.2 * s, 0.2, 1.0, 0.004);
    wall.pucukRebung(c.gold, c.red, x0, x0 + 4.2 * s, 0.2, 0.66, 6, 0.008, 0.004);
  }
  wall.slant(c.deep, -mid - 0.5, -mid - 0.2, 0.2, 1.0, 0.2, 0.004);
  wall.slant(c.deep, mid + 0.02, mid + 0.32, 0.2, 1.0, 0.2, 0.004);
  wall.text(c.deep, 'KILAT', 0.5, -7.25 * s, 0.32, 0.004, { lean: 0.2, turn: 0.04 });
  wall.text(c.deep, 'TEMBOK', 0.44, 7.0 * s, 0.34, 0.004, { turn: -0.03 });
  wall.poster(c.cream, c.deep, c.red, -9.2 * s, 0.58, 0.5, 0.68, 0.06, 'VS', 0.012);
  wall.poster(c.cream, c.deep, c.gold, 9.25 * s, 0.56, 0.5, 0.66, -0.07, 'VS', 0.012);
  wall.drips(c.red, -mid + 0.2, mid - 0.2, 0.2, 0.16, 0.02, 12, 4, 0.016);
  wall.chips(c.red, -mid + 0.3, mid - 0.3, 0.24, 0.94, 16, 0.1, 9, 0.012);
  for (const e of [-1, 1]) wall.chips(c.cream, e * hl * 0.84 - 1.9 * s, e * hl * 0.84 + 1.9 * s, 0.24, 0.96, 10, 0.1, 10 + e, 0.02);

  // The end walls: the other two nicknames on the far halves, and the songket hem on the near ones.
  for (const side of [-1, 1]) {
    const end = endFace(k, side);
    const far = -side;
    const a = far * gap;
    const b = far * hw;
    end.rect(c.deep, Math.min(a, b), Math.max(a, b), 0.2, 1.0, 0.004);
    const word = side < 0 ? 'MERIAM' : 'MAESTRO';
    end.text(c.gold, word, fit(word, 0.58, (hw - gap) * 0.8), (a + b) / 2, 0.32, 0.008);
    end.pucukRebung(c.red, null, Math.min(-a, -b), Math.max(-a, -b), 0.2, 0.62, 7, 0.004);
    // Behind the net: dark, so the goal frame and a ball in the net stand out.
    endFace(k, side, depth + 0.3).rect(c.deep, -gap, gap, 0, 1.0, 0.004);
  }

  // The apron, at full strength because nobody plays there: the house rule on the near side (home
  // before Maghrib), and the way to the motorbike parking behind the left goal.
  const apron = floorFace(k, -0.035);
  nearLine(k, c.red, 'BALIK SEBELUM MAGHRIB', -0.031);
  apron.text(c.gold, 'MOTOR', 0.9, -hl - 2.9, hw * 0.52, 0.004, { tall: 1.4 });
  apron.arrow(c.gold, -hl - 1.3, hw * 0.44, 3.2, 0.3, Math.PI, 0.004);
  // Where the concrete has been patched: under the lettering, over the slab.
  const mend = (r0: number, x: number, z: number, sx: number, ry: number, seed: number): void => k.ground.patch(c.mend, r0, x, z, -0.033, sx, 0.7, ry, seed);
  mend(1.0, -hl * 0.72, hw + 1.1, 1.9, 0.2, 2);
  mend(0.7, hl * 0.62, hw + 0.9, 2.4, -0.1, 5);
  mend(1.1, hl + 2.6, -hw * 0.55, 1.2, 0.8, 3);
  mend(0.8, -hl - 3.4, hw * 0.3, 1.5, 0.4, 6);
  mend(0.9, hl * 0.5, -hw - 1.9, 1.8, 0.1, 8);
}

/** Gelanggang Taman: painted concrete, low walls, a monsoon drain, kampung houses and coconut palms. */
function kampungCourt(k: Kit): number {
  const { ground: g, props: p, glow, hl, hw } = k;
  const grass = lit(PALETTE.grass, 'grass');
  const concrete = lit(PALETTE.concrete, 'concrete');
  const concreteDark = lit(PALETTE.concreteDark, 'concrete');
  const blue = lit(PALETTE.courtBlue, 'paint');
  const red = lit(PALETTE.courtRed, 'paint');
  const line = lit(PALETTE.roadLine, 'paint');
  const wall = lit(PALETTE.wall, 'plaster');
  const metal = lit(PALETTE.metal, 'metal');
  const wood = lit(PALETTE.wood, 'wood');
  const timber = lit(PALETTE.wallWarm, 'wood');
  const tile = lit(PALETTE.roofRed, 'tile');
  const zinc = lit(PALETTE.roofZinc, 'zinc');
  const glass = lit(PALETTE.ink, 'glass');
  const rubber = lit(PALETTE.black, 'rubber');
  const brick = lit(0xa8563c, 'brick');
  const bottle = lit(PALETTE.langit, 'plastic');
  const flagRed = lit(PALETTE.sambal, 'fabric');
  const flagGold = lit(PALETTE.kunyit, 'fabric');
  const f = flora();
  const light = lightMat(LIGHT.warm, k.lit);

  // The monsoon drain behind the court: a real channel with water in it, so the ground is
  // laid in strips either side of it. The water draws its own bed: only the walls are built.
  const zd = -hw - 3.2;
  const dw = 0.4;
  const dl = hl + 13;
  g.span(grass, -75, 75, -73, zd - dw, -0.07);
  g.span(grass, -75, 75, zd + dw, 37, -0.07);
  g.span(grass, -75, -dl, zd - dw, zd + dw, -0.07);
  g.span(grass, dl, 75, zd - dw, zd + dw, -0.07);
  g.span(concrete, -hl - 6, hl + 6, -hw - 7, zd - dw, -0.035);
  g.span(concrete, -hl - 6, hl + 6, zd + dw, hw + 4, -0.035);
  for (const s of [-1, 1]) {
    g.box(concreteDark, 2 * dl, 0.5, 0.1, 0, -0.28, zd + s * (dw + 0.05));
    g.box(concreteDark, 0.25, 0.55, 2 * dw + 0.2, s * dl, -0.27, zd);
  }
  addWater(k, { width: 2 * dl, depth: 2 * dw, level: -0.17, bedDepth: 0.3, color: 0x6f9a8c, deepColor: 0x2f4f49, flowX: 0.3, flowZ: 0, reflect: false, caustics: true }, 0, 0, zd);
  // Slab bridges over it, where people cross.
  for (const x of [-9, 0.4, 8]) g.box(concrete, 1.8, 0.07, 2 * dw + 0.36, x, 0, zd);

  g.slab(blue, 2 * hl, 2 * hw, 0, 0, 0);
  // The centre circle stays in the floor's own hue, a shade darker: a red kit kicks off here.
  const deep = lit(0x2f62a6, 'paint');
  courtPaint(k, red, deep);
  wornPaint(k, lit(0x4b80bf, 'paint'));
  courtLines(k, line);
  wornLines(k, blue, 11);
  kampungPaint(k, { floor: blue, deep, tone: lit(0x346cb5, 'paint'), red, cream: line, gold: lit(PALETTE.kunyit, 'paint'), mend: concreteDark });

  // Chalked hopscotch behind the right-hand goal: it is a neighbourhood court first.
  const hx = hl + 2.5;
  const cell = 0.55;
  for (let i = 0; i < 6; i++) {
    const double = i === 2 || i === 4;
    for (const dz of double ? [-cell / 2, cell / 2] : [0]) {
      const cx = hx + i * cell + cell / 2;
      const cz = 2.9 + dz;
      g.slab(line, cell, 0.045, cx, cz - cell / 2, -0.028);
      g.slab(line, cell, 0.045, cx, cz + cell / 2, -0.028);
      g.slab(line, 0.045, cell, cx - cell / 2, cz, -0.028);
      g.slab(line, 0.045, cell, cx + cell / 2, cz, -0.028);
    }
  }

  solidBoundary(k, 1.0, 0.28, wall, red, red);
  nearRail(k, wall, metal, 0.28);
  backstop(k, metal, 3.2, Math.min(hw - 0.5, 4));

  // Two kampung houses on stilts behind the drain.
  const house = (x: number, z: number, walls: Paint, roof: Paint, left: Paint, right: Paint): void => {
    for (const dx of [-2.4, 2.4]) for (const dz of [-1.7, 1.7]) p.block(wood, 0.25, 1.0, 0.25, x + dx, z + dz);
    p.block(walls, 6, 2.6, 4.4, x, z, 1.0);
    p.cone(roof, 4.7, 2.0, x, 4.6, z, 4, Math.PI / 4);
    (left === light ? glow : p).box(left, 0.9, 1.0, 0.08, x - 1.5, 2.5, z + 2.22);
    (right === light ? glow : p).box(right, 0.9, 1.0, 0.08, x + 1.5, 2.5, z + 2.22);
    p.box(wood, 0.9, 1.7, 0.08, x, 1.9, z + 2.22);
    for (let i = 0; i < 4; i++) p.box(wood, 1.0, 0.12, 0.3, x, 0.2 + i * 0.25, z + 3.3 - i * 0.28);
  };
  house(-8.5, -hw - 8.8, timber, tile, k.lit ? light : glass, k.lit ? light : glass);
  house(7.5, -hw - 9.7, wall, zinc, k.lit ? light : glass, glass);

  // A wakaf (open hut) with a bench, where the uncles watch. Somebody left a bag and bottles.
  const wx = 0.4;
  const wz = -hw - 5.4;
  for (const dx of [-1.3, 1.3]) for (const dz of [-1, 1]) p.block(wood, 0.14, 2.2, 0.14, wx + dx, wz + dz);
  p.cone(tile, 2.5, 1.0, wx, 2.7, wz, 4, Math.PI / 4);
  bench(p, wx, wz, 0, wood, metal);
  kitPile(p, wx - 0.45, wz + 0.02, flagRed, bottle, 0.5);
  bulbString(k, wx - 1.6, 2.12, wz + 1.25, wx + 1.6, 2.12, wz + 1.25, 6, 0.14, metal, light);
  if (k.lit) k.pools.add(wx, wz + 1.6, 2.6, LIGHT.warm, 0.1);

  palm(p, f, -15.5, -hw - 6.2, 7.5, 0.16);
  palm(p, f, -3.2, -hw - 11.5, 8.5, -0.1);
  palm(p, f, 13.5, -hw - 6.4, 7, -0.18);
  palm(p, f, hl + 7.6, -2, 8, 0.12);
  palm(p, f, -hl - 7.5, 3, 7.5, -0.14);
  tree(p, f, 16.5, -hw - 11, 5.5);
  tree(p, f, -17, -hw - 12, 6);

  // Tyre planters along the far wall: the plants show over the top of it.
  for (let i = 0; i < 7; i++) {
    const x = -hl + 2.5 + i * ((2 * hl - 5) / 6);
    p.cyl(rubber, 0.38, 0.38, 0.3, x, 0.15, -hw - 0.95, 8);
    p.blob(i % 2 ? f.leaf : f.leafDark, 0.42, x, 0.78, -hw - 0.95, 1.5);
  }

  // Light: two street lamps for the opening shot, two lanterns low enough to stay in frame.
  const lz = -hw - 1.5;
  lamp(k, -hl - 1.2, lz, 5.5, metal, light, LIGHT.warm);
  lamp(k, hl + 0.4, lz, 5.5, metal, light, LIGHT.warm, -1);
  lantern(k, -hl * 0.45, lz, 1.6, metal, light, LIGHT.warm);
  lantern(k, hl * 0.45, lz, 1.6, metal, light, LIGHT.warm);
  // Tournament bunting from post to post above the far wall.
  const flags = [flagRed, flagGold];
  const stops = [-hl - 1.2, -hl * 0.45, hl * 0.45, hl + 0.4];
  p.cyl(wood, 0.04, 0.05, 2.3, 0, 1.15, lz, 5);
  bunting(p, stops[0], 2.25, lz, stops[1], 2.18, lz, 7, 0.16, metal, flags);
  bunting(p, stops[1], 2.18, lz, 0, 2.28, lz, 6, 0.14, metal, flags);
  bunting(p, 0, 2.28, lz, stops[2], 2.18, lz, 6, 0.14, metal, flags);
  bunting(p, stops[2], 2.18, lz, stops[3], 2.25, lz, 7, 0.16, metal, flags);
  p.cyl(metal, 0.03, 0.03, 0.62, -hl * 0.45, 1.98, lz, 4);
  p.cyl(metal, 0.03, 0.03, 0.62, hl * 0.45, 1.98, lz, 4);

  // Behind the left goal: the scoreboard. Behind the right goal: a bench with somebody's kit.
  scoreboard(k, -hl - 4.1, -hw + 2.6, 0.75, metal, lit(PALETTE.ink, 'wood'), line, deep, '54');
  bench(p, hl + 4.4, -2.6, -Math.PI / 2, wood, metal);
  kitPile(p, hl + 4.3, -1.2, flagGold, bottle, -0.035);

  // The neighbour's wall and gate.
  const nx = hl + 6.7;
  p.block(brick, 0.22, 1.77, hw + 1.6, nx, -(hw + 2.4) / 2 - 0.4, -0.07);
  p.block(brick, 0.22, 1.77, hw, nx, hw / 2 + 2.6, -0.07);
  p.block(zinc, 0.08, 1.5, 2.0, nx, 1.6);
  return PALETTE.white;
}

/**
 * Flat Seri Bayu: the court wears the block's own paint. Flats like these carry their letter
 * and number down the side in characters a storey high, with a stripe running past, and here
 * the same thing lies on the floor: C, and fifteen floors up. Budak Flat have boarded up the
 * foot of the cage and signed it.
 */
function rooftopPaint(k: Kit, c: { floor: Paint; deep: Paint; tone: Paint; red: Paint; gold: Paint; cream: Paint; board: Paint }): void {
  const { hl, hw, gap } = k;
  const s = hl / 13;
  const big = hl > 10;
  const floor = floorFace(k);
  const edge = hw - 0.06;

  // One half of the floor is a shade darker, split on a slant through the kick-off spot, and the
  // characters change places with it: C in the dark tone, 15 in the light one.
  const lean = hw * 0.9;
  floor.poly(c.tone, [-lean / 2, -edge, hl - 0.06, -edge, hl - 0.06, edge, lean / 2, edge], FLOOR.shape);
  floor.slant(c.tone, -lean / 2 - 0.9 * s, -lean / 2 - 0.5 * s, -edge, edge, lean, FLOOR.shape);
  floor.slant(c.floor, -lean / 2 + 0.5 * s, -lean / 2 + 0.9 * s, -edge, edge, lean, FLOOR.shape2);
  const cap = fit('15', hw * 0.94, hl * 0.53);
  const tall = 1.4;
  const foot = (-cap * tall) / 2;
  const at = hl * 0.48;
  floor.text(c.tone, 'C', cap, -at, foot, FLOOR.text, { tall });
  floor.text(c.floor, '15', cap, at, foot, FLOOR.text, { tall });
  for (const e of [-1, 1]) floor.chips(e < 0 ? c.floor : c.tone, e * at - 2.9 * s, e * at + 2.9 * s, foot, -foot, big ? 44 : 30, 0.3, 7 + e, FLOOR.chips);

  // Boards wired to the outside of the cage along its foot, one to a bay so that no post stands
  // in a word. Two bays stay open, and a small court leaves out the boards at the corners.
  const wall = farFace(k, -0.07);
  const H = 0.95;
  const n = bays(k, 2.6);
  const bay = (2 * hl) / n;
  const centre = n % 2 ? ['BLOK C'] : ['BLOK', 'C'];
  const row: (string | null)[] = ['BUDAK', 'FLAT', null, ...centre, null, 'SERI', 'BAYU'];
  if (n > row.length) {
    row.unshift('C15');
    row.push('VS');
  }
  row.forEach((word, i) => {
    if (word === null) return;
    const u0 = -hl + bay * i;
    const u = u0 + bay / 2;
    const right = i > n / 2 + 1;
    const dark = word === 'C15' || (right && word !== 'VS');
    wall.rect(dark ? c.red : c.board, u0 + 0.03, u0 + bay - 0.03, 0.04, H, 0);
    if (word === 'VS') {
      wall.poster(c.cream, c.deep, c.red, u - 0.5, 0.52, 0.56, 0.76, 0.05, 'VS', 0.008);
      wall.poster(c.cream, c.deep, c.gold, u + 0.45, 0.5, 0.56, 0.76, -0.08, 'VS', 0.008);
      return;
    }
    const blok = centre.includes(word);
    const size = fit(word, 0.64, bay - 0.45);
    wall.text(dark ? c.cream : blok ? c.red : c.deep, word, size, u, 0.5 - size / 2, 0.008);
    if (blok) wall.drips(c.red, u - textWidth(word, size) / 2 + 0.1, u + textWidth(word, size) / 2 - 0.1, 0.52 - size / 2, 0.14, 0.05, 4, 8 + i, 0.008);
    wall.chips(dark ? c.red : c.board, u0 + 0.2, u0 + bay - 0.2, 0.1, 0.9, 5, 0.1, 15 + i, 0.012);
  });

  // The ends: a board on each half of the cage. The lift is broken, so take the stairs.
  for (const side of [-1, 1]) {
    const end = endFace(k, side, 0.07);
    const far = -side;
    const mid = (far * (gap + hw)) / 2;
    const half = (hw - gap) / 2 - 0.15;
    end.rect(side < 0 ? c.board : c.red, mid - half, mid + half, 0.04, H, 0);
    if (side < 0) words(end, c.red, 'LIF', 'ROSAK', 0.62, mid, half, 0.2, 0.008);
    else words(end, c.cream, 'NAIK', 'TANGGA', 0.62, mid, half, 0.2, 0.008);
    end.rect(side < 0 ? c.red : c.board, -mid - half, -mid + half, 0.04, H, 0);
  }

  // On the slab: if the ball goes over, you go down for it. Hazard paint behind each goal.
  nearLine(k, c.gold, 'BOLA JATUH? TURUN SENDIRI!', -0.027);
  const roof = floorFace(k, -0.027);
  for (const e of [-1, 1]) roof.hazard(c.gold, e * (hl + 2.1) - 0.45, e * (hl + 2.1) + 0.45, gap + 0.4, hw * 0.94, 0.3, 0);
}

/** Flat Seri Bayu rooftop: a wire cage on a roof slab, water tanks, and the town's rooftops below. */
function rooftopCage(k: Kit): number {
  const { ground: g, props: p, glow, hl, hw, gap, depth } = k;
  const slab = lit(PALETTE.concreteDark, 'concrete');
  // A dull, darkish teal: every kit colour, red and sky blue included, stands out on it in
  // day and evening light. The goal areas keep the red of the other courts, weathered.
  const floor = lit(0x3a6f70, 'paint');
  const area = lit(0xa84c3e, 'paint');
  const line = lit(PALETTE.cream, 'paint');
  const tar = lit(PALETTE.asphalt, 'asphalt');
  const plaster = lit(PALETTE.wall, 'plaster');
  const warmWall = lit(PALETTE.wallWarm, 'plaster');
  const concrete = lit(PALETTE.concrete, 'concrete');
  const tile = lit(PALETTE.roofRed, 'tile');
  const zinc = lit(PALETTE.roofZinc, 'zinc');
  const glass = lit(PALETTE.ink, 'glass');
  const steel = lit(PALETTE.metal, 'metal');
  const wire = lit(PALETTE.roofZinc, 'metal');
  const poly = lit(PALETTE.langit, 'plastic');
  const black = lit(PALETTE.ink, 'plastic');
  const white = lit(PALETTE.white, 'metal');
  const clothRed = lit(PALETTE.sambal, 'fabric');
  const clothGold = lit(PALETTE.kunyit, 'fabric');
  const clothWhite = lit(PALETTE.white, 'fabric');
  const clothCream = lit(PALETTE.cream, 'fabric');
  const leaf = lit(PALETTE.leaf, 'foliage');
  const stool = lit(PALETTE.sambal, 'plastic');
  const light = lightMat(LIGHT.warm, k.lit);

  const roofW = 2 * hl + 15;
  const roofD = 2 * hw + 14;
  const roofZ = -2;
  g.slab(slab, roofW, roofD, 0, roofZ, -0.035);
  g.slab(floor, 2 * hl, 2 * hw, 0, 0, 0);
  const deep = lit(0x2c5759, 'paint');
  courtPaint(k, area, deep);
  wornPaint(k, lit(0x4b7a79, 'paint'));
  courtLines(k, line);
  wornLines(k, floor, 21);
  rooftopPaint(k, { floor, deep, tone: lit(0x305f61, 'paint'), red: lit(PALETTE.sambal, 'paint'), gold: lit(PALETTE.kunyit, 'paint'), cream: line, board: warmWall });
  // Bitumen sealed over the leaks, and the expansion joints in the slab.
  for (let i = -3; i <= 3; i++) g.slab(tar, 0.08, roofD, i * 6.2 + 3.1, roofZ, -0.03);
  g.patch(tar, 0.8, -hl * 0.78, hw + 1.0, -0.032, 2.2, 0.6, 0.1, 3);
  g.patch(tar, 0.7, hl * 0.72, hw + 0.9, -0.032, 1.8, 0.7, -0.2, 6);
  g.patch(tar, 0.9, -hl - 2.9, -1.2, -0.032, 0.8, 1.6, 0.2, 4);
  g.patch(tar, 0.8, hl + 3.0, 2.9, -0.032, 0.9, 1.4, -0.3, 7);

  // The block itself, and the street far below.
  g.box(plaster, roofW, 44, roofD, 0, -22.08, roofZ);
  g.slab(tar, 420, 320, 0, -70, -44);

  // Parapet round the roof edge.
  const px = roofW / 2;
  const pzFar = roofZ - roofD / 2;
  const pzNear = roofZ + roofD / 2;
  g.box(plaster, roofW, 0.9, 0.3, 0, 0.45, pzFar + 0.15);
  g.box(plaster, roofW, 0.9, 0.3, 0, 0.45, pzNear - 0.15);
  g.box(plaster, 0.3, 0.9, roofD, -px + 0.15, 0.45, roofZ);
  g.box(plaster, 0.3, 0.9, roofD, px - 0.15, 0.45, roofZ);

  barBoundary(k, { height: 3.0, post: 0.09, postGap: 2.6, posts: steel, rails: [0.03, 1.0, 2.0, 3.0], railPaint: steel, barGap: 0.65, bars: wire });
  nearRail(k, concrete, steel, 0.2);

  // Water tanks on stands.
  const tank = (x: number, z: number, body: Paint, r: number): void => {
    for (const dx of [-0.7, 0.7]) for (const dz of [-0.7, 0.7]) p.block(steel, 0.1, 1.0, 0.1, x + dx * r, z + dz * r);
    p.box(steel, 2 * r, 0.1, 2 * r, x, 1.05, z);
    p.cyl(body, r, r, 1.9, x, 2.05, z, 12);
    p.cone(body, r, 0.35, x, 3.17, z, 12);
    p.cyl(black, 0.22, 0.22, 0.1, x, 3.38, z, 8);
  };
  tank(-7.5, -hw - 3.6, poly, 1.15);
  tank(-4.6, -hw - 4.4, black, 1.0);
  tank(9.5, -hw - 3.8, poly, 1.15);
  // Pipes from the tanks along the slab, and the roof drains they empty into.
  p.cyl(wire, 0.07, 0.07, 18, 1, 0.12, -hw - 2.2, 6, 0, Math.PI / 2);
  p.cyl(wire, 0.07, 0.07, 6, -hl - 3, 0.12, -hw - 1, 6, Math.PI / 2, 0);
  for (const x of [-hl * 0.5, hl * 0.62]) {
    g.slab(tar, 0.56, 0.56, x, -hw - 1.25, -0.028);
    for (let i = 0; i < 5; i++) p.box(steel, 0.5, 0.025, 0.04, x, -0.012, -hw - 1.45 + i * 0.1);
  }

  // Stairwell hut, with the lamp over its door.
  const sx = -hl - 4.2;
  const sz = -hw - 3.8;
  p.block(warmWall, 3.4, 2.7, 3.2, sx, sz);
  p.box(zinc, 3.9, 0.14, 3.7, sx, 2.77, sz);
  p.box(steel, 1.0, 1.9, 0.08, sx, 0.95, sz + 1.62);
  p.box(steel, 0.36, 0.08, 0.16, sx, 2.24, sz + 1.68);
  glow.box(light, 0.3, 0.12, 0.12, sx, 2.15, sz + 1.68);
  // The floor number either side of the door, the way every landing below has it.
  const hut = paintFace(k, sx, 0, sz + 1.605);
  hut.text(deep, 'C', 0.95, -1.1, 0.9, 0);
  hut.text(deep, '15', 0.95, 1.1, 0.9, 0);
  if (k.lit) k.pools.add(sx, sz + 2.5, 2.8, LIGHT.warm, 0.1);
  // Plastic stools stacked by the door, and pots somebody waters.
  for (let i = 0; i < 3; i++) p.cyl(stool, 0.15, 0.2, 0.42, sx - 1.2, 0.21 + i * 0.13, sz + 1.95, 4, 0, 0, Math.PI / 4);
  p.cyl(stool, 0.15, 0.2, 0.42, sx - 1.85, 0.21, sz + 2.4, 4, 0, 0, 0.3);
  for (let i = 0; i < 4; i++) {
    const x = sx + 2.3 + i * 0.75;
    p.cyl(tile, 0.24, 0.17, 0.34, x, 0.17, sz + 0.3, 7);
    p.blob(leaf, 0.3, x, 0.62, sz + 0.3, 1.35);
  }

  // Air-conditioner compressors.
  for (let i = 0; i < 4; i++) {
    const x = 2.2 + i * 1.5;
    p.block(white, 1.0, 0.75, 0.5, x, -hw - 5.6);
    p.cyl(black, 0.28, 0.28, 0.04, x, 0.4, -hw - 5.34, 10, Math.PI / 2);
  }

  // A clothesline: somebody always dries the jerseys up here.
  const cx = hl + 3.6;
  p.cyl(steel, 0.05, 0.05, 2.1, cx, 1.05, -hw + 1.5, 5);
  p.cyl(steel, 0.05, 0.05, 2.1, cx, 1.05, hw - 3, 5);
  p.beam(black, 0.02, cx, 2.0, -hw + 1.5, cx, 2.0, hw - 3);
  const cloths = [clothRed, clothWhite, clothGold, clothWhite, clothRed, clothGold];
  cloths.forEach((c, i) => p.box(c, 0.03, 0.85 - (i % 2) * 0.2, 0.75, cx, 1.55 + (i % 2) * 0.1, -hw + 2.8 + i * 1.55));
  kitPile(p, hl + 2.7, 1.4, clothGold, poly, -0.035);

  // A hand-painted banner tied between two poles behind the cage.
  const bz = -hw - 2.7;
  for (const x of [-2.5, 1.3]) p.cyl(steel, 0.04, 0.04, 1.5, x, 0.75, bz, 5);
  p.box(clothCream, 3.8, 0.9, 0.03, -0.6, 0.9, bz);
  paintFace(k, -0.6, 0, bz + 0.02).text(lit(PALETTE.sambal, 'paint'), 'FLAT SERI BAYU', fit('FLAT SERI BAYU', 0.5, 3.5), 0, 0.7, 0);

  // A satellite dish and an antenna with its warning light.
  p.cyl(steel, 0.05, 0.05, 1.2, hl + 5.2, 0.6, -hw - 4, 5);
  p.cone(white, 0.75, 0.3, hl + 5.2, 1.4, -hw - 3.9, 10, 0, -1.0);
  p.cyl(steel, 0.03, 0.03, 4.5, -hl - 5.6, 2.25, -hw - 5.2, 4);
  for (let i = 0; i < 4; i++) p.box(steel, 1.4 - i * 0.25, 0.03, 0.03, -hl - 5.6, 3.0 + i * 0.4, -hw - 5.2);
  glow.box(mat(PALETTE.sambal, { emissive: PALETTE.sambal, emissiveIntensity: k.lit ? EMISSIVE_GLOW : 1, surface: 'plain' }), 0.12, 0.12, 0.12, -hl - 5.6, 4.55, -hw - 5.2);

  // Floodlights on a mast behind each goal, and festive bulbs strung along the far side of the cage.
  for (const s of [-1, 1]) floodMast(k, s * (hl + depth + 0.8), -(gap + 1.7), 4.0, -s, steel, light, LIGHT.warm);
  const spans = 4;
  for (let i = 0; i < spans; i++) {
    const x0 = -hl + 0.3 + ((2 * hl - 0.6) * i) / spans;
    const x1 = -hl + 0.3 + ((2 * hl - 0.6) * (i + 1)) / spans;
    bulbString(k, x0, 2.14, -hw - 0.1, x1, 2.14, -hw - 0.1, 6, 0.16, black, light);
  }

  // The skyline: other blocks and shophouses, mostly lower than this roof. Their windows light up at dusk.
  const walls = [plaster, warmWall, concrete, lit(0xb7c3cc, 'plaster')];
  const roofs = [tile, zinc, slab];
  const spots: number[][] = [
    // x, z, w, d, top
    [-34, -38, 16, 12, -6],
    [-12, -42, 14, 13, 5],
    [8, -40, 18, 12, -10],
    [30, -44, 15, 14, 9],
    [52, -36, 18, 14, -3],
    [-58, -40, 18, 16, 2],
    [-40, -70, 20, 16, 16],
    [-8, -78, 22, 16, 11],
    [24, -74, 18, 18, 22],
    [58, -78, 22, 18, 13],
    [-44, -8, 16, 18, -12],
    [-52, 14, 14, 16, -4],
    [46, -6, 16, 18, -8],
    [54, 18, 16, 14, 3],
    [0, -112, 30, 18, 28],
    [-70, -100, 24, 18, 19],
    [74, -110, 26, 18, 24],
  ];
  spots.forEach((s, i) => tower(k, s[0], s[1], s[2], s[3], s[4], -44, walls[i % walls.length], roofs[i % roofs.length], glass, k.lit ? light : null, i));
  return PALETTE.white;
}

/**
 * Padang SK Taman Harmoni on sports day. Grass takes no stencil, so the school's initials are
 * mown into it, and the colour is on the fence: the school's banner in the middle and the four
 * sports houses either side of it. The running track has its lane numbers, the corridor its motto.
 */
function schoolPaint(k: Kit, c: { mown: Paint; white: Paint; gold: Paint; red: Paint; blue: Paint; green: Paint; ink: Paint }): void {
  const { hl, hw, gap } = k;
  const s = hl / 15;
  const floor = floorFace(k);

  // Two letters a side, from one goal area to the other.
  const cap = Math.min(hw * 0.7, (hl - 3.2 * s - hw * 0.32) * 0.62);
  const tall = 1.4;
  for (const e of [-1, 1]) floor.text(c.mown, e < 0 ? 'SK' : 'TH', cap, e * hl * 0.47, (-cap * tall) / 2, FLOOR.text, { tall });

  // Banners tied to the pitch side of the fence, just in front of the posts.
  const H = 0.95;
  const tie = farFace(k, 0.06);
  const banner = (face: PaintFace, cloth: Paint, ink: Paint, u0: number, u1: number, text: string, size: number, hem: Paint): void => {
    face.rect(cloth, u0, u1, 0.1, H, 0);
    face.rect(hem, u0, u1, 0.1, 0.17, 0.004);
    face.rect(hem, u0, u1, H - 0.07, H, 0.004);
    const cap = fit(text, size, u1 - u0 - 0.5);
    face.text(ink, text, cap, (u0 + u1) / 2, 0.525 - cap / 2, 0.004);
  };
  banner(tie, c.white, c.blue, -4.1 * s, 4.1 * s, 'SK TAMAN HARMONI', 0.56, c.red);
  banner(tie, c.red, c.white, -14.7 * s, -11.1 * s, 'MERAH', 0.56, c.gold);
  banner(tie, c.gold, c.ink, -10.9 * s, -7.9 * s, 'KUNING', 0.56, c.ink);
  banner(tie, c.green, c.white, 7.9 * s, 10.9 * s, 'HIJAU', 0.56, c.gold);
  banner(tie, c.blue, c.white, 11.1 * s, 14.7 * s, 'BIRU', 0.56, c.gold);
  // Two more on each end fence, either side of the goal.
  for (const side of [-1, 1]) {
    const end = endFace(k, side, -0.06);
    const far = -side;
    const mid = (far * (gap + hw)) / 2;
    banner(end, side < 0 ? c.blue : c.red, c.white, mid - 2.6 * s, mid + 2.6 * s, 'HARI SUKAN', 0.6, c.gold);
    banner(end, side < 0 ? c.green : c.gold, side < 0 ? c.white : c.ink, -mid - 2.6 * s, -mid + 2.6 * s, side < 0 ? 'HIJAU' : 'KUNING', 0.56, c.white);
  }

  // The track: lane numbers, and the start and finish of the hundred metres.
  const track = floorFace(k, -0.022);
  const lane = (i: number): number => hw + 3.4 + 1.2 * (i - 1) - 0.42;
  for (let i = 0; i < 3; i++) {
    track.text(c.white, String(3 - i), 0.6, -hl * 0.62, lane(i), 0, { tall: 1.4 });
    track.text(c.white, String(3 - i), 0.6, hl * 0.9, lane(i), 0, { tall: 1.4 });
  }
  track.rect(c.white, -hl * 0.7, -hl * 0.7 + 0.1, hw + 1.62, hw + 5.2, 0);
  track.text(c.white, 'MULA', 0.9, -hl * 0.88, hw + 2.6, 0, { tall: 1.5 });

  // The sign every school field has: keep off the grass.
  nearLine(k, c.white, 'JANGAN PIJAK RUMPUT', -0.06);
}

/** Padang SK Taman Harmoni: mown grass, a green fence, the running track and the school block behind. */
function schoolField(k: Kit): number {
  const { ground: g, props: p, glow, hl, hw } = k;
  const turf = lit(PALETTE.grassDark, 'grass');
  const pitch = lit(PALETTE.grass, 'grass');
  const stripe = lit(0x55a544, 'grass');
  const white = lit(PALETTE.white, 'paint');
  const soil = lit(0x8f9a55, 'soil');
  const sand = lit(0xd9c79a, 'sand');
  const track = lit(PALETTE.courtRed, 'rubber');
  const green = lit(PALETTE.leafDark, 'metal');
  const mesh = lit(0x7fb08a, 'metal');
  const steel = lit(PALETTE.metal, 'metal');
  const sheet = lit(PALETTE.langit, 'metal');
  const wood = lit(PALETTE.wood, 'wood');
  const plaster = lit(PALETTE.wall, 'plaster');
  const pillar = lit(PALETTE.wallWarm, 'plaster');
  const tile = lit(PALETTE.roofRed, 'tile');
  const concrete = lit(PALETTE.concrete, 'concrete');
  const glass = lit(0x2f5d7c, 'glass');
  const board = lit(PALETTE.ink, 'metal');
  const gold = lit(PALETTE.kunyit, 'paint');
  const clothRed = lit(PALETTE.sambal, 'fabric');
  const clothWhite = lit(PALETTE.white, 'fabric');
  const clothBlue = lit(PALETTE.ungu, 'fabric');
  const bottle = lit(PALETTE.langit, 'plastic');
  const f = flora();
  const light = k.lit ? lightMat(LIGHT.warm, true) : null;

  g.slab(turf, 170, 120, 0, -16, -0.07);
  g.slab(pitch, 2 * hl, 2 * hw, 0, 0, 0);
  // Mowing stripes.
  const stripes = 8;
  const sw = (2 * hl) / stripes;
  for (let i = 0; i < stripes; i += 2) g.slab(stripe, sw, 2 * hw, -hl + sw * (i + 0.5), 0, 0.005);
  courtLines(k, white);
  schoolPaint(k, { mown: turf, white, gold, red: lit(PALETTE.sambal, 'fabric'), blue: lit(PALETTE.langit, 'fabric'), green: lit(PALETTE.pandan, 'fabric'), ink: board });
  // Worn goalmouths.
  for (const s of [-1, 1]) g.patch(soil, 1.6, s * (hl - 1.1), 0, 0.008, 0.8, 1.2, 0, s + 2);

  barBoundary(k, { height: 2.2, post: 0.1, postGap: 2.5, posts: green, rails: [0.05, 1.1, 2.2], railPaint: green, barGap: 0.6, bars: mesh });
  nearRail(k, green, green, 0.16);

  // The running track behind the far fence, and the covered drain along its far edge.
  const trackZ = -hw - 3.4;
  g.slab(track, 2 * hl + 30, 3.6, 0, trackZ, -0.03);
  for (let i = 0; i <= 3; i++) g.slab(white, 2 * hl + 30, 0.06, 0, trackZ - 1.8 + i * 1.2, -0.024);
  const covers = Math.floor((2 * hl + 12) / 1.25);
  for (let i = 0; i < covers; i++) g.box(concrete, 1.15, 0.06, 0.5, -hl - 6 + 0.6 + i * 1.25, -0.03, trackZ - 2.15);
  // The long-jump pit behind the left goal, with its take-off board.
  const jx = -hl - 5.2;
  const jz = 0.8;
  g.slab(sand, 2.2, 5.5, jx, jz, -0.04);
  g.slab(white, 1.2, 0.22, jx, jz + 4.2, -0.04);
  for (const s of [-1, 1]) g.box(wood, 0.1, 0.1, 5.7, jx + s * 1.15, -0.03, jz);
  g.box(wood, 2.3, 0.1, 0.1, jx, -0.03, jz + 2.8);
  g.box(wood, 2.3, 0.1, 0.1, jx, -0.03, jz - 2.8);

  // Team shelters between the fence and the track, with the kit left under them.
  for (const x of [-6, 6]) {
    for (const dx of [-1.5, 1.5]) p.block(steel, 0.08, 1.9, 0.08, x + dx, -hw - 1.15);
    p.box(sheet, 3.4, 0.08, 1.3, x, 1.95, -hw - 0.9, 0, 0.12);
    p.box(wood, 3.0, 0.08, 0.4, x, 0.45, -hw - 1.0);
    p.block(steel, 0.08, 0.45, 0.35, x - 1.3, -hw - 1.0);
    p.block(steel, 0.08, 0.45, 0.35, x + 1.3, -hw - 1.0);
    kitPile(p, x - 0.6, -hw - 0.98, clothRed, bottle, 0.5);
    kitPile(p, x + 0.9, -hw - 0.55, clothBlue, bottle, -0.07);
  }

  // The school: a two-storey block with an open corridor on each floor. Far enough to cast nothing on the field.
  const bz = -hw - 11.5;
  const bw = 46;
  g.box(plaster, bw, 7.2, 6.5, 0, 3.6, bz);
  g.box(tile, bw + 1.6, 0.35, 9.6, 0, 7.4, bz + 0.8);
  g.box(tile, bw + 0.6, 0.9, 4.2, 0, 8.0, bz + 0.2);
  g.box(concrete, bw, 0.22, 1.9, 0, 3.55, bz + 4.2);
  g.box(concrete, bw, 0.18, 1.9, 0, 0.09, bz + 4.2);
  const bays = 12;
  for (let i = 0; i <= bays; i++) {
    const x = -bw / 2 + (bw * i) / bays;
    g.box(pillar, 0.34, 7.2, 0.34, x, 3.6, bz + 5.0);
  }
  for (let i = 0; i < bays; i++) {
    const x = -bw / 2 + (bw * (i + 0.5)) / bays;
    for (const floor of [0, 3.6]) {
      if (i % 3 === 1) g.box(wood, 1.0, 2.1, 0.08, x, floor + 1.2, bz + 3.29);
      else if (light && (i + (floor > 0 ? 1 : 0)) % 4 === 0) glow.box(light, 2.3, 1.1, 0.08, x, floor + 1.75, bz + 3.29);
      else g.box(glass, 2.3, 1.1, 0.08, x, floor + 1.75, bz + 3.29);
      // Corridor lights under each slab.
      if (light && i % 2 === 0) glow.box(light, 1.2, 0.06, 0.12, x, floor + 3.38, bz + 4.2);
    }
  }
  g.box(sheet, bw, 0.9, 0.08, 0, 4.15, bz + 5.12);
  g.box(sheet, bw, 0.45, 0.08, 0, 0.4, bz + 5.12);
  // The school's name board and its flag: painted metal and cloth, lit by the sun like everything else.
  g.box(board, 9, 1.0, 0.1, 0, 6.5, bz + 3.32);
  paintFace(k, 0, 6.5, bz + 3.4).text(gold, 'SEKOLAH KEBANGSAAN TAMAN HARMONI', 0.38, 0, -0.19, 0);
  // The motto along the corridor, in letters you can read from the gate.
  paintFace(k, 0, 4.15, bz + 5.17).text(white, 'RAJIN DAN USAHA TANGGA KEJAYAAN', 0.66, 0, -0.33, 0);
  g.box(gold, 8.4, 0.12, 0.12, 0, 6.82, bz + 3.36);
  g.box(gold, 8.4, 0.12, 0.12, 0, 6.18, bz + 3.36);
  p.cyl(steel, 0.05, 0.07, 8, -9.5, 4, -hw - 6.2, 6);
  p.box(clothRed, 1.7, 0.5, 0.04, -8.6, 7.45, -hw - 6.2);
  p.box(clothWhite, 1.7, 0.5, 0.04, -8.6, 6.95, -hw - 6.2);
  p.box(clothBlue, 0.8, 0.5, 0.05, -9.05, 7.45, -hw - 6.19);

  // A hand-turned scoreboard and shade trees.
  scoreboard(k, hl + 4.5, -hw + 1.5, -0.5, steel, board, white, board, '31');
  tree(p, f, -hl - 6, -hw - 1, 7);
  tree(p, f, -hl - 9, 5, 6);
  tree(p, f, hl + 7.5, -hw - 6.5, 7.5);
  tree(p, f, hl + 9, 6, 6);
  tree(p, f, -hl - 12, -hw - 9, 6.5);
  tree(p, f, 25, -hw - 7, 5.5);
  return PALETTE.white;
}

/**
 * Gelanggang Besi belongs to somebody, and says so. The centre circle is the hole of a great
 * steel nut, the crew's name lies across both halves, and the zinc on the far side keeps the
 * score of who has been sent home: their names struck out, yours with a question mark.
 * There are `panels` sheets of zinc, and the one `open` places from either end is missing.
 */
function rivalPaint(k: Kit, c: { floor: Paint; tone: Paint; deep: Paint; red: Paint; gold: Paint; chalk: Paint; black: Paint }, panels: number, open: number): void {
  const { hl, hw, gap, depth } = k;
  const s = hl / 14;
  const big = hl > 11;
  const floor = floorFace(k);
  const r = Math.min(2.4, hw * 0.32);

  floor.nut(c.tone, 0, 0, r * 1.68, r * 1.02, Math.PI / 6, FLOOR.shape);
  // From the nut to the goal area, with a hand's width to spare at both ends.
  const from = r * 1.46 + 0.3;
  const to = hl - Math.min(3.2, hl * 0.24) - 0.3;
  const cap = fit('GENG', 9, to - from);
  const tall = 1.65;
  const foot = (-cap * tall) / 2;
  const at = (from + to) / 2;
  floor.text(c.deep, 'GENG', cap, -at, foot, FLOOR.text, { tall });
  floor.text(c.deep, 'BESI', cap, at, foot, FLOOR.text, { tall });
  for (const e of [-1, 1]) floor.chips(c.floor, e * at - (to - from) / 2, e * at + (to - from) / 2, foot, -foot, big ? 46 : 32, 0.3, 12 + e, FLOOR.chips);

  const zinc = farFace(k, -0.055);
  // The name on a black ground rolled over whatever was there before, and a crown either side.
  const sheet = (2 * hl) / panels;
  const size = fit('GENG BESI', 0.84, sheet * (panels - 2 * open - 2) - 3.4 * s);
  const wide = textWidth('GENG BESI', size) / 2;
  zinc.roller(c.black, -wide - 0.5, wide + 0.5, 0.06, 1.22, 9, 0);
  zinc.text(c.red, 'GENG BESI', size, 0, 0.24, 0.005);
  zinc.drips(c.red, -wide, wide, 0.25, 0.18, 0.07, 11, 2, 0.01);
  for (const e of [-1, 1]) zinc.crown(c.gold, e * (wide + 0.5 + 0.55 * s), 0.34, 0.72 * s, 0.56, 0);

  // Who has been sent home, one name to a sheet, and who is next. Posters for the next match.
  const sign = (i: number, name: string, paint: Paint, out: boolean): void => {
    const u = -hl + sheet * (i + 0.5);
    const cap = fit(name, 0.74, sheet - 0.5);
    const w = textWidth(name, cap) / 2;
    zinc.text(paint, name, cap, u, 0.64 - cap / 2, 0);
    if (out) zinc.strike(c.red, u - w - 0.12, u + w + 0.12, 0.4, 0.88, 0.1, 0.005);
  };
  sign(0, 'OTAI', c.black, true);
  if (open > 1) sign(1, 'FLAT', c.black, true);
  sign(panels - open, 'TAMAN?', c.gold, false);
  if (open > 1) {
    const u = hl - sheet / 2;
    zinc.poster(c.chalk, c.black, c.red, u - 0.62, 0.64, 0.66, 0.92, 0.06, 'VS', 0);
    zinc.poster(c.chalk, c.black, c.gold, u + 0.22, 0.6, 0.66, 0.92, -0.04, 'VS', 0);
  }

  // Painted boards on the end cages: the way out, for visitors.
  for (const side of [-1, 1]) {
    const end = endFace(k, side, 0.09);
    const far = -side;
    const mid = (far * (gap + hw)) / 2;
    const half = (hw - gap) / 2 - 0.2;
    end.rect(side < 0 ? c.red : c.black, mid - half, mid + half, 0.06, 1.15, 0);
    if (side < 0) words(end, c.black, 'BALIK', 'RUMAH', 0.72, mid, half, 0.25, 0.005);
    else words(end, c.gold, 'JALAN', 'KELUAR', 0.72, mid, half, 0.25, 0.005);
    end.rect(side < 0 ? c.black : c.red, -mid - half, -mid + half, 0.06, 1.15, 0);
    end.hazard(side < 0 ? c.gold : c.black, -mid - half, -mid + half, 0.06, 1.15, 0.5, 0.005);
  }

  // On the road: come in if you dare, and hazard paint behind each goal.
  nearLine(k, c.red, 'MASUK KALAU BERANI', -0.06);
  const road = floorFace(k, -0.06);
  for (const e of [-1, 1]) {
    const x = e * (hl + depth + 1.3);
    road.hazard(c.gold, x - 0.4, x + 0.4, -hw * 0.5, hw * 0.9, 0.4, 0);
  }
}

/** Gelanggang Besi: Geng Besi's steel cage on cracked tarmac beside the flyover, tagged all over. */
function rivalTurf(k: Kit): number {
  const { ground: g, props: p, glow, hl, hw } = k;
  const tarmac = lit(PALETTE.asphalt, 'asphalt');
  const court = lit(0x5d647c, 'asphalt');
  const patch = lit(0x545a6c, 'asphalt');
  const area = lit(0x6b4450, 'paint');
  const red = lit(PALETTE.sambal, 'paint');
  const gold = lit(PALETTE.kunyit, 'paint');
  const blue = lit(PALETTE.langit, 'paint');
  const chalk = lit(PALETTE.roadLine, 'paint');
  const kerbBlack = lit(PALETTE.black, 'paint');
  const paving = lit(PALETTE.concreteDark, 'paving');
  const steel = lit(0x4b525c, 'metal');
  const bars = lit(PALETTE.metal, 'metal');
  const zincA = lit(PALETTE.roofZinc, 'zinc');
  const zincB = lit(0x737d86, 'zinc');
  const concrete = lit(PALETTE.concrete, 'concrete');
  const concreteDark = lit(PALETTE.concreteDark, 'concrete');
  const rubber = lit(PALETTE.black, 'rubber');
  const sodium = lightMat(LIGHT.sodium, k.lit);
  const tube = lightMat(LIGHT.cool, k.lit);
  const fire = k.lit ? lightMat(LIGHT.fire, true) : null;

  g.slab(tarmac, 170, 120, 0, -14, -0.07);
  g.slab(court, 2 * hl, 2 * hw, 0, 0, 0);
  // No red in the centre circle, so the ball and a red kit stand out at kick-off.
  const deep = lit(0x474d66, 'paint');
  courtPaint(k, area, deep);
  wornPaint(k, lit(0x666d84, 'asphalt'));
  courtLines(k, gold);
  wornLines(k, court, 31);
  // Patched tarmac and the road the flyover follows.
  g.slab(patch, 5.5, 2.3, -hl * 0.56, hw * 0.66, 0.004, 0.14);
  g.slab(patch, 4.5, 2.4, 6.5, -hw * 0.45, 0.004, -0.2);
  for (let i = -6; i <= 6; i++) g.slab(chalk, 2.4, 0.16, i * 6, -hw - 9.5, -0.03);
  // The deck overhead shuts out the sky: a flat darkening of the road under it. Unlit on
  // purpose, so it can never pick up a highlight.
  g.slab(mat(0x000000, { unlit: true, transparent: true, opacity: 0.3 }), 110, 11, 0, -hw - 8.5, -0.025);

  // The pavement the cage stands beside, with its black-and-white kerb and gully grates.
  const kerbZ = -hw - 1.9;
  const paveHalf = hl + 12;
  /** Light pools on the pavement lie just above it. */
  const paveTop = 0.1;
  g.box(paving, 2 * paveHalf, 0.16, 1.63, 0, 0.01, -hw - 0.935);
  const blocks = Math.round((2 * paveHalf) / 1.3);
  for (let i = 0; i < blocks; i++) {
    g.box(i % 2 ? kerbBlack : chalk, (2 * paveHalf) / blocks, 0.17, 0.3, -paveHalf + ((i + 0.5) * 2 * paveHalf) / blocks, 0.012, kerbZ);
  }
  for (const x of [-hl * 0.6, hl * 0.1, hl + 5]) {
    g.slab(kerbBlack, 0.9, 0.42, x, kerbZ - 0.4, -0.062);
    for (let i = 0; i < 6; i++) p.box(steel, 0.05, 0.03, 0.4, x - 0.375 + i * 0.15, -0.05, kerbZ - 0.4);
  }

  barBoundary(k, { height: 3.2, post: 0.15, postGap: 2.8, posts: steel, rails: [0.04, 1.25, 2.2, 3.2], railPaint: steel, barGap: 0.7, bars });
  nearRail(k, steel, steel, 0.2);

  // Corrugated panels along the foot of the far side: what rivalPaint() sprays on.
  const panels = Math.round((2 * hl) / 2.8);
  const panelW = (2 * hl) / panels;
  const open = Math.floor(panels * 0.2);
  for (let i = 0; i < panels; i++) {
    // One panel is missing on each side: the crew's own way in.
    if (i === open || i === panels - 1 - open) continue;
    p.box(i % 2 ? zincA : zincB, panelW - 0.1, 1.2, 0.06, -hl + panelW * (i + 0.5), 0.64, -hw - 0.09);
  }
  rivalPaint(k, { floor: court, tone: patch, deep, red, gold, chalk, black: kerbBlack }, panels, open);

  // The flyover: deck, parapets and four fat pillars, every one of them painted.
  const fz = -hw - 8.5;
  const deckY = 9.6;
  g.box(concrete, 130, 1.5, 11, 0, deckY, fz);
  g.box(concreteDark, 130, 1.0, 0.4, 0, deckY + 1.2, fz + 5.3);
  g.box(concreteDark, 130, 1.0, 0.4, 0, deckY + 1.2, fz - 5.3);
  const pillarZ = -hw - 5;
  [-24, -8, 8, 24].forEach((x, i) => {
    p.block(concrete, 2.3, deckY - 1.6, 2.3, x, pillarZ, -0.07);
    g.box(concreteDark, 3.6, 1.1, 9.5, x, deckY - 1.25, fz + 1);
    // The crew's name down every pillar for the opening shot, and a painted foot for the match.
    const a = i % 2 ? gold : red;
    const face = paintFace(k, x, 0, pillarZ + 1.155);
    ['B', 'E', 'S', 'I'].forEach((ch, j) => face.text(a, ch, 1.35, 0, 6.3 - j * 1.55, 0));
    for (const side of [-1, 1]) paintFace(k, x + side * 1.155, 0, pillarZ, (side * Math.PI) / 2).rect(a, -1.15, 1.15, -0.07, 1.3, 0);
    // The third pillar keeps its foot clear for the lightbox sign.
    if (i === 2) return;
    face.rect(a, -1.15, 1.15, -0.07, 1.3, 0);
    face.nut(kerbBlack, 0, 0.66, 0.5, 0.24, 0, 0.005);
    face.drips(a, -1.0, 1.0, 1.66, 0.3, 1.3, 5, i + 1, 0);
  });

  // Strip lights under the deck, and what they throw on the road.
  for (const x of [-32, -16, 0, 16, 32]) {
    for (const dz of [3.4, -1.2]) glow.box(tube, 2.6, 0.07, 0.14, x, deckY - 0.8, fz + dz);
    if (k.lit) k.pools.add(x, fz + 3.0, 5.2, LIGHT.cool, 0.05, -0.04, 1.3, 0.75);
  }

  // A lightbox sign propped against a pillar, and the puddle in the gutter in front of it
  // that mirrors it. Ragged patches of tarmac break up the puddle's round edge.
  const sx = 8;
  const sz = pillarZ + 1.24;
  p.box(steel, 1.96, 0.92, 0.12, sx, 0.42, sz, 0, -0.12);
  glow.box(fire ?? lit(0xd9c9a8, 'plastic'), 1.76, 0.72, 0.04, sx, 0.42, sz + 0.075, 0, -0.12);
  paintFace(k, sx, 0.42, sz, 0, -0.12).text(kerbBlack, 'BESI', 0.5, 0, -0.25, 0.1);
  if (k.lit) k.pools.add(sx, sz + 1.1, 2.6, LIGHT.fire, 0.09, -0.04);
  const wx = 7.3;
  const wz = -hw - 3.95;
  addWater(k, { width: 4.1, depth: 4.1, shape: 'disc', level: 0.022, bedDepth: 0.014, color: 0x56606e, deepColor: 0x2b303a, reflect: true, caustics: false }, wx, -0.07, wz);
  const shore: number[][] = [
    [-1.9, 0.7, 0.8, 1.5, 0.5],
    [-1.3, -1.7, 0.7, 1.7, -0.6],
    [1.6, -1.4, 0.9, 1.3, 0.3],
    [0.4, -2.1, 0.6, 1.8, 0.1],
    [-2.1, -0.5, 0.5, 1.4, 1.2],
  ];
  shore.forEach((s, i) => g.patch(patch, s[2] * 1.15, wx + s[0], wz + s[1], -0.043, s[3], 0.7, s[4], i * 1.3));

  // Oil drums (two of them alight at dusk), tyres, crates, the crew's bench, and the sodium lamps.
  const drum = (x: number, z: number, body: Paint, alight: boolean): void => {
    p.cyl(body, 0.32, 0.32, 0.95, x, 0.475, z, 10);
    p.cyl(rubber, 0.33, 0.33, 0.05, x, 0.62, z, 10);
    if (alight && fire) {
      glow.cone(fire, 0.24, 0.6, x, 1.2, z, 5);
      glow.cone(fire, 0.13, 0.36, x + 0.1, 1.12, z + 0.06, 4);
      k.pools.add(x, z, 2.8, LIGHT.fire, 0.13, z < -hw ? paveTop : 0.02);
    }
  };
  drum(-hl - 2.6, -hw - 1.2, red, true);
  drum(-hl - 3.5, -hw - 0.8, steel, false);
  drum(hl + 3.1, -hw - 1.1, blue, false);
  drum(hl + 2.6, 2.4, steel, true);
  for (let i = 0; i < 4; i++) p.cyl(rubber, 0.42, 0.42, 0.22, hl + 4.2, 0.11 + i * 0.22, -3.2 + (i % 2) * 0.08, 10);
  for (let i = 0; i < 3; i++) p.cyl(rubber, 0.42, 0.42, 0.22, -hl - 4.4, 0.11 + i * 0.22, 3.5, 10);
  bench(p, -hl - 4.2, -2.4, Math.PI / 2, steel, steel);
  p.block(red, 0.42, 0.34, 0.42, -hl - 4.3, -0.6, -0.07);
  p.block(blue, 0.42, 0.34, 0.42, -hl - 4.25, -0.58, 0.27, 0.3);
  p.block(red, 0.42, 0.34, 0.42, -hl - 3.8, -0.1, -0.07, 0.6);
  const lz = -hw - 1.2;
  lamp(k, -hl - 1.6, lz, 6.2, steel, sodium, LIGHT.sodium, 1, paveTop);
  lamp(k, hl - 0.6, lz, 6.2, steel, sodium, LIGHT.sodium, 1, paveTop);
  lamp(k, -1, lz, 6.2, steel, sodium, LIGHT.sodium, 1, paveTop);

  // The town beyond, in silhouette, with a few windows lit.
  const dusk = [lit(0x4a4466, 'plaster'), lit(0x57496b, 'plaster')];
  [-70, -44, -16, 14, 40, 68].forEach((x, i) => {
    const h = 14 + ((i * 7) % 5) * 5;
    g.box(dusk[i % 2], 18, h, 12, x, h / 2, -hw - 44 - (i % 2) * 14);
    if (k.lit) for (let r = 0; r < 3; r++) glow.box(sodium, 1.1, 0.8, 0.05, x - 5 + r * 5, h * 0.35 + ((i + r) % 3) * 3, -hw - 37.9 - (i % 2) * 14);
  });
  return PALETTE.kunyit;
}

/**
 * The park has the sign every park has, DILARANG BERMAIN BOLA: no ball games. Somebody has
 * struck out the first word. The rest of the boards the children painted themselves, with the
 * bunga raya that the gardener lets grow into the grass.
 */
function parkPaint(k: Kit, c: { lush: Paint; cream: Paint; green: Paint; red: Paint; gold: Paint }): void {
  const { hl, hw, gap } = k;
  const s = hl / 14.5;
  const floor = floorFace(k);
  for (const e of [-1, 1]) floor.bungaRaya(c.lush, null, e * hl * 0.47, e * -0.2, hw * 0.42, e * 0.35 + Math.PI / 2, FLOOR.shape2, 1.2);

  const H = 0.85;
  const wall = farFace(k);
  // The council's sign. The children's half starts again on the other side of it.
  const sign0 = -10.6 * s;
  const sign1 = -1.2 * s;
  const text = 'DILARANG BERMAIN BOLA';
  const cap = fit(text, 0.56, sign1 - sign0 - 1.0 * s);
  const u = (sign0 + sign1 - textWidth(text, cap)) / 2;
  const no = textWidth('DILARANG', cap);
  wall.rect(c.green, sign0, sign1, 0, H, 0.004);
  wall.text(c.cream, text, cap, u, 0.16, 0.008, { align: 'left' });
  wall.strike(c.red, u - 0.15, u + no + 0.15, 0.2, 0.1 + cap, 0.12, 0.012);
  wall.drips(c.red, u + 0.1, u + no * 0.6, 0.25, 0.2, 0.03, 4, 6, 0.016);
  // Flowers on a gold ground.
  const row = (from: number, to: number, count: number): void => {
    wall.slant(c.gold, from, to - 0.2, 0, H, 0.2, 0.004);
    const step = (to - from) / count;
    for (let i = 0; i < count; i++) {
      const x = from + step * (i + 0.5);
      wall.bungaRaya(c.red, c.cream, x, 0.43 + (i % 2 ? 0.04 : -0.03), 0.38, i * 0.9, 0.012);
      for (const e of [-1, 1]) wall.poly(c.green, [x + e * 0.3, 0.3, x + e * 0.6, 0.16, x + e * 0.9, 0.34, x + e * 0.6, 0.48], 0.008);
    }
  };
  row(-hl + 0.3, sign0 - 0.3, 2);
  row(sign1 + 0.3, hl - 0.3, 7);

  for (const side of [-1, 1]) {
    const end = endFace(k, side);
    const far = -side;
    const mid = (far * (gap + hw)) / 2;
    const half = (hw - gap) / 2;
    end.rect(side < 0 ? c.red : c.green, mid - half, mid + half, 0, H, 0.004);
    const word = side < 0 ? 'TIAP PETANG' : 'JAM 5.30';
    end.text(side < 0 ? c.cream : c.gold, word, fit(word, 0.56, 2 * half - 0.8), mid, 0.18, 0.008);
    end.rect(side < 0 ? c.gold : c.red, -mid - half, -mid + half, 0, H, 0.004);
    for (const e of [-0.6, 0, 0.6]) end.bungaRaya(side < 0 ? c.red : c.gold, null, -mid + e * half, 0.42, 0.34, e, 0.008);
  }
  nearLine(k, c.cream, 'SATU BOLA SEMUA KAWAN', -0.06);
}

/** Taman Rekreasi: a kickabout pitch with plank boards, shade trees, a playground and a pond. */
function park(k: Kit): number {
  const { ground: g, props: p, hl, hw } = k;
  const turf = lit(PALETTE.grassDark, 'grass');
  const pitch = lit(PALETTE.grass, 'grass');
  const lush = lit(0x6cb955, 'grass');
  const soil = lit(0xb99a6b, 'soil');
  const chalk = lit(PALETTE.cream, 'paint');
  const wood = lit(PALETTE.wood, 'wood');
  const cap = lit(PALETTE.white, 'paint');
  const net = lit(PALETTE.leafDark, 'metal');
  const paving = lit(PALETTE.concrete, 'paving');
  const stone = lit(PALETTE.concreteDark, 'concrete');
  const iron = lit(PALETTE.ink, 'metal');
  const metal = lit(PALETTE.metal, 'metal');
  const playBlue = lit(PALETTE.langit, 'plastic');
  const playRed = lit(PALETTE.sambal, 'plastic');
  const playGold = lit(PALETTE.kunyit, 'plastic');
  const petalRed = lit(PALETTE.sambal, 'foliage');
  const petalGold = lit(PALETTE.kunyit, 'foliage');
  const cloth = lit(PALETTE.ungu, 'fabric');
  const f = flora();
  const light = lightMat(LIGHT.warm, k.lit);

  // The pond lies below the turf, so the turf is laid round a square hole and a paved ring
  // closes it. The water draws its own bed: only the rim above the surface is built.
  const px = hl + 8;
  const pz = -hw - 4.5;
  const hole = 4.4;
  const pondR = 4.05;
  g.span(turf, -85, px - hole, -76, 44, -0.07);
  g.span(turf, px + hole, 85, -76, 44, -0.07);
  g.span(turf, px - hole, px + hole, -76, pz - hole, -0.07);
  g.span(turf, px - hole, px + hole, pz + hole, 44, -0.07);
  g.ring(paving, pondR, 6.4, px, pz, -0.06, 32);
  for (let i = 0; i < 24; i++) {
    const a = ((i + 0.5) / 24) * Math.PI * 2;
    const chord = 2 * pondR * Math.tan(Math.PI / 24) + 0.02;
    g.add(stone, new THREE.PlaneGeometry(chord, 0.24), px + Math.sin(a) * pondR, -0.18, pz + Math.cos(a) * pondR, a + Math.PI);
  }
  addWater(k, { width: 2 * pondR, depth: 2 * pondR, shape: 'disc', level: -0.16, bedDepth: 0.5, color: 0x4fa3b8, deepColor: 0x1f5d6e, reflect: true, caustics: true }, px, 0, pz);
  g.disc(f.leaf, 0.45, px - 1.5, pz + 0.8, -0.13);
  g.disc(f.leaf, 0.35, px + 1.9, pz - 0.6, -0.13);
  g.disc(f.leaf, 0.28, px - 0.9, pz + 1.5, -0.13);
  p.blob(stone, 0.45, px + 4.9, 0.14, pz + 2.9, 0.7);
  p.blob(stone, 0.3, px + 4.3, 0.06, pz + 3.5, 0.7);

  g.slab(pitch, 2 * hl, 2 * hw, 0, 0, 0);
  for (const s of [-1, 1]) g.patch(soil, 2.1, s * (hl - 1.3), 0, 0.006, 0.85, 1.3, 0, s + 2);
  g.patch(soil, 1.6, 0.6, -0.4, 0.006, 1.4, 0.9, 0, 5);
  courtLines(k, chalk);
  parkPaint(k, { lush, cream: chalk, green: lit(PALETTE.leafDark, 'paint'), red: lit(PALETTE.sambal, 'paint'), gold: lit(PALETTE.kunyit, 'paint') });

  solidBoundary(k, 0.85, 0.16, wood, cap);
  nearRail(k, wood, wood, 0.16);
  backstop(k, net, 3.0, Math.min(hw - 0.5, 4));

  // The jogging path (it stops at the pond's paving) and its benches and lanterns.
  const pathZ = -hw - 4.2;
  g.span(paving, -hl - 20, px - 6.3, pathZ - 1.1, pathZ + 1.1, -0.03);
  g.span(chalk, -hl - 20, px - 6.3, pathZ - 0.04, pathZ + 0.04, -0.024);
  bench(p, -7.5, -hw - 2.3, 0, wood, metal);
  bench(p, 1, -hw - 2.3, 0, wood, metal);
  bench(p, 9, -hw - 2.3, 0, wood, metal);
  kitPile(p, 1.2, -hw - 2.28, cloth, playBlue, 0.5);
  kitPile(p, -8.9, -hw - 1.9, cloth, playBlue, -0.07);
  for (const x of [-12, -3.2, 5.2, 13.5]) lantern(k, x, -hw - 2.9, 2.0, iron, light, LIGHT.warm);
  // A litter bin by the path.
  p.cyl(net, 0.26, 0.22, 0.75, 4.1, 0.38, -hw - 2.75, 8);

  // Playground.
  const sx = -hl - 6.5;
  const sz = -hw - 3;
  g.disc(soil, 4.2, sx, sz + 0.5, -0.02, 1.2, 1);
  p.block(playBlue, 1.2, 1.9, 1.2, sx - 1.5, sz);
  p.box(playRed, 3.2, 0.1, 0.9, sx + 0.55, 0.98, sz, 0, 0, -0.62);
  for (let i = 0; i < 5; i++) p.box(playGold, 0.5, 0.06, 0.8, sx - 2.3, 0.3 + i * 0.36, sz);
  const fx = sx + 1;
  const fzz = sz + 3.6;
  for (const dx of [-1.6, 1.6]) {
    p.cyl(playGold, 0.06, 0.06, 2.7, fx + dx, 1.3, fzz - 0.5, 5, 0.38, 0);
    p.cyl(playGold, 0.06, 0.06, 2.7, fx + dx, 1.3, fzz + 0.5, 5, -0.38, 0);
  }
  p.cyl(playGold, 0.06, 0.06, 3.3, fx, 2.55, fzz, 5, 0, Math.PI / 2);
  for (const dx of [-0.7, 0.7]) {
    p.box(iron, 0.03, 1.9, 0.03, fx + dx - 0.2, 1.6, fzz);
    p.box(iron, 0.03, 1.9, 0.03, fx + dx + 0.2, 1.6, fzz);
    p.box(playRed, 0.5, 0.06, 0.24, fx + dx, 0.66, fzz);
  }

  // Flower beds and bushes along the far boards: tall enough to show over them.
  const petals = [petalRed, petalGold];
  for (let i = 0; i < 12; i++) {
    const x = -hl + 1.4 + i * ((2 * hl - 2.8) / 11);
    if (i % 3 === 0) p.blob(f.leafDark, 0.6, x, 0.6, -hw - 0.85, 1.1);
    else p.blob(petals[i % petals.length], 0.24, x, 0.82, -hw - 0.7);
  }

  tree(p, f, -11, -hw - 7.5, 7);
  tree(p, f, -1.5, -hw - 8.5, 8.5, true);
  tree(p, f, 7.5, -hw - 7.8, 7);
  tree(p, f, 16.5, -hw - 11.5, 8);
  tree(p, f, -19, -hw - 10.5, 8);
  tree(p, f, -hl - 8, 4.5, 7, true);
  tree(p, f, hl + 6.5, 4, 6.5);
  tree(p, f, -hl - 12.5, -4, 6);
  tree(p, f, hl + 14.6, -hw + 2.6, 7.5, true);
  palm(p, f, hl + 3.8, -hw - 1.8, 6.5, 0.12);
  return PALETTE.white;
}

/* ------------------------------------------------------------------ */
/* Entry point                                                         */
/* ------------------------------------------------------------------ */

export interface VenueBuild {
  /** Static geometry. The owner disposes it with disposeObject(), after the water. */
  group: THREE.Group;
  /** Colour of the goal frames at this venue. */
  goalColor: number;
  /**
   * Water in the venue (a drain, a puddle, a pond), already inside `group`. The owner
   * calls update(dt) on each while the venue is on screen and dispose() when it goes.
   */
  water: WaterRig[];
}

export function buildVenue(venue: VenueId, pitch: PitchDims, goalDepth: number, sky: SkyPreset = 'day'): VenueBuild {
  const k: Kit = {
    ground: new Batch(),
    props: new Batch(),
    glow: new Batch(),
    pools: new Pools(),
    water: [],
    lit: sky !== 'day',
    hl: pitch.halfLength,
    hw: pitch.halfWidth,
    ghw: pitch.goalHalfWidth,
    gh: pitch.goalHeight,
    depth: goalDepth,
    gap: pitch.goalHalfWidth + 0.14,
  };
  let goalColor: number;
  switch (venue) {
    case 'rooftopCage':
      goalColor = rooftopCage(k);
      break;
    case 'schoolField':
      goalColor = schoolField(k);
      break;
    case 'rivalTurf':
      goalColor = rivalTurf(k);
      break;
    case 'park':
      goalColor = park(k);
      break;
    case 'kampungCourt':
    default:
      goalColor = kampungCourt(k);
      break;
  }
  const group = new THREE.Group();
  group.name = `venue:${venue}`;
  group.add(k.ground.build(false, true), k.props.build(true, true), k.glow.build(false, false));
  const pools = k.pools.build();
  if (pools) group.add(pools);
  for (const rig of k.water) group.add(rig.root);
  return { group, goalColor, water: k.water };
}
