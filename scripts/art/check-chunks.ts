/**
 * Throwaway: checks the shader patches of src/art/cel.ts against the three.js that is
 * installed. A chunk that was renamed or removed makes String.replace do nothing, silently,
 * so every token is asserted here.
 *
 * Usage: npx tsx scripts/art/check-chunks.ts [outDir]
 * With outDir, the fully resolved shaders are written there for reading.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import * as THREE from 'three';
import { CHUNK_NEEDS, CHUNK_SWAPS, patchCelShader, patchOutlineShader } from '../../src/art/cel';

let failures = 0;
const fail = (msg: string): void => {
  failures++;
  console.error('FAIL', msg);
};
const ok = (msg: string): void => console.log('ok  ', msg);

const count = (text: string, token: string): number => text.split(token).length - 1;

/** The same include resolution as WebGLProgram, minus the version-specific rewrites. */
function resolve(source: string, seen: string[] = []): string {
  return source.replace(/^[ \t]*#include +<([\w\d./]+)>/gm, (_match, name: string) => {
    const chunk = (THREE.ShaderChunk as Record<string, string>)[name];
    if (chunk === undefined) {
      fail(`#include <${name}> does not exist in three r${THREE.REVISION}`);
      return '';
    }
    if (seen.includes(name)) return '';
    return resolve(chunk, [...seen, name]);
  });
}

/** Braces, brackets and preprocessor conditionals must close inside one snippet. */
function balanced(label: string, text: string): void {
  const code = text.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  for (const [open, close] of [['{', '}'], ['(', ')'], ['[', ']']] as const) {
    if (count(code, open) !== count(code, close)) fail(`${label}: unbalanced ${open}${close}`);
  }
  const ifs = (code.match(/^\s*#\s*if/gm) ?? []).length;
  const ends = (code.match(/^\s*#\s*endif/gm) ?? []).length;
  if (ifs !== ends) fail(`${label}: ${ifs} #if but ${ends} #endif`);
}

type Lib = 'toon' | 'basic';
const PATCH: Record<Lib, (s: { vertexShader: string; fragmentShader: string }) => void> = {
  toon: patchCelShader,
  basic: patchOutlineShader,
};
/** Names the swapped-in code uses but does not declare: they must come from three's chunks. */
const USES: Record<Lib, { vertex: string[]; fragment: string[] }> = {
  toon: {
    vertex: ['directionalShadowMatrix', 'vDirectionalShadowCoord', 'vec3 transformed'],
    fragment: [
      'struct IncidentLight',
      'struct ReflectedLight',
      'RE_Direct(',
      'RE_IndirectDiffuse(',
      'ToonMaterial material',
      'material.diffuseColor = diffuseColor.rgb',
      'float pow2(',
      '#define saturate',
      '#define RECIPROCAL_PI',
      'directLight.color *=',
      'reflectedLight.directDiffuse + reflectedLight.indirectDiffuse',
    ],
  },
  basic: {
    vertex: ['vec3 transformed', 'skinVertex'],
    fragment: ['vec4 diffuseColor', 'diffuseColor *= vColor'],
  },
};

const outDir = process.argv[2];
if (outDir) mkdirSync(outDir, { recursive: true });

console.log(`three r${THREE.REVISION}`);
for (const lib of ['toon', 'basic'] as const) {
  const original = { vertexShader: THREE.ShaderLib[lib].vertexShader, fragmentShader: THREE.ShaderLib[lib].fragmentShader };
  for (const stage of ['vertex', 'fragment'] as const) {
    const source = stage === 'vertex' ? original.vertexShader : original.fragmentShader;
    for (const [token, replacement] of CHUNK_SWAPS[lib][stage]) {
      const n = count(source, token);
      if (n !== 1) fail(`${lib} ${stage}: ${token} occurs ${n} times (must be exactly 1)`);
      else ok(`${lib} ${stage}: ${token}`);
      balanced(`${lib} ${stage} replacement of ${token}`, replacement);
    }
    for (const token of CHUNK_NEEDS[lib][stage]) {
      if (count(source, token) < 1) fail(`${lib} ${stage}: ${token} is gone, the patch relies on it`);
      else ok(`${lib} ${stage}: ${token} (relied on)`);
    }
  }

  const patched = { ...original };
  PATCH[lib](patched);
  if (patched.vertexShader === original.vertexShader) fail(`${lib}: vertex shader unchanged by the patch`);
  if (patched.fragmentShader === original.fragmentShader) fail(`${lib}: fragment shader unchanged by the patch`);

  const vertex = resolve(patched.vertexShader);
  const fragment = resolve(patched.fragmentShader);
  if (/#include\s*</.test(vertex) || /#include\s*</.test(fragment)) fail(`${lib}: an #include was left unresolved`);
  for (const name of USES[lib].vertex) {
    if (!vertex.includes(name)) fail(`${lib} vertex: "${name}" is not declared by any chunk any more`);
  }
  for (const name of USES[lib].fragment) {
    if (!fragment.includes(name)) fail(`${lib} fragment: "${name}" is not declared by any chunk any more`);
  }
  // Every uniform the patch declares must be declared once only.
  for (const [stage, text] of [['vertex', vertex], ['fragment', fragment]] as const) {
    const names = [...text.matchAll(/^\s*uniform\s+\w+\s+(uKb\w+)\s*;/gm)].map((m) => m[1]);
    for (const name of new Set(names)) {
      if (names.filter((x) => x === name).length > 1) fail(`${lib} ${stage}: uniform ${name} declared twice`);
    }
    console.log(`     ${lib} ${stage}: ${text.split('\n').length} lines, uniforms ${[...new Set(names)].join(' ') || '-'}`);
  }
  if (outDir) {
    writeFileSync(`${outDir}/${lib}.vert.glsl`, vertex);
    writeFileSync(`${outDir}/${lib}.frag.glsl`, fragment);
  }
}

// Chunk keys three must still have for the materials to end the way the pipeline expects.
for (const key of ['tonemapping_fragment', 'colorspace_fragment', 'opaque_fragment', 'fog_fragment', 'lights_toon_pars_fragment']) {
  if (!(key in THREE.ShaderChunk)) fail(`THREE.ShaderChunk.${key} is gone`);
}
if ('output_fragment' in THREE.ShaderChunk) console.log('     note: output_fragment exists in this release');

if (failures > 0) {
  console.error(`${failures} problem(s)`);
  process.exit(1);
}
console.log('check-chunks: all tokens found, all includes resolve');
