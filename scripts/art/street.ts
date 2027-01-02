/**
 * The street football moves with a ball that flies like the one in a match: pictures, and the
 * numbers behind them (does the boot meet the ball, does a planted foot slide, is a foot in the
 * ground). scripts/art/anim.ts runs the numbers of every scene as its check.
 *
 * Usage: npx tsx scripts/art/street.ts <outDir> <scene:view:frames:from:to ...>
 *   view side | front | 34 | match | back. Without from and to the sheet covers the whole scene.
 *   KB_FAR=1 shows the light model that is used at a distance, KB_SCALE=0.8 a smaller character.
 */
import * as THREE from 'three';
import { pathToFileURL } from 'node:url';
import { BALL_RADIUS, profileToLook, type AnimState, type CharacterRig, type OneShot } from '../../src/core/contracts';
import { addLights, setupSky } from '../../src/core/gfx';
import { createCharacterRig } from '../../src/art/character';
import { Raster } from './raster';

const DT = 1 / 60;
const G = 18;
/** The keepy-up of a match: lowest and highest point of the ball, and the time between two touches. */
const LOW = 0.42, HIGH = 1.15, THIGH = 0.95;
const TOUCH = 2 * Math.sqrt((2 * (HIGH - LOW)) / G);

export interface Now {
  t: number;
  x: number;
  z: number;
  yaw: number;
  bx: number;
  by: number;
  bz: number;
  weight: number;
  touch: number;
  state: AnimState;
}

export interface Scene {
  seconds: number;
  /** Clip, when it starts, and when the boot should meet the ball. */
  clip?: OneShot;
  at?: number;
  side?: -1 | 0 | 1;
  contactIn?: number;
  /** Seconds at which the boot (or a thigh) should be on the ball. */
  meets?: number[];
  /** Largest gap allowed there, metres. */
  gap?: number;
  /** Measure the planted foot. */
  slides?: boolean;
  drive(n: Now): void;
}

const ease = (a: number, b: number, t: number): number => {
  const k = Math.min(1, Math.max(0, (t - a) / (b - a)));
  return k * k * (3 - 2 * k);
};

/** Keepy-up at a height: every fourth touch goes off the thigh when `thighs` is on. */
function keep(n: Now, t: number, thighs = false): void {
  const i = Math.floor(t / TOUCH);
  const p = t / TOUCH - i;
  const lowAt = (j: number): number => (thighs && j % 4 === 3 ? THIGH : LOW);
  const a = lowAt(i), b = lowAt(i + 1);
  // Same flight time, so the top moves with the ends.
  n.by = a + (b - a) * p + 0.5 * G * TOUCH * TOUCH * p * (1 - p);
  n.touch = p;
  n.weight = 1;
  n.state = 'keepup';
}
const touchesFrom = (from: number, to: number): number[] => {
  const out: number[] = [];
  for (let i = Math.ceil(from / TOUCH); i * TOUCH < to; i++) out.push(i * TOUCH);
  return out;
};
const ahead = (n: Now, d: number, left = 0): void => {
  n.bx = n.x + Math.sin(n.yaw) * d + Math.cos(n.yaw) * left;
  n.bz = n.z + Math.cos(n.yaw) * d - Math.sin(n.yaw) * left;
};
const jockey = (vx: number, vz: number) => (n: Now): void => {
  n.state = n.t > 0.3 ? 'jockey' : 'idle';
  const go = ease(0.5, 0.8, n.t);
  n.x += vx * go * DT;
  n.z += vz * go * DT;
  n.bx = n.x + 0.15 * Math.sin(n.t * 3);
  n.by = BALL_RADIUS;
  n.bz = n.z + 1.9;
  n.weight = 0;
  n.touch = -1;
};
const keepRun = (speed: number, thighs = false) => (n: Now): void => {
  n.z += speed * ease(0, 0.4, n.t) * DT;
  keep(n, n.t, thighs);
  ahead(n, 0.34);
};
/** Keepy-up until `at`, then the ball flies off at this speed. */
const strike = (at: number, vz: number, vy: number, speed = 0) => (n: Now): void => {
  if (n.t <= at) {
    n.z += speed * DT;
    keep(n, n.t);
    ahead(n, 0.34);
    return;
  }
  const t = n.t - at;
  n.state = 'idle';
  n.weight = 0;
  n.touch = -1;
  if (speed) n.z += speed * DT;
  n.bz += vz * DT;
  n.by = Math.max(BALL_RADIUS, n.by + (vy - G * t) * DT);
};

const AT = TOUCH * 2;
/** Moments of a flight that starts at LOW: the ball at 0.55 m, 0.8 m and 1.05 m on its way down. */
const fallsTo = (y: number): number => 2 * TOUCH + TOUCH / 2 + Math.sqrt((2 * (HIGH - y)) / G);

export const SCENES: Record<string, Scene> = {
  jockeyIdle: { seconds: 1.8, slides: true, drive: jockey(0, 0) },
  jockeyLeft: { seconds: 2.2, slides: true, drive: jockey(2, 0) },
  jockeyRight: { seconds: 2.2, slides: true, drive: jockey(-3.5, 0) },
  jockeyBack: { seconds: 2.2, slides: true, drive: jockey(0, -2.2) },
  jockeyDiag: { seconds: 2.2, slides: true, drive: jockey(2.2, -2) },
  jockeySlow: { seconds: 2.2, slides: true, drive: jockey(-0.8, -0.3) },
  jockeyTurn: {
    seconds: 3,
    slides: true,
    drive(n) {
      jockey(Math.sin(n.t * 4) * 2.6, -0.4)(n);
    },
  },
  keep: { seconds: 3.4, meets: touchesFrom(1, 3.3), slides: true, drive: keepRun(0) },
  keepThigh: { seconds: 5.2, meets: touchesFrom(1, 5.1), slides: true, drive: keepRun(0, true) },
  keepSlow: { seconds: 3.4, meets: touchesFrom(1, 3.3), slides: true, drive: keepRun(0.8) },
  keepWalk: { seconds: 3.4, meets: touchesFrom(1, 3.3), slides: true, drive: keepRun(1.5) },
  keepJog: { seconds: 4, meets: touchesFrom(1, 3.9), slides: true, drive: keepRun(2.8) },
  keepJogThigh: { seconds: 5.2, meets: touchesFrom(1, 5.1), slides: true, drive: keepRun(2.5, true) },
  flickup: {
    seconds: 1.9,
    clip: 'flickup',
    at: 0.5,
    meets: [0.56, 0.55 + (5.6 + Math.sqrt(5.6 * 5.6 - 2 * G * (LOW - BALL_RADIUS))) / G],
    drive(n) {
      const t = n.t - 0.5;
      n.z += 3 * DT;
      n.weight = 1;
      if (t < 0.05) {
        n.by = BALL_RADIUS;
        n.touch = -1;
        ahead(n, 0.46);
        return;
      }
      // Up off the ground a little harder than off the boot, and it counts as kept up from there.
      const up = 5.6, k = t - 0.05;
      const first = (up + Math.sqrt(up * up - 2 * G * (LOW - BALL_RADIUS))) / G;
      n.state = 'keepup';
      if (k < first) {
        n.by = BALL_RADIUS + up * k - 0.5 * G * k * k;
        n.touch = Math.min(0.999, Math.max(0, 1 - (first - k) / TOUCH));
      } else keep(n, k - first);
      ahead(n, 0.46 - 0.12 * ease(0, 0.3, t));
    },
  },
  airbeat: {
    seconds: AT + 1,
    clip: 'airbeat',
    at: fallsTo(0.6),
    meets: [fallsTo(0.6) + 0.04],
    drive: strike(fallsTo(0.6) + 0.04, 5, 7, 2),
  },
  airbeatStand: { seconds: AT + 1, clip: 'airbeat', at: fallsTo(0.9), meets: [fallsTo(0.9) + 0.04], drive: strike(fallsTo(0.9) + 0.04, 5, 6, 0) },
  lobbed: {
    seconds: 1.5,
    clip: 'lobbed',
    at: 0.4,
    drive(n) {
      const t = Math.max(0, n.t - 0.4);
      n.bx = -0.1;
      n.bz = 1.5 - 5 * t;
      n.by = Math.max(BALL_RADIUS, 0.6 + 7.4 * t - 0.5 * G * t * t);
      n.weight = 0;
      n.touch = -1;
    },
  },
  fakeshot: {
    seconds: 1.4,
    clip: 'fakeshot',
    at: 0.5,
    side: -1,
    drive(n) {
      const t = n.t - 0.5;
      const go = t > 0.18 && t < 0.5;
      n.z += (go ? 2 : 3.5) * DT;
      if (go) n.x += 3.5 * DT;
      n.by = BALL_RADIUS;
      n.weight = 1;
      n.touch = -1;
      ahead(n, 0.46, go ? 0.12 : 0);
    },
  },
  volleyLow: { seconds: AT + 1, clip: 'volley', at: fallsTo(0.55), meets: [fallsTo(0.55) + 0.04], drive: strike(fallsTo(0.55) + 0.04, 14, 3) },
  volley: { seconds: AT + 1, clip: 'volley', at: fallsTo(0.8), meets: [fallsTo(0.8) + 0.04], drive: strike(fallsTo(0.8) + 0.04, 14, 2) },
  volleyHigh: { seconds: AT + 1, clip: 'volley', at: fallsTo(1.1), meets: [fallsTo(1.1) + 0.04], drive: strike(fallsTo(1.1) + 0.04, 14, 0, 2) },
  overhead: {
    seconds: 1.9,
    clip: 'overhead',
    at: 0.5,
    contactIn: 0.1,
    meets: [0.6],
    drive(n) {
      const t = n.t - 0.6;
      n.weight = t <= 0 ? 1 : 0;
      n.touch = t <= 0 ? 0.5 : -1;
      n.state = t <= 0 ? 'keepup' : 'idle';
      n.bx = n.x;
      if (t <= 0) {
        n.by = 1.4 + 1.2 * t;
        n.bz = n.z + 0.34;
      } else {
        n.by = Math.max(BALL_RADIUS, n.by + (2 - G * t) * DT);
        n.bz -= 13 * DT;
      }
    },
  },
};
// A clip with the other foot, and a ball that is somewhere else than the clip was drawn for.
SCENES.volleyLeft = { ...SCENES.volley, side: 1 };
SCENES.overheadNear = {
  ...SCENES.overhead,
  drive(n) {
    SCENES.overhead.drive(n);
    if (n.t <= 0.6) n.bz = n.z + 0.1;
  },
};

const SOLE = new THREE.Vector3(0, -0.075, 0.05);
const LACES = new THREE.Vector3(0, 0.014, 0.09);
const v = new THREE.Vector3();
const a = new THREE.Vector3();
const b = new THREE.Vector3();
const ballAt = new THREE.Vector3();
const seg = new THREE.Line3();

export interface Numbers {
  /** Distance between the ball and the nearest laces or thigh at each of `meets`: below 0 it is inside. */
  gaps: number[];
  /** Mean and worst speed over the ground of the foot that stands on it, m/s. */
  slide: number;
  worst: number;
  /** Lowest point of a boot sole over the whole scene. */
  lowest: number;
  /** How deep the ball ever was in a shin, metres, negative. */
  through: number;
  /** Mean and largest distance between the two knees, sideways. */
  knees: number;
  kneesMost: number;
}

/** Distance from the ball to a limb as thick as this, between two joints. */
function limb(from: THREE.Bone, to: THREE.Bone, thick: number): number {
  seg.set(a.setFromMatrixPosition(from.matrixWorld), b.setFromMatrixPosition(to.matrixWorld));
  return seg.closestPointToPoint(ballAt, true, v).distanceTo(ballAt) - BALL_RADIUS - thick;
}

/** Play a scene with a rig. `each` is called after every frame. */
export function play(name: string, rig: CharacterRig, each?: (n: Now) => void): Numbers {
  const sc = SCENES[name];
  const scale = Number(process.env.KB_SCALE ?? 1);
  const body = rig.root.getObjectByName('character-body') as THREE.SkinnedMesh;
  const bones = body.skeleton.bones;
  const feet = [bones[9], bones[12]];
  const was = [new THREE.Vector3(), new THREE.Vector3()];
  const down = [false, false];
  const n: Now = { t: 0, x: 0, z: 0, yaw: 0, bx: 0, by: BALL_RADIUS, bz: 0.46, weight: 0, touch: -1, state: 'idle' };
  const out: Numbers = { gaps: [], slide: 0, worst: 0, lowest: 9, through: 9, knees: 0, kneesMost: 0 };
  const meets = [...(sc.meets ?? [])];
  let started = false, standing = 0, frames = 0;
  for (let f = 0; f < sc.seconds * 60; f++) {
    n.t = f * DT;
    if (sc.clip && !started && n.t >= (sc.at ?? 0) - 1e-6) {
      started = true;
      rig.playOnce(sc.clip, undefined, { side: sc.side ?? 0, contactIn: sc.contactIn });
    }
    sc.drive(n);
    rig.setState(n.state);
    rig.root.position.set(n.x, 0, n.z);
    rig.root.rotation.y = n.yaw;
    rig.setBall(n.bx, n.by, n.bz, n.weight, n.touch);
    rig.update(DT);
    rig.root.updateMatrixWorld(true);

    ballAt.set(n.bx, n.by, n.bz);
    // The last frame before the ball is off again.
    if (meets.length && n.t + DT > meets[0] + 1e-6) {
      meets.shift();
      let gap = Infinity;
      for (const bone of feet) {
        const d = v.copy(LACES).applyMatrix4(bone.matrixWorld).distanceTo(ballAt) - BALL_RADIUS;
        if (Math.abs(d) < Math.abs(gap)) gap = d;
      }
      // Off the thigh: only when the ball is up there.
      if (n.by > 0.7 * scale && !sc.clip) gap = Math.min(...[[7, 8], [10, 11]].map(([p, q]) => limb(bones[p], bones[q], 0.075 * scale)));
      out.gaps.push(gap);
    }
    for (const [p, q] of [[8, 9], [11, 12]]) out.through = Math.min(out.through, limb(bones[p], bones[q], 0.045 * scale));
    let best = Infinity;
    for (let i = 0; i < 2; i++) {
      v.copy(SOLE).applyMatrix4(feet[i].matrixWorld);
      if (n.t > 0.9) out.lowest = Math.min(out.lowest, v.y);
      const on = v.y < 0.03;
      if (on && down[i]) best = Math.min(best, Math.hypot(v.x - was[i].x, v.z - was[i].z) / DT);
      was[i].copy(v);
      down[i] = on;
    }
    if (n.t > 1 && best < Infinity) {
      standing++;
      out.slide += best;
      out.worst = Math.max(out.worst, best);
    }
    if (n.t > 1) {
      frames++;
      const apart = Math.abs(a.setFromMatrixPosition(bones[8].matrixWorld).x - b.setFromMatrixPosition(bones[11].matrixWorld).x);
      out.knees += apart;
      out.kneesMost = Math.max(out.kneesMost, apart);
    }
    each?.(n);
  }
  out.slide /= Math.max(1, standing);
  out.knees /= Math.max(1, frames);
  return out;
}

export function describe(name: string, r: Numbers): string {
  const cm = (x: number): string => (x * 100).toFixed(0);
  const sc = SCENES[name];
  return `${name.padEnd(13)} ${sc.meets ? `gap to the ball ${r.gaps.map(cm).join(' ')} cm  ` : ''}${sc.slides ? `slide ${r.slide.toFixed(2)} m/s (worst ${r.worst.toFixed(1)})  ` : ''}sole ${cm(r.lowest)} cm  shin to ball ${cm(r.through)} cm  knees ${cm(r.knees)} cm (most ${cm(r.kneesMost)})`;
}

export const testLook = profileToLook({ name: 'P', skinTone: 0xdba670, hairStyle: 'spiky', hairColor: 0x1c1c22, kitColor: 0xe23d28, position: 'striker' });

function sheet(out: string, spec: string): void {
  const [name, view = 'side', fr = '10', from = '0', to = ''] = spec.split(':');
  const sc = SCENES[name];
  const frames = Number(fr), t0 = Number(from), t1 = to ? Number(to) : sc.seconds;
  const cell = 190, cellH = 250;
  const r = new Raster(frames * cell, cellH, 2);
  const scene = new THREE.Scene();
  setupSky(scene, 'day');
  addLights(scene, { preset: 'day' });
  const light = new THREE.MeshLambertMaterial({ color: 0xb9b6ad }), dark = new THREE.MeshLambertMaterial({ color: 0x8f9aa5 });
  for (let i = -24; i < 40; i++) {
    for (let j = -12; j < 12; j++) {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(0.5, 0.5).rotateX(-Math.PI / 2), (i + j) & 1 ? light : dark);
      m.position.set(j * 0.5, 0, i * 0.5);
      scene.add(m);
    }
  }
  const look = { ...testLook, scale: Number(process.env.KB_SCALE ?? 1) };
  const rig = createCharacterRig(look);
  scene.add(rig.root);
  const ball = new THREE.Mesh(new THREE.SphereGeometry(BALL_RADIUS, 14, 10), new THREE.MeshLambertMaterial({ color: 0xffffff }));
  scene.add(ball);
  const cam = new THREE.PerspectiveCamera(30, cell / cellH, 0.1, 100);
  const body = rig.root.getObjectByName('character-body') as THREE.SkinnedMesh;
  const near = { matrixWorld: body.matrixWorld, projectionMatrix: cam.projectionMatrix } as unknown as THREE.Camera;
  let shown = 0;
  const numbers = play(name, rig, (n) => {
    if (!process.env.KB_FAR) (body.onBeforeRender as unknown as (x: null, y: null, c: THREE.Camera) => void)(null, null, near);
    if (shown >= frames || n.t < t0 + ((t1 - t0) * shown) / Math.max(1, frames - 1) - 1e-6) return;
    ball.position.set(n.bx, n.by, n.bz);
    const { x, z } = n;
    if (view === 'side') cam.position.set(x + 4.4, 1.1, z);
    else if (view === 'other') cam.position.set(x - 4.4, 1.1, z);
    else if (view === 'front') cam.position.set(x, 1.1, z + 4.4);
    else if (view === 'back') cam.position.set(x, 1.1, z - 4.4);
    else if (view === 'match') cam.position.set(x + 2.7, 3.2, z);
    else cam.position.set(x + 3, 1.8, z + 3);
    cam.lookAt(x, 0.85, z);
    r.render(scene, cam, shown * cell, 0, cell, cellH);
    shown++;
  });
  r.save(`${out}/s_${name}_${view}.png`);
  console.log(describe(name, numbers));
  rig.dispose();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const out = process.argv[2] ?? '.';
  for (const s of process.argv.slice(3)) sheet(out, s);
}
