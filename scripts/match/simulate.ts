/**
 * Headless match simulation: full AI-versus-AI matches through src/match/sim.ts, with
 * createAi (src/match/ai.ts) driving every player.
 *
 *   npx tsx scripts/match/simulate.ts                 the four story fixtures, 8 matches each
 *   npx tsx scripts/match/simulate.ts --all           every fixture (duels and pickup too)
 *   npx tsx scripts/match/simulate.ts --fixture match_final --matches 30
 *   npx tsx scripts/match/simulate.ts --seed 7        repeatable sim randomness
 *   npx tsx scripts/match/simulate.ts --verbose       one line per match
 *   npx tsx scripts/match/simulate.ts --home-ai 0.5   fix the home side's AI difficulty
 *
 * It reports scores, match lengths, possession, shots, passes and tackles, and checks
 * every tick for NaN positions, a ball or a player outside the walls, a ball that stops
 * moving for long, and a match that never ends. The exit code is 1 when a check fails.
 *
 * The home side is a stand-in for the user's team at the point of the story where the
 * fixture is played: the user's character plus two recruits, all AI-driven here.
 */
import type { Attributes, FixtureDef, Position, SkillId } from '../../src/core/contracts';
import { RECRUITS, attrs } from '../../src/data/cast';
import { FIXTURES, STORY_MATCH_ORDER } from '../../src/data/fixtures';
import { createAi } from '../../src/match/ai';
import { TUNE, createMatchSim, pitchFor } from '../../src/match/sim';
import type { SimMember, SimTeam } from '../../src/match/sim';

/* ------------------------------------------------------------------ */
/* Arguments                                                           */
/* ------------------------------------------------------------------ */

const argv = process.argv.slice(2);
function flag(name: string): boolean {
  return argv.includes(`--${name}`);
}
function option(name: string): string | null {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && i + 1 < argv.length ? argv[i + 1] : null;
}

const MATCHES = Math.max(1, Number(option('matches') ?? 8) | 0);
const SEED = Number(option('seed') ?? 20270101) | 0;
const VERBOSE = flag('verbose');
const HOME_AI = option('home-ai') !== null ? Number(option('home-ai')) : null;
const ONLY = option('fixture');
const fixtureIds = ONLY ? [ONLY] : flag('all') ? Object.keys(FIXTURES) : STORY_MATCH_ORDER;

/* ------------------------------------------------------------------ */
/* The stand-in home team                                              */
/* ------------------------------------------------------------------ */

interface Stage {
  /** The user's level when this fixture is normally played. */
  level: number;
  /** The user's attribute average then (40 at the start of the chapter, about 58 at the end). */
  average: number;
  lineup: string[];
  skills: SkillId[];
}

const STAGES: Record<string, Stage> = {
  duel_adi: { level: 1, average: 41, lineup: [], skills: [] },
  duel_yana: { level: 3, average: 46, lineup: [], skills: ['stepover'] },
  match_flats: { level: 2, average: 43, lineup: ['adi', 'meiling'], skills: ['stepover'] },
  match_otai: { level: 4, average: 48, lineup: ['meiling', 'tembok'], skills: ['roulette', 'stepover'] },
  match_school: { level: 6, average: 53, lineup: ['adi', 'tembok'], skills: ['rainbow', 'powershot'] },
  match_final: { level: 8, average: 58, lineup: ['kavi', 'tembok'], skills: ['curveshot', 'powershot'] },
  pickup: { level: 3, average: 46, lineup: ['adi', 'meiling'], skills: ['stepover'] },
};

const clampAttr = (v: number): number => Math.max(1, Math.min(99, Math.round(v)));

function userMember(stage: Stage, position: Position): SimMember {
  const a = stage.average;
  // A striker's spread around the average, with the position bonus folded in.
  const attributes: Attributes = attrs(
    clampAttr(a + 4),
    clampAttr(a + 6),
    clampAttr(a - 2),
    clampAttr(a + 4),
    clampAttr(a - 8),
    clampAttr(a - 2),
  );
  return { id: 'player', name: 'You', position, attributes, isPlayer: true, skills: stage.skills };
}

function recruitMember(id: string, level: number): SimMember {
  const r = RECRUITS[id];
  const bump = (level - 1) * 2;
  const a = r.attributes;
  return {
    id: r.id,
    name: r.name,
    position: r.position,
    attributes: attrs(
      clampAttr(a.pace + bump),
      clampAttr(a.shooting + bump),
      clampAttr(a.passing + bump),
      clampAttr(a.dribbling + bump),
      clampAttr(a.defending + bump),
      clampAttr(a.stamina + bump),
    ),
    isPlayer: false,
    skills: r.skills,
  };
}

function homeTeam(fixture: FixtureDef): SimTeam {
  const stage = STAGES[fixture.id] ?? STAGES.pickup;
  const members = [userMember(stage, 'striker')];
  for (const id of stage.lineup) members.push(recruitMember(id, stage.level));
  return { name: 'Home', members: members.slice(0, fixture.teamSize) };
}

/* ------------------------------------------------------------------ */
/* One match                                                           */
/* ------------------------------------------------------------------ */

interface MatchReport {
  score: [number, number];
  winner: number;
  /** Seconds of open play. */
  playTime: number;
  finish: 'target' | 'time' | 'golden' | 'unfinished';
  possession: [number, number];
  looseShare: number;
  shots: [number, number];
  passes: [number, number];
  passesCompleted: [number, number];
  tackles: [number, number];
  tacklesWon: [number, number];
  blocks: [number, number];
  interceptions: [number, number];
  skills: [number, number];
  posts: number;
  wallHits: number;
  ownGoals: number;
  dropBalls: number;
  /** Longest time in open play the ball stayed within STILL_RADIUS of one spot. */
  longestStill: number;
  /** Fastest the ball ever moved, m/s. */
  topBallSpeed: number;
  userGoals: number;
  userAssists: number;
  failures: string[];
}

/** The ball staying within this radius counts as not moving. */
const STILL_RADIUS = 0.35;
/** ...and this long of it is a failed check. */
const STILL_LIMIT = 6;
/** A match still going this long after the clock ran out is a failed check. */
const GOLDEN_LIMIT = 240;

function playMatch(fixture: FixtureDef, seed: number): MatchReport {
  const pitch = pitchFor(fixture.venue, fixture.teamSize);
  const sim = createMatchSim({
    pitch,
    teamSize: fixture.teamSize,
    targetGoals: fixture.targetGoals,
    timeLimit: fixture.timeLimit,
    home: homeTeam(fixture),
    away: { name: fixture.opponent.name, members: fixture.opponent.members.slice(0, fixture.teamSize) },
    seed,
  });
  const homeAi = HOME_AI ?? Math.max(0.3, Math.min(0.7, fixture.difficulty + 0.1));
  sim.setBrain(0, createAi({ team: 0, difficulty: homeAi }));
  sim.setBrain(1, createAi({ team: 1, difficulty: fixture.difficulty, ease: fixture.ease }));

  const w = sim.world;
  const failures: string[] = [];
  const fail = (msg: string): void => {
    if (failures.length < 12 && !failures.includes(msg)) failures.push(msg);
  };

  const R = 0.18;
  const hl = pitch.halfLength;
  const hw = pitch.halfWidth;
  const maxTicks = Math.ceil((fixture.timeLimit + GOLDEN_LIMIT + 120) / TUNE.STEP);

  let posts = 0;
  let wallHits = 0;
  let stillX = 0;
  let stillZ = 0;
  let stillTime = 0;
  let longestStill = 0;
  let topBallSpeed = 0;
  let wasGolden = false;
  let endedByClock = false;
  let goals = 0;
  let eventOverflow = false;

  sim.start();
  let tick = 0;
  for (; tick < maxTicks && w.phase !== 'ended'; tick++) {
    const phaseBefore = w.phase;
    const timeBefore = w.timeLeft;
    sim.step();

    if (sim.eventCount >= sim.events.length) eventOverflow = true;
    for (let i = 0; i < sim.eventCount; i++) {
      const e = sim.events[i];
      if (e.type === 'post') posts++;
      else if (e.type === 'wall') wallHits++;
      else if (e.type === 'goal') goals++;
      else if (e.type === 'golden') wasGolden = true;
      else if (e.type === 'end' && phaseBefore === 'play' && timeBefore > 0 && w.timeLeft <= 0) endedByClock = true;
    }
    sim.clearEvents();

    /* ---- checks ---- */
    const b = w.ball;
    const ballSum = b.x + b.y + b.z + b.vx + b.vy + b.vz;
    if (!Number.isFinite(ballSum)) fail(`ball is NaN at tick ${tick}`);
    for (const p of w.players) {
      if (!Number.isFinite(p.x + p.z + p.vx + p.vz + p.facing + p.stamina)) fail(`player ${p.id} is NaN at tick ${tick}`);
      if (Math.abs(p.x) > hl + 0.001 || Math.abs(p.z) > hw + 0.001) fail(`player ${p.id} outside the walls (${p.x.toFixed(2)}, ${p.z.toFixed(2)})`);
      if (p.stamina < 0 || p.stamina > 1) fail(`player ${p.id} stamina out of range ${p.stamina}`);
      if (p.hasBall !== (b.ownerId === p.id)) fail(`player ${p.id} hasBall disagrees with ball.ownerId`);
      if (p.stun < 0 || p.lock < 0 || p.skillCooldown < 0) fail(`player ${p.id} has a negative timer`);
    }
    const inNet = w.phase === 'goal' || (w.phase === 'ended' && Math.abs(b.x) > hl);
    const limitX = inNet ? hl + TUNE.GOAL_DEPTH + 0.01 : hl + 0.051;
    if (Math.abs(b.x) > limitX || Math.abs(b.z) > hw + 0.001 || b.y < R - 0.001 || b.y > 12) {
      fail(`ball outside the walls (${b.x.toFixed(2)}, ${b.y.toFixed(2)}, ${b.z.toFixed(2)}) in phase ${w.phase}`);
    }
    if (w.phase === 'play') {
      const sp = Math.hypot(b.vx, b.vy, b.vz);
      if (sp > topBallSpeed) topBallSpeed = sp;
      if (Math.hypot(b.x - stillX, b.z - stillZ) > STILL_RADIUS) {
        stillX = b.x;
        stillZ = b.z;
        stillTime = 0;
      } else {
        stillTime += TUNE.STEP;
        if (stillTime > longestStill) longestStill = stillTime;
      }
    } else {
      stillTime = 0;
      stillX = b.x;
      stillZ = b.z;
    }
    if (w.score[0] + w.score[1] !== goals) fail('score does not match the goal events');
  }

  if (w.phase !== 'ended') fail(`match did not end within ${Math.round(maxTicks * TUNE.STEP)} s`);
  if (longestStill > STILL_LIMIT) fail(`ball did not move for ${longestStill.toFixed(1)} s`);
  if (eventOverflow) fail('event list overflowed in one tick');
  if (w.phase === 'ended' && sim.winner() < 0) fail('match ended without a winner');
  if (w.phase === 'ended' && w.score[0] === w.score[1]) fail('match ended level');

  const s = sim.stats;
  const pair = (k: 'shots' | 'passes' | 'passesCompleted' | 'tackles' | 'tacklesWon' | 'blocks' | 'interceptions' | 'skills'): [number, number] => [
    s.team[0][k],
    s.team[1][k],
  ];
  const played = Math.max(1e-6, s.playTime);
  const userIndex = w.players.findIndex((p) => p.isUser);
  const reachedTarget = w.score[0] >= fixture.targetGoals || w.score[1] >= fixture.targetGoals;
  return {
    score: [w.score[0], w.score[1]],
    winner: sim.winner(),
    playTime: s.playTime,
    finish: w.phase !== 'ended' ? 'unfinished' : wasGolden ? 'golden' : reachedTarget && !endedByClock ? 'target' : 'time',
    possession: [s.team[0].possession / played, s.team[1].possession / played],
    looseShare: s.looseTime / played,
    shots: pair('shots'),
    passes: pair('passes'),
    passesCompleted: pair('passesCompleted'),
    tackles: pair('tackles'),
    tacklesWon: pair('tacklesWon'),
    blocks: pair('blocks'),
    interceptions: pair('interceptions'),
    skills: pair('skills'),
    posts,
    wallHits,
    ownGoals: s.ownGoals,
    dropBalls: s.dropBalls,
    longestStill,
    topBallSpeed,
    userGoals: userIndex >= 0 ? s.goals[userIndex] : 0,
    userAssists: userIndex >= 0 ? s.assists[userIndex] : 0,
    failures,
  };
}

/* ------------------------------------------------------------------ */
/* Report                                                              */
/* ------------------------------------------------------------------ */

const avg = (xs: number[]): number => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
const f1 = (v: number): string => v.toFixed(1);
const pct = (v: number): string => `${Math.round(v * 100)}%`;
const clock = (sec: number): string => `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, '0')}`;

let failed = 0;
const started = Date.now();
let ticksTotal = 0;

console.log(`Kaki Bola match simulation: ${MATCHES} matches per fixture, seed ${SEED}\n`);

for (const id of fixtureIds) {
  const fixture = FIXTURES[id];
  if (!fixture) {
    console.log(`Unknown fixture "${id}". Known: ${Object.keys(FIXTURES).join(', ')}`);
    failed++;
    continue;
  }
  const pitch = pitchFor(fixture.venue, fixture.teamSize);
  const reports: MatchReport[] = [];
  for (let m = 0; m < MATCHES; m++) reports.push(playMatch(fixture, SEED + m * 7919 + id.length * 104729));
  ticksTotal += reports.reduce((a, r) => a + r.playTime / TUNE.STEP, 0);

  const homeWins = reports.filter((r) => r.winner === 0).length;
  const awayWins = reports.filter((r) => r.winner === 1).length;
  const bothScored = reports.filter((r) => r.score[0] > 0 && r.score[1] > 0).length;
  const goalsHome = reports.reduce((a, r) => a + r.score[0], 0);
  const goalsAway = reports.reduce((a, r) => a + r.score[1], 0);
  const totalPlay = reports.reduce((a, r) => a + r.playTime, 0);
  const finishes = { target: 0, time: 0, golden: 0, unfinished: 0 };
  for (const r of reports) finishes[r.finish]++;

  console.log(
    `=== ${fixture.id} — ${fixture.title} (${fixture.teamSize}v${fixture.teamSize}, ${fixture.venue}, pitch ${pitch.halfLength * 2} x ${pitch.halfWidth * 2} m, goal ${pitch.goalHalfWidth * 2} m, AI ${fixture.difficulty}) ===`,
  );
  if (VERBOSE) {
    reports.forEach((r, i) => {
      console.log(
        `  #${String(i + 1).padStart(2)}  ${r.score[0]}-${r.score[1]}  ${clock(r.playTime)} (${r.finish})  poss ${pct(r.possession[0])}/${pct(r.possession[1])}  shots ${r.shots[0]}/${r.shots[1]}  passes ${r.passes[0]}/${r.passes[1]}  tackles ${r.tackles[0]}/${r.tackles[1]}  still ${f1(r.longestStill)}s${r.failures.length ? '  FAIL' : ''}`,
      );
    });
  }
  console.log(`  scores          ${reports.map((r) => `${r.score[0]}-${r.score[1]}`).join('  ')}`);
  console.log(`  results         home ${homeWins} · away ${awayWins}   both sides scored in ${bothScored}/${reports.length}`);
  console.log(
    `  goals           home ${f1(goalsHome / reports.length)} · away ${f1(goalsAway / reports.length)} per match   one every ${f1(totalPlay / Math.max(1, goalsHome + goalsAway))} s of play`,
  );
  console.log(
    `  match length    avg ${clock(avg(reports.map((r) => r.playTime)))}  min ${clock(Math.min(...reports.map((r) => r.playTime)))}  max ${clock(Math.max(...reports.map((r) => r.playTime)))}   ended by: target ${finishes.target} · clock ${finishes.time} · golden goal ${finishes.golden}${finishes.unfinished ? ` · UNFINISHED ${finishes.unfinished}` : ''}`,
  );
  console.log(
    `  possession      home ${pct(avg(reports.map((r) => r.possession[0])))} · away ${pct(avg(reports.map((r) => r.possession[1])))} · loose ${pct(avg(reports.map((r) => r.looseShare)))}`,
  );
  const line = (label: string, a: (r: MatchReport) => number, b: (r: MatchReport) => number, extra = ''): void => {
    console.log(`  ${label.padEnd(15)} home ${f1(avg(reports.map(a)))} · away ${f1(avg(reports.map(b)))} per match${extra}`);
  };
  const shotsAll = reports.reduce((a, r) => a + r.shots[0] + r.shots[1], 0);
  line('shots', (r) => r.shots[0], (r) => r.shots[1], `   ${pct((goalsHome + goalsAway) / Math.max(1, shotsAll))} of shots score`);
  const passAll = reports.reduce((a, r) => a + r.passes[0] + r.passes[1], 0);
  const passDone = reports.reduce((a, r) => a + r.passesCompleted[0] + r.passesCompleted[1], 0);
  line('passes', (r) => r.passes[0], (r) => r.passes[1], `   ${pct(passDone / Math.max(1, passAll))} completed`);
  const tackleAll = reports.reduce((a, r) => a + r.tackles[0] + r.tackles[1], 0);
  const tackleWon = reports.reduce((a, r) => a + r.tacklesWon[0] + r.tacklesWon[1], 0);
  line('tackles', (r) => r.tackles[0], (r) => r.tackles[1], `   ${pct(tackleWon / Math.max(1, tackleAll))} won`);
  line('blocks', (r) => r.blocks[0], (r) => r.blocks[1]);
  line('interceptions', (r) => r.interceptions[0], (r) => r.interceptions[1]);
  line('skill moves', (r) => r.skills[0], (r) => r.skills[1]);
  console.log(
    `  user character  ${f1(avg(reports.map((r) => r.userGoals)))} goals · ${f1(avg(reports.map((r) => r.userAssists)))} assists per match`,
  );
  console.log(
    `  ball            top speed ${f1(Math.max(...reports.map((r) => r.topBallSpeed)))} m/s · woodwork ${f1(avg(reports.map((r) => r.posts)))} · wall hits ${f1(avg(reports.map((r) => r.wallHits)))} per match · own goals ${reports.reduce((a, r) => a + r.ownGoals, 0)} · longest still ${f1(Math.max(...reports.map((r) => r.longestStill)))} s · safety-net drops ${reports.reduce((a, r) => a + r.dropBalls, 0)}`,
  );

  const failures: string[] = [];
  reports.forEach((r, i) => r.failures.forEach((msg) => failures.push(`match ${i + 1}: ${msg}`)));
  if (goalsHome === 0) failures.push('the home side never scored in this fixture');
  if (goalsAway === 0) failures.push('the away side never scored in this fixture');
  if (failures.length) {
    failed += failures.length;
    console.log(`  CHECKS          FAILED (${failures.length})`);
    for (const msg of failures.slice(0, 10)) console.log(`    - ${msg}`);
  } else {
    console.log('  CHECKS          ok (no NaN, nothing outside the walls, ball never stuck, every match decided, goals on both sides)');
  }
  console.log('');
}

const elapsed = (Date.now() - started) / 1000;
console.log(
  `${failed === 0 ? 'ALL CHECKS PASSED' : `${failed} CHECK(S) FAILED`} · simulated ${Math.round(ticksTotal * TUNE.STEP)} s of play in ${elapsed.toFixed(1)} s (${Math.round((ticksTotal * TUNE.STEP) / Math.max(0.001, elapsed))}x real time)`,
);
process.exit(failed === 0 ? 0 : 1);
