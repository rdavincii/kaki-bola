// Throwaway: list colliders near a point.  npx tsx scripts/world/near.ts x z [radius]
import { distanceTo } from '../../src/world/collide';
import { buildTown } from '../../src/world/town';
const [x, z, r] = process.argv.slice(2).map(Number);
const t = buildTown(null, null);
for (const c of t.world.list) {
  const d = distanceTo(c, x, z);
  if (d < (r || 2)) {
    console.log(
      d.toFixed(2),
      c.circle ? `circle ${c.cx.toFixed(2)},${c.cz.toFixed(2)} r${c.r.toFixed(2)}` : `box x ${c.x0.toFixed(2)}..${c.x1.toFixed(2)} z ${c.z0.toFixed(2)}..${c.z1.toFixed(2)}`,
      `h${c.h} cam:${c.cam}`,
    );
  }
}
