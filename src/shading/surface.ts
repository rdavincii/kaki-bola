/**
 * Shading department: the "real surroundings" materials.
 *
 * Every lit surface is a MeshStandardMaterial. On high quality it is patched through
 * onBeforeCompile with procedural detail projected in world space (no UVs needed):
 *   1 read  the surface's packed detail tile: normal x, y + roughness + ambient occlusion
 *   2 reads one shared large-scale noise at two scales: stains, patches, wear, grime
 * The projection picks the world axis the face looks along (one read, not three). Low-poly
 * faceted geometry has one axis per face, so there are no seams inside a face.
 *
 * All detailed surfaces run the same shader: what differs is per-material uniforms, so the
 * renderer compiles one program per three.js variant (faceted or not, fog, shadows, ...).
 *
 * Low quality drops the KB_DETAIL define: the plain standard material, no texture reads.
 */
import * as THREE from 'three';
import type { MatOptions, Surface } from '../core/contracts';
import { STATE, SWITCHES, TUNE } from './state';
import { type TileId, getMacroTexture, getTile } from './tiles';

export interface SurfaceSpec {
  /** Base roughness and metalness (mat() options override them). */
  rough: number;
  metal: number;
  tile: TileId;
  /** World size of one repeat of the detail tile, in metres. */
  metres: number;
  /** Strength of the normal map. */
  normal: number;
  /** How far the roughness map moves the roughness, either way. */
  roughAmp: number;
  /** Strength of the ambient-occlusion map on indirect light. */
  ao: number;
  /** How much of that occlusion also darkens the base colour (joints, cracks). */
  cavity: number;
  /** Large-scale colour variation, as a fraction of the base colour. */
  colour: number;
  /** Darker repair patches, as a fraction. */
  patch: number;
  /** Dirt at the foot of vertical faces, as a fraction. */
  grime: number;
  /** Large-scale roughness variation (worn and wet-looking areas). */
  roughVar: number;
  /** World size of one repeat of the large-scale noise, in metres. */
  macroMetres: number;
  /** On vertical faces the large-scale noise is squeezed sideways by this: rain streaks. */
  streak: number;
  /** Turn the pattern so it runs down the slope of a pitched face (corrugated roofs). */
  slopeAlign: boolean;
}

function spec(
  rough: number,
  metal: number,
  tile: TileId,
  metres: number,
  normal: number,
  roughAmp: number,
  ao: number,
  cavity: number,
  colour: number,
  patch: number,
  grime: number,
  roughVar: number,
  extra: Partial<SurfaceSpec> = {},
): SurfaceSpec {
  return {
    rough,
    metal,
    tile,
    metres,
    normal,
    roughAmp,
    ao,
    cavity,
    colour,
    patch,
    grime,
    roughVar,
    macroMetres: 13,
    streak: 2.5,
    slopeAlign: false,
    ...extra,
  };
}

export type SurfaceKey = Exclude<Surface, 'plain'> | 'default';

/** What each surface is made of, in numbers. Live-tunable in dev (then call apply()). */
export const SURFACES: Record<SurfaceKey, SurfaceSpec> = {
  //               rough metal tile          metres normal rAmp  ao    cavity colour patch grime rVar
  default: spec(0.8, 0, 'concrete', 2.4, 0.35, 0.25, 0.5, 0.3, 0.05, 0, 0.05, 0.08),
  asphalt: spec(0.92, 0, 'grain', 1.6, 0.9, 0.3, 0.8, 0.5, 0.07, 0.07, 0, 0.1),
  concrete: spec(0.86, 0, 'concrete', 2.4, 0.6, 0.35, 0.7, 0.45, 0.07, 0.03, 0.07, 0.1),
  paving: spec(0.82, 0, 'tile', 1.6, 0.8, 0.35, 0.9, 0.6, 0.06, 0.03, 0.05, 0.08),
  plaster: spec(0.9, 0, 'concrete', 3.2, 0.35, 0.25, 0.5, 0.3, 0.06, 0, 0.08, 0.06, { streak: 3.5 }),
  brick: spec(0.88, 0, 'brick', 1.0, 1.0, 0.45, 1.0, 0.6, 0.06, 0, 0.07, 0.06),
  tile: spec(0.3, 0, 'tile', 1.2, 0.55, 0.5, 0.9, 0.55, 0.03, 0, 0.04, 0.1),
  wood: spec(0.72, 0, 'wood', 1.2, 0.7, 0.4, 0.9, 0.55, 0.07, 0, 0.05, 0.08),
  metal: spec(0.42, 0.6, 'metal', 1.5, 0.35, 0.35, 0.4, 0.2, 0.04, 0, 0.03, 0.15),
  zinc: spec(0.5, 0.45, 'corrugated', 0.6, 1.0, 0.3, 0.8, 0.35, 0.07, 0.04, 0, 0.18, { slopeAlign: true }),
  paint: spec(0.62, 0, 'concrete', 2.0, 0.3, 0.3, 0.45, 0.25, 0.05, 0.04, 0.03, 0.12),
  rubber: spec(0.95, 0, 'grain', 0.8, 0.5, 0.15, 0.6, 0.4, 0.04, 0, 0, 0.04),
  grass: spec(0.95, 0, 'organic', 1.4, 0.8, 0.15, 0.7, 0.45, 0.09, 0.05, 0, 0.03, { macroMetres: 9 }),
  soil: spec(0.97, 0, 'grain', 2.2, 0.85, 0.15, 0.8, 0.5, 0.08, 0.05, 0, 0.03, { macroMetres: 9 }),
  sand: spec(0.94, 0, 'grain', 1.0, 0.45, 0.15, 0.5, 0.3, 0.05, 0.02, 0, 0.03, { macroMetres: 9 }),
  foliage: spec(0.78, 0, 'organic', 0.9, 0.7, 0.3, 0.8, 0.5, 0.08, 0, 0, 0.05, { macroMetres: 5, streak: 1 }),
  bark: spec(0.95, 0, 'bark', 0.8, 1.0, 0.15, 1.0, 0.6, 0.06, 0, 0.05, 0.03, { streak: 1 }),
  fabric: spec(0.92, 0, 'weave', 0.25, 0.5, 0.15, 0.6, 0.35, 0.04, 0, 0, 0.03, { macroMetres: 5, streak: 1 }),
  plastic: spec(0.42, 0, 'concrete', 2.0, 0.12, 0.2, 0.2, 0.1, 0.02, 0, 0.02, 0.08, { streak: 1 }),
  glass: spec(0.08, 0, 'metal', 2.0, 0.04, 0.12, 0, 0, 0.02, 0, 0.03, 0.04),
};

/** Roughness and metalness of a lit material with no detail ('plain'). */
const PLAIN = { rough: 0.9, metal: 0 };

/* ------------------------------------------------------------------ */
/* The shader patch                                                    */
/* ------------------------------------------------------------------ */

/**
 * Each entry: the `#include` token that must exist in the r188 physical shader, and the
 * text that takes its place. scripts/shading/check-chunks.ts asserts every token.
 */
export interface ChunkPatch {
  stage: 'vertex' | 'fragment';
  token: string;
  replacement: string;
}

const VERTEX_PARS = /* glsl */ `
#ifdef KB_DETAIL
	varying vec3 vKbWorld;
#endif
`;

/* World position that is right for plain, instanced and batched meshes alike. */
const VERTEX_MAIN = /* glsl */ `
#ifdef KB_DETAIL
	vec4 kbWorldPos = vec4( transformed, 1.0 );
	#ifdef USE_BATCHING
		kbWorldPos = batchingMatrix * kbWorldPos;
	#endif
	#ifdef USE_INSTANCING
		kbWorldPos = instanceMatrix * kbWorldPos;
	#endif
	vKbWorld = ( modelMatrix * kbWorldPos ).xyz;
#endif
`;

const FRAGMENT_PARS = /* glsl */ `
#ifdef KB_DETAIL
	uniform sampler2D uKbDetail;
	uniform sampler2D uKbMacro;
	uniform vec4 uKbA;
	uniform vec4 uKbB;
	uniform vec4 uKbC;
	varying vec3 vKbWorld;
#endif
`;

/*
 * Runs right after three.js has made `normal` (from screen derivatives when faceted), and
 * before the lighting reads diffuseColor, roughnessFactor and normal.
 * textureGrad with gradients of the continuous world position keeps the mip level right
 * where the projection axis changes between two faces.
 */
const FRAGMENT_DETAIL = /* glsl */ `
float kbAo = 1.0;
#ifdef KB_DETAIL
	vec3 kbN = transformDirectionByInverseViewMatrix( normal, viewMatrix );
	vec3 kbAbs = abs( kbN );
	vec3 kbDx = dFdx( vKbWorld );
	vec3 kbDy = dFdy( vKbWorld );
	vec2 kbUv = vKbWorld.xz;
	vec2 kbGx = kbDx.xz;
	vec2 kbGy = kbDy.xz;
	vec3 kbT = vec3( 1.0, 0.0, 0.0 );
	vec3 kbB = vec3( 0.0, 0.0, 1.0 );
	float kbWall = 0.0;
	if ( kbAbs.y >= kbAbs.x && kbAbs.y >= kbAbs.z ) {
		if ( uKbC.x > 0.5 && kbAbs.x > kbAbs.z ) {
			kbUv = vKbWorld.zx;
			kbGx = kbDx.zx;
			kbGy = kbDy.zx;
			kbT = vec3( 0.0, 0.0, 1.0 );
			kbB = vec3( 1.0, 0.0, 0.0 );
		}
	} else if ( kbAbs.x >= kbAbs.z ) {
		kbUv = vKbWorld.zy;
		kbGx = kbDx.zy;
		kbGy = kbDy.zy;
		kbT = vec3( 0.0, 0.0, 1.0 );
		kbB = vec3( 0.0, 1.0, 0.0 );
		kbWall = 1.0;
	} else {
		kbUv = vKbWorld.xy;
		kbGx = kbDx.xy;
		kbGy = kbDy.xy;
		kbB = vec3( 0.0, 1.0, 0.0 );
		kbWall = 1.0;
	}
	vec4 kbTex = textureGrad( uKbDetail, kbUv * uKbA.x, kbGx * uKbA.x, kbGy * uKbA.x );
	#ifndef FLAT_SHADED
		float kbMax = max( kbAbs.x, max( kbAbs.y, kbAbs.z ) );
		float kbMin = min( kbAbs.x, min( kbAbs.y, kbAbs.z ) );
		float kbMid = kbAbs.x + kbAbs.y + kbAbs.z - kbMax - kbMin;
		kbTex = mix( vec4( 0.5, 0.5, 0.5, 1.0 ), kbTex, smoothstep( 0.0, 0.18, kbMax - kbMid ) );
	#endif
	vec2 kbMs = vec2( uKbB.x * mix( 1.0, uKbC.z, kbWall ), uKbB.x );
	vec2 kbMuv = kbUv * kbMs;
	vec4 kbM1 = textureGrad( uKbMacro, kbMuv, kbGx * kbMs, kbGy * kbMs );
	vec4 kbM2 = textureGrad( uKbMacro, kbMuv * 3.17 + vec2( 0.37, 0.71 ), kbGx * kbMs * 3.17, kbGy * kbMs * 3.17 );
	float kbVar = kbM1.r + kbM2.g - 1.0;
	float kbPatch = smoothstep( 0.56, 0.64, kbM1.b );
	float kbGrime = kbWall * ( 1.0 - smoothstep( 0.0, 0.8, vKbWorld.y ) ) * ( 0.4 + 0.6 * kbM2.a );
	kbAo = mix( 1.0, kbTex.a, uKbA.w );
	float kbTone = ( 1.0 + kbVar * uKbB.y ) * ( 1.0 - kbPatch * uKbB.z ) * ( 1.0 - kbGrime * uKbB.w ) * mix( 1.0, kbAo, uKbC.y );
	diffuseColor.rgb *= kbTone;
	roughnessFactor = clamp( roughnessFactor + ( kbTex.b - 0.5 ) * uKbA.z + kbVar * uKbC.w, 0.045, 1.0 );
	vec2 kbNxy = ( kbTex.rg * 2.0 - 1.0 ) * uKbA.y;
	vec3 kbBump = kbT * kbNxy.x + kbB * kbNxy.y;
	kbBump -= kbN * dot( kbBump, kbN );
	normal = transformDirection( kbN + kbBump, viewMatrix );
#endif
`;

/* The same occlusion three.js applies for an aoMap in r188, fed from the detail tile. */
const FRAGMENT_AO = /* glsl */ `
#ifdef KB_DETAIL
	reflectedLight.indirectDiffuse *= computeMultiBounceOcclusion( kbAo, material.diffuseContribution );
	float kbSpecOcc = computeSpecularOcclusion( saturate( dot( geometryNormal, geometryViewDir ) ), kbAo, material.roughness );
	reflectedLight.indirectSpecular *= computeMultiBounceOcclusion( kbSpecOcc, material.specularColorBlended );
#endif
`;

export const SURFACE_PATCHES: ChunkPatch[] = [
  { stage: 'vertex', token: '#include <common>', replacement: '#include <common>\n' + VERTEX_PARS },
  { stage: 'vertex', token: '#include <project_vertex>', replacement: '#include <project_vertex>\n' + VERTEX_MAIN },
  { stage: 'fragment', token: '#include <common>', replacement: '#include <common>\n' + FRAGMENT_PARS },
  {
    stage: 'fragment',
    token: '#include <normal_fragment_maps>',
    replacement: '#include <normal_fragment_maps>\n' + FRAGMENT_DETAIL,
  },
  { stage: 'fragment', token: '#include <aomap_fragment>', replacement: '#include <aomap_fragment>\n' + FRAGMENT_AO },
];

/** Names from the r188 shader that the injected GLSL relies on. Asserted by the check script. */
export const SURFACE_REQUIRES: { stage: 'vertex' | 'fragment'; name: string }[] = [
  { stage: 'vertex', name: 'vec3 transformed' },
  { stage: 'vertex', name: 'batchingMatrix' },
  { stage: 'vertex', name: 'instanceMatrix * mvPosition' },
  { stage: 'fragment', name: 'vec3 transformDirectionByInverseViewMatrix(' },
  { stage: 'fragment', name: 'vec3 transformDirection(' },
  { stage: 'fragment', name: 'float roughnessFactor' },
  { stage: 'fragment', name: 'vec4 diffuseColor' },
  { stage: 'fragment', name: 'vec3 normal' },
  { stage: 'fragment', name: 'vec3 geometryNormal' },
  { stage: 'fragment', name: 'vec3 geometryViewDir' },
  { stage: 'fragment', name: 'ReflectedLight reflectedLight' },
  { stage: 'fragment', name: 'float computeSpecularOcclusion(' },
  { stage: 'fragment', name: 'vec3 computeMultiBounceOcclusion(' },
  { stage: 'fragment', name: 'material.diffuseContribution' },
  { stage: 'fragment', name: 'material.specularColorBlended' },
  { stage: 'fragment', name: 'PhysicalMaterial material' },
];

/** Apply the patch to a pair of shader sources. Throws when a token is missing. */
export function patchSurfaceShader(vertexShader: string, fragmentShader: string): { vertexShader: string; fragmentShader: string } {
  let v = vertexShader;
  let f = fragmentShader;
  for (const p of SURFACE_PATCHES) {
    const src = p.stage === 'vertex' ? v : f;
    if (!src.includes(p.token)) throw new Error(`[shading] ${p.stage} shader has no ${p.token}`);
    const out = src.replace(p.token, p.replacement);
    if (p.stage === 'vertex') v = out;
    else f = out;
  }
  return { vertexShader: v, fragmentShader: f };
}

/* ------------------------------------------------------------------ */
/* Materials and their registry                                        */
/* ------------------------------------------------------------------ */

interface DetailUniforms {
  uKbDetail: { value: THREE.Texture };
  uKbMacro: { value: THREE.Texture };
  uKbA: { value: THREE.Vector4 };
  uKbB: { value: THREE.Vector4 };
  uKbC: { value: THREE.Vector4 };
}

interface Entry {
  key: SurfaceKey;
  uniforms: DetailUniforms;
}

/** Every detailed material handed out. mat() caches them for the whole session, so do we. */
const registry = new Map<THREE.MeshStandardMaterial, Entry>();

const PROGRAM_KEY = 'kb-surface-1';

function detailOn(): boolean {
  return STATE.quality === 'high' && SWITCHES.detail;
}

function writeUniforms(e: Entry): void {
  const s = SURFACES[e.key];
  e.uniforms.uKbDetail.value = getTile(s.tile);
  e.uniforms.uKbA.value.set(1 / s.metres, s.normal * TUNE.normalGain, s.roughAmp * TUNE.roughGain, Math.min(1, s.ao * TUNE.aoGain));
  e.uniforms.uKbB.value.set(1 / s.macroMetres, s.colour * TUNE.colourGain, s.patch * TUNE.colourGain, s.grime * TUNE.colourGain);
  e.uniforms.uKbC.value.set(s.slopeAlign ? 1 : 0, s.cavity, s.streak, s.roughVar * TUNE.roughGain);
}

function setDefine(m: THREE.MeshStandardMaterial, on: boolean): void {
  const defines = (m.defines ??= {});
  const has = defines.KB_DETAIL !== undefined;
  if (has === on) return;
  if (on) defines.KB_DETAIL = '';
  else delete defines.KB_DETAIL;
  m.needsUpdate = true;
}

function onBeforeCompile(this: THREE.MeshStandardMaterial, shader: THREE.WebGLProgramParametersWithUniforms): void {
  const e = registry.get(this);
  if (!e) return;
  // The same uniform objects every time three.js builds a variant of this material, so a
  // value changed later reaches every variant.
  shader.uniforms.uKbDetail = e.uniforms.uKbDetail;
  shader.uniforms.uKbMacro = e.uniforms.uKbMacro;
  shader.uniforms.uKbA = e.uniforms.uKbA;
  shader.uniforms.uKbB = e.uniforms.uKbB;
  shader.uniforms.uKbC = e.uniforms.uKbC;
  const patched = patchSurfaceShader(shader.vertexShader, shader.fragmentShader);
  shader.vertexShader = patched.vertexShader;
  shader.fragmentShader = patched.fragmentShader;
}

function programKey(): string {
  return PROGRAM_KEY;
}

const scratch = new THREE.Color();

export function createSurface(color: number, opts: MatOptions): THREE.Material {
  const side = opts.doubleSide ? THREE.DoubleSide : THREE.FrontSide;
  const transparent = opts.transparent ?? false;
  const opacity = opts.opacity ?? 1;

  if (opts.unlit) {
    const basic = new THREE.MeshBasicMaterial({ color, transparent, opacity, side });
    if (opts.emissive !== undefined) {
      // An unlit surface is its own light: emissive times intensity sets how bright, so
      // EMISSIVE_GLOW makes it bloom like a lit material's emissive does.
      scratch.setHex(opts.emissive).multiplyScalar(opts.emissiveIntensity ?? 1);
      basic.color.setRGB(
        Math.max(basic.color.r, scratch.r),
        Math.max(basic.color.g, scratch.g),
        Math.max(basic.color.b, scratch.b),
      );
    }
    if (transparent) basic.depthWrite = false;
    return basic;
  }

  const key: SurfaceKey | null = opts.surface === 'plain' ? null : (opts.surface ?? 'default');
  const base = key ? SURFACES[key] : PLAIN;
  const m = new THREE.MeshStandardMaterial({
    color,
    roughness: opts.roughness ?? base.rough,
    metalness: opts.metalness ?? base.metal,
    flatShading: opts.flat !== false,
    emissive: opts.emissive ?? 0x000000,
    emissiveIntensity: opts.emissiveIntensity ?? 1,
    transparent,
    opacity,
    side,
  });
  if (transparent) m.depthWrite = false;
  if (!key) return m;

  const entry: Entry = {
    key,
    uniforms: {
      uKbDetail: { value: getTile(SURFACES[key].tile) },
      uKbMacro: { value: getMacroTexture() },
      uKbA: { value: new THREE.Vector4() },
      uKbB: { value: new THREE.Vector4() },
      uKbC: { value: new THREE.Vector4() },
    },
  };
  writeUniforms(entry);
  registry.set(m, entry);
  m.onBeforeCompile = onBeforeCompile;
  m.customProgramCacheKey = programKey;
  setDefine(m, detailOn());
  return m;
}

/** Quality or the detail switch changed: every material already handed out follows. */
export function syncSurfaces(): void {
  const on = detailOn();
  for (const m of registry.keys()) setDefine(m, on);
}

/** Push SURFACES and TUNE into the live materials (dev tuning). */
export function applySurfaceTuning(): void {
  for (const e of registry.values()) writeUniforms(e);
}

export function surfaceCount(): number {
  return registry.size;
}
