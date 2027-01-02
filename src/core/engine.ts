/**
 * Renderer, frame loop, resize and quality. One WebGLRenderer for the whole game;
 * scenes hand their own THREE.Scene and camera to it through main.
 *
 * The engine owns the renderer and the loop. How a frame is drawn (post-processing, tone
 * mapping) is the Rendering department's pipeline (src/render); what surfaces look like
 * is the Shading department's (src/shading, reached through core/gfx).
 */
import * as THREE from 'three';
import type { EngineApi, Quality, RenderPipeline } from './contracts';
import { initGfx, setGfxQuality, tickGfx } from './gfx';
import { createRenderPipeline } from '../render';

const MAX_DT = 0.05;

export interface EngineImpl extends EngineApi {
  setActive(scene: THREE.Scene | null, camera: THREE.PerspectiveCamera | null): void;
  setQuality(quality: Quality): void;
  /** Start the loop. `tick` runs once per frame before rendering. */
  start(tick: (dt: number) => void): void;
}

export function createEngine(canvas: HTMLCanvasElement, initialQuality: Quality): EngineImpl {
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    powerPreference: 'high-performance',
  });
  // PCF is the soft filter in this three.js release (PCFSoftShadowMap was removed).
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.setClearColor(0x1b1a2e);

  let quality: Quality = initialQuality;
  let width = 1;
  let height = 1;
  let pixelRatio = 1;
  let time = 0;
  let activeScene: THREE.Scene | null = null;
  let activeCamera: THREE.PerspectiveCamera | null = null;

  initGfx(renderer, quality);
  const pipeline: RenderPipeline = createRenderPipeline(renderer, quality);

  /** The shadow setting each material was last flagged for. */
  const flaggedFor = new WeakMap<THREE.Material, boolean>();

  function flagMaterial(m: THREE.Material, shadows: boolean): void {
    if (flaggedFor.get(m) === shadows) return;
    flaggedFor.set(m, shadows);
    m.needsUpdate = true;
  }

  /**
   * A material picks its shader program for shadows on or off, and three.js does not look
   * again when `shadowMap.enabled` changes: every material has to be flagged. Scenes share
   * cached materials, and a scene that was not on screen when the setting changed still
   * holds materials compiled for the old one, so this runs for every scene that becomes
   * active, not only when the setting changes.
   */
  function flagMaterials(scene: THREE.Scene): void {
    const shadows = renderer.shadowMap.enabled;
    scene.traverse((o) => {
      const m = (o as THREE.Mesh).material;
      if (Array.isArray(m)) for (const x of m) flagMaterial(x, shadows);
      else if (m) flagMaterial(m, shadows);
    });
  }

  function applyQuality(): void {
    const cap = quality === 'high' ? 1.5 : 1;
    pixelRatio = Math.min(window.devicePixelRatio || 1, cap);
    renderer.setPixelRatio(pixelRatio);
    const shadows = quality === 'high';
    if (renderer.shadowMap.enabled !== shadows) {
      renderer.shadowMap.enabled = shadows;
      if (activeScene) flagMaterials(activeScene);
    }
  }

  function resize(): void {
    width = Math.max(1, window.innerWidth);
    height = Math.max(1, window.innerHeight);
    renderer.setSize(width, height, false);
    pipeline.setSize(width, height, pixelRatio);
    if (activeCamera) {
      activeCamera.aspect = width / height;
      activeCamera.updateProjectionMatrix();
    }
  }

  applyQuality();
  resize();
  window.addEventListener('resize', resize);
  window.addEventListener('orientationchange', resize);
  window.visualViewport?.addEventListener('resize', resize);

  return {
    renderer,
    canvas,
    get quality() {
      return quality;
    },
    get width() {
      return width;
    },
    get height() {
      return height;
    },
    get aspect() {
      return width / height;
    },
    get time() {
      return time;
    },

    setActive(scene, camera) {
      activeScene = scene;
      activeCamera = camera;
      if (scene) flagMaterials(scene);
      if (camera) {
        camera.aspect = width / height;
        camera.updateProjectionMatrix();
      }
      pipeline.setScene(scene, camera);
    },

    setQuality(next) {
      if (next === quality) return;
      quality = next;
      setGfxQuality(quality);
      pipeline.setQuality(quality);
      applyQuality();
      resize();
    },

    start(tick) {
      // The browser's own timestamp of the frame: it is evenly spaced. The clock at the moment
      // this callback gets to run is not, and movement measured with it judders.
      let last = -1;
      renderer.setAnimationLoop((now: number) => {
        const dt = last < 0 ? 0 : Math.min(Math.max((now - last) / 1000, 0), MAX_DT);
        last = now;
        time += dt;
        tick(dt);
        tickGfx(dt);
        if (activeScene && activeCamera) pipeline.render(activeScene, activeCamera, dt);
      });
    },
  };
}
