/**
 * KAKI BOLA — Rendering department: GLSL of the post-processing passes.
 *
 * Every pass is a RawShaderMaterial in GLSL ES 3.00 (see materials.ts), so nothing is
 * prepended by three.js except `#version 300 es` and the material's own defines. That keeps
 * the sources exactly what is written here: no hidden tone mapping, no hidden colour
 * conversion. A pass draws one full-screen triangle.
 *
 * Conventions used by all passes
 * - Depth is the standard (not reversed) perspective depth in 0..1 of the scene target.
 * - View space: x right, y up, the camera looks down -z. "viewZ" is the positive distance
 *   along the view axis in metres.
 * - The "aux" target (half resolution, half float) packs: r = ambient occlusion (1 = open),
 *   g = sun in-scatter of the volumetric fog, b = haze amount, a = viewZ in metres.
 */

/** Full-screen triangle. The geometry is already in clip space. */
export const FULLSCREEN_VERT = /* glsl */ `
precision highp float;

in vec3 position;
out vec2 vUv;

void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4( position.xy, 0.0, 1.0 );
}
`;

/**
 * Half resolution. Ambient occlusion from the depth buffer and the volumetric fog march.
 * Defines: AO_ON, AO_TAPS, FOG_ON, FOG_STEPS, FOG_SHADOW.
 *
 * Both effects are dithered with the same 4x4 ordered pattern; the blur pass that follows
 * averages exactly one 4x4 tile, which removes the pattern.
 */
export const AUX_FRAG = /* glsl */ `
precision highp float;
precision highp int;
precision highp sampler2D;
precision highp sampler2DShadow;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D tDepth;
uniform vec2 uDepthTexel;   // 1 / size of the depth texture
uniform vec4 uCamera;       // near, far, 1 / P[0][0], 1 / P[1][1]
uniform float uSkyDist;     // distance from the camera from which a pixel is sky

#ifdef AO_ON
uniform vec4 uAo;           // radius (m), intensity, max distance (m), max radius (uv.y)
#endif

#ifdef FOG_ON
uniform mat4 uCamWorld;     // camera.matrixWorld
uniform vec3 uSunDir;       // unit, from the ground toward the sun
uniform vec4 uFog;          // density at y = 0, 1 / falloff height, max distance, anisotropy
#ifdef FOG_SHADOW
uniform sampler2DShadow tShadow;
uniform mat4 uShadowMatrix; // world -> shadow uv and depth (DirectionalLight.shadow.matrix)
uniform float uShadowBias;
#endif
#endif

float viewZ( float depth ) {
  return uCamera.x * uCamera.y / ( uCamera.y - depth * ( uCamera.y - uCamera.x ) );
}

vec3 viewPos( vec2 uv, float z ) {
  return vec3( ( uv * 2.0 - 1.0 ) * uCamera.zw * z, - z );
}

// 4x4 ordered pattern: sixteen different values in 0..1, repeating every 4 pixels.
float bayer16( vec2 fragCoord ) {
  ivec2 p = ivec2( fragCoord );
  int x0 = p.x & 1;
  int y0 = p.y & 1;
  int x1 = ( p.x >> 1 ) & 1;
  int y1 = ( p.y >> 1 ) & 1;
  int a = ( x0 ^ y0 ) * 2 + y0;
  int b = ( x1 ^ y1 ) * 2 + y1;
  return ( float( a * 4 + b ) + 0.5 ) / 16.0;
}

void main() {
  float zc = viewZ( texture( tDepth, vUv ).r );
  vec3 ray = vec3( ( vUv * 2.0 - 1.0 ) * uCamera.zw, - 1.0 );
  float rayLen = length( ray );
  bool sky = zc * rayLen >= uSkyDist;
  float noise = bayer16( gl_FragCoord.xy );

  float ao = 1.0;

#ifdef AO_ON
  if ( ! sky && zc < uAo.z ) {
    vec3 pc = viewPos( vUv, zc );

    // Normal from depth: on each axis take the neighbour that is closer in depth,
    // so the normal does not bend across a silhouette.
    vec2 ox = vec2( uDepthTexel.x, 0.0 );
    vec2 oy = vec2( 0.0, uDepthTexel.y );
    float zl = viewZ( texture( tDepth, vUv - ox ).r );
    float zr = viewZ( texture( tDepth, vUv + ox ).r );
    float zd = viewZ( texture( tDepth, vUv - oy ).r );
    float zu = viewZ( texture( tDepth, vUv + oy ).r );
    vec3 dpx = abs( zl - zc ) < abs( zr - zc ) ? pc - viewPos( vUv - ox, zl ) : viewPos( vUv + ox, zr ) - pc;
    vec3 dpy = abs( zd - zc ) < abs( zu - zc ) ? pc - viewPos( vUv - oy, zd ) : viewPos( vUv + oy, zu ) - pc;
    vec3 nrm = cross( dpx, dpy );
    nrm *= inversesqrt( max( dot( nrm, nrm ), 1e-30 ) );

    // World radius projected to uv, capped so near surfaces do not sample half the screen.
    vec2 ruv = 0.5 * uAo.x / ( uCamera.zw * zc );
    float shrink = min( 1.0, uAo.w / ruv.y );
    ruv *= shrink;
    float radius = uAo.x * shrink;
    float invR2 = 1.0 / ( radius * radius );
    float bias = 0.02 + 0.003 * zc;
    float rot = noise * 6.2831853;

    float occ = 0.0;
    for ( int i = 0; i < AO_TAPS; i ++ ) {
      float fi = float( i );
      float ang = fi * 2.3999632 + rot;
      float rr = sqrt( ( fi + 0.5 ) / float( AO_TAPS ) );
      vec2 suv = vUv + vec2( cos( ang ), sin( ang ) ) * rr * ruv;
      float sz = viewZ( texture( tDepth, suv ).r );
      vec3 v = viewPos( suv, sz ) - pc;
      float vv = dot( v, v );
      float vn = dot( v, nrm ) - bias;
      float fall = clamp( 1.0 - vv * invR2, 0.0, 1.0 );
      occ += clamp( vn * inversesqrt( vv + 1e-4 ), 0.0, 1.0 ) * fall;
    }

    ao = clamp( 1.0 - uAo.y * occ / float( AO_TAPS ), 0.0, 1.0 );
    ao = mix( ao, 1.0, smoothstep( uAo.z * 0.6, uAo.z, zc ) );
  }
#endif

  float shaft = 0.0;
  float haze = 0.0;

#ifdef FOG_ON
  vec3 ro = uCamWorld[ 3 ].xyz;
  vec3 rd = normalize( ( uCamWorld * vec4( ray, 0.0 ) ).xyz );
  float dist = sky ? uFog.z : min( zc * rayLen, uFog.z );
  float stepLen = dist / float( FOG_STEPS );
  float t = stepLen * noise;

#ifdef FOG_SHADOW
  // The sun's shadow camera is orthographic, so the shadow coordinate is linear along the ray.
  vec3 sc0 = ( uShadowMatrix * vec4( ro, 1.0 ) ).xyz;
  vec3 scd = ( uShadowMatrix * vec4( rd, 0.0 ) ).xyz;
#endif

  float trans = 1.0;
  for ( int i = 0; i < FOG_STEPS; i ++ ) {
    float y = ro.y + rd.y * t;
    float dens = uFog.x * exp( - max( y, 0.0 ) * uFog.y );
    float absorbed = 1.0 - exp( - dens * stepLen );
    float lit = 1.0;
#ifdef FOG_SHADOW
    vec3 sc = sc0 + scd * t;
    if ( sc.x > 0.0 && sc.x < 1.0 && sc.y > 0.0 && sc.y < 1.0 && sc.z < 1.0 ) {
      lit = texture( tShadow, vec3( sc.xy, sc.z + uShadowBias ) );
    }
#endif
    shaft += trans * absorbed * lit;
    trans *= 1.0 - absorbed;
    t += stepLen;
  }

  // Henyey-Greenstein phase, scaled so that no anisotropy gives 1.
  float g = uFog.w;
  float cosT = dot( rd, uSunDir );
  float phase = ( 1.0 - g * g ) / pow( max( 1.0 + g * g - 2.0 * g * cosT, 1e-3 ), 1.5 );
  shaft *= phase;
  haze = sky ? 0.0 : 1.0 - trans;
#endif

  fragColor = vec4( ao, shaft, haze, sky ? uCamera.y : zc );
}
`;

/**
 * Half resolution. 4x4 box blur of the aux target that does not cross depth edges.
 * One 4x4 window holds every value of the dither pattern once, so the pattern cancels.
 */
export const BLUR_FRAG = /* glsl */ `
precision highp float;
precision highp int;
precision highp sampler2D;

out vec4 fragColor;

uniform sampler2D tAux;
uniform float uDepthTol;    // depth difference that counts as another surface, per metre of depth

void main() {
  ivec2 hi = textureSize( tAux, 0 ) - 1;
  ivec2 c = ivec2( gl_FragCoord.xy );
  float zc = texelFetch( tAux, clamp( c, ivec2( 0 ), hi ), 0 ).a;
  float invTol = 1.0 / ( zc * uDepthTol + 0.05 );

  vec3 sum = vec3( 0.0 );
  float wsum = 0.0;
  for ( int j = - 1; j <= 2; j ++ ) {
    for ( int i = - 1; i <= 2; i ++ ) {
      vec4 s = texelFetch( tAux, clamp( c + ivec2( i, j ), ivec2( 0 ), hi ), 0 );
      float w = clamp( 1.0 - abs( s.a - zc ) * invTol, 0.0, 1.0 );
      sum += s.rgb * w;
      wsum += w;
    }
  }

  // The centre tap always has weight 1, so wsum is never 0.
  fragColor = vec4( sum / max( wsum, 1e-3 ), zc );
}
`;

/**
 * Bloom, step 1: scene (full resolution, linear HDR) to half resolution, keeping only what
 * is brighter than the threshold. Brightness is the largest channel, so a saturated red or
 * yellow lamp blooms as readily as a white one.
 */
export const BLOOM_PREFILTER_FRAG = /* glsl */ `
precision highp float;
precision highp sampler2D;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D tScene;
uniform vec2 uTexel;        // 1 / size of tScene
uniform vec3 uBloom;        // threshold, knee, clamp

vec3 tap( vec2 offset ) {
  vec3 c = texture( tScene, vUv + offset * uTexel ).rgb;
  // max() first: it also drops a NaN on most drivers. Then cap runaway highlights.
  return min( max( c, vec3( 0.0 ) ), vec3( uBloom.z ) );
}

float peak( vec3 c ) {
  return max( c.r, max( c.g, c.b ) );
}

void main() {
  vec3 a = tap( vec2( - 1.0, - 1.0 ) );
  vec3 b = tap( vec2( 1.0, - 1.0 ) );
  vec3 c = tap( vec2( - 1.0, 1.0 ) );
  vec3 d = tap( vec2( 1.0, 1.0 ) );

  // Weighted so that one very bright texel cannot flicker the whole halo.
  float wa = 1.0 / ( 1.0 + peak( a ) );
  float wb = 1.0 / ( 1.0 + peak( b ) );
  float wc = 1.0 / ( 1.0 + peak( c ) );
  float wd = 1.0 / ( 1.0 + peak( d ) );
  vec3 col = ( a * wa + b * wb + c * wc + d * wd ) / ( wa + wb + wc + wd );

  float br = peak( col );
  float soft = clamp( br - uBloom.x + uBloom.y, 0.0, 2.0 * uBloom.y );
  soft = soft * soft / ( 4.0 * uBloom.y + 1e-4 );
  float keep = max( soft, br - uBloom.x ) / max( br, 1e-4 );

  fragColor = vec4( col * keep, 1.0 );
}
`;

/** Bloom, step 2: halve the resolution (dual-filter downsample, 5 bilinear taps). */
export const BLOOM_DOWN_FRAG = /* glsl */ `
precision highp float;
precision highp sampler2D;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D tSrc;
uniform vec2 uTexel;        // 1 / size of tSrc

void main() {
  vec3 sum = texture( tSrc, vUv ).rgb * 4.0;
  sum += texture( tSrc, vUv + vec2( - uTexel.x, - uTexel.y ) ).rgb;
  sum += texture( tSrc, vUv + vec2( uTexel.x, - uTexel.y ) ).rgb;
  sum += texture( tSrc, vUv + vec2( - uTexel.x, uTexel.y ) ).rgb;
  sum += texture( tSrc, vUv + vec2( uTexel.x, uTexel.y ) ).rgb;
  fragColor = vec4( sum * 0.125, 1.0 );
}
`;

/** Bloom, step 3: double the resolution (dual-filter upsample, 8 bilinear taps). */
export const BLOOM_UP_FRAG = /* glsl */ `
precision highp float;
precision highp sampler2D;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D tSrc;
uniform vec2 uTexel;        // 1 / size of tSrc
uniform float uScale;

void main() {
  vec2 h = uTexel * 0.5;
  vec3 sum = texture( tSrc, vUv + vec2( - 2.0 * h.x, 0.0 ) ).rgb;
  sum += texture( tSrc, vUv + vec2( 2.0 * h.x, 0.0 ) ).rgb;
  sum += texture( tSrc, vUv + vec2( 0.0, - 2.0 * h.y ) ).rgb;
  sum += texture( tSrc, vUv + vec2( 0.0, 2.0 * h.y ) ).rgb;
  sum += texture( tSrc, vUv + vec2( - h.x, h.y ) ).rgb * 2.0;
  sum += texture( tSrc, vUv + vec2( h.x, h.y ) ).rgb * 2.0;
  sum += texture( tSrc, vUv + vec2( - h.x, - h.y ) ).rgb * 2.0;
  sum += texture( tSrc, vUv + vec2( h.x, - h.y ) ).rgb * 2.0;
  fragColor = vec4( sum * ( uScale / 12.0 ), 1.0 );
}
`;

/**
 * Full resolution, to the screen. The only full-screen pass after the scene itself:
 * applies ambient occlusion and fog (depth-aware upsample of the aux target), adds bloom,
 * then ACES Filmic tone mapping, sRGB conversion, the anime grade and a dither.
 * Defines: USE_AUX, USE_BLOOM, DEBUG_VIEW.
 *
 * The tone mapping and sRGB functions are three.js's own chunks, so the curve is exactly
 * the one the renderer applies on low quality.
 */
export const OUTPUT_FRAG = /* glsl */ `
precision highp float;
precision highp int;
precision highp sampler2D;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D tScene;
uniform vec3 uGrade;        // saturation, contrast, amount (0 = grade off)

#ifdef USE_AUX
uniform sampler2D tDepth;
uniform sampler2D tAux;
uniform vec4 uCamera;       // near, far, 1 / P[0][0], 1 / P[1][1]
uniform float uSkyDist;
uniform float uDepthTol;
uniform float uAoAmount;
uniform vec4 uHaze;         // rgb: haze colour (linear), a: amount
uniform vec3 uShaftColor;   // linear, already multiplied by sun intensity and strength
#endif

#ifdef USE_BLOOM
uniform sampler2D tBloom;
uniform float uBloomStrength;
#endif

#ifdef DEBUG_VIEW
uniform int uDebug;         // 0 final, 1 ao, 2 fog, 3 bloom, 4 depth
#endif

#include <tonemapping_pars_fragment>
#include <colorspace_pars_fragment>

float gradientNoise( vec2 p ) {
  return fract( 52.9829189 * fract( dot( p, vec2( 0.06711056, 0.00583715 ) ) ) );
}

void main() {
  vec3 col = max( texture( tScene, vUv ).rgb, vec3( 0.0 ) );

  vec3 aux = vec3( 1.0, 0.0, 0.0 );
  float z = 0.0;

#ifdef USE_AUX
  float zv = uCamera.x * uCamera.y / ( uCamera.y - texture( tDepth, vUv ).r * ( uCamera.y - uCamera.x ) );
  float rayLen = length( vec3( ( vUv * 2.0 - 1.0 ) * uCamera.zw, 1.0 ) );
  z = zv * rayLen >= uSkyDist ? uCamera.y : zv;

  // The aux target is half resolution: take its four nearest texels and favour the ones
  // that lie on the same surface as this pixel, so occlusion and fog keep a clean edge.
  ivec2 size = textureSize( tAux, 0 );
  ivec2 hi = size - 1;
  vec2 st = vUv * vec2( size ) - 0.5;
  vec2 f = fract( st );
  ivec2 base = ivec2( floor( st ) );
  vec4 s00 = texelFetch( tAux, clamp( base, ivec2( 0 ), hi ), 0 );
  vec4 s10 = texelFetch( tAux, clamp( base + ivec2( 1, 0 ), ivec2( 0 ), hi ), 0 );
  vec4 s01 = texelFetch( tAux, clamp( base + ivec2( 0, 1 ), ivec2( 0 ), hi ), 0 );
  vec4 s11 = texelFetch( tAux, clamp( base + ivec2( 1, 1 ), ivec2( 0 ), hi ), 0 );
  vec4 w = vec4( ( 1.0 - f.x ) * ( 1.0 - f.y ), f.x * ( 1.0 - f.y ), ( 1.0 - f.x ) * f.y, f.x * f.y );
  vec4 dz = abs( vec4( s00.a, s10.a, s01.a, s11.a ) - z );
  w *= clamp( 1.0 - dz / ( z * uDepthTol + 0.05 ), 0.0, 1.0 ) + 1e-3;
  aux = ( s00.rgb * w.x + s10.rgb * w.y + s01.rgb * w.z + s11.rgb * w.w ) / ( w.x + w.y + w.z + w.w );

  // Occlusion darkens surfaces, never lights: fade it out on anything that glows.
  float glow = max( col.r, max( col.g, col.b ) );
  float ao = mix( 1.0, aux.r, uAoAmount * ( 1.0 - smoothstep( 1.0, 2.0, glow ) ) );
  col *= ao;

  col = mix( col, uHaze.rgb, clamp( aux.b * uHaze.a, 0.0, 1.0 ) );
  col += uShaftColor * aux.g;
#endif

  vec3 bloom = vec3( 0.0 );
#ifdef USE_BLOOM
  bloom = texture( tBloom, vUv ).rgb * uBloomStrength;
  col += bloom;
#endif

  col = ACESFilmicToneMapping( col );
  col = sRGBTransferOETF( vec4( col, 1.0 ) ).rgb;

  // Anime grade, on display values: a little more saturation, a soft S curve.
  float luma = dot( col, vec3( 0.2126, 0.7152, 0.0722 ) );
  vec3 graded = clamp( mix( vec3( luma ), col, uGrade.x ), 0.0, 1.0 );
  graded = mix( graded, graded * graded * ( 3.0 - 2.0 * graded ), uGrade.y );
  col = mix( col, graded, uGrade.z );

#ifdef DEBUG_VIEW
  if ( uDebug == 1 ) {
    col = vec3( aux.r );
  } else if ( uDebug == 2 ) {
    col = vec3( aux.g, aux.b, 0.0 );
  } else if ( uDebug == 3 ) {
    col = sRGBTransferOETF( vec4( ACESFilmicToneMapping( bloom ), 1.0 ) ).rgb;
  } else if ( uDebug == 4 ) {
    col = vec3( z / 60.0 );
  }
#endif

  // Half a step of noise hides banding in the sky gradient.
  col += ( gradientNoise( gl_FragCoord.xy ) - 0.5 ) / 255.0;

  fragColor = vec4( col, 1.0 );
}
`;
