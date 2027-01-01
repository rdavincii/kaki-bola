/**
 * The story's characters and items in the town.
 * Spawned from ctx.story.getEntities() and refreshed by diffing on id, so a character
 * whose data did not change keeps its rig and does not pop.
 */
import * as THREE from 'three';
import type {
  AnimState,
  CharacterRig,
  GameContext,
  MarkerKind,
  MarkerRig,
  NpcPose,
  WorldEntity,
} from '../core/contracts';
import { CHARACTER_HEIGHT } from '../core/contracts';
import { PALETTE, angleDelta, damp, mat } from '../core/gfx';
import type { Blocker } from './player';

/** Rigs further than this from the camera are hidden and not animated. */
const SHOW_DIST = 45;
const HIDE_DIST = 49;
/** A marker closer to the lens than this is hidden: it floats at lens height and fills the screen. */
const MARKER_NEAR = 2.6;
/** How close the player must be to interact. */
export const INTERACT_RANGE = 2.4;

const POSE_ANIM: Record<NpcPose, AnimState> = { idle: 'idle', sit: 'sit', juggle: 'juggle', cheer: 'cheer' };

export interface Ent {
  data: WorldEntity;
  lookKey: string;
  rig: CharacterRig | null;
  pickup: MarkerRig | null;
  marker: MarkerRig | null;
  stool: THREE.Mesh | null;
  yaw: number;
  shown: boolean;
  talking: boolean;
  blocker: Blocker;
}

export class Entities {
  readonly list: Ent[] = [];
  /** Round obstacles for the player and the ball. Index-aligned with `list`. */
  readonly blockers: Blocker[] = [];
  private stoolGeo: THREE.CylinderGeometry | null = null;

  constructor(
    private readonly ctx: GameContext,
    private readonly scene: THREE.Scene,
  ) {}

  find(id: string): Ent | null {
    for (let i = 0; i < this.list.length; i++) if (this.list[i].data.id === id) return this.list[i];
    return null;
  }

  /** Bring the town in line with the story. Unchanged entities are left alone. */
  sync(): void {
    let wanted: WorldEntity[];
    try {
      wanted = this.ctx.story.getEntities();
    } catch (err) {
      console.error('[world] story.getEntities failed', err);
      return;
    }
    const keep = new Set<string>();
    for (const w of wanted) keep.add(w.id);

    for (let i = this.list.length - 1; i >= 0; i--) {
      const e = this.list[i];
      const next = wanted.find((w) => w.id === e.data.id);
      // Gone, or changed kind: drop it (a changed kind is rebuilt below).
      if (!keep.has(e.data.id) || !next || next.kind !== e.data.kind) {
        this.destroy(e);
        this.list.splice(i, 1);
        this.blockers.splice(i, 1);
      }
    }

    for (const w of wanted) {
      const existing = this.find(w.id);
      try {
        if (existing) this.refresh(existing, w);
        else this.spawn(w);
      } catch (err) {
        console.error(`[world] could not build entity "${w.id}"`, err);
      }
    }
  }

  private spawn(w: WorldEntity): void {
    const e: Ent = {
      data: { ...w },
      lookKey: '',
      rig: null,
      pickup: null,
      marker: null,
      stool: null,
      yaw: w.yaw,
      shown: true,
      talking: false,
      blocker: { x: w.x, z: w.z, r: 0.38, active: w.kind === 'npc' },
    };
    if (w.kind === 'npc') {
      if (!w.look) throw new Error('npc without a look');
      e.lookKey = JSON.stringify(w.look);
      e.rig = this.ctx.art.createCharacter(w.look);
      e.rig.root.position.set(w.x, 0, w.z);
      e.rig.root.rotation.y = w.yaw;
      e.rig.setState(POSE_ANIM[w.pose ?? 'idle']);
      this.scene.add(e.rig.root);
    } else {
      e.pickup = this.ctx.art.createPickup('item');
      e.pickup.root.position.set(w.x, 0, w.z);
      e.pickup.root.rotation.y = w.yaw;
      this.scene.add(e.pickup.root);
    }
    this.setMarker(e, w.marker);
    this.setStool(e);
    this.list.push(e);
    this.blockers.push(e.blocker);
  }

  private refresh(e: Ent, w: WorldEntity): void {
    const old = e.data;
    const moved = old.x !== w.x || old.z !== w.z;
    const poseChanged = (old.pose ?? 'idle') !== (w.pose ?? 'idle');
    const markerChanged = old.marker !== w.marker;
    e.data = { ...w };

    if (e.rig) {
      if (w.look) {
        const key = JSON.stringify(w.look);
        if (key !== e.lookKey) {
          e.rig.setLook(w.look);
          e.lookKey = key;
        }
      }
      if (moved) {
        e.rig.root.position.set(w.x, 0, w.z);
        e.yaw = w.yaw;
        e.rig.root.rotation.y = w.yaw;
      }
      if (poseChanged && !e.talking) e.rig.setState(POSE_ANIM[w.pose ?? 'idle']);
    }
    if (e.pickup && moved) e.pickup.root.position.set(w.x, 0, w.z);
    e.blocker.x = w.x;
    e.blocker.z = w.z;
    if (markerChanged || moved || poseChanged) this.setMarker(e, w.marker);
    if (moved || poseChanged) this.setStool(e);
  }

  private markerHeight(e: Ent): number {
    if (e.data.kind === 'item') return 1.25;
    const scale = e.data.look?.scale ?? 1;
    const h = CHARACTER_HEIGHT * scale;
    return (e.data.pose === 'sit' ? h * 0.74 : h) + 0.42;
  }

  private setMarker(e: Ent, kind: MarkerKind | null): void {
    if (e.marker) {
      e.marker.root.removeFromParent();
      e.marker.dispose();
      e.marker = null;
    }
    if (!kind) return;
    e.marker = this.ctx.art.createMarker(kind);
    e.marker.root.position.set(e.data.x, this.markerHeight(e), e.data.z);
    e.marker.root.visible = e.shown;
    this.scene.add(e.marker.root);
  }

  /** A seated character gets a plastic stool: the rig sits on a seat 0.4 m high. */
  private setStool(e: Ent): void {
    const want = e.data.kind === 'npc' && e.data.pose === 'sit';
    if (!want) {
      if (e.stool) {
        e.stool.removeFromParent();
        e.stool = null;
      }
      return;
    }
    if (!this.stoolGeo) this.stoolGeo = new THREE.CylinderGeometry(0.17, 0.21, 0.4, 7);
    if (!e.stool) {
      // No shadow of its own: the character on it throws one.
      e.stool = new THREE.Mesh(this.stoolGeo, mat(PALETTE.sambal, { surface: 'plastic' }));
      e.stool.receiveShadow = true;
      this.scene.add(e.stool);
    }
    e.stool.position.set(e.data.x, 0.2, e.data.z);
    e.stool.visible = e.shown;
  }

  private destroy(e: Ent): void {
    if (e.rig) {
      e.rig.root.removeFromParent();
      e.rig.dispose();
    }
    if (e.pickup) {
      e.pickup.root.removeFromParent();
      e.pickup.dispose();
    }
    if (e.marker) {
      e.marker.root.removeFromParent();
      e.marker.dispose();
    }
    if (e.stool) e.stool.removeFromParent();
    e.rig = null;
    e.pickup = null;
    e.marker = null;
    e.stool = null;
    e.blocker.active = false;
  }

  /**
   * Animate what is near the camera, hide what is far, and return the closest
   * entity within reach of the player (or null).
   */
  update(dt: number, px: number, pz: number, camX: number, camZ: number): Ent | null {
    let best: Ent | null = null;
    let bestD2 = INTERACT_RANGE * INTERACT_RANGE;
    for (let i = 0; i < this.list.length; i++) {
      const e = this.list[i];
      const d = e.data;
      const cdx = d.x - camX;
      const cdz = d.z - camZ;
      const cd2 = cdx * cdx + cdz * cdz;
      const shown = e.shown ? cd2 < HIDE_DIST * HIDE_DIST : cd2 < SHOW_DIST * SHOW_DIST;
      if (shown !== e.shown) {
        e.shown = shown;
        if (e.rig) e.rig.root.visible = shown;
        if (e.pickup) e.pickup.root.visible = shown;
        if (e.marker) e.marker.root.visible = shown;
        if (e.stool) e.stool.visible = shown;
        e.blocker.active = shown && d.kind === 'npc';
      }
      if (!shown) continue;

      const pdx = px - d.x;
      const pdz = pz - d.z;
      const pd2 = pdx * pdx + pdz * pdz;
      if (e.rig) {
        // Turn to the player while talking, back to the post afterwards.
        const want = e.talking && pd2 > 0.01 ? Math.atan2(pdx, pdz) : d.yaw;
        const turn = angleDelta(e.yaw, want);
        if (turn > 0.001 || turn < -0.001) {
          e.yaw += turn * damp(8, dt);
          e.rig.root.rotation.y = e.yaw;
        }
        e.rig.update(dt);
      }
      if (e.pickup) e.pickup.update(dt);
      if (e.marker) {
        e.marker.root.visible = cd2 > MARKER_NEAR * MARKER_NEAR;
        e.marker.update(dt);
      }
      if (pd2 < bestD2) {
        bestD2 = pd2;
        best = e;
      }
    }
    return best;
  }

  /** Start or stop the talking pose of a character. */
  setTalking(e: Ent, talking: boolean): void {
    if (e.talking === talking) return;
    e.talking = talking;
    if (!e.rig) return;
    const pose = e.data.pose ?? 'idle';
    // Only a standing character switches to the talk loop: a juggler or a sitter keeps the pose.
    if (talking) {
      if (pose === 'idle') e.rig.setState('talk');
    } else {
      e.rig.setState(POSE_ANIM[pose]);
    }
  }

  /** Remove everything (on scene exit). */
  clear(): void {
    for (const e of this.list) this.destroy(e);
    this.list.length = 0;
    this.blockers.length = 0;
    if (this.stoolGeo) {
      this.stoolGeo.dispose();
      this.stoolGeo = null;
    }
  }
}
