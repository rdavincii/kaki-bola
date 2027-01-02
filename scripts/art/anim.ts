/**
 * Animation check. Without arguments it plays every looping state and every one-shot, and the
 * scenes of street.ts with their flying ball, and fails when something is off: a body in the
 * ground, a bone that is no number, a clip that does not report done, a boot that misses the
 * ball, a planted foot that slides, legs that open in the jockey.
 *
 * With names it draws contact sheets: npx tsx scripts/art/anim.ts <outDir> <name:view:frames ...>
 */
import * as THREE from 'three';
import { profileToLook, type AnimState, type OneShot } from '../../src/core/contracts';
import { addLights, setupSky } from '../../src/core/gfx';
import { createCharacterRig } from '../../src/art/character';
import { CLIP_DURATION as ONE_SHOT_DURATION } from '../../src/art/clips';
import { Raster } from './raster';
import { SCENES, describe, play } from './street';

const out = process.argv[2] ?? '.';
const names = process.argv.slice(3);
const look = profileToLook({ name: 'P', skinTone: 0xdba670, hairStyle: 'spiky', hairColor: 0x1c1c22, kitColor: 0xe23d28, position: 'striker' });
const STATES: AnimState[] = ['idle', 'walk', 'run', 'sprint', 'stance', 'jockey', 'keepup', 'talk', 'cheer', 'sad', 'sit', 'juggle'];
const CLIPS = Object.keys(ONE_SHOT_DURATION) as OneShot[];
const PERIOD: Record<string, number> = { idle: 3, walk: 1 / 1.35, run: 1 / 1.95, sprint: 1 / 2.4, stance: 2, jockey: 2, keepup: 1.14, talk: 4, cheer: 1.12, sad: 4, sit: 4, juggle: 1.1 };
const v = new THREE.Vector3();

function bounds(root: THREE.Object3D): { minY: number; maxY: number; minZ: number; maxZ: number } {
  root.updateMatrixWorld(true);
  let minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
  root.traverse((o) => {
    const m = o as THREE.SkinnedMesh;
    if (!m.isSkinnedMesh) return;
    const pos = m.geometry.getAttribute('position');
    for (let i = 0; i < pos.count; i++) {
      m.getVertexPosition(i, v).applyMatrix4(m.matrixWorld);
      if (v.y < minY) minY = v.y;
      if (v.y > maxY) maxY = v.y;
      if (v.z < minZ) minZ = v.z;
      if (v.z > maxZ) maxZ = v.z;
    }
  });
  return { minY, maxY, minZ, maxZ };
}

function sheet(name: string, frames: number, view: 'side' | 'front' | '34' | 'num'): void {
  const cell = 220, cellH = 300;
  const r = new Raster(view === 'num' ? 4 : frames * cell, view === 'num' ? 4 : cellH, 2);
  const scene = new THREE.Scene();
  setupSky(scene, 'day');
  addLights(scene, { preset: 'day' });
  scene.add(new THREE.Mesh(new THREE.PlaneGeometry(8, 8).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ color: 0xb9b6ad })));
  const cam = new THREE.PerspectiveCamera(22, cell / cellH, 0.1, 100);
  if (view === 'side') cam.position.set(-7, 1.3, 0.1);
  else if (view === 'front') cam.position.set(0, 1.3, 7);
  else cam.position.set(-4.5, 1.8, 5.2);
  cam.lookAt(0, 0.95, 0);
  const rig = createCharacterRig(look);
  scene.add(rig.root);
  const isState = (STATES as string[]).includes(name);
  const nums: string[] = [];
  if (isState) {
    rig.setState(name as AnimState);
    for (let k = 0; k < 30; k++) rig.update(0.03);
    const step = PERIOD[name] / frames;
    for (let f = 0; f < frames; f++) {
      if (view !== 'num') r.render(scene, cam, f * cell, 0, cell, cellH);
      const b = bounds(rig.root);
      nums.push(b.minY.toFixed(3));
      rig.update(step);
    }
  } else {
    for (let k = 0; k < 10; k++) rig.update(0.03);
    let done = false;
    rig.playOnce(name as OneShot, () => { done = true; });
    const dur = ONE_SHOT_DURATION[name as OneShot];
    const step = (dur * 1.12) / (frames - 1);
    rig.update(0.0001);
    for (let f = 0; f < frames; f++) {
      if (view !== 'num') r.render(scene, cam, f * cell, 0, cell, cellH);
      const b = bounds(rig.root);
      nums.push(`${b.minY.toFixed(2)}${rig.busy ? '' : '*'}`);
      // advance in small steps like a real frame loop
      const sub = Math.max(1, Math.round(step / 0.016));
      for (let s = 0; s < sub; s++) rig.update(step / sub);
    }
    if (!done) console.log('  !! onDone not called for', name);
  }
  if (view !== 'num') r.save(`${out}/anim_${name}_${view}.png`);
  console.log(name, view, 'minY per frame:', nums.join(' '));
  rig.dispose();
}

/* ---- the check ---- */

/** Deepest a body may be in the ground, and how far off the ball a boot may be, metres. */
const IN_GROUND = -0.05;
const MISSES = 0.07;
const SLIDES = 0.4;
/** Knees of a jockey, sideways: on average, and when a step opens them most. */
const KNEES = 0.14;
const KNEES_MOST = 0.36;

function check(): void {
  let bad = 0;
  const say = (ok: boolean, line: string): void => {
    if (!ok) bad++;
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${line}`);
  };
  const finite = (root: THREE.Object3D): boolean => {
    let ok = true;
    root.traverse((o) => {
      const q = o.quaternion, p = o.position;
      if (!Number.isFinite(q.x + q.y + q.z + q.w + p.x + p.y + p.z)) ok = false;
    });
    return ok;
  };
  /** Steps of a walk past a ball that bounces in front, so that nothing waits for a ball. */
  const step = (rig: ReturnType<typeof createCharacterRig>, t: number, speed: number): void => {
    const p = (t / 0.57) % 1;
    rig.root.position.z = t * speed;
    rig.setBall(0, 0.42 + 2.9 * p * (1 - p), rig.root.position.z + 0.34, 1, p);
    rig.update(1 / 60);
  };
  for (const state of STATES) {
    const rig = createCharacterRig(look);
    let low = Infinity, ok = true;
    rig.setState(state);
    const speed = state === 'walk' || state === 'jockey' || state === 'keepup' ? 1.4 : state === 'run' ? 4 : state === 'sprint' ? 6.5 : 0;
    for (let f = 0; f < 150; f++) {
      step(rig, f / 60, speed);
      ok = ok && finite(rig.root);
      if (f > 30 && f % 5 === 0) low = Math.min(low, bounds(rig.root).minY);
    }
    say(ok && low > IN_GROUND, `state ${state.padEnd(11)} lowest point ${low.toFixed(3)} m`);
    rig.dispose();
  }
  for (const clip of CLIPS) {
    for (const side of [-1, 1] as const) {
      const rig = createCharacterRig(look);
      let low = Infinity, ok = true, done = 0, t = 0;
      for (; t < 0.6; t += 1 / 60) step(rig, t, 1.5);
      rig.playOnce(clip, () => done++, { side });
      const end = t + ONE_SHOT_DURATION[clip] + 0.6;
      for (; t < end; t += 1 / 60) {
        step(rig, t, 1.5);
        ok = ok && finite(rig.root);
        low = Math.min(low, bounds(rig.root).minY);
      }
      say(ok && done === 1 && !rig.busy && low > IN_GROUND, `clip  ${clip.padEnd(11)} side ${side > 0 ? '+1' : '-1'}  lowest point ${low.toFixed(3)} m${done === 1 ? '' : `  onDone called ${done} times`}`);
      rig.dispose();
    }
  }
  for (const name of Object.keys(SCENES)) {
    const rig = createCharacterRig(look);
    const r = play(name, rig);
    const sc = SCENES[name];
    const met = r.gaps.length === (sc.meets?.length ?? 0) && r.gaps.every((g) => Math.abs(g) < MISSES);
    const shut = !name.startsWith('jockey') || (r.knees < KNEES && r.kneesMost < KNEES_MOST);
    say(met && shut && r.lowest > IN_GROUND && (!sc.slides || r.slide < SLIDES), `scene ${describe(name, r)}`);
    rig.dispose();
  }
  console.log(bad ? `${bad} failed` : 'all good');
  if (bad) process.exitCode = 1;
}

if (names.length === 0) check();
for (const spec of names) {
  const [name, view = 'side', frames = '8'] = spec.split(':');
  sheet(name, Number(frames), view as 'side' | 'front' | '34' | 'num');
}
