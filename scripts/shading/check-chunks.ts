/**
 * Throwaway check for the Shading department. No GL context, no browser.
 *   npx tsx scripts/shading/check-chunks.ts
 *
 * What it proves:
 *   1. every `#include <...>` token the surface patch replaces exists in the r188 physical
 *      shader (a missing token would make String.replace do nothing, silently)
 *   2. every three.js name the injected GLSL relies on exists in the resolved r188 source
 *   3. every include used by our own ShaderMaterials (sky, environment, water) exists
 *   4. a static lint of our GLSL: balanced brackets and #if blocks, no integer literals where
 *      GLSL ES 3.00 wants floats, no reserved words as names, every kb* name declared before
 *      use, uniforms declared in GLSL match the uniforms set from TypeScript, varyings match
 *      between vertex and fragment
 *   5. the module imports and builds every material, sky and water without a renderer, and
 *      the quality switch flips the defines of materials already handed out
 *
 * What it cannot prove: that a GPU compiles and links the shaders. There is no GLSL compiler
 * on this machine outside a browser.
 */
import * as THREE from 'three';
import type { Atmosphere, SkyPreset, Surface } from '../../src/core/contracts';
import {
  createEnvironment,
  createSkyDome,
  createSurfaceMaterial,
  createWater,
  setShadingQuality,
  tickShading,
} from '../../src/shading/index';
import { ENV_SHADERS, SKY_SHADERS, environmentGain, environmentUpLevel } from '../../src/shading/sky';
import { TUNE } from '../../src/shading/state';
import { SURFACE_PATCHES, SURFACE_REQUIRES, patchSurfaceShader } from '../../src/shading/surface';
import { WATER_SHADERS } from '../../src/shading/water';

let failures = 0;
function check(ok: boolean, what: string): void {
  if (!ok) failures++;
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`);
}

const chunks = THREE.ShaderChunk as unknown as Record<string, string>;
const INCLUDE = /^[ \t]*#include +<([\w\d./]+)>/gm;

/** Expand #include the way WebGLProgram does. Records names that do not exist. */
function resolve(src: string, missing: string[]): string {
  return src.replace(INCLUDE, (_m, name: string) => {
    const body = chunks[name];
    if (body === undefined) {
      missing.push(name);
      return '';
    }
    return resolve(body, missing);
  });
}

function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
}

function balanced(src: string, open: string, close: string): boolean {
  let depth = 0;
  for (const ch of src) {
    if (ch === open) depth++;
    else if (ch === close) {
      depth--;
      if (depth < 0) return false;
    }
  }
  return depth === 0;
}

function preprocessorBalanced(src: string): boolean {
  let depth = 0;
  for (const line of src.split('\n')) {
    const t = line.trim();
    if (/^#\s*(if|ifdef|ifndef)\b/.test(t)) depth++;
    else if (/^#\s*endif\b/.test(t)) {
      depth--;
      if (depth < 0) return false;
    }
  }
  return depth === 0;
}

const RESERVED = new Set(
  (
    'patch sample smooth flat common partition active filter input output half fixed cast namespace using ' +
    'resource superp inline noinline public static extern external interface long short double unsigned goto ' +
    'template this union enum typedef class asm volatile sizeof hvec2 hvec3 hvec4 dvec2 dvec3 dvec4 fvec2 fvec3 ' +
    'fvec4 subroutine coherent restrict readonly writeonly precise texture attribute varying centroid'
  ).split(' '),
);
const TYPES = 'float|int|bool|vec2|vec3|vec4|mat3|mat4|sampler2D';

/** Lint of GLSL we wrote ourselves (`own`), in the context of the whole stage source (`full`). */
function lint(label: string, own: string, full: string): void {
  const code = stripComments(own);
  check(balanced(code, '(', ')'), `${label}: parentheses balance`);
  check(balanced(code, '{', '}'), `${label}: braces balance`);
  check(balanced(code, '[', ']'), `${label}: square brackets balance`);
  check(preprocessorBalanced(code), `${label}: #if / #endif balance`);

  const ints: string[] = [];
  for (const line of code.split('\n')) {
    if (line.trim().startsWith('#')) continue;
    const found = line.match(/(?<![\w.])\d+(?![\w.])/g);
    if (found) ints.push(line.trim());
  }
  check(ints.length === 0, `${label}: no integer literals in float maths${ints.length ? ' -> ' + ints.join(' | ') : ''}`);

  const bad: string[] = [];
  const declared = new RegExp(`\\b(?:${TYPES})\\s+(\\w+)`, 'g');
  for (const m of code.matchAll(declared)) if (RESERVED.has(m[1])) bad.push(m[1]);
  check(bad.length === 0, `${label}: no reserved word used as a name${bad.length ? ' -> ' + bad.join(', ') : ''}`);

  // Every name of ours is declared, and declared before its first use, in the full stage.
  const whole = stripComments(full);
  const undeclared: string[] = [];
  const names = new Set(Array.from(code.matchAll(/\b(?:kb|uKb|vKb)\w*/g), (m) => m[0]));
  for (const name of names) {
    const decl = whole.search(new RegExp(`\\b(?:${TYPES})\\s+${name}\\b`));
    const use = whole.search(new RegExp(`\\b${name}\\b`));
    if (decl < 0 || decl > use + 12) undeclared.push(name);
  }
  check(undeclared.length === 0, `${label}: every kb name is declared before use${undeclared.length ? ' -> ' + undeclared.join(', ') : ''}`);
}

function uniformNames(src: string): string[] {
  return Array.from(stripComments(src).matchAll(/\buniform\s+\w+\s+(uKb\w+)\s*;/g), (m) => m[1]);
}

function varyings(src: string): string[] {
  return Array.from(stripComments(src).matchAll(/\bvarying\s+(\w+\s+vKb\w+)\s*;/g), (m) => m[1].replace(/\s+/g, ' ')).sort();
}

function atmosphere(preset: SkyPreset): Atmosphere {
  // The numbers of SKY in src/core/gfx.ts (not imported: gfx pulls in the whole look).
  const table = {
    day: { top: 0x8fd3f4, fog: 0xbfe6f5, sun: 0xfff2d6, sunI: 2.6, at: [14, 26, 10] },
    evening: { top: 0xf7a65a, fog: 0xf3b98a, sun: 0xffb36b, sunI: 2.2, at: [20, 17, 10] },
    night: { top: 0x1c2148, fog: 0x232a55, sun: 0xaabdff, sunI: 1.1, at: [-10, 24, 12] },
  }[preset];
  return {
    preset,
    skyTop: table.top,
    haze: table.fog,
    fogNear: 60,
    fogFar: 170,
    sunDir: new THREE.Vector3(table.at[0], table.at[1], table.at[2]).normalize(),
    sunColor: table.sun,
    sunIntensity: table.sunI,
    sun: null,
  };
}

/* ------------------------------------------------------------------ */
console.log(`three.js r${THREE.REVISION}`);
check(THREE.REVISION === '188', 'three.js is r188');

console.log('\n1. Surface patch tokens against ShaderLib.physical (the shader of MeshStandardMaterial)');
const lib = THREE.ShaderLib.physical;
for (const p of SURFACE_PATCHES) {
  const src = p.stage === 'vertex' ? lib.vertexShader : lib.fragmentShader;
  const count = src.split(p.token).length - 1;
  check(count === 1, `${p.stage}: ${p.token} occurs exactly once (found ${count})`);
  const name = /<(.+)>/.exec(p.token)?.[1] ?? '';
  check(chunks[name] !== undefined, `${p.stage}: ShaderChunk.${name} exists`);
}

console.log('\n2. Names the injected GLSL relies on, in the resolved r188 source');
const patched = patchSurfaceShader(lib.vertexShader, lib.fragmentShader);
const missing: string[] = [];
const fullVertex = resolve(patched.vertexShader, missing);
const fullFragment = resolve(patched.fragmentShader, missing);
check(missing.length === 0, `every include of the patched shader resolves${missing.length ? ' -> ' + missing.join(', ') : ''}`);
for (const r of SURFACE_REQUIRES) {
  const src = r.stage === 'vertex' ? fullVertex : fullFragment;
  check(src.includes(r.name), `${r.stage}: "${r.name}"`);
}
check(patched.vertexShader !== lib.vertexShader && patched.fragmentShader !== lib.fragmentShader, 'the patch changes both stages');
{
  // Order inside main(): normal made -> our detail -> lighting reads it -> our AO.
  const at = (needle: string): number => fullFragment.indexOf(needle);
  const order = [
    at('vec3 nonPerturbedNormal = normal;'),
    at('float kbAo = 1.0;'),
    at('material.diffuseColor = diffuseColor.rgb;'),
    at('vec3 geometryNormal = normal;'),
    at('float kbSpecOcc'),
    at('vec3 totalDiffuse'),
  ];
  check(
    order.every((v, i) => v >= 0 && (i === 0 || v > order[i - 1])),
    `fragment order: normal, detail, material setup, lights, occlusion, sum (${order.join(' < ')})`,
  );
  const vOrder = [fullVertex.indexOf('vec3 transformed = vec3( position );'), fullVertex.indexOf('vec4 kbWorldPos'), fullVertex.indexOf('mat4 batchingMatrix')];
  check(vOrder[0] >= 0 && vOrder[1] > vOrder[0], 'vertex order: transformed is declared before our world position');
  check(vOrder[2] >= 0 && vOrder[2] < vOrder[1], 'vertex order: batchingMatrix is declared before our world position');
}

console.log('\n3. Includes of our own ShaderMaterials');
const own: { name: string; vertex: string; fragment: string }[] = [
  { name: 'sky', ...SKY_SHADERS },
  { name: 'environment', ...ENV_SHADERS },
  { name: 'water', ...WATER_SHADERS },
];
const resolved = new Map<string, { vertex: string; fragment: string }>();
for (const s of own) {
  const miss: string[] = [];
  resolved.set(s.name, { vertex: resolve(s.vertex, miss), fragment: resolve(s.fragment, miss) });
  check(miss.length === 0, `${s.name}: every include exists${miss.length ? ' -> ' + miss.join(', ') : ''}`);
  const end = s.fragment.lastIndexOf('#include <tonemapping_fragment>');
  check(end > 0 && s.fragment.indexOf('#include <colorspace_fragment>') > end, `${s.name}: ends with tonemapping_fragment then colorspace_fragment`);
  check(JSON.stringify(varyings(s.vertex)) === JSON.stringify(varyings(s.fragment)), `${s.name}: varyings match (${varyings(s.vertex).join(', ')})`);
}
{
  // The water borrows the chunk sequence of three.js' ShadowMaterial: same includes, same order.
  const seq = (src: string): string[] => Array.from(src.matchAll(INCLUDE), (m) => m[1]);
  const shadow = THREE.ShaderLib.shadow;
  check(JSON.stringify(seq(WATER_SHADERS.vertex)) === JSON.stringify(seq(shadow.vertexShader)), 'water vertex: include sequence equals ShaderLib.shadow');
  const mine = seq(WATER_SHADERS.fragment);
  const theirs = seq(shadow.fragmentShader).filter((n) => n !== 'premultiplied_alpha_fragment');
  check(JSON.stringify(mine) === JSON.stringify(theirs), 'water fragment: include sequence equals ShaderLib.shadow (minus premultiplied alpha)');
  const w = resolved.get('water');
  check(!!w && w.fragment.includes('float getShadowMask()'), 'water fragment: getShadowMask() exists');
  check(!!w && w.fragment.includes('varying float vFogDepth'), 'water fragment: fog varying exists');
  check(!!w && w.vertex.includes('vec3 transformed = vec3( position );'), 'water vertex: transformed exists');
}

console.log('\n4. Static lint of our GLSL');
lint('surface vertex', SURFACE_PATCHES.filter((p) => p.stage === 'vertex').map((p) => p.replacement).join('\n'), fullVertex);
lint('surface fragment', SURFACE_PATCHES.filter((p) => p.stage === 'fragment').map((p) => p.replacement).join('\n'), fullFragment);
for (const s of own) {
  const r = resolved.get(s.name);
  if (!r) continue;
  lint(`${s.name} vertex`, s.vertex, r.vertex);
  lint(`${s.name} fragment`, s.fragment, r.fragment);
}

console.log('\n5. Building everything without a renderer');
const surfaces: (Surface | undefined)[] = [
  undefined, 'plain', 'asphalt', 'concrete', 'paving', 'plaster', 'brick', 'tile', 'wood', 'metal', 'zinc', 'paint',
  'rubber', 'grass', 'soil', 'sand', 'foliage', 'bark', 'fabric', 'plastic', 'glass',
];
const t0 = performance.now();
const made: THREE.Material[] = [];
for (const surface of surfaces) made.push(createSurfaceMaterial(0x808080, { surface }));
console.log(`  (all surfaces and their tiles built in ${(performance.now() - t0).toFixed(0)} ms)`);
check(made.every((m) => (m as THREE.MeshStandardMaterial).isMeshStandardMaterial === true), 'every lit surface is a MeshStandardMaterial');
check((made[0] as THREE.MeshStandardMaterial).flatShading === true, 'faceted by default');
check((createSurfaceMaterial(1, { flat: false }) as THREE.MeshStandardMaterial).flatShading === false, 'flat: false is smooth');
const plain = made[1] as THREE.MeshStandardMaterial;
check(plain.defines?.KB_DETAIL === undefined, "'plain' has no detail");
const brick = made[6] as THREE.MeshStandardMaterial;
check(brick.defines?.KB_DETAIL !== undefined, 'a surface has detail on high quality');
check(brick.customProgramCacheKey() === (made[2] as THREE.MeshStandardMaterial).customProgramCacheKey(), 'all surfaces share one program cache key');
check(plain.customProgramCacheKey() !== brick.customProgramCacheKey(), "'plain' (unpatched) has a different program cache key");
{
  const fake = { uniforms: {} as Record<string, THREE.IUniform>, vertexShader: lib.vertexShader, fragmentShader: lib.fragmentShader };
  brick.onBeforeCompile(fake as unknown as THREE.WebGLProgramParametersWithUniforms, null as unknown as THREE.WebGLRenderer);
  const glsl = uniformNames(fake.fragmentShader).sort();
  const js = Object.keys(fake.uniforms).sort();
  check(JSON.stringify(glsl) === JSON.stringify(js), `surface: GLSL uniforms equal the uniforms set in onBeforeCompile (${js.join(', ')})`);
  const tex = fake.uniforms.uKbDetail.value as THREE.DataTexture;
  check(tex.isDataTexture === true && tex.image.width === 256 && tex.generateMipmaps === true, 'brick detail tile: 256 px data texture with mipmaps');
  check(tex.wrapS === THREE.RepeatWrapping && tex.colorSpace === THREE.NoColorSpace, 'detail tile repeats and is linear data');
}
const unlit = createSurfaceMaterial(0x336699, { unlit: true, transparent: true, opacity: 0.5, doubleSide: true });
check((unlit as THREE.MeshBasicMaterial).isMeshBasicMaterial === true && unlit.depthWrite === false && unlit.side === THREE.DoubleSide, 'unlit stays MeshBasicMaterial; transparent turns depthWrite off');
const glow = createSurfaceMaterial(0x202020, { emissive: 0xffaa00, emissiveIntensity: 4 }) as THREE.MeshStandardMaterial;
check(glow.emissiveIntensity === 4 && glow.emissive.getHex() === 0xffaa00, 'emissive and emissiveIntensity are honoured');
const over = createSurfaceMaterial(0x808080, { surface: 'metal', roughness: 0.11, metalness: 0.22 }) as THREE.MeshStandardMaterial;
check(over.roughness === 0.11 && over.metalness === 0.22, 'roughness and metalness overrides win');

setShadingQuality('low');
check(brick.defines?.KB_DETAIL === undefined, 'low quality removes the detail from a material already handed out');
const lateLow = createSurfaceMaterial(0x123456, { surface: 'wood' }) as THREE.MeshStandardMaterial;
check(lateLow.defines?.KB_DETAIL === undefined, 'a material created on low has no detail');
setShadingQuality('high');
check(brick.defines?.KB_DETAIL !== undefined && lateLow.defines?.KB_DETAIL !== undefined, 'high quality brings it back, also for the one created on low');

for (const preset of ['day', 'evening', 'night'] as SkyPreset[]) {
  const a = atmosphere(preset);
  const dome = createSkyDome(a) as THREE.Mesh;
  const again = createSkyDome(a) as THREE.Mesh;
  const material = dome.material as THREE.ShaderMaterial;
  check(dome.geometry === again.geometry && dome.material === again.material, `${preset} sky: geometry and material are cached`);
  check(dome.frustumCulled === false && material.depthWrite === false && material.fog === false, `${preset} sky: never culled, no depth write, no fog`);
  const glsl = Array.from(new Set([...uniformNames(SKY_SHADERS.vertex), ...uniformNames(SKY_SHADERS.fragment)])).sort();
  check(JSON.stringify(glsl) === JSON.stringify(Object.keys(material.uniforms).sort()), `${preset} sky: GLSL uniforms equal the material's uniforms`);
  check(createEnvironment(a) === null, `${preset} environment: null without a renderer`);
  const raw = environmentUpLevel(a);
  console.log(
    `       environment ${preset}: raw level ${raw.toFixed(3)}, gain ${environmentGain(a).toFixed(3)}, normalised to ${TUNE.envLevel[preset]}`,
  );
}

for (const shape of ['rect', 'disc'] as const) {
  const rig = createWater({ width: 6, depth: 4, shape, flowX: 0.2 });
  const mesh = rig.root.children[0] as THREE.Mesh;
  const material = mesh.material as THREE.ShaderMaterial;
  const glsl = Array.from(new Set([...uniformNames(WATER_SHADERS.vertex), ...uniformNames(WATER_SHADERS.fragment)])).sort();
  const js = Object.keys(material.uniforms).filter((k) => k.startsWith('uKb')).sort();
  check(JSON.stringify(glsl) === JSON.stringify(js), `${shape} water: GLSL uniforms equal the material's uniforms`);
  check(material.uniforms.ambientLightColor !== undefined && material.uniforms.fogColor !== undefined, `${shape} water: light and fog uniforms present`);
  check((material.defines.KB_WATER_DISC !== undefined) === (shape === 'disc'), `${shape} water: shape define`);
  check(material.defines.KB_WATER_PLANAR === undefined, `${shape} water: no planar reflection without a renderer`);
  check(material.transparent === false && material.depthWrite === true, `${shape} water: opaque, writes depth`);
  const scene = new THREE.Scene();
  scene.add(rig.root);
  for (let i = 0; i < 5; i++) {
    tickShading(0.016);
    rig.update(0.016);
  }
  rig.dispose();
  rig.dispose();
  check(scene.children.length === 0, `${shape} water: dispose removes the rig (and may be called twice)`);
}

console.log(failures === 0 ? '\nALL CHECKS PASSED' : `\n${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
