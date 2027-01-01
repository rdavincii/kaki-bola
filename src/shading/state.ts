/**
 * Shading department: state shared by the surface, sky and water modules.
 * One clock, one quality setting, the dev switches and every tuning number in one place.
 */
import type * as THREE from 'three';
import type { Quality } from '../core/contracts';

export interface ShadingState {
  quality: Quality;
  /** Arrives in initShading. null in headless tests: everything must still build. */
  renderer: THREE.WebGLRenderer | null;
  /** Counts tickShading calls. Used to run each once-per-frame job once. */
  frame: number;
}

export const STATE: ShadingState = {
  quality: 'high',
  renderer: null,
  frame: 0,
};

/**
 * The one shared time, in seconds. Sky and water materials hold this very object as their
 * `uKbTime` uniform, so advancing it here moves clouds, ripples and caustics everywhere.
 */
export const TIME: { value: number } = { value: 0 };

/** A/B switches for the Technical Director (window.__kbShading.switches in dev). */
export const SWITCHES = {
  /** Normal, roughness, AO and colour-variation detail on surfaces (high quality only). */
  detail: true,
  /** Noise clouds on the sky dome. */
  clouds: true,
  /** Planar reflection on water (high quality only). */
  reflection: true,
  /** Water takes the sun's shadow map. */
  waterShadows: true,
};

/** Tuning numbers. Changing one in dev needs __kbShading.apply() to reach live materials. */
export const TUNE = {
  /* ---- surfaces ---- */
  /** Multiplies every surface's normal strength. */
  normalGain: 1,
  /** Multiplies every surface's roughness-map amplitude. */
  roughGain: 1,
  /** Multiplies every surface's AO strength. */
  aoGain: 1,
  /** Multiplies every surface's colour variation (stains, patches, grime). */
  colourGain: 1,
  /** Anisotropic filtering of the detail tiles (clamped to what the GPU offers). */
  anisotropy: 4,

  /* ---- sky ---- */
  /** Radiance of the sun disc relative to sunColor (HDR: above 1 blooms). */
  sunDisc: { day: 9, evening: 7, night: 2.2 },
  /** Cloud density threshold: higher is a clearer sky. */
  cloudCover: { day: 0.6, evening: 0.57, night: 0.64 },
  /** Cloud drift in texture units per second. */
  windX: 0.004,
  windZ: 0.0015,

  /* ---- environment (image-based light) ---- */
  /**
   * What the environment alone adds to a white, matte, upward-facing surface, as luminance
   * in the linear HDR frame, at scene.environmentIntensity 1.
   */
  envLevel: { day: 0.12, evening: 0.1, night: 0.03 },

  /* ---- water ---- */
  /** Reflection target width in pixels (height is half of it). */
  reflectionSize: 512,
  /** Render the planar reflection every n-th frame. */
  reflectionEvery: 1,
  /** Fresnel: reflectance looking straight down, and the falloff exponent. */
  fresnelF0: 0.05,
  fresnelPower: 3.5,
  /** Ripple normal strength and how much the ripples bend the reflection. */
  rippleStrength: 0.55,
  reflectionDistort: 0.035,
  /** Caustic brightness on the bed. */
  causticGain: 1.6,
  /** Water absorption per metre of light path. */
  absorption: 1.4,
  /** Sun glint brightness (HDR). */
  glint: 3,
};

/** True only under the Vite dev server. Safe under tsx, where import.meta.env does not exist. */
export const IS_DEV: boolean = typeof import.meta.env !== 'undefined' && import.meta.env.DEV === true;
