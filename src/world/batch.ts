/**
 * Geometry batcher for the static town.
 *
 * Every part (box, cylinder, roof, quad ...) is transformed on the CPU and appended to
 * one bucket per material, so the whole town ends up as a few dozen merged meshes:
 * one draw call per material instead of one per prop.
 *
 * A material is a colour plus what the surface is made of. A part that does not say takes
 * the material its colour stands for (see surfaces.ts), and casts a shadow or not as that
 * material does.
 */
import * as THREE from 'three';
import type { Surface } from '../core/contracts';
import { mat, type MatOptions } from '../core/gfx';
import { castsShadow, surfaceOf } from './surfaces';

export interface PartOpts {
  /** Rotation about Y, applied around the part's own centre. */
  ry?: number;
  rx?: number;
  rz?: number;
  /** Casts a shadow. Default: as its material does (castsShadow in surfaces.ts). */
  cast?: boolean;
  /** Options for mat(): the surface when it is not the colour's own, unlit, transparent, glow ... */
  mat?: MatOptions;
  /** Cylinders only: leave the caps off. */
  open?: boolean;
  /** Cylinders only: leave the bottom cap off. Turned with rx or rz, the top cap faces +z or -x. */
  oneCap?: boolean;
  /**
   * Far backdrop: drawn before every other see-through thing, so nets and windows
   * in front of it are not painted over.
   */
  back?: boolean;
}

/** A rectangle of the sign atlas, in UV space. */
export interface SignCell {
  u0: number;
  v0: number;
  u1: number;
  v1: number;
}

interface Template {
  pos: ArrayLike<number>;
  nrm: ArrayLike<number>;
  idx: ArrayLike<number>;
}

interface Bucket {
  /** Readable name for the budget script: colour, surface, flags. */
  label: string;
  material: THREE.Material;
  cast: boolean;
  back: boolean;
  pos: number[];
  nrm: number[];
  uv: number[] | null;
  idx: number[];
}

export interface BatchStats {
  meshes: number;
  triangles: number;
  /** Meshes and triangles the shadow pass draws as well. */
  casters: number;
  castTriangles: number;
}

function toTemplate(geo: THREE.BufferGeometry): Template {
  const pos = geo.getAttribute('position').array as ArrayLike<number>;
  const nrm = geo.getAttribute('normal').array as ArrayLike<number>;
  let idx: ArrayLike<number>;
  if (geo.index) {
    idx = geo.index.array as ArrayLike<number>;
  } else {
    const n = pos.length / 3;
    const a: number[] = [];
    for (let i = 0; i < n; i++) a.push(i);
    idx = a;
  }
  const tpl = { pos: Array.from(pos), nrm: Array.from(nrm), idx: Array.from(idx) };
  geo.dispose();
  return tpl;
}

/** Build a flat-shaded template from triangles given as 9 numbers each. */
function trisToTemplate(tris: number[][]): Template {
  const pos: number[] = [];
  const nrm: number[] = [];
  const idx: number[] = [];
  for (const t of tris) {
    const ux = t[3] - t[0];
    const uy = t[4] - t[1];
    const uz = t[5] - t[2];
    const vx = t[6] - t[0];
    const vy = t[7] - t[1];
    const vz = t[8] - t[2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l;
    ny /= l;
    nz /= l;
    const base = pos.length / 3;
    for (let i = 0; i < 9; i++) pos.push(t[i]);
    for (let i = 0; i < 3; i++) nrm.push(nx, ny, nz);
    idx.push(base, base + 1, base + 2);
  }
  return { pos, nrm, idx };
}

/** Unit gable roof: base 1 x 1 on y = 0, ridge along X at y = 1. No underside. */
const ROOF_TPL = trisToTemplate([
  // north slope
  [-0.5, 0, -0.5, -0.5, 1, 0, 0.5, 1, 0],
  [-0.5, 0, -0.5, 0.5, 1, 0, 0.5, 0, -0.5],
  // south slope
  [-0.5, 0, 0.5, 0.5, 0, 0.5, 0.5, 1, 0],
  [-0.5, 0, 0.5, 0.5, 1, 0, -0.5, 1, 0],
  // gables
  [-0.5, 0, -0.5, -0.5, 0, 0.5, -0.5, 1, 0],
  [0.5, 0, -0.5, 0.5, 1, 0, 0.5, 0, 0.5],
]);

/** Unit quad lying on the ground (y = 0), facing up. */
const FLAT_TPL = trisToTemplate([
  [-0.5, 0, -0.5, -0.5, 0, 0.5, 0.5, 0, 0.5],
  [-0.5, 0, -0.5, 0.5, 0, 0.5, 0.5, 0, -0.5],
]);

/** Unit upright quad in the XY plane, facing +Z. */
const PANEL_TPL = trisToTemplate([
  [-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0],
  [-0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0],
]);

const UP = new THREE.Vector3(0, 1, 0);

/** A part whose foot is at or below this height stands on the ground: its underside is left out. */
const ON_GROUND = 0.01;

/** Leave out triangles [from, to) of a template. Zero or less counts back from the end. */
function without(t: Template, from: number, to: number): Template {
  const n = t.idx.length / 3;
  if (from < 0) from += n;
  if (to <= 0) to += n;
  const idx: number[] = [];
  for (let i = 0; i < t.idx.length; i++) if (i < from * 3 || i >= to * 3) idx.push(t.idx[i]);
  return compact({ pos: t.pos, nrm: t.nrm, idx });
}

/** Drop the vertices no triangle uses. */
function compact(t: Template): Template {
  const pos: number[] = [];
  const nrm: number[] = [];
  const idx: number[] = [];
  const moved = new Map<number, number>();
  for (let i = 0; i < t.idx.length; i++) {
    const from = t.idx[i];
    let to = moved.get(from);
    if (to === undefined) {
      to = pos.length / 3;
      moved.set(from, to);
      for (let a = 0; a < 3; a++) {
        pos.push(t.pos[from * 3 + a]);
        nrm.push(t.nrm[from * 3 + a]);
      }
    }
    idx.push(to);
  }
  return { pos, nrm, idx };
}

export class Batcher {
  private buckets = new Map<string, Bucket>();
  private templates = new Map<string, Template>();
  private m4 = new THREE.Matrix4();
  private n3 = new THREE.Matrix3();
  private p = new THREE.Vector3();
  private q = new THREE.Quaternion();
  private s = new THREE.Vector3();
  private e = new THREE.Euler();
  private v = new THREE.Vector3();
  private signBucket: Bucket | null = null;
  private litSignBucket: Bucket | null = null;
  triangles = 0;

  private bucket(color: number, o?: PartOpts): Bucket {
    const mo = o?.mat;
    const unlit = mo?.unlit === true;
    const seeThrough = mo?.transparent === true;
    // Unlit parts have no surface. A see-through sheet (fence mesh, net) is too thin to carry detail.
    const surface: Surface | undefined = unlit ? undefined : (mo?.surface ?? (seeThrough ? 'plain' : surfaceOf(color)));
    // See-through and unlit parts never cast; everything else follows its material unless told otherwise.
    const cast = unlit || seeThrough || surface === undefined ? false : (o?.cast ?? castsShadow(color, surface));
    // Everything that makes a different material, or a different mesh, is part of the key.
    const key =
      color +
      '|' +
      (surface ?? '-') +
      '|' +
      `${unlit ? 1 : 0}${seeThrough ? 1 : 0}${mo?.doubleSide ? 1 : 0}${mo?.flat === false ? 0 : 1}|${mo?.opacity ?? 1}|${mo?.emissive ?? -1}|${mo?.emissiveIntensity ?? 1}|${mo?.roughness ?? -1}|${mo?.metalness ?? -1}` +
      '|' +
      (cast ? 1 : 0) +
      (o?.back ? '|back' : '');
    let b = this.buckets.get(key);
    if (!b) {
      const opts: MatOptions = surface === undefined ? { ...mo } : { ...mo, surface };
      const label =
        '#' +
        color.toString(16).padStart(6, '0') +
        ' ' +
        (surface ?? 'unlit') +
        (seeThrough ? ` see-through ${mo?.opacity ?? 1}` : '') +
        (mo?.emissive !== undefined ? ` glow x${mo.emissiveIntensity ?? 1}` : '') +
        (mo?.roughness !== undefined ? ` rough ${mo.roughness}` : '') +
        (cast ? ' CAST' : '') +
        (o?.back ? ' back' : '');
      b = { label, material: mat(color, opts), cast, back: o?.back === true, pos: [], nrm: [], uv: null, idx: [] };
      this.buckets.set(key, b);
    }
    return b;
  }

  private tpl(key: string, make: () => THREE.BufferGeometry, drop?: readonly [number, number]): Template {
    let t = this.templates.get(key);
    if (!t) {
      t = toTemplate(make());
      if (drop) t = without(t, drop[0], drop[1]);
      this.templates.set(key, t);
    }
    return t;
  }

  private setMatrix(x: number, y: number, z: number, sx: number, sy: number, sz: number, o?: PartOpts): void {
    this.p.set(x, y, z);
    if (o && (o.ry || o.rx || o.rz)) {
      this.e.set(o.rx ?? 0, o.ry ?? 0, o.rz ?? 0, 'YXZ');
      this.q.setFromEuler(this.e);
    } else {
      this.q.identity();
    }
    this.s.set(sx, sy, sz);
    this.m4.compose(this.p, this.q, this.s);
  }

  private put(t: Template, b: Bucket): void {
    const e = this.m4.elements;
    this.n3.getNormalMatrix(this.m4);
    const n = this.n3.elements;
    const base = b.pos.length / 3;
    const p = t.pos;
    const q = t.nrm;
    for (let i = 0; i < p.length; i += 3) {
      const x = p[i];
      const y = p[i + 1];
      const z = p[i + 2];
      b.pos.push(
        e[0] * x + e[4] * y + e[8] * z + e[12],
        e[1] * x + e[5] * y + e[9] * z + e[13],
        e[2] * x + e[6] * y + e[10] * z + e[14],
      );
      const ax = n[0] * q[i] + n[3] * q[i + 1] + n[6] * q[i + 2];
      const ay = n[1] * q[i] + n[4] * q[i + 1] + n[7] * q[i + 2];
      const az = n[2] * q[i] + n[5] * q[i + 1] + n[8] * q[i + 2];
      const l = Math.hypot(ax, ay, az) || 1;
      b.nrm.push(ax / l, ay / l, az / l);
    }
    const idx = t.idx;
    for (let i = 0; i < idx.length; i++) b.idx.push(idx[i] + base);
    this.triangles += idx.length / 3;
  }

  /** Box centred on (x, y, z). */
  box(color: number, x: number, y: number, z: number, sx: number, sy: number, sz: number, o?: PartOpts): void {
    this.setMatrix(x, y, z, sx, sy, sz, o);
    const grounded = y - sy / 2 <= ON_GROUND && !o?.rx && !o?.rz;
    // BoxGeometry lists its faces as +x, -x, +y, -y, +z, -z, two triangles each.
    const t = grounded
      ? this.tpl('box|ground', () => new THREE.BoxGeometry(1, 1, 1), [6, 8])
      : this.tpl('box', () => new THREE.BoxGeometry(1, 1, 1));
    this.put(t, this.bucket(color, o));
  }

  /** Box standing on height y0. */
  boxB(color: number, x: number, y0: number, z: number, sx: number, sy: number, sz: number, o?: PartOpts): void {
    this.box(color, x, y0 + sy / 2, z, sx, sy, sz, o);
  }

  /** Upright cylinder (or cone frustum) standing on height y0. */
  cyl(
    color: number,
    x: number,
    y0: number,
    z: number,
    rTop: number,
    rBottom: number,
    h: number,
    seg: number,
    o?: PartOpts,
  ): void {
    const open = o?.open ?? false;
    const wideTop = rTop > rBottom;
    const r = wideTop ? rTop : rBottom;
    const ratio = r > 0 ? (wideTop ? rBottom : rTop) / r : 1;
    // One cap is enough for a wheel, and for anything standing on the ground.
    const oneCap = !open && (o?.oneCap === true || (y0 <= ON_GROUND && !o?.rx && !o?.rz));
    const key = `cyl|${wideTop ? 't' : 'b'}|${ratio.toFixed(3)}|${seg}|${open ? 1 : oneCap ? 2 : 0}`;
    const t = this.tpl(
      key,
      () =>
        wideTop
          ? new THREE.CylinderGeometry(1, ratio, 1, seg, 1, open)
          : new THREE.CylinderGeometry(ratio, 1, 1, seg, 1, open),
      // The bottom cap is the last fan in the index.
      oneCap ? [-seg, 0] : undefined,
    );
    this.setMatrix(x, y0 + h / 2, z, r, h, r, o);
    this.put(t, this.bucket(color, o));
  }

  /** Cylinder between two points (poles, arms, strings, tilted trunks). */
  strut(
    color: number,
    ax: number,
    ay: number,
    az: number,
    bx: number,
    by: number,
    bz: number,
    r: number,
    seg = 4,
    o?: PartOpts,
  ): void {
    const key = `cyl|b|1.000|${seg}|1`;
    const t = this.tpl(key, () => new THREE.CylinderGeometry(1, 1, 1, seg, 1, true));
    this.v.set(bx - ax, by - ay, bz - az);
    const len = this.v.length();
    if (len < 1e-5) return;
    this.v.multiplyScalar(1 / len);
    this.q.setFromUnitVectors(UP, this.v);
    this.p.set((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2);
    this.s.set(r, len, r);
    this.m4.compose(this.p, this.q, this.s);
    this.put(t, this.bucket(color, o));
  }

  /** Squashable low-poly blob (tree crowns, bushes, domes). Centred on (x, y, z). */
  blob(
    color: number,
    x: number,
    y: number,
    z: number,
    rx: number,
    ry: number,
    rz: number,
    detail = 0,
    o?: PartOpts,
  ): void {
    const t = this.tpl(`ico|${detail}`, () => new THREE.IcosahedronGeometry(1, detail));
    this.setMatrix(x, y, z, rx, ry, rz, o);
    this.put(t, this.bucket(color, o));
  }

  /** Gable roof standing on height y0. The ridge runs along X, or along Z when alongZ. */
  roof(
    color: number,
    x: number,
    y0: number,
    z: number,
    sx: number,
    h: number,
    sz: number,
    alongZ = false,
    o?: PartOpts,
  ): void {
    if (alongZ) {
      this.p.set(x, y0, z);
      this.e.set(0, Math.PI / 2, 0, 'YXZ');
      this.q.setFromEuler(this.e);
      this.s.set(sz, h, sx);
      this.m4.compose(this.p, this.q, this.s);
    } else {
      this.setMatrix(x, y0, z, sx, h, sz, o);
    }
    this.put(ROOF_TPL, this.bucket(color, o));
  }

  /** Flat ground rectangle at height y, facing up. */
  flat(color: number, xa: number, za: number, xb: number, zb: number, y: number, o?: PartOpts): void {
    this.setMatrix((xa + xb) / 2, y, (za + zb) / 2, Math.abs(xb - xa), 1, Math.abs(zb - za), o);
    this.put(FLAT_TPL, this.bucket(color, o));
  }

  /** Flat ground disc or ring at height y. */
  ring(color: number, x: number, y: number, z: number, rIn: number, rOut: number, seg = 20, o?: PartOpts): void {
    const ratio = rOut > 0 ? rIn / rOut : 0;
    const key = `ring|${ratio.toFixed(3)}|${seg}`;
    const t = this.tpl(key, () => {
      const g = ratio > 0.001 ? new THREE.RingGeometry(ratio, 1, seg) : new THREE.CircleGeometry(1, seg);
      g.rotateX(-Math.PI / 2);
      return g;
    });
    this.setMatrix(x, y, z, rOut, 1, rOut);
    this.put(t, this.bucket(color, o));
  }

  /** Upright single-sided rectangle centred on (x, y, z), facing +Z before ry (windows, doors, paint). */
  panel(color: number, x: number, y: number, z: number, w: number, h: number, ry = 0, o?: PartOpts): void {
    this.p.set(x, y, z);
    this.e.set(0, ry, 0, 'YXZ');
    this.q.setFromEuler(this.e);
    this.s.set(w, h, 1);
    this.m4.compose(this.p, this.q, this.s);
    this.put(PANEL_TPL, this.bucket(color, o));
  }

  /** Free quad from four corners (counter-clockwise seen from the front), visible from both sides. */
  quad2(color: number, c: readonly number[], o?: PartOpts): void {
    const b = this.bucket(color, o);
    const ux = c[3] - c[0];
    const uy = c[4] - c[1];
    const uz = c[5] - c[2];
    const vx = c[9] - c[0];
    const vy = c[10] - c[1];
    const vz = c[11] - c[2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l;
    ny /= l;
    nz /= l;
    for (let side = 0; side < 2; side++) {
      const base = b.pos.length / 3;
      const f = side === 0 ? 1 : -1;
      for (let i = 0; i < 12; i++) b.pos.push(c[i]);
      for (let i = 0; i < 4; i++) b.nrm.push(nx * f, ny * f, nz * f);
      if (side === 0) b.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
      else b.idx.push(base, base + 2, base + 1, base, base + 3, base + 2);
    }
    this.triangles += 4;
  }

  /** Free triangle visible from both sides (bunting flags). */
  tri2(color: number, c: readonly number[], o?: PartOpts): void {
    const b = this.bucket(color, o);
    const ux = c[3] - c[0];
    const uy = c[4] - c[1];
    const uz = c[5] - c[2];
    const vx = c[6] - c[0];
    const vy = c[7] - c[1];
    const vz = c[8] - c[2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1;
    nx /= l;
    ny /= l;
    nz /= l;
    for (let side = 0; side < 2; side++) {
      const base = b.pos.length / 3;
      const f = side === 0 ? 1 : -1;
      for (let i = 0; i < 9; i++) b.pos.push(c[i]);
      for (let i = 0; i < 3; i++) b.nrm.push(nx * f, ny * f, nz * f);
      if (side === 0) b.idx.push(base, base + 1, base + 2);
      else b.idx.push(base, base + 2, base + 1);
    }
    this.triangles += 2;
  }

  /**
   * Textured sign from the atlas, centred on (x, y, z), facing +Z before ry. Single-sided.
   * `lit`: a light box or a screen, lit from inside, instead of a painted board.
   */
  sign(cell: SignCell, x: number, y: number, z: number, w: number, h: number, ry = 0, lit = false): void {
    let b = lit ? this.litSignBucket : this.signBucket;
    if (!b) {
      b = {
        label: lit ? 'signs, lit from inside' : 'signs, painted',
        material: mat(0xffffff, { surface: 'paint' }),
        cast: false,
        back: false,
        pos: [],
        nrm: [],
        uv: [],
        idx: [],
      };
      if (lit) this.litSignBucket = b;
      else this.signBucket = b;
    }
    this.p.set(x, y, z);
    this.e.set(0, ry, 0, 'YXZ');
    this.q.setFromEuler(this.e);
    this.s.set(w, h, 1);
    this.m4.compose(this.p, this.q, this.s);
    this.put(PANEL_TPL, b);
    // PANEL_TPL is two triangles: (bl, br, tr) and (bl, tr, tl).
    b.uv!.push(cell.u0, cell.v0, cell.u1, cell.v0, cell.u1, cell.v1, cell.u0, cell.v0, cell.u1, cell.v1, cell.u0, cell.v1);
  }

  /** One line per bucket, for the budget check script. */
  summary(): string[] {
    const out: string[] = [];
    const all = [...this.buckets.values()];
    if (this.signBucket) all.push(this.signBucket);
    if (this.litSignBucket) all.push(this.litSignBucket);
    for (const b of all) out.push(`${b.label.padEnd(44)} ${String(b.idx.length / 3).padStart(6)} tris`);
    return out.sort();
  }

  /**
   * Turn every bucket into one merged mesh under `group`.
   * `signMaterial` and `litSignMaterial` are used for the two sign atlas buckets
   * (they fall back to plain white).
   */
  build(group: THREE.Group, signMaterial?: THREE.Material, litSignMaterial?: THREE.Material): BatchStats {
    let meshes = 0;
    let casters = 0;
    let castTriangles = 0;
    const all: Bucket[] = [...this.buckets.values()];
    if (this.signBucket) {
      if (signMaterial) this.signBucket.material = signMaterial;
      all.push(this.signBucket);
    }
    if (this.litSignBucket) {
      if (litSignMaterial) this.litSignBucket.material = litSignMaterial;
      all.push(this.litSignBucket);
    }
    for (const b of all) {
      if (b.idx.length === 0) continue;
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(b.pos), 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(b.nrm), 3));
      if (b.uv) geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(b.uv), 2));
      const count = b.pos.length / 3;
      geo.setIndex(new THREE.BufferAttribute(count > 65535 ? new Uint32Array(b.idx) : new Uint16Array(b.idx), 1));
      geo.computeBoundingSphere();
      geo.computeBoundingBox();
      const mesh = new THREE.Mesh(geo, b.material);
      mesh.castShadow = b.cast;
      mesh.receiveShadow = true;
      if (b.back) mesh.renderOrder = -1;
      mesh.matrixAutoUpdate = false;
      mesh.updateMatrix();
      group.add(mesh);
      meshes++;
      if (b.cast) {
        casters++;
        castTriangles += b.idx.length / 3;
      }
    }
    this.buckets.clear();
    this.signBucket = null;
    this.litSignBucket = null;
    this.templates.clear();
    return { meshes, triangles: this.triangles, casters, castTriangles };
  }
}
