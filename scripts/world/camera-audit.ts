/**
 * Camera audit: puts the real follow camera behind a player on every walkable square metre,
 * in 16 directions, and casts rays from it against the town's opaque triangles.
 *   npx tsx scripts/world/camera-audit.ts [--all]
 * HIDDEN   at least 5 of 6 points on the player's body are behind something drawn.
 * CLUTTER  most of the middle of the picture is something within 0.9 m of the lens.
 * INSIDE   the camera looks out through the back of a face: it is inside an object.
 */
import * as THREE from 'three';
import { SPOTS } from '../../src/data/locations';
import { RoamCamera } from '../../src/world/camera';
import { BOUNDS, buildTown } from '../../src/world/town';

const town = buildTown(null, null);
const world = town.world;

/* ---- opaque triangles in a grid ---- */
const CELL = 2;
const HALF = 76;
const SIDE = (HALF * 2) / CELL;
const grid: number[][] = Array.from({ length: SIDE * SIDE }, () => []);
const T: number[] = []; // 9 per triangle
const label: string[] = [];
const ci = (v: number): number => Math.max(0, Math.min(SIDE - 1, Math.floor((v + HALF) / CELL)));
for (const o of town.group.children) {
  const m = o as THREE.Mesh;
  const mt = m.material as THREE.MeshStandardMaterial;
  if (mt.transparent) continue;
  const name = '#' + mt.color.getHexString();
  const p = m.geometry.getAttribute('position').array;
  const ix = m.geometry.index!.array;
  for (let i = 0; i < ix.length; i += 3) {
    const t = T.length / 9;
    const v = [0, 1, 2].flatMap((k) => [p[ix[i + k] * 3], p[ix[i + k] * 3 + 1], p[ix[i + k] * 3 + 2]]);
    if (Math.max(v[1], v[4], v[7]) < 0.3) continue;
    T.push(...v);
    label.push(name);
    const x0 = ci(Math.min(v[0], v[3], v[6]));
    const x1 = ci(Math.max(v[0], v[3], v[6]));
    const z0 = ci(Math.min(v[2], v[5], v[8]));
    const z1 = ci(Math.max(v[2], v[5], v[8]));
    for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) grid[z * SIDE + x].push(t);
  }
}
const hit = { t: 0, tri: -1, back: false };
/** First triangle on the segment a -> b (t in 0..1). Back faces are reported, not hit, when front only. */
function cast(ax: number, ay: number, az: number, bx: number, by: number, bz: number, backToo: boolean): boolean {
  const dx = bx - ax;
  const dy = by - ay;
  const dz = bz - az;
  hit.t = 1;
  hit.tri = -1;
  const gx0 = ci(Math.min(ax, bx));
  const gx1 = ci(Math.max(ax, bx));
  const gz0 = ci(Math.min(az, bz));
  const gz1 = ci(Math.max(az, bz));
  for (let gz = gz0; gz <= gz1; gz++)
    for (let gx = gx0; gx <= gx1; gx++)
      for (const t of grid[gz * SIDE + gx]) {
        const q = t * 9;
        const e1x = T[q + 3] - T[q], e1y = T[q + 4] - T[q + 1], e1z = T[q + 5] - T[q + 2];
        const e2x = T[q + 6] - T[q], e2y = T[q + 7] - T[q + 1], e2z = T[q + 8] - T[q + 2];
        const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x;
        const det = e1x * px + e1y * py + e1z * pz;
        if (Math.abs(det) < 1e-9) continue;
        const back = det < 0;
        if (back && !backToo) continue;
        const inv = 1 / det;
        const sx = ax - T[q], sy = ay - T[q + 1], sz = az - T[q + 2];
        const u = (sx * px + sy * py + sz * pz) * inv;
        if (u < 0 || u > 1) continue;
        const rx = sy * e1z - sz * e1y, ry = sz * e1x - sx * e1z, rz = sx * e1y - sy * e1x;
        const v = (dx * rx + dy * ry + dz * rz) * inv;
        if (v < 0 || u + v > 1) continue;
        const s = (e2x * rx + e2y * ry + e2z * rz) * inv;
        if (s <= 1e-4 || s >= hit.t) continue;
        hit.t = s;
        hit.tri = t;
        hit.back = back;
      }
  return hit.tri >= 0;
}

/* ---- walkable squares ---- */
const S = 0.5;
const n = Math.round(132 / S) + 1;
const X = (i: number): number => -66 + i * S;
const free = new Uint8Array(n * n);
for (let z = 0; z < n; z++)
  for (let x = 0; x < n; x++)
    free[z * n + x] =
      X(x) >= BOUNDS.x0 && X(x) <= BOUNDS.x1 && X(z) >= BOUNDS.z0 && X(z) <= BOUNDS.z1 && !world.overlaps(X(x), X(z), 0.36) ? 1 : 0;
const seen = new Uint8Array(n * n);
const q0 = Math.round((SPOTS.home_door.z + 66) / S) * n + Math.round((SPOTS.home_door.x + 66) / S);
const queue = [q0];
seen[q0] = 1;
while (queue.length) {
  const c = queue.pop()!;
  for (const d of [1, -1, n, -n]) if (free[c + d] && !seen[c + d]) (seen[c + d] = 1), queue.push(c + d);
}

/* ---- the audit ---- */
const camera = new THREE.PerspectiveCamera(58, 19.5 / 9, 0.25, 420);
const cam = new RoamCamera(camera);
const dir = new THREE.Vector3();
interface Case { kind: string; n: number; at: string; mat: Map<string, number>; eg: string }
const cases = new Map<string, Case>();
let views = 0;
const bad = { HIDDEN: 0, CLUTTER: 0, INSIDE: 0 };
function report(kind: keyof typeof bad, hx: number, hy: number, hz: number, tri: number, eg: string): void {
  bad[kind]++;
  const key = `${kind}|${Math.round(hx / 3)}|${Math.round(hz / 3)}`;
  let c = cases.get(key);
  if (!c) cases.set(key, (c = { kind, n: 0, at: `${hx.toFixed(1)}, ${hy.toFixed(1)}, ${hz.toFixed(1)}`, mat: new Map(), eg }));
  c.n++;
  c.mat.set(label[tri], (c.mat.get(label[tri]) ?? 0) + 1);
}
for (let iz = 0; iz < n; iz++)
  for (let ix = 0; ix < n; ix++) {
    if (!seen[iz * n + ix]) continue;
    const px = X(ix);
    const pz = X(iz);
    for (let k = 0; k < 16; k++) {
      const yaw = (k * Math.PI) / 8;
      cam.snap(px, pz, yaw, world);
      camera.updateMatrixWorld();
      const c = camera.position;
      views++;
      const eg = `player ${px},${pz} yaw ${k * 22.5}`;
      // Body: knees, chest, head, a little left and right of the middle.
      const rx = Math.cos(yaw) * 0.18;
      const rz = -Math.sin(yaw) * 0.18;
      let blocked = 0;
      let hx = 0, hy = 0, hz = 0, ht = -1;
      for (const y of [0.55, 1.05, 1.55])
        for (const s of [-1, 1]) {
          const bx = px + rx * s;
          const bz = pz + rz * s;
          if (cast(c.x, c.y, c.z, bx, y, bz, false)) {
            blocked++;
            hx = c.x + (bx - c.x) * hit.t;
            hy = c.y + (y - c.y) * hit.t;
            hz = c.z + (bz - c.z) * hit.t;
            ht = hit.tri;
          }
        }
      if (blocked >= 5) report('HIDDEN', hx, hy, hz, ht, eg);
      let close = 0;
      let inside = 0;
      for (const sx of [-0.5, 0, 0.5])
        for (const sy of [-0.4, 0, 0.4]) {
          dir.set(sx, sy, 0.5).unproject(camera).sub(c).normalize().multiplyScalar(6);
          if (!cast(c.x, c.y, c.z, c.x + dir.x, c.y + dir.y, c.z + dir.z, true)) continue;
          if (hit.back) inside++;
          else if (hit.t * 6 < 0.9) close++;
          else continue;
          hx = c.x + dir.x * hit.t; hy = c.y + dir.y * hit.t; hz = c.z + dir.z * hit.t; ht = hit.tri;
        }
      if (inside >= 5) report('INSIDE', hx, hy, hz, ht, eg);
      else if (close >= 5) report('CLUTTER', hx, hy, hz, ht, eg);
    }
  }
console.log(`${views} views: hidden ${bad.HIDDEN}, clutter ${bad.CLUTTER}, inside ${bad.INSIDE}`);
const list = [...cases.values()].sort((a, b) => b.n - a.n);
for (const c of list.slice(0, process.argv.includes('--all') ? 999 : 60))
  console.log(`${c.kind.padEnd(8)}${String(c.n).padStart(5)}  near ${c.at.padEnd(20)} ${[...c.mat.entries()].sort((a, b) => b[1] - a[1]).slice(0, 2).map((e) => e[0]).join(' ')}   ${c.eg}`);
