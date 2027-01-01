/**
 * MeshBuilder: assembles one non-indexed BufferGeometry out of simple shapes
 * (boxes, lofted prisms, ellipsoids), each with its own vertex colour and,
 * for characters, the bone it is rigidly skinned to.
 *
 * Everything the Art department draws is built with this, so a whole character,
 * marker or prop is a single mesh and a single draw call.
 *
 * Winding is counter-clockwise seen from outside. Loft rings must be listed from
 * the lowest y to the highest.
 */
import * as THREE from 'three';

/** One cross-section of a loft: [y, radiusX, radiusZ, centreX = 0, centreZ = 0]. */
export type Ring = readonly [number, number, number, number?, number?];

export interface LoftOptions {
  /** Number of sides around. Default 6. */
  sides?: number;
  /** Superellipse exponent. 2 = ellipse, 4 = rounded rectangle. Default 2. */
  power?: number;
  /** Angular offset in fractions of one side. 0.5 puts a flat face toward +Z/-Z. Default 0.5. */
  phase?: number;
  capTop?: boolean;
  capBottom?: boolean;
  /** Colour of each band (ring i to ring i + 1). Missing entries use the current colour. */
  colors?: readonly (number | undefined)[];
  /**
   * Outline width factor of each ring, on top of edgeScale(). Missing entries count as 1.
   * Use 0 on a ring that is buried in another part (an elbow): the outline tapers to nothing
   * there instead of drawing a line across the joint.
   */
  edges?: readonly number[];
}

export interface EllipsoidOptions {
  sides?: number;
  /** Number of latitude bands between phi0 and phi1. Default 6. */
  bands?: number;
  /** Cross-section exponent (see LoftOptions.power). */
  power?: number;
  /** Profile exponent. Below 1 makes the sides fuller and the shape boxier. Default 1. */
  profile?: number;
  /** Latitude range in radians, -PI/2 (bottom) to PI/2 (top). */
  phi0?: number;
  phi1?: number;
  /** Radius multiplier at the very bottom (1 = none). Narrows a chin. */
  taperBottom?: number;
  capTop?: boolean;
  capBottom?: boolean;
  phase?: number;
}

export interface BuildOptions {
  /** Add skinIndex / skinWeight (one bone per vertex). */
  skinned?: boolean;
  /**
   * Smooth the normals: faces that meet at a vertex at less than this angle (degrees) share
   * one normal there. Leave it out for faceted normals. Cel bands need smooth normals, or
   * every facet switches tone on its own.
   */
  smooth?: number;
  /**
   * Add `aKbHull` (vec4): xyz = the offset that pushes the surface out by one unit without
   * opening cracks (the average of every face at that point), w = the outline width factor
   * set with edgeScale(). Used by the inverted-hull outline.
   */
  hull?: boolean;
  /** Add `aKbMat` (float): the shading class set with material(). */
  matId?: boolean;
  /** Four-component colours (vertex alpha). */
  alpha?: boolean;
  /** Leave out the colour attribute (for meshes drawn with a plain material). */
  noColor?: boolean;
}

const SQRT2 = Math.SQRT2;
const _color = new THREE.Color();
const _p = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _up = new THREE.Vector3(0, 1, 0);
const _dir = new THREE.Vector3();
const _scale = new THREE.Vector3(1, 1, 1);

export class MeshBuilder {
  private readonly pos: number[] = [];
  private readonly col: number[] = [];
  private readonly bones: number[] = [];
  private readonly mats: number[] = [];
  private readonly edges: number[] = [];
  private matId = 0;
  private edge = 1;
  private r = 1;
  private g = 1;
  private b = 1;
  private a = 1;
  private bone = 0;
  private matrix: THREE.Matrix4 | null = null;

  /** Number of triangles so far. */
  get triangles(): number {
    return this.pos.length / 9;
  }

  /**
   * Colour for the shapes that follow (sRGB hex; stored in linear working space).
   * `gain` above 1 makes an unlit colour brighter than white can be, so it glows (HDR).
   */
  color(hex: number, alpha = 1, gain = 1): this {
    _color.setHex(hex);
    this.r = _color.r * gain;
    this.g = _color.g * gain;
    this.b = _color.b * gain;
    this.a = alpha;
    return this;
  }

  /** Shading class for the shapes that follow (see MAT_* in cel.ts). Default 0. */
  material(id: number): this {
    this.matId = id;
    return this;
  }

  /** Outline width factor for the shapes that follow. 0 = no outline (small face details). */
  edgeScale(scale: number): this {
    this.edge = scale;
    return this;
  }

  /** Bone index for the shapes that follow. */
  setBone(index: number): this {
    this.bone = index;
    return this;
  }

  /** Transform applied to the shapes that follow. null clears it. Must not mirror. */
  transform(m: THREE.Matrix4 | null): this {
    this.matrix = m;
    return this;
  }

  private vert(x: number, y: number, z: number): void {
    if (this.matrix) {
      _p.set(x, y, z).applyMatrix4(this.matrix);
      this.pos.push(_p.x, _p.y, _p.z);
    } else {
      this.pos.push(x, y, z);
    }
    this.col.push(this.r, this.g, this.b, this.a);
    this.bones.push(this.bone);
    this.mats.push(this.matId);
    this.edges.push(this.edge);
  }

  tri(
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number,
  ): this {
    this.vert(ax, ay, az);
    this.vert(bx, by, bz);
    this.vert(cx, cy, cz);
    return this;
  }

  /** Quad a-b-c-d, counter-clockwise seen from the front. */
  quad(
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number,
    dx: number, dy: number, dz: number,
  ): this {
    this.tri(ax, ay, az, bx, by, bz, cx, cy, cz);
    this.tri(ax, ay, az, cx, cy, cz, dx, dy, dz);
    return this;
  }

  /**
   * Quad a-b-c-d (counter-clockwise seen from the front) that blends from one colour
   * along edge a-b to another along edge c-d. Leaves the current colour unchanged.
   */
  gradQuad(
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number,
    dx: number, dy: number, dz: number,
    hexAB: number, hexCD: number,
    alphaAB = 1, alphaCD = 1,
  ): this {
    const kr = this.r, kg = this.g, kb = this.b, ka = this.a;
    _color.setHex(hexAB);
    const r0 = _color.r, g0 = _color.g, b0 = _color.b;
    _color.setHex(hexCD);
    const r1 = _color.r, g1 = _color.g, b1 = _color.b;
    const lo = (): void => { this.r = r0; this.g = g0; this.b = b0; this.a = alphaAB; };
    const hi = (): void => { this.r = r1; this.g = g1; this.b = b1; this.a = alphaCD; };
    lo(); this.vert(ax, ay, az); this.vert(bx, by, bz);
    hi(); this.vert(cx, cy, cz);
    lo(); this.vert(ax, ay, az);
    hi(); this.vert(cx, cy, cz); this.vert(dx, dy, dz);
    this.r = kr; this.g = kg; this.b = kb; this.a = ka;
    return this;
  }

  /** Axis-aligned box given its centre and full sizes. */
  box(cx: number, cy: number, cz: number, sx: number, sy: number, sz: number): this {
    const x0 = cx - sx / 2, x1 = cx + sx / 2;
    const y0 = cy - sy / 2, y1 = cy + sy / 2;
    const z0 = cz - sz / 2, z1 = cz + sz / 2;
    this.quad(x1, y0, z1, x1, y0, z0, x1, y1, z0, x1, y1, z1); // +X
    this.quad(x0, y0, z0, x0, y0, z1, x0, y1, z1, x0, y1, z0); // -X
    this.quad(x0, y1, z1, x1, y1, z1, x1, y1, z0, x0, y1, z0); // +Y
    this.quad(x0, y0, z0, x1, y0, z0, x1, y0, z1, x0, y0, z1); // -Y
    this.quad(x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1); // +Z
    this.quad(x1, y0, z0, x0, y0, z0, x0, y1, z0, x1, y1, z0); // -Z
    return this;
  }

  /** Prism through a stack of cross-sections, lowest first. */
  loft(rings: readonly Ring[], opts: LoftOptions = {}): this {
    const sides = opts.sides ?? 6;
    const power = opts.power ?? 2;
    const phase = opts.phase ?? 0.5;
    const e = 2 / power;
    const n = rings.length;
    // Unit ring, shared by all cross-sections.
    const ux: number[] = [];
    const uz: number[] = [];
    for (let j = 0; j <= sides; j++) {
      const ang = ((j + phase) / sides) * Math.PI * 2;
      let c = Math.cos(ang);
      let s = Math.sin(ang);
      if (power !== 2) {
        c = Math.sign(c) * Math.pow(Math.abs(c), e);
        s = Math.sign(s) * Math.pow(Math.abs(s), e);
      }
      ux.push(c);
      uz.push(s);
    }
    const keepR = this.r, keepG = this.g, keepB = this.b;
    const edge = this.edge;

    for (let i = 0; i < n - 1; i++) {
      const loEdge = edge * (opts.edges?.[i] ?? 1);
      const hiEdge = edge * (opts.edges?.[i + 1] ?? 1);
      const lo = rings[i];
      const hi = rings[i + 1];
      const bandColor = opts.colors?.[i];
      if (bandColor !== undefined) {
        _color.setHex(bandColor);
        this.r = _color.r; this.g = _color.g; this.b = _color.b;
      } else {
        this.r = keepR; this.g = keepG; this.b = keepB;
      }
      const loPole = lo[1] === 0 && lo[2] === 0;
      const hiPole = hi[1] === 0 && hi[2] === 0;
      const lcx = lo[3] ?? 0, lcz = lo[4] ?? 0;
      const hcx = hi[3] ?? 0, hcz = hi[4] ?? 0;
      for (let j = 0; j < sides; j++) {
        const ax = lcx + lo[1] * ux[j], az = lcz + lo[2] * uz[j];
        const bx = lcx + lo[1] * ux[j + 1], bz = lcz + lo[2] * uz[j + 1];
        const cx = hcx + hi[1] * ux[j + 1], cz = hcz + hi[2] * uz[j + 1];
        const dx = hcx + hi[1] * ux[j], dz = hcz + hi[2] * uz[j];
        if (!hiPole) {
          this.edge = loEdge; this.vert(ax, lo[0], az);
          this.edge = hiEdge; this.vert(dx, hi[0], dz); this.vert(cx, hi[0], cz);
        }
        if (!loPole) {
          this.edge = loEdge; this.vert(ax, lo[0], az);
          this.edge = hiEdge; this.vert(cx, hi[0], cz);
          this.edge = loEdge; this.vert(bx, lo[0], bz);
        }
      }
    }
    this.r = keepR; this.g = keepG; this.b = keepB;

    const bottom = rings[0];
    const top = rings[n - 1];
    this.edge = edge * (opts.edges?.[0] ?? 1);
    if (opts.capBottom !== false && !(bottom[1] === 0 && bottom[2] === 0)) {
      const first = opts.colors?.[0];
      if (first !== undefined) {
        _color.setHex(first);
        this.r = _color.r; this.g = _color.g; this.b = _color.b;
      }
      const ccx = bottom[3] ?? 0, ccz = bottom[4] ?? 0;
      for (let j = 0; j < sides; j++) {
        this.tri(
          ccx, bottom[0], ccz,
          ccx + bottom[1] * ux[j], bottom[0], ccz + bottom[2] * uz[j],
          ccx + bottom[1] * ux[j + 1], bottom[0], ccz + bottom[2] * uz[j + 1],
        );
      }
    }
    this.edge = edge * (opts.edges?.[n - 1] ?? 1);
    if (opts.capTop !== false && !(top[1] === 0 && top[2] === 0)) {
      const last = opts.colors?.[n - 2];
      if (last !== undefined) {
        _color.setHex(last);
        this.r = _color.r; this.g = _color.g; this.b = _color.b;
      }
      const ccx = top[3] ?? 0, ccz = top[4] ?? 0;
      for (let j = 0; j < sides; j++) {
        this.tri(
          ccx, top[0], ccz,
          ccx + top[1] * ux[j + 1], top[0], ccz + top[2] * uz[j + 1],
          ccx + top[1] * ux[j], top[0], ccz + top[2] * uz[j],
        );
      }
    }
    this.edge = edge;
    this.r = keepR; this.g = keepG; this.b = keepB;
    return this;
  }

  /**
   * Tapered box through rectangular cross-sections: [y, halfX, halfZ, centreX, centreZ].
   * Same as a 4-sided loft but the numbers are true half-sizes.
   */
  tbox(rings: readonly Ring[], opts: Omit<LoftOptions, 'sides' | 'power' | 'phase'> = {}): this {
    const scaled = rings.map((r) => [r[0], r[1] * SQRT2, r[2] * SQRT2, r[3] ?? 0, r[4] ?? 0] as const);
    return this.loft(scaled, { ...opts, sides: 4, power: 2, phase: 0.5 });
  }

  /** Ellipsoid, or a latitude slice of one (a dome or a band). */
  ellipsoid(
    cx: number, cy: number, cz: number,
    rx: number, ry: number, rz: number,
    opts: EllipsoidOptions = {},
  ): this {
    const bands = opts.bands ?? 6;
    const phi0 = opts.phi0 ?? -Math.PI / 2;
    const phi1 = opts.phi1 ?? Math.PI / 2;
    const profile = opts.profile ?? 1;
    const taper = opts.taperBottom ?? 1;
    const rings: Ring[] = [];
    for (let i = 0; i <= bands; i++) {
      const phi = phi0 + ((phi1 - phi0) * i) / bands;
      const s = Math.sin(phi);
      let c = Math.cos(phi);
      if (c < 1e-6) c = 0;
      const sy = Math.sign(s) * Math.pow(Math.abs(s), profile);
      let rr = Math.pow(c, profile);
      if (taper !== 1 && s < 0) rr *= 1 + (taper - 1) * -s;
      rings.push([cy + ry * sy, rx * rr, rz * rr, cx, cz]);
    }
    return this.loft(rings, {
      sides: opts.sides ?? 8,
      power: opts.power ?? 2,
      phase: opts.phase ?? 0.5,
      capTop: opts.capTop,
      capBottom: opts.capBottom,
    });
  }

  /** Box-section beam from A to B. Replaces the current transform while it runs. */
  beam(
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    thickness: number, depth = thickness,
  ): this {
    const keep = this.matrix;
    _dir.set(bx - ax, by - ay, bz - az);
    const len = _dir.length();
    if (len < 1e-6) return this;
    _dir.multiplyScalar(1 / len);
    _q.setFromUnitVectors(_up, _dir);
    const m = new THREE.Matrix4().compose(
      _p.set((ax + bx) / 2, (ay + by) / 2, (az + bz) / 2),
      _q,
      _scale,
    );
    if (keep) m.premultiply(keep);
    this.matrix = m;
    this.box(0, 0, 0, thickness, len, depth);
    this.matrix = keep;
    return this;
  }

  /** Flat disc facing up, as a fan. innerAlpha / outerAlpha only matter with alpha colours. */
  disc(cx: number, y: number, cz: number, radius: number, sides: number, innerAlpha = 1, outerAlpha = 1): this {
    const keepA = this.a;
    for (let j = 0; j < sides; j++) {
      const a0 = (j / sides) * Math.PI * 2;
      const a1 = ((j + 1) / sides) * Math.PI * 2;
      this.a = innerAlpha;
      this.vert(cx, y, cz);
      this.a = outerAlpha;
      this.vert(cx + Math.cos(a1) * radius, y, cz + Math.sin(a1) * radius);
      this.vert(cx + Math.cos(a0) * radius, y, cz + Math.sin(a0) * radius);
    }
    this.a = keepA;
    return this;
  }

  /** Flat ring facing up. */
  annulus(cx: number, y: number, cz: number, inner: number, outer: number, sides: number): this {
    for (let j = 0; j < sides; j++) {
      const a0 = (j / sides) * Math.PI * 2;
      const a1 = ((j + 1) / sides) * Math.PI * 2;
      const c0 = Math.cos(a0), s0 = Math.sin(a0);
      const c1 = Math.cos(a1), s1 = Math.sin(a1);
      this.quad(
        cx + c0 * inner, y, cz + s0 * inner,
        cx + c1 * inner, y, cz + s1 * inner,
        cx + c1 * outer, y, cz + s1 * outer,
        cx + c0 * outer, y, cz + s0 * outer,
      );
    }
    return this;
  }

  /** Number of vertices so far. Use it to remember where a part starts. */
  get vertexCount(): number {
    return this.pos.length / 3;
  }

  /**
   * Convex polygon in the XY plane, extruded from zBack to zFront.
   * Points are [x, y] pairs, counter-clockwise seen from +Z.
   */
  prism(points: readonly (readonly [number, number])[], zBack: number, zFront: number): this {
    const n = points.length;
    for (let i = 1; i < n - 1; i++) {
      this.tri(points[0][0], points[0][1], zFront, points[i][0], points[i][1], zFront, points[i + 1][0], points[i + 1][1], zFront);
      this.tri(points[0][0], points[0][1], zBack, points[i + 1][0], points[i + 1][1], zBack, points[i][0], points[i][1], zBack);
    }
    for (let i = 0; i < n; i++) {
      const p = points[i];
      const q = points[(i + 1) % n];
      this.quad(p[0], p[1], zFront, p[0], p[1], zBack, q[0], q[1], zBack, q[0], q[1], zFront);
    }
    return this;
  }

  /** Open tube around the Y axis whose alpha fades from the bottom ring to the top ring. */
  gradientTube(
    cx: number, cz: number,
    y0: number, r0: number, a0: number,
    y1: number, r1: number, a1: number,
    sides: number,
  ): this {
    const keepA = this.a;
    for (let j = 0; j < sides; j++) {
      const t0 = (j / sides) * Math.PI * 2;
      const t1 = ((j + 1) / sides) * Math.PI * 2;
      const c0 = Math.cos(t0), s0 = Math.sin(t0);
      const c1 = Math.cos(t1), s1 = Math.sin(t1);
      this.a = a0;
      this.vert(cx + c0 * r0, y0, cz + s0 * r0);
      this.a = a1;
      this.vert(cx + c0 * r1, y1, cz + s0 * r1);
      this.vert(cx + c1 * r1, y1, cz + s1 * r1);
      this.a = a0;
      this.vert(cx + c0 * r0, y0, cz + s0 * r0);
      this.a = a1;
      this.vert(cx + c1 * r1, y1, cz + s1 * r1);
      this.a = a0;
      this.vert(cx + c1 * r0, y0, cz + s1 * r0);
    }
    this.a = keepA;
    return this;
  }

  /**
   * Inverted hull of the vertices in [start, end): every triangle flipped and inflated
   * by `grow` on each side of its bounding box, in one colour.
   * With an unlit material this draws a dark outline around the part.
   */
  outline(hex: number, grow: number, start = 0, end = this.vertexCount): this {
    if (end - start < 3) return this;
    _color.setHex(hex);
    let x0 = Infinity, y0 = Infinity, z0 = Infinity;
    let x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    for (let v = start; v < end; v++) {
      const x = this.pos[v * 3], y = this.pos[v * 3 + 1], z = this.pos[v * 3 + 2];
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      if (z < z0) z0 = z;
      if (z > z1) z1 = z;
    }
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, cz = (z0 + z1) / 2;
    const hx = (x1 - x0) / 2, hy = (y1 - y0) / 2, hz = (z1 - z0) / 2;
    const sx = hx > 1e-5 ? (hx + grow) / hx : 1;
    const sy = hy > 1e-5 ? (hy + grow) / hy : 1;
    const sz = hz > 1e-5 ? (hz + grow) / hz : 1;
    for (let t = start; t + 2 < end; t += 3) {
      for (let k = 2; k >= 0; k--) {
        const i = (t + k) * 3;
        this.pos.push(cx + (this.pos[i] - cx) * sx, cy + (this.pos[i + 1] - cy) * sy, cz + (this.pos[i + 2] - cz) * sz);
        this.col.push(_color.r, _color.g, _color.b, 1);
        this.bones.push(this.bones[t + k]);
        this.mats.push(0);
        this.edges.push(0);
      }
    }
    return this;
  }

  /**
   * Multiply every colour so far by a factor that depends on the face direction:
   * tops lighter, undersides darker, front and back a little lighter than the flanks.
   * Gives unlit meshes some form.
   */
  bakeShade(top = 1.08, side = 0.86, bottom = 0.66, frontBoost = 0.1, startVertex = 0): this {
    const count = this.pos.length / 9;
    for (let t = startVertex / 3; t < count; t++) {
      const i = t * 9;
      const p = this.pos;
      const ux = p[i + 3] - p[i], uy = p[i + 4] - p[i + 1], uz = p[i + 5] - p[i + 2];
      const vx = p[i + 6] - p[i], vy = p[i + 7] - p[i + 1], vz = p[i + 8] - p[i + 2];
      const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const len = Math.hypot(nx, ny, nz) || 1;
      const y = ny / len;
      const z = Math.abs(nz / len);
      let f = y >= 0 ? side + (top - side) * y : side + (bottom - side) * -y;
      f += frontBoost * z;
      for (let k = 0; k < 3; k++) {
        const c = (t * 3 + k) * 4;
        this.col[c] *= f;
        this.col[c + 1] *= f;
        this.col[c + 2] *= f;
      }
    }
    return this;
  }

  build(opts: BuildOptions = {}): THREE.BufferGeometry {
    const count = this.pos.length / 3;
    const position = new Float32Array(this.pos);
    const normal = new Float32Array(count * 3);
    for (let t = 0; t < count; t += 3) {
      const i = t * 3;
      const ux = position[i + 3] - position[i], uy = position[i + 4] - position[i + 1], uz = position[i + 5] - position[i + 2];
      const vx = position[i + 6] - position[i], vy = position[i + 7] - position[i + 1], vz = position[i + 8] - position[i + 2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const len = Math.hypot(nx, ny, nz) || 1;
      nx /= len; ny /= len; nz /= len;
      for (let k = 0; k < 3; k++) {
        normal[i + k * 3] = nx;
        normal[i + k * 3 + 1] = ny;
        normal[i + k * 3 + 2] = nz;
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(position, 3));

    if (opts.smooth !== undefined || opts.hull) {
      const welded = weldNormals(position, normal, opts.skinned ? this.bones : null, opts.smooth, opts.hull === true);
      if (welded.shade) geo.setAttribute('normal', new THREE.BufferAttribute(welded.shade, 3));
      else geo.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
      if (welded.hull) {
        const hull = new Float32Array(count * 4);
        for (let v = 0; v < count; v++) {
          hull[v * 4] = welded.hull[v * 3];
          hull[v * 4 + 1] = welded.hull[v * 3 + 1];
          hull[v * 4 + 2] = welded.hull[v * 3 + 2];
          hull[v * 4 + 3] = this.edges[v];
        }
        geo.setAttribute('aKbHull', new THREE.BufferAttribute(hull, 4));
      }
    } else {
      geo.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
    }

    if (opts.matId) {
      geo.setAttribute('aKbMat', new THREE.BufferAttribute(new Float32Array(this.mats), 1));
    }

    if (!opts.noColor) {
      const size = opts.alpha ? 4 : 3;
      const color = new Float32Array(count * size);
      for (let v = 0; v < count; v++) {
        color[v * size] = this.col[v * 4];
        color[v * size + 1] = this.col[v * 4 + 1];
        color[v * size + 2] = this.col[v * 4 + 2];
        if (size === 4) color[v * size + 3] = this.col[v * 4 + 3];
      }
      geo.setAttribute('color', new THREE.BufferAttribute(color, size));
    }

    if (opts.skinned) {
      const skinIndex = new Uint16Array(count * 4);
      const skinWeight = new Uint8Array(count * 4);
      for (let v = 0; v < count; v++) {
        skinIndex[v * 4] = this.bones[v];
        skinWeight[v * 4] = 255;
      }
      geo.setAttribute('skinIndex', new THREE.BufferAttribute(skinIndex, 4));
      geo.setAttribute('skinWeight', new THREE.BufferAttribute(skinWeight, 4, true));
    }

    geo.computeBoundingSphere();
    return geo;
  }
}

/* ------------------------------------------------------------------ */
/* Normals                                                             */
/* ------------------------------------------------------------------ */

/**
 * The builder makes triangle soup: three private vertices per triangle, each carrying the
 * flat face normal. This finds the vertices that sit on the same point (and follow the same
 * bone) and gives back:
 *  - `shade`: the normal averaged over the faces within the crease angle, for lighting;
 *  - `hull`: the offset averaged over every face at the point, scaled so that each of those
 *    faces moves out by about one unit. A hull pushed along it has no cracks.
 * Faces are weighted by their corner angle, so the result does not depend on how a flat
 * face happens to be cut into triangles.
 */
function weldNormals(
  position: Float32Array,
  flat: Float32Array,
  bones: readonly number[] | null,
  creaseDeg: number | undefined,
  wantHull: boolean,
): { shade: Float32Array | null; hull: Float32Array | null } {
  const count = position.length / 3;
  const weight = new Float32Array(count);
  for (let t = 0; t < count; t += 3) {
    for (let k = 0; k < 3; k++) {
      const a = (t + k) * 3;
      const b = (t + ((k + 1) % 3)) * 3;
      const c = (t + ((k + 2) % 3)) * 3;
      const ux = position[b] - position[a], uy = position[b + 1] - position[a + 1], uz = position[b + 2] - position[a + 2];
      const vx = position[c] - position[a], vy = position[c + 1] - position[a + 1], vz = position[c + 2] - position[a + 2];
      const lu = Math.hypot(ux, uy, uz), lv = Math.hypot(vx, vy, vz);
      if (lu < 1e-9 || lv < 1e-9) continue;
      const cos = (ux * vx + uy * vy + uz * vz) / (lu * lv);
      weight[t + k] = Math.acos(cos < -1 ? -1 : cos > 1 ? 1 : cos);
    }
  }

  const groups = new Map<string, number[]>();
  for (let v = 0; v < count; v++) {
    const key = `${bones ? bones[v] : 0}|${Math.round(position[v * 3] * 2e4)}|${Math.round(position[v * 3 + 1] * 2e4)}|${Math.round(position[v * 3 + 2] * 2e4)}`;
    const list = groups.get(key);
    if (list) list.push(v);
    else groups.set(key, [v]);
  }

  const shade = creaseDeg !== undefined ? new Float32Array(count * 3) : null;
  const hull = wantHull ? new Float32Array(count * 3) : null;
  const creaseCos = creaseDeg !== undefined ? Math.cos((creaseDeg * Math.PI) / 180) : 1;

  for (const list of groups.values()) {
    if (hull) {
      let sx = 0, sy = 0, sz = 0;
      for (const j of list) {
        const w = weight[j];
        sx += flat[j * 3] * w; sy += flat[j * 3 + 1] * w; sz += flat[j * 3 + 2] * w;
      }
      let len = Math.hypot(sx, sy, sz);
      if (len < 1e-9) {
        // Faces that cancel out (a two-sided sheet): fall back to the first face.
        sx = flat[list[0] * 3]; sy = flat[list[0] * 3 + 1]; sz = flat[list[0] * 3 + 2];
        len = 1;
      }
      sx /= len; sy /= len; sz /= len;
      // Stretch the offset so the faces move out by a full unit, not by its cosine.
      let dot = 0, total = 0;
      for (const j of list) {
        const w = weight[j];
        dot += (flat[j * 3] * sx + flat[j * 3 + 1] * sy + flat[j * 3 + 2] * sz) * w;
        total += w;
      }
      const mean = total > 0 ? dot / total : 1;
      const stretch = 1 / Math.max(0.5, mean);
      for (const j of list) {
        hull[j * 3] = sx * stretch; hull[j * 3 + 1] = sy * stretch; hull[j * 3 + 2] = sz * stretch;
      }
    }
    if (shade) {
      for (const i of list) {
        const nx = flat[i * 3], ny = flat[i * 3 + 1], nz = flat[i * 3 + 2];
        let sx = 0, sy = 0, sz = 0;
        for (const j of list) {
          const d = nx * flat[j * 3] + ny * flat[j * 3 + 1] + nz * flat[j * 3 + 2];
          if (d < creaseCos) continue;
          const w = weight[j];
          sx += flat[j * 3] * w; sy += flat[j * 3 + 1] * w; sz += flat[j * 3 + 2] * w;
        }
        const len = Math.hypot(sx, sy, sz);
        if (len < 1e-9) {
          shade[i * 3] = nx; shade[i * 3 + 1] = ny; shade[i * 3 + 2] = nz;
        } else {
          shade[i * 3] = sx / len; shade[i * 3 + 1] = sy / len; shade[i * 3 + 2] = sz / len;
        }
      }
    }
  }
  return { shade, hull };
}

/* ------------------------------------------------------------------ */
/* Colour helpers (sRGB hex in, sRGB hex out)                          */
/* ------------------------------------------------------------------ */

const ch = (hex: number, shift: number): number => (hex >> shift) & 0xff;
const pack = (r: number, g: number, b: number): number =>
  (Math.max(0, Math.min(255, Math.round(r))) << 16) |
  (Math.max(0, Math.min(255, Math.round(g))) << 8) |
  Math.max(0, Math.min(255, Math.round(b)));

/** Blend two colours. t = 0 gives a, t = 1 gives b. */
export function mixColor(a: number, b: number, t: number): number {
  return pack(
    ch(a, 16) + (ch(b, 16) - ch(a, 16)) * t,
    ch(a, 8) + (ch(b, 8) - ch(a, 8)) * t,
    ch(a, 0) + (ch(b, 0) - ch(a, 0)) * t,
  );
}

/** Below 1 darkens toward black, above 1 lightens toward white. */
export function shade(hex: number, f: number): number {
  return f <= 1 ? mixColor(0x000000, hex, f) : mixColor(hex, 0xffffff, Math.min(1, f - 1));
}

/** Perceived brightness, 0..1. */
export function luminance(hex: number): number {
  return (0.299 * ch(hex, 16) + 0.587 * ch(hex, 8) + 0.114 * ch(hex, 0)) / 255;
}

/** Rough colour distance, 0..1. */
export function colorDistance(a: number, b: number): number {
  const dr = ch(a, 16) - ch(b, 16);
  const dg = ch(a, 8) - ch(b, 8);
  const db = ch(a, 0) - ch(b, 0);
  return Math.sqrt(dr * dr + dg * dg + db * db) / 441.7;
}
