/**
 * The wall pass and the street stance, in numbers: does the one-two with the wall come back to the
 * passer and how long does it take, can it ever end in a goal, how soon the stance begins, whether a
 * pattern out of it is as quick as before, how often a tackle wins against it, and when the shield
 * is gone.
 *   npx tsx scripts/match/street.ts
 */
import type { AiBrain, PitchDims, PlayerIntent } from '../../src/match/types';
import type { ButtonConfig, ButtonId, ButtonState, ControlMode, GameContext, MoveId } from '../../src/core/contracts';
import { attrs } from '../../src/data/cast';
import { createPatternReader } from '../../src/core/gesture';
import { createAi, setAiSeed } from '../../src/match/ai';
import { createMatchControls } from '../../src/match/controls';
import { TUNE, createMatchSim, pitchFor, type MatchSim, type SimPlayer } from '../../src/match/sim';

let failed = 0;
function check(name: string, ok: boolean, info = ''): void {
  if (!ok) failed++;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${info ? `  ${info}` : ''}`);
}
const pct = (a: number, b: number): string => `${((100 * a) / Math.max(1, b)).toFixed(0)}%`;

/* ------------------------------------------------------------------ */
/* Setting up                                                           */
/* ------------------------------------------------------------------ */

const member = (id: string, me: boolean) => ({ id, name: id, position: 'striker' as const, attributes: attrs(50, 50, 50, 50, 50, 50), isPlayer: me, skills: me ? (['stepover', 'nutmeg', 'roulette', 'rainbow'] as const).slice() : [] });

function match(pitch: PitchDims, size: number, seed: number): MatchSim {
  const team = (c: string, me: boolean) => Array.from({ length: size }, (_, i) => member(`${c}${i}`, me && i === 0));
  const sim = createMatchSim({ pitch, teamSize: size, targetGoals: 99, timeLimit: 9999, home: { name: 'A', members: team('a', true) }, away: { name: 'B', members: team('b', false) }, seed });
  sim.setHuman(0);
  sim.start();
  for (let i = 0; i < 400 && sim.world.phase !== 'play'; i++) sim.step();
  for (const p of sim.world.players) {
    p.hasBall = false;
    p.noTouch = 0;
  }
  sim.world.ball.owner = -1;
  sim.world.ball.ownerId = null;
  sim.clearEvents();
  return sim;
}

/** Player `p` at (x, z) running at (vx, vz), the ball at their feet. */
function giveHim(sim: MatchSim, p: SimPlayer, x: number, z: number, vx: number, vz: number): void {
  p.x = x;
  p.z = z;
  p.vx = vx;
  p.vz = vz;
  if (vx !== 0 || vz !== 0) p.facing = Math.atan2(vx, vz);
  const b = sim.world.ball;
  b.x = x + Math.sin(p.facing) * 0.35;
  b.z = z + Math.cos(p.facing) * 0.35;
  b.y = 0;
  b.vx = b.vz = b.vy = 0;
}

/** Everybody but the players in `keep` goes as far away from (x, z) as the pitch allows and stays there. */
function clearOut(sim: MatchSim, x: number, z: number, keep: number): void {
  const hl = sim.world.pitch.halfLength;
  const hw = sim.world.pitch.halfWidth;
  sim.world.players.forEach((p, i) => {
    if (i < keep) return;
    p.x = (x > 0 ? -1 : 1) * (hl - 1);
    p.z = (z > 0 ? -1 : 1) * (hw - 1 - i * 0.8);
    p.vx = p.vz = 0;
    p.stun = 1;
  });
}

/* ------------------------------------------------------------------ */
/* Wall pass                                                            */
/* ------------------------------------------------------------------ */

interface WallTally {
  spots: number;
  on: number;
  back: number;
  lost: number;
  goals: number;
  time: number;
  slow: number;
  ahead: number;
  late: string;
}

/** Passes at the walls from a grid of spots. speed: how fast the run is. lean: the run's angle to the wall, 0 = straight at it. */
function wallSeries(pitch: PitchDims, size: number, speed: number, lean: number, collect: boolean): WallTally {
  const t: WallTally = { spots: 0, on: 0, back: 0, lost: 0, goals: 0, time: 0, slow: 0, ahead: 0, late: '' };
  const sim = match(pitch, size, 7);
  const w = sim.world;
  const me = w.players[0];
  const it: PlayerIntent = sim.humanIntent;
  const hl = pitch.halfLength;
  const hw = pitch.halfWidth;
  for (const [nx, nz] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) {
    const long = nz !== 0 ? hl : hw;
    const deep = nz !== 0 ? hw : hl;
    for (let a = 0.6 - long; a <= long - 0.6; a += 0.8) {
      for (const off of [0.6, 1.1, 1.8, 2.6]) {
        for (const way of lean === 0 ? [1] : [1, -1]) {
          // The run leans `lean` away from straight at the wall, along +way.
          const dx = nx * Math.cos(lean) + (nz !== 0 ? 1 : 0) * way * Math.sin(lean);
          const dz = nz * Math.cos(lean) + (nx !== 0 ? 1 : 0) * way * Math.sin(lean);
          const x = nz !== 0 ? a : nx * (deep - off);
          const z = nx !== 0 ? a : nz * (deep - off);
          // The stick points at the wall, as it must; at most 35 degrees off.
          const stick = Math.min(lean, 0.61);
          const sx = nx * Math.cos(stick) + (nz !== 0 ? 1 : 0) * way * Math.sin(stick);
          const sz = nz * Math.cos(stick) + (nx !== 0 ? 1 : 0) * way * Math.sin(stick);
          t.spots++;
          w.phase = 'play';
          w.ball.owner = -1;
          w.ball.ownerId = null;
          for (const p of w.players) {
            p.hasBall = false;
            p.noTouch = p.lock = p.stun = 0;
          }
          giveHim(sim, me, x, z, dx * speed, dz * speed);
          clearOut(sim, x, z, 1);
          it.moveX = sx;
          it.moveZ = sz;
          it.sprint = speed > 4.5;
          it.action = null;
          sim.step();
          if (!sim.wallPassOn(0, sx, sz)) continue;
          t.on++;
          const own = [w.score[0], w.score[1]];
          it.action = { type: 'pass', targetId: null, style: 'wall' };
          const x0 = me.x;
          const z0 = me.z;
          let when = -1;
          for (let i = 1; i <= 240; i++) {
            for (let k = 1; k < w.players.length; k++) w.players[k].stun = 1;
            // Nobody collects it: the ball has to roll out on its own without going near a goal.
            if (!collect) me.noTouch = 1;
            sim.step();
            it.action = null;
            sim.clearEvents();
            if (w.ball.owner === 0 && i > 1) {
              when = i / 60;
              break;
            }
            if (w.phase !== 'play') break;
          }
          if (w.score[0] !== own[0] || w.score[1] !== own[1]) t.goals++;
          if (!collect) continue;
          if (when > 0) {
            t.back++;
            t.time += when;
            t.slow = Math.max(t.slow, when);
            t.ahead += Math.abs(nz !== 0 ? me.x - x0 : me.z - z0);
          } else {
            t.lost++;
            if (t.late === '') t.late = `first miss at (${x.toFixed(1)}, ${z.toFixed(1)}), wall (${nx}, ${nz}), way ${way}`;
          }
        }
      }
    }
  }
  return t;
}

function wallPass(): void {
  const small = pitchFor('kampungCourt', 1);
  const big = pitchFor('kampungCourt', 3);
  let on = 0;
  let back = 0;
  let goals = 0;
  for (const [name, pitch, size] of [['1v1 pitch', small, 1], ['3v3 pitch', big, 3]] as [string, PitchDims, number][]) {
    for (const [run, speed, lean] of [['standing', 0, 0], ['jogging at the wall', 3, 0], ['jogging past it at 35 degrees', 3, 0.6], ['running along it', 4, 1.35], ['sprinting past it', 6, 1]] as [string, number, number][]) {
      const t = wallSeries(pitch, size, speed, lean, true);
      on += t.on;
      back += t.back;
      goals += t.goals;
      check(`wall pass, ${name}, ${run}`, t.back >= t.on * 0.9 && t.on > t.spots * 0.5, `on at ${t.on} of ${t.spots} spots, back to the passer ${pct(t.back, t.on)}, after ${(t.time / Math.max(1, t.back)).toFixed(2)} s (slowest ${t.slow.toFixed(2)}), ${(t.ahead / Math.max(1, t.back)).toFixed(1)} m further on ${t.late}`);
      goals += wallSeries(pitch, size, speed, lean, false).goals;
    }
  }
  check('wall pass comes back at least 9 times in 10', back >= on * 0.9, `${back} of ${on}`);
  check('wall pass never ends in a goal, also when nobody collects it', goals === 0, `${goals} goals`);
}

/** Running along the wall at a real defender, the pass at `gap` metres from them: who gets the ball? */
function wallPastDefender(): void {
  let lostAll = 0;
  let keptAll = 0;
  let all = 0;
  for (const [name, level] of [['a beginner', 0.1], ['a middling one', 0.5], ['a good one', 0.9]] as [string, number][]) {
    const say: string[] = [];
    for (const gap of [2, 3]) {
      let on = 0;
      let kept = 0;
      let round = 0;
      for (let run = 0; run < 100; run++) {
        const sim = match(pitchFor('kampungCourt', 3), 1, run + 1);
        setAiSeed(run + 1);
        sim.setBrain(1, createAi({ team: 1, difficulty: level }));
        setAiSeed(null);
        const w = sim.world;
        const [me, foe] = w.players;
        const z = w.pitch.halfWidth - 1 - (run % 5) * 0.4;
        giveHim(sim, me, -7 + (run % 4) * 0.6, z, 4, 0);
        foe.x = me.x + 6;
        foe.z = z - 0.8 + (run % 3) * 0.6;
        foe.facing = -Math.PI / 2;
        foe.vx = foe.vz = 0;
        const it = sim.humanIntent;
        it.moveX = 1;
        it.moveZ = 0;
        let met = false;
        for (let i = 0; i < 300 && !met; i++) {
          sim.step();
          met = i > 20 && me.hasBall && Math.hypot(foe.x - me.x, foe.z - me.z) < gap;
        }
        // The stick goes to the wall and a little ahead for the pass, then on along the wall.
        it.moveX = 0.57;
        it.moveZ = 0.82;
        if (!met || !sim.wallPassOn(0, it.moveX, it.moveZ)) continue;
        on++;
        it.action = { type: 'pass', targetId: null, style: 'wall' };
        sim.clearEvents();
        for (let i = 0; i < 180; i++) {
          sim.step();
          for (let k = 0; k < sim.eventCount; k++) {
            if (sim.events[k].type !== 'wallPass') continue;
            kept++;
            if (sim.events[k].other >= 0) round++;
          }
          sim.clearEvents();
          if (i === 10) {
            it.moveX = 1;
            it.moveZ = 0;
          }
          if (i > 1 && w.ball.owner >= 0) break;
        }
      }
      all += on;
      keptAll += kept;
      lostAll += on - kept;
      say.push(`played at ${gap} m: back to the passer ${pct(kept, on)}, past the defender ${pct(round, on)} of ${on}`);
    }
    console.log(`     against ${name}, ${say.join('; ')}`);
  }
  check('the passer is favoured to collect it, but defenders do intercept it', keptAll > all * 0.6 && lostAll > all * 0.03, `${pct(keptAll, all)} kept, ${pct(lostAll, all)} lost`);
}

/* ------------------------------------------------------------------ */
/* Through the real controls                                            */
/* ------------------------------------------------------------------ */

interface Pad {
  sim: MatchSim;
  me: SimPlayer;
  cfg: ButtonConfig;
  note: string;
  move(x: number, y: number): void;
  thumb(x: number, y: number): void;
  press(id: ButtonId, down: boolean): void;
  /** One frame of 1/60 s: input, controls, simulation. Returns the types of the events. */
  frame(): string[];
}

/** The match controls with a pretend phone screen around them. */
function pad(size: number, mode: ControlMode, seed = 5): Pad {
  const sim = match(pitchFor('kampungCourt', 3), size, seed);
  const ids: ButtonId[] = ['pass', 'shoot', 'skill', 'sprint', 'interact'];
  const states = {} as Record<ButtonId, ButtonState>;
  const down = {} as Record<ButtonId, boolean>;
  for (const id of ids) states[id] = { down: false, pressed: false, released: false, heldTime: 0, swipe: null };
  const pattern = createPatternReader();
  const input = { moveX: 0, moveY: 0, button: (id: ButtonId) => states[id], skillPattern: pattern };
  const p: Pad = {
    sim,
    me: sim.world.players[0],
    cfg: {},
    note: '',
    move(x, y) {
      input.moveX = x;
      input.moveY = y;
    },
    thumb: (x, y) => pattern.add(x, y),
    press(id, on) {
      if (id === 'skill' && on) pattern.begin();
      down[id] = on;
    },
    frame() {
      for (const id of ids) {
        const b = states[id];
        const was = b.down;
        b.down = down[id] === true;
        b.pressed = b.down && !was;
        b.released = !b.down && was;
        if (b.pressed) b.heldTime = 0;
        else if (b.down) b.heldTime += 1 / 60;
      }
      controls.update(1 / 60, true);
      sim.step();
      const seen: string[] = [];
      for (let k = 0; k < sim.eventCount; k++) seen.push(sim.events[k].type);
      sim.clearEvents();
      return seen;
    },
  };
  const ui = {
    configureButtons(c: ButtonConfig): void {
      if (c.skill?.note !== undefined) p.note = c.skill.note?.text ?? '';
      p.cfg = { pass: { ...p.cfg.pass, ...c.pass }, skill: { ...p.cfg.skill, ...c.skill } };
    },
    setMatchHud(): void {},
  };
  const controls = createMatchControls({ input, ui, state: {} } as unknown as GameContext, sim, mode);
  return p;
}

/** In the middle of the court with the ball, running at 4 m/s toward +X, the others far away. */
function onTheBall(p: Pad, x = -3, z = 0): void {
  p.move(0.8, 0);
  giveHim(p.sim, p.me, x, z, 4, 0);
  clearOut(p.sim, x, z, 1);
  for (let i = 0; i < 12; i++) p.frame();
}

function wallButton(): void {
  for (const mode of ['player', 'team'] as ControlMode[]) {
    const p = pad(3, mode);
    const edge = p.sim.world.pitch.halfWidth;
    onTheBall(p, -2, edge - 1.6);
    const before = `${p.cfg.pass?.label}, ${p.cfg.pass?.lit ? 'lit' : 'dark'}`;
    // Screen down is +Z, where the wall is.
    p.move(0.3, -0.9);
    p.frame();
    const label = `${p.cfg.pass?.label}, ${p.cfg.pass?.lit ? 'lit' : 'dark'}`;
    p.press('pass', true);
    p.frame();
    p.press('pass', false);
    let back = -1;
    for (let i = 0; i < 120 && back < 0; i++) if (p.frame().includes('wallPass')) back = i / 60;
    check(`'${mode}' mode: the Pass button offers the wall and a tap does it`, before === 'Pass, dark' && label === 'Wall, lit' && back > 0 && p.me.hasBall, `${before} -> ${label}, back after ${back.toFixed(2)} s`);
  }
  const p = pad(3, 'player');
  onTheBall(p, -2, p.sim.world.pitch.halfWidth - 2.6);
  const mate = p.sim.world.players[1];
  mate.x = p.me.x + 0.6;
  mate.z = p.me.z + 1.9;
  mate.stun = 1;
  p.move(0.3, -0.9);
  p.frame();
  check('with a teammate in that direction it stays a pass', p.cfg.pass?.label === 'Pass' && p.cfg.pass?.lit === false);
}

/** The thumb paths of the moves, as points on the stick. */
const PATHS: [MoveId, [number, number][]][] = [
  ['lanechange', [[-1, 0]]],
  ['dragback', [[0, -1]]],
  ['feint', [[-1, 0], [0, 0], [1, 0]]],
  ['stepover', [[0, 1]]],
  ['nutmeg', [[0, 1], [0, 0], [0, -1]]],
  ['rainbow', [[0, -1], [0, 0], [0, 1]]],
  ['roulette', [[0, 1], [0.7, 0.7], [1, 0], [0.7, -0.7], [0, -1], [-0.7, -0.7], [-1, 0], [-0.7, 0.7]]],
];

/** Frames from letting go of the stick until the move starts in the simulation (1 = at once), and whether the stance was on. */
function patternDelay(id: MoveId, path: [number, number][], rest: number, slow: number): { frames: number; stance: boolean } {
  const p = pad(1, 'player');
  onTheBall(p);
  const foe = p.sim.world.players[1];
  const face = (): void => {
    if (id !== 'nutmeg') return;
    foe.x = p.me.x + 1.7;
    foe.z = p.me.z;
    foe.facing = -Math.PI / 2;
    foe.vx = foe.vz = 0;
    foe.stun = 1;
  };
  p.press('skill', true);
  p.thumb(0, 0);
  let stance = false;
  for (let i = 0; i < Math.round(rest * 60); i++) {
    face();
    p.frame();
    stance = p.me.stance;
  }
  for (const [x, y] of path) {
    p.thumb(x, y);
    for (let i = 0; i < slow; i++) {
      face();
      p.frame();
      stance = stance || p.me.stance;
    }
  }
  p.press('skill', false);
  for (let i = 1; i < 60; i++) {
    face();
    const seen = p.frame();
    if (seen.includes(id === 'nutmeg' ? 'nutmeg' : 'skill')) return { frames: p.me.activeSkill === id ? i : -2, stance };
  }
  return { frames: -1, stance };
}

function stanceInput(): void {
  const p = pad(1, 'player');
  onTheBall(p);
  const v0 = Math.hypot(p.me.vx, p.me.vz);
  p.press('skill', true);
  p.thumb(0.1, 0.05);
  let on = -1;
  for (let i = 1; i < 60 && on < 0; i++) {
    p.frame();
    if (p.me.stance) on = i / 60;
  }
  check('the stance begins within 0.25 s of pressing the stick', on > 0 && on <= 0.25, `${on.toFixed(3)} s, from ${v0.toFixed(1)} m/s, note "${p.note}"`);
  p.move(0, 1);
  let stop = -1;
  let speed = 0;
  let far = 0;
  for (let i = 1; i <= 90; i++) {
    p.frame();
    const v = Math.hypot(p.me.vx, p.me.vz);
    if (stop < 0 && Math.abs(p.me.vx) < 0.3) stop = i / 60;
    if (i > 45) speed = Math.max(speed, v);
    if (i > 20) far = Math.max(far, Math.hypot(p.sim.world.ball.x - p.me.x, p.sim.world.ball.z - p.me.z));
  }
  check('it rolls the ball slowly where the joystick points', speed > 1.5 && speed < 1.8 && p.me.vz < -1.5 && far < 0.5 && p.me.hasBall, `${speed.toFixed(2)} m/s, run stopped in ${stop.toFixed(2)} s, ball within ${far.toFixed(2)} m`);
  const foe = p.sim.world.players[1];
  const angle = Math.abs(Math.atan2(Math.sin(Math.atan2(foe.x - p.me.x, foe.z - p.me.z) - p.me.facing), Math.cos(Math.atan2(foe.x - p.me.x, foe.z - p.me.z) - p.me.facing)));
  check('and stays side-on to the nearest opponent', Math.abs(angle - TUNE.STANCE_TURN) < 0.1, `${((angle * 180) / Math.PI).toFixed(0)} degrees`);
  p.move(1, 0);
  p.press('skill', false);
  const first = p.frame();
  const off = p.me.stance;
  let pace = -1;
  for (let i = 1; i < 60 && pace < 0; i++) {
    p.frame();
    if (Math.hypot(p.me.vx, p.me.vz) > 3) pace = i / 60;
  }
  check('letting go runs on at once, without a move', !off && !first.includes('skill') && pace > 0 && pace < 0.45 && p.me.hasBall, `3 m/s after ${pace.toFixed(2)} s`);

  let same = true;
  let drawn = '';
  for (const [id, path] of PATHS) {
    const quick = patternDelay(id, path, 0, 2);
    const slow = patternDelay(id, path, 0, 6);
    const held = patternDelay(id, path, 0.7, 2);
    if (quick.frames !== 1 || slow.frames !== 1 || held.frames !== 1 || quick.stance || slow.stance || !held.stance) same = false;
    drawn += ` ${id} ${quick.frames}/${slow.frames}/${held.frames}`;
  }
  check('a pattern starts on the first tick after letting go: drawn quickly, slowly, out of the stance', same, drawn.trim());

  let taps = '';
  let all = true;
  for (const hold of [1, 6, 12, 16]) {
    const q = pad(1, 'player');
    onTheBall(q);
    const x = q.sim.world.players[1];
    let lit = false;
    let frames = -1;
    for (let i = 0; i < 90 && frames < 0; i++) {
      x.x = q.me.x + 1.7;
      x.z = q.me.z;
      x.facing = -Math.PI / 2;
      x.vx = x.vz = 0;
      x.stun = 1;
      if (i === 5) q.press('skill', true);
      if (i === 5 + hold) q.press('skill', false);
      const seen = q.frame();
      lit = lit || q.cfg.skill?.lit === true;
      if (seen.includes('nutmeg')) frames = i - (5 + hold) + 1;
    }
    if (frames !== 1 || !lit) all = false;
    taps += ` ${(hold / 60).toFixed(2)} s: ${frames}`;
  }
  check('a tap while NUTMEG is lit does it on the first tick, also a slow tap', all, taps.trim());
}

/* ------------------------------------------------------------------ */
/* The shield                                                           */
/* ------------------------------------------------------------------ */

/** A side that does one thing: lunge at the ball when told to. */
function lunger(go: { now: boolean }): AiBrain {
  const it: PlayerIntent = { moveX: 0, moveZ: 0, sprint: false, action: null };
  const act = { type: 'tackle' as const };
  return {
    reset() {},
    beginFrame() {},
    decide() {
      it.action = go.now ? act : null;
      return it;
    },
  };
}

/** Lunges from 1.5 m away at a carrier who has stood, or held the stance, for `age` seconds. from: 0 = in front of the body, pi = behind it. */
function tackles(stance: boolean, age: number, behind: boolean, runs: number): { won: number; lost: number; air: number } {
  const sim = match(pitchFor('kampungCourt', 3), 1, 11);
  const go = { now: false };
  sim.setBrain(1, lunger(go));
  const w = sim.world;
  const [me, foe] = w.players;
  const out = { won: 0, lost: 0, air: 0 };
  const it = sim.humanIntent;
  for (let run = 0; run < runs; run++) {
    w.phase = 'play';
    w.ball.owner = -1;
    w.ball.ownerId = null;
    for (const p of w.players) {
      p.hasBall = false;
      p.noTouch = p.lock = p.stun = p.tackleCooldown = p.protect = 0;
      p.stance = false;
      p.stanceUsed = 0;
      p.lungeTime = 0;
      p.stamina = 1;
    }
    me.facing = (run * 0.7) % (Math.PI * 2);
    giveHim(sim, me, 0, 0, 0, 0);
    it.moveX = it.moveZ = 0;
    it.stance = false;
    foe.x = Math.sin(me.facing) * 1.6;
    foe.z = Math.cos(me.facing) * 1.6;
    foe.vx = foe.vz = 0;
    sim.step();
    it.stance = stance;
    for (let i = 0; i < Math.round(age * 60); i++) sim.step();
    // Where the lunge comes from: where the carrier has been looking, or the side of the ball.
    if (behind) {
      const a = Math.atan2(w.ball.x - me.x, w.ball.z - me.z);
      foe.x = me.x + Math.sin(a) * 1.5;
      foe.z = me.z + Math.cos(a) * 1.5;
    }
    foe.facing = Math.atan2(w.ball.x - foe.x, w.ball.z - foe.z);
    sim.clearEvents();
    go.now = true;
    let result = 0;
    for (let i = 0; i < 30 && result === 0; i++) {
      sim.step();
      go.now = false;
      for (let k = 0; k < sim.eventCount; k++) {
        const e = sim.events[k];
        if (e.type === 'tackleWon') result = 1;
        else if (e.type === 'tackleMiss') result = e.other >= 0 ? 2 : 3;
      }
      sim.clearEvents();
    }
    if (result === 1) out.won++;
    else if (result === 2) out.lost++;
    else out.air++;
  }
  return out;
}

function shield(): void {
  const runs = 600;
  const odds = (stance: boolean, age: number, behind = false): number => {
    const t = tackles(stance, age, behind, runs);
    return t.won / Math.max(1, t.won + t.lost);
  };
  const stand = odds(false, 0.6);
  const fresh = odds(true, 0.6);
  const half = odds(true, 1.85);
  const worn = odds(true, 3);
  const open = odds(true, 0.6, true);
  const p2 = (v: number): string => `${Math.round(v * 100)}%`;
  check('a fresh stance loses the ball less often than a standing carrier', fresh < stand - 0.1, `standing ${p2(stand)}, stance at 0.6 s ${p2(fresh)}, at 1.85 s ${p2(half)}, at 3 s ${p2(worn)}, from the side of the ball ${p2(open)}`);
  check('a worn one more often', worn > stand, `${p2(worn)} against ${p2(stand)}`);

  // Held for ever, and pumped: on and off to renew it.
  for (const [name, on, off] of [['held for 20 s', 99, 0], ['pumped, 0.5 s on and 0.3 s off', 0.5, 0.3], ['pumped, 1 s on and 1 s off', 1, 1]] as [string, number, number][]) {
    const sim = match(pitchFor('kampungCourt', 3), 1, 3);
    const w = sim.world;
    const [me, foe] = w.players;
    giveHim(sim, me, 0, 0, 0, 0);
    foe.x = 6;
    sim.step();
    let gone = -1;
    let low = 1;
    let sum = 0;
    let n = 0;
    for (let i = 0; i < 1200; i++) {
      const t = i / 60;
      sim.humanIntent.stance = t % (on + off) < on;
      foe.stun = 1;
      sim.step();
      if (me.stance && me.shield < low) low = me.shield;
      if (gone < 0 && me.stance && me.shield <= 0) gone = t;
      if (t > 10 && me.stance) {
        sum += TUNE.STANCE_SPENT + (TUNE.STANCE_SHIELD - TUNE.STANCE_SPENT) * me.shield;
        n++;
      }
    }
    check(`the shield cannot be kept up: ${name}`, sum / n > -0.02, `gone after ${gone < 0 ? 'never' : `${gone.toFixed(1)} s`}, on average ${(sum / n).toFixed(2)} on the odds after 10 s`);
  }
}

interface Watch {
  stand: number;
  first: number;
  keep: number;
  lit: number;
}

/** Real defenders against a user who only stands there: in the stance, or just with the ball. Everybody else is an AI. */
function watch(size: number, level: number, ease: number, stance: boolean, runs: number): Watch {
  const out: Watch = { stand: 0, first: 0, keep: 0, lit: 0 };
  let gapN = 0;
  let goes = 0;
  for (let run = 0; run < runs; run++) {
    const sim = match(pitchFor('kampungCourt', 3), size, run + 1);
    setAiSeed(run + 1);
    sim.setBrain(0, createAi({ team: 0, difficulty: 0.5 }));
    sim.setBrain(1, createAi({ team: 1, difficulty: level, ease }));
    setAiSeed(null);
    const w = sim.world;
    const me = w.players[0];
    giveHim(sim, me, 1, ((run % 7) - 3) * 0.8, 0, 0);
    sim.step();
    sim.humanIntent.stance = stance;
    let near = -1;
    let gone = false;
    let offer = false;
    let t = 0;
    for (; t < 12 && (t < 0.1 || me.hasBall); t += 1 / 60) {
      sim.step();
      let best = Infinity;
      let who: SimPlayer = w.players[size];
      for (const q of w.players) {
        if (q.team === 0) continue;
        const d = Math.hypot(q.x - w.ball.x, q.z - w.ball.z);
        if (d < best) {
          best = d;
          who = q;
        }
      }
      if (near < 0 && best < 3) near = t;
      if (sim.nutmegTarget(0, 0, 0, true) >= 0) offer = true;
      // While they wait for their moment: how far off do they stand?
      if (near >= 0 && !gone && Math.hypot(who.vx, who.vz) < 0.6) {
        out.stand += best;
        gapN++;
      }
      for (let k = 0; k < sim.eventCount; k++) {
        if (sim.events[k].type !== 'tackle' || sim.events[k].team !== 1 || gone) continue;
        gone = true;
        goes++;
        out.first += t - Math.max(0, near);
      }
      sim.clearEvents();
    }
    if (offer) out.lit++;
    out.keep += t;
  }
  out.stand /= Math.max(1, gapN);
  out.first /= Math.max(1, goes);
  out.keep /= runs;
  return out;
}

function defenders(): void {
  const runs = 60;
  for (const [name, level, ease] of [['Adi in the first duel', 0, 0.85], ['a middling defender', 0.5, 0], ['a good one', 0.9, 0]] as [string, number, number][]) {
    const a = watch(1, level, ease, true, runs);
    check(`${name} comes up to the stance, waits and has a go`, a.stand > 1.3 && a.stand < 1.9 + ease && a.first > 0.5 && a.keep < 9, `stands ${a.stand.toFixed(2)} m from the ball, first go after ${a.first.toFixed(1)} s, ball gone after ${a.keep.toFixed(1)} s, a nutmeg was on in ${pct(a.lit, runs)}`);
  }
  for (const [name, level] of [['a beginner side', 0.1], ['a good side', 0.9]] as [string, number][]) {
    const a = watch(3, level, 0, true, runs);
    const b = watch(3, level, 0, false, runs);
    check(`3v3, standing still against ${name}: the stance does not sit on the ball`, a.keep < 9, `ball gone after ${a.keep.toFixed(1)} s in the stance, ${b.keep.toFixed(1)} s without; they stand ${a.stand.toFixed(2)} m off, ${b.stand.toFixed(2)} m without`);
  }
}

wallPass();
wallPastDefender();
wallButton();
stanceInput();
shield();
defenders();
console.log(failed ? `\n${failed} FAILED` : '\nPASS');
process.exit(failed ? 1 : 0);
