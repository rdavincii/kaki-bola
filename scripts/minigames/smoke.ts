/**
 * Headless smoke test of the two minigame scenes.
 *   npx tsx --expose-gc scripts/minigames/smoke.ts
 *
 * Runs the real scene code under Node with stand-ins for the other departments
 * (art, ui, audio, progression, input) and a fake canvas. Nothing is rendered.
 * It checks the things a type check cannot: enter/update/exit run without throwing,
 * the result is reported exactly once, quitting and pausing behave, exit leaves the
 * scene empty, the draw-call and triangle budget holds and update() does not leak.
 */
import { Session } from 'node:inspector';
import * as THREE from 'three';
import { TargetsGame } from '../../src/minigames/rules/targets';
import type {
  ButtonId,
  ButtonState,
  GameContext,
  GameEvents,
  GameScene,
  MinigameHud,
  MinigameParams,
  MinigameResult,
} from '../../src/core/contracts';

/* ---------------- fake DOM canvas ---------------- */

let canvases = 0;
const fakePen = new Proxy(
  {},
  {
    get(_t, prop) {
      if (prop === 'measureText') return (text: string) => ({ width: text.length * 34 });
      return () => undefined;
    },
    set() {
      return true;
    },
  },
);
(globalThis as Record<string, unknown>).document = {
  createElement: () => {
    canvases++;
    return { width: 0, height: 0, getContext: () => fakePen };
  },
};

const { createJuggleScene, createTargetsScene } = await import('../../src/minigames/index');

/* ---------------- stand-in departments ---------------- */

let failures = 0;
function check(ok: boolean, what: string): void {
  if (!ok) failures++;
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${what}`);
}

const handlers = new Map<string, ((p: unknown) => void)[]>();
const buttons: Record<ButtonId, ButtonState> = {
  pass: { down: false, pressed: false, released: false, heldTime: 0 },
  shoot: { down: false, pressed: false, released: false, heldTime: 0 },
  skill: { down: false, pressed: false, released: false, heldTime: 0 },
  sprint: { down: false, pressed: false, released: false, heldTime: 0 },
  interact: { down: false, pressed: false, released: false, heldTime: 0 },
};
const input = { moveX: 0, moveY: 0, lookX: 0, button: (id: ButtonId) => buttons[id], setMove() {}, setButton() {}, addLook() {} };

const log = {
  results: [] as MinigameResult[],
  hud: null as MinigameHud | null,
  hudCalls: 0,
  maxCombo: 0,
  banners: [] as string[],
  sfx: new Map<string, number>(),
  buttonLabels: [] as (string | undefined)[],
  rigs: 0,
  rigsDisposed: 0,
  oneShots: new Map<string, number>(),
  states: new Map<string, number>(),
};
let blocking = false;

function fakeCharacter() {
  log.rigs++;
  const root = new THREE.Group();
  // About what a low-poly character costs: a dozen parts.
  for (let i = 0; i < 14; i++) root.add(new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.3, 0.2), new THREE.MeshLambertMaterial()));
  return {
    root,
    busy: false,
    setState: (s: string) => void log.states.set(s, (log.states.get(s) ?? 0) + 1),
    playOnce: (a: string) => void log.oneShots.set(a, (log.oneShots.get(a) ?? 0) + 1),
    update() {},
    setRing() {},
    setLook() {},
    dispose() {
      log.rigsDisposed++;
      root.traverse((o) => {
        const m = o as THREE.Mesh;
        m.geometry?.dispose();
      });
    },
  };
}

function fakeBall() {
  log.rigs++;
  const root = new THREE.Group();
  root.add(new THREE.Mesh(new THREE.IcosahedronGeometry(0.18, 1), new THREE.MeshLambertMaterial()));
  return {
    root,
    roll() {},
    dispose() {
      log.rigsDisposed++;
    },
  };
}

const ctx = {
  engine: { aspect: 16 / 9, quality: 'high', width: 1600, height: 900, time: 0 },
  input,
  events: {
    on(type: string, fn: (p: unknown) => void) {
      const list = handlers.get(type) ?? [];
      list.push(fn);
      handlers.set(type, list);
      return () => undefined;
    },
    emit(type: string, payload: unknown) {
      for (const fn of handlers.get(type) ?? []) fn(payload);
    },
  },
  state: {
    profile: { name: 'Test', skinTone: 0xc68642, hairStyle: 'short', hairColor: 0x111111, kitColor: 0xe23d28, position: 'striker' },
    attributes: { pace: 40, shooting: 40, passing: 40, dribbling: 40, defending: 40, stamina: 40 },
    records: { bestJuggle: 3, bestTargets: 10 },
  },
  art: { createCharacter: fakeCharacter, createBall: fakeBall },
  audio: { play: (id: string) => void log.sfx.set(id, (log.sfx.get(id) ?? 0) + 1), unlock() {}, setAmbience() {} },
  ui: {
    isBlocking: () => blocking,
    configureButtons: (cfg: { shoot?: { label?: string } }) => void log.buttonLabels.push(cfg.shoot?.label),
    setMinigameHud: (hud: MinigameHud) => {
      // Copy without allocating, so this stand-in does not disturb the allocation check.
      if (!log.hud) log.hud = { ...hud };
      else Object.assign(log.hud, hud);
      log.hudCalls++;
      if ((hud.combo ?? 0) > log.maxCombo) log.maxCombo = hud.combo ?? 0;
    },
    banner: (title: string) => {
      log.banners.push(title);
      return Promise.resolve();
    },
  },
  progression: { effectiveAttributes: () => ({ pace: 40, shooting: 40, passing: 40, dribbling: 40, defending: 40, stamina: 40 }) },
  finishMinigame: (r: MinigameResult) => {
    log.results.push(r);
    return Promise.resolve();
  },
} as unknown as GameContext;

const emit = <K extends keyof GameEvents>(type: K, payload: GameEvents[K]): void => ctx.events.emit(type, payload);

/* ---------------- helpers ---------------- */

const DT = 1 / 60;

function budget(scene: THREE.Scene): { calls: number; tris: number } {
  let calls = 0;
  let tris = 0;
  scene.traverse((o) => {
    const m = o as THREE.Mesh;
    if ((o as THREE.Sprite).isSprite) {
      calls++;
      tris += 2;
      return;
    }
    if (!m.isMesh) return;
    calls++;
    const g = m.geometry;
    const n = g.index ? g.index.count : g.attributes.position.count;
    const inst = (o as THREE.InstancedMesh).isInstancedMesh ? (o as THREE.InstancedMesh).count : 1;
    tris += (n / 3) * inst;
  });
  return { calls, tris: Math.round(tris) };
}

function setShoot(down: boolean): void {
  const b = buttons.shoot;
  b.pressed = down && !b.down;
  b.released = !down && b.down;
  b.down = down;
}

function resetLog(): void {
  log.results.length = 0;
  log.banners.length = 0;
  log.sfx.clear();
  log.hudCalls = 0;
  log.maxCombo = 0;
  log.oneShots.clear();
  log.states.clear();
  input.moveX = 0;
  input.moveY = 0;
  setShoot(false);
  setShoot(false);
  blocking = false;
}

/**
 * Bytes allocated per frame while `frame` runs, from V8's sampling heap profiler
 * (objects already collected are counted too). What is left in a clean update() is
 * the engine boxing numbers passed between functions, a few hundred bytes at most:
 * one stray `new Vector3()` or array per frame would show up on top of that.
 */
const session = new Session();
session.connect();
function post<T>(method: string, params?: object): Promise<T> {
  return new Promise((resolve, reject) => {
    (session.post as (m: string, p: object | undefined, cb: (e: Error | null, r: T) => void) => void)(method, params, (e, r) => (e ? reject(e) : resolve(r)));
  });
}
interface SampleNode {
  selfSize: number;
  children: SampleNode[];
}
async function bytesPerFrame(frames: number, frame: (i: number) => void): Promise<number> {
  for (let i = 0; i < 5000; i++) frame(i); // let the JIT settle first
  await post('HeapProfiler.startSampling', { samplingInterval: 128, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true });
  for (let i = 0; i < frames; i++) frame(i);
  const { profile } = await post<{ profile: { head: SampleNode } }>('HeapProfiler.stopSampling');
  let total = 0;
  const walk = (n: SampleNode): void => {
    total += n.selfSize;
    for (const c of n.children) walk(c);
  };
  walk(profile.head);
  return total / frames;
}

function heap(): number {
  const gc = (globalThis as { gc?: () => void }).gc;
  if (gc) {
    gc();
    gc();
  }
  return process.memoryUsage().heapUsed;
}

/* ---------------- juggling ---------------- */

/** Reads the scene like a player would: where the ball mesh is. */
function playJuggle(scene: GameScene<MinigameParams>, frames: number, skill: 'good' | 'none'): number {
  const ballRoot = scene.scene.children.find((c) => c.children.length === 1 && (c.children[0] as THREE.Mesh).isMesh && !(c as THREE.Mesh).isMesh) as THREE.Object3D;
  const playerRoot = scene.scene.children.find((c) => c.children.length === 14) as THREE.Object3D;
  let prevY = ballRoot.position.y;
  let n = 0;
  setShoot(true); // serve
  scene.update(DT);
  setShoot(false);
  for (; n < frames && log.results.length === 0; n++) {
    const y = ballRoot.position.y;
    const falling = y < prevY;
    prevY = y;
    const dx = ballRoot.position.x - playerRoot.position.x;
    input.moveX = skill === 'good' ? Math.max(-1, Math.min(1, dx / 0.2)) : 0;
    const press = skill === 'good' && falling && y < 0.78 && y > 0.5;
    setShoot(press);
    scene.update(DT);
    if (press) {
      setShoot(false);
    }
  }
  return n;
}

console.log('JUGGLE scene');
{
  const scene = createJuggleScene(ctx);
  check(scene.id === 'juggle', 'scene id is juggle');
  check(scene.scene.children.length === 0, 'factory builds nothing (rule 4)');

  resetLog();
  scene.enter({ kind: 'juggle', goal: 8, challengeId: 'test-juggle', title: 'Test Timang' });
  const b = budget(scene.scene);
  console.log(`       draw calls ${b.calls}, triangles ${b.tris} (with a 14-part stand-in character)`);
  check(b.calls < 150 && b.tris < 80000, 'inside the phone budget');
  check(log.hud?.title === 'Test Timang' && log.hud.goal === 8 && log.hud.hint !== null, 'HUD starts with title, goal and a hint');
  check(log.buttonLabels.includes('Kick'), 'shoot button relabelled');

  // Frozen while a modal is open.
  setShoot(true);
  scene.update(DT);
  setShoot(false);
  for (let i = 0; i < 20; i++) scene.update(DT);
  blocking = true;
  const ballRoot = scene.scene.children.find((c) => c.children.length === 1 && (c.children[0] as THREE.Mesh).isMesh && !(c as THREE.Mesh).isMesh) as THREE.Object3D;
  const yBefore = ballRoot.position.y;
  for (let i = 0; i < 30; i++) scene.update(DT);
  check(ballRoot.position.y === yBefore && yBefore > 0.5, 'ball holds still while the UI is blocking');
  blocking = false;

  // Let it drop: nobody kicks.
  for (let i = 0; i < 600 && log.results.length === 0; i++) scene.update(DT);
  check(log.results.length === 1, 'result reported once after the drop');
  const r0 = log.results[0];
  check(r0 && r0.kind === 'juggle' && r0.score === 0 && r0.goal === 8 && r0.passed === false && r0.quit === false && r0.challengeId === 'test-juggle' && r0.best === false, 'failed challenge result is correct');
  for (let i = 0; i < 120; i++) scene.update(DT);
  emit('minigame:quit', {});
  check(log.results.length === 1, 'no second report after the end, even on quit');

  scene.exit();
  check(scene.scene.children.length === 0, 'exit leaves the scene empty');
  check(log.rigs === log.rigsDisposed, 'every rig was disposed');
  check(log.buttonLabels[log.buttonLabels.length - 1] === 'Shoot', 'shoot label restored on exit');

  // A good run: should pass the goal and keep going.
  resetLog();
  scene.enter({ kind: 'juggle', goal: 8, challengeId: 'test-juggle' });
  const frames = playJuggle(scene, 60 * 240, 'good');
  const r1 = log.results[0];
  console.log(`       timed run: ${r1?.score} touches in ${(frames / 60).toFixed(0)} s, HUD calls ${log.hudCalls}, kick one-shots ${log.oneShots.get('kick')}`);
  check(log.results.length === 1 && r1.score >= 8 && r1.passed === true, 'a timed run passes goal 8 and reports passed');
  check(log.banners.includes('GOAL REACHED!'), 'goal banner shown, run continued past the goal');
  check((log.sfx.get('kick') ?? 0) >= r1.score && (log.sfx.get('success') ?? 0) === 1, 'kick and success sounds played');
  check(log.hud?.score === r1.score, 'HUD score matches the result');
  check(log.hudCalls < frames / 4, 'HUD is only pushed when something changed');
  scene.exit();

  // Quit mid-run.
  resetLog();
  scene.enter({ kind: 'juggle' });
  setShoot(true);
  scene.update(DT);
  setShoot(false);
  for (let i = 0; i < 30; i++) scene.update(DT);
  emit('minigame:quit', {});
  const rq = log.results[0];
  check(log.results.length === 1 && rq.quit === true && rq.passed === false && rq.goal === null && rq.challengeId === null, 'quit reports at once with quit = true');
  for (let i = 0; i < 300; i++) scene.update(DT);
  check(log.results.length === 1, 'nothing more is reported after a quit');
  scene.exit();

  // Free play that drops.
  resetLog();
  scene.enter({ kind: 'juggle' });
  setShoot(true);
  scene.update(DT);
  setShoot(false);
  for (let i = 0; i < 600 && log.results.length === 0; i++) scene.update(DT);
  check(log.results.length === 1 && log.results[0].passed === true && log.results[0].goal === null, 'free play always passes');

  // Allocation: many frames of steady play must not grow the heap.
  scene.exit();
  resetLog();
  scene.enter({ kind: 'juggle' });
  // Allocation: the 'ready' state runs the whole per-frame path (player, ball, camera, HUD).
  scene.exit();
  resetLog();
  scene.enter({ kind: 'juggle' });
  for (let i = 0; i < 3000; i++) scene.update(DT);
  const h0 = heap();
  for (let i = 0; i < 60000; i++) {
    input.moveX = Math.sin(i * 0.02);
    scene.update(DT);
  }
  const grown = heap() - h0;
  const rate = await bytesPerFrame(60000, (i) => {
    input.moveX = Math.sin(i * 0.02);
    scene.update(DT);
  });
  console.log(`       update(): ${rate.toFixed(0)} bytes allocated per frame, heap change after 60000 frames ${(grown / 1024).toFixed(0)} KiB`);
  check(rate < 200, 'update() allocates nothing but boxed numbers');
  check(grown < 400 * 1024, 'no leak in update()');
  scene.exit();
  check(scene.scene.children.length === 0, 'exit leaves the scene empty again');
}

/* ---------------- target shooting ---------------- */

console.log('\nTARGETS scene');
{
  const scene = createTargetsScene(ctx);
  check(scene.id === 'targets', 'scene id is targets');
  check(scene.scene.children.length === 0, 'factory builds nothing (rule 4)');

  resetLog();
  scene.enter({ kind: 'targets', goal: 20, challengeId: 'test-targets' });
  for (let i = 0; i < 5; i++) scene.update(DT);
  const b = budget(scene.scene);
  console.log(`       draw calls ${b.calls}, triangles ${b.tris} (with a 14-part stand-in character)`);
  check(b.calls < 150 && b.tris < 80000, 'inside the phone budget');
  check(log.hud?.title === 'Sasar' && log.hud.goal === 20 && log.hud.ballsLeft === 12 && log.hud.hint !== null, 'HUD starts with title, goal, 12 balls and a hint');

  // A tap is not a shot.
  setShoot(true);
  scene.update(DT);
  scene.update(DT);
  setShoot(false);
  scene.update(DT);
  check(log.hud?.ballsLeft === 12 && (log.sfx.get('kick') ?? 0) === 0, 'a quick tap does not waste a ball');

  // A pause mid-charge cancels the charge.
  setShoot(true);
  for (let i = 0; i < 30; i++) scene.update(DT);
  check((log.hud?.charge ?? 0) > 0.3, 'charge shows on the HUD while holding');
  blocking = true;
  scene.update(DT);
  setShoot(false);
  for (let i = 0; i < 10; i++) scene.update(DT);
  blocking = false;
  for (let i = 0; i < 10; i++) scene.update(DT);
  check(log.hud?.ballsLeft === 12 && log.hud.charge === 0, 'pausing mid-charge does not fire the shot');

  // Play the round the way a player would: read the wall, put the reticle on a target,
  // hold until the charge the shot needs, let go.
  const math = new TargetsGame({ shooting: 40, rng: Math.random });
  const props = scene.scene.children.find((c) => c.children.some((k) => (k as THREE.InstancedMesh).isInstancedMesh)) as THREE.Object3D;
  const targetGroups = props.children.filter((c) => (c as THREE.Group).isGroup && c.children.length === 2);
  const reticle = props.children.find((c) => c.renderOrder === 5) as THREE.Object3D;
  check(targetGroups.length === 6 && !!reticle, 'six target slots and a reticle are in the scene');
  let frames = 0;
  let holding = false;
  let need = 0;
  let heldFrames = 0;
  while (log.results.length === 0 && frames < 60 * 300) {
    frames++;
    let tg: THREE.Object3D | null = null;
    for (const g of targetGroups) if (g.visible && g.scale.x > 0.2 && (!tg || g.scale.x > tg.scale.x)) tg = g;
    input.moveX = 0;
    input.moveY = 0;
    if (tg) {
      const dx = tg.position.x - reticle.position.x;
      const dy = tg.position.y - reticle.position.y;
      const d = Math.hypot(dx, dy);
      if (d > 0.02) {
        const m = Math.min(1, d * 2.5);
        input.moveX = (dx / d) * m;
        input.moveY = (dy / d) * m;
      }
      if (!holding && d < 0.06) {
        holding = true;
        heldFrames = 0;
        need = math.chargeFor(reticle.position.x, reticle.position.y, tg.position.y);
      }
    }
    if (holding) {
      heldFrames++;
      const charge = log.hud?.charge ?? 0;
      if (charge >= need - 0.02 || heldFrames > 100) holding = false;
    }
    setShoot(holding);
    scene.update(DT);
  }
  const r = log.results[0];
  console.log(
    `       aimed round: score ${r?.score} in ${(frames / 60).toFixed(0)} s, best combo ${log.maxCombo}, banners [${log.banners.join(', ')}], HUD calls ${log.hudCalls}`,
  );
  check(log.results.length === 1 && r.kind === 'targets' && r.quit === false && r.goal === 20 && r.challengeId === 'test-targets', 'round ends after 12 balls and reports once');
  check(r.score >= 20 && r.passed === true, 'an aimed round beats goal 20 and reports passed');
  check((log.sfx.get('post') ?? 0) >= 5 && log.maxCombo >= 2, 'hits play their sound and build a combo on the HUD');
  check(log.banners.includes('GOAL REACHED!') && (log.sfx.get('success') ?? 0) === 1, 'goal banner shown once, round continued past the goal');
  check(log.hud?.ballsLeft === 0 && log.hud.score === r.score, 'HUD shows 0 balls and the final score');
  check((log.sfx.get('kick') ?? 0) === 12, 'twelve kicks were played');
  check((log.oneShots.get('kick') ?? 0) === 12, 'twelve kick animations were played');
  for (let i = 0; i < 200; i++) scene.update(DT);
  check(log.results.length === 1, 'nothing more is reported afterwards');
  scene.exit();
  check(scene.scene.children.length === 0, 'exit leaves the scene empty');
  check(log.rigs === log.rigsDisposed, 'every rig was disposed');

  // The shot clock ends a round nobody plays.
  resetLog();
  scene.enter({ kind: 'targets' });
  setShoot(true);
  for (let i = 0; i < 40; i++) scene.update(DT);
  setShoot(false);
  let idle = 0;
  while (log.results.length === 0 && idle < 60 * 200) {
    idle++;
    scene.update(DT);
  }
  console.log(`       idle round ended after ${(idle / 60).toFixed(0)} s`);
  check(log.results.length === 1 && log.results[0].passed === true, 'an idle free-play round still ends (shot clock) and passes');
  scene.exit();

  // Quit.
  resetLog();
  scene.enter({ kind: 'targets', goal: 40 });
  for (let i = 0; i < 50; i++) scene.update(DT);
  emit('minigame:quit', {});
  check(log.results.length === 1 && log.results[0].quit === true && log.results[0].passed === false, 'quit reports at once with quit = true');
  scene.exit();

  // Allocation.
  resetLog();
  scene.enter({ kind: 'targets' });
  // Aiming and charging without ever letting go: the first ball has no shot clock,
  // so this runs the per-frame path (targets, reticle, preview dots, HUD) for ever.
  setShoot(true);
  for (let i = 0; i < 3000; i++) scene.update(DT);
  const h0 = heap();
  for (let i = 0; i < 60000; i++) {
    input.moveX = Math.sin(i * 0.01);
    input.moveY = Math.cos(i * 0.013) * 0.4;
    scene.update(DT);
  }
  const grown = heap() - h0;
  const rate = await bytesPerFrame(60000, (i) => {
    input.moveX = Math.sin(i * 0.01);
    input.moveY = Math.cos(i * 0.013) * 0.4;
    scene.update(DT);
  });
  console.log(`       update(): ${rate.toFixed(0)} bytes allocated per frame, heap change after 60000 frames ${(grown / 1024).toFixed(0)} KiB`);
  check(rate < 400, 'update() allocates nothing but boxed numbers');
  check(grown < 400 * 1024, 'no leak in update()');
  check(log.results.length === 0, 'still the same round');
  scene.exit();
  check(scene.scene.children.length === 0, 'exit leaves the scene empty again');
}

console.log(`\ncanvases created: ${canvases}`);
console.log(failures === 0 ? 'ALL CHECKS PASSED' : `${failures} CHECK(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
