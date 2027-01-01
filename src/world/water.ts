/**
 * The two bodies of water in town: the park pond (a mirror with caustics) and the shallow
 * stream in the big monsoon drain. The rigs come from createWater(); they live for one visit.
 * The basins they lie in are town geometry (POND and BIG_DRAIN in town.ts).
 */
import type * as THREE from 'three';
import type { WaterRig } from '../core/contracts';
import { createWater } from '../core/gfx';
import { BIG_DRAIN, POND } from './town';

/**
 * The pond mirrors the scene only while the camera is this close: the mirror draws the whole
 * town a second time. Further out a second rig without the mirror takes its place, and there
 * the pond is a thin sliver that reflects nothing but sky anyway.
 */
const MIRROR_ON = 24;
const MIRROR_OFF = 28;

const POND_COLOR = 0x5fae9a;
const POND_DEEP = 0x1f5a52;
const DRAIN_COLOR = 0x93b3a2;
const DRAIN_DEEP = 0x3d5a55;

function setCulled(rig: WaterRig, on: boolean): void {
  rig.root.traverse((o) => {
    o.frustumCulled = on;
  });
}

function pondRig(reflect: boolean): WaterRig {
  const rig = createWater({
    width: POND.r * 2,
    depth: POND.r * 2,
    shape: 'disc',
    level: POND.level,
    bedDepth: POND.bedDepth,
    color: POND_COLOR,
    deepColor: POND_DEEP,
    reflect,
  });
  rig.root.position.set(POND.x, 0, POND.z);
  rig.root.name = reflect ? 'pond-mirror' : 'pond-far';
  return rig;
}

export class TownWater {
  private mirror: WaterRig | null = null;
  private far: WaterRig | null = null;
  private drain: WaterRig | null = null;
  private near = false;
  /** Frames left in which everything is drawn wherever the camera looks (see spawn). */
  private warm = 0;

  constructor(private readonly scene: THREE.Scene) {}

  spawn(): void {
    this.dispose();
    this.mirror = pondRig(true);
    this.far = pondRig(false);
    this.drain = createWater({
      width: BIG_DRAIN.width,
      depth: BIG_DRAIN.length,
      shape: 'rect',
      level: BIG_DRAIN.level,
      bedDepth: BIG_DRAIN.bedDepth,
      color: DRAIN_COLOR,
      deepColor: DRAIN_DEEP,
      flowZ: BIG_DRAIN.flowZ,
      reflect: false,
    });
    this.drain.root.position.set(BIG_DRAIN.x, 0, BIG_DRAIN.z);
    this.drain.root.name = 'drain-water';
    this.scene.add(this.mirror.root, this.far.root, this.drain.root);
    // Draw all three on the first frame, behind the fade, so their shaders are compiled then
    // and not in the middle of a run through the park.
    this.warm = 2;
    for (const rig of [this.mirror, this.far, this.drain]) setCulled(rig, false);
  }

  update(dt: number, camX: number, camZ: number): void {
    if (!this.mirror || !this.far || !this.drain) return;
    if (this.warm > 0) {
      this.warm--;
      if (this.warm > 0) return;
      setCulled(this.mirror, true);
      setCulled(this.far, true);
      setCulled(this.drain, true);
    }
    const dx = POND.x - camX;
    const dz = POND.z - camZ;
    const reach = this.near ? MIRROR_OFF : MIRROR_ON;
    this.near = dx * dx + dz * dz < reach * reach;
    this.mirror.root.visible = this.near;
    this.far.root.visible = !this.near;
    (this.near ? this.mirror : this.far).update(dt);
    this.drain.update(dt);
  }

  dispose(): void {
    this.mirror?.dispose();
    this.far?.dispose();
    this.drain?.dispose();
    this.mirror = null;
    this.far = null;
    this.drain = null;
    this.near = false;
  }
}
