/**
 * The one-on-one game and the street rules, in numbers: the flick up and the keepy-up, the ball over
 * the head, volleys, shut legs against the nutmeg, the burst out of the stance, the fake shot, what
 * counts as beating somebody, and whole matches of Panna Rules and Last Man Standing.
 *   npx tsx scripts/match/oneonone.ts
 */
import type { ButtonConfig, ButtonId, ButtonState, ControlMode, GameContext, MatchRules, SkillId, SwipeDir } from '../../src/core/contracts';
import { attrs } from '../../src/data/cast';
import { FIXTURES } from '../../src/data/fixtures';
import { createPatternReader } from '../../src/core/gesture';
import { createAi, setAiSeed } from '../../src/match/ai';
import { createMatchControls } from '../../src/match/controls';
import { TUNE, createMatchSim, pitchFor, type MatchSim, type SimEvent, type SimPlayer } from '../../src/match/sim';

let failed = 0;
function check(name: string, ok: boolean, info = ''): void {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${info ? `  ${info}` : ''}`);
}
const pct = (a: number, b: number): string => `${((100 * a) / Math.max(1, b)).toFixed(0)}%`;
const DT = 1 / 60;

const KNOWN: SkillId[] = ['stepover', 'nutmeg', 'roulette', 'rainbow'];
const member = (id: string, me: boolean) => ({ id, name: id, position: 'striker' as const, attributes: attrs(50, 50, 50, 50, 50, 50), isPlayer: me, skills: me ? KNOWN.slice() : [] });

function match(size: number, seed: number, rules: MatchRules = 'goals', targetGoals = 99): MatchSim {
  const team = (c: string, me: boolean) => Array.from({ length: size }, (_, i) => member(`${c}${i}`, me && i === 0));
  const sim = createMatchSim({ pitch: pitchFor('kampungCourt', 3), teamSize: size, targetGoals, rules, timeLimit: 9999, home: { name: 'A', members: team('a', true) }, away: { name: 'B', members: team('b', false) }, seed });
  sim.setHuman(0);
  sim.start();
  toPlay(sim);
  sim.clearEvents();
  return sim;
}

function toPlay(sim: MatchSim): void {
  for (let i = 0; i < 400 && sim.world.phase !== 'play'; i++) sim.step();
}

/** Nobody has the ball, nobody is busy. */
function loose(sim: MatchSim): void {
  const w = sim.world;
  for (const p of w.players) {
    p.hasBall = false;
    p.noTouch = p.lock = p.stun = 0;
  }
  w.ball.owner = -1;
  w.ball.ownerId = null;
}

function stand(p: SimPlayer, x: number, z: number, vx = 0, vz = 0, face: number | null = null): void {
  p.x = x;
  p.z = z;
  p.vx = vx;
  p.vz = vz;
  if (face !== null) p.facing = face;
  else if (vx !== 0 || vz !== 0) p.facing = Math.atan2(vx, vz);
}

function ballTo(sim: MatchSim, p: SimPlayer): void {
  const b = sim.world.ball;
  b.x = p.x + Math.sin(p.facing) * 0.35;
  b.z = p.z + Math.cos(p.facing) * 0.35;
  b.y = 0.14;
  b.vx = b.vy = b.vz = 0;
}

/** The rest of the players in a far corner, out of it. */
function clearOut(sim: MatchSim, keep: number[], x: number): void {
  const { halfLength: hl, halfWidth: hw } = sim.world.pitch;
  sim.world.players.forEach((p, i) => {
    if (keep.includes(i) || p.out) return;
    stand(p, (x > 0 ? -1 : 1) * (hl - 1), hw - 1 - i * 1.1);
    p.stun = 1;
  });
}

function drain(sim: MatchSim, into: SimEvent[]): void {
  for (let i = 0; i < sim.eventCount; i++) into.push({ ...sim.events[i] });
  sim.clearEvents();
}

const EAST = Math.PI / 2;
const WEST = -Math.PI / 2;

/* ------------------------------------------------------------------ */
/* In the simulation                                                    */
/* ------------------------------------------------------------------ */

/** The user at (x, z) facing +X with the ball, settled. */
function onTheBall(sim: MatchSim, x: number, z: number, face = EAST): SimPlayer {
  const me = sim.world.players[0];
  loose(sim);
  stand(me, x, z, 0, 0, face);
  ballTo(sim, me);
  sim.humanIntent.moveX = sim.humanIntent.moveZ = 0;
  sim.humanIntent.sprint = false;
  sim.humanIntent.action = null;
  return me;
}

function keepyUp(): void {
  for (const dribbling of [10, 50, 95]) {
    const sim = match(3, 3);
    const me = sim.world.players[0];
    me.attrs.dribbling = dribbling;
    onTheBall(sim, -4, 0);
    clearOut(sim, [0], -4);
    sim.step();
    sim.humanIntent.action = { type: 'flick' };
    let touches = 0;
    let top = 0;
    let low = 9;
    let time = 0;
    let gap = 0;
    const seen: SimEvent[] = [];
    for (let i = 0; i < 900; i++) {
      for (let k = 1; k < 6; k++) sim.world.players[k].stun = 1;
      sim.humanIntent.moveX = i > 60 ? 0.9 : 0;
      sim.step();
      sim.humanIntent.action = null;
      if (i > 2 && !me.juggling) break;
      time += DT;
      top = Math.max(top, sim.world.ball.y);
      if (i > 30) low = Math.min(low, sim.world.ball.y);
      gap = Math.max(gap, Math.hypot(sim.world.ball.x - me.x, sim.world.ball.z - me.z));
    }
    drain(sim, seen);
    touches = seen.filter((e) => e.type === 'juggle').length;
    for (let i = 0; i < 60; i++) sim.step();
    check(`keepy-up with dribbling ${dribbling}: touches, then it comes down and stays at the feet`, touches >= TUNE.JUGGLE_TOUCHES_MIN && touches <= TUNE.JUGGLE_TOUCHES_MAX && me.hasBall && sim.world.ball.y < 0.2 && top < 2 && gap < 0.8, `${touches} touches in ${time.toFixed(1)} s, ball ${low.toFixed(2)} to ${top.toFixed(2)} m, at most ${gap.toFixed(2)} m away`);
  }
  const sim = match(3, 3);
  const me = onTheBall(sim, -4, 0);
  clearOut(sim, [0], -4);
  sim.step();
  sim.humanIntent.action = { type: 'flick' };
  for (let i = 0; i < 30; i++) sim.step();
  const up = me.juggling;
  sim.humanIntent.sprint = true;
  sim.humanIntent.moveX = 1;
  for (let i = 0; i < 40; i++) sim.step();
  check('sprint lets it down and runs on with it', up && !me.juggling && me.hasBall && me.vx > 4, `${me.vx.toFixed(1)} m/s`);
}

/** Over a defender `gap` metres away. shut: legs shut. run: how the defender moves (m/s toward the ball). */
function overTheHead(gap: number, shut: boolean, n = 60): { done: number; kept: number; counted: number; time: number } {
  const r = { done: 0, kept: 0, counted: 0, time: 0 };
  for (let k = 0; k < n; k++) {
    const sim = match(3, 100 + k);
    const w = sim.world;
    const me = onTheBall(sim, -2, (k % 7) - 3);
    const d = w.players[3];
    stand(d, -2 + gap, me.z, 0, 0, WEST);
    clearOut(sim, [0, 3], -2);
    sim.setBrain(1, { reset() {}, beginFrame() {}, decide: () => ({ moveX: 0, moveZ: 0, sprint: false, action: null, jockey: shut }) });
    sim.step();
    sim.humanIntent.action = { type: 'flick' };
    const seen: SimEvent[] = [];
    for (let i = 0; i < 200; i++) {
      for (const q of [1, 2, 4, 5]) w.players[q].stun = 1;
      if (i > 5) sim.humanIntent.moveX = 1;
      sim.step();
      drain(sim, seen);
      if (seen.some((e) => e.type === 'beat')) {
        r.time += i * DT;
        break;
      }
    }
    if (seen.some((e) => e.type === 'airbeat' && e.other === 3)) r.done++;
    if (me.hasBall && me.x > d.x) r.kept++;
    if (seen.some((e) => e.type === 'beat' && e.value === 2 && e.other === 3)) r.counted++;
  }
  return r;
}

function airBeats(): void {
  for (const shut of [true, false]) {
    for (const gap of [1.2, 1.7, 2.1]) {
      const n = 60;
      const r = overTheHead(gap, shut, n);
      check(`over the head of a defender ${gap} m away, legs ${shut ? 'shut' : 'open'}: collected behind them, worth 2`, r.done === n && r.kept >= n * 0.9 && r.counted >= n * 0.9, `done ${r.done}, kept ${r.kept}, counted ${r.counted} of ${n}, ${(r.time / Math.max(1, r.counted)).toFixed(2)} s`);
    }
  }
}

function volleys(): void {
  for (const [name, face, power] of [['volley', EAST, 0.8], ['overhead kick', WEST, 0.8], ['volley, a tap', EAST, 0.38]] as const) {
    for (const dist of [4, 7]) {
      let goals = 0;
      let kinds = 0;
      let back = 0;
      const n = 80;
      for (let k = 0; k < n; k++) {
        const sim = match(3, 300 + k);
        const hl = sim.world.pitch.halfLength;
        const me = onTheBall(sim, hl - dist, 1.5 * Math.sin(k), face);
        clearOut(sim, [0], 5);
        sim.step();
        sim.humanIntent.action = { type: 'flick' };
        const seen: SimEvent[] = [];
        for (let i = 0; i < 30; i++) {
          for (let q = 1; q < 6; q++) sim.world.players[q].stun = 1;
          sim.step();
        }
        sim.humanIntent.action = { type: 'shoot', power, aimZ: 0 };
        for (let i = 0; i < 90; i++) {
          for (let q = 1; q < 6; q++) sim.world.players[q].stun = 1;
          sim.step();
          drain(sim, seen);
          if (sim.world.phase !== 'play') break;
        }
        if (seen.some((e) => e.type === 'goal' && e.team === 0)) goals++;
        if (seen.some((e) => e.type === 'shot' && e.trick === (face === WEST ? 'overhead' : 'volley'))) kinds++;
        if (me.stun === 0) back++;
      }
      check(`${name} from ${dist} m, nobody in the way: mostly in, but no sure thing at range`, kinds === n && goals > n * (dist < 5 ? 0.6 : 0.3), `${pct(goals, n)} in`);
    }
  }
}

/** How often a lunge wins the ball, by what the carrier is doing and when it starts in the rise and fall of the ball. */
function tackles(): void {
  const rate = (wait: number): number => {
    let won = 0;
    let tries = 0;
    for (let k = 0; k < 300; k++) {
      const sim = match(3, 1000 + k);
      const w = sim.world;
      const me = onTheBall(sim, 0, 0);
      const d = w.players[3];
      stand(d, 1.5, 0, 0, 0, WEST);
      clearOut(sim, [0, 3], 0);
      sim.step();
      if (wait >= 0) {
        sim.humanIntent.action = { type: 'flick' };
        // To the second touch, and `wait` ticks on.
        for (let i = 0, touches = 0, left = wait; i < 300 && left > 0; i++) {
          sim.step();
          for (let e = 0; e < sim.eventCount; e++) if (sim.events[e].type === 'juggle') touches++;
          sim.clearEvents();
          if (touches >= 2) left--;
          stand(d, 1.5, 0, 0, 0, WEST);
        }
        if (!me.juggling) continue;
      }
      let go = true;
      sim.setBrain(1, { reset() {}, beginFrame() {}, decide: (_w, p) => ({ moveX: -1, moveZ: 0, sprint: false, action: p.id === d.id && go ? { type: 'tackle' } : null }) });
      const seen: SimEvent[] = [];
      for (let i = 0; i < 30; i++) {
        sim.step();
        go = false;
        drain(sim, seen);
      }
      tries++;
      if (seen.some((e) => e.type === 'tackleWon')) won++;
    }
    return won / Math.max(1, tries);
  };
  const s = rate(-1);
  const turn = [1, 6, 11, 16, 21, 26, 31].map(rate);
  const worst = Math.min(...turn);
  const best = Math.max(...turn);
  check('a tackle misses a ball in the air and wins it on its way down', worst < s - 0.15 && best > s, `standing ${pct(s, 1)}; by moment ${turn.map((v) => pct(v, 1)).join(' ')}`);
}

/** What the run past a defender counts as. */
function beats(): void {
  const run = (z: number, trick: 'none' | 'lanechange'): SimEvent[] => {
    const sim = match(3, 9);
    const w = sim.world;
    const me = onTheBall(sim, -4, 0);
    stand(w.players[3], 0, z, 0, 0, WEST);
    clearOut(sim, [0, 3], -4);
    const seen: SimEvent[] = [];
    for (let i = 0; i < 200; i++) {
      for (const q of [1, 2, 4, 5]) w.players[q].stun = 1;
      stand(w.players[3], 0, z, 0, 0, WEST);
      sim.humanIntent.moveX = 1;
      sim.humanIntent.sprint = true;
      if (trick !== 'none' && me.x > -1.6 && !seen.some((e) => e.type === 'skill')) sim.humanIntent.action = { type: 'skill', id: trick, side: 1 };
      sim.step();
      drain(sim, seen);
    }
    return seen.filter((e) => e.type === 'beat' && e.other === 3);
  };
  const near = run(0.9, 'none');
  check('running past somebody with the ball is one beat, worth 1', near.length === 1 && near[0].value === 1 && near[0].skill === null, `${near.length}`);
  const trick = run(0.5, 'lanechange');
  check('...and after a trick the trick gets the credit', trick.length === 1 && trick[0].skill === 'lanechange', trick.map((e) => `${e.value} ${e.skill}`).join(', '));
  check('somebody far away on the side is not beaten', run(4, 'none').length === 0);
}

/* ------------------------------------------------------------------ */
/* Through the real controls                                            */
/* ------------------------------------------------------------------ */

interface Pad {
  sim: MatchSim;
  me: SimPlayer;
  cfg: ButtonConfig;
  note: string;
  seen: SimEvent[];
  move(x: number, y: number): void;
  press(id: ButtonId, down: boolean, swipe?: SwipeDir): void;
  frame(times?: number): void;
}

function pad(size: number, mode: ControlMode, seed = 5, rules: MatchRules = 'goals', target = 99): Pad {
  const sim = match(size, seed, rules, target);
  const ids: ButtonId[] = ['pass', 'shoot', 'skill', 'sprint', 'interact'];
  const states = {} as Record<ButtonId, ButtonState>;
  const down = {} as Record<ButtonId, boolean>;
  const swipes = {} as Record<ButtonId, SwipeDir | null>;
  for (const id of ids) {
    states[id] = { down: false, pressed: false, released: false, heldTime: 0, swipe: null };
    swipes[id] = null;
  }
  const pattern = createPatternReader();
  const input = { moveX: 0, moveY: 0, button: (id: ButtonId) => states[id], skillPattern: pattern };
  const p: Pad = {
    sim,
    me: sim.world.players[0],
    cfg: {},
    note: '',
    seen: [],
    move(x, y) {
      input.moveX = x;
      input.moveY = y;
    },
    press(id, on, swipe) {
      if (id === 'skill' && on) pattern.begin();
      down[id] = on;
      swipes[id] = swipe ?? null;
    },
    frame(times = 1) {
      for (let t = 0; t < times; t++) {
        for (const id of ids) {
          const b = states[id];
          const was = b.down;
          b.down = down[id] === true;
          b.pressed = b.down && !was;
          b.released = !b.down && was;
          b.swipe = swipes[id];
          swipes[id] = null;
          if (b.pressed) b.heldTime = 0;
          else if (b.down) b.heldTime += DT;
        }
        controls.update(DT, sim.world.phase === 'play');
        sim.step();
        drain(sim, p.seen);
      }
    },
  };
  const ui = {
    configureButtons(c: ButtonConfig): void {
      if (c.skill?.note !== undefined) p.note = c.skill.note?.text ?? p.note;
      p.cfg = { pass: { ...p.cfg.pass, ...c.pass }, shoot: { ...p.cfg.shoot, ...c.shoot }, skill: { ...p.cfg.skill, ...c.skill }, sprint: { ...p.cfg.sprint, ...c.sprint } };
    },
    setMatchHud(): void {},
  };
  const controls = createMatchControls({ input, ui, state: {} } as unknown as GameContext, sim, mode);
  return p;
}

const still = (jockey: boolean) => ({ reset() {}, beginFrame() {}, decide: () => ({ moveX: 0, moveZ: 0, sprint: false, action: null, jockey }) });

/** The user with the ball, a defender in front. */
function faceOff(shut: boolean, gap = 1.7, x = -2, face = EAST): Pad {
  const p = pad(3, 'player');
  onTheBall(p.sim, x, 0, face);
  stand(p.sim.world.players[3], x + gap, 0, 0, 0, WEST);
  clearOut(p.sim, [0, 3], x);
  p.sim.setBrain(1, still(shut));
  p.move(0.3 * Math.sin(face), 0);
  p.frame(25);
  return p;
}

function buttons(): void {
  const open = faceOff(false);
  const shut = faceOff(true);
  check('open legs: NUTMEG is lit, the flick is not', open.cfg.skill?.label === 'Nutmeg' && open.cfg.sprint?.up?.lit === false, `${open.cfg.skill?.label}, ${open.cfg.sprint?.up?.label}`);
  check('shut legs: no nutmeg, the FLICK tag lights up', shut.cfg.skill?.label === 'Skill move' && shut.cfg.sprint?.up?.lit === true, `${shut.cfg.skill?.label}`);

  // The whole thing with the thumbs: swipe up on SPRINT and keep the thumb there, then push at them.
  shut.press('sprint', true);
  shut.frame(3);
  shut.press('sprint', true, 'up');
  shut.move(0, 0);
  shut.frame(14);
  const label = `${shut.cfg.shoot?.label} / ${shut.cfg.sprint?.label}`;
  const up = shut.me.juggling;
  shut.move(1, 0);
  shut.frame(100);
  check('swipe up on SPRINT, push at them: over the head', up && label === 'Volley / Let down' && shut.seen.some((e) => e.type === 'airbeat') && shut.seen.some((e) => e.type === 'beat' && e.value === 2), label);

  // Straight on: the same one through the legs, which counts too.
  onTheBall(shut.sim, -2, 0);
  stand(shut.sim.world.players[3], -0.2, 0, 0, 0, WEST);
  shut.sim.setBrain(1, still(false));
  shut.seen.length = 0;
  shut.press('sprint', false);
  shut.move(0.4, 0);
  shut.frame(12);
  shut.press('skill', true);
  shut.frame(3);
  shut.press('skill', false);
  shut.frame(60);
  check('a nutmeg on somebody who was beaten a moment ago counts as well', shut.seen.some((e) => e.type === 'beat' && e.value === 3));

  const back = faceOff(false, 4, 6, WEST);
  back.move(0, 0);
  back.press('sprint', true, 'up');
  back.frame(20);
  check('with the back to goal SHOOT says Overhead', back.cfg.shoot?.label === 'Overhead', back.cfg.shoot?.label);

  // Fake shot.
  const fake = faceOff(false, 2, 8);
  fake.move(-0.9, 0);
  fake.frame(2);
  const says = fake.cfg.shoot?.label;
  fake.press('shoot', true);
  fake.frame(4);
  fake.press('shoot', false);
  fake.frame(40);
  check('near goal, pulled back, a tap on SHOOT is a fake and they buy it', says === 'Fake' && fake.seen.some((e) => e.type === 'skill' && e.skill === 'fakeshot') && !fake.seen.some((e) => e.type === 'shot') && fake.seen.some((e) => e.type === 'stun' && e.player === 3) && fake.me.hasBall);
  const real = faceOff(false, 2, 8);
  real.move(-0.9, 0);
  real.frame(2);
  real.press('shoot', true);
  real.frame(24);
  real.press('shoot', false);
  real.frame(4);
  check('...a held one is a shot', real.seen.some((e) => e.type === 'shot') && !real.seen.some((e) => e.type === 'skill'));
  const away = faceOff(false, 2, -6);
  away.move(-0.9, 0);
  away.frame(2);
  check('...and far from goal the button says Shoot', away.cfg.shoot?.label === 'Shoot');

  // Out of the stance.
  const go = (hold: number, lit: boolean): Pad => {
    const p = faceOff(!lit, 1.9);
    p.move(0, 0);
    p.press('skill', true);
    p.frame(hold);
    p.move(lit ? 1 : 0, lit ? 0 : 1);
    p.frame(2);
    p.press('skill', false);
    p.frame(1);
    p.frame(14);
    return p;
  };
  const burst = go(45, false);
  check('letting go of the stance with the joystick pushed is a burst', burst.seen.some((e) => e.type === 'burst') && Math.hypot(burst.me.vx, burst.me.vz) > 5, `${Math.hypot(burst.me.vx, burst.me.vz).toFixed(1)} m/s after 0.25 s`);
  const meg = go(45, true);
  check('...at open legs it goes through them', meg.seen.some((e) => e.type === 'nutmeg') && !meg.seen.some((e) => e.type === 'burst'));
}

function defending(): void {
  const p = pad(3, 'player');
  const w = p.sim.world;
  loose(p.sim);
  const c = w.players[3];
  stand(c, 0, 0, 0, 0, WEST);
  ballTo(p.sim, c);
  stand(p.me, -6, 0.5, 0, 0, EAST);
  clearOut(p.sim, [0, 3], -3);
  p.sim.setBrain(1, still(false));
  p.press('skill', true);
  p.frame(150);
  const d = Math.hypot(w.ball.x - p.me.x, w.ball.z - p.me.z);
  check('PRESSURE runs at the ball, then stands in front with the legs shut', p.me.jockey && d > 0.8 && d < 1.5 && p.me.x < w.ball.x, `${d.toFixed(2)} m from the ball`);
  const v0 = p.me.z;
  p.move(0, -1);
  p.frame(20);
  const slid = p.me.z - v0;
  p.move(0, 0);
  p.frame(30);
  check('...the joystick steers there', slid > 0.4 && p.me.jockey, `${slid.toFixed(2)} m sideways`);
  p.press('shoot', true);
  p.frame(2);
  check('...TACKLE goes off from it', p.seen.some((e) => e.type === 'tackle' && e.player === 0));

  // Against a carrier who stands, and one who walks at them.
  for (const walk of [0, 0.5]) {
    let won = 0;
    const n = 150;
    for (let k = 0; k < n; k++) {
      const q = pad(3, 'player', 700 + k);
      const qw = q.sim.world;
      loose(q.sim);
      stand(qw.players[3], 0, 0, 0, 0, WEST);
      ballTo(q.sim, qw.players[3]);
      stand(q.me, -4, 0.3, 0, 0, EAST);
      clearOut(q.sim, [0, 3], -3);
      q.sim.setBrain(1, { reset() {}, beginFrame() {}, decide: (_w, pl) => ({ moveX: pl.id === 'b0' ? -walk : 0, moveZ: 0, sprint: false, action: null }) });
      q.press('skill', true);
      q.frame(70);
      q.press('shoot', true);
      q.frame(20);
      if (q.seen.some((e) => e.type === 'tackleWon' && e.player === 0)) won++;
    }
    check(`PRESSURE, then TACKLE against a carrier who ${walk ? 'walks at them' : 'stands'}`, won > n * 0.5, `ball won ${pct(won, n)}`);
  }
}

/* ------------------------------------------------------------------ */
/* Rules                                                                */
/* ------------------------------------------------------------------ */

function shootIn(sim: MatchSim, index: number): void {
  const w = sim.world;
  const s = w.attackSign[w.players[index].team];
  loose(sim);
  const p = w.players[index];
  stand(p, s * (w.pitch.halfLength - 1.5), 0, 0, 0, s > 0 ? EAST : WEST);
  ballTo(sim, p);
  clearOut(sim, [index], p.x);
  w.players.forEach((q) => (q.noTouch = q === p ? 0 : 1));
  w.ball.lastTouchTeam = p.team;
  sim.step();
  w.ball.vx = s * 12;
  p.hasBall = false;
  w.ball.owner = -1;
  w.ball.ownerId = null;
  p.noTouch = 1;
  for (let i = 0; i < 60 && w.phase === 'play'; i++) sim.step();
}

function pannaRules(): void {
  const sim = match(2, 4, 'panna', 12);
  const w = sim.world;
  w.bank[0] = 5;
  w.bank[1] = 3;
  sim.clearEvents();
  shootIn(sim, 0);
  const seen: SimEvent[] = [];
  drain(sim, seen);
  const goal = seen.find((e) => e.type === 'goal');
  check('Panna Rules: a goal pays 1 and the bank, and empties the other one', w.score[0] === 6 && w.score[1] === 0 && w.bank[0] === 0 && w.bank[1] === 0 && goal?.value === 6, `${w.score.join(' - ')}`);
  toPlay(sim);
  w.bank[0] = 6;
  shootIn(sim, 0);
  for (let i = 0; i < 400 && w.phase !== 'ended'; i++) sim.step();
  check('...first to 12 points wins', w.phase === 'ended' && w.score[0] === 13 && sim.winner() === 0, `${w.score.join(' - ')}`);
}

function lastMan(): void {
  for (const mode of ['player', 'team'] as ControlMode[]) {
    const p = pad(3, mode, 4, 'lastman', 3);
    const w = p.sim.world;
    const here = (t: number): number => w.players.filter((q) => q.team === t && !q.out).length;
    const log: string[] = [];
    let strange = '';
    for (let g = 0; g < 3; g++) {
      shootIn(p.sim, 0);
      drain(p.sim, p.seen);
      for (let i = 0; i < 500 && w.phase !== 'play' && w.phase !== 'ended'; i++) p.frame();
      p.frame(30);
      log.push(`${here(0)}v${here(1)}`);
      if (w.players[0].out) strange = 'the user is out';
      for (const q of w.players) if (!Number.isFinite(q.x + q.z)) strange = 'NaN';
      if (p.sim.world.players.filter((q) => q.human && !q.out).length !== 1 && w.phase === 'play') strange = 'nobody is driven';
    }
    check(`Last Man Standing (${mode}): a goal costs a teammate, never the user; the third one wins`, log[0] === '2v3' && log[1] === '1v3' && w.phase === 'ended' && p.sim.winner() === 0 && strange === '', `${log.join(', ')}, score ${w.score.join(' - ')} ${strange}`);
  }
}

/** Whole matches, AI against AI, as the fixtures have them. */
function whole(id: string, n: number): void {
  const f = FIXTURES[id];
  let time = 0;
  let onTime = 0;
  let home = 0;
  const sum = { goals: 0, beat: 0, air: 0, panna: 0, flick: 0, paid: 0, points: 0 };
  let strange = '';
  for (let k = 0; k < n; k++) {
    setAiSeed(5000 + k * 17);
    const team = f.opponent.members.map((m, i) => ({ ...m, id: `h${i}`, isPlayer: i === 0 }));
    const sim = createMatchSim({ pitch: pitchFor(f.venue, f.teamSize), teamSize: f.teamSize, targetGoals: f.targetGoals, rules: f.rules, timeLimit: f.timeLimit, home: { name: 'H', members: team }, away: f.opponent, seed: k + 1 });
    sim.setBrain(0, createAi({ team: 0, difficulty: 0.45 }));
    sim.setBrain(1, createAi({ team: 1, difficulty: 0.45 }));
    sim.start();
    const w = sim.world;
    for (let i = 0; i < 60 * 900 && w.phase !== 'ended'; i++) {
      sim.step();
      for (let e = 0; e < sim.eventCount; e++) {
        const ev = sim.events[e];
        if (ev.type === 'beat') sum[ev.value === 3 ? 'panna' : ev.value === 2 ? 'air' : 'beat']++;
        else if (ev.type === 'goal') {
          sum.goals++;
          sum.paid += ev.value - 1;
        } else if (ev.type === 'skill' && ev.skill === 'flickup') sum.flick++;
      }
      sim.clearEvents();
      if (i % 60 === 0) for (const q of w.players) if (!Number.isFinite(q.x + q.z + q.vx) || (!q.out && Math.abs(q.x) > w.pitch.halfLength + 2)) strange = `a player is off the pitch in match ${k}`;
    }
    if (w.phase !== 'ended') strange = `match ${k} never ends`;
    if (w.timeLeft <= 0) onTime++;
    time += sim.stats.playTime;
    sum.points += w.score[0] + w.score[1];
    if (sim.winner() === 0) home++;
  }
  const per = (v: number): string => (v / n).toFixed(1);
  const share = onTime / n;
  check(
    `${f.title}, ${n} whole matches`,
    strange === '' && home > n * 0.3 && home < n * 0.7 && (f.rules === undefined || share < 0.6) && time / n > 45,
    `home won ${pct(home, n)}, ${(time / n).toFixed(0)} s each, ${pct(onTime, n)} on time; per match ${per(sum.goals)} goals, beaten ${per(sum.beat)}, over the head ${per(sum.air)}, pannas ${per(sum.panna)}, flicks ${per(sum.flick)}${f.rules === 'panna' ? `, bank paid ${per(sum.paid)}, points ${per(sum.points)}` : ''} ${strange}`,
  );
}

keepyUp();
airBeats();
volleys();
tackles();
beats();
buttons();
defending();
pannaRules();
lastMan();
whole('pickup_panna', 120);
whole('pickup_lastman', 120);
whole('pickup', 80);
console.log(failed === 0 ? '\nPASS' : `\n${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
