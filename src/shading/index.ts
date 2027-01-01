/**
 * KAKI BOLA — Shading department.
 *
 * What a surface, the sky and a body of water look like. src/core/gfx.ts is the only caller;
 * this module must not import it (gfx imports us). Types come from src/core/contracts.ts.
 *
 *   surface.ts  physically based surfaces with procedural normal / roughness / AO detail
 *   sky.ts      the painted sky dome and the image-based light made from it
 *   water.ts    ripples, fresnel, planar reflection, bed and caustics
 *   tiles.ts    the procedural textures (built on the CPU, no GL context needed)
 *   noise.ts    tiling noise for those textures
 *   state.ts    shared clock, quality, dev switches and tuning numbers
 */
import type * as THREE from 'three';
import type { Atmosphere, MatOptions, Quality, WaterOptions, WaterRig } from '../core/contracts';
import { buildEnvironment, buildSkyDome, environmentGain, syncSky } from './sky';
import { IS_DEV, STATE, SWITCHES, TIME, TUNE } from './state';
import { SURFACES, applySurfaceTuning, createSurface, surfaceCount, syncSurfaces } from './surface';
import { refreshTileFilters } from './tiles';
import { buildWater, syncWater, tickWater, waterCount } from './water';

/** Re-read quality, switches and tuning numbers into everything already handed out. */
function applyAll(): void {
  syncSurfaces();
  applySurfaceTuning();
  refreshTileFilters();
  syncSky();
  syncWater();
}

/** Called once by the engine, before any department builds anything. */
export function initShading(renderer: THREE.WebGLRenderer, quality: Quality): void {
  STATE.renderer = renderer;
  STATE.quality = quality;
  applyAll();

  if (IS_DEV && typeof window !== 'undefined') {
    // A/B switches and tuning for the Technical Director. Change a value, then call apply().
    (window as unknown as Record<string, unknown>).__kbShading = {
      /** detail (surface maps), clouds (sky), reflection (planar, water), waterShadows. */
      switches: SWITCHES,
      tune: TUNE,
      /** Per-surface numbers: roughness, metalness, tile size, strengths. */
      surfaces: SURFACES,
      apply: applyAll,
      /** What is alive. */
      stats: () => ({ quality: STATE.quality, frame: STATE.frame, time: TIME.value, surfaces: surfaceCount(), waters: waterCount() }),
      /** The gain the environment of an atmosphere is scaled by to reach tune.envLevel. */
      environmentGain,
    };
  }
}

/** The quality setting changed. Materials already handed out must follow. */
export function setShadingQuality(quality: Quality): void {
  if (quality === STATE.quality) return;
  STATE.quality = quality;
  syncSurfaces();
  syncWater();
}

/** Once per frame: advance the shared time that drives clouds, ripples, caustics and wind. */
export function tickShading(dt: number): void {
  STATE.frame++;
  TIME.value += dt;
  tickWater(dt);
}

/** One new material for mat(). gfx caches it: this is called once per distinct (color, opts). */
export function createSurfaceMaterial(color: number, opts: MatOptions): THREE.Material {
  return createSurface(color, opts);
}

/**
 * The sky behind a scene: gradient, sun, clouds, stars at night. gfx adds it to the scene
 * and removes it again; geometry and material are cached here per preset, because nobody
 * disposes them.
 */
export function createSkyDome(atmosphere: Atmosphere): THREE.Object3D | null {
  return buildSkyDome(atmosphere);
}

/** Image-based light for scene.environment (null without a renderer). Cached per preset. */
export function createEnvironment(atmosphere: Atmosphere): THREE.Texture | null {
  return buildEnvironment(atmosphere);
}

/** A body of water: surface, bed and caustics. Origin at the centre, on the ground. */
export function createWater(opts: WaterOptions): WaterRig {
  return buildWater(opts);
}
