/** Throwaway: contact sheets of every look in the cast. Usage: npx tsx scripts/art/characters.ts <outDir> */
import * as THREE from 'three';
import { profileToLook, type CharacterLook } from '../../src/core/contracts';
import { addLights, setupSky } from '../../src/core/gfx';
import { CAST, RECRUITS } from '../../src/data/cast';
import { createCharacterRig } from '../../src/art/character';
import { characterGeometryCount } from '../../src/art/characterGeometry';
import { Raster } from './raster';

const out = process.argv[2] ?? '.';
const looks: { name: string; look: CharacterLook }[] = [
  { name: 'player', look: profileToLook({ name: 'P', skinTone: 0xdba670, hairStyle: 'short', hairColor: 0x1c1c22, kitColor: 0xe23d28, position: 'striker' }) },
  ...Object.values(RECRUITS).map((r) => ({ name: r.id, look: r.look })),
  ...Object.values(CAST).map((r) => ({ name: r.id, look: r.look })),
];
console.log(looks.map((l, i) => `${i}:${l.name}`).join(' '));

function sheet(file: string, yaw: number, camY: number, cols: number, cell: number, cellH: number, pick?: number[]): void {
  const list = pick ? pick.map((i) => looks[i]) : looks;
  const rows = Math.ceil(list.length / cols);
  const r = new Raster(cols * cell, rows * cellH, 2);
  r.clear(0x8fd3f4);
  const scene = new THREE.Scene();
  setupSky(scene, 'day');
  addLights(scene, { preset: 'day' });
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(6, 6).rotateX(-Math.PI / 2), new THREE.MeshLambertMaterial({ color: 0xb9b6ad }));
  scene.add(ground);
  const cam = new THREE.PerspectiveCamera(20, cell / cellH, 0.1, 100);
  list.forEach((entry, i) => {
    const rig = createCharacterRig(entry.look);
    rig.root.rotation.y = yaw;
    scene.add(rig.root);
    rig.setRing(i % 2 === 0 ? 0xffc21a : null);
    for (let k = 0; k < 3; k++) rig.update(0.016);
    cam.position.set(0, camY, 6.2);
    cam.lookAt(0, 0.9, 0);
    cam.updateProjectionMatrix();
    r.render(scene, cam, (i % cols) * cell, Math.floor(i / cols) * cellH, cell, cellH);
    rig.dispose();
  });
  r.save(`${out}/${file}`);
  console.log(file, 'triangles', r.triangles, 'geos alive', characterGeometryCount());
}

const mode = process.argv[3] ?? 'all';
if (mode === 'all' || mode === 'front') sheet('chars_front.png', 0, 1.2, 8, 200, 300);
if (mode === 'all' || mode === 'side') sheet('chars_34.png', 0.8, 1.6, 8, 200, 300);
if (mode === 'all' || mode === 'back') sheet('chars_back.png', Math.PI + 0.5, 2.6, 8, 200, 300);
if (mode === 'big') sheet('chars_big.png', 0.35, 1.25, 4, 400, 560, (process.argv[4] ?? '0,1,2,3').split(',').map(Number));
