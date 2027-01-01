/**
 * Builds the one merged, rigidly skinned geometry of a character from its CharacterLook.
 *
 * Every part (head, hair, jersey, boots ...) is a simple shape with a vertex colour and
 * the index of the bone it follows, so the whole body is a single draw call.
 * Geometries are cached by look and reference counted: two characters with the same
 * look share one geometry, and the last release disposes it.
 */
import * as THREE from 'three';
import type { Accessory, Build, CharacterLook, HairStyle, Outfit } from '../core/contracts';
import { MeshBuilder, colorDistance, luminance, mixColor, shade, type Ring } from './builder';
import { MAT_CLOTH, MAT_HAIR, MAT_SKIN } from './cel';
import {
  BUILD_DIMS,
  B_ARM_L,
  B_ARM_R,
  B_FOOT_L,
  B_FOOT_R,
  B_FORE_L,
  B_FORE_R,
  B_HEAD,
  B_HIPS,
  B_SHIN_L,
  B_SHIN_R,
  B_SPINE,
  B_THIGH_L,
  B_THIGH_R,
  HEAD_RX,
  HEAD_RY,
  HEAD_RZ,
  Y_HEAD,
  type BuildDims,
} from './skeleton';

/** Faces that meet at less than this (degrees) are shaded as one curved surface. */
const SMOOTH_ANGLE = 75;

const INK = 0x1b1a2e;
const WHITE = 0xf5f5f5;
const CREAM = 0xfff4dc;
const KUNYIT = 0xffc21a;

/** A CharacterLook with every optional field filled in. */
export interface ResolvedLook {
  skin: number;
  hairStyle: HairStyle;
  hairColor: number;
  kit: number;
  shorts: number;
  outfit: Outfit;
  accessory: Accessory;
  build: Build;
  scale: number;
}

export function resolveLook(look: CharacterLook): ResolvedLook {
  const scale = look.scale ?? 1;
  return {
    skin: look.skinTone,
    hairStyle: look.hairStyle,
    hairColor: look.hairColor,
    kit: look.kitColor,
    shorts: look.shortsColor,
    outfit: look.outfit ?? 'kit',
    accessory: look.accessory ?? 'none',
    build: look.build ?? 'normal',
    scale: Number.isFinite(scale) && scale > 0 ? scale : 1,
  };
}

/** Cache key. Scale is left out: it is applied to the rig, not baked into the geometry. */
export function lookKey(l: ResolvedLook): string {
  return `${l.skin}|${l.hairStyle}|${l.hairColor}|${l.kit}|${l.shorts}|${l.outfit}|${l.accessory}|${l.build}`;
}

/* ------------------------------------------------------------------ */
/* Cache                                                               */
/* ------------------------------------------------------------------ */

interface Entry {
  geometry: THREE.BufferGeometry;
  refs: number;
}
const cache = new Map<string, Entry>();

export function acquireCharacterGeometry(look: ResolvedLook): { key: string; geometry: THREE.BufferGeometry } {
  const key = lookKey(look);
  let entry = cache.get(key);
  if (!entry) {
    entry = { geometry: buildCharacterGeometry(look), refs: 0 };
    cache.set(key, entry);
  }
  entry.refs++;
  return { key, geometry: entry.geometry };
}

export function releaseCharacterGeometry(key: string): void {
  const entry = cache.get(key);
  if (!entry) return;
  entry.refs--;
  if (entry.refs <= 0) {
    entry.geometry.dispose();
    cache.delete(key);
  }
}

/** Number of distinct character geometries alive (for tests). */
export function characterGeometryCount(): number {
  return cache.size;
}

/* ------------------------------------------------------------------ */
/* Head helpers                                                        */
/* ------------------------------------------------------------------ */

const HEAD_POWER = 2.6;
/** Sides of the skull and of everything that wraps round it: the same count, or corners poke through. */
const HEAD_SIDES = 12;
const HEAD_PROFILE = 0.8;
const HEAD_TAPER = 0.86;

/** Radius factor of the skull at a height relative to its centre. */
function headRadiusAt(dy: number): number {
  const sy = Math.max(-1, Math.min(1, dy / HEAD_RY));
  const s = Math.sign(sy) * Math.pow(Math.abs(sy), 1 / HEAD_PROFILE);
  const c = Math.sqrt(Math.max(0, 1 - s * s));
  let rr = Math.pow(c, HEAD_PROFILE);
  if (s < 0) rr *= 1 + (HEAD_TAPER - 1) * -s;
  return rr;
}

/** Forward surface of the face at (x, height relative to the skull centre). */
function faceZ(x: number, dy: number): number {
  const rr = headRadiusAt(dy);
  const u = Math.min(1, Math.abs(x) / (HEAD_RX * rr));
  return HEAD_RZ * rr * Math.pow(Math.max(0, 1 - Math.pow(u, HEAD_POWER)), 1 / HEAD_POWER);
}

const _m = new THREE.Matrix4();
const _m2 = new THREE.Matrix4();
const _e = new THREE.Euler();
const _pos = new THREE.Vector3();
const _quat = new THREE.Quaternion();
const _one = new THREE.Vector3(1, 1, 1);

/** Rotation about the skull centre (for tilted hair caps and hats). */
function aboutHead(rx: number, ry = 0, rz = 0): THREE.Matrix4 {
  _m.makeRotationFromEuler(_e.set(rx, ry, rz, 'YXZ'));
  _m.setPosition(0, Y_HEAD, 0);
  _m2.makeTranslation(0, -Y_HEAD, 0);
  return new THREE.Matrix4().multiplyMatrices(_m, _m2);
}

/** Frame at a point, rotated so that local +Y points along +Z after a yaw (a patch stuck on the face). */
function facingFrame(x: number, y: number, z: number, yaw: number, roll = 0): THREE.Matrix4 {
  // Matrix = Ry(yaw) * Rz(roll) * Rx(90 deg): local Y -> forward, roll about the facing axis, then yaw.
  _quat.setFromEuler(_e.set(Math.PI / 2, yaw, roll, 'YZX'));
  return new THREE.Matrix4().compose(_pos.set(x, y, z), _quat, _one);
}

/** Frame at a point with its local +Y along a direction given by latitude and azimuth (azimuth 0 = forward). */
function radialFrame(cx: number, cy: number, cz: number, lat: number, az: number, dist: number): THREE.Matrix4 {
  const cl = Math.cos(lat);
  const dx = Math.sin(az) * cl, dy = Math.sin(lat), dz = Math.cos(az) * cl;
  _quat.setFromUnitVectors(_pos.set(0, 1, 0), new THREE.Vector3(dx, dy, dz));
  return new THREE.Matrix4().compose(new THREE.Vector3(cx + dx * dist, cy + dy * dist, cz + dz * dist), _quat, _one);
}

/** Head features were laid out on a 0.195 m skull; K rescales them to the real one. */
const K = HEAD_RY / 0.195;

/** A thin n-sided plate stuck on the face, facing forward. */
function facePatch(
  b: MeshBuilder,
  x: number, dy: number, lift: number,
  rx: number, ry: number, depth: number, sides: number,
): void {
  const z = faceZ(x, dy) + lift;
  const yaw = Math.atan2(x, 0.34); // follow the curve of the face a little
  b.transform(facingFrame(x, Y_HEAD + dy, z, yaw));
  b.loft(
    [
      [-depth / 2, rx, ry],
      [depth / 2, rx, ry],
    ],
    { sides, phase: 0.5, capBottom: false },
  );
  b.transform(null);
}

/* ------------------------------------------------------------------ */
/* Head, hair, accessories                                             */
/* ------------------------------------------------------------------ */

const EYE_X = 0.08;
const EYE_Y = -0.014;

function buildHead(b: MeshBuilder, l: ResolvedLook): void {
  b.setBone(B_HEAD).material(MAT_SKIN);

  // Skull.
  b.color(l.skin);
  b.ellipsoid(0, Y_HEAD, 0, HEAD_RX, HEAD_RY, HEAD_RZ, {
    sides: HEAD_SIDES,
    bands: 8,
    power: HEAD_POWER,
    profile: HEAD_PROFILE,
    taperBottom: HEAD_TAPER,
    phase: 0,
  });

  // Ears.
  b.color(shade(l.skin, 0.9));
  for (const s of [-1, 1]) b.box(s * (HEAD_RX - 0.002), Y_HEAD - 0.02, -0.005, 0.048, 0.082, 0.056);

  // Face details take no outline of their own: a line round an eye would swallow it.
  b.edgeScale(0);

  // Eyes: tall anime ovals, white with a big dark pupil and a catchlight, so the face reads on
  // every skin tone and from a distance.
  b.material(MAT_CLOTH);
  for (const s of [-1, 1]) {
    b.color(0xfafafa);
    facePatch(b, s * EYE_X, EYE_Y, -0.002, 0.036, 0.047, 0.02, 8);
    b.color(INK);
    facePatch(b, s * (EYE_X - 0.005), EYE_Y - 0.003, 0.002, 0.024, 0.036, 0.022, 8);
    b.color(0xfafafa);
    // On the same side of both pupils: one light source, one glint.
    facePatch(b, s * (EYE_X - 0.005) + 0.009, EYE_Y + 0.012, 0.004, 0.009, 0.011, 0.022, 5);
  }

  // Brows, in the hair colour.
  b.color(shade(l.hairColor, luminance(l.hairColor) > 0.6 ? 0.8 : 1));
  for (const s of [-1, 1]) {
    const x = s * EYE_X;
    b.transform(facingFrame(x, Y_HEAD + 0.056, faceZ(x, 0.056) + 0.002, Math.atan2(x, 0.34), s * 0.07));
    b.box(0, 0, 0, 0.07, 0.022, 0.016);
  }
  b.transform(null);

  // Nose and a small smile.
  b.material(MAT_SKIN);
  b.color(shade(l.skin, 0.86));
  b.box(0, Y_HEAD - 0.06, faceZ(0, -0.06) + 0.004, 0.028, 0.03, 0.03);
  b.color(shade(l.skin, 0.48));
  const my = -0.12;
  b.box(0, Y_HEAD + my, faceZ(0, my) - 0.001, 0.056, 0.014, 0.02);
  for (const s of [-1, 1]) b.box(s * 0.038, Y_HEAD + my + 0.009, faceZ(0.038, my + 0.009) - 0.002, 0.022, 0.014, 0.02);
  b.edgeScale(1);

  b.material(MAT_HAIR);
  buildHair(b, l);
  b.material(MAT_CLOTH);
  buildAccessory(b, l);
}

/** Dome of hair: a slice of an ellipsoid a little larger than the skull, tilted about the head centre. */
function hairCap(b: MeshBuilder, grow: number, phi0Deg: number, tilt: number, growY = grow): void {
  b.transform(aboutHead(tilt));
  b.ellipsoid(0, Y_HEAD, 0, HEAD_RX * grow, HEAD_RY * growY, HEAD_RZ * grow, {
    sides: HEAD_SIDES,
    bands: 4,
    power: HEAD_POWER,
    profile: HEAD_PROFILE,
    phi0: (phi0Deg * Math.PI) / 180,
    phase: 0,
    capBottom: false,
  });
  b.transform(null);
}

function hairBlob(b: MeshBuilder, latDeg: number, azDeg: number, dist: number, r: number): void {
  const lat = (latDeg * Math.PI) / 180;
  const az = (azDeg * Math.PI) / 180;
  const cl = Math.cos(lat);
  b.ellipsoid(Math.sin(az) * cl * dist * K, Y_HEAD + Math.sin(lat) * dist * K, Math.cos(az) * cl * dist * K, r * K, r * 0.95 * K, r * K, {
    sides: 5,
    bands: 3,
    phase: (latDeg + azDeg) * 0.013,
  });
}

function buildHair(b: MeshBuilder, l: ResolvedLook): void {
  const style = l.hairStyle;
  if (style === 'bald') return;
  const hat = l.accessory === 'cap' || l.accessory === 'songkok';
  const hair = l.hairColor;
  const light = shade(hair, luminance(hair) < 0.25 ? 1.14 : 0.86);
  b.setBone(B_HEAD).color(hair);

  switch (style) {
    case 'short':
      hairCap(b, 1.085, 12, -0.38);
      hairCap(b, 1.07, 25, -0.95);
      break;

    case 'fade': {
      // Shaved sides in a skin-hair blend, a flat top in the full colour.
      b.color(mixColor(l.skin, hair, 0.5));
      hairCap(b, 1.035, 14, -0.42);
      hairCap(b, 1.03, 28, -0.95);
      b.color(hair);
      hairCap(b, 1.09, 40, -0.16, 1.15);
      break;
    }

    case 'spiky': {
      hairCap(b, 1.085, 12, -0.38);
      hairCap(b, 1.07, 25, -0.95);
      if (!hat) {
        const spikes: [number, number, number][] = [
          [78, 0, 0.16],
          [46, 0, 0.13],
          [50, 62, 0.13],
          [50, -62, 0.13],
          [52, 135, 0.12],
          [52, -135, 0.12],
          [30, 180, 0.11],
        ];
        spikes.forEach(([lat, az, len], i) => {
          b.color(i % 2 === 0 ? light : hair);
          b.transform(radialFrame(0, Y_HEAD, 0, (lat * Math.PI) / 180, (az * Math.PI) / 180, 0.15 * K));
          b.loft(
            [
              [0, 0.064 * K, 0.064 * K],
              [len * K, 0, 0],
            ],
            { sides: 4, capBottom: false },
          );
        });
        b.transform(null);
        b.color(hair);
      }
      break;
    }

    case 'curly': {
      hairCap(b, 1.06, 14, -0.32);
      hairCap(b, 1.06, 25, -0.95);
      // Clumps: [latitude, azimuth, distance, radius]. Azimuth 0 is the front.
      const clumps: [number, number, number, number][] = [
        [84, 0, 0.165, 0.1],
        [48, 0, 0.17, 0.088],
        [50, 72, 0.165, 0.092],
        [50, -72, 0.165, 0.092],
        [52, 144, 0.165, 0.094],
        [52, -144, 0.165, 0.094],
        [12, 96, 0.17, 0.086],
        [12, -96, 0.17, 0.086],
        [10, 140, 0.17, 0.09],
        [10, -140, 0.17, 0.09],
        [14, 180, 0.17, 0.094],
        [-22, 160, 0.16, 0.078],
        [-22, -160, 0.16, 0.078],
      ];
      clumps.forEach(([lat, az, dist, r], i) => {
        if (hat && lat > 30) return;
        b.color(i % 3 === 1 ? light : hair);
        hairBlob(b, lat, az, dist, r);
      });
      b.color(hair);
      break;
    }

    case 'long': {
      hairCap(b, 1.085, 10, -0.22);
      hairCap(b, 1.075, 25, -0.95);
      // Curtain down the back to the shoulder blades.
      b.loft(
        [
          [Y_HEAD - 0.33, 0.14 * K, 0.034, 0, -0.178],
          [Y_HEAD - 0.17, 0.178 * K, 0.046 * K, 0, -0.17 * K],
          [Y_HEAD - 0.02, 0.2 * K, 0.07 * K, 0, -0.14 * K],
          [Y_HEAD + 0.075, 0.17 * K, 0.06 * K, 0, -0.12 * K],
        ],
        { sides: 6, phase: 0, colors: [light, hair, hair] },
      );
      // Locks in front of the ears.
      for (const s of [-1, 1]) {
        b.loft(
          [
            [Y_HEAD - 0.185, 0.022, 0.03, s * 0.183 * K, 0.04],
            [Y_HEAD - 0.04, 0.034, 0.052, s * 0.187 * K, 0.046],
            [Y_HEAD + 0.075, 0.03, 0.052, s * 0.17 * K, 0.05],
          ],
          { sides: 5, phase: 0.25 },
        );
      }
      break;
    }
  }
}

function buildAccessory(b: MeshBuilder, l: ResolvedLook): void {
  b.setBone(B_HEAD);
  switch (l.accessory) {
    case 'none':
      return;

    case 'cap': {
      const capColor = l.kit;
      b.color(capColor);
      hairCap(b, 1.16, 11, -0.1);
      // Brim: a flat oval, its back half hidden inside the dome.
      b.color(shade(capColor, luminance(capColor) < 0.2 ? 1.3 : 0.72));
      b.transform(aboutHead(0.1));
      b.loft(
        [
          [Y_HEAD + 0.074 * K, 0.145 * K, 0.135 * K, 0, 0.2 * K],
          [Y_HEAD + 0.092 * K, 0.145 * K, 0.135 * K, 0, 0.2 * K],
        ],
        { sides: 8, phase: 0.5 },
      );
      b.transform(null);
      // Button on top.
      b.color(luminance(capColor) < 0.45 ? WHITE : INK);
      b.box(0, Y_HEAD + HEAD_RY * 1.16 - 0.002, -0.022, 0.044, 0.02, 0.044);
      return;
    }

    case 'songkok': {
      const y0 = Y_HEAD + 0.105 * K;
      const y1 = Y_HEAD + 0.255 * K;
      b.color(0x17161f);
      b.loft(
        [
          [y0, HEAD_RX * 1.0, HEAD_RZ * 1.09],
          [y1, HEAD_RX * 1.02, HEAD_RZ * 1.11],
        ],
        { sides: HEAD_SIDES, phase: 0 },
      );
      // Slightly lighter top so the flat crown reads.
      b.color(0x2d2b3a);
      b.loft(
        [
          [y1, HEAD_RX * 1.02, HEAD_RZ * 1.11],
          [y1 + 0.007, HEAD_RX * 0.94, HEAD_RZ * 1.02],
        ],
        { sides: HEAD_SIDES, phase: 0, capBottom: false },
      );
      return;
    }

    case 'headband': {
      let band = l.shorts;
      if (colorDistance(band, l.hairColor) < 0.25 || colorDistance(band, l.skin) < 0.2) {
        band = colorDistance(l.kit, l.hairColor) > 0.3 ? l.kit : luminance(l.hairColor) < 0.5 ? WHITE : INK;
      }
      if (colorDistance(band, l.hairColor) < 0.2) band = luminance(l.hairColor) < 0.5 ? WHITE : 0xe23d28;
      b.color(band);
      b.transform(aboutHead(-0.14));
      const yA = 0.074 * K, yB = 0.12 * K;
      const r0 = headRadiusAt(yA) * 1.13;
      const r1 = headRadiusAt(yB) * 1.13;
      b.loft(
        [
          [Y_HEAD + yA, HEAD_RX * r0, HEAD_RZ * r0],
          [Y_HEAD + yB, HEAD_RX * r1, HEAD_RZ * r1],
        ],
        { sides: HEAD_SIDES, phase: 0, power: HEAD_POWER },
      );
      // Knot tails at the back.
      b.color(shade(band, 0.85));
      for (const s of [-1, 1]) {
        b.beam(s * 0.02, Y_HEAD + 0.09 * K, -HEAD_RZ * r0 + 0.005, s * 0.075, Y_HEAD - 0.03, -HEAD_RZ * r0 - 0.065, 0.036, 0.012);
      }
      b.transform(null);
      return;
    }

    case 'glasses': {
      // Thin frame: it is a line already.
      b.edgeScale(0);
      b.color(INK);
      const y = Y_HEAD + EYE_Y;
      const w = 0.098, h = 0.1, t = 0.014;
      for (const s of [-1, 1]) {
        const x = s * EYE_X;
        const z = faceZ(x, EYE_Y) + 0.024;
        b.transform(facingFrame(x, y, z, Math.atan2(x, 0.34)));
        // Frame as four bars; local Y points forward here, local Z points down.
        b.box(0, 0, -h / 2, w, t, t);
        b.box(0, 0, h / 2, w, t, t);
        b.box(-w / 2, 0, 0, t, t, h + t);
        b.box(w / 2, 0, 0, t, t, h + t);
        b.transform(null);
        // Temple arm back to the ear.
        b.beam(s * 0.13, y + 0.012, faceZ(0.13, 0) + 0.014, s * (HEAD_RX + 0.008), y + 0.012, 0.0, 0.012);
      }
      // Bridge.
      b.box(0, y + 0.008, faceZ(0.03, 0) + 0.028, 0.07, 0.013, 0.013);
      b.edgeScale(1);
      return;
    }
  }
}

/* ------------------------------------------------------------------ */
/* Body                                                                */
/* ------------------------------------------------------------------ */

interface Palette {
  skin: number;
  top: number;
  topShade: number;
  bottom: number;
  trim: number;
}

const BODY_POWER = 3.4;

function torsoRings(d: BuildDims, hemY: number, flare = 1): Ring[] {
  const waistX = 0.158 * d.w * (1 + d.belly);
  const waistZ = 0.108 * d.d * (1 + 1.5 * d.belly);
  const chestX = 0.2 * d.w;
  const chestZ = 0.122 * d.d;
  return [
    // The hem hangs outside the hips: narrower, the shorts would cut through the shirt.
    [hemY, waistX * 1.1 * flare, waistZ * 1.13 * flare],
    [0.93, waistX, waistZ],
    [1.03, waistX + (chestX - waistX) * 0.62, waistZ + (chestZ - waistZ) * 0.62],
    [1.1, chestX, chestZ],
    [1.215, 0.212 * d.w, 0.116 * d.d],
    [1.262, 0.13 * d.w, 0.09 * d.d],
  ];
}

/** Forward surface of the torso at a height (for things pinned to the chest). */
function chestZ(d: BuildDims, y: number): number {
  const rings = torsoRings(d, 0.8);
  for (let i = 0; i < rings.length - 1; i++) {
    if (y <= rings[i + 1][0]) {
      const t = Math.max(0, (y - rings[i][0]) / (rings[i + 1][0] - rings[i][0]));
      return (rings[i][2] + (rings[i + 1][2] - rings[i][2]) * t) * 0.955;
    }
  }
  return rings[rings.length - 1][2];
}

function buildTorso(b: MeshBuilder, l: ResolvedLook, d: BuildDims, p: Palette): void {
  const outfit = l.outfit;
  b.setBone(B_SPINE);

  // Neck.
  b.material(MAT_SKIN);
  b.color(shade(p.skin, 0.93));
  b.loft(
    [
      [1.22, 0.072, 0.068],
      [1.32, 0.066, 0.064],
    ],
    { sides: 6, phase: 0, capBottom: false, capTop: false },
  );

  const hemY = outfit === 'kit' ? 0.8 : outfit === 'elder' ? 0.82 : 0.745;
  b.material(MAT_CLOTH);
  b.color(p.top);
  // A loose shirt worn over trousers flares a little, so the thighs stay under it.
  b.loft(torsoRings(d, hemY, outfit === 'casual' ? 1.05 : 1), {
    sides: 8,
    power: BODY_POWER,
    colors: outfit === 'kit' ? [p.top, p.top, p.topShade, p.top, p.top] : undefined,
  });

  if (outfit === 'coach') {
    // Raised tracksuit collar, zip, whistle on a lanyard.
    b.color(p.top);
    b.loft(
      [
        [1.245, 0.1, 0.09],
        [1.318, 0.088, 0.082],
      ],
      { sides: 8, capTop: false, capBottom: false },
    );
    const hem = torsoRings(d, hemY)[0];
    b.color(p.trim);
    b.loft(
      [
        [hemY - 0.004, hem[1] * 1.03, hem[2] * 1.04],
        [hemY + 0.04, hem[1] * 1.025, hem[2] * 1.035],
      ],
      { sides: 8, power: BODY_POWER },
    );
    b.edgeScale(0);
    b.beam(0, 0.76, chestZ(d, 0.8) + 0.004, 0, 0.93, chestZ(d, 0.93) + 0.004, 0.018, 0.01);
    b.beam(0, 0.93, chestZ(d, 0.93) + 0.004, 0, 1.1, chestZ(d, 1.1) + 0.004, 0.018, 0.01);
    b.beam(0, 1.1, chestZ(d, 1.1) + 0.004, 0, 1.23, chestZ(d, 1.215) + 0.002, 0.018, 0.01);
    b.color(CREAM);
    for (const s of [-1, 1]) {
      b.beam(s * 0.085, 1.262, 0.07, s * 0.012, 1.09, chestZ(d, 1.09) + 0.01, 0.01);
    }
    b.color(KUNYIT);
    b.box(0, 1.075, chestZ(d, 1.075) + 0.018, 0.05, 0.036, 0.026);
    b.edgeScale(1);
  } else if (outfit === 'casual') {
    // Polo collar and placket.
    b.color(shade(p.top, luminance(p.top) > 0.75 ? 0.82 : 1.25));
    b.loft(
      [
        [1.25, 0.105, 0.094],
        [1.29, 0.084, 0.078],
      ],
      { sides: 8, capTop: false, capBottom: false },
    );
    b.edgeScale(0);
    b.beam(0, 1.12, chestZ(d, 1.12) + 0.003, 0, 1.25, chestZ(d, 1.215) + 0.001, 0.026, 0.008);
    b.edgeScale(1);
  } else if (outfit === 'elder') {
    // Round neckline with a short placket (baju kurung / baju Melayu).
    b.color(p.topShade);
    b.loft(
      [
        [1.255, 0.098, 0.088],
        [1.282, 0.082, 0.076],
      ],
      { sides: 8, capTop: false, capBottom: false },
    );
    b.edgeScale(0);
    b.beam(0, 1.14, chestZ(d, 1.14) + 0.003, 0, 1.255, chestZ(d, 1.215) + 0.001, 0.022, 0.008);
    b.edgeScale(1);
  } else {
    // Jersey: collar trim and a small crest on the left chest.
    b.color(p.trim);
    b.loft(
      [
        [1.255, 0.096, 0.086],
        [1.284, 0.082, 0.076],
      ],
      { sides: 8, capTop: false, capBottom: false },
    );
    b.edgeScale(0);
    b.box(0.088 * d.w, 1.135, chestZ(d, 1.135) + 0.002, 0.044, 0.05, 0.012);
    b.edgeScale(1);
  }
}

function buildHips(b: MeshBuilder, l: ResolvedLook, d: BuildDims, p: Palette): void {
  // Under a long tunic the hips are its colour: a sliver of them shows at the waist.
  b.setBone(B_HIPS).material(MAT_CLOTH).color(l.outfit === 'elder' ? p.top : p.bottom);
  b.loft(
    [
      [0.7, 0.15 * d.w, 0.1 * d.d],
      [0.745, 0.17 * d.w * (1 + 0.5 * d.belly), 0.116 * d.d * (1 + d.belly)],
      [0.85, 0.15 * d.w * (1 + d.belly), 0.1 * d.d * (1 + 1.5 * d.belly)],
    ],
    { sides: 8, power: BODY_POWER, edges: [0, 1, 0] },
  );

  if (l.outfit === 'elder') {
    // Long tunic over the hips, down to mid thigh.
    b.color(p.top);
    b.loft(
      [
        [0.5, 0.236 * d.w, 0.158 * d.d],
        [0.54, 0.233 * d.w, 0.156 * d.d],
        [0.74, 0.21 * d.w, 0.14 * d.d],
        [0.87, 0.17 * d.w * (1 + d.belly), 0.117 * d.d * (1 + 1.5 * d.belly)],
      ],
      { sides: 8, power: BODY_POWER, colors: [p.topShade, p.top, p.top], capTop: false },
    );
  }
}

function buildArm(b: MeshBuilder, l: ResolvedLook, d: BuildDims, p: Palette, side: 1 | -1): void {
  const x = side * d.shoulderX;
  const g = d.limb;
  const long = l.outfit === 'elder' || l.outfit === 'coach';
  const upper = side === 1 ? B_ARM_L : B_ARM_R;
  const fore = side === 1 ? B_FORE_L : B_FORE_R;

  b.setBone(upper).material(MAT_CLOTH);
  if (long) {
    b.color(p.top);
    b.loft(
      [
        [0.93, 0.055 * g, 0.058 * g, x],
        [0.965, 0.0564 * g, 0.0593 * g, x],
        [1.2, 0.066 * g, 0.068 * g, x],
        [1.262, 0.04 * g, 0.046 * g, x],
      ],
      { sides: 6, phase: 0, edges: [0] },
    );
  } else {
    // Short sleeve with a cuff, bare arm below.
    b.color(p.top);
    b.loft(
      [
        [1.06, 0.063 * g, 0.066 * g, x],
        [1.085, 0.063 * g, 0.066 * g, x],
        [1.2, 0.066 * g, 0.068 * g, x],
        [1.262, 0.04 * g, 0.046 * g, x],
      ],
      { sides: 6, phase: 0, colors: [l.outfit === 'kit' ? p.trim : p.topShade, p.top, p.top] },
    );
    b.material(MAT_SKIN).color(p.skin);
    b.loft(
      [
        [0.93, 0.046 * g, 0.048 * g, x],
        [0.965, 0.0477 * g, 0.0497 * g, x],
        [1.075, 0.053 * g, 0.055 * g, x],
      ],
      { sides: 6, phase: 0, capTop: false, edges: [0] },
    );
  }

  b.setBone(fore).material(MAT_CLOTH);
  if (long) {
    b.color(p.top);
    b.loft(
      [
        [0.735, 0.047 * g, 0.049 * g, x],
        [0.765, 0.048 * g, 0.05 * g, x],
        [0.935, 0.0546 * g, 0.0566 * g, x],
        [0.97, 0.056 * g, 0.058 * g, x],
      ],
      { sides: 6, phase: 0, colors: [l.outfit === 'coach' ? p.trim : p.topShade, p.top, p.top], edges: [1, 1, 1, 0] },
    );
    if (l.outfit === 'coach') {
      // Stripe down the outside of the sleeve.
      b.color(p.trim).edgeScale(0);
      b.setBone(upper);
      b.beam(x + side * 0.058 * g, 0.95, 0, x + side * 0.068 * g, 1.2, 0, 0.008, 0.03);
      b.setBone(fore);
      b.beam(x + side * 0.05 * g, 0.77, 0, x + side * 0.058 * g, 0.96, 0, 0.008, 0.03);
      b.edgeScale(1);
    }
  } else {
    b.material(MAT_SKIN).color(p.skin);
    b.loft(
      [
        [0.715, 0.038 * g, 0.04 * g, x],
        [0.935, 0.0466 * g, 0.0486 * g, x],
        [0.97, 0.048 * g, 0.05 * g, x],
      ],
      { sides: 6, phase: 0, edges: [0, 1, 0] },
    );
  }

  // Hand: a mitten.
  b.material(MAT_SKIN).color(shade(p.skin, 0.96));
  const hs = Math.sqrt(g);
  b.ellipsoid(x, 0.65, 0.008, 0.05 * hs, 0.08, 0.064 * hs, { sides: 6, bands: 4, phase: 0, profile: 0.6 });
}

function buildLeg(b: MeshBuilder, l: ResolvedLook, d: BuildDims, p: Palette, side: 1 | -1): void {
  const x = side * d.hipX;
  const g = d.limb;
  const fs = Math.sqrt(g);
  const thigh = side === 1 ? B_THIGH_L : B_THIGH_R;
  const shin = side === 1 ? B_SHIN_L : B_SHIN_R;
  const foot = side === 1 ? B_FOOT_L : B_FOOT_R;
  const outfit = l.outfit;

  if (outfit === 'kit') {
    // Shorts leg, bare knee, sock with a turned-down band, boot.
    const hem = colorDistance(p.top, p.bottom) > 0.18 ? p.top : p.trim;
    b.setBone(thigh).material(MAT_CLOTH).color(p.bottom);
    b.loft(
      [
        [0.5, 0.092 * g, 0.097 * g, x],
        [0.528, 0.092 * g, 0.097 * g, x],
        [0.7, 0.0888 * g, 0.0945 * g, x * 0.99],
        [0.8, 0.087 * g, 0.093 * g, x * 0.98],
      ],
      { sides: 6, phase: 0, colors: [hem, p.bottom, p.bottom], edges: [1, 1, 1, 0] },
    );
    b.material(MAT_SKIN).color(p.skin);
    b.loft(
      [
        [0.392, 0.064 * g, 0.067 * g, x],
        [0.43, 0.0673 * g, 0.0706 * g, x],
        [0.52, 0.075 * g, 0.079 * g, x],
      ],
      { sides: 6, phase: 0, capTop: false, edges: [0] },
    );

    b.setBone(shin).color(p.skin);
    b.loft(
      [
        [0.345, 0.058 * g, 0.061 * g, x],
        [0.41, 0.0617 * g, 0.0647 * g, x],
        [0.45, 0.064 * g, 0.067 * g, x],
      ],
      { sides: 6, phase: 0, capBottom: false, edges: [1, 1, 0] },
    );
    const sock = p.top;
    b.material(MAT_CLOTH).color(sock);
    b.loft(
      [
        [0.055, 0.047 * g, 0.05 * g, x],
        [0.2, 0.064 * g, 0.069 * g, x, -0.006],
        [0.33, 0.061 * g, 0.064 * g, x],
        [0.366, 0.063 * g, 0.066 * g, x],
      ],
      { sides: 6, phase: 0, colors: [sock, sock, p.trim], capBottom: false },
    );

    const boot = luminance(p.top) < 0.16 && luminance(p.bottom) < 0.16 ? 0xe9e4d6 : 0x22222c;
    const sole = boot === 0x22222c ? 0xf2ede0 : 0x22222c;
    b.setBone(foot).color(boot);
    b.tbox(
      [
        [0, 0.052 * fs, 0.134, x, 0.05],
        [0.024, 0.058 * fs, 0.138, x, 0.05],
        [0.066, 0.058 * fs, 0.132, x, 0.047],
        [0.092, 0.055 * fs, 0.088, x, 0.006],
        [0.128, 0.054 * g, 0.061 * g, x, -0.008],
      ],
      { colors: [sole, boot, boot, boot] },
    );
    return;
  }

  // Long trousers for the other outfits.
  const wide = outfit === 'elder' ? 1.16 : 1;
  const phase = outfit === 'coach' ? 0.5 : 0;
  // Radius at the top of the thigh: small enough to stay under the top's hem.
  const topR = outfit === 'elder' ? 0.078 : outfit === 'casual' ? 0.066 : 0.074;
  b.setBone(thigh).material(MAT_CLOTH).color(p.bottom);
  b.loft(
    [
      [0.395, 0.073 * g * wide, 0.077 * g * wide, x],
      [0.44, 0.0745 * g * wide, 0.0787 * g * wide, x],
      [0.8, topR * g, (topR + 0.01) * g, x * 0.98],
    ],
    { sides: 6, phase, edges: [0, 1, 0.4] },
  );
  b.setBone(shin);
  b.loft(
    [
      [0.095, 0.064 * g * wide, 0.069 * g * wide, x],
      [0.125, 0.064 * g * wide, 0.069 * g * wide, x],
      [0.405, 0.0726 * g * wide, 0.0767 * g * wide, x],
      [0.45, 0.074 * g * wide, 0.078 * g * wide, x],
    ],
    { sides: 6, phase, colors: [shade(p.bottom, luminance(p.bottom) < 0.2 ? 1.2 : 0.82), p.bottom, p.bottom], edges: [1, 1, 1, 0] },
  );
  if (outfit === 'coach') {
    // Side stripe on the track pants.
    b.color(p.trim).edgeScale(0);
    const k = 0.866;
    b.setBone(thigh);
    b.beam(x + side * (0.073 * g * k + 0.002), 0.41, 0, x * 0.98 + side * (topR * g * k + 0.002), 0.79, 0, 0.008, 0.032);
    b.setBone(shin);
    b.beam(x + side * (0.064 * g * k + 0.002), 0.13, 0, x + side * (0.074 * g * k + 0.002), 0.44, 0, 0.008, 0.032);
    b.edgeScale(1);
  }

  b.setBone(foot);
  if (outfit === 'elder') {
    // Sandals: sole, bare foot, one strap.
    b.color(0x3a2a20);
    b.tbox([
      [0, 0.055 * fs, 0.13, x, 0.046],
      [0.02, 0.055 * fs, 0.13, x, 0.046],
    ]);
    b.material(MAT_SKIN).color(p.skin);
    b.tbox([
      [0.02, 0.044 * fs, 0.112, x, 0.044],
      [0.058, 0.042 * fs, 0.1, x, 0.036],
      [0.11, 0.038 * fs, 0.045, x, -0.008],
    ]);
    b.material(MAT_CLOTH).color(0x3a2a20).edgeScale(0);
    b.box(x, 0.052, 0.075, 0.1 * fs, 0.02, 0.034);
    b.edgeScale(1);
  } else {
    // Trainers.
    const upper = outfit === 'coach' ? 0xf2ede0 : 0xe9e4d6;
    const sole = outfit === 'coach' ? 0x22222c : 0x6b4a2f;
    b.color(upper);
    b.tbox(
      [
        [0, 0.052 * fs, 0.134, x, 0.05],
        [0.026, 0.058 * fs, 0.138, x, 0.05],
        [0.068, 0.057 * fs, 0.13, x, 0.046],
        [0.108, 0.053 * fs, 0.074, x, -0.004],
      ],
      { colors: [sole, upper, upper] },
    );
  }
}

/* ------------------------------------------------------------------ */
/* Whole character                                                     */
/* ------------------------------------------------------------------ */

export function buildCharacterGeometry(l: ResolvedLook): THREE.BufferGeometry {
  const d = BUILD_DIMS[l.build];
  const close = colorDistance(l.kit, l.shorts) < 0.18;
  const p: Palette = {
    skin: l.skin,
    top: l.kit,
    topShade: luminance(l.kit) < 0.25 ? mixColor(l.kit, 0xffffff, 0.18) : shade(l.kit, 0.82),
    bottom: l.shorts,
    trim: l.outfit === 'coach' ? WHITE : close ? (luminance(l.kit) < 0.45 ? WHITE : INK) : l.shorts,
  };

  const b = new MeshBuilder();
  buildHips(b, l, d, p);
  buildTorso(b, l, d, p);
  buildArm(b, l, d, p, 1);
  buildArm(b, l, d, p, -1);
  buildLeg(b, l, d, p, 1);
  buildLeg(b, l, d, p, -1);
  buildHead(b, l);

  // Smooth normals for the cel bands (limbs are six-sided: 60 degrees between faces), caps
  // and box edges stay sharp. The hull offsets and the shading classes ride along.
  const geo = b.build({ skinned: true, smooth: SMOOTH_ANGLE, hull: true, matId: true });
  // Generous fixed bounds: the pose moves the body well outside the rest shape.
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.9, 0), 1.7);
  return geo;
}
