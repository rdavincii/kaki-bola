// Throwaway: ASCII map of a region.  npx tsx scripts/world/zoom.ts x0 z0 x1 z1 [radius] [step]
import { buildTown, BOUNDS, OLD_BALLS } from '../../src/world/town';
import { SPOTS } from '../../src/data/locations';
const [x0, z0, x1, z1, r = 0.42, step = 0.25] = process.argv.slice(2).map(Number);
const t = buildTown(null, null);
for (let z = z0; z <= z1 + 1e-6; z += step) {
  let line = '';
  for (let x = x0; x <= x1 + 1e-6; x += step) {
    const inside = x >= BOUNDS.x0 && x <= BOUNDS.x1 && z >= BOUNDS.z0 && z <= BOUNDS.z1;
    let ch = !inside ? ':' : t.world.overlaps(x, z, 0.01) ? '#' : t.world.overlaps(x, z, r) ? '+' : '.';
    for (const b of OLD_BALLS) if (Math.abs(b.x - x) < step / 2 && Math.abs(b.z - z) < step / 2) ch = 'o';
    for (const s of Object.values(SPOTS)) if (Math.abs(s.x - x) < step / 2 && Math.abs(s.z - z) < step / 2) ch = 'S';
    line += ch;
  }
  console.log(z.toFixed(2).padStart(7), line);
}
