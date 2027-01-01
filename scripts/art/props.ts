/** Throwaway: renders ball, goal, markers and pickups. Usage: npx tsx scripts/art/props.ts <outDir> */
import * as THREE from 'three';
import type { MarkerKind } from '../../src/core/contracts';
import { addLights, setupSky } from '../../src/core/gfx';
import { createCharacterRig } from '../../src/art/character';
import { createBallRig, createGoalGroup, createMarkerRig, createPickupRig } from '../../src/art/props';
import { Raster } from './raster';

const out = process.argv[2] ?? '.';
const W = 1600, H = 900;
const r = new Raster(W, H, 2);
const scene = new THREE.Scene();
setupSky(scene, 'day');
addLights(scene, { preset: 'day' });
scene.add(new THREE.Mesh(new THREE.PlaneGeometry(60, 60).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ color: 0x6f9f5a })));

// Goal: mouth must face +X. Camera sits at +X looking back at it.
const goal = createGoalGroup(3, 2, 1, 0xf5f5f5);
goal.position.set(-4, 0, -3);
scene.add(goal);
const keeper = createCharacterRig({ skinTone: 0xdba670, hairStyle: 'short', hairColor: 0x1c1c22, kitColor: 0xffc21a, shortsColor: 0x22222c });
keeper.root.position.set(-3.6, 0, -3);
keeper.root.rotation.y = Math.PI / 2; // faces +X
scene.add(keeper.root);

// Balls at stages of a roll along +X.
for (let i = 0; i < 5; i++) {
  const ball = createBallRig();
  ball.root.position.set(-1.6 + i * 0.75, 0.18 + (i === 4 ? 0.6 : 0), 1.2);
  ball.roll(i * 0.14, 0);
  scene.add(ball.root);
}
const kinds: MarkerKind[] = ['talk', 'quest', 'match', 'skill', 'recruit', 'minigame'];
kinds.forEach((k, i) => {
  const m = createMarkerRig(k);
  m.root.position.set(-2.2 + i * 0.95, 1.7 + 0.42, -0.4);
  m.update(0.3 + i * 0.25);
  scene.add(m.root);
  const npc = createCharacterRig({ skinTone: 0xdba670, hairStyle: 'short', hairColor: 0x1c1c22, kitColor: [0xe23d28, 0x2fa866, 0x3aa7e0, 0x7d4fd1, 0xffc21a, 0xf5f5f5][i], shortsColor: 0x22222c, scale: 1 });
  npc.root.position.set(m.root.position.x, 0, m.root.position.z);
  npc.update(0.016);
  scene.add(npc.root);
});
(['ball', 'item'] as const).forEach((k, i) => {
  const p = createPickupRig(k);
  p.root.position.set(3.6 + i * 1.1, 0, 0.6);
  p.update(0.4);
  scene.add(p.root);
});
keeper.update(0.016);

const cam = new THREE.PerspectiveCamera(32, W / H, 0.1, 200);
cam.position.set(2.2, 3.2, 8.2);
cam.lookAt(0.6, 0.9, -0.6);
r.clear(0x8fd3f4);
r.render(scene, cam, 0, 0, W, H);
r.save(`${out}/props.png`);
console.log('props triangles', r.triangles, 'draw calls', r.drawCalls);

// Close-ups: ball, markers.
const r2 = new Raster(1600, 520, 2);
const cam2 = new THREE.PerspectiveCamera(16, 1600 / 520, 0.1, 200);
cam2.position.set(0.2, 3.0, 9);
cam2.lookAt(0.2, 2.2, -0.4);
r2.clear(0x8fd3f4);
r2.render(scene, cam2, 0, 0, 1600, 520);
r2.save(`${out}/props_markers.png`);
const r3 = new Raster(1600, 420, 2);
const cam3 = new THREE.PerspectiveCamera(14, 1600 / 420, 0.1, 200);
cam3.position.set(1.4, 1.4, 8.5);
cam3.lookAt(1.4, 0.45, 1.0);
r3.clear(0x8fd3f4);
r3.render(scene, cam3, 0, 0, 1600, 420);
r3.save(`${out}/props_ball.png`);
