/** Throwaway: renders the showcase scene at several aspect ratios. Usage: npx tsx scripts/art/showcase.ts <outDir> [lookIndex] [seconds] */
import * as THREE from 'three';
import type { GameContext } from '../../src/core/contracts';
import { profileToLook } from '../../src/core/contracts';
import { CAST, RECRUITS } from '../../src/data/cast';
import { characterGeometryCount } from '../../src/art/characterGeometry';
import { createShowcaseScene } from '../../src/art/index';
import { Raster } from './raster';

const out = process.argv[2] ?? '.';
const which = Number(process.argv[3] ?? 0);
const seconds = Number(process.argv[4] ?? 0.9);
const looks = [
  profileToLook({ name: 'P', skinTone: 0xdba670, hairStyle: 'short', hairColor: 0x1c1c22, kitColor: 0xe23d28, position: 'striker' }),
  ...Object.values(RECRUITS as Record<string, { look: unknown }>).map((r) => r.look),
  ...Object.values(CAST as Record<string, { look: unknown }>).map((r) => r.look),
].filter(Boolean) as ReturnType<typeof profileToLook>[];

const sizes: [string, number, number][] = [['16x9', 1600, 900], ['21x9', 1680, 720], ['4x3', 1200, 900], ['9x16', 540, 960]];
for (const [name, w, h] of sizes) {
  const engine = { quality: 'low', aspect: w / h, width: w, height: h, time: 0, renderer: null, canvas: null };
  const ctx = { engine } as unknown as GameContext;
  const sc = createShowcaseScene(ctx);
  sc.enter({ look: looks[which % looks.length] });
  // What the engine does on setActive:
  sc.camera.aspect = w / h;
  sc.camera.updateProjectionMatrix();
  for (let t = 0; t < seconds; t += 1 / 30) sc.update(1 / 30);
  const r = new Raster(w, h, 2);
  r.render(sc.scene, sc.camera, 0, 0, w, h);
  r.line(w / 2, 0, w / 2, h, 0xff00ff);
  r.save(`${out}/showcase_${name}.png`);
  console.log(name, 'triangles', r.triangles, 'draw calls', r.drawCalls);

  // Where does the character land on screen?
  const box = new THREE.Box3();
  const v = new THREE.Vector3();
  sc.scene.traverse((o) => {
    const m = o as THREE.SkinnedMesh;
    if (!m.isSkinnedMesh) return;
    const pos = m.geometry.getAttribute('position');
    for (let i = 0; i < pos.count; i++) {
      m.getVertexPosition(i, v).applyMatrix4(m.matrixWorld).project(sc.camera);
      box.expandByPoint(v);
    }
  });
  const pct = (n: number): string => `${((n * 0.5 + 0.5) * 100).toFixed(1)}%`;
  console.log(`  character x ${pct(box.min.x)}..${pct(box.max.x)} of width, y ${pct(box.min.y)}..${pct(box.max.y)} of height (from the bottom)`);
  sc.setLook(looks[(which + 3) % looks.length]);
  sc.update(1 / 30);
  sc.exit();
  let left = 0;
  sc.scene.traverse(() => left++);
  console.log('  after exit: objects in scene', left - 1, 'character geometries alive', characterGeometryCount());
}
