/**
 * The character model made in Blender (art/character.blend), unpacked and dressed.
 *
 * modelData.ts holds every piece once: the head, each outfit, hair style and accessory, at two
 * levels of detail, with a colour slot per vertex instead of a colour. dressModel() picks the
 * pieces a look needs, paints the slots, bends the body to the build and mirrors the limbs.
 */
import * as THREE from 'three';
import { MODEL, MODEL_DATA } from './modelData';
import { BUILD_DIMS, MODEL_BONES, type BuildDims } from './skeleton';

/** Bytes per vertex in the packed data: position, normal, outline, slot, shade, edge, bones, weights. */
const STRIDE_BYTES = 6 + 3 + 3 + 1 + 1 + 1 + 4 + 4;

interface Piece {
  vertices: number;
  position: Int16Array;
  normal: Int8Array;
  hull: Int8Array;
  slot: Uint8Array;
  shade: Uint8Array;
  edge: Uint8Array;
  bones: Uint8Array;
  weights: Uint8Array;
  index: Uint16Array;
}

/** What a colour slot is painted with. */
export interface Paint {
  /** Linear RGB. */
  color: THREE.Color;
  /** Shading class, see MAT_* in cel.ts. */
  material: number;
  /** How much of the baked corner shade shows, per channel. */
  shade: readonly [number, number, number];
}

let raw: ArrayBuffer | null = null;
const pieces = new Map<string, Piece>();

function unpack(): ArrayBuffer {
  if (raw) return raw;
  const text = atob(MODEL_DATA);
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) bytes[i] = text.charCodeAt(i);
  raw = bytes.buffer;
  return raw;
}

function piece(name: string, level: number): Piece {
  const key = `${name}|${level}`;
  let p = pieces.get(key);
  if (p) return p;
  const part = MODEL.parts[name];
  if (!part) throw new Error(`[art] the model has no part called ${name}`);
  const [at, n, count] = part.detail[level];
  const buffer = unpack();
  const o = at;
  p = {
    vertices: n,
    position: new Int16Array(buffer, o, n * 3),
    normal: new Int8Array(buffer, o + n * 6, n * 3),
    hull: new Int8Array(buffer, o + n * 9, n * 3),
    slot: new Uint8Array(buffer, o + n * 12, n),
    shade: new Uint8Array(buffer, o + n * 13, n),
    edge: new Uint8Array(buffer, o + n * 14, n),
    bones: new Uint8Array(buffer, o + n * 15, n * 4),
    weights: new Uint8Array(buffer, o + n * 19, n * 4),
    index: new Uint16Array(buffer, o + n * STRIDE_BYTES + ((n * STRIDE_BYTES) & 1), count),
  };
  pieces.set(key, p);
  return p;
}

/** Names of the colour slots, in the order of the indices in the data. */
export const SLOTS: readonly string[] = MODEL.slots;

/** Bone on the other side of the body. */
const OTHER_SIDE = MODEL_BONES.map((name) => {
  const other = name.endsWith('.L') ? name.replace('.L', '.R') : name.replace('.R', '.L');
  return MODEL_BONES.indexOf(other);
});

const smooth = (x: number, a: number, b: number): number => {
  let t = (x - a) / (b - a);
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return t * t * (3 - 2 * t);
};

/** Scale and sideways shift of the flesh round a bone for a build: [scale x, scale z, old axis, new axis]. */
const bend = new Float32Array(4);
function bendFor(bone: string, y: number, d: BuildDims): void {
  const side = bone.endsWith('.L') ? 1 : bone.endsWith('.R') ? -1 : 0;
  const base = BUILD_DIMS.normal;
  if (bone.startsWith('arm') || bone.startsWith('fore')) {
    bend[0] = bend[1] = d.limb;
    bend[2] = side * base.shoulderX;
    bend[3] = side * d.shoulderX;
  } else if (side !== 0) {
    bend[0] = bend[1] = bone.startsWith('foot') ? Math.sqrt(d.limb) : d.limb;
    bend[2] = side * base.hipX;
    bend[3] = side * d.hipX;
  } else if (bone === 'hips' || bone === 'spine') {
    // Wider and deeper, most of all round the belly, hardly at the neck.
    const neck = 1 - 0.75 * smooth(y, 1.28, 1.4);
    const g = (y - 0.94) / 0.15;
    const belly = d.belly * Math.exp(-g * g);
    bend[0] = (1 + (d.w - 1) * neck) * (1 + belly);
    bend[1] = (1 + (d.d - 1) * neck) * (1 + 1.5 * belly);
    bend[2] = bend[3] = 0;
  } else {
    bend[0] = bend[1] = 1;
    bend[2] = bend[3] = 0;
  }
}

/**
 * One geometry from a list of parts. `paint` has one entry per slot of SLOTS. Level 0 is the
 * detailed model, level 1 the light one.
 *
 * Triangles that carry an outline come first and form group 0. The rest (eyes, mouth, linings)
 * are group 1, which the outline mesh leaves out by having a list of one material.
 */
export function dressModel(parts: readonly string[], paint: readonly Paint[], dims: BuildDims, level: number): THREE.BufferGeometry {
  let vertices = 0;
  let indices = 0;
  for (const name of parts) {
    const p = piece(name, level);
    const k = MODEL.parts[name].mirror ? 2 : 1;
    vertices += p.vertices * k;
    indices += p.index.length * k;
  }
  const position = new Float32Array(vertices * 3);
  // Four components each, so that every attribute starts on a multiple of four bytes.
  const normal = new Int8Array(vertices * 4);
  const hull = new Int8Array(vertices * 4);
  const color = new Uint16Array(vertices * 4);
  const bones = new Uint8Array(vertices * 4);
  const weights = new Uint8Array(vertices * 4);
  const mats = new Float32Array(vertices);
  const index = new Uint16Array(indices);
  const plain = dims === BUILD_DIMS.normal;
  const inv = 1 / MODEL.scale;
  let v = 0;
  let q = 0;
  let end = indices;

  for (const name of parts) {
    const p = piece(name, level);
    for (let side = 1; side >= (MODEL.parts[name].mirror ? -1 : 1); side -= 2) {
      const first = v;
      for (let i = 0; i < p.vertices; i++, v++) {
        const i3 = i * 3, i4 = i * 4, v3 = v * 3, v4 = v * 4;
        let x = p.position[i3] * inv * side;
        const y = p.position[i3 + 1] * inv;
        let z = p.position[i3 + 2] * inv;
        let nx = p.normal[i3] * side, nz = p.normal[i3 + 2];
        let hx = p.hull[i3] * side, hz = p.hull[i3 + 2];
        const ny = p.normal[i3 + 1], hy = p.hull[i3 + 1];
        for (let k = 0; k < 4; k++) {
          bones[v4 + k] = side > 0 ? p.bones[i4 + k] : OTHER_SIDE[p.bones[i4 + k]];
          weights[v4 + k] = p.weights[i4 + k];
        }
        if (!plain) {
          let bx = 0, bz = 0, sx = 0, sz = 0;
          for (let k = 0; k < 4; k++) {
            const w = weights[v4 + k] / 255;
            if (w === 0) continue;
            bendFor(MODEL_BONES[bones[v4 + k]], y, dims);
            bx += w * (bend[3] + (x - bend[2]) * bend[0]);
            bz += w * z * bend[1];
            sx += w * bend[0];
            sz += w * bend[1];
          }
          x = bx;
          z = bz;
          nx /= sx; nz /= sz;
          hx /= sx; hz /= sz;
        }
        position[v3] = x;
        position[v3 + 1] = y;
        position[v3 + 2] = z;
        const nl = 127 / (Math.hypot(nx, ny, nz) || 1);
        normal[v4] = Math.round(nx * nl);
        normal[v4 + 1] = Math.round(ny * nl);
        normal[v4 + 2] = Math.round(nz * nl);
        const hl = 127 / (Math.hypot(hx, hy, hz) || 1);
        hull[v4] = Math.round(hx * hl);
        hull[v4 + 1] = Math.round(hy * hl);
        hull[v4 + 2] = Math.round(hz * hl);
        hull[v4 + 3] = Math.min(127, Math.round((p.edge[i] / 200) * 127));
        const c = paint[p.slot[i]];
        const dark = 1 - p.shade[i] / 255;
        color[v4] = Math.round(65535 * c.color.r * (1 - c.shade[0] * dark));
        color[v4 + 1] = Math.round(65535 * c.color.g * (1 - c.shade[1] * dark));
        color[v4 + 2] = Math.round(65535 * c.color.b * (1 - c.shade[2] * dark));
        color[v4 + 3] = 65535;
        mats[v] = c.material;
      }
      const n = p.index.length;
      for (let i = 0; i < n; i += 3) {
        // A mirrored triangle turns inside out: swap two corners.
        const a = p.index[i], b = p.index[i + (side > 0 ? 1 : 2)], c = p.index[i + (side > 0 ? 2 : 1)];
        const lined = p.edge[a] + p.edge[b] + p.edge[c] > 0;
        if (!lined) end -= 3;
        const at = lined ? q : end;
        index[at] = first + a;
        index[at + 1] = first + b;
        index[at + 2] = first + c;
        if (lined) q += 3;
      }
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setIndex(new THREE.BufferAttribute(index, 1));
  geo.addGroup(0, q, 0);
  geo.addGroup(q, indices - q, 1);
  geo.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normal, 4, true));
  geo.setAttribute('color', new THREE.BufferAttribute(color, 4, true));
  geo.setAttribute('skinIndex', new THREE.BufferAttribute(bones, 4));
  geo.setAttribute('skinWeight', new THREE.BufferAttribute(weights, 4, true));
  geo.setAttribute('aKbMat', new THREE.BufferAttribute(mats, 1));
  geo.setAttribute('aKbHull', new THREE.BufferAttribute(hull, 4, true));
  // Generous fixed bounds: the pose moves the body well outside the rest shape.
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.9, 0), 1.7);
  return geo;
}
