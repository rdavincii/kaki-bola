/** Throwaway: animation contact sheets + ground contact numbers. Usage: npx tsx scripts/art/anim.ts <outDir> <name...> */
import * as THREE from 'three';
import { profileToLook, type AnimState, type OneShot } from '../../src/core/contracts';
import { addLights, setupSky } from '../../src/core/gfx';
import { createCharacterRig } from '../../src/art/character';
import { CLIP_DURATION as ONE_SHOT_DURATION } from '../../src/art/clips';
import { Raster } from './raster';

const out = process.argv[2] ?? '.';
const names = process.argv.slice(3);
const look = profileToLook({ name: 'P', skinTone: 0xdba670, hairStyle: 'spiky', hairColor: 0x1c1c22, kitColor: 0xe23d28, position: 'striker' });
const STATES: AnimState[] = ['idle', 'walk', 'run', 'sprint', 'stance', 'talk', 'cheer', 'sad', 'sit', 'juggle'];
const PERIOD: Record<string, number> = { idle: 3, walk: 1 / 1.35, run: 1 / 1.95, sprint: 1 / 2.4, stance: 2, talk: 4, cheer: 1.12, sad: 4, sit: 4, juggle: 1.1 };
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

for (const spec of names) {
  const [name, view = 'side', frames = '8'] = spec.split(':');
  sheet(name, Number(frames), view as 'side' | 'front' | '34' | 'num');
}
