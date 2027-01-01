/**
 * KAKI BOLA — town master plan. Owned by the Technical Director. READ-ONLY.
 *
 * The World department builds the town around these anchors.
 * The Narrative department places characters on SPOTS.
 *
 * Map: x grows east, z grows south. North is -z. The town is a square of
 * TOWN.half metres each way from the origin. Ground is flat at y = 0.
 * yaw 0 faces +z (south). yaw Math.PI faces north. yaw Math.PI / 2 faces east.
 */

export const TOWN = {
  /** Playable half-extent. The boundary sits at +/- half on both axes. */
  half: 66,
  name: 'Taman Harmoni',
};

export interface Area {
  name: string;
  /** Centre. */
  x: number;
  z: number;
  /** Footprint: w along x, d along z. */
  w: number;
  d: number;
  note: string;
}

export const AREAS = {
  home: {
    name: 'Rumah (home)',
    x: -8,
    z: 55,
    w: 40,
    d: 8,
    note: 'Row of terrace houses along the south edge. The player lives at the house behind SPOTS.home_door.',
  },
  kampungCourt: {
    name: 'Gelanggang Taman',
    x: 0,
    z: 16,
    w: 24,
    d: 14,
    note: 'Open concrete street court with painted lines and a small goal at each end (goals on the east and west ends). Heart of the town.',
  },
  mamak: {
    name: 'Restoran Uncle Raju',
    x: -36,
    z: 20,
    w: 18,
    d: 18,
    note: 'Open-air mamak stall: zinc roof, counter, plastic tables and stools, a TV. The mentor works here.',
  },
  park: {
    name: 'Taman Permainan',
    x: 30,
    z: 34,
    w: 24,
    d: 24,
    note: 'Small park: playground, benches, a tall concrete practice wall on the east side (SPOTS.park_wall faces it).',
  },
  flats: {
    name: 'Flat Seri Bayu',
    x: 40,
    z: -4,
    w: 18,
    d: 12,
    note: 'A tall block of flats. The stairwell door is on the south face at SPOTS.flats_door. The rooftop cage is a match venue only, not walkable.',
  },
  schoolField: {
    name: 'Padang SK Taman Harmoni',
    x: -34,
    z: -36,
    w: 34,
    d: 22,
    note: 'Grass school field with a fence. The school building stands north of it. Gate at SPOTS.school_gate.',
  },
  rivalTurf: {
    name: 'Gelanggang Besi',
    x: 38,
    z: -46,
    w: 22,
    d: 14,
    note: 'Steel cage court under a concrete flyover, graffiti on the pillars. Home of the rival crew. Gate on the south side (facing the town) at SPOTS.rival_gate.',
  },
  busStop: {
    name: 'Perhentian Bas',
    x: 2,
    z: -60,
    w: 8,
    d: 4,
    note: 'Bus stop on the north road. The academy scout arrives here.',
  },
} satisfies Record<string, Area>;

export type AreaId = keyof typeof AREAS;

export interface Spot {
  x: number;
  z: number;
  /** Default facing for a character standing here. */
  yaw: number;
}

const N = Math.PI;
const S = 0;
const E = Math.PI / 2;
const W = -Math.PI / 2;

/**
 * Named standing points. The World department keeps a clear circle of radius 3 m
 * around every spot (no props, no colliders) and makes sure each is reachable on foot.
 */
export const SPOTS = {
  home_door: { x: -8, z: 49, yaw: N },
  home_street: { x: -3, z: 45, yaw: N },

  court_center: { x: 0, z: 16, yaw: S },
  court_west: { x: -15, z: 16, yaw: E },
  court_east: { x: 15, z: 16, yaw: W },
  court_south: { x: 0, z: 26, yaw: N },
  court_north: { x: 4, z: 6, yaw: S },
  court_bench: { x: -6, z: 26, yaw: N },

  mamak_counter: { x: -38, z: 17, yaw: E },
  mamak_table: { x: -32, z: 23, yaw: N },
  mamak_front: { x: -25, z: 19, yaw: E },

  park_center: { x: 30, z: 34, yaw: W },
  park_wall: { x: 37, z: 31, yaw: E },
  park_bench: { x: 23, z: 40, yaw: N },
  park_gate: { x: 17, z: 33, yaw: W },

  flats_door: { x: 40, z: 5, yaw: S },
  flats_front: { x: 34, z: 8, yaw: S },
  flats_side: { x: 47, z: 8, yaw: W },

  school_gate: { x: -20, z: -22, yaw: S },
  school_side: { x: -34, z: -22, yaw: N },
  school_corner: { x: -52, z: -22, yaw: E },

  rival_gate: { x: 38, z: -36, yaw: N },
  rival_side: { x: 24, z: -44, yaw: E },

  crossroad: { x: 0, z: -22, yaw: S },
  bus_stop: { x: 2, z: -56, yaw: S },
} satisfies Record<string, Spot>;

export type SpotId = keyof typeof SPOTS;
