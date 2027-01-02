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
import type { AnimState, CharacterLook, CharacterRig, ClipOptions, OneShot, Quality } from '../core/contracts';
import {
  acquireCharacterGeometry,
  lookKey,
  releaseCharacterGeometry,
  resolveLook,
  type ResolvedLook,
} from './characterGeometry';
import { TUNING } from './cel';
import { BLOB_MAT, BLOB_MAT_SOFT, CHAR_MAT, CHAR_OUTLINE_MAT, blobGeometry, ringGeometry, ringMaterial } from './materials';
import { CLIP_CONTACT, CLIP_DURATION, layClip, makeClipFrame, mirrorUpper, startClip, type FootPlan, type LayerClip } from './clips';
import { Stride, solveLegs, type Foot } from './gait';
import {
  LEG_FOOT,
  LEG_SHIN,
  LEG_THIGH,
  POSE_HIPS_RX,
  POSE_PX,
  POSE_PY,
  POSE_PZ,
  POSE_SIZE,
  POSE_SPIN,
  isWholeBody,
  poseOneShot,
  poseState,
  type Motion,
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

/** States that stand or move on their feet: the legs follow the ground. */
const onFeet = (s: AnimState): boolean => s !== 'cheer' && s !== 'sit' && s !== 'juggle';
const isGait = (s: AnimState): boolean => s === 'idle' || s === 'walk' || s === 'run' || s === 'sprint';

/** First and one past the last leg channel. */
const LEGS_FROM = LEG_THIGH[0];
const LEGS_TO = LEG_FOOT[1] + 3;

/** How the body leans: radians per m/s and per m/s^2, and how fast it gets there. */
const LEAN = {
  SPEED: 0.03,
  FORWARD: 0.01,
  SIDE: 0.011,
  MIN: -0.22,
  MAX: 0.3,
  SIDE_MAX: 0.32,
  RATE: 14,
  RATE_PLANT: 28,
  HIP_TURN: 0.6,
} as const;
/** Standing on the ball this long, the sole goes on top of it. */
const REST_AFTER = 0.35;

const clamp = (v: number, a: number, b: number): number => (v < a ? a : v > b ? b : v);

/** Seconds to blend from one looping state to the next. */
function stateBlend(from: AnimState, to: AnimState): number {
  return to === 'sit' || from === 'sit' ? 0.32 : 0.22;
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

  private readonly restPos = new Float32Array(BONE_COUNT * 3);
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
  private readonly stride = new Stride();
  private readonly motion: Motion = {
    speed: 0, forward: 0, across: 0, cycle: 0, share: 0.6, pitch: 0, roll: 0, hipTurn: 0, ball: 0, ballYaw: 0,
  };
  private pitchV = 0;
  private rollV = 0;
  private readonly clip = makeClipFrame();
  private clipContact = 0;
  /** Foot that does the work of the clip, and -1 when the clip is mirrored for it. */
  private clipFoot = 1;
  private clipMirror = 1;
  private ballX = 0;
  private ballZ = 0;
  private ballWeight = 0;
  private ballTouch = -1;
  /** Sole on the ball while standing with it, 0..1. */
  private rest = 0;
  private restTime = 0;
  /** The blend covers the legs too (to or from a pose that is not on its feet). */
  private blendLegs = false;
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
    poseState(this.state, this.live, this.seed, this.motion);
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
    if (isGait(prev) && isGait(state)) return;
    this.stateTime = 0;
    const legs = onFeet(prev) !== onFeet(state);
    if (legs) this.stride.reset();
    if (this.oneShot === null || !isWholeBody(this.oneShot)) this.startBlend(stateBlend(prev, state), legs);
  }

  setBall(x: number, _y: number, z: number, weight: number, touch: number): void {
    this.ballX = x;
    this.ballZ = z;
    this.ballWeight = weight;
    this.ballTouch = weight > 0.5 ? touch : -1;
  }

  setPlanting(on: boolean): void {
    this.stride.planting = on;
  }

  playOnce(anim: OneShot, onDone?: () => void, opts?: ClipOptions): void {
    if (this.disposed) return;
    // A one-shot that is cut short still reports done, exactly once.
    for (let guard = 0; guard < 4 && this.oneShot !== null; guard++) {
      const cut = this.onDone;
      const was = this.oneShot;
      this.oneShot = null;
      this.onDone = null;
      if (isWholeBody(was)) this.stride.reset();
      if (cut) cut();
    }
    this.oneShot = anim;
    this.oneShotTime = 0;
    this.clipContact = opts?.contactIn ?? CLIP_CONTACT[anim] ?? 0;
    const length = CLIP_DURATION[anim] + (anim === 'kick' || anim === 'pass' ? this.clipContact : 0);
    this.oneShotDuration = opts?.duration ?? length;
    this.onDone = onDone ?? null;
    if (isWholeBody(anim)) {
      this.startBlend(0.07, true);
      return;
    }
    // Skills pick the foot by the side they leave to, kicks by the foot that is free.
    const side = opts?.side ?? 0;
    const left = side !== 0 ? side > 0 : anim === 'kick' || anim === 'pass' || anim === 'nutmeg' ? this.stride.freeFoot() === 0 : false;
    this.clipFoot = left ? 0 : 1;
    this.clipMirror = left ? -1 : 1;
    this.startBlend(0.06, false);
    if (onFeet(this.state)) startClip(anim, this.stride, this.clipFoot, this.clipMirror, this.root.rotation.y);
  }

  update(dt: number): void {
    if (this.disposed) return;
    this.stateTime += dt;

    if (this.oneShot !== null) {
      this.oneShotTime += dt;
      if (this.oneShotTime >= this.oneShotDuration) {
        const done = this.onDone;
        const whole = isWholeBody(this.oneShot);
        this.oneShot = null;
        this.onDone = null;
        // A layer has faded out by itself; the whole body has to find its feet again.
        if (whole) {
          this.stride.reset();
          this.startBlend(0.2, true);
        }
        if (done) done();
      }
    }

    const live = this.live;
    const out = this.out;
    const shot = this.oneShot;
    const feet = this.stride.feet;
    feet[0].ow = feet[1].ow = 0;
    let legs = onFeet(this.state);

    if (shot !== null && isWholeBody(shot)) {
      poseOneShot(shot, live, this.oneShotTime / this.oneShotDuration, this.oneShotTime);
      legs = false;
    } else {
      // The juggle loop runs from the moment the state was set, so its owner can time the ball.
      const t = this.state === 'juggle' ? this.stateTime : this.stateTime + this.seed;
      const yaw = this.root.rotation.y;
      this.readMotion(dt, yaw);
      poseState(this.state, live, t, this.motion);
      if (shot !== null) this.layShot(shot as LayerClip, yaw);
      if (legs) this.restFoot(dt, shot === null, yaw);
      const scale = this.look.scale;
      const p = this.root.position;
      this.stride.update(dt, p.x / scale, p.z / scale, yaw + live[POSE_SPIN], this.motion.hipTurn);
    }

    // Blend from the pose at the last switch. On its feet the legs need none: they are solved.
    let w = 1;
    if (this.blendT < 1) {
      this.blendT += dt / this.blendDuration;
      w = this.blendT >= 1 ? 1 : this.blendT;
      w = w * w * (3 - 2 * w);
    }
    if (w < 1) {
      const from = this.from;
      for (let i = 0; i < POSE_SIZE; i++) out[i] = from[i] + (live[i] - from[i]) * w;
      out[POSE_SPIN] = live[POSE_SPIN];
    } else {
      out.set(live);
    }
    if (legs) {
      solveLegs(out, feet, this.dims.hipX, POSE_PX, LEG_THIGH, LEG_SHIN, LEG_FOOT);
      if (w < 1 && this.blendLegs) {
        const from = this.from;
        for (let i = LEGS_FROM; i < LEGS_TO; i++) out[i] = from[i] + (out[i] - from[i]) * w;
      }
    }

    this.applyPose();
  }

  /** Speed, lean and the place of the ball, for the pose of this frame. */
  private readMotion(dt: number, yaw: number): void {
    const m = this.motion;
    const g = this.stride;
    m.speed = g.speed;
    m.forward = g.forward;
    m.across = g.across;
    m.cycle = g.armPhase;
    m.share = g.share;

    const rate = g.planting ? LEAN.RATE_PLANT : LEAN.RATE;
    const step = Math.min(dt, 0.04);
    const pitch = clamp(LEAN.SPEED * g.forward + LEAN.FORWARD * g.accForward, LEAN.MIN, LEAN.MAX);
    const roll = clamp(-LEAN.SIDE * g.accAcross, -LEAN.SIDE_MAX, LEAN.SIDE_MAX);
    this.pitchV += ((pitch - m.pitch) * rate * rate - 2 * rate * this.pitchV) * step;
    this.rollV += ((roll - m.roll) * rate * rate - 2 * rate * this.rollV) * step;
    m.pitch += this.pitchV * step;
    m.roll += this.rollV * step;

    // Running across the facing: the hips turn toward the way it goes.
    let way = g.speed > 0.3 ? Math.atan2(g.across, g.forward) : 0;
    if (way > 1.9) way -= Math.PI;
    else if (way < -1.9) way += Math.PI;
    const turn = clamp(way, -LEAN.HIP_TURN, LEAN.HIP_TURN) * Math.min(1, g.speed / 1.5);
    m.hipTurn += (turn - m.hipTurn) * (1 - Math.exp(-12 * dt));

    m.ball += (this.ballWeight - m.ball) * (1 - Math.exp(-12 * dt));
    g.ball = m.ball;
    g.touch = this.ballTouch;
    g.hipX = this.dims.hipX;
    this.lookAtBall(yaw);
  }

  /** The ball in body space, into the clip frame. */
  private lookAtBall(yaw: number): void {
    const s = 1 / this.look.scale;
    const dx = (this.ballX - this.root.position.x) * s;
    const dz = (this.ballZ - this.root.position.z) * s;
    const sin = Math.sin(yaw), cos = Math.cos(yaw);
    const c = this.clip;
    if (this.ballWeight > 0.5) {
      c.ballX = clamp(dx * cos - dz * sin, -0.55, 0.55);
      c.ballZ = clamp(dx * sin + dz * cos, -0.55, 0.62);
      this.motion.ballYaw = Math.atan2(c.ballX, Math.max(0.2, c.ballZ));
    } else {
      c.ballX = 0;
      c.ballZ = 0.46;
    }
  }

  /** Lay the running one-shot over the live pose and hand its feet to the stride. */
  private layShot(anim: LayerClip, yaw: number): void {
    const live = this.live;
    const c = this.clip;
    const t = this.oneShotTime;
    const mirror = this.clipMirror;
    c.act.w = c.other.w = 0;
    if (anim === 'roulette') {
      // The body turns over a ball that does not: look for it from the heading of this moment.
      const u = clamp(t / this.oneShotDuration, 0, 1);
      this.lookAtBall(yaw + Math.PI * 2 * u * u * (3 - 2 * u) * mirror);
    }
    if (mirror < 0) {
      c.ballX = -c.ballX;
      mirrorUpper(live);
    }
    layClip(anim, live, c, t, this.clipContact, this.oneShotDuration);
    if (mirror < 0) mirrorUpper(live);
    const feet = this.stride.feet;
    this.plan(feet[this.clipFoot], c.act, mirror);
    this.plan(feet[1 - this.clipFoot], c.other, mirror);
  }

  private plan(f: Foot, p: FootPlan, mirror: number): void {
    f.ow = p.w;
    f.ox = p.x * mirror;
    f.oy = p.y;
    f.oz = p.z;
    f.opitch = p.pitch;
  }

  /** Standing still with the ball: put the right sole on it. */
  private restFoot(dt: number, free: boolean, _yaw: number): void {
    const g = this.stride;
    const c = this.clip;
    const still = free && this.ballWeight > 0.5 && g.speed < 0.15 && c.ballZ > 0.25 && Math.abs(c.ballX) < 0.3;
    this.restTime = still ? this.restTime + dt : 0;
    const want = this.restTime > REST_AFTER ? 1 : 0;
    const rate = want ? 5 : 9;
    this.rest = clamp(this.rest + (want ? dt : -dt) * rate, 0, 1);
    if (this.rest <= 0) return;
    const f = g.feet[1];
    if (f.ow > 0) return;
    const w = this.rest * this.rest * (3 - 2 * this.rest);
    f.ow = w;
    f.ox = c.ballX - 0.02;
    f.oy = 0.43;
    f.oz = Math.min(0.5, c.ballZ) - 0.05;
    f.opitch = 0.12;
    this.live[POSE_PY] -= 0.02 * w;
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
  private startBlend(seconds: number, legs: boolean): void {
    // A blend of the legs that is still going on is not cut off by one of the upper body.
    this.blendLegs = legs || (this.blendLegs && this.blendT < 1);
    this.from.set(this.out);
    this.blendT = 0;
    this.blendDuration = seconds > 0.001 ? seconds : 0.001;
  }

  /** Joint positions, bind matrices and scale for the current build. */
  private applyProportions(): void {
    const rest = this.restPos;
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
    const rest = this.restPos;
    this.body.rotation.y = out[POSE_SPIN];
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
