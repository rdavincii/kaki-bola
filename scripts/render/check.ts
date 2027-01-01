/**
 * Rendering department: static checks that need no browser.
 *
 *   npx tsx scripts/render/check.ts
 *
 * 1. Everything the pipeline depends on inside three.js r188 is still there (shader chunks,
 *    functions, the way the shadow map and render targets behave).
 * 2. Every pass shader: includes resolve, braces balance, no GLSL ES 1.00 leftovers, no
 *    reserved word used as a name, and the uniforms declared in GLSL match the uniforms the
 *    material carries, for every combination of defines.
 * 3. The maths the shaders rely on, ported to TypeScript and compared with three.js:
 *    depth to view position, the shadow coordinate along a ray, the dither pattern.
 * 4. What the tone mapping and the grade do to the palette colours, and what blooms.
 *
 * It cannot compile GLSL: a compile error still has to be caught in the browser.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as THREE from 'three';
import { createPostMaterials, type PostPass } from '../../src/render/materials';

const THREE_DIR = path.resolve('node_modules/three');
let failures = 0;

function check(ok: boolean, what: string): void {
  if (!ok) failures++;
  console.log(`${ok ? '  ok  ' : ' FAIL '} ${what}`);
}

function source(rel: string): string {
  return fs.readFileSync(path.join(THREE_DIR, rel), 'utf8');
}

/* ------------------------------------------------------------------ */
/* 1. three.js r188                                                    */
/* ------------------------------------------------------------------ */

console.log('\n1. three.js sources');
check(THREE.REVISION === '188', `three revision is 188 (found ${THREE.REVISION})`);

const chunks = THREE.ShaderChunk as unknown as Record<string, string>;
const tone = chunks.tonemapping_pars_fragment ?? '';
const colorspace = chunks.colorspace_pars_fragment ?? '';
check(tone.includes('vec3 ACESFilmicToneMapping( vec3 color )'), 'chunk tonemapping_pars_fragment has ACESFilmicToneMapping( vec3 )');
check(tone.includes('uniform float toneMappingExposure;'), 'chunk tonemapping_pars_fragment declares toneMappingExposure');
check(colorspace.includes('vec4 sRGBTransferOETF( in vec4 value )'), 'chunk colorspace_pars_fragment has sRGBTransferOETF( vec4 )');

const shadowMap = source('src/renderers/webgl/WebGLShadowMap.js');
check(
  shadowMap.includes('shadow.map.depthTexture.compareFunction = reversedDepthBuffer ? GreaterEqualCompare : LessEqualCompare;'),
  'PCF shadow map is a depth texture with a compare function (LessEqual when depth is not reversed)',
);
check(shadowMap.includes('shadow.map.depthTexture.magFilter = LinearFilter;'), 'PCF shadow map is linearly filtered');

const shadowChunk = chunks.shadowmap_pars_fragment ?? '';
check(shadowChunk.includes('uniform sampler2DShadow directionalShadowMap'), 'three.js itself reads the directional shadow map as sampler2DShadow');
check(shadowChunk.includes('shadowCoord.z += shadowBias;'), 'shadow bias is added to the compared depth');
check(/texture\( shadowMap, vec3\( shadowCoord\.xy/.test(shadowChunk), 'three.js samples it with texture( sampler2DShadow, vec3 ) inside a branch');

const lights = source('src/renderers/webgl/WebGLLights.js');
check(lights.includes('state.directionalShadowMatrix[ directionalLength ] = light.shadow.matrix;'), 'directional shadow matrix is light.shadow.matrix');
check(lights.includes('shadowMap = light.shadow.map.depthTexture || light.shadow.map.texture;'), 'directional shadow map uniform is shadow.map.depthTexture');

const uniformsSrc = source('src/renderers/webgl/WebGLUniforms.js');
check(uniformsSrc.includes('case 0x8b62: // SAMPLER_2D_SHADOW'), 'WebGLUniforms can set a sampler2DShadow uniform');

const program = source('src/renderers/webgl/WebGLProgram.js');
check(program.includes("let versionString = parameters.glslVersion ? '#version ' + parameters.glslVersion + '\\n' : '';"), 'RawShaderMaterial + glslVersion gets the #version line');
check(program.includes('if ( parameters.isRawShaderMaterial ) {'), 'RawShaderMaterial has its own (minimal) prefix');

const rendererSrc = source('src/renderers/WebGLRenderer.js');
check(
  rendererSrc.includes('if ( _currentRenderTarget === null || _currentRenderTarget.isXRRenderTarget === true ) {'),
  'the renderer tone-maps only what goes to the screen',
);
check(rendererSrc.includes('textures.updateMultisampleRenderTarget( _currentRenderTarget );'), 'render() resolves a multisampled target when it ends');

const texturesSrc = source('src/renderers/webgl/WebGLTextures.js');
check(texturesSrc.includes('if ( renderTarget.depthBuffer ) mask |= _gl.DEPTH_BUFFER_BIT;'), 'the MSAA resolve also resolves depth into the depth texture');

const stateSrc = source('src/renderers/webgl/WebGLState.js');
check(stateSrc.includes('( material.blending === NormalBlending && material.transparent === false )'), 'custom blending applies without material.transparent');

/* ------------------------------------------------------------------ */
/* 2. Pass shaders                                                     */
/* ------------------------------------------------------------------ */

console.log('\n2. pass shaders');

function resolveIncludes(glsl: string, name: string): string {
  return glsl.replace(/^[ \t]*#include +<([\w\d./]+)>/gm, (_m, chunk: string) => {
    const code = chunks[chunk];
    check(code !== undefined, `${name}: #include <${chunk}> exists`);
    return code === undefined ? '' : resolveIncludes(code, name);
  });
}

/** A small preprocessor: #ifdef, #ifndef, #else, #endif and #define are all the passes use. */
function preprocess(glsl: string, defines: Set<string>, name: string): string {
  const out: string[] = [];
  const stack: boolean[] = [];
  const local = new Set(defines);
  for (const line of glsl.split('\n')) {
    const s = line.trim();
    const active = stack.every(Boolean);
    let m: RegExpMatchArray | null;
    if ((m = s.match(/^#ifdef\s+(\w+)/))) stack.push(local.has(m[1]));
    else if ((m = s.match(/^#ifndef\s+(\w+)/))) stack.push(!local.has(m[1]));
    else if (/^#else/.test(s)) stack[stack.length - 1] = !stack[stack.length - 1];
    else if (/^#endif/.test(s)) stack.pop();
    else if (/^#(if|elif)\b/.test(s)) check(false, `${name}: unsupported directive "${s}"`);
    else if ((m = s.match(/^#define\s+(\w+)/))) {
      if (active) local.add(m[1]);
    } else if (active) out.push(line.replace(/\/\/.*$/, ''));
  }
  check(stack.length === 0, `${name}: #if blocks balance`);
  return out.join('\n');
}

function balanced(code: string, open: string, close: string): boolean {
  let depth = 0;
  for (const ch of code) {
    if (ch === open) depth++;
    else if (ch === close && --depth < 0) return false;
  }
  return depth === 0;
}

const RESERVED = new Set(
  (
    'attribute varying active asm class union enum typedef template this goto inline noinline volatile public static ' +
    'extern external interface long short double half fixed unsigned superp input output filter sizeof cast namespace ' +
    'using sample patch common partition resource smooth flat centroid layout invariant precision lowp mediump highp ' +
    'texture mix min max clamp step smoothstep length distance dot cross normalize pow exp sqrt fract floor abs'
  ).split(' '),
);

function declaredNames(code: string): string[] {
  const names: string[] = [];
  const re = /\b(?:float|int|bool|vec[234]|ivec[234]|bvec[234]|mat[234])\s+(\w+)\s*(?=[=;,)(])/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(code))) names.push(m[1]);
  return names;
}

function uniformNames(code: string): Set<string> {
  const names = new Set<string>();
  const re = /\buniform\s+\w+\s+(\w+)\s*;/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(code))) names.add(m[1]);
  return names;
}

const post = createPostMaterials({ aoTaps: 8, fogSteps: 8, debugView: true });

function variants(optional: string[]): string[][] {
  const out: string[][] = [];
  for (let mask = 0; mask < 1 << optional.length; mask++) {
    out.push(optional.filter((_d, i) => (mask >> i) & 1));
  }
  return out;
}

function checkPass(p: PostPass<unknown>, optionalDefines: string[]): void {
  const material = p.material;
  const name = material.name;
  const carried = new Set(Object.keys(p.uniforms as Record<string, unknown>));
  const baseDefines = Object.keys(material.defines as Record<string, unknown>).filter((d) => !optionalDefines.includes(d));
  const seen = new Set<string>();

  check(material.glslVersion === THREE.GLSL3, `${name}: GLSL ES 3.00`);
  check(!/\b(gl_FragColor|texture2D|varying|attribute)\b/.test(material.fragmentShader), `${name}: no GLSL ES 1.00 leftovers`);
  check(/^\s*precision highp float;/.test(material.fragmentShader), `${name}: starts with a float precision`);
  check(/\bout vec4 fragColor;/.test(material.fragmentShader), `${name}: declares its output`);

  const resolved = resolveIncludes(material.fragmentShader, name);
  for (const combo of variants(optionalDefines)) {
    const label = `${name} [${combo.join(', ') || 'no optional defines'}]`;
    const code = preprocess(resolved, new Set([...baseDefines, ...combo]), label);
    check(balanced(code, '{', '}') && balanced(code, '(', ')'), `${label}: braces and parentheses balance`);

    const bad = declaredNames(code).filter((n) => RESERVED.has(n));
    check(bad.length === 0, `${label}: no reserved word or built-in used as a name${bad.length ? ` (${bad.join(', ')})` : ''}`);

    const declared = uniformNames(code);
    const missing = [...declared].filter((u) => !carried.has(u));
    check(missing.length === 0, `${label}: every GLSL uniform is carried by the material${missing.length ? ` (missing ${missing.join(', ')})` : ''}`);
    for (const u of declared) seen.add(u);

    if (/sampler2DShadow\s+\w+\s*;/.test(code.replace(/precision[^;]*;/g, ''))) {
      check(/precision highp sampler2DShadow;/.test(code), `${label}: sampler2DShadow has a precision`);
    }
  }

  const dead = [...carried].filter((u) => !seen.has(u));
  check(dead.length === 0, `${name}: every carried uniform is declared in some variant${dead.length ? ` (unused ${dead.join(', ')})` : ''}`);
}

check(/\bin vec3 position;/.test(post.aux.material.vertexShader), 'vertex shader reads the position attribute');
checkPass(post.aux, ['AO_ON', 'FOG_ON', 'FOG_SHADOW']);
checkPass(post.blur, []);
checkPass(post.prefilter, []);
checkPass(post.down, []);
checkPass(post.upAdd, []);
checkPass(post.upFinal, []);
checkPass(post.output, ['USE_AUX', 'USE_BLOOM', 'DEBUG_VIEW']);
check(post.upAdd.material.blending === THREE.CustomBlending && post.upFinal.material.blending === THREE.NoBlending, 'up passes: one additive, one replacing');

/* ------------------------------------------------------------------ */
/* 3. Maths                                                            */
/* ------------------------------------------------------------------ */

console.log('\n3. maths');

{
  // Dither pattern: sixteen different values per 4x4 tile.
  const seenValues = new Set<number>();
  for (let y = 0; y < 4; y++) {
    for (let x = 0; x < 4; x++) {
      const x0 = x & 1;
      const y0 = y & 1;
      const x1 = (x >> 1) & 1;
      const y1 = (y >> 1) & 1;
      seenValues.add(((x0 ^ y0) * 2 + y0) * 4 + ((x1 ^ y1) * 2 + y1));
    }
  }
  check(seenValues.size === 16, 'bayer16: 16 different values in a 4x4 tile');
}

{
  // Depth buffer value -> view position, as the aux shader does it.
  const camera = new THREE.PerspectiveCamera(58, 16 / 9, 0.25, 420);
  camera.position.set(3, 4, 9);
  camera.lookAt(-2, 1, -6);
  camera.updateMatrixWorld();
  camera.updateProjectionMatrix();
  const e = camera.projectionMatrix.elements;
  const near = camera.near;
  const far = camera.far;
  const invX = 1 / e[0];
  const invY = 1 / e[5];

  let worst = 0;
  const world = new THREE.Vector3();
  const ndc = new THREE.Vector3();
  const view = new THREE.Vector3();
  for (const p of [[-2, 0, -6], [1, 2, 0], [-8, 0.5, -30], [10, 0, -100], [0, 6, 3]]) {
    world.set(p[0], p[1], p[2]);
    view.copy(world).applyMatrix4(camera.matrixWorldInverse);
    ndc.copy(world).project(camera);
    const depth = ndc.z * 0.5 + 0.5;
    const u = ndc.x * 0.5 + 0.5;
    const v = ndc.y * 0.5 + 0.5;
    const z = (near * far) / (far - depth * (far - near));
    const rx = (u * 2 - 1) * invX * z;
    const ry = (v * 2 - 1) * invY * z;
    worst = Math.max(worst, Math.abs(rx - view.x), Math.abs(ry - view.y), Math.abs(-z - view.z));
  }
  check(worst < 1e-3, `depth -> view position matches three.js (worst error ${worst.toExponential(2)} m)`);
}

{
  // Shadow coordinate: inside 0..1 around the focus, linear along a ray, depth grows away from the sun.
  const sun = new THREE.DirectionalLight(0xffffff, 2.6);
  sun.position.set(14, 26, 10);
  const cam = sun.shadow.camera;
  cam.near = 1;
  cam.far = 90;
  cam.left = cam.bottom = -24;
  cam.right = cam.top = 24;
  cam.updateProjectionMatrix();
  sun.updateMatrixWorld();
  sun.target.updateMatrixWorld();
  sun.shadow.updateMatrices(sun);
  const M = sun.shadow.matrix;

  const at = (x: number, y: number, z: number): THREE.Vector4 => new THREE.Vector4(x, y, z, 1).applyMatrix4(M);
  const focus = at(0, 0, 0);
  check(Math.abs(focus.w - 1) < 1e-6, 'shadow matrix is affine (w stays 1): the coordinate is linear along a ray');
  check(Math.abs(focus.x - 0.5) < 1e-3 && Math.abs(focus.y - 0.5) < 1e-3, 'the focus point maps to the middle of the shadow map');
  check(focus.z > 0 && focus.z < 1, `the focus depth is inside 0..1 (${focus.z.toFixed(3)})`);

  const sunDir = new THREE.Vector3(14, 26, 10).normalize();
  const towardSun = at(sunDir.x * 5, sunDir.y * 5, sunDir.z * 5);
  check(towardSun.z < focus.z, 'depth gets smaller toward the sun: LessEqual compare means "lit"');

  const ro = new THREE.Vector3(3, 1.6, 8);
  const rd = new THREE.Vector3(-0.4, -0.1, -0.9).normalize();
  const sc0 = at(ro.x, ro.y, ro.z);
  const scd = new THREE.Vector4(rd.x, rd.y, rd.z, 0).applyMatrix4(M);
  const t = 17.5;
  const direct = at(ro.x + rd.x * t, ro.y + rd.y * t, ro.z + rd.z * t);
  const marched = new THREE.Vector3(sc0.x + scd.x * t, sc0.y + scd.y * t, sc0.z + scd.z * t);
  const err = Math.max(Math.abs(direct.x - marched.x), Math.abs(direct.y - marched.y), Math.abs(direct.z - marched.z));
  check(err < 1e-5, `sc0 + scd * t equals the matrix applied to the point (error ${err.toExponential(2)})`);
}

/* ------------------------------------------------------------------ */
/* 4. Colour: tone mapping, grade, bloom threshold                     */
/* ------------------------------------------------------------------ */

console.log('\n4. colour (for reading, not pass or fail, except where marked)');

type RGB = [number, number, number];

function rrtOdt(v: number): number {
  const a = v * (v + 0.0245786) - 0.000090537;
  const b = v * (0.983729 * v + 0.432951) + 0.238081;
  return a / b;
}

/** three.js ACESFilmicToneMapping, exposure 1. */
function aces(c: RGB): RGB {
  const s = 1 / 0.6;
  const r = c[0] * s;
  const g = c[1] * s;
  const b = c[2] * s;
  const x = rrtOdt(0.59719 * r + 0.35458 * g + 0.04823 * b);
  const y = rrtOdt(0.076 * r + 0.90834 * g + 0.01566 * b);
  const z = rrtOdt(0.0284 * r + 0.13383 * g + 0.83777 * b);
  const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));
  return [
    clamp01(1.60475 * x - 0.53108 * y - 0.07367 * z),
    clamp01(-0.10208 * x + 1.10813 * y - 0.00605 * z),
    clamp01(-0.00327 * x - 0.07276 * y + 1.07602 * z),
  ];
}

const oetf = (v: number): number => (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 0.41666) - 0.055);

function grade(c: RGB, saturation: number, contrast: number): RGB {
  const luma = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  return c.map((v) => {
    const g = Math.min(1, Math.max(0, luma + (v - luma) * saturation));
    return g + (g * g * (3 - 2 * g) - g) * contrast;
  }) as RGB;
}

const hex = (c: RGB): string => '#' + c.map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255).toString(16).padStart(2, '0')).join('');

function hueOf(c: RGB): number {
  const col = new THREE.Color().setRGB(c[0], c[1], c[2], THREE.SRGBColorSpace);
  const hsl = { h: 0, s: 0, l: 0 };
  col.getHSL(hsl, THREE.SRGBColorSpace);
  return hsl.h * 360;
}

const SATURATION = 1.12;
const CONTRAST = 0.12;
for (const [name, value] of [['sambal red', 0xe23d28], ['kunyit yellow', 0xffc21a], ['pandan green', 0x2fa866], ['langit blue', 0x3aa7e0], ['cream', 0xfff4dc]] as [string, number][]) {
  const linear = new THREE.Color(value);
  const srcRgb: RGB = [((value >> 16) & 255) / 255, ((value >> 8) & 255) / 255, (value & 255) / 255];
  // As an unlit surface (scene value = the linear colour), and as a sunlit one at 80 %.
  const toned = aces([linear.r, linear.g, linear.b]).map(oetf) as RGB;
  const graded = grade(toned, SATURATION, CONTRAST);
  const drift = Math.abs(((hueOf(graded) - hueOf(srcRgb) + 540) % 360) - 180);
  console.log(`  ${name.padEnd(14)} ${hex(srcRgb)}  low (ACES only) ${hex(toned)}  high (ACES + grade) ${hex(graded)}  hue drift ${drift.toFixed(1)} deg`);
  if (name !== 'cream') check(drift < 12, `${name}: the grade keeps the hue within 12 degrees of the palette colour`);
}

function bloomKeep(c: RGB, threshold: number, knee: number): number {
  const br = Math.max(c[0], c[1], c[2]);
  let soft = Math.min(Math.max(br - threshold + knee, 0), 2 * knee);
  soft = (soft * soft) / (4 * knee + 1e-4);
  return Math.max(soft, br - threshold) / Math.max(br, 1e-4);
}

{
  const threshold = 1.5;
  const knee = 0.25;
  const red = new THREE.Color(0xe23d28);
  const yellow = new THREE.Color(0xffc21a);
  check(bloomKeep([1, 1, 1], threshold, knee) === 0, 'sunlit white (1.0) does not bloom');
  check(bloomKeep([1.2, 1.2, 1.2], threshold, knee) === 0, 'bright white (1.2) does not bloom');
  check(bloomKeep([red.r * 4, red.g * 4, red.b * 4], threshold, knee) > 0.4, 'a red lamp at EMISSIVE_GLOW blooms');
  check(bloomKeep([yellow.r * 4, yellow.g * 4, yellow.b * 4], threshold, knee) > 0.4, 'a yellow lamp at EMISSIVE_GLOW blooms');
  check(bloomKeep([red.r, red.g, red.b], threshold, knee) === 0, 'a red surface lit from inside (intensity 1) does not bloom');
}

post.dispose();

console.log(failures === 0 ? '\nAll checks passed.' : `\n${failures} check(s) FAILED.`);
process.exit(failures === 0 ? 0 : 1);
