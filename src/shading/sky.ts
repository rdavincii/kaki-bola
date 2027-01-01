/**
 * Shading department: the painted anime sky and the image-based light made from it.
 *
 * Sky dome: a camera-centred box drawn at the far plane (z = w), whatever the camera's far
 * distance is. Gradient from the haze at the horizon to the sky top, an HDR sun disc with a
 * glow, drifting cumulus from a noise texture with a lit and a shaded side, stars at night.
 * No fog, no depth write. Two texture reads.
 *
 * Environment: a small gradient sky rendered once per preset through PMREMGenerator, scaled
 * to a known level (TUNE.envLevel) so the Technical Director can balance it against the
 * hemisphere light.
 */
import * as THREE from 'three';
import type { Atmosphere, SkyPreset } from '../core/contracts';
import { STATE, SWITCHES, TIME, TUNE } from './state';
import { getCloudTexture } from './tiles';

/* ------------------------------------------------------------------ */
/* Sky dome                                                            */
/* ------------------------------------------------------------------ */

interface SkyLook {
  /** Cosine of the sun disc's angular radius, and the softness of its edge. */
  discCos: number;
  discSoft: number;
  /** Glow around the sun: falloff exponent and amount (relative to sunColor). */
  glowPower: number;
  glowAmount: number;
  /** Cloud edge softness, scale of the cloud layer and opacity. */
  cloudSoft: number;
  cloudScale: number;
  cloudOpacity: number;
  /** Lit side of a cloud: white mixed toward the sun colour by this much, times a level. */
  litTint: number;
  litLevel: number;
  /** Shaded side: the sky top mixed toward the haze by this much, times a level. */
  shadeMix: number;
  shadeLevel: number;
  /** Star brightness (HDR). 0 = no stars. */
  stars: number;
}

const SKY_LOOK: Record<SkyPreset, SkyLook> = {
  day: {
    discCos: Math.cos(THREE.MathUtils.degToRad(2.2)),
    discSoft: 0.00025,
    glowPower: 28,
    glowAmount: 0.3,
    cloudSoft: 0.07,
    cloudScale: 0.45,
    cloudOpacity: 0.95,
    litTint: 0.3,
    litLevel: 0.98,
    shadeMix: 0.5,
    shadeLevel: 0.8,
    stars: 0,
  },
  evening: {
    discCos: Math.cos(THREE.MathUtils.degToRad(2.8)),
    discSoft: 0.0003,
    glowPower: 10,
    glowAmount: 0.3,
    cloudSoft: 0.1,
    cloudScale: 0.45,
    cloudOpacity: 0.9,
    litTint: 0.75,
    litLevel: 1.0,
    shadeMix: 0.25,
    shadeLevel: 0.55,
    stars: 0,
  },
  night: {
    discCos: Math.cos(THREE.MathUtils.degToRad(3.0)),
    discSoft: 0.0002,
    glowPower: 40,
    glowAmount: 0.18,
    cloudSoft: 0.16,
    cloudScale: 0.45,
    cloudOpacity: 0.6,
    litTint: 0.6,
    litLevel: 0.16,
    shadeMix: 0.4,
    shadeLevel: 1.1,
    stars: 1.4,
  },
};

const SKY_VERTEX = /* glsl */ `
varying vec3 vKbDir;

void main() {

	vKbDir = position;

	// Rotation of the camera only: the box is always centred on the eye.
	vec4 kbClip = projectionMatrix * vec4( mat3( viewMatrix ) * position, 1.0 );

	// z = w puts every fragment exactly on the far plane.
	gl_Position = kbClip.xyww;

}
`;

const SKY_FRAGMENT = /* glsl */ `
uniform vec3 uKbTop;
uniform vec3 uKbHaze;
uniform vec3 uKbSunDir;
uniform vec3 uKbSunCol;
uniform vec3 uKbGlowCol;
uniform vec4 uKbSun;
uniform vec3 uKbCloudLit;
uniform vec3 uKbCloudShade;
uniform vec4 uKbCloud;
uniform vec2 uKbWind;
uniform float uKbTime;
uniform float uKbStars;
uniform sampler2D uKbCloudTex;

varying vec3 vKbDir;

float kbHash13( vec3 p ) {

	p = fract( p * 0.1031 );
	p += dot( p, p.zyx + 31.32 );
	return fract( ( p.x + p.y ) * p.z );

}

void main() {

	vec3 kbDir = normalize( vKbDir );
	float kbUp = max( kbDir.y, 0.0 );

	// Haze at the horizon (the fog colour, so far geometry melts into it), sky top above.
	float kbRise = 1.0 - exp( - 3.2 * max( kbUp - 0.015, 0.0 ) );
	vec3 kbCol = mix( uKbHaze, uKbTop, kbRise );

	float kbAbove = smoothstep( - 0.02, 0.04, kbDir.y );
	float kbSunDot = dot( kbDir, uKbSunDir );

	#ifdef KB_SKY_STARS

		vec3 kbCell = kbDir * 90.0;
		float kbRnd = kbHash13( floor( kbCell ) );
		float kbStar = step( 0.985, kbRnd ) * ( 1.0 - smoothstep( 0.0, 0.22, length( fract( kbCell ) - 0.5 ) ) );
		float kbTwinkle = 0.75 + 0.25 * sin( uKbTime * 2.0 + kbRnd * 90.0 );
		kbCol += vec3( 0.9, 0.95, 1.0 ) * ( kbStar * kbTwinkle * uKbStars * smoothstep( 0.02, 0.25, kbDir.y ) );

	#endif

	kbCol += uKbGlowCol * ( pow( max( kbSunDot, 0.0 ), uKbSun.z ) * uKbSun.w * kbAbove );

	float kbDisc = smoothstep( uKbSun.x - uKbSun.y, uKbSun.x + uKbSun.y, kbSunDot ) * kbAbove;

	#ifdef KB_SKY_CLOUDS

		// A flat cloud layer seen from below: it crowds together toward the horizon.
		vec2 kbCuv = kbDir.xz / ( kbUp + 0.18 ) * uKbCloud.z + uKbWind * uKbTime;
		vec4 kbC1 = texture2D( uKbCloudTex, kbCuv );
		vec4 kbC2 = texture2D( uKbCloudTex, kbCuv * 2.63 + uKbWind * ( uKbTime * 0.6 ) + vec2( 0.31, 0.67 ) );
		float kbDens = kbC1.r + ( kbC2.g - 0.5 ) * 0.45;
		float kbCloud = smoothstep( uKbCloud.x, uKbCloud.x + uKbCloud.y, kbDens );
		kbCloud *= smoothstep( 0.0, 0.22, kbDir.y ) * uKbCloud.w;

		// The gradient of the density points into the cloud. Where it points away from the
		// sun, this edge faces the sun and is lit; the other edge and the thick core are shaded.
		vec2 kbGrad = kbC1.ba * 2.0 - 1.0;
		vec2 kbToSun = uKbSunDir.xz / ( max( uKbSunDir.y, 0.0 ) + 0.18 ) - kbDir.xz / ( kbUp + 0.18 );
		kbToSun = kbToSun / ( length( kbToSun ) + 0.0001 );
		float kbCore = smoothstep( uKbCloud.x + uKbCloud.y, uKbCloud.x + uKbCloud.y + 0.3, kbDens );
		float kbLit = clamp( 0.68 - dot( kbGrad, kbToSun ) * 1.3 - kbCore * 0.38, 0.0, 1.0 );
		vec3 kbCloudCol = mix( uKbCloudShade, uKbCloudLit, kbLit );

		kbCol = mix( kbCol, kbCloudCol, kbCloud );
		kbDisc *= 1.0 - 0.9 * kbCloud;

	#endif

	kbCol += uKbSunCol * kbDisc;

	gl_FragColor = vec4( kbCol, 1.0 );

	#include <tonemapping_fragment>
	#include <colorspace_fragment>

}
`;

/** The includes our own ShaderMaterials rely on. Asserted by scripts/shading/check-chunks.ts. */
export const SKY_SHADERS = { vertex: SKY_VERTEX, fragment: SKY_FRAGMENT };

interface SkyEntry {
  material: THREE.ShaderMaterial;
  look: SkyLook;
}

const skyMaterials = new Map<SkyPreset, SkyEntry>();
let skyGeometry: THREE.BoxGeometry | null = null;

const WHITE = new THREE.Color(1, 1, 1);
const tmpA = new THREE.Color();
const tmpB = new THREE.Color();

function cloudsOn(): boolean {
  return SWITCHES.clouds;
}

function skyDefines(preset: SkyPreset): Record<string, string> {
  const d: Record<string, string> = {};
  if (cloudsOn()) d.KB_SKY_CLOUDS = '';
  if (SKY_LOOK[preset].stars > 0) d.KB_SKY_STARS = '';
  return d;
}

function writeSkyUniforms(entry: SkyEntry, a: Atmosphere): void {
  const u = entry.material.uniforms;
  const look = entry.look;
  const top = u.uKbTop.value as THREE.Color;
  const haze = u.uKbHaze.value as THREE.Color;
  top.setHex(a.skyTop);
  haze.setHex(a.haze);
  (u.uKbSunDir.value as THREE.Vector3).copy(a.sunDir).normalize();
  tmpA.setHex(a.sunColor);
  (u.uKbSunCol.value as THREE.Color).copy(tmpA).multiplyScalar(TUNE.sunDisc[a.preset]);
  (u.uKbGlowCol.value as THREE.Color).copy(tmpA);
  (u.uKbSun.value as THREE.Vector4).set(look.discCos, look.discSoft, look.glowPower, look.glowAmount);
  (u.uKbCloudLit.value as THREE.Color).copy(WHITE).lerp(tmpA, look.litTint).multiplyScalar(look.litLevel);
  if (a.preset === 'night') {
    // Night clouds are the night sky itself, a little lifted by the moon.
    (u.uKbCloudLit.value as THREE.Color).copy(top).multiplyScalar(1.6).add(tmpB.copy(tmpA).multiplyScalar(look.litLevel));
  }
  (u.uKbCloudShade.value as THREE.Color).copy(top).lerp(haze, look.shadeMix).multiplyScalar(look.shadeLevel);
  (u.uKbCloud.value as THREE.Vector4).set(TUNE.cloudCover[a.preset], look.cloudSoft, look.cloudScale, look.cloudOpacity);
  (u.uKbWind.value as THREE.Vector2).set(TUNE.windX, TUNE.windZ);
  u.uKbStars.value = look.stars;
}

function skyEntry(a: Atmosphere): SkyEntry {
  let e = skyMaterials.get(a.preset);
  if (!e) {
    const material = new THREE.ShaderMaterial({
      name: 'kb-sky-' + a.preset,
      vertexShader: SKY_VERTEX,
      fragmentShader: SKY_FRAGMENT,
      defines: skyDefines(a.preset),
      uniforms: {
        uKbTop: { value: new THREE.Color() },
        uKbHaze: { value: new THREE.Color() },
        uKbSunDir: { value: new THREE.Vector3(0, 1, 0) },
        uKbSunCol: { value: new THREE.Color() },
        uKbGlowCol: { value: new THREE.Color() },
        uKbSun: { value: new THREE.Vector4() },
        uKbCloudLit: { value: new THREE.Color() },
        uKbCloudShade: { value: new THREE.Color() },
        uKbCloud: { value: new THREE.Vector4() },
        uKbWind: { value: new THREE.Vector2() },
        uKbTime: TIME,
        uKbStars: { value: 0 },
        uKbCloudTex: { value: getCloudTexture() },
      },
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: true,
      fog: false,
    });
    e = { material, look: SKY_LOOK[a.preset] };
    skyMaterials.set(a.preset, e);
  }
  writeSkyUniforms(e, a);
  return e;
}

/**
 * Keeps the box on the camera. The sky shader ignores the model matrix; this matters only
 * when another pass draws the scene with an override material (a depth or normal pre-pass):
 * then the box collapses to nothing, so the sky leaves no depth and no normals behind.
 */
function placeSky(
  this: THREE.Mesh,
  _renderer: THREE.WebGLRenderer,
  _scene: THREE.Scene,
  camera: THREE.Camera,
  _geometry: THREE.BufferGeometry,
  material: THREE.Material,
): void {
  const own = material === this.material;
  const e = camera.matrixWorld.elements;
  const s = own ? 1 : 0;
  this.matrixWorld.makeScale(s, s, s).setPosition(e[12], e[13], e[14]);
}

export function buildSkyDome(a: Atmosphere): THREE.Object3D {
  if (!skyGeometry) skyGeometry = new THREE.BoxGeometry(2, 2, 2);
  const mesh = new THREE.Mesh(skyGeometry, skyEntry(a).material);
  mesh.name = 'kb-sky';
  mesh.userData.kbSky = true;
  mesh.frustumCulled = false;
  mesh.matrixAutoUpdate = false;
  mesh.castShadow = false;
  mesh.receiveShadow = false;
  // After every other opaque object, so the depth test rejects the sky behind them.
  mesh.renderOrder = 1000;
  mesh.onBeforeRender = placeSky;
  return mesh;
}

/** The cloud switch changed (dev). */
export function syncSky(): void {
  for (const [preset, e] of skyMaterials) {
    e.material.defines = skyDefines(preset);
    e.material.needsUpdate = true;
  }
}

/* ------------------------------------------------------------------ */
/* Environment (image-based light)                                     */
/* ------------------------------------------------------------------ */

const ENV_VERTEX = /* glsl */ `
varying vec3 vKbDir;

void main() {

	vKbDir = position;
	gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );

}
`;

const ENV_FRAGMENT = /* glsl */ `
uniform vec3 uKbTop;
uniform vec3 uKbHaze;
uniform vec3 uKbGround;
uniform vec3 uKbSunDir;
uniform vec3 uKbGlowCol;
uniform float uKbGain;

varying vec3 vKbDir;

void main() {

	vec3 kbDir = normalize( vKbDir );
	float kbRise = 1.0 - exp( - 3.2 * max( kbDir.y - 0.015, 0.0 ) );
	vec3 kbCol = mix( uKbHaze, uKbTop, kbRise );
	kbCol = mix( kbCol, uKbGround, 1.0 - smoothstep( - 0.25, 0.0, kbDir.y ) );
	kbCol += uKbGlowCol * pow( max( dot( kbDir, uKbSunDir ), 0.0 ), 12.0 );

	gl_FragColor = vec4( kbCol * uKbGain, 1.0 );

	#include <tonemapping_fragment>
	#include <colorspace_fragment>

}
`;

export const ENV_SHADERS = { vertex: ENV_VERTEX, fragment: ENV_FRAGMENT };

/** Share of the sun's colour times intensity that the environment keeps as a soft glow. */
const ENV_GLOW = 0.25;

interface EnvColours {
  top: THREE.Color;
  haze: THREE.Color;
  ground: THREE.Color;
  glow: THREE.Color;
  sunDir: THREE.Vector3;
}

function envColours(a: Atmosphere): EnvColours {
  const top = new THREE.Color(a.skyTop);
  const haze = new THREE.Color(a.haze);
  // What the sky sees below the horizon: sunlit ground, a warm grey in the haze colour.
  const ground = haze.clone().lerp(new THREE.Color(0.25, 0.22, 0.18), 0.65).multiplyScalar(0.55);
  const glow = new THREE.Color(a.sunColor).multiplyScalar(a.sunIntensity * ENV_GLOW);
  return { top, haze, ground, glow, sunDir: a.sunDir.clone().normalize() };
}

function smooth(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

const LUMA = [0.2126, 0.7152, 0.0722];

/**
 * The same sky as ENV_FRAGMENT, integrated on the CPU: luminance a white matte surface
 * facing up receives from it (cosine-weighted mean radiance) before the gain.
 * three.js shows exactly this value for such a surface at environmentIntensity 1.
 */
export function environmentUpLevel(a: Atmosphere): number {
  const c = envColours(a);
  const steps = 48;
  let sum = 0;
  for (let i = 0; i < steps; i++) {
    const theta = ((i + 0.5) / steps) * (Math.PI / 2);
    const y = Math.cos(theta);
    const ring = Math.sin(theta);
    const rise = 1 - Math.exp(-3.2 * Math.max(y - 0.015, 0));
    const ground = 1 - smooth(-0.25, 0, y);
    for (let j = 0; j < steps * 2; j++) {
      const phi = ((j + 0.5) / (steps * 2)) * Math.PI * 2;
      const x = ring * Math.cos(phi);
      const z = ring * Math.sin(phi);
      const sun = Math.pow(Math.max(x * c.sunDir.x + y * c.sunDir.y + z * c.sunDir.z, 0), 12);
      let lum = 0;
      for (let k = 0; k < 3; k++) {
        const top = k === 0 ? c.top.r : k === 1 ? c.top.g : c.top.b;
        const haze = k === 0 ? c.haze.r : k === 1 ? c.haze.g : c.haze.b;
        const grd = k === 0 ? c.ground.r : k === 1 ? c.ground.g : c.ground.b;
        const glow = k === 0 ? c.glow.r : k === 1 ? c.glow.g : c.glow.b;
        let v = haze + (top - haze) * rise;
        v = v + (grd - v) * ground;
        v += glow * sun;
        lum += LUMA[k] * v;
      }
      sum += lum * y * ring;
    }
  }
  const dTheta = Math.PI / 2 / steps;
  const dPhi = (Math.PI * 2) / (steps * 2);
  return (sum * dTheta * dPhi) / Math.PI;
}

/** The gain that brings the environment to TUNE.envLevel for this preset. */
export function environmentGain(a: Atmosphere): number {
  const raw = environmentUpLevel(a);
  return raw > 1e-6 ? TUNE.envLevel[a.preset] / raw : 1;
}

const environments = new Map<string, THREE.Texture>();

export function buildEnvironment(a: Atmosphere): THREE.Texture | null {
  const renderer = STATE.renderer;
  if (!renderer) return null;
  const key = [a.preset, a.skyTop, a.haze, a.sunColor, a.sunIntensity, TUNE.envLevel[a.preset]].join('|');
  const cached = environments.get(key);
  if (cached) return cached;

  const c = envColours(a);
  const material = new THREE.ShaderMaterial({
    name: 'kb-env-sky',
    vertexShader: ENV_VERTEX,
    fragmentShader: ENV_FRAGMENT,
    uniforms: {
      uKbTop: { value: c.top },
      uKbHaze: { value: c.haze },
      uKbGround: { value: c.ground },
      uKbSunDir: { value: c.sunDir },
      uKbGlowCol: { value: c.glow },
      uKbGain: { value: environmentGain(a) },
    },
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
    fog: false,
  });
  const geometry = new THREE.BoxGeometry(20, 20, 20);
  const scene = new THREE.Scene();
  scene.add(new THREE.Mesh(geometry, material));

  const pmrem = new THREE.PMREMGenerator(renderer);
  const target = pmrem.fromScene(scene, 0, 0.1, 100);
  pmrem.dispose();
  geometry.dispose();
  material.dispose();

  target.texture.name = 'kb-env-' + a.preset;
  environments.set(key, target.texture);
  return target.texture;
}
