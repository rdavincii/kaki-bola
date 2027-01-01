/**
 * Throwaway layout check for the World department.
 *   npx tsx scripts/world/check-layout.ts [--map]
 * Builds the town headless and asserts the master-plan rules:
 * every spot has a 3 m clear circle, is inside the boundary and is reachable from home.
 */
import { SPOTS, TOWN } from '../../src/data/locations';
import { distanceTo } from '../../src/world/collide';
import { BALL_HOME, BOUNDS, OLD_BALLS, buildTown } from '../../src/world/town';

const town = buildTown(null, null);
const world = town.world;
let failures = 0;
const fail = (msg: string): void => {
  failures++;
  console.log('FAIL  ' + msg);
};

console.log(`static town: ${town.stats.meshes} meshes (draw calls), ${Math.round(town.stats.triangles)} triangles, ${world.list.length} colliders`);
if (process.argv.includes('--buckets')) for (const line of town.buckets) console.log('  ' + line);
if (town.stats.meshes >= 90) fail(`too many draw calls: ${town.stats.meshes}`);
if (town.stats.triangles >= 60000) fail(`too many triangles: ${town.stats.triangles}`);

/* 1. Clear circle and boundary. */
for (const [id, s] of Object.entries(SPOTS)) {
  let best = Infinity;
  for (const c of world.list) best = Math.min(best, distanceTo(c, s.x, s.z));
  if (best < 3) fail(`spot ${id} has a collider ${best.toFixed(2)} m away`);
  if (Math.abs(s.x) > TOWN.half || Math.abs(s.z) > TOWN.half) fail(`spot ${id} is outside TOWN.half`);
  if (s.x < BOUNDS.x0 || s.x > BOUNDS.x1 || s.z < BOUNDS.z0 || s.z > BOUNDS.z1) fail(`spot ${id} is outside BOUNDS`);
}

/* 2. Reachability: flood fill on a coarse grid with the player's radius. */
const STEP = 0.25;
// Player radius is 0.35. Ten centimetres more here, so no route is a tight squeeze.
const R = 0.45;
const N = Math.ceil((TOWN.half * 2) / STEP) + 1;
const free = new Uint8Array(N * N);
const seen = new Uint8Array(N * N);
const toX = (i: number): number => -TOWN.half + i * STEP;
const toI = (v: number): number => Math.round((v + TOWN.half) / STEP);
for (let iz = 0; iz < N; iz++) {
  for (let ix = 0; ix < N; ix++) {
    const x = toX(ix);
    const z = toX(iz);
    const inside = x >= BOUNDS.x0 && x <= BOUNDS.x1 && z >= BOUNDS.z0 && z <= BOUNDS.z1;
    free[iz * N + ix] = inside && !world.overlaps(x, z, R) ? 1 : 0;
  }
}
const start = SPOTS.home_door;
const queue: number[] = [toI(start.z) * N + toI(start.x)];
seen[queue[0]] = 1;
let reached = 0;
while (queue.length) {
  const cur = queue.pop() as number;
  reached++;
  const ix = cur % N;
  const iz = (cur - ix) / N;
  for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const nx = ix + dx;
    const nz = iz + dz;
    if (nx < 0 || nz < 0 || nx >= N || nz >= N) continue;
    const ni = nz * N + nx;
    if (seen[ni] || !free[ni]) continue;
    seen[ni] = 1;
    queue.push(ni);
  }
}
const isReached = (x: number, z: number): boolean => seen[toI(z) * N + toI(x)] === 1;
const reachedNear = (x: number, z: number, r: number): boolean => {
  const n = Math.ceil(r / STEP);
  const cx = toI(x);
  const cz = toI(z);
  for (let dz = -n; dz <= n; dz++) {
    for (let dx = -n; dx <= n; dx++) {
      if (Math.hypot(dx, dz) * STEP > r) continue;
      const ix = cx + dx;
      const iz = cz + dz;
      if (ix < 0 || iz < 0 || ix >= N || iz >= N) continue;
      if (seen[iz * N + ix]) return true;
    }
  }
  return false;
};

for (const [id, s] of Object.entries(SPOTS)) {
  if (!isReached(s.x, s.z)) fail(`spot ${id} is not reachable from home_door`);
}
for (const b of OLD_BALLS) {
  if (world.overlaps(b.x, b.z, 0.2)) fail(`old ball ${b.id} sits inside a collider`);
  if (!reachedNear(b.x, b.z, 0.7)) fail(`old ball ${b.id} cannot be reached (pickup radius)`);
  for (const s of Object.values(SPOTS)) {
    if (Math.hypot(s.x - b.x, s.z - b.z) < 4) fail(`old ball ${b.id} is within 4 m of a spot`);
  }
}
if (new Set(OLD_BALLS.map((b) => b.id)).size !== 10) fail('expected ten unique old ball ids');
if (!isReached(BALL_HOME.x, BALL_HOME.z)) fail('the loose football home is not reachable');

/* 3. Free cells that cannot be reached: pockets the player could never enter (informational). */
let pockets = 0;
for (let i = 0; i < free.length; i++) if (free[i] && !seen[i]) pockets++;
console.log(`reachable area: ${(reached * STEP * STEP).toFixed(0)} m2, unreachable free pockets: ${(pockets * STEP * STEP).toFixed(0)} m2`);

if (process.argv.includes('--map')) {
  const spotAt = new Map<string, string>();
  const letters = 'abcdefghijklmnopqrstuvwxyz';
  Object.entries(SPOTS).forEach(([id, s], i) => {
    spotAt.set(`${Math.round(s.x)},${Math.round(s.z)}`, letters[i]);
    console.log(`  ${letters[i]} = ${id}`);
  });
  const ballAt = new Set(OLD_BALLS.map((b) => `${Math.round(b.x)},${Math.round(b.z)}`));
  for (let z = -TOWN.half; z <= TOWN.half; z += 1) {
    let row = '';
    for (let x = -TOWN.half; x <= TOWN.half; x += 1) {
      const key = `${x},${z}`;
      const f = free[toI(z) * N + toI(x)];
      const s = seen[toI(z) * N + toI(x)];
      row += spotAt.get(key) ?? (ballAt.has(key) ? '@' : !f ? '#' : s ? '.' : '?');
    }
    console.log(row);
  }
}

console.log(failures === 0 ? 'OK  every layout rule holds' : `${failures} problem(s)`);
process.exit(failures === 0 ? 0 : 1);
