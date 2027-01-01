/**
 * KAKI BOLA — Rendering department: the materials of the post-processing passes.
 *
 * Kept apart from the pipeline so a script can build them without a WebGL context and
 * check every uniform against the GLSL (scripts/render/check.ts).
 */
import * as THREE from 'three';
import {
  AUX_FRAG,
  BLOOM_DOWN_FRAG,
  BLOOM_PREFILTER_FRAG,
  BLOOM_UP_FRAG,
  BLUR_FRAG,
  FULLSCREEN_VERT,
  OUTPUT_FRAG,
} from './shaders';

type U<T> = { value: T };
type Tex = THREE.Texture | null;

export type AuxUniforms = {
  tDepth: U<Tex>;
  uDepthTexel: U<THREE.Vector2>;
  /** near, far, 1 / P[0][0], 1 / P[1][1] */
  uCamera: U<THREE.Vector4>;
  uSkyDist: U<number>;
  /** radius (m), intensity, max distance (m), max radius (uv.y) */
  uAo: U<THREE.Vector4>;
  uCamWorld: U<THREE.Matrix4>;
  uSunDir: U<THREE.Vector3>;
  /** density at y = 0, 1 / falloff height, max distance, anisotropy */
  uFog: U<THREE.Vector4>;
  tShadow: U<Tex>;
  uShadowMatrix: U<THREE.Matrix4>;
  uShadowBias: U<number>;
};

export type BlurUniforms = {
  tAux: U<Tex>;
  uDepthTol: U<number>;
};

export type PrefilterUniforms = {
  tScene: U<Tex>;
  uTexel: U<THREE.Vector2>;
  /** threshold, knee, clamp */
  uBloom: U<THREE.Vector3>;
};

export type DownUniforms = {
  tSrc: U<Tex>;
  uTexel: U<THREE.Vector2>;
};

export type UpUniforms = {
  tSrc: U<Tex>;
  uTexel: U<THREE.Vector2>;
  uScale: U<number>;
};

export type OutputUniforms = {
  tScene: U<Tex>;
  tDepth: U<Tex>;
  tAux: U<Tex>;
  tBloom: U<Tex>;
  uCamera: U<THREE.Vector4>;
  uSkyDist: U<number>;
  uDepthTol: U<number>;
  uAoAmount: U<number>;
  /** rgb: haze colour (linear), a: amount */
  uHaze: U<THREE.Vector4>;
  uShaftColor: U<THREE.Color>;
  uBloomStrength: U<number>;
  /** saturation, contrast, amount */
  uGrade: U<THREE.Vector3>;
  /** Declared by three.js's tone mapping chunk. */
  toneMappingExposure: U<number>;
  /** 0 final, 1 ao, 2 fog, 3 bloom, 4 depth. Only read when DEBUG_VIEW is defined. */
  uDebug: U<number>;
};

export interface PostPass<T> {
  material: THREE.RawShaderMaterial;
  uniforms: T;
}

export interface PostMaterials {
  aux: PostPass<AuxUniforms>;
  blur: PostPass<BlurUniforms>;
  prefilter: PostPass<PrefilterUniforms>;
  down: PostPass<DownUniforms>;
  /** Adds its result onto the target (the wider glow is summed into the tighter one). */
  upAdd: PostPass<UpUniforms>;
  /** Replaces the target. */
  upFinal: PostPass<UpUniforms>;
  output: PostPass<OutputUniforms>;
  dispose(): void;
}

export interface PostMaterialOptions {
  aoTaps: number;
  fogSteps: number;
  /** Compile the debug views into the output pass. */
  debugView: boolean;
}

function pass<T extends Record<string, THREE.IUniform>>(
  name: string,
  fragmentShader: string,
  uniforms: T,
  defines: Record<string, string | number> = {},
): PostPass<T> {
  const material = new THREE.RawShaderMaterial({
    name,
    glslVersion: THREE.GLSL3,
    vertexShader: FULLSCREEN_VERT,
    fragmentShader,
    uniforms,
    defines,
    depthTest: false,
    depthWrite: false,
    blending: THREE.NoBlending,
    toneMapped: false,
  });
  return { material, uniforms };
}

export function createPostMaterials(opts: PostMaterialOptions): PostMaterials {
  const aux = pass<AuxUniforms>(
    'KbAux',
    AUX_FRAG,
    {
      tDepth: { value: null },
      uDepthTexel: { value: new THREE.Vector2(1, 1) },
      uCamera: { value: new THREE.Vector4(0.5, 400, 1, 1) },
      uSkyDist: { value: 300 },
      uAo: { value: new THREE.Vector4(0.6, 1, 40, 0.08) },
      uCamWorld: { value: new THREE.Matrix4() },
      uSunDir: { value: new THREE.Vector3(0, 1, 0) },
      uFog: { value: new THREE.Vector4(0, 1, 1, 0) },
      tShadow: { value: null },
      uShadowMatrix: { value: new THREE.Matrix4() },
      uShadowBias: { value: 0 },
    },
    { AO_TAPS: opts.aoTaps, FOG_STEPS: opts.fogSteps },
  );

  const blur = pass<BlurUniforms>('KbAuxBlur', BLUR_FRAG, {
    tAux: { value: null },
    uDepthTol: { value: 0.08 },
  });

  const prefilter = pass<PrefilterUniforms>('KbBloomPrefilter', BLOOM_PREFILTER_FRAG, {
    tScene: { value: null },
    uTexel: { value: new THREE.Vector2(1, 1) },
    uBloom: { value: new THREE.Vector3(1.5, 0.25, 16) },
  });

  const down = pass<DownUniforms>('KbBloomDown', BLOOM_DOWN_FRAG, {
    tSrc: { value: null },
    uTexel: { value: new THREE.Vector2(1, 1) },
  });

  const upUniforms = (): UpUniforms => ({
    tSrc: { value: null },
    uTexel: { value: new THREE.Vector2(1, 1) },
    uScale: { value: 1 },
  });
  const upAdd = pass<UpUniforms>('KbBloomUpAdd', BLOOM_UP_FRAG, upUniforms());
  upAdd.material.blending = THREE.CustomBlending;
  upAdd.material.blendEquation = THREE.AddEquation;
  upAdd.material.blendSrc = THREE.OneFactor;
  upAdd.material.blendDst = THREE.OneFactor;
  const upFinal = pass<UpUniforms>('KbBloomUp', BLOOM_UP_FRAG, upUniforms());

  const output = pass<OutputUniforms>(
    'KbOutput',
    OUTPUT_FRAG,
    {
      tScene: { value: null },
      tDepth: { value: null },
      tAux: { value: null },
      tBloom: { value: null },
      uCamera: { value: new THREE.Vector4(0.5, 400, 1, 1) },
      uSkyDist: { value: 300 },
      uDepthTol: { value: 0.08 },
      uAoAmount: { value: 0 },
      uHaze: { value: new THREE.Vector4(0, 0, 0, 0) },
      uShaftColor: { value: new THREE.Color(0, 0, 0) },
      uBloomStrength: { value: 0 },
      uGrade: { value: new THREE.Vector3(1, 0, 0) },
      toneMappingExposure: { value: 1 },
      uDebug: { value: 0 },
    },
    opts.debugView ? { DEBUG_VIEW: '' } : {},
  );

  const all = [aux, blur, prefilter, down, upAdd, upFinal, output];

  return {
    aux,
    blur,
    prefilter,
    down,
    upAdd,
    upFinal,
    output,
    dispose() {
      for (const p of all) {
        const u = p.uniforms as Record<string, THREE.IUniform>;
        // Let go of other people's textures (scene targets, the sun's shadow map).
        for (const key in u) if (u[key].value && (u[key].value as THREE.Texture).isTexture) u[key].value = null;
        p.material.dispose();
      }
    },
  };
}
