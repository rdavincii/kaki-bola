/**
 * Showcase scene: the backdrop of the title screen and the character creator.
 *
 * A turntable on a street court at dusk, in front of a painted wall: an anime character on
 * real ground. The large surfaces (court, road, wall) are physically based materials from
 * mat() with their procedural detail; the small painted and moulded pieces share one
 * vertex-coloured mesh; the sky, the sun and the haze are the shared ones from setupSky()
 * and addLights(). The UI panel covers
 * the left half of a landscape screen, so the projection is shifted sideways: the camera's
 * optical axis, and the character on it, sits at three quarters of the screen width at any
 * aspect ratio. The vertical field of view is fixed, so the framing from head to feet is
 * the same on a 16:9 and a 21:9 phone.
 *
 * Stage space: the character stands at the origin and the camera looks toward -Z.
 * Everything is built in enter() and freed in exit().
 */
import * as THREE from 'three';
import type {
  BallRig,
  CharacterLook,
  CharacterRig,
  GameContext,
  OneShot,
  ShowcaseParams,
  ShowcaseScene,
  Surface,
} from '../core/contracts';
import { BALL_RADIUS, EMISSIVE_GLOW } from '../core/contracts';
import { addLights, angleDelta, damp, mat, PALETTE, setupSky, type LightRig } from '../core/gfx';
import { MeshBuilder, shade } from './builder';
import { createCharacterRig } from './character';
import {
  BLOB_MAT,
  BLOB_MAT_SOFT,
  GLOW_MAT,
  LIT_MAT,
  SET_MAT,
  SILHOUETTE_MAT,
  blobGeometry,
  glowSpriteMaterial,
  netMaterial,
} from './materials';
import { createBallRig, createGoalGroup } from './props';

/* ------------------------------------------------------------------ */
/* Layout                                                              */
/* ------------------------------------------------------------------ */

const STAGE_R = 1.05;
const STAGE_H = 0.14;

/** Front face of the wall. The fence continues on the same line to the left. */
const WALL_Z = -3;
const WALL_X0 = -1.89;
const WALL_X1 = 10;
const WALL_H = 3.9;
const FENCE_Z = -3.15;
const FENCE_H = 2.5;
const FENCE_X0 = -34;
const FENCE_X1 = -2.4;

const CAM_Y = 1.5;
const CAM_Z = 5.45;
const LOOK_Y = 1.0;
const FOV = 30;
/** Wider lens for an upright screen, so the whole turntable still fits across it. */
const FOV_PORTRAIT = 38;
/** Below this aspect ratio (a phone held upright) the character is centred instead. */
const WIDE_ASPECT = 1.2;
/** Where the optical axis sits across the screen on a landscape screen: 0.5 + 0.25. */
const VIEW_SHIFT = -0.25;

/** Centre of the mural on the wall: right behind the head as the camera sees it. */
const HALO_X = 0;
const HALO_Y = 1.8;
const HALO_R = 0.98;

const LAMP_X = -2.12;
const LAMP_Y = 2.45;
const LAMP_Z = -2.42;

/** Turntable angle that shows the character three-quarter front, turned toward the menu. */
const FRONT_YAW = -0.3;
const SPIN = 0.4;
const HOLD_AFTER_LOOK = 2.4;
const FLOURISHES: readonly OneShot[] = ['stepover', 'wave', 'roulette'];

const WALL_COLOR = 0xeadcc0;
const DADO = 0x453f74;
const TEAL = 0x2f9aa0;
const TEAL_DARK = 0x1f6f78;
const LINE_WHITE = 0xf4f1e8;
const METAL = 0x7b8591;
const WINDOW_LIT = 0xffd98a;
/** Lit windows are this many times brighter than their colour: they glow through the haze. */
const WINDOW_GAIN = 2.2;
const FLAG_COLORS: readonly number[] = [PALETTE.sambal, PALETTE.kunyit, PALETTE.pandan, PALETTE.langit, PALETTE.cream, PALETTE.ungu];

/* ------------------------------------------------------------------ */
/* Static set (lit, receives shadows)                                   */
/* ------------------------------------------------------------------ */

/** Matrix that lays a shape built flat on the XZ plane onto a vertical plane facing +Z. */
function upright(x: number, y: number, z: number, sx = 1, sy = 1): THREE.Matrix4 {
  const m = new THREE.Matrix4().makeRotationX(Math.PI / 2);
  m.multiply(new THREE.Matrix4().makeScale(sx, 1, sy));
  return m.setPosition(x, y, z);
}

/** Horizontal rectangle facing up. */
function flat(b: MeshBuilder, x0: number, x1: number, z0: number, z1: number, y: number): void {
  b.quad(x0, y, z1, x1, y, z1, x1, y, z0, x0, y, z0);
}

/** Vertical rectangle facing +Z. */
function face(b: MeshBuilder, x0: number, x1: number, y0: number, y1: number, z: number): void {
  b.quad(x0, y0, z, x1, y0, z, x1, y1, z, x0, y1, z);
}

interface SetPiece {
  name: string;
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
}

/**
 * The large surfaces, one mesh per material: each says what it is made of and gets its
 * normal, roughness and ambient-occlusion detail from mat(), projected in world space.
 */
function buildSurfaces(): SetPiece[] {
  const pieces: SetPiece[] = [];
  const surface = (name: string, color: number, kind: Surface, fill: (b: MeshBuilder) => void): void => {
    const b = new MeshBuilder();
    fill(b);
    pieces.push({ name, geometry: b.build({ noColor: true }), material: mat(color, { surface: kind }) });
  };

  /* Ground: open ground, the road behind the fence, then the court in layers. */
  surface('ground', 0x8d8791, 'concrete', (b) => flat(b, -160, 90, -122, 14, 0));
  surface('road', 0x55525f, 'asphalt', (b) => flat(b, -160, WALL_X0 - 0.5, -11.5, FENCE_Z - 0.2, 0.004));
  surface('pavement', 0x9c97a0, 'paving', (b) => flat(b, -160, WALL_X0 - 0.5, -13.6, -11.5, 0.008));
  surface('court-surround', PALETTE.courtRed, 'paint', (b) => flat(b, FENCE_X0, 9.4, WALL_Z, 14, 0.006));
  surface('court', PALETTE.courtBlue, 'paint', (b) => flat(b, FENCE_X0 + 0.8, 8.6, WALL_Z + 0.78, 14, 0.012));

  /* Kerb under the fence. */
  surface('kerb', PALETTE.concrete, 'concrete', (b) => {
    b.box((FENCE_X0 + FENCE_X1) / 2 - 0.1, 0.08, FENCE_Z, FENCE_X1 - FENCE_X0 + 0.5, 0.16, 0.3);
  });

  /* Wall and the pillar at its left end. */
  surface('wall', WALL_COLOR, 'plaster', (b) => {
    b.box((WALL_X0 + WALL_X1) / 2, WALL_H / 2, WALL_Z - 0.15, WALL_X1 - WALL_X0, WALL_H, 0.3);
  });
  surface('pillar', shade(WALL_COLOR, 0.92), 'plaster', (b) => {
    b.box(WALL_X0 - 0.23, (WALL_H + 0.3) / 2, WALL_Z - 0.1, 0.46, WALL_H + 0.3, 0.5);
  });

  return pieces;
}

/**
 * Everything painted on those surfaces (`painted`: lines, the mural, the poster) and
 * everything standing in front of them (`props`: fence, pipe, lamp, cones, cooler), as two
 * vertex-coloured meshes. Only the props cast shadows: paint lies a few millimetres off
 * its wall and would shadow it.
 */
function buildSet(): { painted: THREE.BufferGeometry; props: THREE.BufferGeometry } {
  const b = new MeshBuilder();
  const p = new MeshBuilder();

  /* Road markings and court lines. */
  p.color(0xe8c45a);
  for (let x = -70; x < -5; x += 3.2) flat(p, x, x + 1.5, -7.45, -7.3, 0.009);
  p.color(LINE_WHITE);
  flat(p, FENCE_X0 + 0.8, 8.6, WALL_Z + 0.78, WALL_Z + 0.86, 0.018);
  flat(p, -0.04, 0.04, WALL_Z + 0.86, 14, 0.018);
  p.annulus(0, 0.018, 0, 1.8, 1.88, 44);

  const z1 = WALL_Z + 0.006;
  const z2 = WALL_Z + 0.012;
  const z3 = WALL_Z + 0.018;

  /* Painted dado with a stripe on top. */
  p.color(DADO);
  face(p, WALL_X0, WALL_X1, 0, 0.75, z1);
  p.color(shade(DADO, 0.72));
  face(p, WALL_X0, WALL_X1, 0, 0.09, z2);
  p.color(PALETTE.kunyit);
  face(p, WALL_X0, WALL_X1, 0.75, 0.83, z1);

  /* Mural: a two-tone disc with a ring, and speed bars flying off both sides. */
  p.transform(upright(HALO_X, HALO_Y, z2));
  p.color(TEAL_DARK).disc(0, 0, 0, HALO_R, 40);
  p.transform(upright(HALO_X, HALO_Y, z3));
  p.color(TEAL).disc(0, 0, 0, HALO_R * 0.72, 40);
  p.color(PALETTE.kunyit).annulus(0, 0, 0, HALO_R, HALO_R + 0.09, 40);
  p.transform(null);
  const bars: readonly (readonly [number, number, number])[] = [
    [HALO_Y + 0.32, 0.42, PALETTE.kunyit],
    [HALO_Y, 0.62, PALETTE.sambal],
    [HALO_Y - 0.32, 0.42, TEAL_DARK],
  ];
  for (const [y, len, color] of bars) {
    const dy = y - HALO_Y;
    const start = Math.sqrt((HALO_R + 0.09) * (HALO_R + 0.09) - dy * dy) + 0.08;
    p.color(color);
    face(p, HALO_X + start, HALO_X + start + len, y - 0.08, y + 0.08, z2);
    face(p, HALO_X - start - len, HALO_X - start, y - 0.08, y + 0.08, z2);
  }

  /* Drain pipe on the right. */
  b.color(0x6f7a86);
  b.loft(
    [
      [0, 0.055, 0.055, 2.02, WALL_Z + 0.075],
      [WALL_H, 0.055, 0.055, 2.02, WALL_Z + 0.075],
    ],
    { sides: 6, phase: 0, capBottom: false, capTop: false },
  );
  b.color(0x59626d);
  b.box(2.02, 0.95, WALL_Z + 0.05, 0.17, 0.05, 0.1);
  b.box(2.02, 2.35, WALL_Z + 0.05, 0.17, 0.05, 0.1);

  /* Poster on the pillar. */
  const pz = WALL_Z + 0.15 + 0.006;
  p.color(PALETTE.cream);
  face(p, WALL_X0 - 0.4, WALL_X0 - 0.06, 1.22, 1.72, pz);
  p.color(PALETTE.sambal);
  face(p, WALL_X0 - 0.37, WALL_X0 - 0.09, 1.5, 1.69, pz + 0.006);
  p.color(PALETTE.ink);
  for (let i = 0; i < 3; i++) face(p, WALL_X0 - 0.37, WALL_X0 - 0.13 - i * 0.05, 1.28 + i * 0.065, 1.31 + i * 0.065, pz + 0.006);

  /* Wall lamp on the pillar: bracket, shade, bulb. */
  b.color(0x3a3d48);
  b.beam(LAMP_X, LAMP_Y + 0.2, WALL_Z + 0.15, LAMP_X, LAMP_Y + 0.26, LAMP_Z, 0.05);
  b.loft(
    [
      [LAMP_Y + 0.02, 0.2, 0.2, LAMP_X, LAMP_Z],
      [LAMP_Y + 0.2, 0.05, 0.05, LAMP_X, LAMP_Z],
    ],
    { sides: 8, phase: 0 },
  );

  /* Fence posts and rails. The netting is a separate textured mesh. */
  b.color(METAL);
  let post = 0;
  for (let x = FENCE_X1; x > FENCE_X0; x -= 2.6, post++) {
    const tall = post % 2 === 0;
    b.box(x, 0.16 + (FENCE_H + (tall ? 0.5 : 0)) / 2, FENCE_Z, 0.07, FENCE_H + (tall ? 0.5 : 0), 0.07);
  }
  b.box((FENCE_X0 + FENCE_X1) / 2, FENCE_H + 0.16, FENCE_Z, FENCE_X1 - FENCE_X0, 0.05, 0.05);
  b.box((FENCE_X0 + FENCE_X1) / 2, 0.22, FENCE_Z, FENCE_X1 - FENCE_X0, 0.04, 0.04);

  /* Bunting strung from one tall post to the next. */
  const bz = FENCE_Z + 0.03;
  const topY = FENCE_H + 0.62;
  const sagAt = (t: number): number => topY - 0.34 * 4 * t * (1 - t);
  let flag = 0;
  for (let x1 = FENCE_X1; x1 - 5.2 > FENCE_X0; x1 -= 5.2) {
    const x0 = x1 - 5.2;
    b.color(0x3a3340);
    for (let i = 0; i < 8; i++) {
      const t0 = i / 8, t1 = (i + 1) / 8;
      b.beam(x0 + 5.2 * t0, sagAt(t0), bz, x0 + 5.2 * t1, sagAt(t1), bz, 0.02);
    }
    for (let t = 0.07; t < 0.95; t += 0.086, flag++) {
      const x = x0 + 5.2 * t;
      const y = sagAt(t) - 0.01;
      b.color(FLAG_COLORS[flag % FLAG_COLORS.length]);
      b.tri(x - 0.12, y, bz, x, y - 0.29, bz, x + 0.12, y, bz);
    }
  }

  /* Training cones and a cooler box by the wall. */
  const cone = (x: number, z: number, s: number): void => {
    b.color(0xf2762a);
    b.loft(
      [
        [0, 0.17 * s, 0.17 * s, x, z],
        [0.03 * s, 0.17 * s, 0.17 * s, x, z],
      ],
      { sides: 4, phase: 0.5 },
    );
    b.loft(
      [
        [0.03 * s, 0.115 * s, 0.115 * s, x, z],
        [0.17 * s, 0.083 * s, 0.083 * s, x, z],
        [0.26 * s, 0.062 * s, 0.062 * s, x, z],
        [0.44 * s, 0.024 * s, 0.024 * s, x, z],
      ],
      { sides: 8, phase: 0, capBottom: false, colors: [0xf2762a, LINE_WHITE, 0xf2762a] },
    );
  };
  cone(-1.3, -2.35, 1);
  cone(-0.98, -2.02, 0.9);
  b.color(PALETTE.langit);
  b.box(1.5, 0.19, -2.5, 0.56, 0.38, 0.36);
  b.color(LINE_WHITE);
  b.box(1.5, 0.415, -2.5, 0.6, 0.07, 0.4);
  b.color(0x3a3d48);
  b.box(1.5, 0.47, -2.5, 0.3, 0.04, 0.05);

  return { painted: p.build(), props: b.build() };
}

/** Chain-link netting of the fence: one quad with the tiling net texture. */
function buildFenceNet(): THREE.BufferGeometry {
  const x0 = FENCE_X0, x1 = FENCE_X1, y0 = 0.16, y1 = FENCE_H + 0.16, z = FENCE_Z;
  const k = 1 / (0.1 * Math.SQRT2);
  const corners: readonly (readonly [number, number])[] = [
    [x0, y0], [x1, y0], [x1, y1],
    [x0, y0], [x1, y1], [x0, y1],
  ];
  const position = new Float32Array(18);
  const normal = new Float32Array(18);
  const uv = new Float32Array(12);
  corners.forEach(([x, y], i) => {
    position.set([x, y, z], i * 3);
    normal.set([0, 0, 1], i * 3);
    uv.set([(x + y) * k, (x - y) * k], i * 2);
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.computeBoundingSphere();
  return geo;
}

/* ------------------------------------------------------------------ */
/* Turntable                                                           */
/* ------------------------------------------------------------------ */

function buildTurntable(): THREE.BufferGeometry {
  const b = new MeshBuilder();
  const sides = 32;
  const R = STAGE_R;
  // Dark skirt on the ground.
  b.color(PALETTE.ink);
  b.loft(
    [
      [0, R + 0.03, R + 0.03],
      [0.04, R + 0.03, R + 0.03],
    ],
    { sides, phase: 0, capBottom: false },
  );
  // Rim: yellow with dark blocks, so the turning reads from the side.
  const y0 = 0.04, y1 = STAGE_H - 0.02, rTop = R - 0.02;
  for (let j = 0; j < sides; j++) {
    const a0 = (j / sides) * Math.PI * 2;
    const a1 = ((j + 1) / sides) * Math.PI * 2;
    const c0 = Math.cos(a0), s0 = Math.sin(a0);
    const c1 = Math.cos(a1), s1 = Math.sin(a1);
    b.color(j % 4 === 0 ? PALETTE.ink : PALETTE.kunyit);
    b.quad(c0 * R, y0, s0 * R, c0 * R, y1, s0 * R, c1 * R, y1, s1 * R, c1 * R, y0, s1 * R);
    // Bevel up to the top.
    b.color(0xfff4dc);
    b.quad(c0 * R, y1, s0 * R, c0 * rTop, STAGE_H, s0 * rTop, c1 * rTop, STAGE_H, s1 * rTop, c1 * R, y1, s1 * R);
    // Top: eight wedges in two close tones.
    b.color((j >> 2) % 2 === 0 ? 0xf1e4c6 : 0xe3d2ae);
    b.tri(0, STAGE_H, 0, c1 * rTop, STAGE_H, s1 * rTop, c0 * rTop, STAGE_H, s0 * rTop);
  }
  // Painted rings on top.
  b.color(PALETTE.sambal).annulus(0, STAGE_H + 0.003, 0, 0.8, 0.86, sides);
  b.color(TEAL_DARK).annulus(0, STAGE_H + 0.003, 0, 0.42, 0.46, sides);
  return b.build();
}

/* ------------------------------------------------------------------ */
/* Far scenery: unlit silhouettes that haze with distance               */
/* ------------------------------------------------------------------ */

/** Small repeatable hash in 0..1. */
function hash(a: number, b: number): number {
  const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
  return s - Math.floor(s);
}

/**
 * `dark` is the skyline itself; `lit` is what shines in it (windows, and the bulb of the
 * wall lamp): unlit colours well above white, so they bloom on high quality.
 */
function buildSilhouettes(): { dark: THREE.BufferGeometry; lit: THREE.BufferGeometry } {
  const b = new MeshBuilder();
  const lit = new MeshBuilder();
  lit.color(WINDOW_LIT, 1, WINDOW_GAIN);
  /** Vertical rectangle facing +Z, shaded from the bottom colour to the top colour. */
  const card = (x0: number, x1: number, y0: number, y1: number, z: number, bottom: number, top: number): void => {
    b.gradQuad(x0, y0, z, x1, y0, z, x1, y1, z, x0, y1, z, bottom, top);
  };
  /** Triangle in a plane of constant z, facing +Z whatever order the corners come in. */
  const tri = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number, z: number, into: MeshBuilder = b): void => {
    const cross = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    if (cross >= 0) into.tri(ax, ay, z, bx, by, z, cx, cy, z);
    else into.tri(ax, ay, z, cx, cy, z, bx, by, z);
  };

  /* Far row: blocks of flats and a mosque. */
  const zFar = -58;
  const flats: readonly (readonly [number, number, number])[] = [
    [-20, 10, 9],
    [-46, 13, 11.5],
    [-62, 11, 8],
    [-80, 14, 10],
  ];
  flats.forEach(([cx, w, h], n) => {
    card(cx - w / 2, cx + w / 2, 0, h, zFar, 0x86597c, 0x5d4170);
    b.color(0x5d4170);
    b.quad(cx - w * 0.3, h, zFar, cx - w * 0.1, h, zFar, cx - w * 0.1, h + 1.1, zFar, cx - w * 0.3, h + 1.1, zFar);
    for (let row = 0; row * 2.5 + 3.4 < h; row++) {
      for (let col = 0; col * 1.7 + 1.9 < w; col++) {
        if (hash(n * 7 + col, row) > 0.42) continue;
        const x = cx - w / 2 + 1.0 + col * 1.7;
        const y = 1.7 + row * 2.5;
        lit.quad(x, y, zFar + 0.3, x + 0.8, y, zFar + 0.3, x + 0.8, y + 1.1, zFar + 0.3, x, y + 1.1, zFar + 0.3);
      }
    }
  });
  // Mosque: hall, dome, minaret.
  const mx = -32.5;
  card(mx - 4.5, mx + 4.5, 0, 4.4, zFar, 0x8a5c7e, 0x664678);
  b.color(0x664678);
  const domeR = 2.7;
  for (let i = 0; i < 10; i++) {
    const a0 = (i / 10) * Math.PI;
    const a1 = ((i + 1) / 10) * Math.PI;
    // A pointed dome: taller than it is wide near the top.
    const px = (a: number): number => mx + Math.cos(a) * domeR;
    const py = (a: number): number => 4.4 + Math.pow(Math.sin(a), 0.75) * domeR * 1.18;
    tri(mx, 4.4, px(a0), py(a0), px(a1), py(a1), zFar);
  }
  tri(mx - 0.16, 4.4 + domeR * 1.15, mx + 0.16, 4.4 + domeR * 1.15, mx, 4.4 + domeR * 1.15 + 1.1, zFar);
  card(mx + 6.2, mx + 7.3, 0, 10.2, zFar, 0x8a5c7e, 0x664678);
  b.color(0x664678);
  b.quad(mx + 5.95, 8.3, zFar, mx + 7.55, 8.3, zFar, mx + 7.55, 8.7, zFar, mx + 5.95, 8.7, zFar);
  tri(mx + 6.2, 10.2, mx + 7.3, 10.2, mx + 6.75, 12, zFar);
  for (let i = -1; i <= 1; i++) {
    const x = mx + i * 2.6;
    lit.quad(x - 0.45, 1.2, zFar + 0.3, x + 0.45, 1.2, zFar + 0.3, x + 0.45, 2.6, zFar + 0.3, x - 0.45, 2.6, zFar + 0.3);
    tri(x - 0.45, 2.6, x + 0.45, 2.6, x, 3.15, zFar + 0.3, lit);
  }

  /* Near row: kampung houses and coconut palms. */
  const zNear = -32;
  const houses: readonly (readonly [number, number, number, number])[] = [
    [-12.5, 6.5, 3.0, 2.0],
    [-22.5, 7.5, 3.3, 2.3],
    [-33, 6, 2.8, 1.9],
    [-43, 8, 3.5, 2.4],
  ];
  houses.forEach(([cx, w, h, roof], n) => {
    card(cx - w / 2, cx + w / 2, 0, h, zNear, 0x6e486a, 0x523761);
    b.color(0x3f2b52);
    tri(cx - w / 2 - 0.7, h, cx + w / 2 + 0.7, h, cx, h + roof, zNear);
    for (let i = 0; i < 3; i++) {
      if (hash(n, i) > 0.72) continue;
      const x = cx - w / 2 + 0.9 + i * ((w - 2.9) / 2);
      lit.quad(x, 1.1, zNear + 0.2, x + 1.1, 1.1, zNear + 0.2, x + 1.1, 2.25, zNear + 0.2, x, 2.25, zNear + 0.2);
    }
  });
  const palm = (x: number, z: number, h: number, lean: number): void => {
    const trunk = 0x3b2a4e;
    b.gradQuad(x - 0.17, 0, z, x + 0.17, 0, z, x + lean + 0.11, h, z, x + lean - 0.11, h, z, 0x5a3d60, trunk);
    b.color(trunk);
    const cx = x + lean, cy = h;
    for (let i = 0; i < 9; i++) {
      const a = -0.35 + (i / 8) * (Math.PI + 0.7);
      const len = 2.3 + 0.5 * hash(x, i);
      const droop = 0.55 + 0.9 * (1 - Math.abs(Math.sin(a)));
      const tx = cx + Math.cos(a) * len;
      const ty = cy + Math.sin(a) * len * 0.8 - droop;
      const nx = -Math.sin(a) * 0.3, ny = Math.cos(a) * 0.3;
      tri(cx + nx, cy + ny + 0.1, cx - nx, cy - ny + 0.1, tx, ty, z);
    }
  };
  palm(-9.3, -27, 6.4, 0.5);
  palm(-17, -30, 7.1, -0.6);
  palm(-18.6, -29, 5.6, 0.4);
  palm(-27.5, -28, 6.8, 0.7);
  palm(-37.5, -30, 7.2, -0.5);
  palm(-39.4, -31, 5.9, 0.6);

  /* Hills on the horizon: far enough to be pure haze, they give the sky an edge to end on. */
  const zh = -125;
  const hill = (x: number): number => 5 + 3.4 * Math.sin(x * 0.031 + 1.3) + 2 * Math.sin(x * 0.071 + 0.4);
  for (let x = -230; x < 130; x += 10) {
    const h0 = hill(x), h1 = hill(x + 10);
    b.color(0xb8788c);
    // Flat-topped column plus a wedge, so the ridge line is continuous.
    b.gradQuad(x, -2, zh, x + 10, -2, zh, x + 10, Math.min(h0, h1), zh, x, Math.min(h0, h1), zh, 0xe3a58c, 0xb8788c);
    if (h1 > h0) b.tri(x, h0, zh, x + 10, h0, zh, x + 10, h1, zh);
    else b.tri(x, h1, zh, x + 10, h1, zh, x, h0, zh);
  }

  /* The bulb of the wall lamp. */
  lit.color(0xfff0b8, 1, EMISSIVE_GLOW);
  lit.box(LAMP_X, LAMP_Y - 0.02, LAMP_Z, 0.1, 0.1, 0.1);

  return { dark: b.build(), lit: lit.build() };
}

/* ------------------------------------------------------------------ */
/* Additive glows: lamp light, the ring of light at the stage            */
/* ------------------------------------------------------------------ */

function buildGlow(): THREE.BufferGeometry {
  const b = new MeshBuilder();

  // Pool of lamp light on the ground, and the cone of light above it.
  b.color(0xffb45e).disc(LAMP_X, 0.03, LAMP_Z + 0.25, 2.5, 20, 0.34, 0);
  b.color(0xffc67a).gradientTube(LAMP_X, LAMP_Z, 0.05, 1.05, 0, LAMP_Y, 0.14, 0.14, 12);

  // Soft ring of light on the court around the turntable.
  const sides = 32;
  for (let j = 0; j < sides; j++) {
    const a0 = (j / sides) * Math.PI * 2;
    const a1 = ((j + 1) / sides) * Math.PI * 2;
    const c0 = Math.cos(a0), s0 = Math.sin(a0);
    const c1 = Math.cos(a1), s1 = Math.sin(a1);
    const r0 = STAGE_R + 0.03, r1 = 2.05, y = 0.03;
    b.gradQuad(
      c0 * r0, y, s0 * r0,
      c1 * r0, y, s1 * r0,
      c1 * r1, y, s1 * r1,
      c0 * r1, y, s0 * r1,
      0xffd9a0, 0xffd9a0, 0.34, 0,
    );
  }
  return b.build({ alpha: true });
}

/* ------------------------------------------------------------------ */
/* The scene                                                           */
/* ------------------------------------------------------------------ */

/** Everything enter() creates, so exit() can free it. */
interface Live {
  stage: THREE.Group;
  turntable: THREE.Group;
  goal: THREE.Group;
  rig: CharacterRig;
  ball: BallRig;
  lights: LightRig;
  fill: THREE.DirectionalLight;
  owned: THREE.BufferGeometry[];
}

export function buildShowcaseScene(ctx: GameContext): ShowcaseScene {
  const engine = ctx.engine;

  const scene = new THREE.Scene();
  scene.name = 'showcase';
  const camera = new THREE.PerspectiveCamera(FOV, 16 / 9, 0.5, 400);
  camera.position.set(0, CAM_Y, CAM_Z);
  camera.lookAt(0, LOOK_Y, 0);

  let live: Live | null = null;
  let viewAspect = -1;
  let yaw = FRONT_YAW;
  let hold = 0;
  let greetIn = 0;
  let flourishIn = 0;
  let flourishIndex = 0;

  /** Shift the projection so the character sits in the right half. Runs only when the aspect changes. */
  function applyView(): void {
    const aspect = camera.aspect;
    if (aspect === viewAspect) return;
    viewAspect = aspect;
    camera.fov = aspect >= WIDE_ASPECT ? FOV : FOV_PORTRAIT;
    if (aspect >= WIDE_ASPECT) {
      camera.setViewOffset(1, 1, VIEW_SHIFT, 0, 1, 1); // this resets camera.aspect to 1
      camera.aspect = aspect;
    } else {
      camera.clearViewOffset();
    }
    camera.updateProjectionMatrix();
  }

  function teardown(): void {
    if (!live) return;
    const L = live;
    live = null;
    L.rig.dispose();
    L.ball.dispose();
    for (const geo of L.owned) geo.dispose();
    // The goal's geometries are its own; its materials are shared.
    L.goal.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.isMesh) mesh.geometry.dispose();
    });
    L.stage.removeFromParent();
    L.lights.dispose();
    L.fill.removeFromParent();
    L.fill.dispose();
  }

  function enter(params: ShowcaseParams): void {
    teardown();

    // Sky, haze, image-based light and the sun are the shared ones, in the evening preset.
    // The sun stays where the preset puts it (low, from the front right of the stage), so
    // the sky, the light shafts and the shadows on the court all agree.
    setupSky(scene, 'evening', 20, 95);
    const lights = addLights(scene, { preset: 'evening', shadowRadius: 6 });
    lights.setFocus(0, -0.5);
    // One cool fill from the other side, without shadows. The evening key is strongly
    // orange, and on its own it turns blue and green kits grey in the character creator.
    // On the cel shader it also draws a second, cool tone band and rim on the shadow side.
    const fill = new THREE.DirectionalLight(0xbcd2ff, 1.1);
    fill.position.set(-6, 5, 8);
    fill.castShadow = false;
    scene.add(fill);

    const stage = new THREE.Group();
    stage.name = 'showcase-stage';
    scene.add(stage);
    const owned: THREE.BufferGeometry[] = [];
    const addMesh = (geo: THREE.BufferGeometry, material: THREE.Material, parent: THREE.Object3D = stage): THREE.Mesh => {
      const mesh = new THREE.Mesh(geo, material);
      owned.push(geo);
      parent.add(mesh);
      return mesh;
    };

    const skyline = buildSilhouettes();
    addMesh(skyline.dark, SILHOUETTE_MAT).name = 'skyline';
    addMesh(skyline.lit, LIT_MAT).name = 'lit';

    for (const piece of buildSurfaces()) {
      const mesh = addMesh(piece.geometry, piece.material);
      mesh.name = piece.name;
      mesh.receiveShadow = true;
    }

    const set = buildSet();
    const painted = addMesh(set.painted, SET_MAT);
    painted.name = 'set-painted';
    painted.receiveShadow = true;
    const props = addMesh(set.props, SET_MAT);
    props.name = 'set-props';
    props.castShadow = true;
    props.receiveShadow = true;

    const net = addMesh(buildFenceNet(), netMaterial(0x4f4a5e));
    net.name = 'fence-net';
    net.renderOrder = 1;

    const glow = addMesh(buildGlow(), GLOW_MAT);
    glow.name = 'glow';
    glow.renderOrder = 2;

    const lamp = new THREE.Sprite(glowSpriteMaterial(0xffd089, 1.6));
    lamp.position.set(LAMP_X, LAMP_Y - 0.04, LAMP_Z + 0.02);
    lamp.scale.setScalar(1.7);
    lamp.renderOrder = 3;
    stage.add(lamp);

    // A small street goal with its back to the fence, mouth toward the camera.
    const goal = createGoalGroup(2.4, 1.6, 0.9, PALETTE.white);
    goal.position.set(-3.9, 0, -1.75);
    goal.rotation.y = -Math.PI / 2;
    stage.add(goal);

    const turntable = new THREE.Group();
    turntable.name = 'turntable';
    stage.add(turntable);
    const plinth = addMesh(buildTurntable(), SET_MAT, turntable);
    plinth.castShadow = true;
    plinth.receiveShadow = true;

    const rig = createCharacterRig(params.look, engine);
    rig.root.position.set(0, STAGE_H, 0);
    turntable.add(rig.root);

    // The ball stands on the turntable, so it takes a blob of its own there
    // instead of the one the ball rig pins to the ground.
    const ball = createBallRig(engine);
    ball.root.position.set(0.5, STAGE_H + BALL_RADIUS, 0.3);
    const groundShadow = ball.root.getObjectByName('ball-shadow');
    if (groundShadow) groundShadow.visible = false;
    turntable.add(ball.root);
    const ballBlob = new THREE.Mesh(blobGeometry(), engine.quality === 'high' ? BLOB_MAT_SOFT : BLOB_MAT);
    ballBlob.position.set(0.5, STAGE_H + 0.012, 0.3);
    ballBlob.scale.set(BALL_RADIUS * 1.3, 1, BALL_RADIUS * 1.3);
    ballBlob.renderOrder = 1;
    turntable.add(ballBlob);

    live = { stage, turntable, goal, rig, ball, lights, fill, owned };

    yaw = FRONT_YAW;
    hold = 3;
    greetIn = 0.45;
    flourishIn = 11;
    flourishIndex = 0;
    turntable.rotation.y = yaw;
    rig.setState('idle');
    rig.update(0);

    camera.aspect = engine.aspect > 0 ? engine.aspect : camera.aspect;
    viewAspect = -1;
    applyView();
  }

  function update(dt: number): void {
    applyView();
    const L = live;
    if (!L) return;

    if (hold > 0) {
      // Face the front and stay there for a moment.
      hold -= dt;
      yaw += angleDelta(yaw, FRONT_YAW) * damp(7, dt);
    } else {
      // Slow past the front, quicker round the back.
      yaw += SPIN * (1.5 - 0.9 * Math.cos(yaw - FRONT_YAW)) * dt;
      if (yaw > Math.PI) yaw -= Math.PI * 2;
    }
    L.turntable.rotation.y = yaw;

    if (greetIn > 0) {
      greetIn -= dt;
      if (greetIn <= 0) L.rig.playOnce('wave');
    }
    flourishIn -= dt;
    if (flourishIn <= 0 && hold <= 0 && !L.rig.busy && Math.abs(angleDelta(yaw, FRONT_YAW)) < 0.9) {
      L.rig.playOnce(FLOURISHES[flourishIndex % FLOURISHES.length]);
      flourishIndex++;
      flourishIn = 10 + (flourishIndex % 3) * 2;
    }

    L.rig.update(dt);
  }

  function setLook(look: CharacterLook): void {
    if (!live) return;
    live.rig.setLook(look);
    hold = HOLD_AFTER_LOOK;
    // Do not start a trick right after a change: let the player look at it.
    if (flourishIn < 5) flourishIn = 5;
  }

  return {
    id: 'showcase',
    scene,
    camera,
    enter,
    exit: teardown,
    update,
    setLook,
  };
}
