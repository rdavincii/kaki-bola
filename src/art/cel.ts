/**
 * The anime look of everything the Art department draws in front of the real surroundings:
 * the cel shader (tone bands, skin scattering, rim light, hair highlight) and the
 * inverted-hull outline.
 *
 * Both are built-in three.js materials with a few shader chunks swapped in
 * `onBeforeCompile`: MeshToonMaterial for the cel shader, MeshBasicMaterial for the
 * outline. Skinning, fog, shadows, tone mapping and the output colour space stay the
 * renderer's own code, so the materials are right on screen (low quality) and inside the
 * HDR target (high quality) without knowing which one they are drawn into.
 *
 * Every number of the look lives in TUNING. In a dev build the same numbers are on
 * `window.__kbArt`: assign one and the next frame shows it.
 */
import * as THREE from 'three';

/* ------------------------------------------------------------------ */
/* Tuning                                                              */
/* ------------------------------------------------------------------ */

/** Shading classes, stored per vertex in `aKbMat`. */
export const MAT_CLOTH = 0;
export const MAT_SKIN = 1;
export const MAT_HAIR = 2;

type Rgb = [number, number, number];

export const TUNING = {
  /* Tone bands. N.L runs from -1 (facing away from the light) to 1 (facing it). */
  /** N.L where the shadow band turns into the mid tone. */
  band1: 0.1,
  /** N.L where the mid tone turns into the light tone. Above 1: two bands only. */
  band2: 0.62,
  /** Half width of a band edge in N.L. Small = hard cel edge. */
  bandSoft: 0.03,
  /** Direct light in the mid tone, relative to the light tone. */
  midLevel: 0.78,
  /** Direct light in the light tone. 1 = what a Lambert surface facing the sun gets. */
  lightLevel: 1,
  /** Fill light (hemisphere, ambient) in the shadow band, as a multiple of the real one. */
  shadowGain: 1.9,
  /** Fill light everywhere. */
  ambientGain: 1,
  /**
   * A little light that is always there (linear, times the surface colour), so a figure
   * never goes black at night. Next to daylight it is nothing.
   */
  floorLight: 0.035,
  /** Direct light counts as "lit" once it reaches this multiple of the fill light. */
  litRef: 1.5,
  /**
   * The brightest a cel-shaded surface gets, on its largest channel, however many lights
   * and rims add up. Bloom starts at 1.5 (knee 0.25): below this, figures never bloom.
   * Values above 80 % of it are eased in, so a white kit keeps its bands. 0 = no ceiling.
   */
  ceiling: 1.25,

  /* Shadow band hue, as a linear RGB multiplier on the surface colour. */
  skinShade: [1.14, 0.8, 0.72] as Rgb,
  clothShade: [0.9, 0.93, 1.08] as Rgb,
  hairShade: [0.86, 0.9, 1.12] as Rgb,

  /* Subsurface scattering, skin only. */
  /**
   * Light wraps round skin: its first band edge sits this much further into the shadow side
   * (in N.L) than on cloth. Keeps a face from being cut in half by a high sun.
   */
  skinWrap: 0.28,
  /** Linear RGB tint of the light that comes back out of the skin. */
  sssTint: [1, 0.3, 0.15] as Rgb,
  /** Strength of the warm line along the band edge. */
  sssEdge: 0.36,
  /** Half width of that line in N.L. */
  sssWidth: 0.2,
  /** Strength of light from behind glowing through (looking toward the sun). */
  sssBack: 0.5,
  /** How tightly the glow-through follows the view-against-light direction. */
  sssBackPower: 3,

  /* Fresnel rim light, in the colour of each light. */
  rimStrength: 0.45,
  /** Where the rim starts: 0 = facing the camera, 1 = the silhouette. */
  rimStart: 0.66,
  rimSoft: 0.1,
  /** Rim strength on the side facing away from the light, relative to the lit side. */
  rimBack: 0.3,
  /** 0 = rim in the surface colour, 1 = rim in the pure light colour. */
  rimWhiten: 0.6,
  /** Rim strength on hair, relative to skin and cloth. A cap of hair is all silhouette seen from the front: a full rim bleaches it. */
  rimHair: 0.4,

  /* Band highlight on hair. */
  hairStrength: 0.34,
  /** Higher = narrower band. */
  hairPower: 90,
  hairLo: 0.35,
  hairHi: 0.6,
  /** 0 = the highlight is a lighter tone of the hair, 1 = pure light colour. */
  hairWhiten: 0.22,

  /* Outline (high quality only). */
  outline: true,
  /** Metres, for a character outlineRef metres from the camera. */
  outlineWidth: 0.0095,
  /** Beyond this distance the line grows with distance, so it keeps its width on screen. */
  outlineRef: 5,
  /** ... up to this multiple of outlineWidth. */
  outlineMaxScale: 3,
  /** Nearer than that it gets thinner, down to this fraction, so a portrait is not drawn in marker. */
  outlineMinScale: 0.5,
  /**
   * Characters farther than this (metres, through the town camera's 58 degree lens) lose their
   * outline and its draw call. A narrower lens shows them larger and keeps the line for longer:
   * about 24 m through the match camera.
   */
  outlineFar: 14,
  /**
   * Characters nearer than this (metres, through the same 58 degree lens) are drawn with the
   * detailed model, on high and on low quality. They keep it for detailHold metres more, so
   * that nobody flickers between the two.
   */
  detailFar: 13,
  detailFarLow: 5,
  detailHold: 1,
  /** ...but only this many of them, the nearest first. Everyone in a 3v3 match fits. */
  detailMost: 6,
  /**
   * With more than `crowd` characters around, as in town, the triangles only stretch to this
   * many, this near: the player and whoever they talk to.
   */
  detailMostInCrowd: 2,
  detailFarInCrowd: 8,
  crowd: 10,
  ink: 0x1b1a2e,
  /** How much of the surface colour shows in the line. 0 = pure ink. */
  inkTint: 0.07,

  /* Sun shadow on characters and the ball (high quality only). */
  receiveShadow: true,
  /**
   * Metres. The shadow is looked up this far toward the sun, so a body does not shadow
   * itself at close range (noisy on cel bands) but still walks into the shade of a building.
   */
  shadowBias: 0.3,

  /* Glow of things that must stay vivid after ACES. Values above 1 bloom on high quality. */
  /** Multiplier on every marker icon. The icons are already normalised, see markerPeak. */
  iconGain: 1,
  /**
   * Brightest channel of a marker colour after normalising. Kept below 1: higher values make
   * ACES wash the colour out (the green cross turned mint), and the colour is the message.
   */
  markerPeak: 0.45,
  /** Most a marker colour is multiplied by. */
  markerMaxGain: 3,
  /** Brightest channel of a ground ring. */
  ringPeak: 1.6,
  /** Additive halo and beam of a pickup: brightest channel at its core. */
  pickupHalo: 1.7,
  /** Glow of the pickup itself: added everywhere, in the halo colour. */
  pickupGlow: 0.16,
  /** ... and this many times more at its silhouette. */
  pickupGlowRim: 14,
  /**
   * Luminance no glowing colour may pass: keeps white and cream from becoming blobs.
   * A pale colour ends up near the bloom threshold, a saturated one well above it.
   */
  glowLumCap: 1.55,
};

export type Tuning = typeof TUNING;

/* ------------------------------------------------------------------ */
/* Shared uniforms                                                     */
/* ------------------------------------------------------------------ */

/** One set for every cel material, so a tuning change reaches all of them. */
const UNIFORMS = {
  uKbBands: { value: new THREE.Vector4() },
  uKbLight: { value: new THREE.Vector4() },
  uKbRim: { value: new THREE.Vector4() },
  uKbSss: { value: new THREE.Vector4() },
  uKbSss2: { value: new THREE.Vector4() },
  uKbSkinShade: { value: new THREE.Vector3() },
  uKbClothShade: { value: new THREE.Vector3() },
  uKbHairShade: { value: new THREE.Vector3() },
  uKbHair: { value: new THREE.Vector4() },
  uKbHairWhiten: { value: 0 },
  uKbShadowBias: { value: 0 },
  uKbMore: { value: new THREE.Vector4() },
  uKbOutline: { value: new THREE.Vector4() },
  uKbInk: { value: new THREE.Color() },
  uKbInkTint: { value: 0 },
};

const listeners: (() => void)[] = [];

/** Run `fn` now and after every tuning change (materials that bake a tuning number). */
export function onTuning(fn: () => void): void {
  listeners.push(fn);
  fn();
}

/** Copy TUNING into the uniforms. Call after changing TUNING by hand. */
export function applyTuning(): void {
  const t = TUNING;
  UNIFORMS.uKbBands.value.set(t.band1, t.band2, t.bandSoft, t.midLevel);
  UNIFORMS.uKbLight.value.set(t.lightLevel, t.shadowGain, t.ambientGain, t.litRef);
  UNIFORMS.uKbRim.value.set(t.rimStrength, t.rimStart, t.rimSoft, t.rimBack);
  UNIFORMS.uKbSss.value.set(t.sssTint[0], t.sssTint[1], t.sssTint[2], t.sssEdge);
  UNIFORMS.uKbSss2.value.set(t.sssWidth, t.sssBack, t.sssBackPower, t.rimWhiten);
  UNIFORMS.uKbSkinShade.value.fromArray(t.skinShade);
  UNIFORMS.uKbClothShade.value.fromArray(t.clothShade);
  UNIFORMS.uKbHairShade.value.fromArray(t.hairShade);
  UNIFORMS.uKbHair.value.set(t.hairStrength, t.hairPower, t.hairLo, t.hairHi);
  UNIFORMS.uKbHairWhiten.value = t.hairWhiten;
  UNIFORMS.uKbShadowBias.value = t.shadowBias;
  UNIFORMS.uKbMore.value.set(t.ceiling > 0 ? t.ceiling : 1e6, t.skinWrap, t.floorLight, t.rimHair);
  UNIFORMS.uKbOutline.value.set(t.outlineWidth, t.outlineRef, t.outlineMaxScale, t.outlineMinScale);
  UNIFORMS.uKbInk.value.setHex(t.ink);
  UNIFORMS.uKbInkTint.value = t.inkTint;
  for (const fn of listeners) fn();
}
applyTuning();

/* ------------------------------------------------------------------ */
/* Colours that glow                                                   */
/* ------------------------------------------------------------------ */

const _hdr = new THREE.Color();

/**
 * How much an unlit colour can be multiplied so that its brightest channel reaches `peak`
 * (above 1: it survives ACES vivid and blooms on high quality) without its luminance
 * passing the cap, which is what turns pale colours into white blobs.
 */
export function glowGain(hex: number, peak: number, maxGain: number = TUNING.markerMaxGain): number {
  _hdr.setHex(hex);
  const top = Math.max(_hdr.r, _hdr.g, _hdr.b, 1e-4);
  const lum = Math.max(0.2126 * _hdr.r + 0.7152 * _hdr.g + 0.0722 * _hdr.b, 1e-4);
  return Math.max(1, Math.min(maxGain, peak / top, TUNING.glowLumCap / lum));
}

/** Set `target` to the glowing version of a colour. */
export function setGlowColor(target: THREE.Color, hex: number, peak: number, maxGain?: number): THREE.Color {
  return target.setHex(hex).multiplyScalar(glowGain(hex, peak, maxGain));
}

/* ------------------------------------------------------------------ */
/* Shader chunks                                                       */
/* ------------------------------------------------------------------ */

type Shader = THREE.WebGLProgramParametersWithUniforms;
type Swap = readonly [token: string, replacement: string];

const CEL_VERTEX_PARS = /* glsl */ `
#include <common>
#ifdef KB_MATID
	attribute float aKbMat;
	varying float vKbMat;
#endif
uniform float uKbShadowBias;
`;

const CEL_VERTEX_BEGIN = /* glsl */ `
#include <begin_vertex>
#ifdef KB_MATID
	vKbMat = aKbMat;
#endif
`;

/**
 * Look the sun's shadow up a little toward the sun. The third row of the shadow matrix
 * turns metres along the light into shadow depth, whatever the shadow camera's range.
 */
const CEL_VERTEX_SHADOW = /* glsl */ `
#include <shadowmap_vertex>
#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0
	{
		mat4 kbShadowMatrix = directionalShadowMatrix[ 0 ];
		float kbDepthPerMetre = length( vec3( kbShadowMatrix[ 0 ][ 2 ], kbShadowMatrix[ 1 ][ 2 ], kbShadowMatrix[ 2 ][ 2 ] ) );
		#ifdef USE_REVERSED_DEPTH_BUFFER
			vDirectionalShadowCoord[ 0 ].z += uKbShadowBias * kbDepthPerMetre;
		#else
			vDirectionalShadowCoord[ 0 ].z -= uKbShadowBias * kbDepthPerMetre;
		#endif
	}
#endif
`;

/**
 * Replaces lights_toon_pars_fragment: the same struct and the same two hooks
 * (RE_Direct, RE_IndirectDiffuse) that lights_fragment_begin / _end call for every light.
 * A light arrives here already multiplied by its shadow.
 */
const CEL_FRAGMENT_PARS = /* glsl */ `
varying vec3 vViewPosition;

struct ToonMaterial {

	vec3 diffuseColor;

};

uniform vec4 uKbBands; // x: first band edge in N.L, y: second band edge, z: edge half width, w: mid tone level
uniform vec4 uKbLight; // x: light tone level, y: shadow band gain, z: fill gain, w: fill multiple that counts as lit
uniform vec4 uKbRim; // x: strength, y: start, z: softness, w: strength away from the light
uniform vec4 uKbSss; // rgb: tint, a: strength along the band edge
uniform vec4 uKbSss2; // x: edge half width in N.L, y: glow-through strength, z: glow-through power, w: rim whiten
uniform vec3 uKbSkinShade;
uniform vec3 uKbClothShade;
uniform vec3 uKbHairShade;
uniform vec4 uKbHair; // x: strength, y: power, z: band start, w: band end
uniform float uKbHairWhiten; // 0: lighter tone of the hair, 1: pure light colour
uniform vec4 uKbLocal; // this material only. x: shadow band gain, y: rim gain, z: light tone gain
uniform vec4 uKbGlow; // this material only. rgb: glow, a: extra glow at the silhouette
uniform vec4 uKbMore; // x: largest channel a lit surface may reach (the glow is added after), y: skin wrap in N.L, z: light that is always there, w: rim gain on hair

#ifdef KB_MATID

	varying float vKbMat;

#endif

// Direct light that got through the first band edge, summed over the lights.
float kbDirect = 0.0;

float kbLuma( const in vec3 c ) {

	return dot( c, vec3( 0.2126, 0.7152, 0.0722 ) );

}

// 1.0 where the surface belongs to a shading class (0 cloth, 1 skin, 2 hair).
float kbIs( const in float id ) {

	#ifdef KB_MATID

		return 1.0 - step( 0.5, abs( vKbMat - id ) );

	#else

		return 0.0;

	#endif

}

void RE_Direct_Toon( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in ToonMaterial material, inout ReflectedLight reflectedLight ) {

	float dotNL = dot( geometryNormal, directLight.direction );
	float dotNV = saturate( dot( geometryNormal, geometryViewDir ) );

	// Tone bands: shadow, mid, light.
	float soft = max( uKbBands.z, 0.001 );
	float edge1 = uKbBands.x - uKbMore.y * kbIs( 1.0 );
	float band1 = smoothstep( edge1 - soft, edge1 + soft, dotNL );
	float band2 = smoothstep( uKbBands.y - soft, uKbBands.y + soft, dotNL );
	float tone = band1 * mix( uKbBands.w, 1.0, band2 ) * uKbLight.x * uKbLocal.z;

	vec3 result = material.diffuseColor * tone;

	kbDirect += kbLuma( directLight.color ) * band1;

	// Fresnel rim in the colour of the light, stronger on the side that faces it.
	float rim = smoothstep( uKbRim.y, uKbRim.y + max( uKbRim.z, 0.001 ), 1.0 - dotNV );
	float rimSide = mix( uKbRim.w, 1.0, smoothstep( - 0.3, 0.4, dotNL ) );
	result += mix( material.diffuseColor, vec3( 1.0 ), uKbSss2.w ) * ( rim * rimSide * uKbRim.x * uKbLocal.y * mix( 1.0, uKbMore.w, kbIs( 2.0 ) ) );

	#ifdef KB_MATID

		// Skin: a warm line where light turns into shadow, and light from behind glowing through.
		float sssWidth = max( uKbSss2.x, 0.001 );
		float sssRamp = smoothstep( edge1 - sssWidth, edge1 + sssWidth * 0.5, dotNL );
		float sssEdge = 4.0 * sssRamp * ( 1.0 - sssRamp );
		float sssBack = pow( saturate( dot( geometryViewDir, - directLight.direction ) ), max( uKbSss2.z, 0.5 ) );
		sssBack *= ( 0.25 + 0.75 * ( 1.0 - dotNV ) ) * ( 1.0 - band1 );
		result += material.diffuseColor * uKbSss.rgb * ( kbIs( 1.0 ) * ( sssEdge * uKbSss.a + sssBack * uKbSss2.y ) );

		// Hair: a band of highlight round the head, where the strands run across the half vector.
		vec3 hairUp = normalize( ( viewMatrix * vec4( 0.0, 1.0, 0.0, 0.0 ) ).xyz );
		vec3 hairStrand = hairUp - geometryNormal * dot( hairUp, geometryNormal );
		float hairLength = length( hairStrand );
		hairStrand /= max( hairLength, 0.0001 );
		vec3 hairHalf = normalize( directLight.direction + geometryViewDir );
		float hairDot = dot( hairStrand, hairHalf );
		float hairBand = pow( max( 1.0 - hairDot * hairDot, 0.0 ), max( uKbHair.y, 1.0 ) );
		hairBand = smoothstep( uKbHair.z, max( uKbHair.w, uKbHair.z + 0.001 ), hairBand ) * smoothstep( 0.25, 0.6, hairLength ) * band1;
		result += mix( material.diffuseColor, vec3( 1.0 ), uKbHairWhiten ) * ( kbIs( 2.0 ) * hairBand * uKbHair.x );

	#endif

	reflectedLight.directDiffuse += directLight.color * RECIPROCAL_PI * result;

}

void RE_IndirectDiffuse_Toon( const in vec3 irradiance, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in ToonMaterial material, inout ReflectedLight reflectedLight ) {

	// The fill light carries the shadow band: brighter than the real one, and hue shifted.
	float lit = saturate( kbDirect / max( kbLuma( irradiance ) * uKbLight.w, 0.0001 ) );

	vec3 shade = uKbClothShade;

	#ifdef KB_MATID

		shade = mix( shade, uKbSkinShade, kbIs( 1.0 ) );
		shade = mix( shade, uKbHairShade, kbIs( 2.0 ) );

	#endif

	vec3 base = material.diffuseColor * mix( shade * ( uKbLight.y * uKbLocal.x ), vec3( 1.0 ), lit );

	reflectedLight.indirectDiffuse += irradiance * ( RECIPROCAL_PI * uKbLight.z ) * base + material.diffuseColor * uKbMore.z;

	// Every light has been added by now. Ease the sum under the ceiling, keeping its hue,
	// so that lit surfaces stay below the bloom threshold whatever the lights add up to.
	vec3 kbSum = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse;
	float kbPeak = max( kbSum.r, max( kbSum.g, kbSum.b ) );
	float kbKnee = uKbMore.x * 0.8;
	float kbRange = uKbMore.x - kbKnee;
	float kbEased = min( kbPeak, kbKnee ) + kbRange * ( 1.0 - exp( - max( kbPeak - kbKnee, 0.0 ) / kbRange ) );
	float kbScale = kbEased / max( kbPeak, 0.0001 );
	reflectedLight.directDiffuse *= kbScale;
	reflectedLight.indirectDiffuse *= kbScale;

	// Glow of its own (pickups), strongest at the silhouette so the middle keeps its colours.
	float dotNV = saturate( dot( geometryNormal, geometryViewDir ) );
	reflectedLight.indirectDiffuse += uKbGlow.rgb * ( 1.0 + uKbGlow.a * pow2( 1.0 - dotNV ) );

}

#define RE_Direct				RE_Direct_Toon
#define RE_IndirectDiffuse		RE_IndirectDiffuse_Toon
`;

const OUTLINE_VERTEX_PARS = /* glsl */ `
#include <common>
attribute vec4 aKbHull;
uniform vec4 uKbOutline; // x: width in metres, y: distance at which it has that width, z: most it grows, w: least it shrinks to
`;

/**
 * Push the surface out along the averaged normals, before skinning (the offset is small, so
 * that is as good as after). The material draws back faces only: what shows is
 * the rim of the swollen copy round the real body.
 */
const OUTLINE_VERTEX_BEGIN = /* glsl */ `
#include <begin_vertex>
{
	float kbDistance = length( ( modelViewMatrix * vec4( position, 1.0 ) ).xyz );
	float kbGrow = clamp( kbDistance / max( uKbOutline.y, 0.01 ), uKbOutline.w, max( uKbOutline.z, 1.0 ) );
	transformed += aKbHull.xyz * ( uKbOutline.x * kbGrow * aKbHull.w );
}
`;

const OUTLINE_FRAGMENT_PARS = /* glsl */ `
#include <common>
uniform vec3 uKbInk;
uniform float uKbInkTint;
`;

const OUTLINE_FRAGMENT_COLOR = /* glsl */ `
#include <color_fragment>
diffuseColor.rgb = uKbInk + diffuseColor.rgb * uKbInkTint;
`;

const CEL_VERTEX_SWAPS: readonly Swap[] = [
  ['#include <common>', CEL_VERTEX_PARS],
  ['#include <begin_vertex>', CEL_VERTEX_BEGIN],
  ['#include <shadowmap_vertex>', CEL_VERTEX_SHADOW],
];
const CEL_FRAGMENT_SWAPS: readonly Swap[] = [['#include <lights_toon_pars_fragment>', CEL_FRAGMENT_PARS]];
const OUTLINE_VERTEX_SWAPS: readonly Swap[] = [
  ['#include <common>', OUTLINE_VERTEX_PARS],
  ['#include <begin_vertex>', OUTLINE_VERTEX_BEGIN],
];
const OUTLINE_FRAGMENT_SWAPS: readonly Swap[] = [
  ['#include <common>', OUTLINE_FRAGMENT_PARS],
  ['#include <color_fragment>', OUTLINE_FRAGMENT_COLOR],
];

/** What is swapped in which built-in shader. scripts/art/check-chunks.ts asserts every token. */
export const CHUNK_SWAPS = {
  toon: { vertex: CEL_VERTEX_SWAPS, fragment: CEL_FRAGMENT_SWAPS },
  basic: { vertex: OUTLINE_VERTEX_SWAPS, fragment: OUTLINE_FRAGMENT_SWAPS },
} as const;

/**
 * Chunks the swapped-in code relies on without replacing them: the toon shader must still
 * include these, or a name used above (directionalShadowMatrix, RE_Direct ...) is gone.
 */
export const CHUNK_NEEDS = {
  toon: {
    vertex: ['#include <shadowmap_pars_vertex>', '#include <skinning_vertex>', '#include <color_vertex>', '#include <fog_vertex>'],
    fragment: [
      '#include <lights_pars_begin>',
      '#include <lights_toon_fragment>',
      '#include <lights_fragment_begin>',
      '#include <lights_fragment_end>',
      '#include <color_fragment>',
      '#include <tonemapping_fragment>',
      '#include <colorspace_fragment>',
      '#include <fog_fragment>',
    ],
  },
  basic: {
    vertex: ['#include <skinning_vertex>', '#include <color_vertex>', '#include <project_vertex>', '#include <fog_vertex>'],
    fragment: ['#include <tonemapping_fragment>', '#include <colorspace_fragment>', '#include <fog_fragment>'],
  },
} as const;

function swap(source: string, swaps: readonly Swap[], where: string): string {
  let out = source;
  for (const [token, replacement] of swaps) {
    if (!out.includes(token)) {
      // three.js renamed or removed a chunk: say so instead of silently drawing the wrong look.
      console.error(`[art] shader chunk ${token} not found in the ${where} shader: the cel look is incomplete`);
      continue;
    }
    out = out.replace(token, replacement);
  }
  return out;
}

/** The patch of the cel shader, also used by scripts/art/check-chunks.ts. */
export function patchCelShader(shader: { vertexShader: string; fragmentShader: string }): void {
  shader.vertexShader = swap(shader.vertexShader, CEL_VERTEX_SWAPS, 'toon vertex');
  shader.fragmentShader = swap(shader.fragmentShader, CEL_FRAGMENT_SWAPS, 'toon fragment');
}

/** The patch of the outline shader, also used by scripts/art/check-chunks.ts. */
export function patchOutlineShader(shader: { vertexShader: string; fragmentShader: string }): void {
  shader.vertexShader = swap(shader.vertexShader, OUTLINE_VERTEX_SWAPS, 'basic vertex');
  shader.fragmentShader = swap(shader.fragmentShader, OUTLINE_FRAGMENT_SWAPS, 'basic fragment');
}

/* ------------------------------------------------------------------ */
/* Materials                                                           */
/* ------------------------------------------------------------------ */

export interface CelOptions {
  name: string;
  /** The geometry has `aKbMat`: skin and hair get their own shading. */
  matId?: boolean;
  /** Shadow band brightness, relative to characters. Default 1. */
  shadowGain?: number;
  /** Rim light strength, relative to characters. Default 1. */
  rimGain?: number;
  /** Light tone brightness, relative to characters. Default 1. */
  lightGain?: number;
}

export interface CelMaterial extends THREE.MeshToonMaterial {
  /** Glow of its own, in linear RGB, plus how many times more at the silhouette. */
  readonly glow: THREE.Vector4;
}

/**
 * A cel-shaded, vertex-coloured material. Works on skinned and on plain meshes, but use one
 * material for one kind of mesh so the renderer does not switch programs between draws.
 */
export function celMaterial(opts: CelOptions): CelMaterial {
  const m = new THREE.MeshToonMaterial({ vertexColors: true }) as THREE.MeshToonMaterial & { glow: THREE.Vector4 };
  m.name = opts.name;
  const matId = opts.matId === true;
  if (matId) m.defines = { ...m.defines, KB_MATID: '' };
  const local = { value: new THREE.Vector4(opts.shadowGain ?? 1, opts.rimGain ?? 1, opts.lightGain ?? 1, 0) };
  const glow = { value: new THREE.Vector4(0, 0, 0, 0) };
  m.glow = glow.value;
  m.onBeforeCompile = (shader: Shader): void => {
    Object.assign(shader.uniforms, {
      uKbBands: UNIFORMS.uKbBands,
      uKbLight: UNIFORMS.uKbLight,
      uKbRim: UNIFORMS.uKbRim,
      uKbSss: UNIFORMS.uKbSss,
      uKbSss2: UNIFORMS.uKbSss2,
      uKbSkinShade: UNIFORMS.uKbSkinShade,
      uKbClothShade: UNIFORMS.uKbClothShade,
      uKbHairShade: UNIFORMS.uKbHairShade,
      uKbHair: UNIFORMS.uKbHair,
      uKbHairWhiten: UNIFORMS.uKbHairWhiten,
      uKbShadowBias: UNIFORMS.uKbShadowBias,
      uKbMore: UNIFORMS.uKbMore,
      uKbLocal: local,
      uKbGlow: glow,
    });
    patchCelShader(shader);
  };
  // The shader text is the same for every cel material; only the define differs.
  m.customProgramCacheKey = (): string => (matId ? 'kb-cel:mat' : 'kb-cel');
  return m;
}

/** The dark line round a cel-shaded mesh. The geometry needs `aKbHull` and vertex colours. */
export function outlineMaterial(name: string): THREE.MeshBasicMaterial {
  const m = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide });
  m.name = name;
  m.onBeforeCompile = (shader: Shader): void => {
    Object.assign(shader.uniforms, {
      uKbOutline: UNIFORMS.uKbOutline,
      uKbInk: UNIFORMS.uKbInk,
      uKbInkTint: UNIFORMS.uKbInkTint,
    });
    patchOutlineShader(shader);
  };
  m.customProgramCacheKey = (): string => 'kb-outline';
  return m;
}

/* ------------------------------------------------------------------ */
/* Dev tuning panel                                                    */
/* ------------------------------------------------------------------ */

/**
 * `window.__kbArt` in a dev build: every TUNING number as a property that applies itself
 * (`__kbArt.rimStrength = 0.9`). Array values are replaced whole
 * (`__kbArt.sssTint = [1, 0.4, 0.2]`); after editing one in place call `__kbArt.apply()`.
 * Numbers baked into geometry (markerPeak, markerMaxGain, glowLumCap) only reach markers
 * and beams built afterwards.
 */
function exposeTuning(): void {
  const panel: Record<string, unknown> = {
    apply: applyTuning,
    tuning: TUNING,
    dump: (): string => JSON.stringify(TUNING, null, 2),
  };
  for (const key of Object.keys(TUNING) as (keyof Tuning)[]) {
    Object.defineProperty(panel, key, {
      enumerable: true,
      get: () => TUNING[key],
      set: (value: unknown) => {
        (TUNING as Record<string, unknown>)[key] = value;
        applyTuning();
      },
    });
  }
  (window as unknown as { __kbArt?: unknown }).__kbArt = panel;
}

if (typeof window !== 'undefined' && import.meta.env && import.meta.env.DEV) exposeTuning();
