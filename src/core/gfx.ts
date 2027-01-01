/**
 * Shared look: palette, cached materials, sky, light rig and water.
 * Every department uses these so the game reads as one world.
 * Owned by the Technical Director. READ-ONLY for departments.
 *
 * What a material, a sky or a body of water actually looks like is the Shading
 * department's work (src/shading). This file is the one door to it: departments keep
 * calling mat(), setupSky(), addLights() and createWater() and never import src/shading.
 */
import * as THREE from 'three';
import type { Atmosphere, MatOptions, Quality, SkyPreset, WaterOptions, WaterRig } from './contracts';
import {
  createEnvironment,
  createSkyDome,
  createSurfaceMaterial,
  createWater as createShadedWater,
  initShading,
  setShadingQuality,
  tickShading,
} from '../shading';

export type { MatOptions } from './contracts';

/** The Kaki Bola palette. The UI uses the same hex values. */
export const PALETTE = {
  ink: 0x1b1a2e,
  cream: 0xfff4dc,
  sambal: 0xe23d28,
  kunyit: 0xffc21a,
  pandan: 0x2fa866,
  langit: 0x3aa7e0,
  ungu: 0x7d4fd1,
  tehTarik: 0xc98a4b,

  grass: 0x5fb04a,
  grassDark: 0x4a963c,
  concrete: 0xb9b6ad,
  concreteDark: 0x8f8c86,
  asphalt: 0x4a4a55,
  roadLine: 0xf2e9c9,
  courtBlue: 0x3b78c4,
  courtRed: 0xc9503e,
  wall: 0xe9dcc3,
  wallWarm: 0xe8b98a,
  roofRed: 0xb8442f,
  roofZinc: 0x8fa3ad,
  wood: 0x8a5a33,
  metal: 0x6f7780,
  leaf: 0x3f9a4f,
  leafDark: 0x2d7a3f,
  trunk: 0x6b4a2f,
  white: 0xf5f5f5,
  black: 0x22222c,
} as const;

/* ------------------------------------------------------------------ */
/* Engine hooks                                                        */
/* ------------------------------------------------------------------ */

/** Called once by the engine, before any department builds anything. */
export function initGfx(renderer: THREE.WebGLRenderer, quality: Quality): void {
  initShading(renderer, quality);
}

/** Called by the engine when the quality setting changes. */
export function setGfxQuality(quality: Quality): void {
  setShadingQuality(quality);
}

/** Called by the engine once per frame: moves clouds, ripples, caustics and wind. */
export function tickGfx(dt: number): void {
  tickShading(dt);
}

/* ------------------------------------------------------------------ */
/* Materials                                                           */
/* ------------------------------------------------------------------ */

const cache = new Map<string, THREE.Material>();
const shared = new Set<THREE.Material>();

/**
 * A cached, shared material. Say what the surface is made of with `opts.surface` and it
 * gets its normal, roughness and ambient-occlusion detail. Unlit materials stay unlit.
 * Never dispose or mutate a material from here: it is shared by the whole game.
 */
export function mat(color: number, opts: MatOptions = {}): THREE.Material {
  const key = [
    color,
    opts.unlit ? 1 : 0,
    opts.emissive ?? -1,
    opts.emissiveIntensity ?? 1,
    opts.transparent ? 1 : 0,
    opts.opacity ?? 1,
    opts.doubleSide ? 1 : 0,
    opts.flat === false ? 0 : 1,
    opts.surface ?? '',
    opts.roughness ?? -1,
    opts.metalness ?? -1,
  ].join('|');
  let m = cache.get(key);
  if (m) return m;
  m = createSurfaceMaterial(color, opts);
  cache.set(key, m);
  shared.add(m);
  return m;
}

/** True for materials handed out by mat(). */
export function isSharedMaterial(m: THREE.Material): boolean {
  return shared.has(m);
}

/* ------------------------------------------------------------------ */
/* Sky and light                                                       */
/* ------------------------------------------------------------------ */

interface SkyLook {
  top: number;
  fog: number;
  sun: number;
  sunI: number;
  hemiSky: number;
  hemiGround: number;
  hemiI: number;
  /** Where the sun stands relative to the focus point, in metres. */
  sunAt: [number, number, number];
}

const SKY: Record<SkyPreset, SkyLook> = {
  day: { top: 0x8fd3f4, fog: 0xbfe6f5, sun: 0xfff2d6, sunI: 2.6, hemiSky: 0xcfe9ff, hemiGround: 0x8a7a5a, hemiI: 1.25, sunAt: [14, 26, 10] },
  // A lower sun in the evening: long warm shadows. The sun is warm and the fill is cool
  // violet, so dark courts and kits keep their own colour instead of all turning brown.
  evening: { top: 0xf7a65a, fog: 0xf3b98a, sun: 0xffca96, sunI: 2.6, hemiSky: 0xd6c8f2, hemiGround: 0x7d6a80, hemiI: 1.5, sunAt: [20, 17, 10] },
  night: { top: 0x1c2148, fog: 0x232a55, sun: 0xaabdff, sunI: 2.0, hemiSky: 0x7f8fd0, hemiGround: 0x3a3454, hemiI: 2.0, sunAt: [-10, 24, 12] },
};

function atmosphereOf(scene: THREE.Scene, preset: SkyPreset): Atmosphere {
  const s = SKY[preset];
  let a = scene.userData.atmosphere as Atmosphere | undefined;
  if (!a) {
    a = {
      preset,
      skyTop: s.top,
      haze: s.fog,
      fogNear: 60,
      fogFar: 170,
      sunDir: new THREE.Vector3(),
      sunColor: s.sun,
      sunIntensity: s.sunI,
      sun: null,
    };
    scene.userData.atmosphere = a;
  }
  a.preset = preset;
  a.skyTop = s.top;
  a.haze = s.fog;
  a.sunDir.set(s.sunAt[0], s.sunAt[1], s.sunAt[2]).normalize();
  a.sunColor = s.sun;
  a.sunIntensity = s.sunI;
  return a;
}

function clearSky(scene: THREE.Scene): void {
  const dome = scene.userData.skyDome as THREE.Object3D | undefined;
  if (dome) dome.removeFromParent();
  scene.userData.skyDome = undefined;
  scene.environment = null;
}

/**
 * Sky, distance fog and image-based light for a scene. Safe to call again on the same
 * scene (another visit, another time of day): the earlier sky is replaced.
 */
export function setupSky(scene: THREE.Scene, preset: SkyPreset = 'day', fogNear = 60, fogFar = 170): void {
  const s = SKY[preset];
  scene.background = new THREE.Color(s.top);
  scene.fog = new THREE.Fog(s.fog, fogNear, fogFar);

  const a = atmosphereOf(scene, preset);
  a.fogNear = fogNear;
  a.fogFar = fogFar;

  clearSky(scene);
  const dome = createSkyDome(a);
  if (dome) {
    scene.add(dome);
    scene.userData.skyDome = dome;
  }
  scene.environment = createEnvironment(a);
}

export interface LightRig {
  sun: THREE.DirectionalLight;
  hemi: THREE.HemisphereLight;
  /** Move the shadow frustum so it stays centred on a point (call when the focus moves). */
  setFocus(x: number, z: number): void;
  /** Also takes down the sky that setupSky() put up in this scene. */
  dispose(): void;
}

/**
 * The standard key + fill rig. Shadows only render when the engine quality is 'high';
 * meshes still need castShadow / receiveShadow set by their owner.
 * `shadowRadius` is the half-size of the shadowed square around the focus.
 */
export function addLights(
  scene: THREE.Scene,
  opts: { preset?: SkyPreset; shadowRadius?: number; shadows?: boolean } = {},
): LightRig {
  const preset = opts.preset ?? 'day';
  const s = SKY[preset];
  const radius = opts.shadowRadius ?? 24;

  const hemi = new THREE.HemisphereLight(s.hemiSky, s.hemiGround, s.hemiI);
  scene.add(hemi);

  const sun = new THREE.DirectionalLight(s.sun, s.sunI);
  const offset = new THREE.Vector3(s.sunAt[0], s.sunAt[1], s.sunAt[2]);
  sun.position.copy(offset);
  sun.castShadow = opts.shadows !== false;
  // Soft directional shadows: PCF with a blur radius, on a map big enough to keep its edge.
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.radius = 2.5;
  const cam = sun.shadow.camera;
  cam.near = 1;
  cam.far = 90;
  cam.left = -radius;
  cam.right = radius;
  cam.top = radius;
  cam.bottom = -radius;
  cam.updateProjectionMatrix();
  sun.shadow.bias = -0.0012;
  sun.shadow.normalBias = 0.05;
  scene.add(sun);
  scene.add(sun.target);

  const atmosphere = atmosphereOf(scene, preset);
  atmosphere.sun = sun;

  return {
    sun,
    hemi,
    setFocus(x, z) {
      sun.target.position.set(x, 0, z);
      sun.position.set(x + offset.x, offset.y, z + offset.z);
      sun.target.updateMatrixWorld();
    },
    dispose() {
      scene.remove(hemi, sun, sun.target);
      sun.shadow.map?.dispose();
      if (atmosphere.sun === sun) atmosphere.sun = null;
      clearSky(scene);
    },
  };
}

/* ------------------------------------------------------------------ */
/* Water                                                               */
/* ------------------------------------------------------------------ */

/**
 * A pond, a drain, a puddle: reflective surface, bed and caustics in one rig.
 * Add `rig.root` to your scene, call `rig.update(dt)` while it can be seen and
 * `rig.dispose()` when the scene goes.
 */
export function createWater(opts: WaterOptions): WaterRig {
  return createShadedWater(opts);
}

/* ------------------------------------------------------------------ */
/* Disposal                                                            */
/* ------------------------------------------------------------------ */

/**
 * Free the GPU memory of everything under `root` that is not shared:
 * geometries always, materials only when they did not come from mat().
 * Pass keepGeometry for geometries you cache and reuse.
 */
export function disposeObject(root: THREE.Object3D, keepGeometry?: Set<THREE.BufferGeometry>): void {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (mesh.geometry && !keepGeometry?.has(mesh.geometry)) mesh.geometry.dispose();
    const m = mesh.material;
    if (!m) return;
    for (const one of Array.isArray(m) ? m : [m]) {
      if (!isSharedMaterial(one)) one.dispose();
    }
  });
  root.removeFromParent();
}

/* Small math helpers shared by all departments. */
export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
/** Frame-rate independent smoothing factor: use as lerp(a, b, damp(rate, dt)). */
export const damp = (rate: number, dt: number): number => 1 - Math.exp(-rate * dt);
/** Shortest signed angle from a to b, in radians. */
export function angleDelta(a: number, b: number): number {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}
