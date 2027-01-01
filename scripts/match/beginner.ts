/**
 * How hard is a duel for somebody who has just picked the game up?
 *
 *   npx tsx scripts/match/beginner.ts                         duel_adi as shipped
 *   npx tsx scripts/match/beginner.ts --fixture duel_yana --matches 200
 *   npx tsx scripts/match/beginner.ts --pace 46 --shooting 34 --difficulty 0    try numbers
 *
 * ai-report.ts lets a good AI stand in for the user, which flatters the user: an AI never
 * hesitates. Here the user is a clumsy thumb: it sees the pitch late, holds each choice
 * for a while, steers in rough directions, runs at the ball instead of guarding the goal,
 * presses Tackle too early or too late and never uses a skill move. Two of them are played:
 * a first-timer and a casual player, in each of the three positions a new career can have.
 */
import type { Attributes, Position } from '../../src/core/contracts';
import { FIXTURES } from '../../src/data/fixtures';
import { AI, createAi, setAiSeed } from '../../src/match/ai';
import { TUNE, createMatchSim, pitchFor } from '../../src/match/sim';
import { START_ATTRIBUTES } from '../../src/systems/balance';

const argv = process.argv.slice(2);
const num = (name: string): number | null => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? Number(argv[i + 1]) : null;
};
const fi = argv.indexOf('--fixture');
const fixture = FIXTURES[fi >= 0 ? argv[fi + 1] : 'duel_adi'];
const MATCHES = num('matches') ?? 100;
/** --trace: one duel by the first-timer, every event. */
const TRACE = argv.includes('--trace');
const SEED = num('seed') ?? 20270102;

interface Thumb {
  name: string;
  /** Seconds between what is on the screen and what the thumb does about it. */
  lag: number;
  /** Seconds between two choices, and the steering error in radians. */
  hold: number;
  wobble: number;
  /** 0 runs at the ball, 1 runs to the goal side of it. */
  goalSide: number;
  /** Distance to the ball at which Tackle is pressed, and the chance per choice. */
  tackleAt: number;
  tackleWill: number;
  /** Shoots from about here (metres), and the chance per choice of a hopeful shot from anywhere. */
  shootAt: number;
  punt: number;
  /** How often the stick is left alone while shooting, so the game's own aim picks the open part of the goal. */
  autoAim: number;
}
const THUMBS: Thumb[] = [
  { name: 'first-timer', lag: 0.45, hold: 0.4, wobble: 0.55, goalSide: 0.15, tackleAt: 1.9, tackleWill: 0.45, shootAt: 5, punt: 0.06, autoAim: 0.5 },
  { name: 'casual', lag: 0.3, hold: 0.25, wobble: 0.3, goalSide: 0.5, tackleAt: 1.5, tackleWill: 0.5, shootAt: 6, punt: 0.03, autoAim: 0.8 },
];

const foe = { ...fixture.opponent.members[0] };
const attributes: Attributes = { ...foe.attributes };
for (const key of Object.keys(attributes) as (keyof Attributes)[]) attributes[key] = num(key) ?? attributes[key];
foe.attributes = attributes;
if (argv.includes('--no-skill')) foe.skills = [];
/** --set NAME=value: try a number from the AI block. */
for (let i = 0; i < argv.length - 1; i++) {
  if (argv[i] !== '--set') continue;
  const [name, value] = argv[i + 1].split('=');
  const table = AI as unknown as Record<string, unknown>;
  if (!(name in table)) throw new Error(`--set: AI.${name} does not exist`);
  table[name] = Number(value);
}
const difficulty = num('difficulty') ?? fixture.difficulty;
const ease = num('ease') ?? fixture.ease ?? 0;

function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

interface Seen { bx: number; bz: number; fx: number; fz: number; mine: boolean }

function play(thumb: Thumb, position: Position, seed: number): { us: number; them: number; time: number } {
  const rand = rng(seed * 31 + 7);
  const sim = createMatchSim({
    pitch: pitchFor(fixture.venue, 1),
    teamSize: 1,
    targetGoals: fixture.targetGoals,
    timeLimit: fixture.timeLimit,
    home: { name: 'You', members: [{ id: 'player', name: 'You', position, attributes: { ...START_ATTRIBUTES[position] }, isPlayer: true, skills: [] }] },
    away: { name: fixture.opponent.name, members: [foe] },
    seed,
  });
  setAiSeed(seed);
  sim.setBrain(1, createAi({ team: 1, difficulty, ease }));
  setAiSeed(null);
  const w = sim.world;
  const meIndex = w.players.findIndex((p) => p.isUser);
  const me = w.players[meIndex];
  const him = w.players[1 - meIndex];
  sim.setHuman(meIndex);

  /** The same rule as chooseAim in controls.ts for a stick at rest. */
  function openAim(): number {
    let best = 0;
    let bestClear = -1;
    for (const z of [0, -0.55 * w.pitch.goalHalfWidth, 0.55 * w.pitch.goalHalfWidth]) {
      const tx = goalX - me.x;
      const tz = z - me.z;
      const t = ((him.x - me.x) * tx + (him.z - me.z) * tz) / (tx * tx + tz * tz);
      let clear = t <= 0.02 || t > 1 ? 3 : Math.min(3, Math.hypot(him.x - me.x - tx * t, him.z - me.z - tz * t));
      if (z === 0) clear += 0.25;
      if (clear > bestClear) {
        bestClear = clear;
        best = z;
      }
    }
    return best;
  }

  const goalX = w.attackSign[0] * w.pitch.halfLength;
  const late = Math.max(1, Math.round(thumb.lag / TUNE.STEP));
  const seen: Seen[] = [];
  let next = 0;
  let moveX = 0;
  let moveZ = 0;
  let sprint = false;

  sim.start();
  const maxTicks = (fixture.timeLimit + 400) / TUNE.STEP;
  for (let tick = 0; tick < maxTicks && w.phase !== 'ended'; tick++) {
    const it = sim.humanIntent;
    if (w.phase === 'play') {
      seen.push({ bx: w.ball.x, bz: w.ball.z, fx: him.x, fz: him.z, mine: me.hasBall });
      if (seen.length > late) seen.shift();
      next -= TUNE.STEP;
      if (next <= 0) {
        next = thumb.hold * (0.7 + 0.6 * rand());
        const s = seen[0];
        let tx: number;
        let tz: number;
        if (s.mine) {
          // Straight at the goal, and round the opponent when he is seen to be in the way.
          tx = goalX;
          tz = 0;
          const ahead = (s.fx - me.x) * Math.sign(goalX);
          if (ahead > 0 && ahead < 3 && Math.abs(s.fz - me.z) < 1.2) {
            const way = Math.abs(me.z) > w.pitch.halfWidth * 0.6 ? -Math.sign(me.z) : s.fz > me.z ? -1 : 1;
            tx = me.x + Math.sign(goalX) * 2;
            tz = me.z + way * 2;
          }
          sprint = Math.hypot(s.fx - me.x, s.fz - me.z) > 2;
          const range = Math.hypot(goalX - me.x, me.z);
          if (me.hasBall && (range < thumb.shootAt || rand() < thumb.punt)) {
            it.action = { type: 'shoot', power: 0.38 + 0.62 * rand(), aimZ: rand() < thumb.autoAim ? openAim() : (rand() * 2 - 1) * 0.74 * w.pitch.goalHalfWidth };
          }
        } else {
          tx = s.bx + (-goalX - s.bx) * 0.25 * thumb.goalSide;
          tz = s.bz * (1 - 0.25 * thumb.goalSide);
          const d = Math.hypot(s.bx - me.x, s.bz - me.z);
          sprint = d > 2;
          if (!me.hasBall && him.hasBall && d < thumb.tackleAt && rand() < thumb.tackleWill) it.action = { type: 'tackle' };
        }
        const a = Math.atan2(tz - me.z, tx - me.x) + (rand() + rand() - 1) * thumb.wobble;
        moveX = Math.cos(a);
        moveZ = Math.sin(a);
      }
      it.moveX = moveX;
      it.moveZ = moveZ;
      it.sprint = sprint;
    } else {
      seen.length = 0;
      next = thumb.lag;
      moveX = moveZ = 0;
      it.moveX = it.moveZ = 0;
      it.sprint = false;
      it.action = null;
    }
    sim.step();
    if (TRACE) {
      for (let i = 0; i < sim.eventCount; i++) {
        const e = sim.events[i];
        const who = (k: number): string => (k < 0 ? '' : w.players[k].name);
        console.log(`  ${sim.stats.playTime.toFixed(2).padStart(6)}  ${e.type.padEnd(11)} ${who(e.player).padEnd(4)} ${who(e.other).padEnd(4)} me ${me.x.toFixed(1)},${me.z.toFixed(1)}  foe ${him.x.toFixed(1)},${him.z.toFixed(1)}  ball ${w.ball.x.toFixed(1)},${w.ball.z.toFixed(1)}`);
      }
    }
    sim.clearEvents();
  }
  return { us: w.score[0], them: w.score[1], time: sim.stats.playTime };
}

if (TRACE) {
  play(THUMBS[0], 'striker', SEED);
  process.exit(0);
}
console.log(`${fixture.title}: difficulty ${difficulty}, ease ${ease}, ${JSON.stringify(attributes)}, skills [${foe.skills.join(', ')}], ${MATCHES} duels each`);
for (const thumb of THUMBS) {
  for (const position of ['striker', 'playmaker', 'defender'] as Position[]) {
    let wins = 0;
    let us = 0;
    let them = 0;
    let time = 0;
    for (let i = 0; i < MATCHES; i++) {
      const r = play(thumb, position, SEED + i * 101);
      if (r.us > r.them) wins++;
      us += r.us;
      them += r.them;
      time += r.time;
    }
    console.log(`  ${thumb.name.padEnd(12)} ${position.padEnd(10)} wins ${((wins / MATCHES) * 100).toFixed(0).padStart(3)}%   goals ${(us / MATCHES).toFixed(1)} : ${(them / MATCHES).toFixed(1)}   ${(time / MATCHES).toFixed(0)} s`);
  }
}
