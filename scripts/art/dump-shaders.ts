/**
 * Throwaway: runs the real WebGLRenderer against a stub GL context and writes the final text
 * of every shader it would compile for the Art department's rigs (three's prefix, defines,
 * unrolled loops and all). scripts/art/compile-shaders.py then compiles and links them.
 *
 * Usage: npx tsx scripts/art/dump-shaders.ts <outDir>
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import * as THREE from 'three';
import type { GameContext } from '../../src/core/contracts';
import { addLights } from '../../src/core/gfx';
import { createArt } from '../../src/art/index';

const out = process.argv[2] ?? '.';
mkdirSync(out, { recursive: true });

interface Sh { type: number; src: string }
const programs = new Map<object, Sh[]>();
const VERTEX = 0x8b31;
const special: Record<string, (...a: never[]) => unknown> = {
  getContextAttributes: () => ({ alpha: false, depth: true, stencil: false, antialias: true }),
  getShaderPrecisionFormat: () => ({ rangeMin: 127, rangeMax: 127, precision: 23 }),
  getExtension: () => ({}),
  getSupportedExtensions: () => ['EXT_color_buffer_float'],
  getParameter: (p: number) => {
    if (p === 0x1f02) return 'WebGL 2.0 (stub)';
    if (p === 0x8b8c) return 'WebGL GLSL ES 3.00 (stub)';
    if (p === 0x0c10 || p === 0x0ba2) return [0, 0, 64, 64];
    return 4096;
  },
  createShader: (type: number): Sh => ({ type, src: '' }),
  shaderSource: (s: Sh, src: string) => { s.src = src; },
  createProgram: () => { const p = {}; programs.set(p, []); return p; },
  attachShader: (p: object, s: Sh) => { programs.get(p)?.push(s); },
  getShaderParameter: () => true,
  getProgramParameter: (_p: object, q: number) => (q === 0x8b86 || q === 0x8b89 ? 0 : true),
  getProgramInfoLog: () => '',
  getShaderInfoLog: () => '',
  checkFramebufferStatus: () => 0x8cd5,
  isContextLost: () => false,
  getError: () => 0,
} as never;
const constants = new Map<string, number>();
const gl = new Proxy({}, {
  get(_t, key: string) {
    if (key in special) return special[key];
    if (/^[A-Z][A-Z0-9_]+$/.test(key)) {
      const known: Record<string, number> = {
        VERTEX_SHADER: VERTEX, FRAGMENT_SHADER: 0x8b30, ACTIVE_UNIFORMS: 0x8b86, ACTIVE_ATTRIBUTES: 0x8b89,
        LINK_STATUS: 0x8b82, VERSION: 0x1f02, SHADING_LANGUAGE_VERSION: 0x8b8c, SCISSOR_BOX: 0x0c10, VIEWPORT: 0x0ba2,
        FRAMEBUFFER_COMPLETE: 0x8cd5, NO_ERROR: 0,
      };
      if (key in known) return known[key];
      if (!constants.has(key)) constants.set(key, 0x100000 + constants.size);
      return constants.get(key);
    }
    return key.startsWith('create') ? () => ({}) : () => undefined;
  },
}) as unknown as WebGL2RenderingContext;
const canvas = { width: 64, height: 64, style: {}, addEventListener() {}, removeEventListener() {}, getContext: () => gl } as unknown as HTMLCanvasElement;

const renderer = new THREE.WebGLRenderer({ canvas, context: gl });
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.shadowMap.type = THREE.PCFShadowMap;

const seen = new Set<string>();
let n = 0;
for (const quality of ['low', 'high'] as const) {
  renderer.shadowMap.enabled = quality === 'high';
  const art = createArt({ engine: { quality } } as unknown as GameContext);
  const scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0xffffff, 20, 90);
  addLights(scene);
  // A second light without a shadow (the showcase has one) and a point light (lamps).
  for (const extra of [false, true]) {
    if (extra) scene.add(new THREE.DirectionalLight(0xffffff, 1), new THREE.PointLight(0xffffff, 1));
    const rig = art.createCharacter({ skinTone: 0xdba670, hairStyle: 'short', hairColor: 0x1c1c22, kitColor: 0xe23d28, shortsColor: 0x22222c });
    rig.setRing(0xffc21a);
    rig.update(0.016);
    const ball = art.createBall();
    const marker = art.createMarker('quest');
    const pickup = art.createPickup('item');
    pickup.update(0.016);
    for (const r of [rig, ball, marker, pickup]) scene.add(r.root);
    scene.traverse((o) => {
      o.frustumCulled = false;
      const m = (o as THREE.Mesh).material as THREE.Material | undefined;
      if (m) m.needsUpdate = true;
    });
    const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 100);
    camera.position.set(0, 1, 5);
    for (const target of quality === 'high' ? [new THREE.WebGLRenderTarget(64, 64, { type: THREE.HalfFloatType })] : [null]) {
      renderer.setRenderTarget(target);
      renderer.render(scene, camera);
    }
    for (const r of [rig, ball, marker, pickup]) r.dispose();
  }
}
for (const shaders of programs.values()) {
  const v = shaders.find((s) => s.type === VERTEX)?.src ?? '';
  const f = shaders.find((s) => s.type !== VERTEX)?.src ?? '';
  if (!v || seen.has(v + f)) continue;
  seen.add(v + f);
  const kind = f.includes('uKbBands') ? 'cel' : f.includes('uKbInk') ? 'outline' : 'other';
  const name = `${String(n++).padStart(2, '0')}_${kind}${f.includes('#define USE_SHADOWMAP') ? '_shadow' : ''}${v.includes('#define USE_SKINNING') ? '_skinned' : ''}`;
  writeFileSync(`${out}/${name}.vert`, v);
  writeFileSync(`${out}/${name}.frag`, f);
  console.log(name, v.length, f.length);
}
