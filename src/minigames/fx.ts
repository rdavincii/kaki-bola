/**
 * Juice shared by both minigames: sparks, expanding rings, floating text and
 * camera shake. Everything is pooled: nothing is allocated while a game runs.
 *
 * Brightness. The frame is linear HDR, tone-mapped with ACES, which dulls a plain unlit
 * colour. Everything here is unlit and states how bright it is with a LEVEL: the linear value
 * of its strongest colour channel. Low quality has no bloom, and there a raised level still
 * shows as a brighter, hotter colour than the painted set around it.
 */
import * as THREE from 'three';
import { mat } from '../core/gfx';

export const LEVEL = {
  /** As painted: dust, grit, misses. */
  matte: 0,
  /** Vivid, but under the bloom threshold (1.5, knee from 1.25): things you aim with. */
  bright: 1.2,
  /** Just over the threshold: a thin halo. */
  halo: 1.9,
  /** A flash: blooms clearly for a moment. */
  glow: 2.6,
} as const;

const probe = new THREE.Color();

/** Factor that brings the strongest channel of a colour to `level`. */
function gain(color: THREE.Color, level: number): number {
  return level <= 0 ? 1 : level / Math.max(color.r, color.g, color.b, 1e-3);
}

/** Write `color` at a brightness level into `out`. Allocates nothing. */
export function setLevel(out: THREE.Color, color: number, level: number): THREE.Color {
  out.setHex(color);
  return out.multiplyScalar(gain(out, level));
}

/** A shared unlit material at a brightness level. */
export function glowMat(color: number, level: number, opacity = 1): THREE.Material {
  return mat(color, {
    unlit: true,
    emissive: color,
    emissiveIntensity: gain(probe.setHex(color), level),
    transparent: opacity < 1,
    opacity,
  });
}

/** CSS colour for a 0xRRGGBB number. */
export function cssColor(color: number): string {
  return `#${color.toString(16).padStart(6, '0')}`;
}

/* ------------------------------------------------------------------ */
/* Camera shake                                                        */
/* ------------------------------------------------------------------ */

export class Shake {
  private trauma = 0;
  private t = 0;

  /** Add 0..1 of shake. */
  kick(amount: number): void {
    this.trauma = Math.min(1, this.trauma + amount);
  }

  update(dt: number): void {
    this.t += dt;
    this.trauma = Math.max(0, this.trauma - dt * 2.4);
  }

  /** Call after placing the camera and before lookAt. */
  apply(camera: THREE.Camera, strength = 0.14): void {
    if (this.trauma <= 0) return;
    const s = this.trauma * this.trauma * strength;
    camera.position.x += Math.sin(this.t * 71) * s;
    camera.position.y += Math.sin(this.t * 53 + 1.7) * s;
  }
}

/* ------------------------------------------------------------------ */
/* Sparks                                                              */
/* ------------------------------------------------------------------ */

export class Sparks {
  readonly mesh: THREE.InstancedMesh;
  private readonly max: number;
  private readonly pos: Float32Array;
  private readonly vel: Float32Array;
  private readonly life: Float32Array;
  private readonly span: Float32Array;
  private readonly size: Float32Array;
  private readonly dummy = new THREE.Object3D();
  private readonly color = new THREE.Color();
  private next = 0;
  private live = 0;

  constructor(max = 56) {
    this.max = max;
    this.pos = new Float32Array(max * 3);
    this.vel = new Float32Array(max * 3);
    this.life = new Float32Array(max);
    this.span = new Float32Array(max);
    this.size = new Float32Array(max);
    const geo = new THREE.OctahedronGeometry(1, 0);
    const material = new THREE.MeshBasicMaterial({ color: 0xffffff });
    this.mesh = new THREE.InstancedMesh(geo, material, max);
    this.mesh.frustumCulled = false;
    this.dummy.scale.setScalar(0);
    this.dummy.updateMatrix();
    this.color.set(0xffffff);
    for (let i = 0; i < max; i++) {
      this.mesh.setMatrixAt(i, this.dummy.matrix);
      this.mesh.setColorAt(i, this.color);
    }
  }

  /**
   * @param speed metres per second, outward
   * @param depth how much of the burst goes along z (0 = a flat disc facing the camera)
   * @param level how bright, see LEVEL. Dust and grit are matte.
   */
  burst(x: number, y: number, z: number, color: number, count: number, speed: number, size = 0.07, depth = 0.5, life = 0.55, level: number = LEVEL.glow): void {
    setLevel(this.color, color, level);
    for (let n = 0; n < count; n++) {
      const i = this.next;
      this.next = (this.next + 1) % this.max;
      const a = Math.random() * Math.PI * 2;
      const v = speed * (0.45 + Math.random() * 0.75);
      const j = i * 3;
      this.pos[j] = x;
      this.pos[j + 1] = y;
      this.pos[j + 2] = z;
      this.vel[j] = Math.cos(a) * v;
      this.vel[j + 1] = Math.sin(a) * v + speed * 0.35;
      this.vel[j + 2] = (Math.random() * 2 - 0.4) * v * depth;
      this.span[i] = life * (0.7 + Math.random() * 0.6);
      this.life[i] = this.span[i];
      this.size[i] = size * (0.6 + Math.random() * 0.8);
      this.mesh.setColorAt(i, this.color);
    }
    if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
    this.live = this.max;
  }

  update(dt: number): void {
    if (this.live <= 0) return;
    const d = this.dummy;
    let live = 0;
    for (let i = 0; i < this.max; i++) {
      if (this.life[i] <= 0) continue;
      const j = i * 3;
      this.life[i] -= dt;
      if (this.life[i] <= 0) {
        d.scale.setScalar(0);
      } else {
        live++;
        this.vel[j + 1] -= 7.5 * dt;
        this.pos[j] += this.vel[j] * dt;
        this.pos[j + 1] += this.vel[j + 1] * dt;
        this.pos[j + 2] += this.vel[j + 2] * dt;
        const u = this.life[i] / this.span[i];
        d.position.set(this.pos[j], this.pos[j + 1], this.pos[j + 2]);
        d.rotation.set(u * 9, u * 7 + i, 0);
        d.scale.setScalar(this.size[i] * (0.25 + 0.75 * u));
      }
      d.updateMatrix();
      this.mesh.setMatrixAt(i, d.matrix);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    this.live = live;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.mesh.dispose();
  }
}

/* ------------------------------------------------------------------ */
/* Expanding rings                                                     */
/* ------------------------------------------------------------------ */

interface Pulse {
  mesh: THREE.Mesh;
  material: THREE.MeshBasicMaterial;
  t: number;
  life: number;
  from: number;
  to: number;
}

export class Pulses {
  readonly group = new THREE.Group();
  private readonly geo = new THREE.RingGeometry(0.84, 1, 36);
  private readonly items: Pulse[] = [];
  private next = 0;

  constructor(count = 5) {
    for (let i = 0; i < count; i++) {
      const material = new THREE.MeshBasicMaterial({
        color: 0xffffff,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      const mesh = new THREE.Mesh(this.geo, material);
      mesh.visible = false;
      mesh.renderOrder = 3;
      this.group.add(mesh);
      this.items.push({ mesh, material, t: 0, life: 0, from: 0, to: 1 });
    }
  }

  /** A ring that grows from radius `from` to `to`. `flat` lays it on the ground. `level`: see LEVEL. */
  fire(x: number, y: number, z: number, color: number, from: number, to: number, life = 0.35, flat = false, level: number = LEVEL.glow): void {
    const p = this.items[this.next];
    this.next = (this.next + 1) % this.items.length;
    p.t = 0;
    p.life = life;
    p.from = from;
    p.to = to;
    setLevel(p.material.color, color, level);
    p.material.opacity = 1;
    p.mesh.position.set(x, y, z);
    p.mesh.rotation.set(flat ? -Math.PI / 2 : 0, 0, 0);
    p.mesh.scale.setScalar(from);
    p.mesh.visible = true;
  }

  update(dt: number): void {
    for (let i = 0; i < this.items.length; i++) {
      const p = this.items[i];
      if (!p.mesh.visible) continue;
      p.t += dt;
      const u = p.t / p.life;
      if (u >= 1) {
        p.mesh.visible = false;
        continue;
      }
      const ease = 1 - (1 - u) * (1 - u);
      p.mesh.scale.setScalar(p.from + (p.to - p.from) * ease);
      p.material.opacity = 1 - u;
    }
  }

  dispose(): void {
    this.group.removeFromParent();
    this.geo.dispose();
    for (const p of this.items) p.material.dispose();
  }
}

/* ------------------------------------------------------------------ */
/* Floating text                                                       */
/* ------------------------------------------------------------------ */

const POP_W = 256;
const POP_H = 96;

interface Popup {
  sprite: THREE.Sprite;
  material: THREE.SpriteMaterial;
  texture: THREE.CanvasTexture;
  pen: CanvasRenderingContext2D;
  t: number;
  life: number;
  y: number;
  rise: number;
  size: number;
}

export class Popups {
  readonly group = new THREE.Group();
  private readonly items: Popup[] = [];
  private next = 0;

  constructor(count = 6) {
    for (let i = 0; i < count; i++) {
      const canvas = document.createElement('canvas');
      canvas.width = POP_W;
      canvas.height = POP_H;
      const pen = canvas.getContext('2d');
      if (!pen) break;
      const texture = new THREE.CanvasTexture(canvas);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.generateMipmaps = false;
      texture.minFilter = THREE.LinearFilter;
      const material = new THREE.SpriteMaterial({ map: texture, transparent: true, depthTest: false, depthWrite: false });
      // Lifts the lettering back to full strength after tone mapping; never blooms.
      material.color.setScalar(LEVEL.bright);
      const sprite = new THREE.Sprite(material);
      sprite.visible = false;
      sprite.renderOrder = 10;
      this.group.add(sprite);
      this.items.push({ sprite, material, texture, pen, t: 0, life: 0, y: 0, rise: 0, size: 1 });
    }
  }

  /** Text that pops up at a point, floats upward and fades. `size` is its height in metres. */
  show(text: string, x: number, y: number, z: number, color: number, size = 0.5, life = 0.85, rise = 0.7): void {
    if (this.items.length === 0) return;
    const p = this.items[this.next];
    this.next = (this.next + 1) % this.items.length;

    const pen = p.pen;
    pen.clearRect(0, 0, POP_W, POP_H);
    let px = 60;
    pen.font = `900 ${px}px 'Kaki Stencil', Rubik, system-ui, sans-serif`;
    const wide = pen.measureText(text).width;
    if (wide > POP_W - 28) {
      px = Math.floor((px * (POP_W - 28)) / wide);
      pen.font = `900 ${px}px 'Kaki Stencil', Rubik, system-ui, sans-serif`;
    }
    pen.textAlign = 'center';
    pen.textBaseline = 'middle';
    pen.lineJoin = 'round';
    pen.lineWidth = Math.max(6, px * 0.22);
    pen.strokeStyle = '#1b1a2e';
    pen.strokeText(text, POP_W / 2, POP_H / 2 + 2);
    pen.fillStyle = cssColor(color);
    pen.fillText(text, POP_W / 2, POP_H / 2 + 2);
    p.texture.needsUpdate = true;

    p.t = 0;
    p.life = life;
    p.y = y;
    p.rise = rise;
    p.size = size;
    p.material.opacity = 1;
    p.sprite.position.set(x, y, z);
    p.sprite.scale.set(size * (POP_W / POP_H) * 0.4, size * 0.4, 1);
    p.sprite.visible = true;
  }

  update(dt: number): void {
    for (let i = 0; i < this.items.length; i++) {
      const p = this.items[i];
      if (!p.sprite.visible) continue;
      p.t += dt;
      const u = p.t / p.life;
      if (u >= 1) {
        p.sprite.visible = false;
        continue;
      }
      // Pop in with a little overshoot, then settle.
      let s = 1;
      if (u < 0.14) s = 0.4 + (u / 0.14) * 0.8;
      else if (u < 0.28) s = 1.2 - ((u - 0.14) / 0.14) * 0.2;
      const ease = 1 - (1 - u) * (1 - u);
      p.sprite.position.y = p.y + p.rise * ease;
      p.sprite.scale.set(p.size * (POP_W / POP_H) * s, p.size * s, 1);
      p.material.opacity = u > 0.65 ? 1 - (u - 0.65) / 0.35 : 1;
    }
  }

  dispose(): void {
    this.group.removeFromParent();
    for (const p of this.items) {
      p.texture.dispose();
      p.material.dispose();
    }
    this.items.length = 0;
  }
}
