/**
 * Headless smoke test of the whole match scene (src/match/index.ts) with a fake GameContext:
 * stand-in art, UI, audio, engine and input, and a crude bot on the stick and buttons.
 * No browser and no renderer: three.js scene graphs build fine in Node.
 *
 *   npx tsx scripts/match/smoke.ts
 *   npx tsx scripts/match/smoke.ts --only alloc      (or: matches, camera)
 *
 * It checks, for every venue and both control modes:
 *   - enter() builds, a full match plays through the real controls, finishMatch is called exactly once
 *   - a forfeit ends at once with forfeited = true, won = false
 *   - exit() leaves the scene empty
 *   - the venue's draw calls and triangles against the phone budget
 *   - the camera: full court width in view and the ball on screen at 4:3, 16:9, 19.5:9 and 21:9
 *   - the HUD and buttons are told about changes, not every frame
 *   - update() does not allocate per frame (V8 sampling heap profiler)
 */
import inspector from 'node:inspector';
import * as THREE from 'three';
import type {
  ArtApi,
  AudioApi,
  BallRig,
  ButtonId,
  ButtonState,
  CharacterRig,
  ControlMode,
  GameContext,
  GameEvents,
  MatchHud,
  MatchResult,
  MatchSetup,
  TeamMember,
  VenueId,
} from '../../src/core/contracts';
import { createPatternReader } from '../../src/core/gesture';
import { RECRUITS, attrs } from '../../src/data/cast';
import { FIXTURES } from '../../src/data/fixtures';
import { createMatchScene } from '../../src/match/index';
import { TUNE, createMatchSim, pitchFor } from '../../src/match/sim';
import { VIEW, createMatchView } from '../../src/match/view';

const failures: string[] = [];
const fail = (msg: string): void => {
  if (!failures.includes(msg)) failures.push(msg);
};

/* ------------------------------------------------------------------ */
/* Fake context                                                        */
/* ------------------------------------------------------------------ */

interface Fake {
  ctx: GameContext;
  results: MatchResult[];
  hud: Partial<MatchHud>;
  counts: { hud: number; buttons: number; banners: number; sfx: number; oneShots: number; ringCalls: number; stateCalls: number; calls: number; style: number };
  banners: string[];
  ballRoot: THREE.Group;
  rigs: { root: THREE.Group; disposed: boolean }[];
  input: { moveX: number; moveY: number; down: Record<ButtonId, boolean> };
  blocking: { value: boolean };
  engine: { aspect: number };
  emit<K extends keyof GameEvents>(type: K, payload: GameEvents[K]): void;
  beginFrame(dt: number): void;
}

function makeFake(): Fake {
  const results: MatchResult[] = [];
  const hud: Partial<MatchHud> = {};
  const counts = { hud: 0, buttons: 0, banners: 0, sfx: 0, oneShots: 0, ringCalls: 0, stateCalls: 0, calls: 0, style: 0 };
  const banners: string[] = [];
  const rigs: { root: THREE.Group; disposed: boolean }[] = [];
  const blocking = { value: false };
  const engine = { aspect: 16 / 9 };
  let ballRoot = new THREE.Group();

  const boxGeo = new THREE.BoxGeometry(0.5, 1.7, 0.3);
  const boxMat = new THREE.MeshBasicMaterial();

  const art: ArtApi = {
    createCharacter(): CharacterRig {
      const root = new THREE.Group();
      root.add(new THREE.Mesh(boxGeo, boxMat));
      const entry = { root, disposed: false };
      rigs.push(entry);
      return {
        root,
        busy: false,
        setState() {
          counts.stateCalls++;
        },
        playOnce() {
          counts.oneShots++;
        },
        update() {},
        setBall() {},
        setPlanting() {},
        setRing() {
          counts.ringCalls++;
        },
        setLook() {},
        dispose() {
          entry.disposed = true;
        },
      };
    },
    createBall(): BallRig {
      ballRoot = new THREE.Group();
      ballRoot.add(new THREE.Mesh(new THREE.SphereGeometry(0.18, 8, 6), boxMat));
      fake.ballRoot = ballRoot;
      return { root: ballRoot, roll() {}, dispose() {} };
    },
    createMarker() {
      return { root: new THREE.Group(), update() {}, dispose() {} };
    },
    createGoal(width, height, depth) {
      const g = new THREE.Group();
      g.add(new THREE.Mesh(new THREE.BoxGeometry(depth, height, width), boxMat));
      return g;
    },
    createPickup() {
      return { root: new THREE.Group(), update() {}, dispose() {} };
    },
  };

  const audio: AudioApi = {
    unlock() {},
    play() {
      counts.sfx++;
    },
    setAmbience() {},
  };

  const handlers = new Map<string, Set<(p: unknown) => void>>();
  const events = {
    on<K extends keyof GameEvents>(type: K, fn: (payload: GameEvents[K]) => void): () => void {
      let set = handlers.get(type);
      if (!set) {
        set = new Set();
        handlers.set(type, set);
      }
      set.add(fn as (p: unknown) => void);
      return () => set!.delete(fn as (p: unknown) => void);
    },
    emit<K extends keyof GameEvents>(type: K, payload: GameEvents[K]): void {
      for (const fn of [...(handlers.get(type) ?? [])]) fn(payload);
    },
  };

  // The same press / release semantics as src/core/input.ts.
  const ids: ButtonId[] = ['pass', 'shoot', 'skill', 'sprint', 'interact'];
  const states = {} as Record<ButtonId, ButtonState>;
  const pattern = createPatternReader();
  let presses = 0;
  const wasDown = {} as Record<ButtonId, boolean>;
  const input = { moveX: 0, moveY: 0, down: {} as Record<ButtonId, boolean> };
  for (const id of ids) {
    states[id] = { down: false, pressed: false, released: false, heldTime: 0, swipe: null };
    wasDown[id] = false;
    input.down[id] = false;
  }

  const ui = {
    update() {},
    isBlocking: () => blocking.value,
    showHud() {},
    configureButtons() {
      counts.buttons++;
    },
    setPrompt() {},
    setMatchHud(patch: Partial<MatchHud>) {
      counts.hud++;
      Object.assign(hud, patch);
    },
    setMinigameHud() {},
    styleCall(text: string, points: number) {
      counts.calls++;
      if (!text || !(points > 0)) fail(`style call "${text}" for ${points} points`);
      counts.style += points;
    },
    toast() {},
    banner(title: string, sub?: string) {
      counts.banners++;
      banners.push(`${title} | ${sub ?? ''}`);
      return Promise.resolve();
    },
    fade: () => Promise.resolve(),
    openMenu() {},
  };

  const ctx = {
    engine: {
      get aspect() {
        return engine.aspect;
      },
      quality: 'high',
      width: 1600,
      height: 900,
      time: 0,
    },
    input: {
      get moveX() {
        return input.moveX;
      },
      get moveY() {
        return input.moveY;
      },
      lookX: 0,
      button: (id: ButtonId) => states[id],
      skillPattern: pattern,
      setMove() {},
      setButton() {},
      addLook() {},
    },
    events,
    state: { stats: { matches: 0 } },
    art,
    audio,
    ui,
    sceneId: 'match',
    finishMatch(result: MatchResult) {
      results.push(result);
      return Promise.resolve();
    },
  } as unknown as GameContext;

  const fake: Fake = {
    ctx,
    results,
    hud,
    counts,
    banners,
    ballRoot,
    rigs,
    input,
    blocking,
    engine,
    emit: events.emit,
    beginFrame(dt: number) {
      for (const id of ids) {
        const s = states[id];
        const down = input.down[id];
        s.pressed = down && !wasDown[id];
        s.released = !down && wasDown[id];
        if (s.pressed) s.heldTime = 0;
        s.swipe = null;
        // Every third press on Pass or Shoot is a swipe, and every skill press draws the next pattern.
        if (s.pressed) {
          presses++;
          if (presses % 3 === 0) s.swipe = (['up', 'down', 'left', 'right'] as const)[(presses / 3) % 4];
          if (id === 'skill') {
            pattern.begin();
            const a = presses * 1.7;
            pattern.add(Math.sin(a), Math.cos(a));
            pattern.add(0, 0);
            if (presses % 2) pattern.add(-Math.sin(a), -Math.cos(a));
          }
        }
        else if (down) s.heldTime += dt;
        s.down = down;
        wasDown[id] = down;
      }
    },
  };
  return fake;
}

/* ------------------------------------------------------------------ */
/* A setup like main.ts builds                                         */
/* ------------------------------------------------------------------ */

function makeSetup(fixtureId: string, venue: VenueId, controlMode: ControlMode): MatchSetup {
  const fixture = FIXTURES[fixtureId];
  const look = RECRUITS.adi.look;
  const user: TeamMember = {
    id: 'player',
    name: 'Aiman',
    look,
    position: 'striker',
    attributes: attrs(52, 54, 46, 52, 40, 48),
    isPlayer: true,
    skills: ['stepover', 'powershot'],
  };
  const mates: TeamMember[] = ['meiling', 'kavi'].map((id) => {
    const r = RECRUITS[id];
    return { id, name: r.name, look: r.look, position: r.position, attributes: r.attributes, isPlayer: false, skills: r.skills };
  });
  return {
    fixtureId,
    title: fixture.title,
    kind: fixture.kind,
    venue,
    sky: fixture.sky,
    teamSize: fixture.teamSize,
    home: { name: 'Kaki Bola FC', color: 0xe23d28, members: [user, ...mates].slice(0, fixture.teamSize) },
    away: { ...fixture.opponent, members: fixture.opponent.members.slice(0, fixture.teamSize) },
    rules: fixture.rules,
    difficulty: fixture.difficulty,
    targetGoals: fixture.targetGoals,
    timeLimit: fixture.timeLimit,
    controlMode,
  };
}

/* ------------------------------------------------------------------ */
/* A crude bot on the controls                                         */
/* ------------------------------------------------------------------ */

function mulberry(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Plays from what a user can see: the ball's position and the HUD's "who do I control".
 * It runs at the ball, then toward the right-hand goal, passes now and then, charges
 * shots for a random time near goal, and mashes tackle when it has no ball.
 */
function driveBot(fake: Fake, rnd: () => number, hl: number, me: THREE.Object3D | null, ball: THREE.Object3D, hasBall: boolean, frame: number): void {
  const inp = fake.input;
  if (!me) return;
  const bx = ball.position.x - me.position.x;
  const bz = ball.position.z - me.position.z;
  if (hasBall) {
    const gx = hl - me.position.x;
    const gz = -me.position.z * 0.5;
    const len = Math.hypot(gx, gz) || 1;
    inp.moveX = gx / len;
    inp.moveY = -(gz / len);
    const nearGoal = gx < 7.5;
    if (nearGoal && !inp.down.shoot) inp.down.shoot = rnd() < 0.2;
    else if (inp.down.shoot) inp.down.shoot = rnd() < 0.9;
    inp.down.pass = !nearGoal && rnd() < 0.012;
    inp.down.skill = rnd() < 0.01;
    // Presses on SPRINT are swipes now and then: some of them flick the ball up.
    inp.down.sprint = gx > 9 && frame % 50 > 4;
  } else {
    const len = Math.hypot(bx, bz) || 1;
    inp.moveX = bx / len;
    inp.moveY = -(bz / len);
    inp.down.sprint = len > 4;
    inp.down.shoot = len < 1.5 && frame % 12 === 0;
    inp.down.pass = rnd() < 0.01;
    inp.down.skill = false;
  }
}

/* ------------------------------------------------------------------ */
/* 1. Full matches through the scene                                   */
/* ------------------------------------------------------------------ */

function triangles(root: THREE.Object3D): { meshes: number; tris: number } {
  let meshes = 0;
  let tris = 0;
  root.traverse((o) => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    meshes++;
    const g = m.geometry;
    tris += (g.index ? g.index.count : g.attributes.position.count) / 3;
  });
  return { meshes, tris };
}

function playScene(fixtureId: string, venue: VenueId, mode: ControlMode, seed: number, forfeitAt: number | null): string {
  const fake = makeFake();
  const scene = createMatchScene(fake.ctx);
  if (scene.scene.children.length !== 0) fail('scene is not empty before enter()');
  const setup = makeSetup(fixtureId, venue, mode);
  const pitch = pitchFor(venue, setup.teamSize);
  void scene.enter(setup);
  fake.emit('scene:entered', { id: 'match' });

  // What the scene built, before anything is torn down.
  const venueGroup = scene.scene.children.find((c) => c.name.startsWith('venue:'));
  const venueStats = venueGroup ? triangles(venueGroup) : { meshes: 0, tris: 0 };
  const own = triangles(scene.scene);
  if (!venueGroup) fail(`${venue}: no venue group in the scene`);
  if (venueStats.meshes > 40) fail(`${venue}: ${venueStats.meshes} venue draw calls (budget: the whole scene under 150)`);
  if (venueStats.tris > 30000) fail(`${venue}: ${venueStats.tris} venue triangles`);

  const rnd = mulberry(seed);
  const dt = 1 / 60;
  const maxFrames = Math.ceil((setup.timeLimit + 400) * 60);
  const proj = new THREE.Vector3();
  let frame = 0;
  let offScreen = 0;
  let playFrames = 0;
  let hudDuringPlay = 0;
  let buttonsDuringPlay = 0;
  let paused = 0;

  for (; frame < maxFrames && fake.results.length === 0; frame++) {
    // A pause now and then: the scene must freeze and carry on.
    if (paused > 0) {
      paused--;
      fake.blocking.value = paused > 0;
    } else if (rnd() < 0.0008) {
      paused = 40;
      fake.blocking.value = true;
    }
    if (forfeitAt !== null && frame === forfeitAt) {
      fake.blocking.value = true;
      fake.emit('match:forfeit', {});
    }

    const name = fake.hud.controlledName;
    let me: THREE.Object3D | null = null;
    // The rig under the "you" marker is the controlled one: find it by the marker ring's position.
    const markers = scene.scene.children.find((c) => c.name === 'match:markers');
    const ring = markers?.children[1];
    if (ring?.visible) {
      let best = Infinity;
      for (const r of fake.rigs) {
        const d = Math.hypot(r.root.position.x - ring.position.x, r.root.position.z - ring.position.z);
        if (d < best) {
          best = d;
          me = r.root;
        }
      }
    }
    const hasBall = me ? Math.hypot(fake.ballRoot.position.x - me.position.x, fake.ballRoot.position.z - me.position.z) < 1.5 && fake.ballRoot.position.y < 0.3 : false;
    driveBot(fake, rnd, pitch.halfLength, name ? me : null, fake.ballRoot, hasBall, frame);

    const hudBefore = fake.counts.hud;
    const buttonsBefore = fake.counts.buttons;
    fake.beginFrame(dt);
    scene.update(dt);

    const inPlay = !fake.blocking.value && frame > 400;
    if (inPlay) {
      playFrames++;
      hudDuringPlay += fake.counts.hud - hudBefore;
      buttonsDuringPlay += fake.counts.buttons - buttonsBefore;
      // The ball must be on screen.
      scene.camera.aspect = fake.engine.aspect;
      scene.camera.updateProjectionMatrix();
      scene.camera.updateMatrixWorld();
      proj.copy(fake.ballRoot.position).project(scene.camera);
      if (Math.abs(proj.x) > 1 || Math.abs(proj.y) > 1) offScreen++;
    }
    if (!Number.isFinite(scene.camera.position.x + scene.camera.position.y + scene.camera.position.z)) fail(`${venue}: camera is NaN`);
  }

  const tag = `${fixtureId}/${venue}/${mode}${forfeitAt !== null ? '/forfeit' : ''}`;
  if (fake.results.length !== 1) fail(`${tag}: finishMatch called ${fake.results.length} times`);
  const result = fake.results[0];

  // Keep running a while as main would during the result screen: nothing may call finishMatch again.
  fake.blocking.value = true;
  for (let i = 0; i < 300; i++) {
    fake.beginFrame(dt);
    scene.update(dt);
  }
  fake.emit('match:forfeit', {});
  if (fake.results.length !== 1) fail(`${tag}: finishMatch called again after the match ended (${fake.results.length})`);

  if (result) {
    if (forfeitAt !== null) {
      if (!result.forfeited || result.won) fail(`${tag}: forfeit result is wrong ${JSON.stringify(result)}`);
      if (frame > forfeitAt + 2) fail(`${tag}: forfeit did not end at once (frame ${frame}, asked at ${forfeitAt})`);
    } else {
      if (result.forfeited) fail(`${tag}: result is marked forfeited`);
      if (result.won !== result.goalsFor > result.goalsAgainst) fail(`${tag}: won flag disagrees with the score`);
      if (result.goalsFor === result.goalsAgainst) fail(`${tag}: match finished level`);
      if (result.playerGoals > result.goalsFor) fail(`${tag}: more player goals than team goals`);
    }
    if ((result.rules ?? 'goals') !== (setup.rules ?? 'goals')) fail(`${tag}: wrong rules in the result`);
    if (!result.forfeited && result.style !== fake.counts.style) fail(`${tag}: ${result.style} style points in the result, ${fake.counts.style} called out`);
    if ((result.pannas ?? 0) > (result.beats ?? 0)) fail(`${tag}: more pannas than opponents beaten`);
    const bank = fake.hud.homeBank;
    const left = fake.hud.homeLeft;
    if ((setup.rules === 'panna') !== (typeof bank === 'number') || (setup.rules === 'lastman') !== (typeof left === 'number')) fail(`${tag}: the HUD shows the wrong counters (bank ${bank}, left ${left})`);
    if (setup.rules === 'lastman' && left !== setup.teamSize - result.goalsFor) fail(`${tag}: ${left} players left after ${result.goalsFor} goals`);
    if (result.fixtureId !== fixtureId) fail(`${tag}: wrong fixture id in the result`);
  }
  if (offScreen > 0) fail(`${tag}: the ball was off screen for ${offScreen} frames`);
  const hudRate = hudDuringPlay / Math.max(1, playFrames);
  const buttonRate = buttonsDuringPlay / Math.max(1, playFrames);
  if (hudRate > 0.5) fail(`${tag}: HUD updated ${hudRate.toFixed(2)} times per frame`);
  if (buttonRate > 0.5) fail(`${tag}: buttons configured ${buttonRate.toFixed(2)} times per frame`);

  scene.exit();
  if (scene.scene.children.length !== 0) fail(`${tag}: exit() left ${scene.scene.children.length} objects in the scene`);
  if (fake.rigs.some((r) => !r.disposed)) fail(`${tag}: exit() did not dispose every rig`);
  if (scene.scene.background !== null || scene.scene.fog !== null) fail(`${tag}: exit() left the sky or fog set`);
  // A second exit and a re-enter must be harmless.
  scene.exit();

  const r = result ? `${result.goalsFor}-${result.goalsAgainst} ${result.won ? 'won' : result.forfeited ? 'forfeit' : 'lost'} in ${result.duration}s, user ${result.playerGoals}g ${result.playerAssists}a, style ${result.style}, beaten ${result.beats}` : 'NO RESULT';
  return `${tag.padEnd(44)} ${r.padEnd(66)} venue ${String(venueStats.meshes).padStart(2)} draws / ${String(Math.round(venueStats.tris)).padStart(5)} tris, scene ${own.meshes} draws · hud ${hudRate.toFixed(3)}/frame · buttons ${buttonRate.toFixed(3)}/frame · banners ${fake.counts.banners} · sfx ${fake.counts.sfx}`;
}

/* ------------------------------------------------------------------ */
/* 2. Camera framing at every aspect                                   */
/* ------------------------------------------------------------------ */

function checkCamera(venue: VenueId, teamSize: 1 | 3): string {
  const fake = makeFake();
  const fixture = teamSize === 1 ? 'duel_adi' : 'match_flats';
  const setup = makeSetup(fixture, venue, 'player');
  const pitch = pitchFor(venue, teamSize);
  const sim = createMatchSim({ pitch, teamSize, targetGoals: 5, timeLimit: 240, home: setup.home, away: setup.away, seed: 3 });
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(VIEW.FOV, 16 / 9, 1, 420);
  const view = createMatchView(fake.ctx, scene, camera, setup, sim, { home: 0xe23d28, away: 0x3aa7e0 });
  view.playIntro();
  for (let i = 0; i < 240; i++) view.update(1 / 60, 1, 0, -1);

  const hl = pitch.halfLength;
  const hw = pitch.halfWidth;
  const v = new THREE.Vector3();
  const ndc = (x: number, y: number, z: number): THREE.Vector3 => v.set(x, y, z).project(camera);
  const parts: string[] = [];

  for (const [label, aspect] of [
    ['4:3', 4 / 3],
    ['16:9', 16 / 9],
    ['19.5:9', 19.5 / 9],
    ['21:9', 21 / 9],
  ] as [string, number][]) {
    fake.engine.aspect = aspect;
    camera.aspect = aspect;
    camera.updateProjectionMatrix();
    let worst = 0;
    let seenLength = 1;
    // Ball in every corner, both goalmouths, and the centre; let the camera settle each time.
    const spots: [number, number][] = [
      [0, 0],
      [-hl, -hw],
      [-hl, hw],
      [hl, -hw],
      [hl, hw],
      [-hl, 0],
      [hl, 0],
    ];
    for (const [bx, bz] of spots) {
      sim.world.ball.x = bx * 0.995;
      sim.world.ball.z = bz * 0.98;
      sim.world.ball.vx = 0;
      sim.world.ball.vz = 0;
      for (let i = 0; i < 240; i++) view.update(1 / 60, 1, 0, -1);
      camera.updateMatrixWorld();
      // The ball itself.
      const b = ndc(bx * 0.995, 0.18, bz * 0.98);
      worst = Math.max(worst, Math.abs(b.x), Math.abs(b.y));
      // Full court width: both touchlines, across the whole visible length, inside the frame.
      for (let k = -1; k <= 1; k += 0.25) {
        const x = camera.position.x + k * 4;
        const near = ndc(x, 0, hw).y;
        const far = ndc(x, 0, -hw).y;
        const farTop = ndc(x, 1.0, -hw).y;
        if (near < -1 || near > 1) fail(`${venue} ${teamSize}v${teamSize} ${label}: near touchline off screen (ndc y ${near.toFixed(2)})`);
        if (far < -1 || far > 1 || farTop > 1) fail(`${venue} ${teamSize}v${teamSize} ${label}: far touchline off screen (ndc y ${far.toFixed(2)} / ${farTop.toFixed(2)})`);
      }
      if (bx === 0) {
        // Share of the court's length on screen along the halfway depth.
        const left = ndc(-hl, 0, 0).x;
        const right = ndc(hl, 0, 0).x;
        seenLength = Math.min(1, 2 / Math.max(1e-6, right - left));
      }
    }
    if (worst > 1) fail(`${venue} ${teamSize}v${teamSize} ${label}: the ball left the frame (ndc ${worst.toFixed(2)})`);
    parts.push(`${label} ball≤${worst.toFixed(2)} length ${Math.round(seenLength * 100)}%`);
  }
  const nearY = ndc(camera.position.x, 0, hw).y;
  const farY = ndc(camera.position.x, 0, -hw).y;
  const who = ndc(camera.position.x, 1.7, 0).y - ndc(camera.position.x, 0, 0).y;
  view.dispose();
  if (scene.children.length !== 0) fail(`${venue}: view.dispose() left ${scene.children.length} objects`);
  return `${`${venue} ${teamSize}v${teamSize}`.padEnd(18)} cam (y ${camera.position.y.toFixed(1)}, z ${camera.position.z.toFixed(1)})  touchlines at ndc y ${nearY.toFixed(2)} / ${farY.toFixed(2)}  player height ${Math.round((who / 2) * 100)}% of screen  |  ${parts.join('  |  ')}`;
}

/* ------------------------------------------------------------------ */
/* 3. Per-frame allocation                                             */
/* ------------------------------------------------------------------ */

function checkAllocation(): string {
  const fake = makeFake();
  const scene = createMatchScene(fake.ctx);
  // A long match so it cannot end inside the measurement.
  const setup = { ...makeSetup('match_final', 'rivalTurf', 'team'), targetGoals: 999, timeLimit: 99999 };
  void scene.enter(setup);
  fake.emit('scene:entered', { id: 'match' });
  const rnd = mulberry(11);
  const dt = 1 / 60;
  const run = (frames: number): void => {
    for (let i = 0; i < frames; i++) {
      fake.input.moveX = Math.sin(i * 0.013);
      fake.input.moveY = Math.cos(i * 0.017);
      fake.input.down.sprint = i % 200 < 80;
      fake.input.down.shoot = i % 97 < 20;
      fake.input.down.pass = i % 131 === 0;
      fake.input.down.skill = rnd() < 0.01;
      fake.beginFrame(dt);
      scene.update(dt);
    }
  };
  run(20000); // warm up: let the JIT settle

  // V8's sampling heap profiler, counting garbage too: it names the functions that allocate.
  const session = new inspector.Session();
  session.connect();
  session.post('HeapProfiler.startSampling', {
    samplingInterval: 256,
    includeObjectsCollectedByMajorGC: true,
    includeObjectsCollectedByMinorGC: true,
  });
  const frames = 30000;
  run(frames);
  let report = 'no profile';
  session.post('HeapProfiler.stopSampling', (_err, res) => {
    const bySite = new Map<string, number>();
    // Where the bytes were allocated, by the nearest project file on the stack.
    let sceneOwn = 0; // view.ts, index.ts, controls.ts, venues.ts
    let simSide = 0; // sim.ts, which also gets the brain's garbage when V8 inlines decide() into stepPlay()
    let ai = 0;
    let other = 0;
    type Owner = 'scene' | 'sim' | 'ai' | 'other';
    const walk = (node: inspector.HeapProfiler.SamplingHeapProfileNode, owner: Owner): void => {
      const url = node.callFrame.url.replace(/\\/g, '/');
      let now = owner;
      if (url.includes('/src/match/ai')) now = 'ai';
      else if (url.includes('/src/match/sim')) now = 'sim';
      else if (url.includes('/src/match/')) now = 'scene';
      else if (url.includes('/scripts/')) now = 'other'; // this file's fake input and engine getters
      if (node.selfSize > 0) {
        if (now === 'ai') ai += node.selfSize;
        else if (now === 'sim') simSide += node.selfSize;
        else if (now === 'scene') sceneOwn += node.selfSize;
        else other += node.selfSize;
        const key = `${node.callFrame.functionName || '(anonymous)'} ${url.split('/').slice(-2).join('/')}`;
        bySite.set(key, (bySite.get(key) ?? 0) + node.selfSize);
      }
      for (const child of node.children) walk(child, now);
    };
    walk(res.profile.head, 'other');
    const top = [...bySite.entries()]
      .sort((x, y) => y[1] - x[1])
      .slice(0, 8)
      .map(([k, v]) => `${k} ${(v / frames).toFixed(0)}`)
      .join(' · ');
    const per = (v: number): string => (v / frames).toFixed(1);
    // The scene's own layers create no objects per frame. What is left on the sim side is V8
    // boxing numbers (a float passed to or returned from a call it chose not to inline) plus
    // the brain's garbage; with allocation-free brains sim.step() measures about 4 bytes.
    if (sceneOwn / frames > 80) fail(`allocation: view/controls/index allocate ${per(sceneOwn)} bytes per frame`);
    if (simSide / frames > 1500) fail(`allocation: sim.ts side allocates ${per(simSide)} bytes per frame`);
    report = `view + controls + index ${per(sceneOwn)} B/frame · sim.ts incl. inlined brain ${per(simSide)} B/frame · placeholder ai.ts ${per(ai)} B/frame · harness ${per(other)} B/frame\n     top sites (B/frame): ${top}`;
  });
  session.disconnect();
  scene.exit();
  return report;
}

/* ------------------------------------------------------------------ */

/** `--only matches|camera|alloc` runs one part. */
const onlyAt = process.argv.indexOf('--only');
const only = onlyAt >= 0 ? process.argv[onlyAt + 1] : '';
const venues: VenueId[] = ['kampungCourt', 'rooftopCage', 'schoolField', 'rivalTurf', 'park'];
const fixtureFor: Record<VenueId, string> = {
  kampungCourt: 'match_otai',
  rooftopCage: 'match_flats',
  schoolField: 'match_school',
  rivalTurf: 'match_final',
  park: 'pickup',
};

console.log('Kaki Bola match scene smoke test\n');
if (!only || only === 'matches') {
  console.log('1. Full matches through the scene, bot on the controls');
  let seed = 1;
  for (const venue of venues) {
    for (const mode of ['player', 'team'] as ControlMode[]) {
      console.log('  ' + playScene(fixtureFor[venue], venue, mode, seed++, null));
    }
  }
  console.log('  ' + playScene('duel_adi', 'kampungCourt', 'player', seed++, null));
  console.log('  ' + playScene('duel_yana', 'rooftopCage', 'team', seed++, null));
  for (const mode of ['player', 'team'] as ControlMode[]) {
    console.log('  ' + playScene('pickup_panna', 'kampungCourt', mode, seed++, null));
    console.log('  ' + playScene('pickup_lastman', 'kampungCourt', mode, seed++, null));
  }
  console.log('  ' + playScene('match_final', 'rivalTurf', 'player', seed++, 900));
  console.log('  ' + playScene('match_flats', 'rooftopCage', 'team', seed++, 30));
}
if (!only || only === 'camera') {
  console.log('\n2. Camera framing');
  for (const venue of venues) console.log('  ' + checkCamera(venue, 3));
  console.log('  ' + checkCamera('kampungCourt', 1));
  console.log('  ' + checkCamera('rooftopCage', 1));
}
if (!only || only === 'alloc') {
  console.log('\n3. Allocation in update()');
  console.log('  ' + checkAllocation());
}

console.log('');
if (failures.length) {
  console.log(`${failures.length} CHECK(S) FAILED`);
  for (const f of failures) console.log(`  - ${f}`);
  process.exit(1);
}
console.log(`ALL CHECKS PASSED (step ${TUNE.STEP.toFixed(4)} s)`);
