/**
 * Throwaway smoke test for the World department: runs the real roam scene headless
 * against stubbed departments and walks the player all over town.
 *   npx tsx scripts/world/smoke.ts
 */
import * as THREE from 'three';
import type {
  ArtApi,
  BallRig,
  ButtonId,
  ButtonState,
  CharacterRig,
  GameContext,
  MarkerRig,
  WorldEntity,
} from '../../src/core/contracts';
import { createEvents } from '../../src/core/events';
import { defaultState } from '../../src/core/state';
import { SPOTS, TOWN, type SpotId } from '../../src/data/locations';
import { createRoamScene } from '../../src/world';
import { distanceTo } from '../../src/world/collide';
import { BALL_HOME, BOUNDS, OLD_BALLS, buildTown } from '../../src/world/town';

let failures = 0;
const fail = (m: string): void => {
  failures++;
  console.log('FAIL  ' + m);
};
const ok = (m: string): void => console.log('ok    ' + m);

/* ---------------- stub departments ---------------- */
const log: string[] = [];
const counts = { chars: 0, disposed: 0, setState: 0, playOnce: 0 };
function fakeRig(): CharacterRig {
  counts.chars++;
  let dead = false;
  const root = new THREE.Group();
  return {
    root,
    busy: false,
    setState() {
      if (dead) fail('setState on a disposed rig');
      counts.setState++;
    },
    playOnce(_a, done) {
      if (dead) fail('playOnce on a disposed rig');
      counts.playOnce++;
      done?.();
    },
    update() {
      if (dead) fail('update on a disposed rig');
    },
    setRing() {},
    setLook() {},
    dispose() {
      dead = true;
      counts.disposed++;
    },
  };
}
function fakeMarker(): MarkerRig {
  return { root: new THREE.Group(), update() {}, dispose() {} };
}
const art: ArtApi = {
  createCharacter: () => fakeRig(),
  createBall: (): BallRig => ({ root: new THREE.Group(), roll() {}, dispose() {} }),
  createMarker: () => fakeMarker(),
  createGoal: () => new THREE.Group(),
  createPickup: () => fakeMarker(),
};

const buttons: Record<ButtonId, ButtonState> = {
  pass: { down: false, pressed: false, released: false, heldTime: 0 },
  shoot: { down: false, pressed: false, released: false, heldTime: 0 },
  skill: { down: false, pressed: false, released: false, heldTime: 0 },
  sprint: { down: false, pressed: false, released: false, heldTime: 0 },
  interact: { down: false, pressed: false, released: false, heldTime: 0 },
};
const input = {
  moveX: 0,
  moveY: 0,
  lookX: 0,
  button: (id: ButtonId) => buttons[id],
  setMove() {},
  setButton() {},
  addLook() {},
};

const state = defaultState();
state.profile = { name: 'Test', skinTone: 0xdba670, hairStyle: 'short', hairColor: 0x1c1c22, kitColor: 0xe23d28, position: 'striker' };

const look = { skinTone: 1, hairStyle: 'short' as const, hairColor: 1, kitColor: 1, shortsColor: 1 };
let entityList: WorldEntity[] = (Object.keys(SPOTS) as SpotId[])
  .filter((id) => id !== 'home_door')
  .map((id) => ({
    id: 'npc_' + id,
    kind: 'npc' as const,
    name: id,
    look,
    x: SPOTS[id].x,
    z: SPOTS[id].z,
    yaw: SPOTS[id].yaw,
    marker: 'talk' as const,
    pose: 'idle' as const,
    prompt: 'Talk',
  }));
entityList.push({ id: 'item_ball', kind: 'item', name: "Aina's ball", x: 22, z: -41.8, yaw: 0, marker: null, prompt: 'Pick up' });

let blocking = false;
const interacted: string[] = [];
let pendingInteract: (() => void) | null = null;
const prompts: (string | null)[] = [];
const toasts: string[] = [];
const found: number[] = [];
const events = createEvents();
events.on('collectible:found', (p) => found.push(p.found));

const ctx = {
  engine: { aspect: 16 / 9, quality: 'high', width: 1280, height: 720, time: 0 },
  input,
  events,
  state,
  art,
  audio: { unlock() {}, play() {}, setAmbience() {} },
  ui: {
    isBlocking: () => blocking,
    setPrompt: (t: string | null) => prompts.push(t),
    toast: (t: string) => toasts.push(t),
    configureButtons: (c: unknown) => log.push('cfg ' + JSON.stringify(c)),
  },
  progression: {
    effectiveAttributes: () => ({ pace: 50, shooting: 40, passing: 40, dribbling: 40, defending: 40, stamina: 40 }),
    awardCollectible: () => ({ total: 20, lines: [], levelBefore: 1, levelAfter: 1, pointsGained: 0 }),
  },
  story: {
    getEntities: () => entityList,
    interact: (id: string) => {
      interacted.push(id);
      return new Promise<void>((resolve) => {
        pendingInteract = resolve;
      });
    },
    getObjective: () => ({ title: 't', text: 'x', target: { x: -25, z: 19 } }),
  },
  sceneId: 'roam',
  save() {},
} as unknown as GameContext;

/* ---------------- reference town for path planning and invariants ---------------- */
const ref = buildTown(null, null);
const world = ref.world;
const STEP = 0.25;
const N = Math.ceil((TOWN.half * 2) / STEP) + 1;
const toX = (i: number): number => -TOWN.half + i * STEP;
const toI = (v: number): number => Math.max(0, Math.min(N - 1, Math.round((v + TOWN.half) / STEP)));
const free = new Uint8Array(N * N);
for (let iz = 0; iz < N; iz++) {
  for (let ix = 0; ix < N; ix++) {
    const x = toX(ix);
    const z = toX(iz);
    const inside = x >= BOUNDS.x0 && x <= BOUNDS.x1 && z >= BOUNDS.z0 && z <= BOUNDS.z1;
    free[iz * N + ix] = inside && !world.overlaps(x, z, 0.42) ? 1 : 0;
  }
}
function nearestFree(x: number, z: number): number {
  let best = -1;
  let bd = Infinity;
  const cx = toI(x);
  const cz = toI(z);
  for (let dz = -8; dz <= 8; dz++) {
    for (let dx = -8; dx <= 8; dx++) {
      const ix = cx + dx;
      const iz = cz + dz;
      if (ix < 0 || iz < 0 || ix >= N || iz >= N || !free[iz * N + ix]) continue;
      const d = Math.hypot(toX(ix) - x, toX(iz) - z);
      if (d < bd) {
        bd = d;
        best = iz * N + ix;
      }
    }
  }
  return best;
}
function findPath(x0: number, z0: number, x1: number, z1: number): { x: number; z: number }[] | null {
  const start = nearestFree(x0, z0);
  const goal = nearestFree(x1, z1);
  if (start < 0 || goal < 0) return null;
  const parent = new Int32Array(N * N).fill(-1);
  const queue = new Int32Array(N * N);
  let head = 0;
  let tail = 0;
  queue[tail++] = start;
  parent[start] = start;
  const dirs = [1, -1, N, -N];
  while (head < tail) {
    const cur = queue[head++];
    if (cur === goal) break;
    const cx = cur % N;
    for (const d of dirs) {
      const ni = cur + d;
      if (ni < 0 || ni >= N * N) continue;
      if ((d === 1 && cx === N - 1) || (d === -1 && cx === 0)) continue;
      if (parent[ni] !== -1 || !free[ni]) continue;
      parent[ni] = cur;
      queue[tail++] = ni;
    }
  }
  if (parent[goal] === -1) return null;
  const out: { x: number; z: number }[] = [];
  let cur = goal;
  while (cur !== start) {
    out.push({ x: toX(cur % N), z: toX(Math.floor(cur / N)) });
    cur = parent[cur];
  }
  out.reverse();
  out.push({ x: x1, z: z1 });
  return out;
}

/* ---------------- run ---------------- */
const roam = createRoamScene(ctx);
const cam = roam.camera;
const tmp = new THREE.Vector3();
const fwd = new THREE.Vector3();
const camColliders = world.list.filter((c) => c.cam);

function playerPos(): { x: number; z: number; yaw: number } {
  const rp = state.roamPos;
  if (!rp) throw new Error('roamPos is null');
  return rp;
}
// roamPos is only written twice a second: read the rig instead for exact checks.
let playerRoot: THREE.Object3D | null = null;
const origCreate = art.createCharacter;
let firstAfterEnter = false;
art.createCharacter = (l) => {
  const r = origCreate(l);
  if (firstAfterEnter) {
    playerRoot = r.root;
    firstAfterEnter = false;
  }
  return r;
};

let frames = 0;
let maxPen = 0;
let camInside = 0;
let penLog = 0;
function step(dt: number): void {
  for (const b of Object.values(buttons)) {
    /* pressed flags are set by the caller for one frame */
    void b;
  }
  roam.update(dt);
  frames++;
  for (const b of Object.values(buttons)) b.pressed = false;
  const pr = playerRoot as THREE.Object3D | null;
  if (pr) {
    const x = pr.position.x;
    const z = pr.position.z;
    if (!Number.isFinite(x) || !Number.isFinite(z)) fail('player position is not finite');
    if (x < BOUNDS.x0 - 1e-6 || x > BOUNDS.x1 + 1e-6 || z < BOUNDS.z0 - 1e-6 || z > BOUNDS.z1 + 1e-6) fail(`player left BOUNDS at ${x},${z}`);
    for (const c of world.list) {
      const d = distanceTo(c, x, z);
      if (d < 0.35) {
        if (0.35 - d > 0.03 && penLog < 6) {
          penLog++;
          console.log(`      pen ${(0.35 - d).toFixed(3)} at ${x.toFixed(2)},${z.toFixed(2)} in ${JSON.stringify(c)}`);
        }
        maxPen = Math.max(maxPen, 0.35 - d);
      }
    }
  }
  if (cam.position.y < 0.5) fail('camera under the ground');
  for (const c of camColliders) {
    if (distanceTo(c, cam.position.x, cam.position.z) <= 0 && cam.position.y < c.h) {
      camInside++;
      if (camInside <= 6 && pr) {
        console.log(`      cam inside at ${cam.position.x.toFixed(2)},${cam.position.z.toFixed(2)} player ${pr.position.x.toFixed(2)},${pr.position.z.toFixed(2)} in ${JSON.stringify(c)}`);
      }
    }
  }
}

/** Stick values that move the player along a world direction, given the camera. */
function steer(dx: number, dz: number): void {
  cam.getWorldDirection(fwd);
  const fl = Math.hypot(fwd.x, fwd.z) || 1;
  const fx = fwd.x / fl;
  const fz = fwd.z / fl;
  const l = Math.hypot(dx, dz) || 1;
  dx /= l;
  dz /= l;
  input.moveY = dx * fx + dz * fz;
  input.moveX = dx * -fz + dz * fx;
}

function walkTo(x: number, z: number, tol: number, label: string, sprint = true): boolean {
  const pr = playerRoot as THREE.Object3D;
  const path = findPath(pr.position.x, pr.position.z, x, z);
  if (!path) {
    const g = nearestFree(x, z);
    fail(`no path to ${label} from ${pr.position.x.toFixed(2)},${pr.position.z.toFixed(2)} (start cell ${nearestFree(pr.position.x, pr.position.z)}, goal cell ${g < 0 ? -1 : toX(g % N) + ',' + toX(Math.floor(g / N))})`);
    return false;
  }
  buttons.sprint.down = sprint;
  let i = 0;
  let guard = 0;
  const limit = path.length * 30 + 2000;
  while (guard++ < limit) {
    const px = pr.position.x;
    const pz = pr.position.z;
    if (Math.hypot(px - x, pz - z) < tol) break;
    while (i < path.length - 1 && Math.hypot(path[i].x - px, path[i].z - pz) < 0.9) i++;
    steer(path[i].x - px, path[i].z - pz);
    step(1 / 60);
  }
  input.moveX = 0;
  input.moveY = 0;
  buttons.sprint.down = false;
  const d = Math.hypot(pr.position.x - x, pr.position.z - z);
  if (d >= tol) {
    fail(`did not reach ${label}: stopped ${d.toFixed(2)} m short at ${pr.position.x.toFixed(1)},${pr.position.z.toFixed(1)}`);
    return false;
  }
  return true;
}

async function main(): Promise<void> {
  firstAfterEnter = true;
  await roam.enter({ spawn: 'home_door' });
  const pr = playerRoot as unknown as THREE.Object3D;
  if (Math.hypot(pr.position.x - SPOTS.home_door.x, pr.position.z - SPOTS.home_door.z) > 0.01) fail('did not spawn at home_door');
  else ok('spawned at home_door');
  let meshes = 0;
  let tris = 0;
  roam.scene.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh && m.visible) {
      meshes++;
      const g = m.geometry;
      tris += (g.index ? g.index.count : g.getAttribute('position').count) / 3;
    }
  });
  console.log(`      scene after enter: ${meshes} meshes, ${Math.round(tris)} triangles (stub rigs are empty groups)`);
  for (let i = 0; i < 120; i++) step(1 / 60);
  const visible = roam.scene.children.filter((c) => c.visible).length;
  console.log(`      top-level objects ${roam.scene.children.length}, visible ${visible}`);

  /* Water: the mirror only near the pond, its plain twin everywhere else, the drain always. */
  const shownWater = (): string =>
    ['pond-mirror', 'pond-far', 'drain-water']
      .filter((name) => roam.scene.getObjectByName(name)?.visible)
      .join(',');
  if (shownWater() !== 'pond-far,drain-water') fail('water at home: ' + shownWater());
  walkTo(SPOTS.park_center.x, SPOTS.park_center.z, 1.25, 'park_center');
  if (shownWater() !== 'pond-mirror,drain-water') fail('water in the park: ' + shownWater());
  else ok('pond mirrors only when the camera is near');
  if (roam.scene.getObjectByName('pond-mirror')!.children.some((c) => !c.frustumCulled)) fail('water is still drawn unculled');

  /* Walk to every spot. */
  let reached = 0;
  for (const id of Object.keys(SPOTS) as SpotId[]) {
    if (walkTo(SPOTS[id].x, SPOTS[id].z, 1.25, 'spot ' + id)) reached++;
  }
  ok(`walked to ${reached}/${Object.keys(SPOTS).length} spots on foot`);

  /* Prompt shows next to a character, and interact reaches the story. */
  walkTo(SPOTS.mamak_front.x, SPOTS.mamak_front.z, 1.25, 'mamak_front');
  for (let i = 0; i < 5; i++) step(1 / 60);
  const lastPrompt = prompts[prompts.length - 1];
  if (!lastPrompt || !lastPrompt.startsWith('Talk')) fail(`no interact prompt at mamak_front (last: ${lastPrompt})`);
  else ok(`prompt: "${lastPrompt}"`);
  buttons.interact.pressed = true;
  step(1 / 60);
  if (interacted.length !== 1) fail('interact did not reach the story');
  else ok(`story.interact("${interacted[0]}")`);
  blocking = true;
  const before = { x: pr.position.x, z: pr.position.z };
  input.moveY = 1;
  for (let i = 0; i < 60; i++) step(1 / 60);
  input.moveY = 0;
  if (Math.hypot(pr.position.x - before.x, pr.position.z - before.z) > 0.01) fail('player moved while the UI was blocking');
  else ok('input ignored while the UI is blocking');
  blocking = false;

  /* Story change while talking: one entity leaves, one moves, one is new. */
  const setStateBefore = counts.setState;
  const charsBefore = counts.chars;
  entityList = entityList.filter((e) => e.id !== 'npc_court_bench').map((e) => (e.id === 'npc_bus_stop' ? { ...e, x: e.x + 1 } : e));
  entityList.push({ id: 'npc_new', kind: 'npc', name: 'New', look, x: 0, z: 30, yaw: 0, marker: 'quest', pose: 'sit', prompt: 'Talk' });
  events.emit('story:changed', {});
  step(1 / 60);
  if (counts.chars - charsBefore !== 1) fail(`story:changed rebuilt ${counts.chars - charsBefore} rigs, expected 1`);
  else ok('story:changed diffed by id: one new rig, nothing else rebuilt');
  void setStateBefore;

  /* Collect every old football. */
  for (const b of OLD_BALLS) walkTo(b.x, b.z, 0.9, 'old ball ' + b.id);
  for (let i = 0; i < 5; i++) step(1 / 60);
  if (state.collectibles.length !== 10 || new Set(state.collectibles).size !== 10) fail(`collected ${state.collectibles.length} balls`);
  else ok('all ten old footballs collected, ids unique');
  if (found.join(',') !== '1,2,3,4,5,6,7,8,9,10') fail('collectible:found counts were ' + found.join(','));
  else ok('collectible:found counted 1..10');

  /* Kick-about: dribble the loose ball, then shoot at the east goal. */
  walkTo(BALL_HOME.x - 3, BALL_HOME.z, 0.5, 'ball run-up', false);
  const ballRoot = roam.scene.children.find((c) => c !== pr && c.type === 'Group' && Math.abs(c.position.y - 0.18) < 1e-6) as THREE.Object3D | undefined;
  if (!ballRoot) {
    fail('could not find the loose ball in the scene');
  } else {
    const bx0 = ballRoot.position.x;
    for (let i = 0; i < 90; i++) {
      steer(ballRoot.position.x - pr.position.x, ballRoot.position.z - pr.position.z);
      step(1 / 60);
    }
    if (Math.abs(ballRoot.position.x - bx0) < 0.5) fail('dribbling did not move the ball');
    else ok(`dribbled the ball ${(ballRoot.position.x - bx0).toFixed(1)} m`);
    // Line up with the east goal and shoot until it goes in.
    let scored = false;
    for (let attempt = 0; attempt < 12 && !scored; attempt++) {
      for (let i = 0; i < 600; i++) {
        const gx = 10.5 - ballRoot.position.x;
        const gz = 16 - ballRoot.position.z;
        const gl = Math.hypot(gx, gz) || 1;
        // Stand behind the ball on the line to the goal.
        const tx = ballRoot.position.x - (gx / gl) * 0.9;
        const tz = ballRoot.position.z - (gz / gl) * 0.9;
        const d = Math.hypot(tx - pr.position.x, tz - pr.position.z);
        if (d < 0.25) break;
        steer(tx - pr.position.x, tz - pr.position.z);
        input.moveX *= 0.5;
        input.moveY *= 0.5;
        step(1 / 60);
      }
      steer(10.5 - pr.position.x, 16 - pr.position.z);
      input.moveX *= 0.3;
      input.moveY *= 0.3;
      for (let i = 0; i < 12; i++) step(1 / 60);
      buttons.shoot.pressed = true;
      step(1 / 60);
      input.moveX = 0;
      input.moveY = 0;
      for (let i = 0; i < 200; i++) {
        step(1 / 60);
        if (!Number.isFinite(ballRoot.position.x + ballRoot.position.y + ballRoot.position.z)) fail('ball position is not finite');
        if (toasts.some((t) => t.startsWith('GOLLL'))) scored = true;
      }
    }
    if (!scored) fail('never scored in the kampung court goal in 12 shots');
    else ok('scored in the kampung court goal');
  }

  /* Random walk fuzz: mash the stick everywhere for a long time. */
  let seed = 12345;
  const rnd = (): number => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  let stuckFrames = 0;
  let lastX = pr.position.x;
  let lastZ = pr.position.z;
  for (let seg = 0; seg < 900; seg++) {
    const a = rnd() * Math.PI * 2;
    input.moveX = Math.cos(a);
    input.moveY = Math.sin(a);
    buttons.sprint.down = rnd() < 0.6;
    input.lookX = rnd() < 0.3 ? (rnd() - 0.5) * 0.1 : 0;
    const n = 20 + Math.floor(rnd() * 120);
    for (let i = 0; i < n; i++) {
      step(rnd() < 0.1 ? 0.05 : 1 / 60);
      if (rnd() < 0.02) buttons.shoot.pressed = true;
    }
    const moved = Math.hypot(pr.position.x - lastX, pr.position.z - lastZ);
    if (moved < 0.05) {
      stuckFrames++;
      if (process.argv.includes('--stuck')) {
        cam.getWorldDirection(fwd);
        const fl = Math.hypot(fwd.x, fwd.z) || 1;
        const wx = (fwd.x / fl) * input.moveY - (fwd.z / fl) * input.moveX;
        const wz = (fwd.z / fl) * input.moveY + (fwd.x / fl) * input.moveX;
        const near = world.list
          .filter((c) => distanceTo(c, pr.position.x, pr.position.z) < 0.45)
          .map((c) => (c.circle ? `circle(${c.cx.toFixed(1)},${c.cz.toFixed(1)} r${c.r})` : `box(${c.x0.toFixed(1)}..${c.x1.toFixed(1)}, ${c.z0.toFixed(1)}..${c.z1.toFixed(1)})`));
        console.log(`      stuck at ${pr.position.x.toFixed(2)},${pr.position.z.toFixed(2)} pushing ${wx.toFixed(2)},${wz.toFixed(2)} n=${n} near: ${near.join(' ') || 'nothing (bounds or a character)'}`);
      }
    }
    lastX = pr.position.x;
    lastZ = pr.position.z;
  }
  input.moveX = 0;
  input.moveY = 0;
  input.lookX = 0;
  console.log(`      fuzz: ${frames} frames total, ${stuckFrames} of 900 segments made no progress (pushing straight into a wall)`);
  // After the fuzz the player must still be able to walk home: proves it is not wedged anywhere.
  if (walkTo(SPOTS.home_street.x, SPOTS.home_street.z, 1.25, 'home_street after the fuzz')) ok('not stuck after the fuzz: walked back to home_street');

  if (maxPen > 0.03) fail(`player sank ${maxPen.toFixed(3)} m into a collider`);
  else ok(`deepest overlap with a collider: ${(maxPen * 1000).toFixed(1)} mm`);
  if (camInside > 0) fail(`camera was inside a building on ${camInside} frames`);
  else ok('camera never inside a building or under the ground');

  /* Exit mid-interaction, resolve the story promise late, come back on the saved position. */
  const sx = pr.position.x;
  const sz = pr.position.z;
  roam.exit();
  if (counts.disposed !== counts.chars) fail(`exit left ${counts.chars - counts.disposed} character rigs undisposed`);
  else ok(`exit disposed all ${counts.chars} character rigs`);
  const leftovers = roam.scene.children.length;
  (pendingInteract as (() => void) | null)?.();
  await new Promise((r) => setTimeout(r, 5));
  ok('late story.interact resolution after exit touched nothing');
  const saved = playerPos();
  if (Math.hypot(saved.x - sx, saved.z - sz) > 0.02) fail('roamPos was not written on exit');
  firstAfterEnter = true;
  await roam.enter({ spawn: 'saved' });
  const pr2 = playerRoot as unknown as THREE.Object3D;
  if (Math.hypot(pr2.position.x - sx, pr2.position.z - sz) > 0.05) fail('did not respawn on the saved position');
  else ok('re-entered on the saved position');
  for (let i = 0; i < 30; i++) step(1 / 60);
  roam.exit();
  if (roam.scene.children.length !== leftovers) fail(`scene grew between visits: ${leftovers} -> ${roam.scene.children.length}`);
  else ok(`scene holds the same ${leftovers} static objects after every exit`);

  console.log(failures === 0 ? 'OK  smoke test passed' : `${failures} problem(s)`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
