/**
 * Throwaway test tool for the Art department: a tiny software rasteriser.
 *
 * The handbook forbids opening a browser, so this draws a THREE.Scene to a PNG in Node:
 * skinned meshes, vertex colours, Lambert light from the scene's own lights, fog,
 * alpha and additive blending, sprites as soft discs. Good enough to check shapes,
 * proportions, poses and framing. Not part of the game.
 */
import { writeFileSync } from 'node:fs';
import { crc32, deflateSync } from 'node:zlib';
import * as THREE from 'three';

const _v = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
const _n = new THREE.Vector3();
const _e1 = new THREE.Vector3();
const _e2 = new THREE.Vector3();
const _c = new THREE.Color();
const _vp = new THREE.Matrix4();
const _clip = new THREE.Vector4();

interface Light {
  dir?: THREE.Vector3;
  color: THREE.Color;
  sky?: THREE.Color;
  ground?: THREE.Color;
  kind: 'dir' | 'hemi' | 'ambient';
}

const toSrgb = (x: number): number => {
  const c = x <= 0 ? 0 : x >= 1 ? 1 : x;
  return c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
};

export class Raster {
  readonly w: number;
  readonly h: number;
  private readonly ss: number;
  private readonly W: number;
  private readonly H: number;
  private readonly color: Float32Array;
  private readonly depth: Float32Array;
  triangles = 0;
  /** Fog of the mesh being drawn, and the camera range that turns depth back into metres. */
  private fog: THREE.Fog | null = null;
  private near = 0.1;
  private far = 100;
  drawCalls = 0;

  constructor(w: number, h: number, supersample = 2) {
    this.w = w;
    this.h = h;
    this.ss = supersample;
    this.W = w * supersample;
    this.H = h * supersample;
    this.color = new Float32Array(this.W * this.H * 3);
    this.depth = new Float32Array(this.W * this.H);
  }

  clear(hex: number): void {
    _c.setHex(hex);
    for (let i = 0; i < this.W * this.H; i++) {
      this.color[i * 3] = _c.r;
      this.color[i * 3 + 1] = _c.g;
      this.color[i * 3 + 2] = _c.b;
    }
    this.depth.fill(Infinity);
  }

  /** Draw a scene into a viewport rectangle (in output pixels). */
  render(scene: THREE.Scene, camera: THREE.Camera, vx = 0, vy = 0, vw = this.w, vh = this.h, clearBackground = true): void {
    const ss = this.ss;
    const X0 = vx * ss, Y0 = vy * ss, VW = vw * ss, VH = vh * ss;
    scene.updateMatrixWorld(true);
    camera.updateMatrixWorld(true);
    this.near = (camera as THREE.PerspectiveCamera).near ?? 0.1;
    this.far = (camera as THREE.PerspectiveCamera).far ?? 100;
    _vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    const camPos = new THREE.Vector3().setFromMatrixPosition(camera.matrixWorld);

    if (clearBackground) {
      const bg = scene.background instanceof THREE.Color ? scene.background : new THREE.Color(0x1b1a2e);
      for (let y = Y0; y < Y0 + VH; y++) {
        for (let x = X0; x < X0 + VW; x++) {
          const i = y * this.W + x;
          this.color[i * 3] = bg.r;
          this.color[i * 3 + 1] = bg.g;
          this.color[i * 3 + 2] = bg.b;
          this.depth[i] = Infinity;
        }
      }
    }

    const lights: Light[] = [];
    scene.traverse((o) => {
      const dl = o as THREE.DirectionalLight;
      if (dl.isDirectionalLight) {
        const dir = new THREE.Vector3().setFromMatrixPosition(dl.matrixWorld).sub(new THREE.Vector3().setFromMatrixPosition(dl.target.matrixWorld)).normalize();
        lights.push({ kind: 'dir', dir, color: dl.color.clone().multiplyScalar(dl.intensity) });
      }
      const hl = o as THREE.HemisphereLight;
      if (hl.isHemisphereLight) {
        lights.push({ kind: 'hemi', color: new THREE.Color(), sky: hl.color.clone().multiplyScalar(hl.intensity), ground: hl.groundColor.clone().multiplyScalar(hl.intensity) });
      }
      const al = o as THREE.AmbientLight;
      if (al.isAmbientLight) lights.push({ kind: 'ambient', color: al.color.clone().multiplyScalar(al.intensity) });
    });
    const fog = scene.fog as THREE.Fog | null;

    const opaque: THREE.Object3D[] = [];
    const transparent: THREE.Object3D[] = [];
    scene.traverseVisible((o) => {
      const m = o as THREE.Mesh;
      const s = o as THREE.Sprite;
      if (s.isSprite) transparent.push(o);
      else if (m.isMesh && m.name !== 'kb-sky') {
        const material = m.material as THREE.Material;
        (material.transparent ? transparent : opaque).push(o);
      }
    });
    // Like three: sort by the matrixWorld position, without recomputing the matrix.
    const wp = (o: THREE.Object3D): THREE.Vector3 => new THREE.Vector3().setFromMatrixPosition(o.matrixWorld);
    transparent.sort((a, b) => a.renderOrder - b.renderOrder || wp(b).distanceToSquared(camPos) - wp(a).distanceToSquared(camPos));

    opaque.sort((a, b) => a.renderOrder - b.renderOrder);
    for (const o of [...opaque, ...transparent]) {
      this.drawCalls++;
      if ((o as THREE.Sprite).isSprite) {
        this.drawSprite(o as THREE.Sprite, camera, X0, Y0, VW, VH);
        continue;
      }
      this.drawMesh(o as THREE.Mesh, lights, fog, camPos, X0, Y0, VW, VH);
    }
  }

  private drawSprite(s: THREE.Sprite, camera: THREE.Camera, X0: number, Y0: number, VW: number, VH: number): void {
    const mat = s.material;
    const p = new THREE.Vector3().setFromMatrixPosition(s.matrixWorld);
    _clip.set(p.x, p.y, p.z, 1).applyMatrix4(_vp);
    if (_clip.w <= 0.01) return;
    const sx = X0 + (_clip.x / _clip.w * 0.5 + 0.5) * VW;
    const sy = Y0 + (1 - (_clip.y / _clip.w * 0.5 + 0.5)) * VH;
    const z = _clip.z / _clip.w;
    const scale = new THREE.Vector3().setFromMatrixScale(s.matrixWorld).x;
    const proj = (camera as THREE.PerspectiveCamera).projectionMatrix.elements[5];
    const radius = (scale * 0.5 * proj / _clip.w) * VH * 0.5;
    const additive = mat.blending === THREE.AdditiveBlending;
    const r = mat.color.r, g = mat.color.g, b = mat.color.b;
    for (let y = Math.max(Y0, Math.floor(sy - radius)); y < Math.min(Y0 + VH, Math.ceil(sy + radius)); y++) {
      for (let x = Math.max(X0, Math.floor(sx - radius)); x < Math.min(X0 + VW, Math.ceil(sx + radius)); x++) {
        const d = Math.hypot(x + 0.5 - sx, y + 0.5 - sy) / radius;
        if (d >= 1) continue;
        const i = y * this.W + x;
        if (z > this.depth[i]) continue;
        const t = 1 - d;
        const a = t * t * (0.35 + 0.65 * t) * mat.opacity;
        if (additive) {
          this.color[i * 3] += r * a;
          this.color[i * 3 + 1] += g * a;
          this.color[i * 3 + 2] += b * a;
        } else {
          this.color[i * 3] += (r - this.color[i * 3]) * a;
          this.color[i * 3 + 1] += (g - this.color[i * 3 + 1]) * a;
          this.color[i * 3 + 2] += (b - this.color[i * 3 + 2]) * a;
        }
      }
    }
  }

  private drawMesh(mesh: THREE.Mesh, lights: Light[], fog: THREE.Fog | null, camPos: THREE.Vector3, X0: number, Y0: number, VW: number, VH: number): void {
    const geo = mesh.geometry;
    const pos = geo.getAttribute('position') as THREE.BufferAttribute;
    if (!pos) return;
    const index = geo.getIndex();
    const material = mesh.material as THREE.MeshLambertMaterial & THREE.MeshBasicMaterial;
    const colAttr = material.vertexColors ? (geo.getAttribute('color') as THREE.BufferAttribute | undefined) : undefined;
    const lit = (material as THREE.MeshLambertMaterial).isMeshLambertMaterial === true;
    const transparent = material.transparent;
    const additive = material.blending === THREE.AdditiveBlending;
    const doubleSide = material.side === THREE.DoubleSide;
    const useFog = fog !== null && material.fog !== false;
    // A net texture cannot be sampled here: show it as a light veil instead.
    const veil = material.map ? 0.28 : 1;
    const baseR = material.color ? material.color.r : 1;
    const baseG = material.color ? material.color.g : 1;
    const baseB = material.color ? material.color.b : 1;
    const skinned = (mesh as THREE.SkinnedMesh).isSkinnedMesh === true;
    const count = index ? index.count : pos.count;
    // Clip-space polygon scratch: up to 5 vertices of x, y, z, w, r, g, b, a.
    this.fog = useFog ? fog : null;
    const poly = new Float64Array(8 * 6);
    const tmp = new Float64Array(8 * 6);

    for (let t = 0; t < count; t += 3) {
      for (let k = 0; k < 3; k++) {
        const vi = index ? index.getX(t + k) : t + k;
        if (skinned) (mesh as THREE.SkinnedMesh).getVertexPosition(vi, _v[k]);
        else _v[k].fromBufferAttribute(pos, vi);
        _v[k].applyMatrix4(mesh.matrixWorld);
      }
      _e1.subVectors(_v[1], _v[0]);
      _e2.subVectors(_v[2], _v[0]);
      _n.crossVectors(_e1, _e2);
      if (_n.lengthSq() < 1e-16) continue;
      _n.normalize();
      const facing = _n.x * (camPos.x - _v[0].x) + _n.y * (camPos.y - _v[0].y) + _n.z * (camPos.z - _v[0].z);
      if (facing <= 0) {
        if (!doubleSide) continue;
        _n.multiplyScalar(-1);
      }

      // Light per face.
      let lr = 1, lg = 1, lb = 1;
      if (lit) {
        lr = 0; lg = 0; lb = 0;
        for (const L of lights) {
          if (L.kind === 'dir') {
            const d = Math.max(0, _n.dot(L.dir!));
            lr += L.color.r * d; lg += L.color.g * d; lb += L.color.b * d;
          } else if (L.kind === 'hemi') {
            const w = 0.5 + 0.5 * _n.y;
            lr += L.ground!.r + (L.sky!.r - L.ground!.r) * w;
            lg += L.ground!.g + (L.sky!.g - L.ground!.g) * w;
            lb += L.ground!.b + (L.sky!.b - L.ground!.b) * w;
          } else {
            lr += L.color.r; lg += L.color.g; lb += L.color.b;
          }
        }
        lr /= Math.PI; lg /= Math.PI; lb /= Math.PI;
      }

      let n = 3;
      for (let k = 0; k < 3; k++) {
        const vi = index ? index.getX(t + k) : t + k;
        _clip.set(_v[k].x, _v[k].y, _v[k].z, 1).applyMatrix4(_vp);
        let r = baseR, g = baseG, b = baseB, a = material.opacity * veil;
        if (colAttr) {
          r *= colAttr.getX(vi); g *= colAttr.getY(vi); b *= colAttr.getZ(vi);
          if (colAttr.itemSize === 4) a *= colAttr.getW(vi);
        }
        r *= lr; g *= lg; b *= lb;
        poly.set([_clip.x, _clip.y, _clip.z, _clip.w, r, g, b, a], k * 8);
      }

      // Clip against the near plane (z > -w).
      let m = 0;
      for (let k = 0; k < n; k++) {
        const a0 = k * 8, b0 = ((k + 1) % n) * 8;
        const da = poly[a0 + 2] + poly[a0 + 3];
        const db = poly[b0 + 2] + poly[b0 + 3];
        if (da > 0) {
          for (let q = 0; q < 8; q++) tmp[m * 8 + q] = poly[a0 + q];
          m++;
        }
        if ((da > 0) !== (db > 0)) {
          const f = da / (da - db);
          for (let q = 0; q < 8; q++) tmp[m * 8 + q] = poly[a0 + q] + (poly[b0 + q] - poly[a0 + q]) * f;
          m++;
        }
      }
      if (m < 3) continue;
      n = m;
      // To screen space.
      for (let k = 0; k < n; k++) {
        const o = k * 8;
        const w = tmp[o + 3];
        tmp[o] = X0 + (tmp[o] / w * 0.5 + 0.5) * VW;
        tmp[o + 1] = Y0 + (1 - (tmp[o + 1] / w * 0.5 + 0.5)) * VH;
        tmp[o + 2] = tmp[o + 2] / w;
      }
      this.triangles++;
      for (let k = 1; k < n - 1; k++) this.fill(tmp, 0, k * 8, (k + 1) * 8, X0, Y0, VW, VH, transparent, additive, material.depthWrite !== false);
    }
  }

  private fill(v: Float64Array, a: number, b: number, c: number, X0: number, Y0: number, VW: number, VH: number, transparent: boolean, additive: boolean, depthWrite = true): void {
    const ax = v[a], ay = v[a + 1], bx = v[b], by = v[b + 1], cx = v[c], cy = v[c + 1];
    const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    if (Math.abs(area) < 1e-9) return;
    const minX = Math.max(X0, Math.floor(Math.min(ax, bx, cx)));
    const maxX = Math.min(X0 + VW - 1, Math.ceil(Math.max(ax, bx, cx)));
    const minY = Math.max(Y0, Math.floor(Math.min(ay, by, cy)));
    const maxY = Math.min(Y0 + VH - 1, Math.ceil(Math.max(ay, by, cy)));
    const inv = 1 / area;
    for (let y = minY; y <= maxY; y++) {
      const py = y + 0.5;
      for (let x = minX; x <= maxX; x++) {
        const px = x + 0.5;
        const w0 = ((bx - px) * (cy - py) - (by - py) * (cx - px)) * inv;
        const w1 = ((cx - px) * (ay - py) - (cy - py) * (ax - px)) * inv;
        const w2 = 1 - w0 - w1;
        if (w0 < 0 || w1 < 0 || w2 < 0) continue;
        const z = w0 * v[a + 2] + w1 * v[b + 2] + w2 * v[c + 2];
        const i = y * this.W + x;
        if (z >= this.depth[i]) continue;
        let r = w0 * v[a + 4] + w1 * v[b + 4] + w2 * v[c + 4];
        let g = w0 * v[a + 5] + w1 * v[b + 5] + w2 * v[c + 5];
        let bl = w0 * v[a + 6] + w1 * v[b + 6] + w2 * v[c + 6];
        if (this.fog) {
          const n = this.near, f = this.far;
          const metres = (2 * f * n) / (f + n - z * (f - n));
          const t = Math.min(1, Math.max(0, (metres - this.fog.near) / (this.fog.far - this.fog.near)));
          const k = t * t * (3 - 2 * t);
          r += (this.fog.color.r - r) * k; g += (this.fog.color.g - g) * k; bl += (this.fog.color.b - bl) * k;
        }
        if (!transparent) {
          if (depthWrite) this.depth[i] = z;
          this.color[i * 3] = r;
          this.color[i * 3 + 1] = g;
          this.color[i * 3 + 2] = bl;
        } else {
          const al = w0 * v[a + 7] + w1 * v[b + 7] + w2 * v[c + 7];
          if (additive) {
            this.color[i * 3] += r * al;
            this.color[i * 3 + 1] += g * al;
            this.color[i * 3 + 2] += bl * al;
          } else {
            this.color[i * 3] += (r - this.color[i * 3]) * al;
            this.color[i * 3 + 1] += (g - this.color[i * 3 + 1]) * al;
            this.color[i * 3 + 2] += (bl - this.color[i * 3 + 2]) * al;
          }
        }
      }
    }
  }

  /** Thin guide line in output pixels (for framing checks). */
  line(x0: number, y0: number, x1: number, y1: number, hex: number): void {
    _c.setHex(hex);
    const ss = this.ss;
    const steps = Math.ceil(Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)) * ss);
    for (let s = 0; s <= steps; s++) {
      const x = Math.round((x0 + ((x1 - x0) * s) / steps) * ss);
      const y = Math.round((y0 + ((y1 - y0) * s) / steps) * ss);
      for (let dy = 0; dy < ss; dy++) {
        for (let dx = 0; dx < ss; dx++) {
          const xx = x + dx, yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= this.W || yy >= this.H) continue;
          const i = yy * this.W + xx;
          this.color[i * 3] = _c.r;
          this.color[i * 3 + 1] = _c.g;
          this.color[i * 3 + 2] = _c.b;
        }
      }
    }
  }

  save(path: string): void {
    const { w, h, ss } = this;
    const raw = Buffer.alloc((w * 3 + 1) * h);
    const k = 1 / (ss * ss);
    for (let y = 0; y < h; y++) {
      raw[y * (w * 3 + 1)] = 0;
      for (let x = 0; x < w; x++) {
        let r = 0, g = 0, b = 0;
        for (let sy = 0; sy < ss; sy++) {
          for (let sx = 0; sx < ss; sx++) {
            const i = ((y * ss + sy) * this.W + x * ss + sx) * 3;
            r += this.color[i];
            g += this.color[i + 1];
            b += this.color[i + 2];
          }
        }
        const o = y * (w * 3 + 1) + 1 + x * 3;
        raw[o] = Math.round(toSrgb(r * k) * 255);
        raw[o + 1] = Math.round(toSrgb(g * k) * 255);
        raw[o + 2] = Math.round(toSrgb(b * k) * 255);
      }
    }
    const chunk = (type: string, data: Buffer): Buffer => {
      const len = Buffer.alloc(4);
      len.writeUInt32BE(data.length);
      const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
      const crc = Buffer.alloc(4);
      crc.writeUInt32BE(crc32(body) >>> 0);
      return Buffer.concat([len, body, crc]);
    };
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(w, 0);
    ihdr.writeUInt32BE(h, 4);
    ihdr[8] = 8;
    ihdr[9] = 2;
    const png = Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk('IHDR', ihdr),
      chunk('IDAT', deflateSync(raw)),
      chunk('IEND', Buffer.alloc(0)),
    ]);
    writeFileSync(path, png);
  }
}
