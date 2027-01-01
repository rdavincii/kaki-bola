/**
 * Taman Harmoni: the static town. Built once from the master plan in
 * src/data/locations.ts, merged into one mesh per material, and kept between visits.
 *
 * Map reminder: x grows east, z grows south. Ground is y = 0.
 *
 *   north  school + field | bus terminus | rival cage under the flyover
 *          ---------------- Jalan Sekolah (z = -18.5) ----------------
 *          shops | houses | surau | houses | flats
 *          shops | mamak  |  Gelanggang Taman  | park | kampung house
 *          ------------- Jalan Harmoni 1 (z = 45) ------ park path ---
 *   south  terrace houses (home) and the back lane
 */
import * as THREE from 'three';
import { PALETTE } from '../core/gfx';
import { Batcher, type BatchStats } from './batch';
import { frame, shopRow, terraceRow } from './buildings';
import { ColliderWorld } from './collide';
import {
  CAMERA_CLEAR,
  aircon,
  bananaTree,
  bench,
  bikes,
  bin,
  bunting,
  bush,
  car,
  cat,
  clothesLine,
  crate,
  crossingBeacon,
  drum,
  fence,
  hedge,
  lamp,
  palm,
  pot,
  powerLine,
  rainTree,
  rng,
  shade,
  signPost,
  stall,
  tableSet,
  tyres,
  vending,
  wall,
  waterTank,
  type Kit,
} from './props';
import { SIGNS, type SignMaterials } from './signs';
import {
  ASPHALT,
  BODY_PAINT,
  FABRIC,
  FLOOR_TILE,
  GOLD,
  METAL,
  OPENING,
  PAVING,
  PLASTIC,
  RUBBER,
  SOIL,
  TILE,
  WET,
  WOOD,
  glow,
} from './surfaces';

const P = PALETTE;
const PI = Math.PI;
const HALF_PI = Math.PI / 2;

/*
 * Ground layers, a few millimetres apart. They must all stay under 2.5 cm: the characters'
 * blob shadows (Art) sit at y = 0.025 and would vanish under anything higher. Seen from a
 * low camera, 3 mm of height is many centimetres of depth, so this does not z-fight.
 */
const Y_DIRT = 0.003;
const Y_PAVE = 0.005;
const Y_OVER = 0.008;
const Y_ROAD = 0.011;
/** Fresh tarmac patches, on the road and under its lines. */
const Y_PATCH = 0.0125;
const Y_PAINT = 0.014;
const Y_RED = 0.016;
const Y_LINE = 0.018;
const Y_TOP = 0.021;

/** The rectangle the player can never leave, whatever the colliders say. */
export const BOUNDS = { x0: -64.3, x1: 60.0, z0: -64.3, z1: 64.3 };

/** The kampung court, home of the loose football. */
export const COURT = {
  x0: -12,
  x1: 12,
  z0: 9,
  z1: 23,
  cx: 0,
  cz: 16,
  /** Goal lines sit at x = +/- lineX. */
  lineX: 10.5,
  goalW: 3,
  goalH: 2,
  goalD: 1.1,
};

/** Where the loose football waits. */
export const BALL_HOME = { x: 3.4, z: 19.4 };

/**
 * The park pond: a round sunken basin with a stone kerb, in the south-east corner of
 * Taman Permainan. The town builds the basin and its collider; the scene puts the water in
 * (createWater, shape 'disc', reflect true) with its origin at (x, 0, z).
 */
export const POND = { x: 36.6, z: 40.9, r: 3.0, level: -0.1, bedDepth: 0.55 };

/**
 * The big monsoon drain along the east edge. Shallow water runs south in it
 * (createWater, shape 'rect', reflect false, flowZ). Origin of the rig at (x, 0, z).
 * It is long enough that both ends are lost in the haze from anywhere in town.
 */
export const BIG_DRAIN = { x: 63, z: 0, width: 4.2, length: 540, level: -0.95, bedDepth: 0.25, flowZ: 0.55 };

export interface OldBall {
  id: string;
  x: number;
  z: number;
}

/** The ten hidden old footballs. Ids are saved, so never rename them. */
export const OLD_BALLS: OldBall[] = [
  { id: 'oldball_flats', x: 44.5, z: -11.5 }, // behind the flats, screened by the hedge
  { id: 'oldball_flyover', x: 54.3, z: -60.7 }, // far corner under the flyover, behind the crates
  { id: 'oldball_school', x: -19.0, z: -63.2 }, // dead end of the alley behind the school
  { id: 'oldball_canteen', x: -62.7, z: -61.6 }, // behind the school canteen
  { id: 'oldball_backlane', x: -30.8, z: 63.8 }, // end of the back lane behind the houses
  { id: 'oldball_mamak', x: -47.5, z: 14.2 }, // behind the mamak kitchen, by the gas tanks
  { id: 'oldball_wall', x: 43.9, z: 30.6 }, // behind the park practice wall
  { id: 'oldball_kampung', x: 57.8, z: 43.4 }, // in the banana grove by the big drain
  { id: 'oldball_bus', x: -9.2, z: -62.7 }, // behind the parked bus
  { id: 'oldball_shops', x: -55.7, z: 41.6 }, // far end of the shops' five-foot way
];

/** A goal mouth on the kampung court, for the kick-about. */
export interface GoalZone {
  /** x of the goal line. */
  x: number;
  /** +1: the net is on the +x side of the line. -1: on the -x side. */
  side: 1 | -1;
  z0: number;
  z1: number;
  h: number;
  depth: number;
}

export type GoalFactory = (width: number, height: number, depth: number, color?: number) => THREE.Object3D;

export interface Town {
  group: THREE.Group;
  world: ColliderWorld;
  stats: BatchStats;
  goals: GoalZone[];
  /** Per-material triangle counts, for the budget check script. */
  buckets: string[];
}

/* ------------------------------------------------------------------ */
/* Ground, roads, boundary                                             */
/* ------------------------------------------------------------------ */

function ground(k: Kit): void {
  const { b, w } = k;
  // Grass, with a square hole where the pond basin is sunk into it. Nine-patch, so no
  // quad has an edge that another quad's corner sits on.
  const xs = [-600, POND.x - POND.r, POND.x + POND.r, 60.6];
  const zs = [-600, POND.z - POND.r, POND.z + POND.r, 600];
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      if (i === 1 && j === 1) continue;
      b.flat(P.grass, xs[i], zs[j], xs[i + 1], zs[j + 1], 0);
    }
  }
  b.flat(P.grass, 65.4, -600, 600, 600, 0);

  // The big monsoon drain (longkang) along the east edge. The running water is a rig the
  // scene adds (BIG_DRAIN); this is the concrete channel it runs in.
  const D = BIG_DRAIN;
  b.flat(P.concreteDark, 60.6, -600, 65.4, 600, D.level - D.bedDepth - 0.03);
  b.box(P.concrete, 60.75, -0.75, 0, 0.3, 1.8, 1200);
  b.box(P.concrete, 65.25, -0.75, 0, 0.3, 1.8, 1200);
  // Bracing beams across the channel.
  for (let z = -78; z <= 78; z += 12) b.box(P.concrete, 63, -0.18, z, 4.2, 0.24, 0.28);
  // Yellow steel railing on the town side.
  for (let z = -66; z <= 66; z += 4) b.boxB(P.kunyit, 60.42, 0, z, 0.1, 1.12, 0.1);
  b.box(P.kunyit, 60.42, 1.08, 0, 0.08, 0.08, 132);
  b.box(P.kunyit, 60.42, 0.6, 0, 0.06, 0.06, 132);
  w.addBox(60.3, -90, 90, 90, 1.15, false);
}

/**
 * A roadside drain: a wet channel between two concrete lips, bridged by slabs. The ground
 * is one flat sheet, so the channel is drawn on it and the lips and slabs give it depth.
 * `covers` are the stretches (along its length) that are slabbed over completely:
 * shop fronts, gates, crossings. No collider: everybody steps over it.
 */
function drainRun(k: Kit, x0: number, z0: number, x1: number, z1: number, covers: readonly (readonly [number, number])[] = []): void {
  const { b } = k;
  const alongX = x1 - x0 > z1 - z0;
  const a0 = alongX ? x0 : z0;
  const a1 = alongX ? x1 : z1;
  const c = alongX ? (z0 + z1) / 2 : (x0 + x1) / 2;
  const width = alongX ? z1 - z0 : x1 - x0;
  const along = (lo: number, hi: number, off: number, wide: number, h: number): void => {
    const mid = (lo + hi) / 2;
    if (alongX) b.boxB(P.concrete, mid, 0, c + off, hi - lo, h, wide);
    else b.boxB(P.concrete, c + off, 0, mid, wide, h, hi - lo);
  };
  b.flat(P.ink, x0, z0, x1, z1, Y_PAINT, WET);
  along(a0, a1, -(width / 2 + 0.04), 0.08, 0.05);
  along(a0, a1, width / 2 + 0.04, 0.08, 0.05);
  const slab = (lo: number, hi: number): void => along(lo, hi, 0, width + 0.22, 0.065);
  // Fully covered stretches: a row of slabs with a finger-wide slot between them.
  for (const [lo, hi] of covers) {
    const n = Math.max(1, Math.round((hi - lo) / 2.4));
    const step = (hi - lo) / n;
    for (let i = 0; i < n; i++) slab(lo + i * step + 0.04, lo + (i + 1) * step - 0.04);
  }
  // Elsewhere one slab every few metres, the rest open.
  for (let t = a0 + 1.4; t + 1.7 < a1; t += 4.6) {
    let free = true;
    for (const [lo, hi] of covers) if (t < hi + 0.3 && t + 1.7 > lo - 0.3) free = false;
    if (free) slab(t, t + 1.7);
  }
}

function roads(k: Kit): void {
  const { b } = k;
  const road = (x0: number, z0: number, x1: number, z1: number): void => b.flat(P.asphalt, x0, z0, x1, z1, Y_ROAD);
  const pave = (x0: number, z0: number, x1: number, z1: number, c: number = P.concrete): void =>
    b.flat(c, x0, z0, x1, z1, Y_PAVE, PAVING);
  const line = (x0: number, z0: number, x1: number, z1: number, c: number = P.roadLine): void =>
    b.flat(c, x0, z0, x1, z1, Y_LINE);
  /** Darker rectangle where the road was dug up and patched. */
  const patch = (x0: number, z0: number, x1: number, z1: number): void => b.flat(P.black, x0, z0, x1, z1, Y_PATCH, ASPHALT);
  /** Painted kerb stone along a road edge. Low enough to run over; it is there to be seen. */
  const kerb = (x0: number, z0: number, x1: number, z1: number): void => {
    const alongX = Math.abs(x1 - x0) > Math.abs(z1 - z0);
    b.boxB(P.white, (x0 + x1) / 2, 0, (z0 + z1) / 2, alongX ? Math.abs(x1 - x0) : 0.16, 0.06, alongX ? 0.16 : Math.abs(z1 - z0));
  };
  /** Speed bump (bonggol) across a road that runs east-west: yellow with black bars. */
  const bump = (x: number, z0: number, z1: number): void => {
    b.boxB(P.kunyit, x, 0, (z0 + z1) / 2, 0.5, 0.07, z1 - z0);
    for (let z = z0 + 0.5; z < z1 - 0.6; z += 1.4) b.flat(P.black, x - 0.26, z, x + 0.26, z + 0.7, 0.072, ASPHALT);
  };

  /* Jalan Sekolah, east-west across the middle of town. */
  pave(-64.8, -25, 60.6, -13);
  road(-100, -22, 57, -15);
  for (let x = -58; x < 54; x += 6) {
    const mid = x + 1.3;
    if (Math.abs(mid) < 6 || (mid > -25 && mid < -15) || (mid > 19 && mid < 29) || (mid > -56 && mid < -48)) continue;
    line(x, -18.6, x + 2.6, -18.4);
  }
  for (const [x0, x1] of [[-60, -29.4], [-25.6, -3.5], [3.5, 6.2], [9.3, 57]]) kerb(x0, -22.08, x1, -22.08);
  for (const [x0, x1] of [[-60, -54.5], [-50, -29.4], [-25.6, -23], [-17, -3.5], [3.5, 6.2], [9.3, 21], [27, 57]]) kerb(x0, -14.92, x1, -14.92);
  // No parking outside the school: double yellow lines.
  line(-51, -21.8, -30, -21.7, P.kunyit);
  line(-51, -21.6, -30, -21.5, P.kunyit);
  bump(-32, -22, -15);
  patch(-39, -20.6, -35.2, -17.9);
  patch(14, -21.4, 18.6, -19.5);
  patch(40.5, -18, 43.4, -15.6);

  /* Jalan Harmoni, north-south: bus terminus, crossroad, ends at the court. */
  pave(-5.5, -48, 5.5, -25);
  pave(-5.5, -13, 5.5, 2);
  road(-3.5, -48, 3.5, -22);
  road(-3.5, -15, 3.5, 2);
  for (let z = -45; z < -26; z += 5) line(-0.1, z, 0.1, z + 2.2);
  for (let z = -12; z < 0; z += 5) line(-0.1, z, 0.1, z + 2.2);
  for (const x of [-3.58, 3.58]) {
    kerb(x, -48, x, -22.16);
    kerb(x, -10.5, x, 2);
  }
  // Stop lines (traffic keeps left).
  line(0.25, -23.1, 3.3, -22.7, P.white);
  patch(-2.9, -34, 0.3, -30.6);

  /* Bus terminus. */
  pave(-16.9, -64.8, 22, -57);
  road(-16.9, -57, 22, -48);
  line(-15, -57.25, 8, -57.05, P.kunyit);

  /* The road between the mamak and the court. */
  pave(-27, -13, -15, 42);
  road(-23, -15, -17, 42);
  for (let z = -10; z < 38; z += 6) line(-20.1, z, -19.9, z + 2.6);
  kerb(-23.08, -14.84, -23.08, 41.84);
  kerb(-16.92, -14.84, -16.92, 41.84);
  line(-22.8, -14.5, -20.25, -14.1, P.white);
  line(-19.75, 41.1, -17.2, 41.5, P.white);
  patch(-21.6, 3.6, -18.4, 7.4);
  patch(-22.7, 23.8, -20.5, 26.3);

  /* Jalan Harmoni 1, the home street. */
  pave(-54.5, 40.5, 17, 42);
  pave(-64.8, 48, 60.6, 50.3);
  pave(15.5, 46.5, 60.6, 48);
  pave(-60, 50.3, 58, 52.4);
  road(-54.5, 42, 15.5, 48);
  for (let x = -51; x < 12; x += 6) {
    if (x + 1.3 > -25 && x + 1.3 < -15) continue;
    line(x, 44.9, x + 2.6, 45.1);
  }
  kerb(-50, 41.92, -23, 41.92);
  kerb(-17, 41.92, 15.5, 41.92);
  kerb(-54.5, 48.08, 15.5, 48.08);
  bump(5.4, 42, 48);
  patch(-40, 42.8, -36.2, 45.4);
  patch(-1.8, 45.7, 2.6, 47.7);
  // Side lanes and the back lane behind the houses.
  road(-32, 50.3, -28, 64.8);
  road(12, 50.3, 16, 64.8);
  road(-32, 59.3, 60.3, 64.8);
  patch(20, 60, 24.2, 62.6);
  patch(-10.5, 61.2, -6.4, 64.2);

  /* Service lane in front of the shops, and their five-foot way. */
  road(-54.5, -15, -50, 42);
  b.flat(P.cream, -57, -13, -54.5, 42.8, Y_PAVE, FLOOR_TILE);

  /* Flats: access road, car park and forecourt. */
  road(21, -15, 27, 13);
  road(27, 6.5, 58, 13);
  pave(27, 1.9, 58, 6.5);
  for (let i = 0; i <= 10; i++) line(28 + i * 2.8 - 0.06, 9.6, 28 + i * 2.8 + 0.06, 13);

  /* Court plaza and the footpaths around it. */
  pave(-17, 2, 17, 28);
  pave(13.5, 28, 17, 40.5);
  pave(17, 14.5, 21, 17.5);

  /* Mamak: tiled floor, its service yard and the footpath north of it. */
  pave(-50, 9, -45.5, 31, P.concreteDark);
  b.flat(P.cream, -45.5, 11, -27.5, 29, Y_OVER, FLOOR_TILE);
  pave(-50, 6, -27, 8.6);

  /* Apron in front of the shoplots north of the crossroad. */
  pave(6, -45.4, 7.5, -26.6);

  /* Park paths. */
  pave(17, 31.5, 30, 34.5);
  pave(28.5, 13, 31.5, 46.5);
  pave(33, 25.5, 40.5, 36.5);
  b.ring(P.concrete, 30, Y_OVER, 34, 0, 4.6, 18, PAVING);
  b.ring(P.courtRed, 30, Y_PAINT, 34, 3.0, 3.3, 18);

  /* School apron and canteen slab. */
  pave(-51, -50.5, -16.9, -47);
  pave(-64.8, -59, -56, -49);

  /* Rough concrete yard around the rival cage, darker under the flyover. */
  pave(19, -64.8, 60.6, -25);
  b.flat(P.concreteDark, 39.4 - 29, -44.6 - 5.9, 39.4 + 29, -44.6 + 5.9, Y_OVER, { ...PAVING, ry: -PI / 4 });

  /* Zebra crossings. */
  for (let i = 0; i < 7; i++) line(-29, -21.75 + i, -26, -21.25 + i, P.kunyit); // school
  for (let i = 0; i < 7; i++) line(6.5, -21.75 + i, 9, -21.25 + i, P.white);
  for (let i = 0; i < 7; i++) line(-3.25 + i, -13, -2.75 + i, -10.8, P.white);

  /* Roadside drains. Slabbed over where people cross: the stall front, the footpath, every gate. */
  drainRun(k, -61, -25.55, -52, -25.1);
  drainRun(k, -27.5, -13, -27.05, 40.5, [[6, 8.6], [11, 29]]);
  drainRun(k, -54.5, 49.75, 58, 50.2, [[-32, -28], [-11, -5], [12, 16]]);
  drainRun(k, 5.55, -48, 6, -25.2, [[-41, -38]]);

  /* Manhole covers. */
  for (const [x, z] of [[-19.1, 12.4], [-1.7, -29.2], [-44, 44.1], [31, -19.6], [24.2, 0.5], [-52.2, 18]]) {
    b.ring(P.metal, x, Y_TOP, z, 0, 0.42, 10);
  }
}

function boundary(k: Kit): void {
  const { b, w } = k;
  // North wall.
  wall(k, -65.2, -65.2, 60.6, -64.8, 3, P.wall);
  w.addBox(-95, -95, 95, -65, 3.2, true);
  // South wall behind the back lane.
  wall(k, -32, 64.8, 60.6, 65.2, 3, P.wall);
  w.addBox(-95, 65, 95, 95, 3.2, true);
  // West wall north of the entrance.
  wall(k, -65.2, -65.2, -64.8, -27.6, 3, P.wall);
  w.addBox(-95, -95, -64.8, 95, 3.2, true);

  /* The taman entrance on Jalan Sekolah: arch, boom gate, guard house. */
  b.boxB(P.cream, -60.3, 0, -24.3, 0.9, 5.4, 0.9);
  b.boxB(P.cream, -60.3, 0, -13.5, 0.9, 5.4, 0.9);
  b.boxB(P.pandan, -60.3, 5.4, -18.9, 1.0, 1.7, 12.4);
  b.sign(SIGNS.taman, -59.78, 6.25, -18.9, 6, 1.5, HALF_PI);
  b.boxB(P.kunyit, -60.3, 7.1, -18.9, 1.1, 0.15, 12.6);
  // Boom.
  b.boxB(P.metal, -60.5, 0, -22.4, 0.3, 1.15, 0.3);
  b.box(P.white, -60.5, 1.02, -18.6, 0.1, 0.12, 7.6);
  for (let i = 0; i < 4; i++) b.box(P.sambal, -60.5, 1.02, -21.5 + i * 1.9, 0.12, 0.14, 0.9);
  b.boxB(P.metal, -60.5, 0, -24.0, 0.08, 1.0, 1.9);
  b.boxB(P.metal, -60.5, 0, -14.0, 0.08, 1.0, 1.9);
  w.addBox(-61.0, -25, -60.0, -13, 1.3, false);
  // The arch stands on two thick pillars: the camera stays on the player's side of them.
  for (const z of [-24.3, -13.5]) w.addBox(-60.75, z - 0.45, -59.85, z + 0.45, 5.4, true);
  // Guard house.
  b.boxB(P.cream, -62.6, 0, -26.3, 2.6, 2.6, 2.4);
  b.roof(P.roofRed, -62.6, 2.6, -26.3, 3.2, 0.8, 3.0);
  b.panel(P.ink, -61.28, 1.7, -26.3, 1.4, 0.9, HALF_PI);
  b.panel(P.ink, -62.6, 1.7, -25.08, 1.4, 0.9, 0);
  w.addBox(-64.8, -27.6, -61.2, -25, 3, true);
}

/* ------------------------------------------------------------------ */
/* South: home street                                                  */
/* ------------------------------------------------------------------ */

function homeStreet(k: Kit): void {
  const { b, w } = k;
  // The player's row. Unit 3 is home: its door is at SPOTS.home_door.
  terraceRow(k, frame('N', -28, 52.4), 7, 40 / 7, 6.6, { yard: 2.1, home: 3, back: true });
  b.flat(P.kunyit, -8.6, 51.5, -7.4, 52.2, Y_PAINT, FABRIC); // doormat
  // Neighbouring rows.
  terraceRow(k, frame('N', -60, 52.4), 5, 5.6, 6.6, { yard: 2.1, colors: [P.wall, P.cream, P.wallWarm] });
  w.addBox(-95, 50.3, -32, 95, 3.4, true);
  terraceRow(k, frame('N', 16, 52.4), 7, 6, 6.6, { yard: 2.1, colors: [P.wallWarm, P.wall, P.cream], back: true });

  /* Back lane life: bins, washing, junk. */
  const binColors = [P.pandan, P.langit, P.black];
  for (let i = 0; i < 7; i++) bin(k, -25 + i * 5.7, 59.75, binColors[i % 3]);
  for (let i = 0; i < 6; i++) bin(k, 19 + i * 6.2, 59.75, binColors[(i + 1) % 3]);
  bin(k, -29.7, 63.0, P.langit);
  clothesLine(k, -18, 64.62, -12.5, 64.62);
  clothesLine(k, 2, 64.62, 8, 64.62);
  clothesLine(k, 26, 64.62, 32, 64.62);
  clothesLine(k, 44, 64.62, 50, 64.62);
  // An old sofa someone left out.
  b.boxB(P.langit, 38.5, 0, 63.9, 2.0, 0.45, 0.9, FABRIC);
  b.boxB(P.langit, 38.5, 0.45, 64.25, 2.0, 0.5, 0.25, FABRIC);
  w.addBox(37.5, 63.45, 39.5, 64.4, 0.95, false);
  crate(k, -5, 63.9, 0.7);
  crate(k, -4.1, 63.8, 0.55, P.tehTarik);
  crate(k, 55.5, 63.6, 0.8);
  tyres(k, 20.5, 63.9, 2);

  /* Substation in the south-west corner. */
  b.boxB(P.concrete, -61, 0, 45.6, 5, 2.8, 4.2);
  b.boxB(P.concreteDark, -61, 2.8, 45.6, 5.4, 0.2, 4.6);
  b.panel(P.kunyit, -58.48, 1.6, 45.6, 0.9, 0.9, HALF_PI); // danger plate
  b.panel(P.metal, -58.48, 1.1, 44.2, 1.0, 2.1, HALF_PI);
  w.addBox(-64.8, 43.2, -58.4, 48, 3, true);

  /* Parked along the street. */
  car(k, -44, 46.9, true, P.kunyit, 1);
  car(k, -26.5, 46.9, true, P.langit, -1);
  car(k, -15.5, 43.1, true, P.cream, 1);
  car(k, 8.5, 46.9, true, P.sambal, 1);
  bikes(k, 3.2, 51.3, 2, true);
}

/* ------------------------------------------------------------------ */
/* Gelanggang Taman: the kampung court                                 */
/* ------------------------------------------------------------------ */

function fallbackGoal(b: Batcher, x: number, side: 1 | -1): void {
  const zc = COURT.cz;
  const hw = COURT.goalW / 2;
  const H = COURT.goalH;
  const back = x + side * COURT.goalD;
  for (const s of [-1, 1]) {
    b.boxB(P.white, x, 0, zc + s * hw, 0.1, H, 0.1);
    b.strut(P.white, x, H, zc + s * hw, back, 0.05, zc + s * hw, 0.03, 4);
  }
  b.box(P.white, x, H, zc, 0.1, 0.1, COURT.goalW + 0.1);
  b.panel(P.white, back, H / 2, zc, COURT.goalW, H, side > 0 ? HALF_PI : -HALF_PI, {
    mat: { transparent: true, opacity: 0.3, doubleSide: true },
  });
}

function court(k: Kit, group: THREE.Group, makeGoal: GoalFactory | null, goals: GoalZone[]): void {
  const { b, w } = k;
  const C = COURT;
  b.flat(P.courtBlue, C.x0, C.z0, C.x1, C.z1, Y_PAINT);
  b.flat(P.courtRed, -C.lineX, 13, -7.5, 19, Y_RED);
  b.flat(P.courtRed, 7.5, 13, C.lineX, 19, Y_RED);
  const yl = Y_TOP;
  const lw = 0.1;
  // Touchlines, goal lines, halfway line, centre circle, goal areas.
  b.flat(P.white, -C.lineX, 10 - lw / 2, C.lineX, 10 + lw / 2, yl);
  b.flat(P.white, -C.lineX, 22 - lw / 2, C.lineX, 22 + lw / 2, yl);
  b.flat(P.white, -C.lineX - lw / 2, 10, -C.lineX + lw / 2, 22, yl);
  b.flat(P.white, C.lineX - lw / 2, 10, C.lineX + lw / 2, 22, yl);
  b.flat(P.white, -lw / 2, 10, lw / 2, 22, yl);
  b.ring(P.white, 0, yl, 16, 1.75, 1.87, 24);
  b.ring(P.white, 0, yl, 16, 0, 0.16, 8);
  for (const s of [-1, 1]) {
    b.flat(P.white, s * 7.5 - lw / 2, 13, s * 7.5 + lw / 2, 19, yl);
    b.flat(P.white, Math.min(s * 7.5, s * C.lineX), 13 - lw / 2, Math.max(s * 7.5, s * C.lineX), 13 + lw / 2, yl);
    b.flat(P.white, Math.min(s * 7.5, s * C.lineX), 19 - lw / 2, Math.max(s * 7.5, s * C.lineX), 19 + lw / 2, yl);
  }

  /* Goals at the east and west ends, nets pointing away from the court. */
  for (const side of [-1, 1] as const) {
    const gx = side * C.lineX;
    let placed = false;
    if (makeGoal) {
      try {
        const goal = makeGoal(C.goalW, C.goalH, C.goalD, P.white);
        goal.position.set(gx, 0, C.cz);
        // createGoal: mouth faces +X, net toward -X. That is already right for the west end.
        goal.rotation.y = side < 0 ? 0 : PI;
        // Art decides what casts: the frame does, the net does not.
        group.add(goal);
        placed = true;
      } catch (err) {
        console.warn('[world] createGoal failed, using the fallback goal', err);
      }
    }
    if (!placed) fallbackGoal(b, gx, side);

    const z0 = C.cz - C.goalW / 2;
    const z1 = C.cz + C.goalW / 2;
    const back = gx + side * C.goalD;
    w.addBox(back, z0 - 0.05, back + side * 0.12, z1 + 0.05, C.goalH, false);
    w.addBox(gx, z0 - 0.08, back, z0, C.goalH, false);
    w.addBox(gx, z1, back, z1 + 0.08, C.goalH, false);
    w.addCircle(gx, z0, 0.07, C.goalH);
    w.addCircle(gx, z1, 0.07, C.goalH);
    goals.push({ x: gx, side, z0, z1, h: C.goalH, depth: C.goalD });
  }

  /* Surroundings: tall fence on the road side and beside each goal, a low wall to the south. */
  fence(k, -12.1, 8.9, 2.6, 8.9, 3, P.metal);
  fence(k, 5.4, 8.9, 12.1, 8.9, 3, P.metal);
  for (const s of [-1, 1]) {
    fence(k, s * 12.1, 8.9, s * 12.1, 12.9, 3, P.metal);
    fence(k, s * 12.1, 19.1, s * 12.1, 23.1, 3, P.metal);
  }
  wall(k, -12.1, 23.05, -7.45, 23.3, 0.5, P.concrete, P.courtRed);
  wall(k, 1.45, 23.05, 12.1, 23.3, 0.5, P.concrete, P.courtRed);

  // Signs on the fence.
  b.sign(SIGNS.court, -5.4, 2.35, 8.83, 4.6, 0.69, PI);
  b.sign(SIGNS.court, -5.4, 2.35, 8.97, 4.6, 0.69, 0);
  b.sign(SIGNS.liga, 8.8, 1.7, 8.97, 4.2, 0.79, 0);
  b.sign(SIGNS.liga, 8.8, 1.7, 8.83, 4.2, 0.79, PI);
  // The camera looks through the fence, but not through the boards hung on it. These sit
  // inside the fence's own collider, so they change nothing for the player or the ball.
  k.w.addBox(-7.7, 8.8, -3.1, 9.0, 3, true);
  k.w.addBox(6.7, 8.8, 10.9, 9.0, 3, true);

  // Floodlights on the corners, bunting strung between them.
  const fl: [number, number][] = [
    [-12.9, 8.2],
    [12.9, 8.2],
    [12.9, 23.9],
    [-12.9, 23.9],
  ];
  for (const [x, z] of fl) lamp(k, x, z, Math.atan2(-x, 16 - z), 6.4);
  bunting(k, -12.9, 6.2, 8.2, 12.9, 6.2, 23.9, 1.2);
  bunting(k, 12.9, 6.2, 8.2, -12.9, 6.2, 23.9, 1.2);

  bench(k, -10.4, 25.7, true, -1);
  bench(k, 5.8, 25.7, true, -1);
  bench(k, 9.4, 25.7, true, -1);
  bin(k, 12.6, 25.6, P.pandan);
  rainTree(k, -14.6, 5.2, 0.95);
  rainTree(k, 14.8, 25.8, 0.9);
  palm(k, 15.6, 4.2, 6.8);
  palm(k, -15.8, 26.6, 6.2);
}

/* ------------------------------------------------------------------ */
/* Restoran Uncle Raju                                                 */
/* ------------------------------------------------------------------ */

function mamak(k: Kit): void {
  const { b, w } = k;
  /* Kitchen block with the serving counter facing the tables. */
  b.boxB(P.wallWarm, -43.35, 0, 20, 3.3, 3.25, 14);
  b.boxB(P.wood, -41.45, 0, 20, 0.5, 1.05, 11);
  b.boxB(P.cream, -41.45, 1.05, 20, 0.62, 0.06, 11.2, FLOOR_TILE);
  b.panel(P.ink, -41.68, 2.0, 20, 9.6, 1.5, HALF_PI, OPENING);
  // Counter clutter: tea urn, griddle, stacked glasses, biscuit jars.
  b.cyl(P.metal, -41.45, 1.11, 17.6, 0.2, 0.22, 0.5, 8);
  b.boxB(P.black, -41.45, 1.11, 21.5, 0.5, 0.1, 1.3, METAL);
  b.boxB(P.langit, -41.45, 1.11, 23.8, 0.3, 0.3, 0.5, PLASTIC);
  b.cyl(P.sambal, -41.45, 1.11, 16.4, 0.12, 0.12, 0.28, 6, PLASTIC);
  b.cyl(P.kunyit, -41.45, 1.11, 16.0, 0.12, 0.12, 0.28, 6, PLASTIC);
  w.addBox(-45, 13, -41.2, 27, 3.25, true);

  // TV showing the football (a screen: lit from inside) and the menu board, either side of the hatch.
  b.box(P.black, -41.64, 2.55, 14.1, 0.1, 0.9, 1.45, PLASTIC);
  b.sign(SIGNS.tv, -41.58, 2.55, 14.1, 1.3, 0.78, HALF_PI, true);
  b.sign(SIGNS.menu, -41.68, 2.1, 25.95, 1.5, 1.5, HALF_PI);

  /* Zinc roof on posts, with a ceiling so it reads from underneath. */
  b.roof(P.roofZinc, -36.5, 3.4, 20, 18.8, 1.0, 18.6);
  b.box(P.roofZinc, -36.5, 3.37, 20, 18.8, 0.07, 18.6);
  b.box(P.sambal, -27.12, 3.32, 20, 0.12, 0.3, 18.6);
  b.box(P.sambal, -36.5, 3.32, 29.28, 18.8, 0.3, 0.12);
  const posts: [number, number][] = [
    [-27.8, 11.6],
    [-27.8, 15],
    [-27.8, 25],
    [-27.8, 28.4],
    [-34.5, 11.6],
    [-34.5, 28.4],
    [-34.5, 20],
    [-41.4, 11.6],
    [-41.4, 28.4],
  ];
  for (const [x, z] of posts) {
    b.boxB(P.langit, x, 0, z, 0.16, 3.4, 0.16);
    w.addCircle(x, z, 0.15, 3.4);
    w.addPost(x, z, 0.12);
  }

  // The big sign, a light box, toward the road and toward the south.
  b.boxB(P.kunyit, -27.05, 3.5, 20, 0.12, 1.4, 8.6, PLASTIC);
  b.sign(SIGNS.mamak, -26.98, 4.2, 20, 8.2, 1.23, HALF_PI, true);
  b.boxB(P.kunyit, -36.5, 3.5, 29.35, 8.6, 1.4, 0.12, PLASTIC);
  b.sign(SIGNS.mamak, -36.5, 4.2, 29.42, 8.2, 1.23, 0, true);
  // Bunting from the roof corners up to the sign: every flag stays above CAMERA_CLEAR.
  bunting(k, -27.12, 3.78, 10.9, -27.12, 4.9, 15.8, 0.1);
  bunting(k, -27.12, 4.9, 24.2, -27.12, 3.78, 29.1, 0.1);
  // Fluorescent tubes under the roof, on all day like in every mamak.
  for (const [x, z] of [[-31, 15.5], [-31, 24.5], [-37.8, 20]]) {
    b.box(P.cream, x, 3.28, z, 0.07, 0.05, 1.3, glow(P.cream));
    b.box(P.white, x, 3.32, z, 0.12, 0.03, 1.4, PLASTIC);
  }

  /* Plastic tables and stools. */
  tableSet(k, -37.5, 24.6, P.sambal, P.langit);
  tableSet(k, -31.5, 13.8, P.langit, P.sambal);
  tableSet(k, -36.8, 12.7, P.kunyit, P.sambal);
  tableSet(k, -30.3, 27.2, P.sambal, P.kunyit);
  tableSet(k, -33.3, 18.2, P.langit, P.kunyit);
  tableSet(k, -29.4, 18.4, P.kunyit, P.langit);

  /* Kitchen yard: drinks fridge, gas tanks, bins, crates. */
  b.boxB(P.sambal, -44.1, 0, 12.2, 0.9, 1.9, 0.8, BODY_PAINT);
  b.panel(P.ink, -44.1, 1.1, 12.61, 0.7, 1.3, 0);
  w.addBox(-44.55, 11.8, -43.65, 12.6, 1.9, true);
  for (let i = 0; i < 3; i++) {
    b.cyl(P.sambal, -46.1, 0, 15.6 + i * 0.75, 0.24, 0.28, 0.95, 7);
    b.cyl(P.metal, -46.1, 0.95, 15.6 + i * 0.75, 0.08, 0.12, 0.16, 5);
  }
  w.addBox(-46.45, 15.25, -45.75, 17.5, 1.1, false);
  crate(k, -46.3, 13.3, 0.8);
  crate(k, -46.2, 14.1, 0.6, P.tehTarik);
  bin(k, -46.2, 24.5, P.pandan);
  bin(k, -46.2, 25.5, P.black);
  // Customers' bikes out front.
  bikes(k, -25.7, 13.4, 3, false);
  bikes(k, -25.7, 25.8, 2, false);
  palm(k, -26.2, 9.6, 6.6);
  palm(k, -46.6, 30.2, 7);
  rainTree(k, -38, 34.5, 1.05);
  rainTree(k, -30, 36.5, 0.9);
  // A pondok (shelter) on the grass south of the stall.
  b.boxB(P.wood, -46.5, 0.45, 36, 3, 0.12, 2.6);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.boxB(P.wood, -46.5 + sx * 1.35, 0, 36 + sz * 1.15, 0.14, 2.5, 0.14);
  b.roof(P.roofZinc, -46.5, 2.5, 36, 3.8, 0.9, 3.4);
  // The roof hangs at camera height on four thin posts: the camera stays outside its eaves.
  w.addBox(-48.4, 34.3, -44.6, 37.7, 2.6, true);
}

/* ------------------------------------------------------------------ */
/* Taman Permainan: the park                                           */
/* ------------------------------------------------------------------ */

function park(k: Kit): void {
  const { b, w } = k;
  /* Hedges all round, with gates west, north and south. */
  hedge(k, 17.7, 22, 18.3, 29.5);
  hedge(k, 17.7, 36.5, 18.3, 46);
  hedge(k, 18.3, 21.7, 28.3, 22.3);
  hedge(k, 31.7, 21.7, 41.5, 22.3);
  hedge(k, 18.3, 45.7, 28.3, 46.3);
  hedge(k, 31.7, 45.7, 41.8, 46.3);
  hedge(k, 41.2, 22.3, 41.8, 25.8);
  hedge(k, 41.2, 36.2, 41.8, 45.7);

  // West gate: two pillars and the park sign overhead.
  for (const z of [29.6, 36.4]) {
    b.boxB(P.wallWarm, 18, 0, z, 0.5, 3.25, 0.5);
    w.addBox(17.75, z - 0.25, 18.25, z + 0.25, 2.9, false);
    w.addPost(18, z, 0.32);
  }
  b.box(P.pandan, 18, 3.7, 33, 0.3, 1.0, 7.3);
  b.sign(SIGNS.park, 17.84, 3.7, 33, 4.8, 0.9, -HALF_PI);
  b.sign(SIGNS.park, 18.16, 3.7, 33, 4.8, 0.9, HALF_PI);

  /* The tall practice wall on the east side, with a painted goal and targets. */
  b.boxB(P.concrete, 40.9, 0, 31, 0.6, 4.2, 10);
  b.boxB(P.concreteDark, 40.9, 4.2, 31, 0.7, 0.12, 10.1);
  w.addBox(40.6, 26, 41.2, 36, 4.3, true);
  const wx = 40.58;
  b.panel(P.white, wx, 2.0, 28.5, 0.12, 2.0, -HALF_PI);
  b.panel(P.white, wx, 2.0, 33.5, 0.12, 2.0, -HALF_PI);
  b.panel(P.white, wx, 2.06, 31, 5.1, 0.12, -HALF_PI);
  b.panel(P.sambal, wx, 1.55, 29.1, 0.8, 0.8, -HALF_PI);
  b.panel(P.sambal, wx, 1.55, 32.9, 0.8, 0.8, -HALF_PI);
  b.panel(P.kunyit, wx, 0.5, 31, 0.8, 0.8, -HALF_PI);
  b.panel(P.langit, wx, 3.1, 35, 0.9, 0.9, -HALF_PI);
  b.flat(P.white, 34.9, 28.5, 35.0, 33.5, Y_LINE); // shooting line

  /* Playground on a rubber mat. */
  b.flat(P.courtRed, 20.2, 23.4, 27.6, 29.6, Y_OVER, RUBBER);
  // Swing.
  for (const s of [-1, 1]) {
    b.strut(P.langit, 22.5 + s * 1.3, 0, 24.3, 22.5 + s * 1.3, 2.4, 25, 0.06, 4);
    b.strut(P.langit, 22.5 + s * 1.3, 0, 25.7, 22.5 + s * 1.3, 2.4, 25, 0.06, 4);
    b.strut(P.metal, 22.5 + s * 0.55 - 0.2, 2.4, 25, 22.5 + s * 0.55 - 0.2, 0.55, 25, 0.015, 3);
    b.strut(P.metal, 22.5 + s * 0.55 + 0.2, 2.4, 25, 22.5 + s * 0.55 + 0.2, 0.55, 25, 0.015, 3);
    b.box(s < 0 ? P.sambal : P.kunyit, 22.5 + s * 0.55, 0.52, 25, 0.5, 0.06, 0.22, PLASTIC);
  }
  b.strut(P.langit, 21.2, 2.4, 25, 23.8, 2.4, 25, 0.06, 4);
  w.addBox(21.1, 24.25, 23.9, 25.75, 2.4, false);
  // Slide.
  b.boxB(P.kunyit, 25.8, 1.5, 26.5, 1.1, 0.1, 1.1, PLASTIC);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.boxB(P.langit, 25.8 + sx * 0.5, 0, 26.5 + sz * 0.5, 0.08, 2.3, 0.08);
  b.box(P.sambal, 25.8, 0.8, 28.0, 0.8, 0.08, 2.6, { ...PLASTIC, rx: 0.58 });
  b.strut(P.langit, 25.45, 0, 25.75, 25.45, 1.5, 25.95, 0.04, 4);
  b.strut(P.langit, 26.15, 0, 25.75, 26.15, 1.5, 25.95, 0.04, 4);
  w.addBox(25.2, 25.7, 26.4, 29.2, 2.3, false);
  // See-saw.
  b.box(P.pandan, 22.2, 0.6, 28.3, 2.6, 0.08, 0.26, { ...PLASTIC, rz: 0.16 });
  b.boxB(P.metal, 22.2, 0, 28.3, 0.16, 0.6, 0.3);
  w.addBox(20.9, 28.1, 23.5, 28.5, 0.9, false);

  /*
   * The pond in the south-east corner: a sunken round basin with a stone kerb and a paved
   * surround. The water itself is a rig the scene adds (POND). The surround also lids the
   * corners of the square hole the basin leaves in the grass.
   */
  {
    const { x, z, r } = POND;
    const seg = 24;
    const rin = r - 0.1;
    const floor = POND.level - POND.bedDepth - 0.04;
    b.ring(P.concrete, x, Y_OVER, z, rin, 4.4, seg, PAVING);
    b.cyl(P.concrete, x, 0, z, r + 0.25, r + 0.25, 0.16, seg, { open: true });
    b.ring(P.concrete, x, 0.16, z, rin, r + 0.25, seg);
    // Basin wall, facing inward, from the kerb down to the floor.
    const apothem = rin * Math.cos(PI / seg);
    const side = 2 * rin * Math.sin(PI / seg) + 0.01;
    for (let i = 0; i < seg; i++) {
      const a = ((i + 0.5) / seg) * PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      b.panel(P.concreteDark, x + ca * apothem, (0.16 + floor) / 2, z + sa * apothem, side, 0.16 - floor, Math.atan2(-ca, -sa));
    }
    // A floor of its own, so the basin is never a hole while the water is switched off far away.
    b.ring(P.concreteDark, x, floor, z, 0, r, seg);
    // Lily pads.
    for (const [dx, dz, pr] of [[-1.3, 0.9, 0.3], [-0.8, 1.5, 0.22], [1.5, -1.1, 0.27], [1.9, -0.4, 0.2]]) {
      b.ring(P.leaf, x + dx, POND.level + 0.025, z + dz, 0, pr, 7);
    }
    // Nobody walks on the water. Low: the camera and a lofted ball pass over it.
    w.addCircle(x, z, r + 0.28, 0.4);
  }

  /* Benches, lamps, trees. The south-east corner is arranged around the pond. */
  bench(k, 27.2, 42.3, true, -1);
  bench(k, 32.0, 42.4, false, 1);
  bench(k, 35.2, 24.0, true, 1);
  bench(k, 19.6, 41.6, false, 1);
  lamp(k, 33.6, 37.6, -2.4);
  lamp(k, 26.4, 30.4, 0.8);
  bin(k, 32.6, 30.4, P.pandan);
  rainTree(k, 21.6, 36.9, 1.0);
  rainTree(k, 32.4, 38.9, 1.0);
  rainTree(k, 40.2, 37.4, 0.8);
  rainTree(k, 24.2, 44.0, 0.85);
  palm(k, 19.4, 31.4, 6.4);
  palm(k, 39.6, 24.0, 7.2);
  palm(k, 33.2, 44.6, 6.0);
  bush(k, 26.2, 36.6, 0.9);
  bush(k, 34.6, 30.0, 0.7);
  bush(k, 19.6, 23.4, 0.8);
}

/* ------------------------------------------------------------------ */
/* Flat Seri Bayu                                                      */
/* ------------------------------------------------------------------ */

function flats(k: Kit): void {
  const { b, w } = k;
  const x0 = 31;
  const x1 = 49;
  const z0 = -10;
  const z1 = 1.9;
  const cx = (x0 + x1) / 2;
  const cz = (z0 + z1) / 2;
  const H = 15.2;
  b.boxB(P.cream, cx, 0, cz, x1 - x0, H, z1 - z0);
  w.addBox(x0, z0, x1, z1, H, true);

  for (let f = 0; f < 5; f++) {
    const y = f * 3;
    // Corridor parapets (upper floors) and the dark band of doors and windows behind them.
    if (f > 0) {
      b.boxB(P.langit, cx, y - 0.1, z1 + 0.25, 18.3, 1.05, 0.5);
      b.boxB(P.langit, cx, y - 0.1, z0 - 0.25, 18.3, 1.05, 0.5);
    }
    b.panel(P.ink, cx - 5.4, y + 1.95, z1 + 0.03, 7.0, 1.5, 0);
    b.panel(P.ink, cx + 5.4, y + 1.95, z1 + 0.03, 7.0, 1.5, 0);
    b.panel(P.ink, cx, y + 1.95, z0 - 0.03, 17, 1.4, PI);
    for (const s of [-1, 1]) {
      const fxp = s < 0 ? x0 - 0.03 : x1 + 0.03;
      b.panel(P.ink, fxp, y + 1.8, cz - 3, 1.5, 1.3, s * HALF_PI);
      b.panel(P.ink, fxp, y + 1.8, cz + 3, 1.5, 1.3, s * HALF_PI);
    }
  }
  // Stairwell: warm strip up the middle, open landings, the door, a canopy and the name.
  b.panel(P.wallWarm, cx, H / 2, z1 + 0.02, 3.6, H, 0);
  for (let f = 1; f < 5; f++) b.panel(P.ink, cx, f * 3 + 1.9, z1 + 0.04, 2.0, 1.2, 0, OPENING);
  b.panel(P.ink, cx, 1.15, z1 + 0.04, 1.7, 2.3, 0, OPENING);
  // The canopy is a slab over open ground: above CAMERA_CLEAR, so the camera trails under it.
  b.boxB(P.langit, cx, CAMERA_CLEAR, z1 + 0.6, 4.2, 0.15, 1.2);
  b.sign(SIGNS.flats, cx, CAMERA_CLEAR + 0.62, z1 + 0.52, 4.6, 0.86, 0);
  pot(k, cx - 2.4, z1 + 0.35, 1.1, true);
  pot(k, cx + 2.4, z1 + 0.35, 1.1, true);

  // Roof: parapet, water tanks and the rooftop cage (a match venue, seen from below).
  b.boxB(P.concrete, cx, H, cz, 18.5, 0.5, 12.4);
  waterTank(k, 34, H + 0.5, -7, 1.0, 1.7);
  waterTank(k, 34, H + 0.5, -4.2, 1.0, 1.7);
  const ry0 = H + 0.5;
  const cageX0 = 37;
  const cageX1 = 48;
  const cageZ0 = -9;
  const cageZ1 = 1;
  for (const px of [cageX0, cageX1]) for (const pz of [cageZ0, cageZ1]) b.boxB(P.metal, px, ry0, pz, 0.14, 3.2, 0.14);
  const netMat = { mat: { transparent: true, opacity: 0.3, doubleSide: true } };
  b.panel(P.metal, (cageX0 + cageX1) / 2, ry0 + 1.6, cageZ1, cageX1 - cageX0, 3.2, 0, netMat);
  b.panel(P.metal, (cageX0 + cageX1) / 2, ry0 + 1.6, cageZ0, cageX1 - cageX0, 3.2, 0, netMat);
  b.panel(P.metal, cageX0, ry0 + 1.6, (cageZ0 + cageZ1) / 2, cageZ1 - cageZ0, 3.2, HALF_PI, netMat);
  b.panel(P.metal, cageX1, ry0 + 1.6, (cageZ0 + cageZ1) / 2, cageZ1 - cageZ0, 3.2, HALF_PI, netMat);
  b.box(P.metal, (cageX0 + cageX1) / 2, ry0 + 3.2, cageZ1, cageX1 - cageX0, 0.1, 0.1);
  b.box(P.metal, (cageX0 + cageX1) / 2, ry0 + 3.2, cageZ0, cageX1 - cageX0, 0.1, 0.1);
  b.strut(P.metal, 48.4, ry0, 1.4, 48.4, ry0 + 5, 1.4, 0.07, 4);
  b.box(P.white, 48.1, ry0 + 5, 1.1, 0.7, 0.4, 0.3, PLASTIC); // floodlight, off by day

  // Washing poles off the corridors.
  const cloth = [P.sambal, P.kunyit, P.langit, P.white];
  for (let f = 1; f < 5; f++) {
    for (let i = 0; i < 4; i++) {
      const px = x0 + 2 + i * 4.6 + (f % 2) * 0.8;
      if (Math.abs(px - cx) < 2.4) continue;
      const y = f * 3 + 0.85;
      b.strut(P.metal, px, y, z1 + 0.5, px, y + 0.25, z1 + 2.1, 0.025, 3);
      const c = cloth[Math.floor(k.rnd() * cloth.length)];
      b.quad2(c, [px, y - 0.75, z1 + 0.9, px, y - 0.75, z1 + 1.9, px, y + 0.18, z1 + 1.9, px, y + 0.05, z1 + 0.9], FABRIC);
    }
  }
  // Air-con compressors on the east wall and under the windows of the north face.
  for (let f = 1; f < 5; f++) {
    aircon(k, x1 + 0.17, f * 3 + 0.4, cz + 0.6, HALF_PI);
    aircon(k, cx - 4.4 + (f % 2) * 8.8, f * 3 + 0.45, z0 - 0.17, PI);
  }

  /* Behind the flats: a hedge screens a narrow service strip. */
  hedge(k, 32.5, -12.9, 50.5, -12.3, 1.5);
  bin(k, 36, -10.45, P.pandan);
  bin(k, 37, -10.45, P.langit);
  crate(k, 47.3, -10.5, 0.6);

  /* Forecourt and car park. */
  bikes(k, 34.6, 2.95, 4, true);
  bikes(k, 44.8, 2.95, 3, true);
  car(k, 29.4, 11.3, false, P.langit, -1);
  car(k, 40.6, 11.3, false, P.sambal, -1);
  car(k, 43.4, 11.3, false, P.cream, -1);
  car(k, 54.6, 11.3, false, P.kunyit, -1);
  lamp(k, 28.2, 5.8, 1.2);
  lamp(k, 52.5, 5.8, -1.2);

  /* East side yard. */
  rainTree(k, 55, -5, 1.1);
  // Waist high: the lens looks over it, and a taller one hid the player standing behind it.
  b.boxB(P.concrete, 56.5, 0, 1.2, 3, 0.8, 2.2);
  b.boxB(P.roofZinc, 56.5, 0.8, 1.2, 3.3, 0.1, 2.5);
  w.addBox(55, 0.1, 58, 2.3, 0.9, false);
  bin(k, 53.8, 0.9, P.pandan);
  palm(k, 51.5, -11, 7);
}

/* ------------------------------------------------------------------ */
/* SK Taman Harmoni: the school and its field                          */
/* ------------------------------------------------------------------ */

function school(k: Kit): void {
  const { b, w } = k;
  const H = 7.0;
  /* The long two-storey block north of the field. */
  b.boxB(P.cream, -34, 0, -56, 34, H, 11);
  b.roof(P.langit, -34, H, -56, 35.2, 2.0, 12.4, false, TILE);
  w.addBox(-51, -61.5, -17, -50.5, H, true);
  // Open corridors on the field side.
  b.boxB(P.white, -34, 3.3, -49.7, 34, 0.2, 1.6);
  b.boxB(P.langit, -34, 3.5, -48.95, 34, 0.9, 0.1);
  b.boxB(P.langit, -34, 6.8, -49.7, 34.4, 0.15, 1.9);
  for (let i = 0; i <= 8; i++) {
    const x = -51 + 0.3 + i * ((34 - 0.6) / 8);
    b.boxB(P.white, x, 0, -49.05, 0.3, 6.8, 0.3);
    w.addCircle(x, -49.05, 0.22, 6.8);
    w.addPost(x, -49.05, 0.2);
  }
  for (let bay = 0; bay < 8; bay++) {
    const x = -51 + 2.1 + bay * 4.2;
    for (const y of [0, 3.5]) {
      b.panel(P.wood, x - 1.2, y + 1.05, -50.46, 0.9, 2.1, 0);
      b.panel(P.ink, x + 0.7, y + 1.7, -50.46, 2.2, 1.1, 0);
    }
    b.panel(P.ink, x, 1.8, -61.53, 2.6, 1.1, PI);
    b.panel(P.ink, x, 5.2, -61.53, 2.6, 1.1, PI);
  }
  b.panel(P.pandan, -34, 0.45, -50.48, 33.6, 0.9, 0); // painted dado, behind the doors

  // Flagpole on the apron.
  b.strut(P.metal, -34, 0, -47.7, -34, 7.5, -47.7, 0.05, 5);
  b.quad2(P.sambal, [-33.3, 6.9, -47.7, -32.5, 6.9, -47.7, -32.5, 7.4, -47.7, -33.3, 7.4, -47.7], FABRIC);
  b.quad2(P.white, [-34, 6.4, -47.7, -32.5, 6.4, -47.7, -32.5, 6.9, -47.7, -34, 6.9, -47.7], FABRIC);
  b.quad2(P.langit, [-34, 6.9, -47.7, -33.3, 6.9, -47.7, -33.3, 7.4, -47.7, -34, 7.4, -47.7], FABRIC);
  w.addCircle(-34, -47.7, 0.1, 7);

  /* The field: mown stripes, lines, goalposts. */
  for (let i = 0; i < 4; i++) b.flat(P.grassDark, -51 + 4.25 + i * 8.5, -47, -51 + 8.5 + i * 8.5, -25.2, Y_DIRT);
  const yl = Y_OVER;
  b.flat(P.white, -49.8, -45.9, -18.2, -45.8, yl);
  b.flat(P.white, -49.8, -26.5, -18.2, -26.4, yl);
  b.flat(P.white, -49.8, -45.9, -49.7, -26.4, yl);
  b.flat(P.white, -18.3, -45.9, -18.2, -26.4, yl);
  b.flat(P.white, -34.05, -45.9, -33.95, -26.4, yl);
  b.ring(P.white, -34, yl, -36.15, 2.9, 3.0, 24);
  for (const gx of [-49.75, -18.25]) {
    for (const s of [-1, 1]) {
      b.boxB(P.white, gx, 0, -36.15 + s * 2.5, 0.12, 2.2, 0.12);
      w.addCircle(gx, -36.15 + s * 2.5, 0.09, 2.2);
    }
    b.box(P.white, gx, 2.2, -36.15, 0.12, 0.12, 5.12);
  }

  /* Green fence. The gate at SPOTS.school_gate stands open. */
  fence(k, -51.1, -25.15, -22.3, -25.15, 2.2, P.pandan);
  fence(k, -17.7, -25.15, -16.9, -25.15, 2.2, P.pandan);
  fence(k, -16.9, -64.8, -16.9, -25.15, 2.2, P.pandan);
  fence(k, -51.1, -47, -51.1, -25.15, 2.2, P.pandan);
  for (const gx of [-22.3, -17.7]) {
    b.boxB(P.cream, gx, 0, -25.15, 0.5, 3.2, 0.5);
    w.addBox(gx - 0.25, -25.4, gx + 0.25, -24.9, 2.9, false);
    w.addPost(gx, -25.15, 0.32);
  }
  b.box(P.langit, -20, 3.8, -25.15, 5.1, 1.3, 0.3);
  b.sign(SIGNS.school, -20, 3.8, -24.99, 4.6, 0.86, 0);
  b.sign(SIGNS.school, -20, 3.8, -25.31, 4.6, 0.86, PI);
  // Gate leaves swung open into the field: a steel frame with the same mesh as the fence,
  // so the camera sees through them as it does through the fence.
  for (const gx of [-22.3, -17.7]) {
    for (const y of [0.13, 1.97]) b.box(P.pandan, gx, y, -26.5, 0.06, 0.06, 2.2);
    for (const z of [-27.57, -26.5, -25.43]) b.box(P.pandan, gx, 1.05, z, 0.06, 1.9, 0.06);
    b.panel(P.pandan, gx, 1.05, -26.5, 2.14, 1.78, HALF_PI, { mat: { transparent: true, opacity: 0.3, doubleSide: true } });
  }
  w.addBox(-22.4, -27.6, -22.2, -25.4, 2, false);
  // This leaf lies 0.7 m off the east fence: one collider covers the slot between them.
  w.addBox(-17.8, -27.6, -17.0, -25.4, 2, false);

  /* Canteen and bike shed on the west side. */
  b.boxB(P.wallWarm, -60.25, 0, -54, 6.5, 3.0, 8);
  b.roof(P.roofZinc, -60.25, 3.0, -54, 7.6, 1.0, 9, true);
  b.panel(P.ink, -56.97, 1.75, -54, 5.2, 1.1, HALF_PI, OPENING);
  b.boxB(P.wood, -56.8, 0, -54, 0.4, 1.1, 5.4);
  // Zinc awning over the counter, hung from the eave: above CAMERA_CLEAR.
  b.box(P.roofZinc, -56.2, CAMERA_CLEAR + 0.12, -54, 1.8, 0.08, 7, { rz: -0.08 });
  w.addBox(-63.5, -58, -56.6, -50, 3, true);
  b.box(P.roofZinc, -62.9, 2.25, -37, 2.4, 0.08, 14);
  for (const z of [-43.8, -37, -30.2]) {
    b.boxB(P.metal, -61.8, 0, z, 0.1, 2.25, 0.1);
    w.addCircle(-61.8, z, 0.1, 2.25);
  }
  // The bike shed roof is a sheet just below camera height: the shed is solid for the
  // camera (and for the player, who had only a slot between the bikes to stand in).
  w.addBox(-64.1, -44, -61.7, -30, 2.3, true);
  bikes(k, -63.2, -39.5, 5, false);
  bikes(k, -63.2, -33.5, 3, false);

  rainTree(k, -57.5, -31.5, 1.05);
  rainTree(k, -57, -45, 0.9);
  bush(k, -53, -62.8, 0.9);
  crate(k, -61.4, -62.3, 0.8);
  // Stacked against the school wall, hiding the dead end. A clear metre is left to walk past.
  crate(k, -22.6, -62.25, 0.7, P.tehTarik);
  crate(k, -21.5, -62.2, 0.8);
}

/* ------------------------------------------------------------------ */
/* Perhentian Bas: the bus terminus                                    */
/* ------------------------------------------------------------------ */

function terminus(k: Kit): void {
  const { b, w } = k;
  /* Shelter. */
  b.boxB(P.langit, 2, 2.55, -60.5, 7.4, 0.14, 2.6);
  b.boxB(P.white, 2, 0, -61.65, 7.0, 2.55, 0.08, PLASTIC);
  for (const x of [-1.4, 5.4]) {
    b.boxB(P.metal, x, 0, -59.45, 0.12, 2.55, 0.12);
    b.boxB(P.metal, x, 0, -61.5, 0.12, 2.55, 0.12);
  }
  b.boxB(P.wood, 2, 0.42, -61.1, 5.6, 0.08, 0.5);
  b.boxB(P.metal, 0, 0, -61.1, 0.1, 0.42, 0.45);
  b.boxB(P.metal, 4, 0, -61.1, 0.1, 0.42, 0.45);
  b.boxB(P.langit, 2, 2.69, -59.24, 7.4, 0.62, 0.08);
  b.sign(SIGNS.bus, 2, 3.0, -59.19, 2.4, 0.6, 0);
  w.addBox(-1.7, -61.8, 5.7, -59.15, 2.7, true);
  signPost(k, 7.4, -58.0, 'bus', 0, 1.2, 0.3);
  vending(k, 8.3, -61.3, 0);

  /* The town bus, parked in its bay. */
  b.boxB(P.cream, -9, 0.45, -59.2, 9, 2.65, 2.6, BODY_PAINT);
  b.boxB(P.sambal, -9, 0.45, -59.2, 9.04, 0.75, 2.64, BODY_PAINT);
  b.boxB(P.langit, -9, 1.2, -59.2, 9.04, 0.16, 2.64, BODY_PAINT);
  b.panel(P.ink, -9.4, 2.2, -57.88, 7.6, 0.95, 0);
  b.panel(P.ink, -9.4, 2.2, -60.52, 7.6, 0.95, PI);
  b.panel(P.ink, -4.48, 2.05, -59.2, 2.3, 1.25, HALF_PI);
  // The destination board is lit.
  b.panel(P.kunyit, -4.47, 2.88, -59.2, 1.6, 0.3, HALF_PI, glow(P.kunyit));
  b.panel(P.ink, -5.3, 1.45, -57.87, 0.9, 2.0, 0);
  shade(k, -13.5, -60.5, -4.5, -57.9, 2.4);
  for (const x of [-12, -6]) {
    for (const z of [-58.05, -60.35]) b.cyl(P.black, x, 0.5 - 0.15, z, 0.5, 0.5, 0.3, 10, { rx: HALF_PI });
  }
  w.addBox(-13.5, -60.5, -4.5, -57.9, 3.1, true);

  bench(k, 12.5, -60.2, true, 1);
  lamp(k, 9.2, -58.2, 0, 5.4);
  lamp(k, -15.4, -58.4, 0.4, 5.4);
  bin(k, 6.6, -60.6, P.pandan);
  rainTree(k, 17.5, -61.5, 1.0);
  crate(k, -12.4, -63.2, 0.7);
}

/* ------------------------------------------------------------------ */
/* Gelanggang Besi: the rival cage under the flyover                   */
/* ------------------------------------------------------------------ */

function rivalTurf(k: Kit): void {
  const { b, w } = k;
  const D = Math.SQRT1_2;
  const ry = -PI / 4;
  const cx = 38;
  const cz = -46;

  /* Flyover: deck, girder, parapets, piers. It carries on out of town in both directions. */
  b.box(P.concrete, cx, 7.0, cz, 200, 1.0, 11, { ry });
  b.box(P.concreteDark, cx, 6.25, cz, 200, 0.5, 5.2, { ry });
  for (const s of [-1, 1]) b.box(P.concreteDark, cx - s * D * 5.35, 7.9, cz + s * D * 5.35, 200, 0.8, 0.3, { ry });
  for (const t of [-62.5, -37.5, -12.5, 12.5, 37.5, 62.5]) {
    const px = cx + D * t;
    const pz = cz + D * t;
    b.box(P.concrete, px, 2.2, pz, 1.8, 7.6, 1.8, { ry });
    b.box(P.concrete, px, 5.6, pz, 2.2, 0.9, 7.4, { ry });
    // The pier in the big drain counts too: the camera can swing out over the water.
    if (Math.abs(t) < 20 || t === 37.5) w.addCircle(px, pz, 1.15, 6, true);
  }
  // Graffiti on the two piers that stand by the cage.
  const tag = (px: number, pz: number, nx: number, nz: number, a: boolean): void => {
    b.sign(a ? SIGNS.graffitiA : SIGNS.graffitiB, px + nx * 0.92, 1.75, pz + nz * 0.92, 1.7, 1.7, Math.atan2(nx, nz));
  };
  const sx = cx + D * 12.5;
  const sz = cz + D * 12.5;
  tag(sx, sz, -D, D, true);
  tag(sx, sz, -D, -D, false);
  const nx = cx - D * 12.5;
  const nz = cz - D * 12.5;
  tag(nx, nz, -D, D, false);
  tag(nx, nz, D, D, true);

  /* The cage. */
  const x0 = 27.2;
  const x1 = 48.8;
  const z0 = -52.8;
  const z1 = -39.2;
  b.flat(P.asphalt, x0, z0, x1, z1, Y_ROAD + 0.002);
  const yl = Y_LINE;
  b.flat(P.sambal, x0 + 0.8, z0 + 0.8, x1 - 0.8, z0 + 0.9, yl);
  b.flat(P.sambal, x0 + 0.8, z1 - 0.9, x1 - 0.8, z1 - 0.8, yl);
  b.flat(P.sambal, x0 + 0.8, z0 + 0.8, x0 + 0.9, z1 - 0.8, yl);
  b.flat(P.sambal, x1 - 0.9, z0 + 0.8, x1 - 0.8, z1 - 0.8, yl);
  b.flat(P.sambal, cx - 0.05, z0 + 0.8, cx + 0.05, z1 - 0.8, yl);
  b.ring(P.sambal, cx, yl, cz, 1.7, 1.82, 20);
  const opts = { bars: true };
  fence(k, x0, z0, x1, z0, 4, P.black, opts);
  fence(k, x0, z0, x0, z1, 4, P.black, opts);
  fence(k, x1, z0, x1, z1, 4, P.black, opts);
  fence(k, x0, z1, 36.5, z1, 4, P.black, opts);
  fence(k, 39.5, z1, x1, z1, 4, P.black, opts);
  // Red gate frame on the south side (SPOTS.rival_gate).
  b.boxB(P.sambal, 36.5, 0, z1, 0.2, 4.3, 0.2);
  b.boxB(P.sambal, 39.5, 0, z1, 0.2, 4.3, 0.2);
  b.box(P.sambal, 38, 4.2, z1, 3.2, 0.2, 0.2);
  for (const gx of [36.5, 39.5]) w.addPost(gx, z1, 0.14);
  // Steel goals.
  for (const s of [-1, 1]) {
    const gx = cx + s * 9.8;
    for (const zz of [-1, 1]) {
      b.boxB(P.white, gx, 0, cz + zz * 1.5, 0.1, 2, 0.1);
      b.strut(P.white, gx, 2, cz + zz * 1.5, gx + s * 0.8, 0.05, cz + zz * 1.5, 0.03, 4);
      w.addCircle(gx, cz + zz * 1.5, 0.08, 2);
    }
    b.box(P.white, gx, 2, cz, 0.1, 0.1, 3.1);
  }
  lamp(k, x0 - 0.5, z1 + 0.5, 0.8, 5);
  lamp(k, x1 + 0.5, z0 - 0.5, -2.3, 5);

  /* The yard: drums, tyres, a dead car, a sofa. */
  drum(k, 21.6, -30.8, P.sambal);
  drum(k, 22.4, -31.2, P.langit);
  drum(k, 21.9, -31.9, P.kunyit);
  tyres(k, 23.4, -30.4, 4);
  tyres(k, 33.3, -37.6, 3);
  drum(k, 43.2, -37.4, P.langit);
  drum(k, 43.9, -38.0, P.sambal);
  car(k, 53.5, -31, false, P.cream, 1);
  b.boxB(P.kunyit, 30.2, 0, -34.2, 2.0, 0.45, 0.9, FABRIC);
  b.boxB(P.kunyit, 30.2, 0.45, -33.85, 2.0, 0.5, 0.25, FABRIC);
  w.addBox(29.2, -34.65, 31.2, -33.7, 0.95, false);
  crate(k, 25.2, -49.5, 0.8);
  tyres(k, 24.6, -38.4, 2);
  // Behind the cage.
  crate(k, 53.0, -59.8, 0.9);
  crate(k, 54.9, -59.4, 0.7, P.tehTarik);
  drum(k, 56.2, -60.8, P.sambal);
  tyres(k, 41, -56.5, 3);
  drum(k, 34, -63.4, P.langit);
  bush(k, 58.4, -45.5, 0.8);

  /* Jalan Sekolah stops at the big drain: chevron board and a "road closed" sign. */
  b.boxB(P.kunyit, 58.1, 0.35, -18.5, 0.2, 0.9, 6.6);
  for (let i = 0; i < 5; i++) b.panel(P.ink, 57.99, 0.8, -21 + i * 1.25, 0.5, 0.6, -HALF_PI, OPENING);
  b.boxB(P.metal, 58.1, 0, -21.5, 0.1, 0.4, 0.1);
  b.boxB(P.metal, 58.1, 0, -15.5, 0.1, 0.4, 0.1);
  w.addBox(57.9, -22, 58.3, -15, 1.3, false);
  signPost(k, 56.4, -23.2, 'tutup', -HALF_PI, 1.3, 0.5);
}

/* ------------------------------------------------------------------ */
/* Housing blocks, surau and shops in the middle of town               */
/* ------------------------------------------------------------------ */

function midBlocks(k: Kit): void {
  const { b, w } = k;

  /* West block: two terrace rows back to back, between Jalan Sekolah and the mamak. */
  terraceRow(k, frame('N', -50, -10.6), 4, 5.25, 6.0, { yard: 2.4, solid: false });
  terraceRow(k, frame('S', -50, 3.6), 4, 5.25, 6.0, { yard: 2.4, solid: false, colors: [P.wall, P.wallWarm, P.cream] });
  w.addBox(-50, -13, -29, 6, 3.2, true);

  /* East block: three houses facing Jalan Sekolah with a walled garden behind. */
  terraceRow(k, frame('N', 6, -10.6), 3, 14 / 3, 6.4, { yard: 2.4, solid: false, storeys: 2 });
  wall(k, 6, 1.3, 20, 1.5, 1.9, P.wall);
  b.boxB(P.wall, 6.1, 0, -1.45, 0.2, 1.9, 5.5);
  b.boxB(P.wall, 19.9, 0, -1.45, 0.2, 1.9, 5.5);
  // The garden wall is taller than the player: the camera may not go behind it.
  w.addBox(6, -13, 20, 1.5, 2.0, true);
  w.addBox(6, -10.6, 20, -4.2, 5.9, true);
  rainTree(k, 13, -1.4, 0.8, false);
  palm(k, 17.6, -0.6, 5.5, false);

  /* Surau Al-Hidayah between the two roads. */
  b.boxB(P.cream, -10.25, 0, -5.5, 7.5, 4.2, 11);
  b.roof(P.pandan, -10.25, 4.2, -5.5, 8.3, 1.6, 11.8, true, TILE);
  b.cyl(P.cream, -10.25, 4.9, -5.5, 1.5, 1.5, 0.9, 8);
  // The gilded dome.
  b.blob(P.kunyit, -10.25, 5.9, -5.5, 1.55, 1.5, 1.55, 1, GOLD);
  b.strut(P.kunyit, -10.25, 7.3, -5.5, -10.25, 8.1, -5.5, 0.04, 4, GOLD);
  // Minaret.
  b.cyl(P.cream, -7.2, 0, -0.7, 0.55, 0.65, 8.2, 8);
  b.cyl(P.pandan, -7.2, 8.2, -0.7, 0.8, 0.8, 0.25, 8, TILE);
  b.cyl(P.pandan, -7.2, 8.45, -0.7, 0.0, 0.6, 1.5, 8, TILE);
  for (let i = 0; i < 4; i++) {
    b.panel(P.langit, -6.48, 2.0, -9.5 + i * 2.1, 1.0, 2.0, HALF_PI);
    b.panel(P.langit, -14.02, 2.0, -9.5 + i * 2.1, 1.0, 2.0, -HALF_PI);
  }
  b.panel(P.wood, -10.25, 1.15, 0.03, 1.8, 2.3, 0);
  // Porch canopy over open ground: above CAMERA_CLEAR, the name board above it.
  b.boxB(P.pandan, -10.25, CAMERA_CLEAR, 0.7, 3.4, 0.14, 1.4);
  b.sign(SIGNS.surau, -10.25, CAMERA_CLEAR + 0.62, 0.04, 2.4, 0.9, 0);
  w.addBox(-14, -11, -6.5, 0, 4.2, true);
  w.addCircle(-7.2, -0.7, 0.7, 8, true);
  hedge(k, -15, -13, -5.9, -12.4, 1.0);
  palm(k, -12.8, 1.3, 6.5);

  /* Bungalow lot between the school and Jalan Harmoni. */
  wall(k, -15, -26.5, -6, -26.3, 1.8, P.wall);
  wall(k, -15, -46, -6, -45.8, 1.8, P.wall);
  b.boxB(P.wall, -14.9, 0, -36.15, 0.2, 1.8, 19.3);
  b.boxB(P.wall, -6.1, 0, -36.15, 0.2, 1.8, 19.3);
  // Taller than the player: the camera may not go behind it.
  w.addBox(-15, -46, -6, -26.3, 1.9, true);
  b.boxB(P.wallWarm, -10.5, 0, -37, 6.2, 6.0, 11);
  b.roof(P.roofRed, -10.5, 6.0, -37, 7.2, 1.8, 12, true);
  for (const z of [-40.5, -37, -33.5]) {
    b.panel(P.ink, -7.38, 1.7, z, 1.6, 1.2, HALF_PI);
    b.panel(P.ink, -7.38, 4.6, z, 1.6, 1.2, HALF_PI);
  }
  b.panel(P.ink, -10.5, 4.6, -31.48, 3.0, 1.2, 0);
  b.panel(P.wood, -10.5, 1.1, -31.48, 1.1, 2.2, 0);
  w.addBox(-13.6, -42.5, -7.4, -31.5, 6, true);
  b.boxB(P.langit, -10.5, 0.3, -28.8, 3.9, 0.62, 1.7, BODY_PAINT);
  b.boxB(P.ink, -10.7, 0.92, -28.8, 2.2, 0.52, 1.5);
  palm(k, -13.4, -44.3, 6.8, false);
  rainTree(k, -8.4, -44, 0.7, false);

  /* Shoplots north of the crossroad, facing Jalan Harmoni. */
  const sf = frame('W', -45, 7.5);
  shopRow(k, sf, 3, 6, 11.5, { signs: ['bengkel', 'basikal', 'dobi'] });
  // Back wall: graffiti, back doors, air-con.
  b.sign(SIGNS.graffitiB, 19.03, 1.7, -40, 2.6, 2.6, HALF_PI);
  b.sign(SIGNS.graffitiA, 19.03, 1.7, -31, 2.4, 2.4, HALF_PI);
  for (const z of [-43, -36, -29]) b.panel(P.metal, 19.02, 1.05, z, 0.9, 2.1, HALF_PI);
  for (const z of [-41.5, -34.5, -28.2]) aircon(k, 19.17, 3.6, z, HALF_PI);
  b.sign(SIGNS.liga, 13.25, 4.4, -26.97, 5.4, 1.01, 0);
  // Workshop clutter outside the bengkel.
  tyres(k, 6.6, -43.6, 3);
  drum(k, 6.5, -42.6, P.sambal);
  bikes(k, 6.45, -39.5, 2, false);

  /* Shops along the west edge with a covered five-foot way. */
  shopRow(k, frame('E', -13, -57), 9, 6.2, 9, {
    overhang: 2.4,
    signs: ['runcit', null, 'gunting', 'klinik', null, 'dobi', 'basikal', null, 'runcit'],
  });
  // Goods spilling onto the walkway.
  crate(k, -56.4, -10.2, 0.6, P.tehTarik);
  crate(k, -56.5, -9.4, 0.5);
  crate(k, -56.4, 40.4, 0.8);
  crate(k, -56.5, 39.4, 0.6, P.tehTarik);
  b.cyl(P.sambal, -56.5, 0, 0.6, 0.16, 0.16, 1.4, 6, PLASTIC); // barber pole
  b.cyl(P.white, -56.5, 1.4, 0.6, 0.18, 0.18, 0.12, 6, PLASTIC);
  bikes(k, -53.4, 2.6, 4, false);
  bikes(k, -53.4, 20.5, 3, false);
  car(k, -52.3, 32, false, P.cream, 1);
  car(k, -52.3, -6, false, P.sambal, -1);
}

/* ------------------------------------------------------------------ */
/* East edge: kampung house and banana grove by the big drain          */
/* ------------------------------------------------------------------ */

function kampung(k: Kit): void {
  const { b, w } = k;
  b.flat(P.tehTarik, 44, 20, 59.5, 36, Y_DIRT, SOIL);
  /* Wooden house on stilts with a zinc roof. */
  for (const x of [48.2, 52.5, 56.8]) for (const z of [22.7, 26.5, 30.3]) b.boxB(P.trunk, x, 0, z, 0.3, 1.3, 0.3);
  b.boxB(P.wood, 52.5, 1.3, 26.5, 10, 0.2, 9);
  b.boxB(P.tehTarik, 52.5, 1.5, 26.5, 9.4, 2.5, 8.4, WOOD);
  b.roof(P.roofZinc, 52.5, 4.0, 26.5, 11, 1.9, 10);
  b.box(P.roofZinc, 52.5, 3.98, 26.5, 11, 0.06, 10);
  for (const z of [24.2, 28.8]) {
    b.panel(P.ink, 47.78, 2.85, z, 1.2, 1.1, -HALF_PI);
    b.panel(P.white, 47.79, 2.85, z, 1.4, 1.3, -HALF_PI);
  }
  b.panel(P.wood, 47.76, 2.55, 26.5, 0.95, 2.0, -HALF_PI);
  // Front steps.
  for (let i = 0; i < 4; i++) b.boxB(P.wood, 47.3 - i * 0.32, 0, 26.5, 0.34, 1.3 - i * 0.32, 1.4);
  w.addBox(47.5, 22, 57.5, 31, 4, true);
  w.addBox(46.1, 25.7, 47.5, 27.3, 1.3, false);

  // Pangkin (day bed) under the tree, chicken coop, water tank.
  rainTree(k, 51.5, 39.5, 1.0);
  b.boxB(P.wood, 48.6, 0.42, 38.2, 2.2, 0.1, 1.4);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.boxB(P.wood, 48.6 + sx * 1.0, 0, 38.2 + sz * 0.6, 0.1, 0.42, 0.1);
  w.addBox(47.5, 37.5, 49.7, 38.9, 0.55, false);
  b.boxB(P.wood, 56.6, 0, 34.6, 1.8, 1.0, 1.2);
  b.roof(P.roofZinc, 56.6, 1.0, 34.6, 2.1, 0.5, 1.5);
  w.addBox(55.7, 34, 57.5, 35.2, 1.4, false);
  b.cyl(P.langit, 45.6, 0, 22.6, 0.75, 0.75, 1.5, 8, PLASTIC);
  w.addCircle(45.6, 22.6, 0.78, 1.5);
  // Washing in the open yard: a head-high sheet the camera must stay in front of.
  clothesLine(k, 44.2, 35.6, 46.9, 35.6, true);
  pot(k, 46.55, 24.6, 1.2, true);
  pot(k, 46.55, 28.4, 1.0, true);

  /* Banana grove and palms by the drain. */
  bananaTree(k, 56.6, 41.6);
  bananaTree(k, 58.4, 41.9);
  bananaTree(k, 56.1, 43.6);
  bananaTree(k, 59.0, 45.0);
  bananaTree(k, 55.4, 45.4);
  bananaTree(k, 53.2, 43.0);
  bananaTree(k, 44.6, 43.8);
  palm(k, 58.6, 37.6, 7.5);
  palm(k, 45.2, 18.6, 7);
  palm(k, 58.8, 19.4, 8);
  palm(k, 43.8, 40.6, 6.4);
  bush(k, 58.6, 47.2, 0.8);
  bush(k, 46.4, 31.8, 0.8);
  bush(k, 43.2, 27.6, 0.7);
}

/* ------------------------------------------------------------------ */
/* Street dressing: lamps, trees, signs, parked cars                   */
/* ------------------------------------------------------------------ */

function dressing(k: Kit): void {
  /* Jalan Sekolah. */
  for (const x of [-48, -36, -12, 12, 34, 48]) lamp(k, x, -23.6, 0);
  for (const x of [-42, -8, 30, 44]) lamp(k, x, -13.6, PI);
  for (const x of [-46, -30, -24.5, 9.5, 16]) rainTree(k, x, -23.9, 0.85);
  car(k, -41, -16.1, true, P.langit, -1);
  car(k, 12, -16.1, true, P.cream, 1);
  car(k, 37, -16.1, true, P.langit, 1);
  car(k, -2, -38, false, P.kunyit, 1);
  signPost(k, 5.0, -24.2, 'jalanSekolah', 0);
  signPost(k, -4.9, -13.5, 'jalanHarmoni', HALF_PI);
  signPost(k, -27.6, 39.6, 'jalanHarmoni', 0);
  // The school crossing: amber beacons either side of the yellow zebra.
  crossingBeacon(k, -27.5, -23.3);
  crossingBeacon(k, -27.5, -13.8);

  /* Jalan Harmoni, north and south arms. */
  lamp(k, 4.6, -36, -HALF_PI);
  lamp(k, -4.6, -6, HALF_PI);
  palm(k, 4.7, -9.5, 6.5);
  palm(k, 4.7, -3.5, 7);

  /* The mamak road. */
  lamp(k, -16, -4, -HALF_PI);
  lamp(k, -24.2, 8, HALF_PI);
  lamp(k, -16, 33, -HALF_PI);
  car(k, -18.2, -5.5, false, P.sambal, -1);
  car(k, -21.8, 33.5, false, P.kunyit, 1);

  /* Home street. */
  for (const x of [-46, -30, -12, 6]) lamp(k, x, 41.2, 0);
  lamp(k, 30, 47.2, PI);
  lamp(k, 50, 47.2, PI);
  for (const x of [-52, -36, 10.5]) rainTree(k, x, 39.2, 0.9);
  palm(k, -58.5, 41.5, 7);
  palm(k, -61, 51, 6.5);

  /* Greens between the court, the flats and the park. */
  rainTree(k, 23.5, 19.6, 1.0);
  rainTree(k, 36, 16.5, 1.1);
  rainTree(k, 48, 17, 0.9);
  rainTree(k, 9, 34, 1.1);
  rainTree(k, -4, 36, 1.0);
  rainTree(k, -10, 31.5, 0.8);
  palm(k, 2.5, 31, 6.8);
  bush(k, 22.6, 24.5, 0.7);
  bush(k, 6, 37.5, 0.8);
  bench(k, 0.5, 38.6, true, 1);

  /* Strip north of the mamak, and the verge by the shops. */
  palm(k, -47, 9.6, 6.6);
  palm(k, -38, 9.8, 7.2);
  palm(k, -30.5, 9.7, 6.2);

  /* Around the terminus and the shoplots. */
  rainTree(k, 22.5, -41, 0.9);
  palm(k, 20.4, -27.4, 6.6);
  stall(k, 12.5, -46.6, P.sambal);
  stall(k, 26.6, 18.2, P.kunyit);

  /* Utility poles and wires along the home street and the service lane. */
  powerLine(k, [
    [-53, 48.9],
    [-37, 48.9],
    [-21, 48.9],
    [-1.5, 48.9],
    [14, 48.9],
    [34, 48.9],
    [54, 48.9],
  ]);
  powerLine(k, [
    [-49.4, 40],
    [-49.4, 22],
    [-49.4, 7],
    [-49.4, -14.2],
  ]);
  powerLine(k, [
    [22, -26.2],
    [35, -26.2],
    [48, -26.2],
  ]);

  /* The town cats. */
  cat(k, 6.2, 0.6, 23.18, 0.4, P.kunyit); // on the court wall, watching the game
  cat(k, -41.45, 1.11, 24.9, 1.4, P.white); // on the mamak counter
  cat(k, -3.2, 0, 63.2, -2.2, P.white); // back lane
  cat(k, 46.7, 0.42, 38.0, -1.2, P.kunyit); // on the pangkin
  cat(k, 35.8, 0, -11.6, 0.9, P.white); // behind the flats
  cat(k, 39.2, 0.16, 38.55, 2.4, P.kunyit); // on the pond kerb, watching the water
}

/* ------------------------------------------------------------------ */
/* Beyond the boundary: what you see over the walls                    */
/* ------------------------------------------------------------------ */

function backdrop(k: Kit): void {
  const { b } = k;
  // Everything from here on is beyond the boundary: coarse trees, no extra shadow casters.
  k.far = true;
  /* More terraces south of the back wall. */
  for (const [x0, x1] of [
    [-70, -30],
    [-24, 22],
    [28, 72],
  ]) {
    const cx = (x0 + x1) / 2;
    b.boxB(P.wall, cx, 0, 72.5, x1 - x0, 3.4, 7);
    b.roof(P.roofRed, cx, 3.4, 72.5, x1 - x0 + 0.6, 1.7, 8);
  }
  for (const x of [-64, -40, -10, 14, 40, 62]) palm(k, x, 68 + (x % 3), 7.5, false);

  /* North: trees behind the wall, far towers and hills fading into the haze. */
  for (const x of [-60, -44, -30, -4, 8, 26, 46]) rainTree(k, x, -69.5 - (Math.abs(x) % 4), 1.15, false);
  for (const [x, z, h, c] of [
    [-40, -118, 34, P.cream],
    [-22, -126, 42, P.wall],
    [64, -112, 38, P.wallWarm],
    [-96, -40, 36, P.cream],
    [-104, 20, 30, P.wall],
    [110, 60, 36, P.cream],
    [20, 118, 40, P.wall],
    [-50, 124, 32, P.wallWarm],
  ]) {
    b.boxB(c, x, 0, z, 14, h, 10);
    b.boxB(P.concreteDark, x, h, z, 14.6, 0.8, 10.6);
  }
  b.cyl(P.leafDark, -70, 0, -165, 0, 70, 30, 7, { open: true });
  b.cyl(P.leafDark, 20, 0, -175, 0, 90, 38, 7, { open: true });
  b.cyl(P.leafDark, 110, 0, -150, 0, 60, 24, 7, { open: true });
  b.cyl(P.leafDark, 170, 0, 10, 0, 80, 32, 7, { open: true });
  b.cyl(P.leafDark, -175, 0, 40, 0, 80, 30, 7, { open: true });

  // No haze bands and no clouds here: the sky dome (Shading) starts in the fog colour at the
  // horizon, so the far ground melts into it by itself.

  /* East: houses and palms across the drain. */
  for (const [z0, z1] of [
    [-12, 22],
    [28, 62],
  ]) {
    const cz = (z0 + z1) / 2;
    b.boxB(P.wallWarm, 73, 0, cz, 7, 3.4, z1 - z0);
    b.roof(P.roofRed, 73, 3.4, cz, 8, 1.7, z1 - z0 + 0.6, true);
  }
  for (const z of [-58, -34, -6, 8, 25, 44, 58]) palm(k, 67.5 + (Math.abs(z) % 2), z, 7.5, false);
  for (const z of [-46, -20, 16, 50]) rainTree(k, 70, z, 1.0, false);

  /* West: the shop row hides most of it; trees behind the school wall. */
  for (const z of [-60, -48, -36]) rainTree(k, -69.5, z, 1.1, false);
  palm(k, -68, 47, 8, false);
}

/* ------------------------------------------------------------------ */
/* Assembly                                                            */
/* ------------------------------------------------------------------ */

/**
 * Build the whole town. `makeGoal` is ctx.art.createGoal (null in test scripts,
 * where a simple stand-in goal is built instead). `signs` are the two atlas materials.
 */
export function buildTown(makeGoal: GoalFactory | null, signs?: SignMaterials | null): Town {
  const group = new THREE.Group();
  group.name = 'town';
  const k: Kit = { b: new Batcher(), w: new ColliderWorld(), rnd: rng(20270101) };
  const goals: GoalZone[] = [];

  ground(k);
  roads(k);
  boundary(k);
  homeStreet(k);
  court(k, group, makeGoal, goals);
  mamak(k);
  park(k);
  flats(k);
  school(k);
  terminus(k);
  rivalTurf(k);
  midBlocks(k);
  kampung(k);
  dressing(k);
  backdrop(k);

  const buckets = k.b.summary();
  const stats = k.b.build(group, signs?.painted, signs?.lit);
  k.w.finalize();
  return { group, world: k.w, stats, goals, buckets };
}
