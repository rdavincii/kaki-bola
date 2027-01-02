/**
 * Showcase scene: the backdrop of the title screen and the character creator.
 *
 * A street cage under a flyover at dusk, just before a game. Behind the character stands a
 * concrete wall the crew has painted in the colour of its shirts; to the left the cage closes
 * the court, with a block of flats in the dark beyond it. Both quiet and dark on purpose: the
 * UI covers the left half of a landscape screen.
 *
 * The large surfaces (court, road, concrete, the crew's paint) are physically based materials
 * from mat() with their procedural detail; small painted and moulded pieces share two
 * vertex-coloured meshes; one see-through mesh lays dirt over all of it and one additive mesh
 * the light. The sky, the sun and the haze are the shared ones from setupSky() and addLights().
 *
 * The projection is shifted sideways: the camera's optical axis, and the character on it, sits
 * at three quarters of the screen width at any aspect ratio. The vertical field of view is
 * fixed, so the framing from head to feet is the same on a 16:9 and a 21:9 phone.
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
import { addLights, angleDelta, damp, lerp, mat, setupSky, type LightRig } from '../core/gfx';
import { MeshBuilder, mixColor } from './builder';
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
import { createBallRig } from './props';
import {
  centred,
  crack,
  crewPaint,
  drip,
  fadeAcross,
  fadeUp,
  hash,
  lettering,
  onDrum,
  onGround,
  onWall,
  rect,
  shape,
  speckle,
  spot,
  stroke,
  textWidth,
  wornLine,
} from './wallpaint';

/* ------------------------------------------------------------------ */
/* Layout                                                              */
/* ------------------------------------------------------------------ */

/** The plinth: a raised concrete collar whose iron lid turns with the character. */
const STAGE_R = 1.02;
const STAGE_H = 0.14;
const LID_R = 0.8;

/** Front face of the painted wall. */
const WALL_Z = -3;
const WALL_X0 = -1.95;
const WALL_X1 = 10;
const WALL_H = 4.2;
/** The flyover pillar that ends the wall on the left. */
const PILLAR_X0 = -2.45;
const PILLAR_Z = -2.62;
/** The cage that closes the court from the pillar to the left. */
const CAGE_X0 = -34;
const CAGE_Z = -2.95;
const CAGE_H = 4.1;
const CAGE_WALL_H = 0.5;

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

/** The floodlight on the pillar, and the spot on the court it points at. */
const LAMP = new THREE.Vector3(-1.98, 2.62, -2.28);
const LAMP_AIM = new THREE.Vector3(0.5, 0.5, 0.6);

/** Turntable angle that shows the character three-quarter front, turned toward the menu. */
const FRONT_YAW = -0.3;
const SPIN = 0.4;
const HOLD_AFTER_LOOK = 2.4;
const FLOURISHES: readonly OneShot[] = ['stepover', 'wave', 'roulette'];

const WALL_COLOR = 0x8b8984;
const MASONRY = 0x7b7876;
const COURT = 0x44545c;
const ROAD = 0x35343d;
const CHALK = 0xcfcdc2;
const STEEL = 0x2b2c36;
const PAPER = 0xa79f8b;
const PAPER_RED = 0x9c3a2b;
const PAPER_NAVY = 0x2a2d42;
const WINDOW_LIT = 0xffc878;
/** Lit windows are this many times brighter than their colour: they glow through the haze. */
const WINDOW_GAIN = 1.1;

/* ------------------------------------------------------------------ */
/* Large surfaces                                                      */
/* ------------------------------------------------------------------ */

/** Horizontal rectangle facing up. */
function flat(b: MeshBuilder, x0: number, x1: number, z0: number, z1: number, y: number): void {
  b.quad(x0, y, z1, x1, y, z1, x1, y, z0, x0, y, z0);
}

interface SetPiece {
  name: string;
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  casts: boolean;
}

/**
 * The large surfaces, one mesh per material: each says what it is made of and gets its
 * normal, roughness and ambient-occlusion detail from mat(), projected in world space.
 */
function buildSurfaces(): SetPiece[] {
  const pieces: SetPiece[] = [];
  const surface = (name: string, color: number, kind: Surface, casts: boolean, fill: (b: MeshBuilder) => void): void => {
    const b = new MeshBuilder();
    fill(b);
    pieces.push({ name, geometry: b.build({ noColor: true }), material: mat(color, { surface: kind }), casts });
  };

  surface('road', ROAD, 'asphalt', false, (b) => flat(b, -160, 90, -122, WALL_Z, 0));
  surface('court', COURT, 'asphalt', false, (b) => flat(b, CAGE_X0, 10, WALL_Z, 14, 0.006));
  surface('wall', WALL_COLOR, 'concrete', false, (b) => {
    b.box((WALL_X0 + WALL_X1) / 2, WALL_H / 2, WALL_Z - 0.15, WALL_X1 - WALL_X0, WALL_H, 0.3);
  });
  surface('masonry', MASONRY, 'concrete', true, (b) => {
    b.box((PILLAR_X0 + WALL_X0) / 2, WALL_H / 2 + 0.1, PILLAR_Z - 0.4, WALL_X0 - PILLAR_X0, WALL_H + 0.2, 0.8);
    b.box((CAGE_X0 + PILLAR_X0) / 2, CAGE_WALL_H / 2, CAGE_Z, PILLAR_X0 - CAGE_X0, CAGE_WALL_H, 0.2);
    // The plinth, with a worn edge.
    b.loft(
      [
        [0, STAGE_R, STAGE_R],
        [STAGE_H - 0.018, STAGE_R, STAGE_R],
        [STAGE_H, STAGE_R - 0.02, STAGE_R - 0.02],
      ],
      { sides: 48, phase: 0, capBottom: false },
    );
  });
  return pieces;
}

/* ------------------------------------------------------------------ */
/* The crew's paint                                                    */
/* ------------------------------------------------------------------ */

/** What the crew wrote, as large as the wall allows: "solid!", what people shout at a good shot. */
const SHOUT = ['PA', 'DU'] as const;
const SHOUT_CAP = 1.2;
const SHOUT_Y = 1.0;
/** The character stands in the gap, so nothing is written behind the head and the shoulders. */
const SHOUT_GAP: readonly [number, number] = [-0.31, 0.39];

/**
 * The coat and the lettering, one mesh each. Their colours come from the shirt and change
 * while the player edits the character, so they carry no colour of their own.
 */
function buildCrewPaint(): { coat: THREE.BufferGeometry; letters: THREE.BufferGeometry } {
  const coat = new MeshBuilder();
  const at = onWall(0, 0, WALL_Z + 0.004);
  const passes = 16, pitch = 0.245;
  for (let i = 0; i < passes; i++) {
    const t = i / (passes - 1);
    // Leaning passes, each begun and ended where the arm happened to be.
    const x = -1.74 + i * pitch;
    const top = 2.66 + 0.1 * Math.sin(i * 1.9) + 0.13 * hash(i, 3) - (t > 0.86 ? 0.5 : 0) - (t < 0.08 ? 0.42 : 0);
    const foot = 0.74 + 0.1 * Math.sin(i * 2.3 + 1) - 0.14 * hash(i, 4) + (t < 0.15 ? 0.3 : 0);
    stroke(coat, at, x - 0.1, foot, x + 0.1, top, 0.262, i * 3.1, 0.07, i < 2 || i > 13 ? 0.7 : 0.22);
  }
  // Runs where the roller was too wet.
  for (const [x, y, len] of [[-1.28, 0.78, 0.34], [-0.86, 0.72, 0.2], [0.72, 0.68, 0.42], [1.14, 0.76, 0.24], [1.62, 0.86, 0.36]]) {
    drip(coat, at, x, y, len, 0.022);
  }
  speckle(coat, at, 0.05, 1.68, 2.0, 1.08, 210, 0.02, 11);
  // The council's sign, answered: the first word is rolled over (see buildSet).
  const over = onWall(SIGN_X, SIGN_Y, WALL_Z + 0.016);
  stroke(coat, over, -0.04, 0.33, 1.08, 0.4, 0.062, 71, 0.05, 0);
  drip(coat, over, 0.3, 0.33, 0.15, 0.012);
  drip(coat, over, 0.78, 0.36, 0.1, 0.012);

  // The middle of the court, rolled in the same paint and half worn away again.
  const court = onGround(0, 0, 0.009);
  for (let i = 0; i < 24; i++) {
    const y = -1.72 + i * 0.15;
    const reach = Math.sqrt(Math.max(0, 1.84 * 1.84 - y * y));
    // Nothing under the plinth, and bare court wherever boots have been.
    const hidden = Math.sqrt(Math.max(0, 0.95 * 0.95 - y * y));
    for (let x = -reach, k = 0; x < reach - 0.1; k++) {
      const len = Math.min(0.16 + 0.75 * hash(i, k + 50), reach - x);
      const bare = hash(Math.floor(i / 2), k + 7) < 0.42;
      if (!bare && (x + len < -hidden || x > hidden)) stroke(coat, court, x, y, x + len, y, 0.15, i * 7 + k, 0.05);
      else if (!bare && x < -hidden) stroke(coat, court, x, y, -hidden, y, 0.15, i * 7 + k, 0.05);
      else if (!bare && x + len > hidden) stroke(coat, court, hidden, y, x + len, y, 0.15, i * 7 + k, 0.05);
      x += len + (bare ? 0 : 0.03);
    }
  }

  const letters = new MeshBuilder();
  const on = onWall(0, SHOUT_Y, WALL_Z + 0.008);
  const left = SHOUT_GAP[0] - textWidth(SHOUT[0], SHOUT_CAP);
  const right = SHOUT_GAP[1] + lettering(letters, on, SHOUT[1], SHOUT_GAP[1], 0, SHOUT_CAP);
  lettering(letters, on, SHOUT[0], left, 0, SHOUT_CAP);
  for (const [x, len] of [[left + 0.09, 0.3], [left + 0.19, 0.12], [-0.95, 0.2], [0.47, 0.16], [right - 0.3, 0.26], [right - 0.5, 0.1]]) {
    drip(letters, on, x, 0.01, len, 0.018);
  }
  return { coat: coat.build({ noColor: true }), letters: letters.build({ noColor: true }) };
}

/* ------------------------------------------------------------------ */
/* Everything else painted, pasted or standing there                   */
/* ------------------------------------------------------------------ */

const SIGN_X = -1.78;
const SIGN_Y = 2.34;

type Sheet = 'kaki' | 'final' | 'panna';

/** A match poster, 0.44 x 0.62 m, printed in two colours. `torn` takes a corner off. */
function poster(b: MeshBuilder, x: number, y: number, z: number, turn: number, kind: Sheet, torn: 'none' | 'top' | 'side' | 'half'): void {
  const W = 0.44, H = 0.62;
  const sheet = onWall(x, y, z, turn);
  const ink = onWall(x, y, z + 0.003, turn);
  const ground = kind === 'final' ? PAPER_NAVY : PAPER;
  const top = torn === 'half' ? H * 0.5 : H;
  const outline: [number, number][] = [[0, 0], [W, 0]];
  if (torn === 'side') outline.push([W, 0.13], [W - 0.05, 0.17], [W - 0.03, 0.22], [W - 0.07, 0.27], [W, 0.31]);
  if (torn === 'half') outline.push([W, top - 0.06], [W * 0.82, top - 0.02], [W * 0.66, top - 0.07], [W * 0.4, top + 0.02], [W * 0.22, top - 0.03], [0, top + 0.05]);
  else if (torn === 'top') outline.push([W, H - 0.19], [W - 0.05, H - 0.15], [W - 0.07, H - 0.07], [W - 0.14, H - 0.05], [W - 0.17, H], [0, H]);
  else outline.push([W, H], [0, H]);
  // The white core of the paper shows along a tear.
  b.color(0xb9b3a4);
  if (torn !== 'none') shape(b, onWall(x + 0.008, y + 0.008, z - 0.002, turn), outline);
  b.color(ground);
  shape(b, sheet, outline);

  if (kind === 'kaki') {
    // "Looking for a mate": kaki is the friend you play with.
    b.color(PAPER_RED);
    rect(b, ink, 0.03, 0.03, W - 0.03, 0.14);
    b.color(PAPER);
    centred(b, onWall(x, y, z + 0.006, turn), 'SABTU 5 PTG', W / 2, 0.06, 0.05);
    b.color(PAPER_NAVY);
    centred(b, ink, '3 LAWAN 3', W / 2, 0.175, 0.068);
    if (top === H) {
      centred(b, ink, 'KAKI', W / 2, 0.275, 0.135, W - 0.08);
      b.color(PAPER_RED);
      centred(b, ink, 'CARI', W / 2 - 0.05, 0.445, 0.1);
    }
  } else if (kind === 'final') {
    b.color(PAPER_RED);
    rect(b, ink, 0, 0.205, W, 0.3);
    b.color(PAPER);
    centred(b, ink, 'DI BAWAH JEJAMBAT', W / 2, 0.05, 0.036, W - 0.08);
    centred(b, ink, 'MASUK PERCUMA', W / 2, 0.115, 0.045);
    centred(b, onWall(x, y, z + 0.006, turn), 'GENG BESI', W / 2, 0.222, 0.062);
    if (top === H) centred(b, ink, 'FINAL', W / 2, 0.38, 0.16, W - 0.08);
  } else {
    b.color(PAPER_NAVY);
    rect(b, ink, 0, 0, W, 0.05);
    centred(b, ink, 'MALAM INI', W / 2, 0.085, 0.07);
    b.color(PAPER_RED);
    centred(b, ink, 'PANNA', W / 2, 0.2, 0.12, W - 0.08);
    if (top === H) {
      b.color(PAPER_NAVY);
      b.transform(null);
      const ring = onWall(x + W / 2 - 0.02, y + 0.455, z + 0.003, turn);
      for (let i = 0; i < 10; i++) {
        const a0 = (i / 10) * Math.PI * 2, a1 = ((i + 1) / 10) * Math.PI * 2;
        shape(b, ring, [[0, 0], [Math.cos(a0) * 0.085, Math.sin(a0) * 0.085], [Math.cos(a1) * 0.085, Math.sin(a1) * 0.085]]);
      }
      b.color(PAPER);
      const spot5: [number, number][] = [];
      for (let i = 0; i < 5; i++) spot5.push([Math.sin((i / 5) * Math.PI * 2) * 0.034, Math.cos((i / 5) * Math.PI * 2) * 0.034]);
      shape(b, onWall(x + W / 2 - 0.02, y + 0.455, z + 0.006, turn), spot5);
    }
  }
}

/** The lamp head, built looking along +Z at the origin. */
function lampMatrix(): THREE.Matrix4 {
  return new THREE.Matrix4().lookAt(LAMP_AIM, LAMP, new THREE.Vector3(0, 1, 0)).setPosition(LAMP);
}

/**
 * Everything painted or pasted on the surfaces (`painted`) and everything standing in front
 * of them (`props`), as two vertex-coloured meshes. Only the props cast shadows: paint lies a
 * few millimetres off its wall and would shadow it.
 */
function buildSet(): { painted: THREE.BufferGeometry; props: THREE.BufferGeometry } {
  const b = new MeshBuilder();
  const p = new MeshBuilder();

  /* The council's sign: NO BALL GAMES. The crew rolled over the "no" (see buildCrewPaint). */
  const plate = onWall(SIGN_X, SIGN_Y, WALL_Z + 0.008);
  const print = onWall(SIGN_X, SIGN_Y, WALL_Z + 0.012);
  p.color(0xb9b6a9);
  rect(p, plate, -0.06, -0.06, 1.1, 0.52);
  p.color(0x1f2029);
  centred(p, print, 'DILARANG', 0.52, 0.28, 0.18, 1.04);
  centred(p, print, 'MAIN BOLA', 0.52, 0.01, 0.22, 1.04);

  /* Flyposting, left and right of the legs. */
  const z = WALL_Z + 0.012;
  poster(p, -1.9, 0.28, z, 0.02, 'final', 'side');
  poster(p, -1.43, 0.25, z + 0.006, -0.03, 'kaki', 'none');
  poster(p, -0.97, 0.29, z, 0.015, 'panna', 'half');
  poster(p, 0.8, 0.27, z, -0.02, 'kaki', 'top');
  poster(p, 1.27, 0.24, z + 0.006, 0.03, 'panna', 'none');
  poster(p, 1.75, 0.28, z, -0.01, 'final', 'half');

  /* Court paint that boots have worn: the back line, the circle and the halfway line. */
  p.color(CHALK);
  const court = onGround(0, 0, 0.012);
  wornLine(p, court, (t) => [lerp(-9, 8.6, t), 2.2], 0.085, 130, 5);
  wornLine(p, court, (t) => [Math.sin(t * Math.PI * 2) * 1.9, Math.cos(t * Math.PI * 2) * 1.9], 0.085, 90, 9);
  wornLine(p, court, (t) => [0, lerp(-1.9, -4, t)], 0.085, 14, 13);
  wornLine(p, court, (t) => [0, lerp(1.9, 2.2, t)], 0.085, 3, 15);

  /* The name of the place, stencilled round the plinth. */
  p.color(CHALK);
  centred(p, onDrum(STAGE_R + 0.005, 0), 'TAMAN HARMONI', -0.03, 0.026, 0.078);

  /* Cage: posts and rails. The chain-link is a separate textured mesh. */
  b.color(STEEL);
  for (let x = PILLAR_X0 - 0.08, i = 0; x > CAGE_X0; x -= 2.3, i++) {
    b.box(x, (CAGE_H + CAGE_WALL_H) / 2, CAGE_Z, 0.075, CAGE_H - CAGE_WALL_H, 0.075);
  }
  for (const y of [CAGE_WALL_H + 0.06, 2.06]) {
    b.box((CAGE_X0 + PILLAR_X0) / 2, y, CAGE_Z, PILLAR_X0 - CAGE_X0, 0.045, 0.045);
  }

  /* Floodlight: arm, head, visor, and its cable along the wall. */
  b.color(0x23242d);
  b.beam(WALL_X0 - 0.2, LAMP.y + 0.34, PILLAR_Z - 0.02, LAMP.x, LAMP.y + 0.12, LAMP.z - 0.05, 0.05);
  const head = lampMatrix();
  b.transform(head);
  b.box(0, 0, -0.02, 0.46, 0.3, 0.13);
  b.box(0, 0.17, 0.07, 0.48, 0.02, 0.2);
  for (let i = -2; i <= 2; i++) b.box(i * 0.09, 0, -0.11, 0.02, 0.26, 0.07);
  b.transform(null);

  /* Drain pipe with its clamps. */
  b.color(0x6d6a68);
  b.loft(
    [
      [0, 0.05, 0.05, 2.34, WALL_Z + 0.07],
      [WALL_H, 0.05, 0.05, 2.34, WALL_Z + 0.07],
    ],
    { sides: 7, phase: 0, capBottom: false, capTop: false },
  );
  b.color(0x3f3e42);
  for (const y of [0.55, 2.1]) b.box(2.34, y, WALL_Z + 0.05, 0.16, 0.05, 0.1);

  /* A plastic stool from the mamak stall, somebody's iced tea in a bag on it, slippers below. */
  const sx = 1.72, sz = -2.2;
  b.color(0x2c6a86);
  for (const [dx, dz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    b.tbox([
      [0, 0.03, 0.03, sx + dx * 0.15, sz + dz * 0.15],
      [0.4, 0.035, 0.035, sx + dx * 0.115, sz + dz * 0.115],
    ], { capBottom: false });
  }
  b.tbox([
    [0.33, 0.145, 0.145, sx, sz],
    [0.41, 0.15, 0.15, sx, sz],
    [0.43, 0.14, 0.14, sx, sz],
  ]);
  b.color(0xb9764a);
  b.loft([[0.43, 0.035, 0.035, sx - 0.03, sz], [0.47, 0.055, 0.05, sx - 0.03, sz], [0.55, 0.03, 0.03, sx - 0.03, sz], [0.6, 0.035, 0.03, sx - 0.03, sz]], { sides: 7 });
  b.color(0xc9503e);
  b.beam(sx - 0.03, 0.53, sz, sx + 0.02, 0.69, sz + 0.02, 0.012);
  for (const [dx, dz, turn] of [[-0.42, 0.3, 0.3], [-0.27, 0.36, 0.05]]) {
    b.transform(new THREE.Matrix4().makeRotationY(turn).setPosition(sx + dx, 0, sz + dz));
    b.color(0x24343f);
    b.loft([[0.008, 0.05, 0.13], [0.03, 0.05, 0.13]], { sides: 10, power: 2.6, phase: 0 });
    b.color(CHALK);
    b.beam(-0.04, 0.03, 0.0, 0, 0.055, 0.06, 0.012);
    b.beam(0.04, 0.03, 0.0, 0, 0.055, 0.06, 0.012);
  }
  b.transform(null);

  return { painted: p.build(), props: b.build() };
}

/** Chain-link of the cage: one quad with the tiling net texture. */
function buildCageNet(): THREE.BufferGeometry {
  const x0 = CAGE_X0, x1 = PILLAR_X0, y0 = CAGE_WALL_H, y1 = CAGE_H, z = CAGE_Z;
  const k = 1 / (0.09 * Math.SQRT2);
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
/* The lid                                                             */
/* ------------------------------------------------------------------ */

/** Cast-iron cover: a rim, a grid of studs worn bright by shoes, two lifting slots. */
function buildLid(): THREE.BufferGeometry {
  const b = new MeshBuilder();
  const base = 0x4b4d55, worn = 0x7d7c7c, rim = 0x63646a, dark = 0x26272f;
  const y = STAGE_H;
  // The gap round it, then the plate.
  b.color(dark).disc(0, y + 0.001, 0, LID_R + 0.025, 40);
  b.color(base).disc(0, y + 0.003, 0, LID_R, 40);
  b.color(rim).annulus(0, y + 0.005, 0, LID_R - 0.075, LID_R, 40);
  const pitch = 0.098, half = 0.033;
  const reach = LID_R - 0.1;
  for (let i = -8; i <= 8; i++) {
    for (let j = -8; j <= 8; j++) {
      const x = (i + 0.5 * (j & 1)) * pitch, z = j * pitch * 0.9;
      const r = Math.hypot(x, z);
      if (r + half * 1.3 > reach) continue;
      // Shoes polish the middle; the rest keeps its dirt.
      b.color(mixColor(rim, worn, (1 - r / reach) * 0.7 + 0.5 * hash(i + 40, j)));
      b.quad(x - half, y + 0.006, z, x, y + 0.006, z + half, x + half, y + 0.006, z, x, y + 0.006, z - half);
    }
  }
  b.color(dark);
  for (const s of [-1, 1]) b.box(s * (LID_R - 0.15), y + 0.005, 0, 0.05, 0.006, 0.12);
  return b.build();
}

/* ------------------------------------------------------------------ */
/* Dirt: dark, see-through, over paint and concrete alike               */
/* ------------------------------------------------------------------ */

function buildGrime(): THREE.BufferGeometry {
  const b = new MeshBuilder();
  const K = 0xffffff; // the material is black: only the strength counts
  const wall = onWall(0, 0, WALL_Z + 0.022);
  const pillar = onWall(0, 0, PILLAR_Z + 0.004);
  const ground = onGround(0, 0, 0.016);

  /* Joints of the formwork, and the holes its ties left. */
  b.color(K, 0.42);
  for (const y of [0.92, 2.14, 3.36]) rect(b, wall, WALL_X0, y - 0.008, 7, y + 0.008);
  for (let x = WALL_X0 + 1.22, i = 0; x < 7; x += 1.83, i++) {
    rect(b, wall, x - 0.007, 0, x + 0.007, WALL_H);
  }
  b.color(K, 0.6);
  for (let x = WALL_X0 + 0.32; x < 4; x += 0.61) {
    for (const y of [0.62, 1.53, 2.75]) {
      const ring: [number, number][] = [];
      for (let i = 0; i < 7; i++) ring.push([x + Math.cos(i * 0.9) * 0.021, y + Math.sin(i * 0.9) * 0.021]);
      shape(b, wall, ring);
    }
  }
  /* Every other panel came out darker than its neighbours. */
  [[0, 0.92], [0.92, 2.14], [2.14, 3.36]].forEach(([y0, y1], row) => {
    for (let i = row % 2; i < 4; i += 2) {
      const x0 = Math.max(WALL_X0, WALL_X0 + 1.22 + (i - 1) * 1.83), x1 = WALL_X0 + 1.22 + i * 1.83;
      fadeUp(b, wall, x0, y0, x1, y1, K, 0.1 + 0.16 * hash(i, row), 0.1 + 0.12 * hash(i + 9, row));
    }
  });

  /* Rain: streaks from the top and below the joints, damp at the foot. */
  for (let i = 0; i < 34; i++) {
    const x = WALL_X0 + 0.05 + hash(i, 61) * 4.9;
    const from = hash(i, 62) < 0.6 ? 3.4 : hash(i, 63) < 0.5 ? 2.14 : 0.92;
    const len = 0.3 + 1.1 * hash(i, 64), w = 0.02 + 0.075 * hash(i, 65);
    fadeUp(b, wall, x - w, Math.max(0.01, from - len), x + w, from, K, 0, 0.2 + 0.28 * hash(i, 66));
  }
  for (let i = 0; i < 9; i++) {
    const x = PILLAR_X0 + 0.03 + i * 0.052, w = 0.015 + 0.03 * hash(i, 71);
    fadeUp(b, pillar, x - w * 0.5, 3 - 0.7 - 1.3 * hash(i, 72), x + w, 3.3, K, 0, 0.5 * hash(i, 73) + 0.15);
  }
  fadeUp(b, wall, WALL_X0, 0, 7, 0.5, K, 0.85, 0);
  fadeUp(b, pillar, PILLAR_X0, 0, WALL_X0, 0.9, K, 0.9, 0);
  /* The low wall under the cage loses the light toward the menu. */
  fadeAcross(b, onWall(0, 0, CAGE_Z + 0.104), -6.5, 0, PILLAR_X0, CAGE_WALL_H, K, 1, 0.35);
  b.color(K, 1);
  rect(b, onWall(0, 0, CAGE_Z + 0.104), -14, 0, -6.5, CAGE_WALL_H);
  /* The corner behind the pillar. */
  fadeAcross(b, wall, WALL_X0, 0, WALL_X0 + 0.3, WALL_H, K, 0.55, 0);
  /* The far end of the wall falls off into the dark. */
  fadeAcross(b, wall, 1.5, 0, 3.1, WALL_H, K, 0, 0.7);
  b.color(K, 0.7);
  rect(b, wall, 3.1, 0, 7, WALL_H);

  /* Court: the foot of the wall, the plinth's own shade, and a falling light toward the menu. */
  fadeUp(b, ground, CAGE_X0, 2.1, 7, 3, K, 0, 0.75);
  const ring = 1.95, sides = 32;
  for (let i = 0; i < sides; i++) {
    const a0 = (i / sides) * Math.PI * 2, a1 = ((i + 1) / sides) * Math.PI * 2;
    const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
    const p = ground(c0 * STAGE_R, s0 * STAGE_R), q = ground(c1 * STAGE_R, s1 * STAGE_R);
    const r = ground(c1 * ring, s1 * ring), s = ground(c0 * ring, s0 * ring);
    b.gradQuad(s[0], s[1], s[2], r[0], r[1], r[2], q[0], q[1], q[2], p[0], p[1], p[2], K, K, 0.5, 0.95);
  }
  fadeAcross(b, ground, -4.4, -4, -1.5, 3, K, 1, 0);
  b.color(K, 1);
  rect(b, ground, -12, -4, -4.4, 3);

  /* Oil, patches, cracks. */
  spot(b, ground, 1.75, -0.35, 0.42, 0.3, K, 0.55);
  spot(b, ground, -1.45, 1.35, 0.5, 0.26, K, 0.5);
  spot(b, ground, 1.35, 1.35, 0.34, 0.2, K, 0.4);
  b.color(K, 0.6);
  crack(b, ground, 1.05, -0.5, -0.35, 1.9, 0.028, 3);
  crack(b, ground, 1.7, -0.72, -1.3, 0.8, 0.018, 4);
  crack(b, ground, -1.1, 0.5, 2.5, 1.5, 0.026, 8);
  crack(b, wall, 1.32, 2.14, 1.2, 0.9, 0.02, 21);
  crack(b, wall, 0.95, 0.92, -1.1, 0.5, 0.016, 23);

  /* Dirt at the foot of the plinth. */
  const drum = onDrum(STAGE_R + 0.008, 0);
  for (let i = 0; i < 24; i++) {
    const x = -1.5 + i * 0.125;
    fadeUp(b, drum, x, 0, x + 0.125, 0.06, K, 0.7, 0);
  }
  return b.build({ alpha: true });
}

/* ------------------------------------------------------------------ */
/* Far scenery: unlit silhouettes that haze with distance               */
/* ------------------------------------------------------------------ */

/**
 * `dark` is what stands beyond the cage; `lit` is what shines (windows, and the glass of the
 * floodlight): unlit colours above white, so they bloom on high quality.
 */
function buildSilhouettes(): { dark: THREE.BufferGeometry; lit: THREE.BufferGeometry } {
  const b = new MeshBuilder();
  const lit = new MeshBuilder();
  /** Vertical rectangle facing +Z, shaded from the bottom colour to the top colour. */
  const card = (x0: number, x1: number, y0: number, y1: number, z: number, bottom: number, top: number): void => {
    b.gradQuad(x0, y0, z, x1, y0, z, x1, y1, z, x0, y1, z, bottom, top);
  };
  const tri = (ax: number, ay: number, bx: number, by: number, cx: number, cy: number, z: number): void => {
    const cross = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    if (cross >= 0) b.tri(ax, ay, z, bx, by, z, cx, cy, z);
    else b.tri(ax, ay, z, cx, cy, z, bx, by, z);
  };

  /* The block of flats behind the cage: open corridors, doors, washing on poles. */
  const z = -30, x1 = -13.1, x0 = -74, storey = 2.9, storeys = 6;
  card(x0, x1, 0, storey * storeys, z, 0x2a2434, 0x322a3e);
  card(x1 - 2.6, x1, 0, storey * storeys + 1.4, z + 0.3, 0x241f2e, 0x2b2436); // stairwell
  const washing = [0x5a5168, 0x46526a, 0x664758, 0x625d5c];
  for (let f = 0; f < storeys; f++) {
    const y = f * storey;
    b.color(0x1b1724);
    b.quad(x0, y + 1.15, z + 0.1, x1 - 2.6, y + 1.15, z + 0.1, x1 - 2.6, y + 2.55, z + 0.1, x0, y + 2.55, z + 0.1);
    for (let x = x1 - 4.4, i = 0; x > x0; x -= 3.1, i++) {
      b.color(0x322a3e);
      b.quad(x - 0.16, y + 1.1, z + 0.2, x + 0.16, y + 1.1, z + 0.2, x + 0.16, y + 2.6, z + 0.2, x - 0.16, y + 2.6, z + 0.2);
      const r = hash(i, f + 3);
      if (r < 0.16) {
        // Few are at home with the light on: this side has to stay quiet under the menu.
        lit.color(WINDOW_LIT, 1, WINDOW_GAIN * (0.3 + 0.3 * hash(i, f)));
        lit.quad(x + 1.0, y + 1.15, z + 0.15, x + 1.75, y + 1.15, z + 0.15, x + 1.75, y + 2.3, z + 0.15, x + 1.0, y + 2.3, z + 0.15);
      } else if (r > 0.45 && f > 0) {
        b.color(0x1b1724);
        b.box(x + 1.5, y + 1.0, z + 0.9, 1.9, 0.05, 0.05);
        for (let k = 0; k < 4; k++) {
          if (hash(i * 5 + k, f) < 0.25) continue;
          b.color(washing[(i + k + f) % washing.length]);
          const wx = x + 0.72 + k * 0.45, len = 0.45 + 0.35 * hash(k, i + f);
          b.quad(wx, y + 1.0 - len, z + 0.95, wx + 0.36, y + 1.0 - len, z + 0.95, wx + 0.36, y + 1.0, z + 0.95, wx, y + 1.0, z + 0.95);
        }
      }
    }
  }

  /* Between the flats and the pillar: the last of the light, a minaret, palms. */
  const far = -58, mx = -21.4;
  card(mx - 0.5, mx + 0.5, 0, 9.4, far, 0x6d4560, 0x4d3350);
  b.color(0x4d3350);
  b.quad(mx - 0.8, 7.4, far + 0.1, mx + 0.8, 7.4, far + 0.1, mx + 0.8, 7.8, far + 0.1, mx - 0.8, 7.8, far + 0.1);
  for (let i = 0; i < 8; i++) {
    const a0 = (i / 8) * Math.PI, a1 = ((i + 1) / 8) * Math.PI;
    const at = (a: number): [number, number] => [mx + Math.cos(a) * 0.62, 9.4 + Math.pow(Math.sin(a), 0.75) * 0.95];
    tri(mx, 9.4, ...at(a0), ...at(a1), far);
  }
  tri(mx - 0.05, 10.2, mx + 0.05, 10.2, mx, 11.2, far);
  card(-30, -12, 0, 3.2, far + 0.5, 0x6d4560, 0x573a57);
  const palm = (x: number, zp: number, h: number, lean: number): void => {
    const ink = 0x2b2136;
    b.gradQuad(x - 0.15, 0, zp, x + 0.15, 0, zp, x + lean + 0.1, h, zp, x + lean - 0.1, h, zp, ink, ink);
    b.color(ink);
    const cx = x + lean;
    for (let i = 0; i < 9; i++) {
      const a = -0.35 + (i / 8) * (Math.PI + 0.7);
      const len = 2.0 + 0.5 * hash(x, i);
      const droop = 0.55 + 0.9 * (1 - Math.abs(Math.sin(a)));
      const nx = -Math.sin(a) * 0.24, ny = Math.cos(a) * 0.24;
      tri(cx + nx, h + ny + 0.1, cx - nx, h - ny + 0.1, cx + Math.cos(a) * len, h + Math.sin(a) * len * 0.8 - droop, zp);
    }
  };
  palm(-13.3, -34, 5.4, 0.5);

  /* Hills on the horizon: far enough to be pure haze, they give the sky an edge to end on. */
  const zh = -125;
  const hill = (x: number): number => 5 + 3.4 * Math.sin(x * 0.031 + 1.3) + 2 * Math.sin(x * 0.071 + 0.4);
  for (let x = -230; x < 130; x += 10) {
    const h0 = hill(x), h1 = hill(x + 10);
    b.color(0xa06a80);
    b.gradQuad(x, -2, zh, x + 10, -2, zh, x + 10, Math.min(h0, h1), zh, x, Math.min(h0, h1), zh, 0xc98a80, 0xa06a80);
    if (h1 > h0) b.tri(x, h0, zh, x + 10, h0, zh, x + 10, h1, zh);
    else b.tri(x, h1, zh, x + 10, h1, zh, x, h0, zh);
  }

  /* The glass of the floodlight. */
  lit.color(0xfff0cf, 1, EMISSIVE_GLOW);
  lit.transform(lampMatrix());
  lit.box(0, 0, 0.052, 0.4, 0.24, 0.016);
  lit.transform(null);

  return { dark: b.build(), lit: lit.build() };
}

/* ------------------------------------------------------------------ */
/* Additive glows: what the floodlight does to the air and the wall     */
/* ------------------------------------------------------------------ */

function buildGlow(): THREE.BufferGeometry {
  const b = new MeshBuilder();
  const warm = 0xffcf96;
  const wall = onWall(0, 0, WALL_Z + 0.03);
  // Raking light: hottest next to the lamp, and a broad pool behind the head.
  spot(b, wall, -1.75, 2.75, 1.1, 0.9, warm, 0.16, 24);
  spot(b, wall, 0.05, 1.75, 1.35, 1.15, warm, 0.16, 24);
  // The pool on the court.
  spot(b, onGround(0, 0, 0.03), 0.2, 0.0, 2.3, 1.9, warm, 0.16, 28);
  return b.build({ alpha: true });
}

/* ------------------------------------------------------------------ */
/* The scene                                                           */
/* ------------------------------------------------------------------ */

const _toCourt = new THREE.Vector3();

/** Everything enter() creates, so exit() can free it. */
interface Live {
  stage: THREE.Group;
  turntable: THREE.Group;
  coat: THREE.Mesh;
  letters: THREE.Mesh;
  rig: CharacterRig;
  ball: BallRig;
  lights: LightRig;
  fill: THREE.DirectionalLight;
  flood: THREE.DirectionalLight;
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
    L.stage.removeFromParent();
    L.lights.dispose();
    L.fill.removeFromParent();
    L.fill.dispose();
    L.flood.removeFromParent();
    L.flood.dispose();
  }

  /** The wall belongs to the crew: repaint it in the colour of the shirt. */
  function repaint(look: CharacterLook, coat: THREE.Mesh, letters: THREE.Mesh): void {
    const paint = crewPaint(look);
    coat.material = mat(paint.coat, { surface: 'concrete' });
    letters.material = mat(paint.letters, { surface: 'concrete' });
  }

  function enter(params: ShowcaseParams): void {
    teardown();

    // Sky, haze, image-based light and the sun are the shared ones, in the evening preset.
    // The sun stays where the preset puts it (low, from the front right of the stage), so
    // the sky, the light shafts and the shadows on the court all agree.
    setupSky(scene, 'evening', 30, 150);
    const lights = addLights(scene, { preset: 'evening', shadowRadius: 6 });
    lights.setFocus(0, -0.5);
    // One cool fill from the other side, without shadows. The evening key is strongly
    // orange, and on its own it turns blue and green kits grey in the character creator.
    // On the cel shader it also draws a second, cool tone band and rim on the shadow side.
    const fill = new THREE.DirectionalLight(0xbcd2ff, 1.1);
    fill.position.set(-6, 5, 8);
    fill.castShadow = false;
    scene.add(fill);
    // The floodlight on the pillar, from behind the character's shoulder: a hard edge of
    // light down one side of the figure. It faces away from the wall, so it cannot wash it out.
    const flood = new THREE.DirectionalLight(0xfff1d8, 2.8);
    flood.position.set(-4.5, 4, -7);
    flood.castShadow = false;
    scene.add(flood);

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
      mesh.castShadow = piece.casts;
      mesh.receiveShadow = true;
    }

    const crew = buildCrewPaint();
    const coat = addMesh(crew.coat, SET_MAT);
    coat.name = 'crew-coat';
    coat.receiveShadow = true;
    const letters = addMesh(crew.letters, SET_MAT);
    letters.name = 'crew-letters';
    letters.receiveShadow = true;
    repaint(params.look, coat, letters);

    const set = buildSet();
    const painted = addMesh(set.painted, SET_MAT);
    painted.name = 'set-painted';
    painted.receiveShadow = true;
    const props = addMesh(set.props, SET_MAT);
    props.name = 'set-props';
    props.castShadow = true;
    props.receiveShadow = true;

    const net = addMesh(buildCageNet(), netMaterial(0x34323f));
    net.name = 'cage-net';
    net.renderOrder = 1;

    const grime = addMesh(buildGrime(), BLOB_MAT);
    grime.name = 'grime';

    const glow = addMesh(buildGlow(), GLOW_MAT);
    glow.name = 'glow';
    glow.renderOrder = 2;

    const flare = new THREE.Sprite(glowSpriteMaterial(0xffdcae, 1.4));
    flare.position.copy(LAMP).addScaledVector(_toCourt.subVectors(LAMP_AIM, LAMP).normalize(), 0.12);
    flare.scale.setScalar(1.5);
    flare.renderOrder = 3;
    stage.add(flare);

    const turntable = new THREE.Group();
    turntable.name = 'turntable';
    stage.add(turntable);
    const lid = addMesh(buildLid(), SET_MAT, turntable);
    lid.name = 'lid';
    lid.receiveShadow = true;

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

    live = { stage, turntable, coat, letters, rig, ball, lights, fill, flood, owned };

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
    repaint(look, live.coat, live.letters);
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
