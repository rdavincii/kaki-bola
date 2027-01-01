/**
 * CharacterRig: one skinned mesh (the whole body), its outline, a blob shadow and a ground
 * ring. Three draw calls at most on low quality, four on high (the outline), whatever the look.
 *
 * root
 *  ├─ body (scaled by look.scale)
 *  │   ├─ hips bone ─ spine ─ head / arms, thighs ─ shins ─ feet
 *  │   ├─ skinned mesh (cel shaded)
 *  │   └─ outline: the same geometry and skeleton, swollen in the vertex shader,
 *  │      back faces only. High quality and near the camera only.
 *  ├─ blob shadow
 *  └─ ring
 */
import * as THREE from 'three';
import type { AnimState, CharacterLook, CharacterRig, OneShot, Quality } from '../core/contracts';
import {
  acquireCharacterGeometry,
  lookKey,
  releaseCharacterGeometry,
  resolveLook,
  type ResolvedLook,
} from './characterGeometry';
import { TUNING } from './cel';
import { BLOB_MAT, BLOB_MAT_SOFT, CHAR_MAT, CHAR_OUTLINE_MAT, blobGeometry, ringGeometry, ringMaterial } from './materials';
import {
  ONE_SHOT_BLEND_IN,
  ONE_SHOT_DURATION,
  POSE_HIPS_RX,
  POSE_HIPS_RY,
  POSE_PX,
  POSE_PY,
  POSE_PZ,
  POSE_SIZE,
  cadenceOf,
  poseOneShot,
  poseState,
} from './poses';
import { BONE_COUNT, BONE_MIRROR, BONE_PARENT, BUILD_DIMS, B_HEAD, B_HIPS, restPositions, type BuildDims } from './skeleton';

const TAU = Math.PI * 2;
const IDENTITY = new THREE.Matrix4();
const SHADOW_Y = 0.025;
const RING_Y = 0.035;

/** Where the engine quality can be read from. Optional so the rig also works in tests. */
export interface QualitySource {
  readonly quality: Quality;
}

const isGait = (s: AnimState): boolean => s === 'walk' || s === 'run' || s === 'sprint';

/** Seconds to blend from one looping state to the next. */
function stateBlend(from: AnimState, to: AnimState): number {
  if (isGait(from) && isGait(to)) return 0.2;
  if (to === 'sit' || from === 'sit') return 0.32;
  if (isGait(to)) return 0.14;
  return 0.22;
}

class Rig implements CharacterRig {
  readonly root = new THREE.Group();

  private readonly body = new THREE.Group();
  private readonly bones: THREE.Bone[] = [];
  private readonly boneInverses: THREE.Matrix4[] = [];
  private readonly skeleton: THREE.Skeleton;
  private readonly mesh: THREE.SkinnedMesh;
  private readonly outline: THREE.SkinnedMesh;
  /** Close enough to the camera that last drew it for the outline to show. */
  private near = true;
  private readonly shadow: THREE.Mesh;
  private readonly ring: THREE.Mesh;

  private readonly rest = new Float32Array(BONE_COUNT * 3);
  /** Pose of the current state or one-shot. */
  private readonly live = new Float32Array(POSE_SIZE);
  /** Pose frozen at the last switch; the blend starts here. */
  private readonly from = new Float32Array(POSE_SIZE);
  /** Pose applied to the bones. */
  private readonly out = new Float32Array(POSE_SIZE);

  private look: ResolvedLook;
  private dims: BuildDims;
  private geoKey = '';

  private state: AnimState = 'idle';
  private stateTime = 0;
  private phase = 0;
  private readonly seed = Math.random() * 40;

  private oneShot: OneShot | null = null;
  private oneShotTime = 0;
  private oneShotDuration = 1;
  private onDone: (() => void) | null = null;

  private blendT = 1;
  private blendDuration = 0.2;
  private disposed = false;

  constructor(look: CharacterLook, private readonly quality: QualitySource | null) {
    this.look = resolveLook(look);
    this.dims = BUILD_DIMS[this.look.build];
    this.root.name = 'character';

    for (let i = 0; i < BONE_COUNT; i++) {
      const bone = new THREE.Bone();
      this.bones.push(bone);
      this.boneInverses.push(new THREE.Matrix4());
      const parent = BONE_PARENT[i];
      if (parent >= 0) this.bones[parent].add(bone);
    }
    this.body.add(this.bones[B_HIPS]);
    this.skeleton = new THREE.Skeleton(this.bones, this.boneInverses);

    const acquired = acquireCharacterGeometry(this.look);
    this.geoKey = acquired.key;
    this.mesh = new THREE.SkinnedMesh(acquired.geometry, CHAR_MAT);
    this.mesh.name = 'character-body';
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = TUNING.receiveShadow;
    // Fixed, generous bounds: the default would be measured once from the first pose.
    this.mesh.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.9, 0), 1.7);
    this.body.add(this.mesh);
    this.mesh.bind(this.skeleton, IDENTITY);

    this.outline = new THREE.SkinnedMesh(acquired.geometry, CHAR_OUTLINE_MAT);
    this.outline.name = 'character-outline';
    this.outline.castShadow = false;
    this.outline.receiveShadow = false;
    this.outline.boundingSphere = this.mesh.boundingSphere;
    this.outline.visible = false;
    this.body.add(this.outline);
    this.outline.bind(this.skeleton, IDENTITY);
    // The body is drawn with the camera in hand: note how far away it is, so that a distant
    // character can drop its outline (and the draw call) from the next frame on.
    const mesh = this.mesh;
    mesh.onBeforeRender = (_renderer, _scene, camera): void => {
      const c = camera.matrixWorld.elements;
      const m = mesh.matrixWorld.elements;
      const dx = c[12] - m[12], dy = c[13] - m[13], dz = c[14] - m[14];
      // elements[5] is 1 / tan(fov / 2): 1.804 for the 58 degree lens outlineFar is given for.
      const far = (TUNING.outlineFar * camera.projectionMatrix.elements[5]) / 1.804;
      this.near = dx * dx + dy * dy + dz * dz < far * far;
    };
    this.root.add(this.body);

    this.shadow = new THREE.Mesh(blobGeometry(), BLOB_MAT);
    this.shadow.name = 'character-shadow';
    this.shadow.position.y = SHADOW_Y;
    this.shadow.renderOrder = 1;
    this.root.add(this.shadow);

    this.ring = new THREE.Mesh(ringGeometry(), ringMaterial(0xffffff));
    this.ring.name = 'character-ring';
    this.ring.position.y = RING_Y;
    this.ring.renderOrder = 2;
    this.ring.visible = false;
    this.root.add(this.ring);

    this.applyProportions();
    poseState(this.state, this.live, this.seed, this.phase);
    this.out.set(this.live);
    this.from.set(this.live);
    this.applyPose();
  }

  get busy(): boolean {
    return this.oneShot !== null;
  }

  setState(state: AnimState): void {
    if (state === this.state) return;
    const prev = this.state;
    this.state = state;
    this.stateTime = 0;
    if (isGait(state) && !isGait(prev)) this.phase = 0.5;
    if (this.oneShot === null) this.startBlend(stateBlend(prev, state));
  }

  playOnce(anim: OneShot, onDone?: () => void): void {
    if (this.disposed) return;
    // A one-shot that is cut short still reports done, exactly once.
    for (let guard = 0; guard < 4 && this.oneShot !== null; guard++) {
      const cut = this.onDone;
      this.oneShot = null;
      this.onDone = null;
      if (cut) cut();
    }
    this.oneShot = anim;
    this.oneShotTime = 0;
    this.oneShotDuration = ONE_SHOT_DURATION[anim];
    this.onDone = onDone ?? null;
    this.startBlend(ONE_SHOT_BLEND_IN[anim]);
  }

  update(dt: number): void {
    if (this.disposed) return;
    this.stateTime += dt;
    const cadence = cadenceOf(this.state);
    if (cadence > 0) {
      this.phase += dt * cadence * TAU;
      if (this.phase > TAU) this.phase -= TAU;
    }

    if (this.oneShot !== null) {
      this.oneShotTime += dt;
      if (this.oneShotTime >= this.oneShotDuration) {
        const done = this.onDone;
        this.oneShot = null;
        this.onDone = null;
        this.startBlend(0.18);
        if (done) done();
      }
    }

    const live = this.live;
    if (this.oneShot !== null) {
      poseOneShot(this.oneShot, live, this.oneShotTime / this.oneShotDuration, this.oneShotTime);
    } else {
      // The juggle loop runs from the moment the state was set, so its owner can time the ball.
      const t = this.state === 'juggle' ? this.stateTime : this.stateTime + this.seed;
      poseState(this.state, live, t, this.phase);
    }

    const out = this.out;
    if (this.blendT < 1) {
      this.blendT += dt / this.blendDuration;
      let w = this.blendT >= 1 ? 1 : this.blendT;
      w = w * w * (3 - 2 * w);
      const from = this.from;
      for (let i = 0; i < POSE_SIZE; i++) out[i] = from[i] + (live[i] - from[i]) * w;
    } else {
      out.set(live);
    }

    this.applyPose();
  }

  setRing(color: number | null): void {
    if (color === null) {
      this.ring.visible = false;
      return;
    }
    this.ring.material = ringMaterial(color);
    this.ring.scale.setScalar(this.dims.shadow * 2.1 * this.look.scale);
    this.ring.visible = true;
  }

  setLook(look: CharacterLook): void {
    if (this.disposed) return;
    const next = resolveLook(look);
    const key = lookKey(next);
    if (key !== this.geoKey) {
      const acquired = acquireCharacterGeometry(next);
      releaseCharacterGeometry(this.geoKey);
      this.geoKey = acquired.key;
      this.mesh.geometry = acquired.geometry;
      this.outline.geometry = acquired.geometry;
    }
    this.look = next;
    this.dims = BUILD_DIMS[next.build];
    this.applyProportions();
    this.applyPose();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.oneShot = null;
    this.onDone = null;
    this.root.removeFromParent();
    releaseCharacterGeometry(this.geoKey);
    this.skeleton.dispose();
  }

  /** Freeze the pose on screen and blend from it to whatever is live now. */
  private startBlend(seconds: number): void {
    const from = this.from;
    from.set(this.out);
    // A finished spin is the same pose as no spin: never unwind it.
    from[POSE_HIPS_RY] -= TAU * Math.round(from[POSE_HIPS_RY] / TAU);
    this.blendT = 0;
    this.blendDuration = seconds > 0.001 ? seconds : 0.001;
  }

  /** Joint positions, bind matrices and scale for the current build. */
  private applyProportions(): void {
    const rest = this.rest;
    restPositions(this.dims, rest);
    for (let i = 0; i < BONE_COUNT; i++) {
      const parent = BONE_PARENT[i];
      const x = rest[i * 3], y = rest[i * 3 + 1], z = rest[i * 3 + 2];
      if (parent >= 0) {
        this.bones[i].position.set(x - rest[parent * 3], y - rest[parent * 3 + 1], z - rest[parent * 3 + 2]);
      } else {
        this.bones[i].position.set(x, y, z);
      }
      this.boneInverses[i].makeTranslation(-x, -y, -z);
    }
    const scale = this.look.scale;
    this.body.scale.setScalar(scale);
    // Children keep a bigger head, big players a slightly smaller one.
    const head = Math.min(1.16, Math.max(0.92, Math.pow(scale, -0.7)));
    this.bones[B_HEAD].scale.setScalar(head);
  }

  private applyPose(): void {
    const out = this.out;
    const bones = this.bones;
    for (let i = 0; i < BONE_COUNT; i++) {
      const c = i * 3;
      if (BONE_MIRROR[i]) bones[i].rotation.set(out[c], -out[c + 1], -out[c + 2]);
      else bones[i].rotation.set(out[c], out[c + 1], out[c + 2]);
    }
    const rest = this.rest;
    bones[B_HIPS].position.set(rest[0] + out[POSE_PX], rest[1] + out[POSE_PY], rest[2] + out[POSE_PZ]);

    // Blob shadow: shrinks when the body leaves the ground, stretches under a body lying down.
    const scale = this.look.scale;
    const lift = out[POSE_PY] > 0 ? Math.min(1, out[POSE_PY] / 0.45) : 0;
    const pitch = out[POSE_HIPS_RX];
    const lie = Math.min(1, Math.max(0, (Math.abs(pitch) - 0.3) / 1.1));
    const r = this.dims.shadow * scale * (1 - 0.4 * lift);
    const shadow = this.shadow;
    shadow.scale.set(r, 1, r * (1 + 1.1 * lie));
    shadow.position.set(out[POSE_PX] * scale, SHADOW_Y, (out[POSE_PZ] + 0.42 * Math.sin(pitch) * lie) * scale);
    // The quality setting can change while the rig is alive: follow it every frame.
    const high = this.quality !== null && this.quality.quality === 'high';
    const blob = high ? BLOB_MAT_SOFT : BLOB_MAT;
    if (shadow.material !== blob) shadow.material = blob;
    this.outline.visible = high && TUNING.outline && this.near;
    this.mesh.receiveShadow = TUNING.receiveShadow;

    const ring = this.ring;
    if (ring.visible) ring.scale.setScalar(this.dims.shadow * 2.1 * scale);
  }
}

export function createCharacterRig(look: CharacterLook, quality: QualitySource | null = null): CharacterRig {
  return new Rig(look, quality);
}
