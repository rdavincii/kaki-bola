/**
 * Small pure helpers shared by the two minigame rule modules.
 * Nothing here touches three.js or the DOM, so the rules can be played headless.
 */

export type Rng = () => number;

export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/** Attribute value a brand-new player has. The games are calibrated at this value. */
export const BASE_ATTRIBUTE = 40;

/**
 * Turns an attribute (1..99) into a bonus factor: 0 for a new player, 1 at the cap.
 * Slightly negative below the starting value, never worse than -0.25.
 */
export function attributeBonus(value: number): number {
  return clamp((value - BASE_ATTRIBUTE) / (99 - BASE_ATTRIBUTE), -0.25, 1);
}

/** Seeded generator for repeatable headless runs. */
export function mulberry32(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Standard normal sample (Box-Muller). */
export function gauss(rng: Rng): number {
  let u = rng();
  if (u < 1e-9) u = 1e-9;
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(Math.PI * 2 * rng());
}
