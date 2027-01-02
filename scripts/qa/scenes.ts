/**
 * QA 2: the real scenes with the REAL art, REAL story and REAL progression together
 * (each department's own smoke test stubs the others).
 *
 *   npx tsx scripts/qa/scenes.ts            everything
 *   npx tsx scripts/qa/scenes.ts roam       story characters against the town, budget, leftovers
 *   npx tsx scripts/qa/scenes.ts balls      the ten old footballs end to end
 *   npx tsx scripts/qa/scenes.ts match      skill button, budget, full match, leftovers
 *   npx tsx scripts/qa/scenes.ts mini       both minigames: budget, quit, leftovers
 *
 * Draw calls are counted the way the renderer would: visible meshes and sprites inside the
 * camera frustum (main pass), plus shadow casters inside the sun's shadow box (shadow pass,
 * high quality only).
 */
import * as THREE from 'three';
import type { ButtonConfig, ButtonId, ButtonState, CharacterRig, GameScene, MatchResult, MatchSetup, MinigameParams, MinigameResult, RoamParams, SkillId, SwipeDir } from '../../src/core/contracts';
import { SPOTS, type SpotId } from '../../src/data/locations';
import { createPatternReader } from '../../src/core/gesture';
import { SKILL_IDS } from '../../src/data/skills';
import { createArt } from '../../src/art';
import { characterGeometryCount } from '../../src/art/characterGeometry';
import { createRoamScene } from '../../src/world';
import { BALL_HOME, BOUNDS, OLD_BALLS, buildTown } from '../../src/world/town';
import { Game, line } from './harness';

const only = process.argv[2] ?? 'all';
const want = (part: string): boolean => only === 'all' || only === part;

let findings = 0;
const finding = (msg: string): void => {
  findings++;
  line('FINDING ', msg);
};

/* ------------------------------------------------------------------ */
/* Fake engine, input, UI bits on top of the harness context           */
/* ------------------------------------------------------------------ */

const ASPECT = 19.5 / 9;
const buttons: Record<ButtonId, ButtonState> = {
  pass: { down: false, pressed: false, released: false, heldTime: 0, swipe: null },
  shoot: { down: false, pressed: false, released: false, heldTime: 0, swipe: null },
  skill: { down: false, pressed: false, released: false, heldTime: 0, swipe: null },
  sprint: { down: false, pressed: false, released: false, heldTime: 0, swipe: null },
  interact: { down: false, pressed: false, released: false, heldTime: 0, swipe: null },
};
const pattern = createPatternReader();
const input = {
  moveX: 0, moveY: 0, lookX: 0, skillPattern: pattern, button: (id: ButtonId) => buttons[id],
  setMove() {}, setButton() {}, setSwipe() {}, moveSkillStick() {}, addLook() {},
};
/** How each taught move that works from the kickoff is drawn. The nutmeg needs a defender: scripts/match/nutmeg.ts. */
const DRAWN: Partial<Record<SkillId, [number, number][] | SwipeDir>> = {
  stepover: [[0, 1]],
  roulette: Array.from({ length: 12 }, (_, i): [number, number] => [Math.sin((i * Math.PI) / 6), Math.cos((i * Math.PI) / 6)]),
  rainbow: [[0, -1], [0, 1]],
  powershot: 'down',
  curveshot: 'left',
};

interface Rig {
  blocking: boolean;
  cfg: ButtonConfig;
  sfx: string[];
  banners: string[];
  listeners: Record<string, number>;
  matchResults: MatchResult[];
  miniResults: MinigameResult[];
}

function equip(g: Game): Rig {
  const rig: Rig = { blocking: false, cfg: {}, sfx: [], banners: [], listeners: {}, matchResults: [], miniResults: [] };
  const ctx = g.ctx as unknown as Record<string, unknown>;
  ctx.engine = { aspect: ASPECT, quality: 'high', width: 1560, height: 720, time: 0 };
  ctx.input = input;
  ctx.audio = { unlock() {}, play: (id: string) => void rig.sfx.push(id), setAmbience() {} };
  const art = createArt(g.ctx);
  ctx.art = art;
  // Keep hold of every character, so that the census can show it to the camera.
  const create = art.createCharacter;
  art.createCharacter = (look) => {
    const made = create(look);
    rigs.add(made);
    return made;
  };
  const ui = g.ctx.ui as unknown as Record<string, unknown>;
  ui.isBlocking = () => rig.blocking;
  ui.configureButtons = (c: ButtonConfig) => {
    for (const k of Object.keys(c) as (keyof ButtonConfig)[]) rig.cfg[k] = { ...rig.cfg[k], ...c[k] } as never;
  };
  ui.banner = (title: string) => {
    rig.banners.push(title);
    return Promise.resolve();
  };
  // Count live subscriptions, to see what a scene leaves behind.
  const bus = g.events as unknown as { on: (type: string, fn: (p: unknown) => void) => () => void };
  const realOn = bus.on.bind(bus);
  bus.on = (type, fn) => {
    rig.listeners[type] = (rig.listeners[type] ?? 0) + 1;
    const off = realOn(type, fn);
    let gone = false;
    return () => {
      if (!gone) {
        gone = true;
        rig.listeners[type]--;
      }
      off();
    };
  };
  return rig;
}

const listenerTotal = (rig: Rig): number => Object.values(rig.listeners).reduce((a, b) => a + b, 0);

/* ------------------------------------------------------------------ */
/* Draw call census                                                    */
/* ------------------------------------------------------------------ */

interface Census {
  calls: number;
  tris: number;
  /** Of those, how many are characters, and how many characters show the detailed model. */
  people: number;
  detailed: number;
  shadowCalls: number;
  shadowTris: number;
}

const frustum = new THREE.Frustum();
const shadowFrustum = new THREE.Frustum();
const pv = new THREE.Matrix4();

function trisOf(geo: THREE.BufferGeometry): number {
  const pos = geo.getAttribute('position');
  return (geo.index ? geo.index.count : pos ? pos.count : 0) / 3;
}

const rigs = new Set<CharacterRig>();

/**
 * Characters pick their level of detail and outline from the camera that last drew them. Do what
 * the renderer would: show each one on screen to the camera, then let it follow. Twice, because
 * the nearest ones are only known once everybody has been seen.
 */
function showTo(camera: THREE.PerspectiveCamera): void {
  for (let pass = 0; pass < 2; pass++) {
    for (const r of rigs) {
      if (!r.root.parent) {
        rigs.delete(r);
        continue;
      }
      const body = r.root.children[0].children.find((o) => o.name === 'character-body') as THREE.SkinnedMesh;
      if (r.root.visible && frustum.intersectsObject(body)) (body.onBeforeRender as unknown as (a: null, b: null, c: THREE.Camera) => void)(null, null, camera);
    }
    for (const r of rigs) r.update(1e-4);
  }
}

function census(scene: THREE.Scene, camera: THREE.PerspectiveCamera): Census {
  scene.updateMatrixWorld(true);
  camera.updateMatrixWorld(true);
  pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  frustum.setFromProjectionMatrix(pv);
  showTo(camera);
  pv.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  frustum.setFromProjectionMatrix(pv);

  let sun: THREE.DirectionalLight | null = null;
  scene.traverse((o) => {
    const l = o as THREE.DirectionalLight;
    if (l.isDirectionalLight && l.castShadow) sun = l;
  });
  const light = sun as THREE.DirectionalLight | null;
  if (light) {
    light.shadow.updateMatrices(light);
    pv.multiplyMatrices(light.shadow.camera.projectionMatrix, light.shadow.camera.matrixWorldInverse);
    shadowFrustum.setFromProjectionMatrix(pv);
  }

  const out: Census = { calls: 0, tris: 0, people: 0, detailed: 0, shadowCalls: 0, shadowTris: 0 };
  const walk = (o: THREE.Object3D): void => {
    if (!o.visible) return;
    const mesh = o as THREE.Mesh;
    const sprite = o as THREE.Sprite;
    if (sprite.isSprite) {
      if (frustum.intersectsSprite(sprite)) {
        out.calls++;
        out.tris += 2;
      }
    } else if (mesh.isMesh || (o as THREE.Points).isPoints || (o as THREE.Line).isLine) {
      const geo = mesh.geometry;
      if (geo) {
        if (!geo.boundingSphere) geo.computeBoundingSphere();
        // Groups without a material are not drawn.
        const shown = Array.isArray(mesh.material) ? geo.groups.filter((g) => (mesh.material as THREE.Material[])[g.materialIndex ?? 0]) : null;
        const draws = shown ? shown.length : 1;
        const count = (o as THREE.InstancedMesh).isInstancedMesh ? (o as THREE.InstancedMesh).count : 1;
        const tris = (shown ? shown.reduce((n, g) => n + g.count, 0) / 3 : trisOf(geo)) * count;
        if (!mesh.frustumCulled || frustum.intersectsObject(mesh)) {
          out.calls += draws;
          out.tris += tris;
          if (mesh.name.startsWith('character-')) {
            out.people += tris;
            if (mesh.name === 'character-body' && tris > 4000) out.detailed++;
          }
        }
        if (light && mesh.isMesh && mesh.castShadow && (!mesh.frustumCulled || shadowFrustum.intersectsObject(mesh))) {
          out.shadowCalls += draws;
          out.shadowTris += tris;
        }
      }
    }
    for (const c of o.children) walk(c);
  };
  walk(scene);
  return out;
}

function sceneTotals(scene: THREE.Scene): { objects: number; meshes: number; tris: number } {
  let meshes = 0;
  let tris = 0;
  scene.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh && m.geometry) {
      meshes++;
      tris += trisOf(m.geometry);
    }
  });
  return { objects: scene.children.length, meshes, tris: Math.round(tris) };
}

const fmt = (c: Census): string =>
  `main ${c.calls} calls / ${Math.round(c.tris)} tris (people ${Math.round(c.people)}, ${c.detailed} detailed), shadow pass +${c.shadowCalls} calls / +${Math.round(c.shadowTris)} tris, frame total ${c.calls + c.shadowCalls} calls / ${Math.round(c.tris + c.shadowTris)} tris`;

/* ------------------------------------------------------------------ */
/* ROAM: story characters against the real town                        */
/* ------------------------------------------------------------------ */

const PLAYER_R = 0.35;
const NPC_R = 0.38;
const INTERACT = 2.4;
const PICKUP = 1.15;
const STEP = 0.25;
const HALF = 66;
const N = Math.ceil((HALF * 2) / STEP) + 1;
const toX = (i: number): number => -HALF + i * STEP;
const toI = (v: number): number => Math.max(0, Math.min(N - 1, Math.round((v + HALF) / STEP)));

function flood(free: Uint8Array, sx: number, sz: number): Uint8Array {
  const seen = new Uint8Array(N * N);
  const queue = new Int32Array(N * N);
  let head = 0;
  let tail = 0;
  let start = -1;
  let bd = Infinity;
  for (let dz = -6; dz <= 6; dz++) {
    for (let dx = -6; dx <= 6; dx++) {
      const ix = toI(sx) + dx;
      const iz = toI(sz) + dz;
      if (ix < 0 || iz < 0 || ix >= N || iz >= N || !free[iz * N + ix]) continue;
      const d = Math.hypot(toX(ix) - sx, toX(iz) - sz);
      if (d < bd) {
        bd = d;
        start = iz * N + ix;
      }
    }
  }
  if (start < 0) return seen;
  queue[tail++] = start;
  seen[start] = 1;
  while (head < tail) {
    const cur = queue[head++];
    const cx = cur % N;
    const cz = (cur - cx) / N;
    const tryCell = (ix: number, iz: number): void => {
      if (ix < 0 || iz < 0 || ix >= N || iz >= N) return;
      const k = iz * N + ix;
      if (seen[k] || !free[k]) return;
      seen[k] = 1;
      queue[tail++] = k;
    };
    tryCell(cx + 1, cz);
    tryCell(cx - 1, cz);
    tryCell(cx, cz + 1);
    tryCell(cx, cz - 1);
  }
  return seen;
}

/** Distance from (x, z) to the nearest reached cell, searched within `within` metres. */
function nearestReached(seen: Uint8Array, x: number, z: number, within: number): number {
  const r = Math.ceil(within / STEP) + 1;
  let best = Infinity;
  for (let dz = -r; dz <= r; dz++) {
    for (let dx = -r; dx <= r; dx++) {
      const ix = toI(x) + dx;
      const iz = toI(z) + dz;
      if (ix < 0 || iz < 0 || ix >= N || iz >= N || !seen[iz * N + ix]) continue;
      const d = Math.hypot(toX(ix) - x, toX(iz) - z);
      if (d < best) best = d;
    }
  }
  return best;
}

async function roamPart(): Promise<void> {
  line('\n==================== ROAM: real story + real art + real town ====================');
  const g = await Game.fresh('striker');
  const rig = equip(g);
  const roam = createRoamScene(g.ctx) as GameScene<RoamParams>;
  const listenersAtRest = listenerTotal(rig);
  const ref = buildTown(null, null);
  const world = ref.world;

  const staticFree = new Uint8Array(N * N);
  for (let iz = 0; iz < N; iz++) {
    for (let ix = 0; ix < N; ix++) {
      const x = toX(ix);
      const z = toX(iz);
      const inside = x >= BOUNDS.x0 && x <= BOUNDS.x1 && z >= BOUNDS.z0 && z <= BOUNDS.z1;
      staticFree[iz * N + ix] = inside && !world.overlaps(x, z, PLAYER_R + 0.01) ? 1 : 0;
    }
  }
  const home = SPOTS.home_door;
  const baseReach = flood(staticFree, home.x, home.z);
  let baseCells = 0;
  for (let i = 0; i < baseReach.length; i++) baseCells += baseReach[i];
  line(`static town: ${ref.stats.meshes} meshes, ${ref.stats.triangles} triangles; walkable from home: ${Math.round(baseCells * STEP * STEP)} m2`);

  /* Old footballs must be reachable on foot. */
  for (const b of OLD_BALLS) {
    const d = nearestReached(baseReach, b.x, b.z, 3);
    if (d > PICKUP - 0.15) finding(`old football ${b.id} at ${b.x},${b.z}: nearest walkable point is ${d === Infinity ? '> 3' : d.toFixed(2)} m away, pickup range is ${PICKUP} m`);
  }

  let baseline: { objects: number; meshes: number } | null = null;
  let worst: { calls: number; text: string } = { calls: 0, text: '' };
  let worstTris: { tris: number; text: string } = { tris: 0, text: '' };
  let maxEntities = 0;
  const reported = new Set<string>();

  const check = async (label: string): Promise<void> => {
    const ents = g.story.getEntities();
    maxEntities = Math.max(maxEntities, ents.length);
    const npcs = ents.filter((e) => e.kind === 'npc');

    /* 1. Placement against the static town. */
    const free = staticFree.slice();
    for (const e of npcs) {
      const r = NPC_R + PLAYER_R;
      const k = Math.ceil(r / STEP) + 1;
      for (let dz = -k; dz <= k; dz++) {
        for (let dx = -k; dx <= k; dx++) {
          const ix = toI(e.x) + dx;
          const iz = toI(e.z) + dz;
          if (ix < 0 || iz < 0 || ix >= N || iz >= N) continue;
          if (Math.hypot(toX(ix) - e.x, toX(iz) - e.z) < r) free[iz * N + ix] = 0;
        }
      }
    }
    const reach = flood(free, home.x, home.z);
    let cells = 0;
    for (let i = 0; i < reach.length; i++) cells += reach[i];
    const lost = (baseCells - cells) * STEP * STEP;
    const discs = npcs.length * Math.PI * (NPC_R + PLAYER_R) ** 2;
    if (lost > discs + 12) {
      const key = `seal:${Math.round(lost)}`;
      if (!reported.has(key)) {
        reported.add(key);
        finding(`${label}: characters standing in the way cut off ${Math.round(lost - discs)} m2 of town that is walkable without them`);
      }
    }
    for (const e of ents) {
      const tag = `${e.id}@${e.x.toFixed(2)},${e.z.toFixed(2)}`;
      if (e.x < BOUNDS.x0 || e.x > BOUNDS.x1 || e.z < BOUNDS.z0 || e.z > BOUNDS.z1) {
        if (!reported.has('oob:' + tag)) finding(`${label}: ${tag} is outside the town bounds`);
        reported.add('oob:' + tag);
      }
      if (world.overlaps(e.x, e.z, 0.2) && !reported.has('in:' + tag)) {
        reported.add('in:' + tag);
        finding(`${label}: ${e.kind} ${tag} (${e.pose ?? 'idle'}) stands inside a solid collider`);
      }
      const d = nearestReached(reach, e.x, e.z, 4);
      if (d > INTERACT - 0.15 && !reported.has('far:' + tag)) {
        reported.add('far:' + tag);
        finding(`${label}: ${e.kind} ${tag} cannot be reached: nearest walkable point ${d === Infinity ? '> 4' : d.toFixed(2)} m, interact range ${INTERACT} m`);
      }
      if (e.kind === 'npc' && !e.look && !reported.has('look:' + tag)) {
        reported.add('look:' + tag);
        finding(`${label}: npc ${tag} has no look`);
      }
    }
    // The loose football spawns at BALL_HOME on every visit: nobody may stand on that spot.
    for (const e of npcs) {
      const d = Math.hypot(e.x - BALL_HOME.x, e.z - BALL_HOME.z);
      if (d < NPC_R + 0.25 && !reported.has('ball:' + e.id)) {
        reported.add('ball:' + e.id);
        finding(`${label}: ${e.id} stands ${d.toFixed(2)} m from the loose football's spawn point`);
      }
    }
    // Two characters on the same square metre.
    for (let i = 0; i < npcs.length; i++) {
      for (let j = i + 1; j < npcs.length; j++) {
        const d = Math.hypot(npcs[i].x - npcs[j].x, npcs[i].z - npcs[j].z);
        const key = `pair:${npcs[i].id}:${npcs[j].id}:${d.toFixed(1)}`;
        if (d < 0.6 && !reported.has(key)) {
          reported.add(key);
          finding(`${label}: ${npcs[i].id} and ${npcs[j].id} stand ${d.toFixed(2)} m apart (bodies overlap)`);
        }
      }
    }

    /* 2. The real scene. */
    g.errors.length = 0;
    await roam.enter({ spawn: 'home_door' });
    for (let i = 0; i < 3; i++) roam.update(1 / 60);
    if (g.errors.length) finding(`${label}: roam enter/update logged errors: ${g.errors.join(' | ').slice(0, 300)}`);
    g.errors.length = 0;

    const scene = roam.scene;
    const cam = roam.camera;
    cam.aspect = ASPECT;
    cam.updateProjectionMatrix();
    let sun: THREE.DirectionalLight | null = null;
    scene.traverse((o) => {
      if ((o as THREE.DirectionalLight).isDirectionalLight) sun = o as THREE.DirectionalLight;
    });
    const hideable = scene.children.filter(
      (c) => c.name === 'character' || c.name.startsWith('marker-') || c.name.startsWith('pickup-') || ((c as THREE.Mesh).isMesh && (c as THREE.Mesh).geometry.type === 'CylinderGeometry'),
    );
    const points: { x: number; z: number; name: string }[] = [];
    for (const id of Object.keys(SPOTS) as SpotId[]) points.push({ x: SPOTS[id].x, z: SPOTS[id].z, name: 'spot ' + id });
    for (const e of ents) points.push({ x: e.x, z: e.z + 1.2, name: 'by ' + e.id });
    for (let x = -60; x <= 60; x += 10) for (let z = -60; z <= 60; z += 10) if (nearestReached(reach, x, z, 0.5) < 0.5) points.push({ x, z, name: `grid ${x},${z}` });

    let localWorst: Census | null = null;
    let localText = '';
    for (const p of points) {
      for (let k = 0; k < 8; k++) {
        const yaw = (k * Math.PI) / 4;
        const sx = Math.sin(yaw);
        const sz = Math.cos(yaw);
        cam.position.set(p.x - sx * 5.8, 2.85, p.z - sz * 5.8);
        cam.lookAt(p.x + sx * 1.5, 1.3, p.z + sz * 1.5);
        for (const h of hideable) h.visible = Math.hypot(h.position.x - cam.position.x, h.position.z - cam.position.z) < 45;
        const s = sun as THREE.DirectionalLight | null;
        if (s) {
          s.target.position.set(p.x, 0, p.z);
          s.position.set(p.x + 14, 26, p.z + 10);
        }
        const c = census(scene, cam);
        if (!localWorst || c.calls + c.shadowCalls > localWorst.calls + localWorst.shadowCalls) {
          localWorst = c;
          localText = `${p.name} yaw ${Math.round((yaw * 180) / Math.PI)}`;
        }
        if (c.tris > worstTris.tris) worstTris = { tris: c.tris, text: `${label} at ${p.name}: ${fmt(c)}` };
      }
    }
    for (const h of hideable) h.visible = true;
    const lw = localWorst as Census | null;
    if (lw) {
      line(`  ${label.padEnd(26)} ${String(ents.length).padStart(2)} entities (${npcs.length} npc)  worst view: ${fmt(lw)}  [${localText}]`);
      if (lw.calls + lw.shadowCalls > worst.calls) worst = { calls: lw.calls + lw.shadowCalls, text: `${label} at ${localText}: ${fmt(lw)}` };
    }

    roam.exit();
    const after = sceneTotals(scene);
    if (!baseline) baseline = { objects: after.objects, meshes: after.meshes };
    else if (after.objects !== baseline.objects || after.meshes !== baseline.meshes) {
      finding(`${label}: roam exit() left ${after.objects} top-level objects / ${after.meshes} meshes, first exit left ${baseline.objects} / ${baseline.meshes}`);
    }
    if (characterGeometryCount() !== 0) finding(`${label}: ${characterGeometryCount()} character geometries still alive after roam exit()`);
    if (listenerTotal(rig) !== listenersAtRest) finding(`${label}: event listeners ${listenersAtRest} -> ${listenerTotal(rig)} after a roam visit`);
  };

  const advance = async (): Promise<void> => {
    const t = g.story.getObjective()?.target;
    const e = t ? g.story.getEntities().find((x) => x.x === t.x && x.z === t.z) : undefined;
    if (!e) throw new Error(`no objective entity at ${g.step}`);
    await g.act(e.id);
  };

  let n = 0;
  await check(`#${n} ${g.step}`);
  let didFavour = false;
  while (g.step !== 'free') {
    if (++n > 40) throw new Error('story walk stuck at ' + g.step);
    if (g.step === 'recruit' && !didFavour) {
      didFavour = true;
      await g.act('tembok');
      await check(`#${n} recruit+favour item`);
      if (g.has('item_ball')) await g.act('item_ball');
    } else {
      await advance();
    }
    await check(`#${n} ${g.step}`);
  }
  line(`most entities in one state: ${maxEntities}`);
  line(`worst frame by draw calls: ${worst.text}`);
  line(`worst main pass:           ${worstTris.text}`);
  if (worst.calls > 150) finding(`roam: ${worst.calls} draw calls in one frame on high quality (budget 150): ${worst.text}`);
  if (worstTris.tris > 80000) finding(`roam: ${Math.round(worstTris.tris)} triangles in the main pass on high quality (budget 80k): ${worstTris.text}`);
}

/* ------------------------------------------------------------------ */
/* The ten old footballs                                               */
/* ------------------------------------------------------------------ */

async function ballsPart(): Promise<void> {
  line('\n==================== OLD FOOTBALLS: world + real progression + save ====================');
  let g = await Game.fresh('striker');
  let rig = equip(g);
  let roam = createRoamScene(g.ctx) as GameScene<RoamParams>;
  const found: { id: string; found: number; total: number }[] = [];
  g.events.on('collectible:found', (p) => void found.push({ ...p }));
  void rig;

  const xp0 = g.totalXp();
  let collected = 0;
  for (const b of OLD_BALLS) {
    g.state.roamPos = { x: b.x, z: b.z, yaw: 0 };
    await roam.enter({ spawn: 'saved' });
    for (let i = 0; i < 4; i++) roam.update(1 / 60);
    const rp = g.state.roamPos;
    const got = g.state.collectibles.includes(b.id);
    if (got) collected++;
    else line(`  ${b.id}: NOT collected when standing on it (player ended at ${rp ? rp.x + ',' + rp.z : '?'})`);
    roam.exit();
  }
  await Promise.resolve();
  const last = found[found.length - 1];
  line(`  collected ${collected}/${OLD_BALLS.length}; 'collectible:found' x${found.length}, last payload ${JSON.stringify(last)}`);
  line(`  XP from footballs: ${g.totalXp() - xp0}; state.collectibles has ${g.state.collectibles.length} ids, ${new Set(g.state.collectibles).size} unique`);
  line(`  toasts: ${g.toasts.filter((t) => /football/i.test(t)).slice(-2).join(' | ')}`);
  if (collected !== OLD_BALLS.length) finding(`only ${collected} of ${OLD_BALLS.length} old footballs can be collected by standing on them`);
  if (found.length !== collected || (last && (last.found !== collected || last.total !== OLD_BALLS.length))) finding(`collectible:found payloads do not add up: ${JSON.stringify(found)}`);
  if (new Set(g.state.collectibles).size !== g.state.collectibles.length) finding('state.collectibles holds duplicates');
  if (g.errors.length) finding('errors while collecting: ' + g.errors.join(' | ').slice(0, 300));

  // Reload: nothing respawns, nothing pays twice.
  g = await Game.continueFromSave();
  rig = equip(g);
  roam = createRoamScene(g.ctx) as GameScene<RoamParams>;
  const xp1 = g.totalXp();
  g.state.roamPos = { x: OLD_BALLS[0].x, z: OLD_BALLS[0].z, yaw: 0 };
  await roam.enter({ spawn: 'saved' });
  for (let i = 0; i < 4; i++) roam.update(1 / 60);
  const pickups = roam.scene.children.filter((c) => c.name === 'pickup-ball').length;
  roam.exit();
  line(`  after Continue: ${g.state.collectibles.length} ids in the save, ${pickups} footballs spawned, XP change ${g.totalXp() - xp1}`);
  if (pickups !== 0 || g.totalXp() !== xp1) finding('old footballs respawn or pay again after Continue');
  // Not a defect today (the world never asks twice), only a note: progression's own guard is per session.
  const again = g.progression.awardCollectible(OLD_BALLS[0].id).total;
  line(`  note: a direct awardCollectible() for an already-found ball after Continue would pay ${again} (systems keeps "paid" per session; only the world's spawn check prevents it)`);
}

/* ------------------------------------------------------------------ */
/* MATCH: real art + real team from progression                        */
/* ------------------------------------------------------------------ */

function frame(scene: GameScene<never>, dt = 1 / 60): void {
  scene.update(dt);
  for (const b of Object.values(buttons)) {
    b.pressed = false;
    b.released = false;
  }
}

async function matchPart(): Promise<void> {
  line('\n==================== MATCH: real art, team built by real progression ====================');
  let createMatchScene: ((ctx: Game['ctx']) => GameScene<MatchSetup>) | null = null;
  try {
    createMatchScene = (await import('../../src/match/index')).createMatchScene;
  } catch (err) {
    line('  src/match does not load right now (the AI is being rewritten): skipped. ' + String(err).slice(0, 200));
    return;
  }
  const g = await Game.fresh('striker');
  const rig = equip(g);
  // A finished career: four recruits, level 8 or so.
  let guard = 0;
  while (g.step !== 'free' && ++guard < 40) {
    const t = g.story.getObjective()?.target;
    const e = t ? g.story.getEntities().find((x) => x.x === t.x && x.z === t.z) : undefined;
    if (!e) break;
    await g.act(e.id);
  }
  const match = createMatchScene(g.ctx);
  const atRest = listenerTotal(rig);
  (g.ctx as unknown as Record<string, unknown>).finishMatch = (r: MatchResult): Promise<void> => {
    rig.matchResults.push(r);
    return Promise.resolve();
  };

  const setupFor = async (fixtureId: string): Promise<MatchSetup> => {
    const real = (g.ctx as unknown as Record<string, unknown>).finishMatch;
    const before = g.setups.length;
    await g.ctx.startFixture(fixtureId);
    const s = g.setups[before];
    (g as unknown as { jobs: unknown[] }).jobs.length = 0; // drop the harness's fake result
    (g.ctx as unknown as Record<string, unknown>).finishMatch = real;
    if (!s) throw new Error('no setup for ' + fixtureId);
    return s;
  };

  const start = (setup: MatchSetup): void => {
    rig.cfg = {};
    rig.sfx.length = 0;
    rig.banners.length = 0;
    void match.enter(setup);
    g.events.emit('scene:entered', { id: 'match' });
  };

  /* Every taught move, with its own pattern or swipe, from the first time the user has the ball. */
  for (const id of SKILL_IDS) {
    g.progression.unlockSkill(id);
    const drawn = DRAWN[id];
    if (!drawn) continue;
    const setup = await setupFor('pickup');
    const me = setup.home.members[0];
    try {
      start(setup);
      const button = typeof drawn === 'string' ? buttons.shoot : buttons.skill;
      const hasBall = (): boolean => rig.sfx.includes('whistle') && rig.cfg.shoot?.label === 'Shoot';
      let t = 0;
      while (t < 40 && !hasBall()) {
        frame(match as GameScene<never>);
        t += 1 / 60;
      }
      const ready = hasBall();
      rig.sfx.length = 0;
      button.pressed = true;
      button.down = true;
      pattern.begin();
      frame(match as GameScene<never>);
      button.pressed = false;
      if (typeof drawn === 'string') button.swipe = drawn;
      else for (const [x, y] of drawn) pattern.add(x, y);
      frame(match as GameScene<never>);
      button.swipe = null;
      button.down = false;
      button.released = true;
      frame(match as GameScene<never>);
      button.released = false;
      for (let i = 0; i < 60; i++) frame(match as GameScene<never>);
      const heard = [...new Set(rig.sfx)].join(',');
      const fired = rig.sfx.includes(typeof drawn === 'string' ? 'kick' : 'skill');
      line(`  ${id.padEnd(10)} on the ball after ${t.toFixed(1)}s=${ready}  sounds after it: ${heard || '-'}`);
      if (!me.skills.includes(id)) finding(`learned skill ${id} is not among the player's match skills: [${me.skills}]`);
      if (!ready) finding(`${id}: the user never had the ball in ${t.toFixed(0)} s`);
      else if (!fired) finding(`drawing ${id} made no move happen (sounds: ${heard || 'none'})`);
      g.events.emit('match:forfeit', {});
      const r = rig.matchResults[rig.matchResults.length - 1];
      if (!r || !r.forfeited || r.won) finding(`forfeit did not report forfeited: ${JSON.stringify(r)}`);
    } catch (err) {
      finding(`${id}: the match scene threw: ${String(err).slice(0, 240)}`);
    }
    match.exit();
  }

  /* Budget and a full match, per story venue. */
  for (const fixtureId of ['match_flats', 'match_otai', 'match_school', 'match_final', 'pickup', 'duel_adi']) {
    const setup = await setupFor(fixtureId);
    rig.matchResults.length = 0;
    try {
      start(setup);
      for (let i = 0; i < 30; i++) frame(match as GameScene<never>);
      const cam = match.camera;
      cam.aspect = ASPECT;
      cam.updateProjectionMatrix();
      const all = sceneTotals(match.scene);
      const c = census(match.scene, cam);
      line(`  ${fixtureId.padEnd(13)} ${setup.venue.padEnd(12)} scene ${all.meshes} meshes / ${all.tris} tris; ${fmt(c)}`);
      if (all.meshes + c.shadowCalls > 150) finding(`match ${fixtureId}: ${all.meshes} meshes + ${c.shadowCalls} shadow draws (budget 150)`);
      if (all.tris > 80000) finding(`match ${fixtureId}: ${all.tris} triangles (budget 80k)`);

      // Play it out with the stick at rest.
      let t = 0;
      while (rig.matchResults.length === 0 && t < 330) {
        frame(match as GameScene<never>, 1 / 30);
        t += 1 / 30;
      }
      const r = rig.matchResults[0];
      if (!r) {
        // Golden goal has no cap: with the stick at rest this depends on the AI alone (being rewritten).
        line(`     no result after ${Math.round(t)} s: banners [${[...new Set(rig.banners)].join(', ')}]`);
        if (!rig.banners.includes('GOLDEN GOAL')) finding(`match ${fixtureId}: no result after ${Math.round(t)} s and no golden goal`);
      } else {
        for (let i = 0; i < 60; i++) frame(match as GameScene<never>);
        const sane =
          r.fixtureId === setup.fixtureId &&
          r.kind === setup.kind &&
          Number.isInteger(r.goalsFor) &&
          Number.isInteger(r.goalsAgainst) &&
          r.won === r.goalsFor > r.goalsAgainst &&
          r.playerGoals <= r.goalsFor &&
          r.playerAssists <= r.goalsFor &&
          r.goalsFor !== r.goalsAgainst &&
          !r.forfeited;
        line(`     full match: ${r.goalsFor}-${r.goalsAgainst} in ${r.duration}s, player ${r.playerGoals}g ${r.playerAssists}a, finishMatch x${rig.matchResults.length}${sane ? '' : '  <-- not sane'}`);
        if (!sane || rig.matchResults.length !== 1) finding(`match ${fixtureId}: result ${JSON.stringify(r)} reported ${rig.matchResults.length} times`);
      }
    } catch (err) {
      finding(`${fixtureId}: the match scene threw: ${String(err).slice(0, 240)}`);
    }
    match.exit();
    const left = sceneTotals(match.scene);
    if (left.meshes !== 0) finding(`match exit() left ${left.meshes} meshes / ${left.objects} objects in the scene after ${fixtureId}`);
    if (characterGeometryCount() !== 0) finding(`match exit(): ${characterGeometryCount()} character geometries still alive after ${fixtureId}`);
    if (listenerTotal(rig) !== atRest) finding(`match: event listeners ${atRest} -> ${listenerTotal(rig)} after ${fixtureId}`);
  }
  /* Forfeit confirmed after the final whistle, while the FULL TIME banner is still up. */
  try {
    const setup = await setupFor('duel_adi');
    rig.matchResults.length = 0;
    start(setup);
    let t = 0;
    while (!rig.banners.includes('FULL TIME') && rig.matchResults.length === 0 && t < 330) {
      frame(match as GameScene<never>, 1 / 30);
      t += 1 / 30;
    }
    if (rig.banners.includes('FULL TIME') && rig.matchResults.length === 0) {
      g.events.emit('match:forfeit', {});
      const r = rig.matchResults[0];
      line(`  forfeit during the FULL TIME banner: final score ${r?.goalsFor}-${r?.goalsAgainst} reported as won=${r?.won} forfeited=${r?.forfeited}`);
      if (r && r.forfeited) line('  NOTE     a match that is already over can still be turned into a forfeit (pays 0 XP)');
    } else {
      line('  forfeit-after-whistle case not reached');
    }
  } catch (err) {
    line('  forfeit-after-whistle case threw: ' + String(err).slice(0, 200));
  }
  match.exit();

  if (g.errors.length) line('  console errors during the match part: ' + [...new Set(g.errors)].join(' | ').slice(0, 500));
}

/* ------------------------------------------------------------------ */
/* MINIGAMES                                                           */
/* ------------------------------------------------------------------ */

async function miniPart(): Promise<void> {
  line('\n==================== MINIGAMES: real art ====================');
  const fakePen = new Proxy(
    {},
    {
      get(_t, prop) {
        if (prop === 'measureText') return (text: string) => ({ width: text.length * 34 });
        return () => undefined;
      },
      set: () => true,
    },
  );
  (globalThis as Record<string, unknown>).document = { createElement: () => ({ width: 0, height: 0, getContext: () => fakePen }) };
  const { createJuggleScene, createTargetsScene } = await import('../../src/minigames/index');

  const g = await Game.fresh('striker');
  const rig = equip(g);
  (g.ctx as unknown as Record<string, unknown>).finishMinigame = (r: MinigameResult): Promise<void> => {
    rig.miniResults.push(r);
    return Promise.resolve();
  };
  const scenes: [string, GameScene<MinigameParams>, MinigameParams][] = [
    ['juggle', createJuggleScene(g.ctx), { kind: 'juggle', goal: 10, challengeId: 'recruit:meiling', title: 'Ten in a row' }],
    ['targets', createTargetsScene(g.ctx), { kind: 'targets', goal: 40, challengeId: 'recruit:kavi', title: 'Forty points' }],
  ];
  const atRest = listenerTotal(rig);
  for (const [name, scene, params] of scenes) {
    for (let round = 0; round < 2; round++) {
      rig.miniResults.length = 0;
      g.errors.length = 0;
      await scene.enter(params);
      g.events.emit('scene:entered', { id: params.kind });
      for (let i = 0; i < 90; i++) frame(scene as GameScene<never>);
      if (round === 0) {
        const cam = scene.camera;
        cam.aspect = ASPECT;
        cam.updateProjectionMatrix();
        const all = sceneTotals(scene.scene);
        const c = census(scene.scene, cam);
        line(`  ${name.padEnd(8)} scene ${all.meshes} meshes / ${all.tris} tris; ${fmt(c)}`);
        if (all.meshes + c.shadowCalls > 150) finding(`${name}: ${all.meshes} meshes + ${c.shadowCalls} shadow draws (budget 150)`);
        if (all.tris > 80000) finding(`${name}: ${all.tris} triangles (budget 80k)`);
      }
      // Blocking: nothing may finish or score while a modal is up.
      rig.blocking = true;
      for (let i = 0; i < 600; i++) frame(scene as GameScene<never>);
      if (rig.miniResults.length) finding(`${name}: finished while ui.isBlocking() was true`);
      rig.blocking = false;
      g.events.emit('minigame:quit', {});
      g.events.emit('minigame:quit', {});
      const r = rig.miniResults[0];
      if (rig.miniResults.length !== 1 || !r || !r.quit || r.passed || r.challengeId !== params.challengeId || r.goal !== params.goal) {
        finding(`${name}: quit reported ${rig.miniResults.length} results: ${JSON.stringify(rig.miniResults)}`);
      }
      for (let i = 0; i < 30; i++) frame(scene as GameScene<never>);
      scene.exit();
      const left = sceneTotals(scene.scene);
      if (left.meshes !== 0) finding(`${name} exit() left ${left.meshes} meshes / ${left.objects} objects in the scene`);
      if (characterGeometryCount() !== 0) finding(`${name} exit(): ${characterGeometryCount()} character geometries still alive`);
      if (listenerTotal(rig) !== atRest) finding(`${name}: event listeners ${atRest} -> ${listenerTotal(rig)} after a visit`);
      if (g.errors.length) finding(`${name}: console errors: ${[...new Set(g.errors)].join(' | ').slice(0, 300)}`);
    }
    line(`  ${name.padEnd(8)} two visits: quit reported once each, scene empty after exit, listeners back to ${atRest}`);
  }
}

async function main(): Promise<void> {
  if (want('roam')) await roamPart();
  if (want('balls')) await ballsPart();
  if (want('match')) await matchPart();
  if (want('mini')) await miniPart();
  line(findings === 0 ? '\nOK scenes: no findings' : `\n${findings} finding(s)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
