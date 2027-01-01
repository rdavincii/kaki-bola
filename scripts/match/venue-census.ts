/**
 * Sets: what each venue costs, per time of day and team size. Read-only.
 *   npx tsx scripts/match/venue-census.ts
 */
import * as THREE from 'three';
import type { SkyPreset, VenueId } from '../../src/core/contracts';
import { pitchFor, TUNE } from '../../src/match/sim';
import { buildVenue } from '../../src/match/venues';
import { buildJugglePark, buildTargetsPark } from '../../src/minigames/park';
import { TARGETS_CONFIG as T } from '../../src/minigames/rules/targets';

const venues: VenueId[] = ['kampungCourt', 'rooftopCage', 'schoolField', 'rivalTurf', 'park'];
const skies: SkyPreset[] = ['day', 'evening'];
for (const venue of venues) {
  for (const sky of skies) {
    for (const size of [3, 1]) {
      const v = buildVenue(venue, pitchFor(venue, size), TUNE.GOAL_DEPTH, sky);
      let meshes = 0;
      let tris = 0;
      let casters = 0;
      let castTris = 0;
      let glow = 0;
      const box = new THREE.Box3();
      v.group.traverse((o) => {
        const m = o as THREE.Mesh;
        if (!m.isMesh) return;
        meshes++;
        const g = m.geometry;
        const t = (g.index ? g.index.count : g.attributes.position.count) / 3;
        tris += t;
        if (m.castShadow) {
          casters++;
          castTris += t;
        }
        const mm = m.material as THREE.MeshStandardMaterial;
        if (mm.emissiveIntensity > 1 && mm.emissive && mm.emissive.getHex() !== 0) glow++;
        g.computeBoundingBox();
        if (g.boundingBox) box.union(g.boundingBox);
      });
      console.log(
        `${venue.padEnd(13)} ${sky.padEnd(8)} ${size}v${size}  meshes ${String(meshes).padStart(2)}  tris ${String(Math.round(tris)).padStart(5)}  shadow casters ${String(casters).padStart(2)} / ${String(Math.round(castTris)).padStart(5)} tris  glowing ${glow}  water ${v.water.length}`,
      );
      for (const w of v.water) w.dispose();
    }
  }
}

const parks: [string, THREE.Group][] = [
  ['juggle park, evening', buildJugglePark('evening')],
  ['targets park, day', buildTargetsPark({ dist: T.wallDist, halfW: T.wallHalfW, height: T.wallH, inset: 0.18 }, 'day')],
];
for (const [name, group] of parks) {
  let meshes = 0;
  let tris = 0;
  let casters = 0;
  group.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    meshes++;
    tris += (m.geometry.index ? m.geometry.index.count : m.geometry.attributes.position.count) / 3;
    if (m.castShadow) casters++;
  });
  console.log(`${name.padEnd(24)} meshes ${meshes}  tris ${Math.round(tris)}  shadow casters ${casters}`);
}
