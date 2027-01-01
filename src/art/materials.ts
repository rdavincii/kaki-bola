/**
 * Shared materials, textures and ground-decal geometries of the Art department.
 *
 * mat() from core/gfx has no vertex colours, so the merged meshes here use their own
 * small set of shared materials. They live for the whole session and are never disposed.
 *
 * Each material is used with one kind of object only (skinned or not, receiving shadows
 * or not), so the renderer never has to switch shader variants between draws.
 *
 * The frame is linear HDR, tone-mapped with ACES at the end. Lit materials follow the
 * scene's lights. Unlit ones (icons, rings, glows) would come out duller than their hex
 * value, so they are multiplied up: see glowGain() in cel.ts.
 */
import * as THREE from 'three';
import { MeshBuilder } from './builder';
import { TUNING, celMaterial, glowGain, onTuning, outlineMaterial, setGlowColor } from './cel';

/** Every character: skinned, cel shaded, vertex colours, skin / hair / cloth classes. */
export const CHAR_MAT = celMaterial({ name: 'art:character', matId: true });

/** The dark line round a character: the same skinned geometry, swollen, back faces only. */
export const CHAR_OUTLINE_MAT = outlineMaterial('art:character-outline');

/** The ball: cel shaded, with a brighter shadow band and rim than a character, so it never sinks into the pitch. */
export const BALL_MAT = celMaterial({ name: 'art:ball', shadowGain: 1.3, rimGain: 1.4, lightGain: 1.06 });

/** The dark line round the ball and the pickups. */
export const PROP_OUTLINE_MAT = outlineMaterial('art:prop-outline');

/** Pickups: cel shaded plus a glow of their own, strongest at the silhouette. One per glow colour. */
const pickupMats = new Map<number, ReturnType<typeof celMaterial>>();

export function pickupMaterial(glow: number): THREE.Material {
  let m = pickupMats.get(glow);
  if (!m) {
    const made = celMaterial({ name: 'art:pickup', shadowGain: 1.4, rimGain: 0.6 });
    const color = new THREE.Color();
    onTuning(() => {
      color.setHex(glow).multiplyScalar(TUNING.pickupGlow);
      made.glow.set(color.r, color.g, color.b, TUNING.pickupGlowRim);
    });
    pickupMats.set(glow, made);
    m = made;
  }
  return m;
}

/**
 * Real surroundings with vertex colours: small painted or moulded set pieces that share one
 * mesh (showcase turntable, lines, bunting, cones). Physically based, receives shadows.
 * Large surfaces use mat(color, { surface }) from core/gfx instead, for their detail maps.
 */
export const SET_MAT = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.82, metalness: 0 });
SET_MAT.name = 'art:set';

/**
 * Unlit vertex colours: markers and other things that must stay bright in any light.
 * The colours in the geometry are already multiplied up; `color` is the tuning knob on top.
 */
export const ICON_MAT = new THREE.MeshBasicMaterial({ vertexColors: true, fog: false });
ICON_MAT.name = 'art:icon';
onTuning(() => ICON_MAT.color.setScalar(TUNING.iconGain));

/** Unlit scenery that should haze with distance. */
export const SILHOUETTE_MAT = new THREE.MeshBasicMaterial({ vertexColors: true });
SILHOUETTE_MAT.name = 'art:silhouette';

/** Unlit vertex colours above 1 that haze with distance: bulbs and lit windows. Blooms on high quality. */
export const LIT_MAT = new THREE.MeshBasicMaterial({ vertexColors: true });
LIT_MAT.name = 'art:lit';

function decalMaterial(opacity: number, name: string): THREE.MeshBasicMaterial {
  const m = new THREE.MeshBasicMaterial({
    color: 0x000000,
    vertexColors: true,
    transparent: true,
    opacity,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  m.name = name;
  return m;
}

/** Blob shadow when real shadows are off (low quality: blended on screen, in display space). */
export const BLOB_MAT = decalMaterial(0.5, 'art:blob');
/**
 * Blob shadow on high quality, where it only adds contact darkening under a real shadow.
 * There the frame is blended in linear light, where the same opacity darkens less to the
 * eye, so this is not as much weaker than BLOB_MAT as the number suggests.
 */
export const BLOB_MAT_SOFT = decalMaterial(0.42, 'art:blob-soft');

/** Additive glow drawn from vertex colours and vertex alpha (beams, ground glows). */
export const GLOW_MAT = new THREE.MeshBasicMaterial({
  vertexColors: true,
  transparent: true,
  blending: THREE.AdditiveBlending,
  depthWrite: false,
  side: THREE.DoubleSide,
  fog: false,
});
GLOW_MAT.name = 'art:glow';

/* ------------------------------------------------------------------ */
/* Ring materials: one per colour, shared                              */
/* ------------------------------------------------------------------ */

const ringMats = new Map<number, THREE.MeshBasicMaterial>();

/** Ground ring in a team colour, bright enough to stay that colour after tone mapping. */
export function ringMaterial(color: number): THREE.MeshBasicMaterial {
  let m = ringMats.get(color);
  if (!m) {
    const made = new THREE.MeshBasicMaterial({
      transparent: true,
      opacity: 0.92,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
      fog: false,
    });
    made.name = 'art:ring';
    onTuning(() => setGlowColor(made.color, color, TUNING.ringPeak, 2.2));
    ringMats.set(color, made);
    m = made;
  }
  return m;
}

/* ------------------------------------------------------------------ */
/* Shared decal geometries                                             */
/* ------------------------------------------------------------------ */

let blobGeo: THREE.BufferGeometry | null = null;

/** Unit-radius soft disc on the ground: dark in the middle, clear at the rim. */
export function blobGeometry(): THREE.BufferGeometry {
  if (!blobGeo) {
    const b = new MeshBuilder();
    b.color(0xffffff);
    const sides = 14;
    const mid = 0.55;
    // Inner fan: full strength. Outer band: fades to nothing.
    b.disc(0, 0, 0, mid, sides, 1, 0.85);
    for (let j = 0; j < sides; j++) {
      const a0 = (j / sides) * Math.PI * 2;
      const a1 = ((j + 1) / sides) * Math.PI * 2;
      const c0 = Math.cos(a0), s0 = Math.sin(a0);
      const c1 = Math.cos(a1), s1 = Math.sin(a1);
      b.color(0xffffff, 0.85);
      b.tri(c0 * mid, 0, s0 * mid, c1 * mid, 0, s1 * mid, c1, 0, s1);
      b.tri(c0 * mid, 0, s0 * mid, c1, 0, s1, c0, 0, s0);
    }
    blobGeo = b.build({ alpha: true });
    // The outer rim vertices must be fully transparent.
    const color = blobGeo.getAttribute('color') as THREE.BufferAttribute;
    const pos = blobGeo.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < pos.count; i++) {
      const r = Math.hypot(pos.getX(i), pos.getZ(i));
      if (r > 0.99) color.setW(i, 0);
    }
  }
  return blobGeo;
}

let ringGeo: THREE.BufferGeometry | null = null;

/** Ground ring with a small chevron at the front (+Z) that shows which way the character faces. */
export function ringGeometry(): THREE.BufferGeometry {
  if (!ringGeo) {
    const b = new MeshBuilder();
    b.annulus(0, 0, 0, 0.4, 0.5, 24);
    // Chevron pointing +Z.
    b.tri(-0.11, 0, 0.55, 0.11, 0, 0.55, 0, 0, 0.72);
    ringGeo = b.build({ noColor: true });
  }
  return ringGeo;
}

/* ------------------------------------------------------------------ */
/* Textures generated in code                                          */
/* ------------------------------------------------------------------ */

let netTex: THREE.DataTexture | null = null;

/** One square cell of netting: white strands on clear. Tiles seamlessly. */
export function netTexture(): THREE.DataTexture {
  if (!netTex) {
    const size = 32;
    const data = new Uint8Array(size * size * 4);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        // Strand centred on the tile edge, 4 texels wide with soft sides.
        const dx = Math.min(x + 0.5, size - (x + 0.5));
        const dy = Math.min(y + 0.5, size - (y + 0.5));
        const d = Math.min(dx, dy);
        const a = d < 1.5 ? 1 : d < 2.5 ? 0.55 : 0;
        const i = (y * size + x) * 4;
        data[i] = 255;
        data[i + 1] = 255;
        data[i + 2] = 255;
        data[i + 3] = Math.round(a * 255);
      }
    }
    netTex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
    netTex.wrapS = THREE.RepeatWrapping;
    netTex.wrapT = THREE.RepeatWrapping;
    netTex.magFilter = THREE.LinearFilter;
    netTex.minFilter = THREE.LinearMipmapLinearFilter;
    netTex.generateMipmaps = true;
    netTex.anisotropy = 4;
    netTex.colorSpace = THREE.SRGBColorSpace;
    netTex.needsUpdate = true;
  }
  return netTex;
}

const netMats = new Map<number, THREE.MeshLambertMaterial>();

/** Netting / chain-link material in a given strand colour. Shared. */
export function netMaterial(color = 0xf5f5f5): THREE.MeshLambertMaterial {
  let m = netMats.get(color);
  if (!m) {
    m = new THREE.MeshLambertMaterial({
      color,
      map: netTexture(),
      transparent: true,
      alphaTest: 0.04,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    m.name = 'art:net';
    netMats.set(color, m);
  }
  return m;
}

let glowTex: THREE.DataTexture | null = null;

/** Soft round glow, white with a radial alpha falloff. */
export function glowTexture(): THREE.DataTexture {
  if (!glowTex) {
    const size = 64;
    const data = new Uint8Array(size * size * 4);
    const half = size / 2;
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const d = Math.hypot(x + 0.5 - half, y + 0.5 - half) / half;
        const t = Math.max(0, 1 - d);
        const a = t * t * (0.35 + 0.65 * t);
        const i = (y * size + x) * 4;
        data[i] = 255;
        data[i + 1] = 255;
        data[i + 2] = 255;
        data[i + 3] = Math.round(a * 255);
      }
    }
    glowTex = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
    glowTex.magFilter = THREE.LinearFilter;
    glowTex.minFilter = THREE.LinearFilter;
    glowTex.colorSpace = THREE.SRGBColorSpace;
    glowTex.needsUpdate = true;
  }
  return glowTex;
}

const glowMats = new Map<string, THREE.SpriteMaterial>();

/**
 * Camera-facing additive glow sprite material in a given colour. Shared.
 * `peak` is the brightest channel at the centre of the sprite: above 1 it blooms.
 */
export function glowSpriteMaterial(color: number, peak = 1): THREE.SpriteMaterial {
  const key = `${color}|${peak}`;
  let m = glowMats.get(key);
  if (!m) {
    m = new THREE.SpriteMaterial({
      map: glowTexture(),
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      fog: false,
    });
    m.color.setHex(color).multiplyScalar(peak > 1 ? glowGain(color, peak, 4) : 1);
    m.name = 'art:glow-sprite';
    glowMats.set(key, m);
  }
  return m;
}

/** Materials above are shared: geometry-only disposal for meshes that use them. */
export function disposeGeometries(root: THREE.Object3D, keep?: Set<THREE.BufferGeometry>): void {
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if ((mesh.isMesh || (o as THREE.Points).isPoints) && mesh.geometry && !keep?.has(mesh.geometry)) {
      mesh.geometry.dispose();
    }
  });
}
