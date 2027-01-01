/**
 * KAKI BOLA — Rendering department: how a frame is drawn.
 *
 * Low quality: one plain forward pass to the screen, tone-mapped by the renderer (ACES
 * Filmic). No render targets exist.
 *
 * High quality:
 *   1. scene            -> linear HDR target (half float, depth texture, MSAA)     full res
 *   2. aux              -> ambient occlusion + volumetric fog march, dithered      half res
 *   3. aux blur         -> 4x4 depth-aware blur that cancels the dither            half res
 *   4. bloom prefilter  -> what is brighter than the threshold                     half res
 *   5. bloom down / up  -> a short mip chain (1/4 .. 1/32) and back up to 1/2      small
 *   6. output           -> AO, fog and bloom applied, ACES Filmic, sRGB, grade     full res
 * Step 6 is the only full-screen pass after the scene itself.
 *
 * If the device cannot render to a half-float target, high quality draws like low (the
 * engine still turns shadows on): same game, no post-processing.
 *
 * The engine (src/core/engine.ts) is the only caller.
 */
import * as THREE from 'three';
import type { Atmosphere, Quality, RenderPipeline } from '../core/contracts';
import { createPostMaterials, type PostMaterials, type PostPass } from './materials';

/* ------------------------------------------------------------------ */
/* Tuning                                                              */
/* ------------------------------------------------------------------ */

/**
 * Every number worth tuning at integration. Values are read every frame, so they can be
 * changed live (in dev: `__kbRender.tuning`). Scene values are linear HDR: a sunlit white
 * surface is about 1, a glowing one (EMISSIVE_GLOW) about 4.
 */
const TUNING = {
  /** Exposure before ACES Filmic, on both quality levels. */
  exposure: 0.92,
  /** MSAA samples of the HDR scene target (0 = off). Changing it rebuilds the targets. */
  msaa: 4,

  /** Brightness (largest channel) where bloom starts. Keep it clearly above sunlit white. */
  bloomThreshold: 1.5,
  /** Softness of the threshold: bloom fades in from threshold - knee. */
  bloomKnee: 0.25,
  /** How much of the glow is added to the frame. */
  bloomStrength: 0.7,
  /** 0..1: weight of each wider blur level against the one before it. Higher = wider halo. */
  bloomRadius: 0.85,

  /** Ambient occlusion reach in metres. */
  aoRadius: 0.9,
  /** Darkening of a fully enclosed corner. 0 turns the pass off. */
  aoIntensity: 3.2,
  /** Occlusion fades out toward this distance (metres) and is skipped beyond it. */
  aoMaxDistance: 45,

  /** Haze density per metre at ground level. 0 turns the fog pass off. */
  fogDensity: 0.0025,
  /** Height in metres over which the haze thins out to 37 %. */
  fogHeight: 6,
  /** The fog is marched this far from the camera at most (metres). */
  fogMaxDistance: 50,
  /** Forward scattering 0..0.8: how much brighter the shafts are when looking toward the sun. */
  fogAnisotropy: 0.35,
  /** How strongly the haze tints what is behind it with the atmosphere's haze colour. */
  hazeStrength: 1,
  /** Brightness of the sun's light shafts. */
  shaftStrength: 1.2,

  /** Anime grade: 1 = unchanged saturation. */
  gradeSaturation: 1.16,
  /** Anime grade: 0 = no contrast curve, 1 = full smoothstep S curve. */
  gradeContrast: 0.36,

  /** Depth difference (per metre of depth) that AO and fog treat as another surface. */
  depthTolerance: 0.08,
  /** A pixel this far away (as a fraction of camera.far) is sky: no AO, no haze. */
  skyDistance: 0.8,
};

/** One switch per effect, read every frame (in dev: `__kbRender.switches`). */
const SWITCHES = {
  ao: true,
  fog: true,
  bloom: true,
  grade: true,
  /** Light shafts read the sun's shadow map. Off: the fog is lit evenly. */
  shaftShadows: true,
  /** Dev builds only. 0 final image, 1 ambient occlusion, 2 fog (r shafts, g haze), 3 bloom, 4 depth. */
  debugView: 0,
};

/** Samples of the ambient occlusion and steps of the fog march. Compiled into the shader. */
const AO_TAPS = 8;
const FOG_STEPS = 8;
/** Largest ambient occlusion radius on screen, as a fraction of the screen height. */
const AO_MAX_SCREEN_RADIUS = 0.08;
/** Scene values above this do not feed the bloom (one runaway highlight must not flood it). */
const BLOOM_CLAMP = 16;
/** Bloom levels, the first at half resolution. */
const BLOOM_MAX_LEVELS = 5;
const BLOOM_MIN_SIZE = 4;

const DEV = typeof import.meta.env !== 'undefined' && import.meta.env.DEV === true;

/* ------------------------------------------------------------------ */
/* Dev hook                                                            */
/* ------------------------------------------------------------------ */

interface RenderStats {
  /** Which path drew the last frame. 'plain-high' = high quality without half-float support. */
  path: 'low' | 'high' | 'plain-high';
  /** Draw calls and triangles of the main scene pass (the post passes are not counted). */
  mainCalls: number;
  mainTriangles: number;
  /** Size of the HDR target in pixels. */
  width: number;
  height: number;
  bloomLevels: number;
  /** What actually ran in the last frame. */
  ao: boolean;
  fog: boolean;
  shaftShadows: boolean;
  bloom: boolean;
}

interface RenderDebug {
  tuning: typeof TUNING;
  switches: typeof SWITCHES;
  stats: RenderStats;
}

/* ------------------------------------------------------------------ */
/* Targets                                                             */
/* ------------------------------------------------------------------ */

interface Targets {
  width: number;
  height: number;
  samples: number;
  /** The scene in linear HDR, with `depth` attached. */
  hdr: THREE.WebGLRenderTarget;
  depth: THREE.DepthTexture;
  /** Half resolution: AO and fog, before and after the blur. */
  auxRaw: THREE.WebGLRenderTarget;
  aux: THREE.WebGLRenderTarget;
  /** Bloom levels. mips[0] is half resolution and ends up holding the finished glow. */
  mips: THREE.WebGLRenderTarget[];
}

function colorTarget(width: number, height: number, filter: THREE.MagnificationTextureFilter): THREE.WebGLRenderTarget {
  const t = new THREE.WebGLRenderTarget(width, height, {
    type: THREE.HalfFloatType,
    format: THREE.RGBAFormat,
    minFilter: filter,
    magFilter: filter,
    generateMipmaps: false,
    depthBuffer: false,
    stencilBuffer: false,
  });
  return t;
}

function createTargets(width: number, height: number, samples: number): Targets {
  const depth = new THREE.DepthTexture(width, height);
  const hdr = new THREE.WebGLRenderTarget(width, height, {
    type: THREE.HalfFloatType,
    format: THREE.RGBAFormat,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    generateMipmaps: false,
    depthBuffer: true,
    stencilBuffer: false,
    depthTexture: depth,
    samples,
  });

  const halfW = Math.max(1, Math.round(width / 2));
  const halfH = Math.max(1, Math.round(height / 2));
  const auxRaw = colorTarget(halfW, halfH, THREE.NearestFilter);
  const aux = colorTarget(halfW, halfH, THREE.NearestFilter);

  const mips: THREE.WebGLRenderTarget[] = [];
  let w = halfW;
  let h = halfH;
  for (let i = 0; i < BLOOM_MAX_LEVELS; i++) {
    if (i > 0 && Math.min(w, h) < BLOOM_MIN_SIZE) break;
    mips.push(colorTarget(w, h, THREE.LinearFilter));
    w = Math.max(1, Math.round(w / 2));
    h = Math.max(1, Math.round(h / 2));
  }

  return { width, height, samples, hdr, depth, auxRaw, aux, mips };
}

function disposeTargets(t: Targets): void {
  t.hdr.dispose();
  t.depth.dispose();
  t.auxRaw.dispose();
  t.aux.dispose();
  for (const m of t.mips) m.dispose();
  t.mips.length = 0;
}

/* ------------------------------------------------------------------ */
/* Pipeline                                                            */
/* ------------------------------------------------------------------ */

function setDefine(material: THREE.RawShaderMaterial, key: string, on: boolean): void {
  const defines = material.defines as Record<string, string | number>;
  if (key in defines === on) return;
  if (on) defines[key] = '';
  else delete defines[key];
  material.needsUpdate = true;
}

export function createRenderPipeline(renderer: THREE.WebGLRenderer, quality: Quality): RenderPipeline {
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = TUNING.exposure;

  /** A half-float colour target needs one of these in WebGL 2. Without: no HDR path. */
  const hdrSupported =
    renderer.extensions.has('EXT_color_buffer_float') || renderer.extensions.has('EXT_color_buffer_half_float');
  /** The depth maths below assumes standard depth; with a reversed buffer AO and fog stay off. */
  const standardDepth = renderer.capabilities.reversedDepthBuffer !== true;

  let current: Quality = quality;
  let bufferW = 1;
  let bufferH = 1;
  let targets: Targets | null = null;
  let post: PostMaterials | null = null;
  let disposed = false;

  /* One triangle that covers the screen, drawn with whichever pass material is current. */
  const triangle = new THREE.BufferGeometry();
  triangle.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));
  const quad = new THREE.Mesh<THREE.BufferGeometry, THREE.Material>(triangle, new THREE.MeshBasicMaterial());
  quad.frustumCulled = false;
  quad.matrixAutoUpdate = false;
  const placeholderMaterial = quad.material;
  const quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

  const tmpColor = new THREE.Color();

  const stats: RenderStats = {
    path: 'low',
    mainCalls: 0,
    mainTriangles: 0,
    width: 0,
    height: 0,
    bloomLevels: 0,
    ao: false,
    fog: false,
    shaftShadows: false,
    bloom: false,
  };

  const debugHost = DEV && typeof window !== 'undefined' ? (window as unknown as { __kbRender?: RenderDebug }) : null;
  if (debugHost) debugHost.__kbRender = { tuning: TUNING, switches: SWITCHES, stats };

  function freeTargets(): void {
    if (!targets) return;
    disposeTargets(targets);
    targets = null;
    // The pass materials must not keep the freed textures alive.
    if (post) {
      post.aux.uniforms.tDepth.value = null;
      post.aux.uniforms.tShadow.value = null;
      post.blur.uniforms.tAux.value = null;
      post.prefilter.uniforms.tScene.value = null;
      post.down.uniforms.tSrc.value = null;
      post.upAdd.uniforms.tSrc.value = null;
      post.upFinal.uniforms.tSrc.value = null;
      post.output.uniforms.tScene.value = null;
      post.output.uniforms.tDepth.value = null;
      post.output.uniforms.tAux.value = null;
      post.output.uniforms.tBloom.value = null;
    }
  }

  function ensureTargets(): Targets {
    const samples = Math.max(0, Math.min(Math.floor(TUNING.msaa), renderer.capabilities.maxSamples));
    if (targets && (targets.width !== bufferW || targets.height !== bufferH || targets.samples !== samples)) {
      freeTargets();
    }
    if (!targets) targets = createTargets(bufferW, bufferH, samples);
    return targets;
  }

  function ensureMaterials(): PostMaterials {
    if (!post) post = createPostMaterials({ aoTaps: AO_TAPS, fogSteps: FOG_STEPS, debugView: DEV });
    return post;
  }

  /** Draw one full-screen pass into `target` (null = the screen). */
  function draw<T>(pass: PostPass<T>, target: THREE.WebGLRenderTarget | null): void {
    quad.material = pass.material;
    renderer.setRenderTarget(target);
    renderer.render(quad, quadCamera);
  }

  function renderPlain(scene: THREE.Scene, camera: THREE.PerspectiveCamera): void {
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = TUNING.exposure;
    renderer.render(scene, camera);
    if (DEV) {
      stats.mainCalls = renderer.info.render.calls;
      stats.mainTriangles = renderer.info.render.triangles;
      stats.ao = stats.fog = stats.shaftShadows = stats.bloom = false;
    }
  }

  function renderHigh(scene: THREE.Scene, camera: THREE.PerspectiveCamera): void {
    const t = ensureTargets();
    const m = ensureMaterials();
    const atmosphere = scene.userData.atmosphere as Atmosphere | undefined;

    const useAo = SWITCHES.ao && standardDepth && TUNING.aoIntensity > 0;
    const useFog = SWITCHES.fog && standardDepth && atmosphere !== undefined && TUNING.fogDensity > 0;
    const useAux = useAo || useFog;
    const useBloom = SWITCHES.bloom && t.mips.length >= 2 && TUNING.bloomStrength > 0;

    // Whoever called us may be drawing into a target of their own: give it back at the end.
    const callerTarget = renderer.getRenderTarget();
    const callerCubeFace = renderer.getActiveCubeFace();
    const callerMipLevel = renderer.getActiveMipmapLevel();
    const callerAutoClear = renderer.autoClear;

    // The renderer only tone-maps what goes to the screen, so this setting does nothing to
    // the HDR pass. It stays set for the low-quality path.
    renderer.toneMappingExposure = TUNING.exposure;

    try {
      // The scene target must start clean. The passes after it overwrite their whole target:
      // clearing first is free and tells a tile-based GPU not to load the old contents.
      renderer.autoClear = true;

      /* 1. The scene, linear HDR. Water may render its reflection from inside this call. */
      renderer.setRenderTarget(t.hdr);
      renderer.render(scene, camera);
      if (DEV) {
        // Shadow draws are included. A nested render (water reflection) resets the counter,
        // so with water on screen this is only what came after the reflection.
        stats.mainCalls = renderer.info.render.calls;
        stats.mainTriangles = renderer.info.render.triangles;
      }

      const projection = camera.projectionMatrix.elements;
      const skyDist = camera.far * TUNING.skyDistance;

      /* 2 + 3. Ambient occlusion and volumetric fog, half resolution. */
      let shadowMap: THREE.Texture | null = null;
      if (useAux) {
        const u = m.aux.uniforms;
        u.tDepth.value = t.depth;
        u.uDepthTexel.value.set(1 / t.width, 1 / t.height);
        u.uCamera.value.set(camera.near, camera.far, 1 / projection[0], 1 / projection[5]);
        u.uSkyDist.value = skyDist;
        u.uAo.value.set(Math.max(TUNING.aoRadius, 0.01), TUNING.aoIntensity, TUNING.aoMaxDistance, AO_MAX_SCREEN_RADIUS);

        if (useFog && atmosphere) {
          u.uCamWorld.value.copy(camera.matrixWorld);
          u.uSunDir.value.copy(atmosphere.sunDir);
          u.uFog.value.set(
            TUNING.fogDensity,
            1 / Math.max(TUNING.fogHeight, 0.1),
            Math.max(1, Math.min(TUNING.fogMaxDistance, atmosphere.fogFar)),
            Math.min(Math.max(TUNING.fogAnisotropy, 0), 0.8),
          );

          // The sun follows the player, so its shadow matrix is read every frame. r188 keeps
          // the PCF shadow map as a depth texture with a compare function: it can only be
          // bound to a sampler2DShadow, which is what the aux shader declares.
          const sun = atmosphere.sun;
          if (
            SWITCHES.shaftShadows &&
            sun &&
            sun.castShadow &&
            sun.parent !== null &&
            renderer.shadowMap.enabled &&
            renderer.shadowMap.type === THREE.PCFShadowMap
          ) {
            const depthTexture = sun.shadow.map ? sun.shadow.map.depthTexture : null;
            if (depthTexture && depthTexture.compareFunction === THREE.LessEqualCompare) {
              shadowMap = depthTexture;
              u.uShadowMatrix.value.copy(sun.shadow.matrix);
              u.uShadowBias.value = sun.shadow.bias;
            }
          }
        }
        u.tShadow.value = shadowMap;

        setDefine(m.aux.material, 'AO_ON', useAo);
        setDefine(m.aux.material, 'FOG_ON', useFog);
        setDefine(m.aux.material, 'FOG_SHADOW', shadowMap !== null);
        draw(m.aux, t.auxRaw);
        u.tShadow.value = null;

        m.blur.uniforms.tAux.value = t.auxRaw.texture;
        m.blur.uniforms.uDepthTol.value = TUNING.depthTolerance;
        draw(m.blur, t.aux);
      }

      /* 4 + 5. Bloom: threshold to half resolution, down the mip chain, back up. */
      if (useBloom) {
        const mips = t.mips;
        const levels = mips.length;
        const radius = Math.min(Math.max(TUNING.bloomRadius, 0), 1);

        const pre = m.prefilter.uniforms;
        pre.tScene.value = t.hdr.texture;
        pre.uTexel.value.set(1 / t.width, 1 / t.height);
        pre.uBloom.value.set(TUNING.bloomThreshold, Math.max(TUNING.bloomKnee, 0), BLOOM_CLAMP);
        draw(m.prefilter, mips[0]);

        const down = m.down.uniforms;
        for (let i = 1; i < levels; i++) {
          const src = mips[i - 1];
          down.tSrc.value = src.texture;
          down.uTexel.value.set(1 / src.width, 1 / src.height);
          draw(m.down, mips[i]);
        }

        // Going up, each level receives the wider one on top of itself (additive, so the
        // target must not be cleared). The sum of the weights is kept to normalise the glow.
        let weight = 1;
        let total = 1;
        renderer.autoClear = false;
        const add = m.upAdd.uniforms;
        add.uScale.value = radius;
        for (let i = levels - 2; i >= 1; i--) {
          const src = mips[i + 1];
          add.tSrc.value = src.texture;
          add.uTexel.value.set(1 / src.width, 1 / src.height);
          draw(m.upAdd, mips[i]);
          weight *= radius;
          total += weight;
        }
        renderer.autoClear = true;

        // The last step replaces the half-resolution level with the finished glow.
        const fin = m.upFinal.uniforms;
        fin.tSrc.value = mips[1].texture;
        fin.uTexel.value.set(1 / mips[1].width, 1 / mips[1].height);
        fin.uScale.value = 1 / total;
        draw(m.upFinal, mips[0]);
      }

      /* 6. Output: everything composed, tone-mapped and graded, to the screen. */
      const o = m.output.uniforms;
      o.tScene.value = t.hdr.texture;
      o.toneMappingExposure.value = TUNING.exposure;
      o.uGrade.value.set(TUNING.gradeSaturation, TUNING.gradeContrast, SWITCHES.grade ? 1 : 0);
      o.uDebug.value = SWITCHES.debugView;

      if (useAux) {
        o.tDepth.value = t.depth;
        o.tAux.value = t.aux.texture;
        o.uCamera.value.set(camera.near, camera.far, 1 / projection[0], 1 / projection[5]);
        o.uSkyDist.value = skyDist;
        o.uDepthTol.value = TUNING.depthTolerance;
        o.uAoAmount.value = useAo ? 1 : 0;
        if (useFog && atmosphere) {
          tmpColor.setHex(atmosphere.haze);
          o.uHaze.value.set(tmpColor.r, tmpColor.g, tmpColor.b, TUNING.hazeStrength);
          // A white surface facing a light of intensity I reflects I / pi: the same scale
          // keeps the shafts in proportion to the sunlit ground.
          o.uShaftColor.value
            .setHex(atmosphere.sunColor)
            .multiplyScalar((atmosphere.sunIntensity / Math.PI) * TUNING.shaftStrength);
        } else {
          o.uHaze.value.set(0, 0, 0, 0);
          o.uShaftColor.value.setRGB(0, 0, 0);
        }
      }
      if (useBloom) {
        o.tBloom.value = t.mips[0].texture;
        o.uBloomStrength.value = TUNING.bloomStrength;
      }
      setDefine(m.output.material, 'USE_AUX', useAux);
      setDefine(m.output.material, 'USE_BLOOM', useBloom);

      quad.material = m.output.material;
      renderer.setRenderTarget(callerTarget, callerCubeFace, callerMipLevel);
      renderer.render(quad, quadCamera);

      if (DEV) {
        stats.width = t.width;
        stats.height = t.height;
        stats.bloomLevels = t.mips.length;
        stats.ao = useAo;
        stats.fog = useFog;
        stats.shaftShadows = shadowMap !== null;
        stats.bloom = useBloom;
      }
    } finally {
      renderer.setRenderTarget(callerTarget, callerCubeFace, callerMipLevel);
      renderer.autoClear = callerAutoClear;
    }
  }

  return {
    setSize(width, height, pixelRatio) {
      // The same rounding as WebGLRenderer.setSize, so the targets match the canvas.
      bufferW = Math.max(1, Math.floor(width * pixelRatio));
      bufferH = Math.max(1, Math.floor(height * pixelRatio));
      if (targets && (targets.width !== bufferW || targets.height !== bufferH)) freeTargets();
    },

    setQuality(next) {
      current = next;
      // Low quality holds no render targets. They come back with the next high frame.
      if (next === 'low') freeTargets();
    },

    setScene() {
      // Nothing is cached per scene: the atmosphere is read from the scene every frame,
      // because addLights() may run after the scene has become active. Only make sure the
      // fog pass does not hold on to the previous scene's shadow map.
      if (post) post.aux.uniforms.tShadow.value = null;
    },

    render(scene, camera) {
      if (disposed) return;
      if (current === 'high' && hdrSupported) {
        if (DEV) stats.path = 'high';
        renderHigh(scene, camera);
      } else {
        if (DEV) stats.path = current === 'high' ? 'plain-high' : 'low';
        renderPlain(scene, camera);
      }
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      freeTargets();
      if (post) {
        post.dispose();
        post = null;
      }
      quad.material = placeholderMaterial;
      placeholderMaterial.dispose();
      triangle.dispose();
      if (debugHost) delete debugHost.__kbRender;
    },
  };
}
