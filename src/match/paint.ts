/**
 * KAKI BOLA — street paint for the match venues. Owned by Sets, beside venues.ts.
 *
 * Everything a crew puts on a court with a stencil, a roller, a brush or a bucket of paste:
 * lettering, blocks of colour, drips, chips where the paint has come off, posters, and the
 * motifs each venue is built around. It is all flat geometry, a few triangles each, handed to
 * the caller's batch: no textures, and no draw call of its own beyond the paints used.
 *
 * A `PaintFace` is a flat surface seen from the front: u runs to the right, v runs up, and
 * `lift` is how far a layer stands off the surface in metres. Paint on paint needs its own lift,
 * or the two flicker. On a wall, steps of 0.004 are enough; the floor has its own list of
 * heights in venues.ts.
 */
import * as THREE from 'three';
import { STENCIL, STENCIL_CAP, STENCIL_SPACE } from '../data/lettering';

type Paint = THREE.Material;
type Put = (paint: Paint, geo: THREE.BufferGeometry) => void;

export interface TextStyle {
  /** Where (u, v) lies on the baseline. Default: the middle. */
  align?: 'left' | 'centre' | 'right';
  /** Height of the letters over their normal height: floor lettering is stretched so it reads from low down. */
  tall?: number;
  /** Slant: how far the top moves to the right, as a share of the height. */
  lean?: number;
  /** Turn round (u, v), radians, anticlockwise. */
  turn?: number;
}

/** A small repeatable random source: the same court every time. */
function dice(seed: number): () => number {
  let a = (seed * 0x9e3779b9) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Cuts a closed outline (x, y, x, y, ...) into triangles that face the viewer. */
function cut(outline: readonly number[]): number[] {
  const points: THREE.Vector2[] = [];
  for (let i = 0; i < outline.length; i += 2) points.push(new THREE.Vector2(outline[i], outline[i + 1]));
  const out: number[] = [];
  for (const [a, b, c] of THREE.ShapeUtils.triangulateShape(points, [])) {
    const A = points[a];
    const B = points[b];
    const C = points[c];
    const area = (B.x - A.x) * (C.y - A.y) - (B.y - A.y) * (C.x - A.x);
    if (Math.abs(area) < 1e-9) continue;
    if (area > 0) out.push(A.x, A.y, B.x, B.y, C.x, C.y);
    else out.push(A.x, A.y, C.x, C.y, B.x, B.y);
  }
  return out;
}

/** Each letter is cut once. */
const glyphs = new Map<string, number[]>();

function glyph(ch: string): number[] {
  let t = glyphs.get(ch);
  if (!t) {
    t = (STENCIL[ch]?.p ?? []).flatMap((piece) => cut(piece));
    glyphs.set(ch, t);
  }
  return t;
}

/** Width of a line of stencil lettering whose capitals are `cap` metres high. */
export function textWidth(text: string, cap: number): number {
  let w = -STENCIL_SPACE;
  for (const ch of text) w += (STENCIL[ch]?.w ?? 0) + STENCIL_SPACE;
  return (w * cap) / STENCIL_CAP;
}

export class PaintFace {
  private readonly m = new THREE.Matrix4();
  private readonly n = new THREE.Vector3();
  private readonly p = new THREE.Vector3();

  /**
   * (x, y, z) is where u = v = 0 lies. Unturned the surface faces +Z, toward the match camera;
   * ry and rx turn it as in Batch.add: rx = -PI / 2 is a floor, ry = PI / 2 a wall facing +X.
   */
  constructor(private readonly put: Put, x: number, y: number, z: number, ry = 0, rx = 0) {
    this.m.makeRotationFromEuler(new THREE.Euler(rx, ry, 0, 'YXZ'));
    this.n.set(0, 0, 1).applyMatrix4(this.m);
    this.m.setPosition(x, y, z);
  }

  /** Flat triangles as u, v, u, v, ... */
  private lay(paint: Paint, tris: number[], lift: number): void {
    if (tris.length === 0) return;
    const count = tris.length / 2;
    const position = new Float32Array(count * 3);
    const normal = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      this.p.set(tris[i * 2], tris[i * 2 + 1], lift).applyMatrix4(this.m).toArray(position, i * 3);
      this.n.toArray(normal, i * 3);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(position, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(normal, 3));
    this.put(paint, geo);
  }

  /** One outline, u, v, u, v, ... in either direction. */
  poly(paint: Paint, outline: readonly number[], lift: number): void {
    this.lay(paint, cut(outline), lift);
  }

  rect(paint: Paint, u0: number, u1: number, v0: number, v1: number, lift: number): void {
    this.lay(paint, [u0, v0, u1, v0, u1, v1, u0, v0, u1, v1, u0, v1], lift);
  }

  /** A block whose ends lean: `lean` metres to the right from bottom to top. */
  slant(paint: Paint, u0: number, u1: number, v0: number, v1: number, lean: number, lift: number): void {
    this.lay(paint, [u0, v0, u1, v0, u1 + lean, v1, u0, v0, u1 + lean, v1, u0 + lean, v1], lift);
  }

  /** A line of stencil lettering. Returns its width. */
  text(paint: Paint, text: string, cap: number, u: number, v: number, lift: number, style: TextStyle = {}): number {
    const width = textWidth(text, cap);
    const k = cap / STENCIL_CAP;
    const tall = style.tall ?? 1;
    const lean = style.lean ?? 0;
    const c = Math.cos(style.turn ?? 0);
    const s = Math.sin(style.turn ?? 0);
    let pen = style.align === 'left' ? 0 : style.align === 'right' ? -width : -width / 2;
    const out: number[] = [];
    for (const ch of text) {
      const t = glyph(ch);
      for (let i = 0; i < t.length; i += 2) {
        const y = t[i + 1] * k * tall;
        const x = pen + t[i] * k + y * lean;
        out.push(u + x * c - y * s, v + x * s + y * c);
      }
      pen += ((STENCIL[ch]?.w ?? 0) + STENCIL_SPACE) * k;
    }
    this.lay(paint, out, lift);
    return width;
  }

  /** A roller's stroke: straight along its length, ragged where it was lifted off. */
  roller(paint: Paint, u0: number, u1: number, v0: number, v1: number, seed: number, lift: number, rag = 0.16): void {
    const r = dice(seed);
    const steps = 5;
    const out: number[] = [];
    for (let i = 0; i <= steps; i++) out.push(u1 - r() * rag - (i % 2) * rag, v0 + ((v1 - v0) * i) / steps);
    for (let i = steps; i >= 0; i--) out.push(u0 + r() * rag + (i % 2) * rag, v0 + ((v1 - v0) * i) / steps);
    this.poly(paint, out, lift);
  }

  /** Runs of wet paint hanging from a line at height `top`, never below `floor`. */
  drips(paint: Paint, u0: number, u1: number, top: number, longest: number, floor: number, count: number, seed: number, lift: number): void {
    const r = dice(seed);
    const out: number[] = [];
    for (let i = 0; i < count; i++) {
      const u = u0 + ((u1 - u0) * (i + 0.15 + 0.7 * r())) / count;
      const w = 0.016 + 0.014 * r();
      const end = Math.max(floor, top - longest * (0.3 + 0.7 * r()));
      const neck = end + (top - end) * 0.2;
      out.push(...cut([u - w, top, u - w * 0.55, neck, u, end, u + w * 0.55, neck, u + w, top]));
    }
    this.lay(paint, out, lift);
  }

  /**
   * Places where paint has flaked or been scuffed away: small ragged slivers in the colour
   * underneath, all dragged roughly one way (`along`, radians).
   */
  chips(paint: Paint, u0: number, u1: number, v0: number, v1: number, count: number, size: number, seed: number, lift: number, along = 0.2): void {
    const r = dice(seed);
    const out: number[] = [];
    for (let i = 0; i < count; i++) {
      const u = u0 + (u1 - u0) * r();
      const v = v0 + (v1 - v0) * r();
      const len = size * (0.5 + r());
      const wide = len * (0.14 + 0.2 * r());
      const a = along + (r() - 0.5) * 0.9;
      const c = Math.cos(a);
      const s = Math.sin(a);
      const shape = [-len, (r() - 0.5) * wide, -len * 0.2, -wide, len * (0.6 + 0.4 * r()), -wide * 0.3, len * 0.3, wide * (0.5 + 0.5 * r())];
      const at: number[] = [];
      for (let j = 0; j < 8; j += 2) {
        at.push(
          THREE.MathUtils.clamp(u + shape[j] * c - shape[j + 1] * s, u0, u1),
          THREE.MathUtils.clamp(v + shape[j] * s + shape[j + 1] * c, v0, v1),
        );
      }
      out.push(...cut(at));
    }
    this.lay(paint, out, lift);
  }

  /**
   * A pasted match poster, a little crooked, one corner torn off: a coloured head, two big
   * letters and lines of small print. Uses lifts from `lift` to `lift` + 0.008.
   */
  poster(paper: Paint, ink: Paint, head: Paint, u: number, v: number, w: number, h: number, turn: number, mark: string, lift: number): void {
    const c = Math.cos(turn);
    const s = Math.sin(turn);
    const at = (pts: number[]): number[] => {
      const out: number[] = [];
      for (let i = 0; i < pts.length; i += 2) out.push(u + pts[i] * w * c - pts[i + 1] * h * s, v + pts[i] * w * s + pts[i + 1] * h * c);
      return out;
    };
    this.poly(paper, at([-0.5, -0.5, 0.3, -0.5, 0.36, -0.4, 0.5, -0.32, 0.5, 0.5, -0.5, 0.5]), lift);
    this.poly(head, at([-0.42, 0.22, 0.42, 0.22, 0.42, 0.43, -0.42, 0.43]), lift + 0.004);
    for (const y of [-0.3, -0.42]) this.poly(ink, at([-0.42, y, 0.2, y, 0.2, y + 0.06, -0.42, y + 0.06]), lift + 0.004);
    const cap = h * 0.32;
    const k = Math.min(1, (w * 0.84) / textWidth(mark, cap));
    const [bu, bv] = at([0, -0.16]);
    this.text(ink, mark, cap * k, bu, bv, lift + 0.004, { turn });
  }

  /* ---------------------------------------------------------------- */
  /* Motifs                                                            */
  /* ---------------------------------------------------------------- */

  /**
   * Pucuk rebung, the bamboo-shoot border of a songket: a row of tall triangles standing on
   * v0, each with a smaller one inside, and a diamond between the tips. A negative height
   * hangs them from v0. The inner shapes lie 0.002 above the outer ones.
   */
  pucukRebung(outer: Paint, inner: Paint | null, u0: number, u1: number, v0: number, height: number, count: number, lift: number, step = 0.002): void {
    const w = (u1 - u0) / count;
    const a: number[] = [];
    const b: number[] = [];
    for (let i = 0; i < count; i++) {
      const u = u0 + w * (i + 0.5);
      a.push(...cut([u - w * 0.46, v0, u + w * 0.46, v0, u, v0 + height]));
      b.push(...cut([u - w * 0.2, v0 + height * 0.1, u + w * 0.2, v0 + height * 0.1, u, v0 + height * 0.58]));
      if (i === count - 1) continue;
      const d = u + w / 2;
      const r = w * 0.13;
      const y = v0 + height * 0.86;
      a.push(...cut([d - r, y, d, y - r, d + r, y, d, y + r]));
    }
    this.lay(outer, a, lift);
    if (inner) this.lay(inner, b, lift + step);
  }

  /**
   * A wau bulan, the moon kite, drawn round a circle of radius r at (u, v): a long bowed wing
   * and a head above it, the crescent moon below. A band of `gap` keeps the circle apart from
   * the kite; it lies 0.002 above it.
   */
  wau(paint: Paint, gap: Paint, u: number, v: number, r: number, lift: number): void {
    const wing: number[] = [];
    const n = 12;
    const span = r * 2.75;
    for (let i = 0; i <= n; i++) {
      const t = -1 + (2 * i) / n;
      wing.push(u + t * span, v + r * (0.25 + 0.5 * (1 - t * t)));
    }
    for (let i = n - 1; i >= 1; i--) {
      const t = -1 + (2 * i) / n;
      wing.push(u + t * span, v + r * (0.25 + 1.75 * Math.pow(1 - Math.pow(Math.abs(t), 1.7), 0.85)));
    }
    this.poly(paint, wing, lift);
    // The moon: its horns reach up either side of the circle, and it is thickest at the foot.
    const moon: number[] = [];
    const m = 16;
    const open = 1.25;
    for (let i = 0; i <= m; i++) {
      const a = Math.PI / 2 + open + ((2 * Math.PI - 2 * open) * i) / m;
      moon.push(u + Math.cos(a) * r * 1.85, v + Math.sin(a) * r * 1.72 - r * 0.02);
    }
    for (let i = m - 1; i >= 1; i--) {
      const a = Math.PI / 2 + open + ((2 * Math.PI - 2 * open) * i) / m;
      moon.push(u + Math.cos(a) * r * 1.2, v + Math.sin(a) * r * 1.16 + r * 0.03);
    }
    this.poly(paint, moon, lift);
    this.poly(paint, [u - r * 0.14, v + r * 2.08, u + r * 0.14, v + r * 2.08, u + r * 0.34, v + r * 2.3, u, v + r * 2.72, u - r * 0.34, v + r * 2.3], lift);
    const band: number[] = [];
    for (let i = 0; i < 28; i++) {
      const a = (i / 28) * Math.PI * 2;
      const b = ((i + 1) / 28) * Math.PI * 2;
      const p = (ang: number, k: number): [number, number] => [u + Math.cos(ang) * r * k, v + Math.sin(ang) * r * k];
      band.push(...p(a, 0.99), ...p(a, 1.17), ...p(b, 1.17), ...p(a, 0.99), ...p(b, 1.17), ...p(b, 0.99));
    }
    this.lay(gap, band, lift + 0.002);
  }

  /** Bunga raya, the hibiscus: five notched petals and the long stamen. */
  bungaRaya(petal: Paint, stamen: Paint | null, u: number, v: number, r: number, turn: number, lift: number, squash = 1, step = 0.004): void {
    const out: number[] = [];
    for (let i = 0; i < 5; i++) {
      const a = turn + (i / 5) * Math.PI * 2;
      const c = Math.cos(a);
      const s = Math.sin(a);
      const shape = [0.1, -0.05, 0.42, -0.34, 0.8, -0.4, 1.0, -0.2, 0.9, 0, 1.0, 0.2, 0.8, 0.4, 0.42, 0.34, 0.1, 0.05];
      const at: number[] = [];
      for (let j = 0; j < shape.length; j += 2) at.push(u + (shape[j] * c - shape[j + 1] * s) * r, v + (shape[j] * s + shape[j + 1] * c) * r * squash);
      out.push(...cut(at));
    }
    this.lay(petal, out, lift);
    if (!stamen) return;
    const a = turn + 0.63;
    const c = Math.cos(a) * r;
    const s = Math.sin(a) * r * squash;
    const w = 0.06;
    this.poly(stamen, [u - s * w, v + c * w, u + s * w, v - c * w, u + c * 0.8 + s * w * 1.6, v + s * 0.8 - c * w * 1.6, u + c * 0.8 - s * w * 1.6, v + s * 0.8 + c * w * 1.6], lift + step);
  }

  /** A name struck out: one rough stroke of a wide brush from (u0, v0) to (u1, v1). */
  strike(paint: Paint, u0: number, u1: number, v0: number, v1: number, thick: number, lift: number): void {
    const um = (u0 + u1) / 2;
    const vm = (v0 + v1) / 2;
    const t = thick / 2;
    this.poly(paint, [u0, v0 - t, um, vm - t * 1.25, u1 - 0.08, v1 - t, u1 + 0.02, v1 - t * 0.2, u1 - 0.05, v1 + t * 0.3, u1 + 0.05, v1 + t * 0.9, um, vm + t * 1.1, u0 - 0.06, v0 + t * 0.8, u0 + 0.03, v0 + t * 0.1], lift);
  }

  /** An arrow pointing to the right (turn it with `turn`). Its tail is at (u, v). */
  arrow(paint: Paint, u: number, v: number, len: number, thick: number, turn: number, lift: number): void {
    const c = Math.cos(turn);
    const s = Math.sin(turn);
    const h = thick * 1.5;
    const shape = [0, -thick / 2, len - h * 1.3, -thick / 2, len - h * 1.3, -h, len, 0, len - h * 1.3, h, len - h * 1.3, thick / 2, 0, thick / 2];
    const at: number[] = [];
    for (let j = 0; j < shape.length; j += 2) at.push(u + shape[j] * c - shape[j + 1] * s, v + shape[j] * s + shape[j + 1] * c);
    this.poly(paint, at, lift);
  }

  /** A crown in three spikes, standing on v: the crew's mark for a court they hold. */
  crown(paint: Paint, u: number, v: number, w: number, h: number, lift: number): void {
    this.poly(paint, [u - w / 2, v, u + w / 2, v, u + w * 0.58, v + h, u + w * 0.24, v + h * 0.48, u, v + h * 1.1, u - w * 0.24, v + h * 0.48, u - w * 0.58, v + h], lift);
  }

  /** A hexagonal nut: a six-sided plate with a round hole. */
  nut(paint: Paint, u: number, v: number, r: number, hole: number, turn: number, lift: number): void {
    const out: number[] = [];
    const seg = 24;
    const rim = (a: number): [number, number] => {
      // Distance from the middle to the side of the hexagon that this angle looks at.
      const side = ((((a - turn) % (Math.PI / 3)) + Math.PI / 3) % (Math.PI / 3)) - Math.PI / 6;
      const d = (r * Math.cos(Math.PI / 6)) / Math.cos(side);
      return [u + Math.cos(a) * d, v + Math.sin(a) * d];
    };
    for (let i = 0; i < seg; i++) {
      const a = turn + (i / seg) * Math.PI * 2;
      const b = turn + ((i + 1) / seg) * Math.PI * 2;
      const pa: [number, number] = [u + Math.cos(a) * hole, v + Math.sin(a) * hole];
      const pb: [number, number] = [u + Math.cos(b) * hole, v + Math.sin(b) * hole];
      out.push(...pa, ...rim(a), ...rim(b), ...pa, ...rim(b), ...pb);
    }
    this.lay(paint, out, lift);
  }

  /** Hazard paint: leaning stripes along the longer side of a band. The band itself is not drawn. */
  hazard(paint: Paint, u0: number, u1: number, v0: number, v1: number, stripe: number, lift: number): void {
    const out: number[] = [];
    if (u1 - u0 > v1 - v0) {
      const lean = v1 - v0;
      for (let u = u0; u + stripe + lean <= u1 + 1e-6; u += stripe * 2) out.push(u, v0, u + stripe, v0, u + stripe + lean, v1, u, v0, u + stripe + lean, v1, u + lean, v1);
    } else {
      const lean = u1 - u0;
      for (let v = v0; v + stripe + lean <= v1 + 1e-6; v += stripe * 2) out.push(u0, v, u1, v + lean, u1, v + lean + stripe, u0, v, u1, v + lean + stripe, u0, v + stripe);
    }
    this.lay(paint, out, lift);
  }
}
