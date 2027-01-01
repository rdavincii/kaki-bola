/**
 * Small free-roam systems: the objective beacon and the ten hidden old footballs.
 */
import * as THREE from 'three';
import type { GameContext, MarkerRig, Vec2 } from '../core/contracts';
import { PALETTE, mat } from '../core/gfx';
import { OLD_BALLS } from './town';

/* ------------------------------------------------------------------ */
/* Objective beacon                                                    */
/* ------------------------------------------------------------------ */

/**
 * A tall shaft of light with a bouncing arrow and a pulsing ground ring at the
 * objective, so the player always knows where to go. Built once, kept between visits.
 */
export class Beacon {
  readonly root = new THREE.Group();
  private pillar: THREE.Mesh;
  private arrow: THREE.Mesh;
  private ring: THREE.Mesh;
  private t = 0;
  private active = false;

  constructor() {
    const glow = mat(PALETTE.kunyit, { unlit: true, transparent: true, opacity: 0.26, doubleSide: true });
    // Twice as bright as the plain colour: a soft halo on high quality, the same yellow on low.
    const solid = mat(PALETTE.kunyit, { unlit: true, emissive: PALETTE.kunyit, emissiveIntensity: 2 });
    const ringMat = mat(PALETTE.kunyit, { unlit: true, transparent: true, opacity: 0.55, doubleSide: true });

    this.pillar = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.62, 30, 10, 1, true), glow);
    this.pillar.position.y = 19;
    this.arrow = new THREE.Mesh(new THREE.ConeGeometry(0.42, 0.85, 4), solid);
    this.arrow.rotation.x = Math.PI;
    const ringGeo = new THREE.RingGeometry(0.95, 1.2, 28);
    ringGeo.rotateX(-Math.PI / 2);
    this.ring = new THREE.Mesh(ringGeo, ringMat);
    this.ring.position.y = 0.09;
    this.root.add(this.pillar, this.arrow, this.ring);
    this.root.visible = false;
    this.root.name = 'objective-beacon';
  }

  setTarget(target: Vec2 | null): void {
    this.active = target !== null;
    this.root.visible = this.active;
    if (target) this.root.position.set(target.x, 0, target.z);
  }

  update(dt: number, px: number, pz: number): void {
    if (!this.active) return;
    this.t += dt;
    const dx = px - this.root.position.x;
    const dz = pz - this.root.position.z;
    const near = dx * dx + dz * dz < 16;
    // Up close the shaft gets out of the way; the arrow and ring stay.
    this.pillar.visible = !near;
    this.arrow.position.y = 3.35 + Math.sin(this.t * 3.2) * 0.28;
    this.arrow.rotation.y = this.t * 1.8;
    const s = 1 + Math.sin(this.t * 2.4) * 0.14;
    this.ring.scale.set(s, 1, s);
  }

  dispose(): void {
    this.root.removeFromParent();
    this.pillar.geometry.dispose();
    this.arrow.geometry.dispose();
    this.ring.geometry.dispose();
  }
}

/* ------------------------------------------------------------------ */
/* Hidden old footballs                                                */
/* ------------------------------------------------------------------ */

const PICKUP_RANGE = 1.15;
const PICKUP_SHOW = 45;

interface Pickup {
  id: string;
  x: number;
  z: number;
  rig: MarkerRig;
  shown: boolean;
}

export class OldBalls {
  private items: Pickup[] = [];

  constructor(
    private readonly ctx: GameContext,
    private readonly scene: THREE.Scene,
  ) {}

  /** Spawn every ball that has not been found yet. */
  spawn(): void {
    const found = this.ctx.state.collectibles;
    for (const b of OLD_BALLS) {
      if (found.includes(b.id)) continue;
      try {
        const rig = this.ctx.art.createPickup('ball');
        rig.root.position.set(b.x, 0, b.z);
        this.scene.add(rig.root);
        this.items.push({ id: b.id, x: b.x, z: b.z, rig, shown: true });
      } catch (err) {
        console.error(`[world] could not build pickup "${b.id}"`, err);
      }
    }
  }

  update(dt: number, px: number, pz: number, camX: number, camZ: number, canCollect: boolean): void {
    for (let i = this.items.length - 1; i >= 0; i--) {
      const it = this.items[i];
      const cdx = it.x - camX;
      const cdz = it.z - camZ;
      const shown = cdx * cdx + cdz * cdz < PICKUP_SHOW * PICKUP_SHOW;
      if (shown !== it.shown) {
        it.shown = shown;
        it.rig.root.visible = shown;
      }
      if (!shown) continue;
      it.rig.update(dt);
      const dx = it.x - px;
      const dz = it.z - pz;
      if (canCollect && dx * dx + dz * dz < PICKUP_RANGE * PICKUP_RANGE) {
        this.items.splice(i, 1);
        it.rig.root.removeFromParent();
        it.rig.dispose();
        this.collect(it.id);
      }
    }
  }

  private collect(id: string): void {
    const ctx = this.ctx;
    const list = ctx.state.collectibles;
    if (!list.includes(id)) list.push(id);
    try {
      ctx.progression.awardCollectible(id);
    } catch (err) {
      console.error('[world] awardCollectible failed', err);
    }
    // Progression may also record the id: keep exactly one copy.
    for (let i = list.length - 1; i > list.indexOf(id); i--) if (list[i] === id) list.splice(i, 1);

    const total = OLD_BALLS.length;
    let found = 0;
    for (const b of OLD_BALLS) if (list.includes(b.id)) found++;
    ctx.events.emit('collectible:found', { id, found, total });
    ctx.events.emit('state:changed', {});
    ctx.audio.play('collect');
    if (found >= total) ctx.ui.toast(`All ${total} old footballs found! Taman Harmoni has no secrets left.`, 'good');
    else ctx.ui.toast(`Old football found!  ${found} / ${total}`, 'good');
  }

  dispose(): void {
    for (const it of this.items) {
      it.rig.root.removeFromParent();
      it.rig.dispose();
    }
    this.items.length = 0;
  }
}
