// Throwaway: worst-case town-only cost (no characters).  npx tsx scripts/world/town-census.ts
import * as THREE from 'three';
import { SPOTS } from '../../src/data/locations';
import { buildTown } from '../../src/world/town';
const town = buildTown(null, null);
town.group.updateMatrixWorld(true);
const cam = new THREE.PerspectiveCamera(58, 19.5 / 9, 0.25, 420);
const fr = new THREE.Frustum();
const m = new THREE.Matrix4();
let best = { c: 0, t: 0, at: '' };
let sum = 0;
let n = 0;
for (const [id, s] of Object.entries(SPOTS))
  for (let k = 0; k < 8; k++) {
    const y = (k * Math.PI) / 4;
    cam.position.set(s.x - Math.sin(y) * 5.8, 2.85, s.z - Math.cos(y) * 5.8);
    cam.lookAt(s.x + Math.sin(y) * 1.5, 1.3, s.z + Math.cos(y) * 1.5);
    cam.updateMatrixWorld();
    fr.setFromProjectionMatrix(m.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    let c = 0;
    let t = 0;
    for (const o of town.group.children) {
      if (!fr.intersectsObject(o)) continue;
      c++;
      t += (o as THREE.Mesh).geometry.index!.count / 3;
    }
    sum += t;
    n++;
    if (t > best.t) best = { c, t, at: `${id} ${k * 45}` };
  }
console.log(`town only: ${town.stats.meshes} meshes, ${town.stats.triangles} tris; casters ${town.stats.casters} / ${town.stats.castTriangles} tris; worst view ${best.c} calls / ${best.t} tris at ${best.at}; mean ${Math.round(sum / n)} tris`);
