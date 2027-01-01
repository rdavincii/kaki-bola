/**
 * What the town is made of.
 *
 * Every palette colour has one material it stands for when a part says nothing
 * (P.asphalt is asphalt, P.wall is plaster, P.leaf is foliage ...). A part made of something
 * else passes one of the options below: `b.boxB(P.sambal, ..., PLASTIC)`.
 *
 * Which parts cast a shadow is decided here as well, per material, so the shadow pass only
 * draws what reads from the third-person camera: buildings, roofs, walls, crowns, trunks and
 * poles. Cars, bikes and stalls get a soft patch on the ground instead (SHADE), which also
 * grounds them on low quality where there are no shadows at all.
 */
import { EMISSIVE_GLOW, type Surface } from '../core/contracts';
import { PALETTE } from '../core/gfx';
import type { PartOpts } from './batch';

const P = PALETTE;

const BY_COLOR = new Map<number, Surface>([
  [P.grass, 'grass'],
  [P.grassDark, 'grass'],
  [P.concrete, 'concrete'],
  [P.concreteDark, 'concrete'],
  [P.asphalt, 'asphalt'],
  [P.roadLine, 'paint'],
  [P.courtBlue, 'paint'],
  [P.courtRed, 'paint'],
  [P.wall, 'plaster'],
  [P.wallWarm, 'plaster'],
  [P.cream, 'plaster'],
  [P.roofRed, 'tile'],
  [P.roofZinc, 'zinc'],
  [P.wood, 'wood'],
  [P.metal, 'metal'],
  [P.leaf, 'foliage'],
  [P.leafDark, 'foliage'],
  [P.trunk, 'bark'],
  [P.black, 'rubber'],
  [P.ink, 'glass'],
]);

/** The material a palette colour stands for. The accent colours are paint. */
export function surfaceOf(color: number): Surface {
  return BY_COLOR.get(color) ?? 'paint';
}

/** True when parts of this material cast a shadow unless they say otherwise. */
export function castsShadow(color: number, surface: Surface): boolean {
  switch (surface) {
    case 'plaster':
    case 'brick':
    case 'concrete':
    case 'tile':
    case 'zinc':
    case 'bark':
      return true;
    case 'foliage':
      // The light crowns carry the shade of a tree. Hedges, bushes and undersides do not.
      return color === P.leaf;
    case 'metal':
      // Lamp posts and fence posts. Painted and black steel is thin bars and small parts.
      return color === P.metal;
    default:
      return false;
  }
}

const of = (surface: Surface): PartOpts => ({ mat: { surface } });

export const PAVING = of('paving');
export const TILE = of('tile');
/** Floor tiles: the same material as a roof, but nothing to cast. */
export const FLOOR_TILE: PartOpts = { mat: { surface: 'tile' }, cast: false };
export const METAL = of('metal');
export const WOOD = of('wood');
export const PLASTIC = of('plastic');
export const FABRIC = of('fabric');
export const RUBBER = of('rubber');
export const SOIL = of('soil');
export const ASPHALT = of('asphalt');

/** Body panels of cars, the bus and motorbikes: the same smooth gloss as plastic, one draw call for both. */
export const BODY_PAINT = PLASTIC;
/** Gilded metal: the dome of the surau. */
export const GOLD: PartOpts = { mat: { surface: 'metal', roughness: 0.32, metalness: 0.9 } };
/** A dark doorway or an open shop front: nothing to see, nothing to reflect. */
export const OPENING: PartOpts = { mat: { surface: 'plain', roughness: 1, metalness: 0 } };
/** Standing water at the bottom of a roadside drain: dark, with a soft shine. */
export const WET: PartOpts = { mat: { surface: 'plain', roughness: 0.3, metalness: 0 } };

/** A light that is on in daylight and blooms: tube lights, beacons, lit panels. */
export const glow = (color: number): PartOpts => ({
  mat: { surface: 'plastic', emissive: color, emissiveIntensity: EMISSIVE_GLOW },
  cast: false,
});

/**
 * Soft dark patch under a parked car, a row of bikes or a stall. Drawn before the other
 * see-through things, so fences and nets in front of it are not painted over.
 */
export const SHADE: PartOpts = { mat: { unlit: true, transparent: true, opacity: 0.3 }, back: true };
