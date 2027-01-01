/**
 * Shading department: water.
 *
 * One opaque surface mesh per body of water. Its shader draws everything:
 *   - ripple normals from a noise texture, drifting with the flow (2 reads)
 *   - the bed, found by following the refracted view ray down to `bedDepth` (parallax, no
 *     second mesh and no transparency), with the basin's side walls where the ray leaves the
 *     footprint, pebbles and animated caustics (3 reads, 1 on low quality)
 *   - Beer-Lambert tint: `color` in the shallows, `deepColor` where the light path is long
 *   - fresnel between that and the reflection, plus a sun glint
 *   - the sun's shadow map (so a drain under a flyover has no glint and no caustics)
 *
 * Reflection. High quality, `reflect` not false: a planar reflection, the scene drawn from
 * the mirrored camera into a small HDR target. Only ONE body of water owns the reflection
 * in a frame (the one that is biggest on screen); the others, and everything on low quality,
 * reflect the sky colours instead. The reflection is rendered from tickWater(), that is
 * BEFORE the Rendering department's pipeline starts its frame, never inside it: no
 * framebuffer switch in the middle of their pass, and their state is untouched.
 */
import * as THREE from 'three';
import type { Atmosphere, WaterOptions, WaterRig } from '../core/contracts';
import { STATE, SWITCHES, TIME, TUNE } from './state';
import { getCausticTexture, getRippleTexture } from './tiles';

/* ------------------------------------------------------------------ */
/* Shaders                                                             */
/* ------------------------------------------------------------------ */

/* The chunk sequence is the one of three.js' own ShadowMaterial (ShaderLib.shadow), which is
 * the smallest built-in shader that receives shadows and fog. */
const WATER_VERTEX = /* glsl */ `
uniform mat4 uKbReflMatrix;

varying vec3 vKbWorld;
varying vec4 vKbRefl;

#include <common>
#include <batching_pars_vertex>
#include <fog_pars_vertex>
#include <morphtarget_pars_vertex>
#include <skinning_pars_vertex>
#include <logdepthbuf_pars_vertex>
#include <shadowmap_pars_vertex>

void main() {

	#include <batching_vertex>

	#include <beginnormal_vertex>
	#include <morphinstance_vertex>
	#include <morphnormal_vertex>
	#include <skinbase_vertex>
	#include <skinnormal_vertex>
	#include <defaultnormal_vertex>

	#include <begin_vertex>
	#include <morphtarget_vertex>
	#include <skinning_vertex>
	#include <project_vertex>
	#include <logdepthbuf_vertex>

	#include <worldpos_vertex>
	#include <shadowmap_vertex>
	#include <fog_vertex>

	vec4 kbWorldPos = modelMatrix * vec4( transformed, 1.0 );
	vKbWorld = kbWorldPos.xyz;
	vKbRefl = uKbReflMatrix * kbWorldPos;

}
`;

const WATER_FRAGMENT = /* glsl */ `
uniform float uKbTime;
uniform sampler2D uKbRipple;
uniform sampler2D uKbCaustic;
uniform sampler2D uKbRefl;
uniform float uKbReflMix;
uniform mat4 uKbInv;
uniform vec3 uKbShallow;
uniform vec3 uKbDeep;
uniform vec3 uKbBed;
uniform vec3 uKbTop;
uniform vec3 uKbHaze;
uniform vec3 uKbSunDir;
uniform vec3 uKbSunCol;
uniform vec3 uKbSunDisc;
uniform vec3 uKbAmbient;
uniform vec4 uKbShape;
uniform vec4 uKbFlow;
uniform vec4 uKbOptics;
uniform vec4 uKbLight;

varying vec3 vKbWorld;
varying vec4 vKbRefl;

#include <common>
#include <fog_pars_fragment>
#include <bsdfs>
#include <lights_pars_begin>
#include <logdepthbuf_pars_fragment>
#include <shadowmap_pars_fragment>
#include <shadowmask_pars_fragment>

void main() {

	#include <logdepthbuf_fragment>

	vec3 kbView = cameraPosition - vKbWorld;
	float kbDist = length( kbView );
	kbView = kbView / max( kbDist, 0.0001 );

	// Ripples: two scrolling reads of one slope texture, the second turned a quarter.
	vec2 kbFlowUv = vKbWorld.xz * uKbFlow.z;
	vec2 kbDrift = uKbFlow.xy * ( uKbFlow.z * uKbTime );
	vec4 kbR1 = texture2D( uKbRipple, kbFlowUv - kbDrift + vec2( uKbTime * 0.013, uKbTime * 0.008 ) );
	vec4 kbR2 = texture2D( uKbRipple, ( kbFlowUv.yx - kbDrift.yx ) * 1.9 + vec2( 0.43 - uKbTime * 0.017, 0.17 + uKbTime * 0.011 ) );
	vec2 kbSlope = ( kbR1.rg - 0.5 ) * 2.0 + ( kbR2.gr - 0.5 ) * 1.4;
	float kbCalm = uKbFlow.w / ( 1.0 + kbDist * 0.03 );
	vec3 kbN = normalize( vec3( - kbSlope.x * kbCalm, 1.0, - kbSlope.y * kbCalm ) );

	float kbNdotV = max( dot( kbN, kbView ), 0.0 );
	float kbFresnel = uKbOptics.x + ( 1.0 - uKbOptics.x ) * pow( 1.0 - kbNdotV, uKbOptics.y );

	float kbShadow = 1.0;
	#ifdef KB_WATER_SHADOWS
		kbShadow = getShadowMask();
	#endif

	// What the surface mirrors. Without a planar reflection: the sky gradient and the sun.
	vec3 kbR = reflect( - kbView, kbN );
	kbR.y = abs( kbR.y );
	float kbRise = 1.0 - exp( - 3.2 * max( kbR.y - 0.015, 0.0 ) );
	vec3 kbSky = mix( uKbHaze, uKbTop, kbRise );
	kbSky += uKbSunDisc * ( pow( max( dot( kbR, uKbSunDir ), 0.0 ), 700.0 ) * kbShadow );

	#ifdef KB_WATER_PLANAR
		vec2 kbRuv = vKbRefl.xy / max( vKbRefl.w, 0.0001 ) + kbN.xz * ( uKbOptics.z / ( 1.0 + kbDist * 0.08 ) );
		kbRuv = clamp( kbRuv, vec2( 0.002 ), vec2( 0.998 ) );
		kbSky = mix( kbSky, texture2D( uKbRefl, kbRuv ).rgb, uKbReflMix );
	#endif

	// Under the surface: follow the refracted ray, in the rig's own space, down to the bed
	// or out through a side wall of the basin, whichever comes first.
	vec3 kbRefr = refract( - kbView, kbN, 0.75 );
	vec3 kbLp = ( uKbInv * vec4( vKbWorld, 1.0 ) ).xyz;
	vec3 kbLd = ( uKbInv * vec4( kbRefr, 0.0 ) ).xyz;
	float kbDown = max( - kbLd.y, 0.05 );
	float kbTBed = uKbShape.z / kbDown;
	float kbTWall = kbTBed;
	#ifdef KB_WATER_DISC
		float kbQa = max( dot( kbLd.xz, kbLd.xz ), 0.000001 );
		float kbQb = dot( kbLp.xz, kbLd.xz );
		float kbQc = dot( kbLp.xz, kbLp.xz ) - uKbShape.x * uKbShape.x;
		kbTWall = ( sqrt( max( kbQb * kbQb - kbQa * kbQc, 0.0 ) ) - kbQb ) / kbQa;
	#else
		vec2 kbSafe = vec2( abs( kbLd.x ) > 0.0001 ? kbLd.x : 0.0001, abs( kbLd.z ) > 0.0001 ? kbLd.z : 0.0001 );
		vec2 kbExit = ( uKbShape.xy * sign( kbSafe ) - kbLp.xz ) / kbSafe;
		kbTWall = min( kbExit.x, kbExit.y );
	#endif
	kbTWall = max( kbTWall, 0.0 );
	float kbT = min( kbTBed, kbTWall );
	float kbIsWall = step( kbTWall, kbTBed );
	vec3 kbHit = vKbWorld + kbRefr * kbT;

	// Caustics: two nets sliding over each other, kept where both are bright.
	vec2 kbCuv = ( kbHit.xz + vec2( kbHit.y * 0.7 ) ) * 0.42;
	float kbCaustic = texture2D( uKbCaustic, kbCuv + vec2( uKbTime * 0.031, uKbTime * 0.017 ) - kbDrift * 0.5 ).r;
	float kbBedTone = 1.0;
	#ifdef KB_WATER_LITE
		kbCaustic *= 0.6;
	#else
		kbCaustic = min( kbCaustic, texture2D( uKbCaustic, kbCuv * 1.13 + vec2( 0.37 - uKbTime * 0.023, 0.61 - uKbTime * 0.027 ) ).g );
		kbBedTone = 0.75 + 0.5 * texture2D( uKbCaustic, kbCuv * 2.3 ).b;
	#endif
	kbCaustic *= uKbLight.x * uKbShape.w;

	vec3 kbSunLight = uKbSunCol * ( max( uKbSunDir.y, 0.0 ) * kbShadow );
	vec3 kbBedCol = uKbBed * ( kbBedTone * mix( 1.0, 0.72, kbIsWall ) );
	vec3 kbBedLit = kbBedCol * ( uKbAmbient + kbSunLight * ( 0.6 + kbCaustic ) );

	// Beer-Lambert: the longer the light path, the more of the shallow tint, then the deep colour.
	float kbPath = kbT * ( 1.0 + kbDown );
	vec3 kbTrans = pow( max( uKbShallow, vec3( 0.02 ) ), vec3( kbPath * uKbOptics.w ) );
	float kbMurk = 1.0 - dot( kbTrans, vec3( 0.3333 ) );
	vec3 kbUnder = kbBedLit * kbTrans + uKbDeep * ( uKbAmbient + kbSunLight ) * ( kbMurk * 1.1 );

	// Sun glint on the ripples (HDR, so it sparkles through the bloom).
	vec3 kbHalf = normalize( kbView + uKbSunDir );
	float kbGlint = pow( max( dot( kbN, kbHalf ), 0.0 ), 260.0 ) * uKbLight.y * kbShadow;

	vec3 kbCol = mix( kbUnder, kbSky, kbFresnel ) + uKbSunCol * kbGlint;

	gl_FragColor = vec4( kbCol, 1.0 );

	#include <tonemapping_fragment>
	#include <colorspace_fragment>
	#include <fog_fragment>

}
`;

export const WATER_SHADERS = { vertex: WATER_VERTEX, fragment: WATER_FRAGMENT };

/* ------------------------------------------------------------------ */
/* Rigs                                                                */
/* ------------------------------------------------------------------ */

const DEFAULT_COLOR = 0x3aa7e0;
const DEFAULT_DEEP = 0x1d5a78;
/** Silt and concrete: the bed nobody sees clearly. Mixed a little toward the water colour. */
const BED_BASE = 0x9a927f;

interface Rig {
  mesh: THREE.Mesh;
  material: THREE.ShaderMaterial;
  uniforms: Record<string, THREE.IUniform>;
  disc: boolean;
  reflect: boolean;
  /** Footprint in square metres, for picking the reflection owner. */
  area: number;
  /** Frame (STATE.frame) in which the main pass last drew this water, and with what. */
  seenFrame: number;
  scene: THREE.Scene | null;
  camera: THREE.PerspectiveCamera | null;
  score: number;
  /** The shared reflection target holds this rig's reflection. */
  fresh: boolean;
  mix: number;
  /* Atmosphere values the colour uniforms were last computed from. */
  atmoKey: number;
}

const rigs: Rig[] = [];
let owner: Rig | null = null;
let reflTarget: THREE.WebGLRenderTarget | null = null;
let inReflection = false;

/* Scratch objects: nothing below allocates per frame. */
const reflCamera = new THREE.PerspectiveCamera();
const reflPlane = new THREE.Plane();
const planeNormal = new THREE.Vector3();
const planePoint = new THREE.Vector3();
const camPoint = new THREE.Vector3();
const rotation = new THREE.Matrix4();
const lookAt = new THREE.Vector3();
const viewPoint = new THREE.Vector3();
const targetPoint = new THREE.Vector3();
const clipPlane = new THREE.Vector4();
const q = new THREE.Vector4();
const colA = new THREE.Color();
const colB = new THREE.Color();
const WHITE = new THREE.Color(1, 1, 1);

function planarWanted(rig: Rig): boolean {
  return rig.reflect && STATE.quality === 'high' && SWITCHES.reflection && STATE.renderer !== null;
}

function waterDefines(rig: Rig): Record<string, string> {
  const d: Record<string, string> = {};
  if (rig.disc) d.KB_WATER_DISC = '';
  if (STATE.quality === 'low') d.KB_WATER_LITE = '';
  if (planarWanted(rig)) d.KB_WATER_PLANAR = '';
  if (STATE.quality === 'high' && SWITCHES.waterShadows) d.KB_WATER_SHADOWS = '';
  return d;
}

function writeTuning(rig: Rig): void {
  const u = rig.uniforms;
  const flow = u.uKbFlow.value as THREE.Vector4;
  flow.w = TUNE.rippleStrength;
  (u.uKbOptics.value as THREE.Vector4).set(TUNE.fresnelF0, TUNE.fresnelPower, TUNE.reflectionDistort, TUNE.absorption);
  const light = u.uKbLight.value as THREE.Vector4;
  light.x = TUNE.causticGain;
  light.y = TUNE.glint;
}

/** Sky and sun colours for the water, from the scene's atmosphere (or a plain day). */
function syncAtmosphere(rig: Rig, a: Atmosphere | undefined): void {
  const u = rig.uniforms;
  const skyTop = a ? a.skyTop : 0x8fd3f4;
  const haze = a ? a.haze : 0xbfe6f5;
  const sunColor = a ? a.sunColor : 0xfff2d6;
  const sunIntensity = a ? a.sunIntensity : 2.6;
  const preset = a ? a.preset : 'day';
  if (a) (u.uKbSunDir.value as THREE.Vector3).copy(a.sunDir).normalize();
  const key = skyTop * 3 + haze * 5 + sunColor * 7 + sunIntensity * 1000003 + TUNE.sunDisc[preset];
  if (key === rig.atmoKey) return;
  rig.atmoKey = key;
  const top = (u.uKbTop.value as THREE.Color).setHex(skyTop);
  const hz = (u.uKbHaze.value as THREE.Color).setHex(haze);
  colA.setHex(sunColor);
  // The same units as a lit material: colour times intensity over pi.
  (u.uKbSunCol.value as THREE.Color).copy(colA).multiplyScalar(sunIntensity / Math.PI);
  (u.uKbSunDisc.value as THREE.Color).copy(colA).multiplyScalar(TUNE.sunDisc[preset]);
  (u.uKbAmbient.value as THREE.Color).copy(hz).lerp(top, 0.5).multiplyScalar(0.4);
}

function ensureTarget(): THREE.WebGLRenderTarget {
  const w = Math.max(64, Math.floor(TUNE.reflectionSize));
  const h = Math.max(32, Math.floor(w / 2));
  if (reflTarget && (reflTarget.width !== w || reflTarget.height !== h)) reflTarget.setSize(w, h);
  if (!reflTarget) {
    // HDR when the device can render to it (so the mirrored sun still blooms), else 8-bit.
    const ext = STATE.renderer ? STATE.renderer.extensions : null;
    const hdr = !!ext && (ext.has('EXT_color_buffer_float') || ext.has('EXT_color_buffer_half_float'));
    reflTarget = new THREE.WebGLRenderTarget(w, h, {
      type: hdr ? THREE.HalfFloatType : THREE.UnsignedByteType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      generateMipmaps: false,
      depthBuffer: true,
      stencilBuffer: false,
      samples: 0,
    });
    reflTarget.texture.name = 'kb-water-reflection';
    for (let i = 0; i < rigs.length; i++) rigs[i].uniforms.uKbRefl.value = reflTarget.texture;
  }
  return reflTarget;
}

function dropTarget(): void {
  if (!reflTarget) return;
  reflTarget.dispose();
  reflTarget = null;
  for (let i = 0; i < rigs.length; i++) rigs[i].uniforms.uKbRefl.value = null;
}

function setMix(rig: Rig, value: number): void {
  rig.mix = value;
  rig.uniforms.uKbReflMix.value = value;
}

/**
 * Draw the scene mirrored in the rig's surface into the shared target.
 * The mirror maths is three.js' own Reflector (examples/jsm/objects/Reflector.js) for a
 * horizontal plane. Returns false when there is nothing to mirror (camera under the water).
 */
function renderReflection(renderer: THREE.WebGLRenderer, rig: Rig): boolean {
  const scene = rig.scene;
  const camera = rig.camera;
  if (!scene || !camera) return false;

  camera.updateWorldMatrix(true, false);
  rig.mesh.updateWorldMatrix(true, false);

  planePoint.setFromMatrixPosition(rig.mesh.matrixWorld);
  camPoint.setFromMatrixPosition(camera.matrixWorld);
  planeNormal.set(0, 1, 0);

  viewPoint.subVectors(planePoint, camPoint);
  if (viewPoint.dot(planeNormal) > 0) return false;
  viewPoint.reflect(planeNormal).negate().add(planePoint);

  rotation.extractRotation(camera.matrixWorld);
  lookAt.set(0, 0, -1).applyMatrix4(rotation).add(camPoint);
  targetPoint.subVectors(planePoint, lookAt).reflect(planeNormal).negate().add(planePoint);

  reflCamera.position.copy(viewPoint);
  reflCamera.up.set(0, 1, 0).applyMatrix4(rotation).reflect(planeNormal);
  reflCamera.lookAt(targetPoint);
  reflCamera.near = camera.near;
  reflCamera.far = camera.far;
  reflCamera.layers.mask = camera.layers.mask;
  reflCamera.updateMatrixWorld();
  reflCamera.projectionMatrix.copy(camera.projectionMatrix);
  const pe = reflCamera.projectionMatrix.elements;
  pe[8] *= -1;
  pe[12] *= -1;

  // World position to reflection-texture coordinates.
  const texMatrix = rig.uniforms.uKbReflMatrix.value as THREE.Matrix4;
  texMatrix.set(0.5, 0, 0, 0.5, 0, 0.5, 0, 0.5, 0, 0, 0.5, 0.5, 0, 0, 0, 1);
  texMatrix.multiply(reflCamera.projectionMatrix);
  texMatrix.multiply(reflCamera.matrixWorldInverse);

  // Oblique near plane: nothing below the water line gets into the mirror image.
  reflPlane.setFromNormalAndCoplanarPoint(planeNormal, planePoint);
  reflPlane.applyMatrix4(reflCamera.matrixWorldInverse);
  clipPlane.set(reflPlane.normal.x, reflPlane.normal.y, reflPlane.normal.z, reflPlane.constant);
  q.x = (Math.sign(clipPlane.x) + pe[8]) / pe[0];
  q.y = (Math.sign(clipPlane.y) + pe[9]) / pe[5];
  q.z = -1;
  q.w = (1 + pe[10]) / pe[14];
  clipPlane.multiplyScalar(2 / clipPlane.dot(q));
  pe[2] = clipPlane.x;
  pe[6] = clipPlane.y;
  pe[10] = clipPlane.z + 1 - 0.003;
  pe[14] = clipPlane.w;

  const target = ensureTarget();

  const prevTarget = renderer.getRenderTarget();
  const prevFace = renderer.getActiveCubeFace();
  const prevMip = renderer.getActiveMipmapLevel();
  const prevXr = renderer.xr.enabled;
  const prevShadowAuto = renderer.shadowMap.autoUpdate;
  const prevAutoClear = renderer.autoClear;
  const prevClearColor = renderer.autoClearColor;
  const prevClearDepth = renderer.autoClearDepth;
  const prevClearStencil = renderer.autoClearStencil;

  rig.mesh.visible = false; // the water never mirrors itself
  inReflection = true;
  renderer.xr.enabled = false;
  renderer.shadowMap.autoUpdate = false; // the shadow map of the last frame is reused
  renderer.autoClear = true;
  renderer.autoClearColor = true;
  renderer.autoClearDepth = true;
  renderer.autoClearStencil = true;
  try {
    renderer.setRenderTarget(target);
    renderer.state.buffers.depth.setMask(true);
    renderer.render(scene, reflCamera);
  } finally {
    rig.mesh.visible = true;
    inReflection = false;
    renderer.xr.enabled = prevXr;
    renderer.shadowMap.autoUpdate = prevShadowAuto;
    renderer.autoClear = prevAutoClear;
    renderer.autoClearColor = prevClearColor;
    renderer.autoClearDepth = prevClearDepth;
    renderer.autoClearStencil = prevClearStencil;
    renderer.setRenderTarget(prevTarget, prevFace, prevMip);
  }
  return true;
}

/**
 * Once per frame, from tickShading, before the frame is drawn: choose which water owns the
 * planar reflection and render it. A rig is a candidate only if the previous frame's main
 * pass drew it, so water in a scene that is not on screen costs nothing.
 */
export function tickWater(dt: number): void {
  const renderer = STATE.renderer;
  const last = STATE.frame - 1;
  let best: Rig | null = null;
  if (renderer && STATE.quality === 'high' && SWITCHES.reflection) {
    for (let i = 0; i < rigs.length; i++) {
      const r = rigs[i];
      if (!r.reflect || r.seenFrame !== last || !r.scene || !r.camera) continue;
      if (!best || r.score > best.score) best = r;
    }
    // Hysteresis: the current owner keeps the reflection unless another is clearly bigger.
    if (owner && best && owner !== best && owner.seenFrame === last && owner.score * 1.5 >= best.score) best = owner;
  }
  if (best !== owner) {
    if (owner) {
      setMix(owner, 0);
      owner.fresh = false;
    }
    owner = best;
    if (owner) {
      setMix(owner, 0);
      owner.fresh = false;
    }
  }
  if (!owner || !renderer) return;

  const every = Math.max(1, Math.floor(TUNE.reflectionEvery));
  if (!owner.fresh || STATE.frame % every === 0) {
    if (!renderReflection(renderer, owner)) {
      setMix(owner, 0);
      owner.fresh = false;
      return;
    }
    owner.fresh = true;
  }
  if (owner.mix < 1) setMix(owner, Math.min(1, owner.mix + dt * 5));
}

/** Quality or a switch changed: every rig follows. */
export function syncWater(): void {
  let anyPlanar = false;
  for (let i = 0; i < rigs.length; i++) {
    const r = rigs[i];
    r.material.defines = waterDefines(r);
    r.material.needsUpdate = true;
    writeTuning(r);
    r.atmoKey = -1;
    if (planarWanted(r)) anyPlanar = true;
    else setMix(r, 0);
  }
  if (!anyPlanar) {
    if (owner) owner.fresh = false;
    owner = null;
    dropTarget();
  }
}

export function waterCount(): number {
  return rigs.length;
}

export function buildWater(opts: WaterOptions): WaterRig {
  const disc = opts.shape === 'disc';
  const width = Math.max(0.01, opts.width);
  const depth = disc ? width : Math.max(0.01, opts.depth);
  const bedDepth = Math.max(0.01, opts.bedDepth ?? 0.5);

  const root = new THREE.Group();
  root.name = 'water';

  const geometry = disc ? new THREE.CircleGeometry(width / 2, 32) : new THREE.PlaneGeometry(width, depth);
  geometry.rotateX(-Math.PI / 2);

  const shallow = new THREE.Color(opts.color ?? DEFAULT_COLOR);
  const deep = new THREE.Color(opts.deepColor ?? DEFAULT_DEEP);
  const bed = new THREE.Color(BED_BASE).lerp(shallow, 0.15);
  // The tint at one unit of optical depth: the water colour, lifted so it stays luminous.
  const tint = colB.copy(shallow).lerp(WHITE, 0.25).clone();

  const uniforms: Record<string, THREE.IUniform> = THREE.UniformsUtils.merge([THREE.UniformsLib.lights, THREE.UniformsLib.fog]);
  uniforms.uKbTime = TIME;
  uniforms.uKbRipple = { value: getRippleTexture() };
  uniforms.uKbCaustic = { value: getCausticTexture() };
  uniforms.uKbRefl = { value: reflTarget ? reflTarget.texture : null };
  uniforms.uKbReflMix = { value: 0 };
  uniforms.uKbReflMatrix = { value: new THREE.Matrix4() };
  uniforms.uKbInv = { value: new THREE.Matrix4() };
  uniforms.uKbShallow = { value: tint };
  uniforms.uKbDeep = { value: deep };
  uniforms.uKbBed = { value: bed };
  uniforms.uKbTop = { value: new THREE.Color() };
  uniforms.uKbHaze = { value: new THREE.Color() };
  uniforms.uKbSunDir = { value: new THREE.Vector3(0.43, 0.8, 0.31).normalize() };
  uniforms.uKbSunCol = { value: new THREE.Color() };
  uniforms.uKbSunDisc = { value: new THREE.Color() };
  uniforms.uKbAmbient = { value: new THREE.Color() };
  uniforms.uKbShape = { value: new THREE.Vector4(width / 2, depth / 2, bedDepth, opts.caustics === false ? 0 : 1) };
  // x, z: drift in metres per second. z: ripple repeats per metre. w: ripple strength.
  uniforms.uKbFlow = { value: new THREE.Vector4(opts.flowX ?? 0, opts.flowZ ?? 0, 1 / 3.2, TUNE.rippleStrength) };
  uniforms.uKbOptics = { value: new THREE.Vector4() };
  uniforms.uKbLight = { value: new THREE.Vector4() };

  const material = new THREE.ShaderMaterial({
    name: 'kb-water',
    vertexShader: WATER_VERTEX,
    fragmentShader: WATER_FRAGMENT,
    uniforms,
    lights: true,
    fog: true,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = 'kb-water-surface';
  mesh.position.y = opts.level ?? 0;
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  root.add(mesh);

  const rig: Rig = {
    mesh,
    material,
    uniforms,
    disc,
    reflect: opts.reflect !== false,
    area: disc ? Math.PI * 0.25 * width * width : width * depth,
    seenFrame: -10,
    scene: null,
    camera: null,
    score: 0,
    fresh: false,
    mix: 0,
    atmoKey: -1,
  };
  material.defines = waterDefines(rig);
  writeTuning(rig);
  syncAtmosphere(rig, undefined);
  rigs.push(rig);

  mesh.onBeforeRender = function (_renderer, scene, camera, _geometry, drawn): void {
    // Our own mirror pass, or another department's pass with an override material.
    if (inReflection || drawn !== material) return;
    (uniforms.uKbInv.value as THREE.Matrix4).copy(mesh.matrixWorld).invert();
    const sc = scene as THREE.Scene;
    syncAtmosphere(rig, sc.userData ? (sc.userData.atmosphere as Atmosphere | undefined) : undefined);
    const cam = camera as THREE.PerspectiveCamera;
    if (cam.isPerspectiveCamera && sc.isScene) {
      rig.seenFrame = STATE.frame;
      rig.scene = sc;
      rig.camera = cam;
      const me = mesh.matrixWorld.elements;
      const ce = cam.matrixWorld.elements;
      const dx = me[12] - ce[12];
      const dy = me[13] - ce[13];
      const dz = me[14] - ce[14];
      rig.score = rig.area / Math.max(1, dx * dx + dy * dy + dz * dz);
    }
  };

  let disposed = false;
  return {
    root,
    update(_dt: number): void {
      /* Ripples and caustics run on the shared clock (tickShading): nothing to do per rig. */
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      const i = rigs.indexOf(rig);
      if (i >= 0) rigs.splice(i, 1);
      if (owner === rig) owner = null;
      rig.scene = null;
      rig.camera = null;
      root.removeFromParent();
      geometry.dispose();
      material.dispose();
      if (rigs.length === 0) dropTarget();
    },
  };
}
