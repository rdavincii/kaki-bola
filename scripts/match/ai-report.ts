/**
 * AI behaviour report: the measurements scripts/match/simulate.ts does not take.
 * Owned by the AI engineer. Every player is driven by createAi (src/match/ai.ts).
 *
 *   npx tsx scripts/match/ai-report.ts                     every fixture, 20 matches each, one table
 *   npx tsx scripts/match/ai-report.ts --matches 40
 *   npx tsx scripts/match/ai-report.ts --fixture match_final
 *   npx tsx scripts/match/ai-report.ts --home-ai 0.5       hold the home side at one level (the ladder)
 *   npx tsx scripts/match/ai-report.ts --away-ai 0.9       override the fixture's difficulty
 *   npx tsx scripts/match/ai-report.ts --mirror 0.2        same team both sides (the stand-in), both at this level
 *   npx tsx scripts/match/ai-report.ts --user human        the user's character stands still unless it has the
 *                                                          ball (a worst-case 'my player' user): does it get served?
 *   npx tsx scripts/match/ai-report.ts --trace match_flats one match, every event, to read how goals come
 *   npx tsx scripts/match/ai-report.ts --seed 7
 *
 * Per fixture it reports results, pace (goal interval, match length), passing (per minute
 * and completion), shooting (per match, conversion, range, share that follow a pass),
 * tackling, possession, and how much of the ball the user's character sees.
 */
import type { Attributes, FixtureDef, Position, SkillId } from '../../src/core/contracts';
import { RECRUITS, attrs } from '../../src/data/cast';
import { FIXTURES } from '../../src/data/fixtures';
import { AI, createAi, setAiSeed } from '../../src/match/ai';
import { TUNE, createMatchSim, pitchFor } from '../../src/match/sim';
import type { SimMember, SimTeam } from '../../src/match/sim';
import type { PlayerIntent } from '../../src/match/types';

const argv = process.argv.slice(2);
const flag = (name: string): boolean => argv.includes(`--${name}`);
const option = (name: string): string | null => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && i + 1 < argv.length ? argv[i + 1] : null;
};

const MATCHES = Math.max(1, Number(option('matches') ?? 20) | 0);
const SEED = Number(option('seed') ?? 20270101) | 0;
const HOME_AI = option('home-ai') !== null ? Number(option('home-ai')) : null;
const AWAY_AI = option('away-ai') !== null ? Number(option('away-ai')) : null;
const MIRROR = option('mirror') !== null ? Number(option('mirror')) : null;
const USER_MODE = option('user') ?? 'ai';
const TRACE = option('trace');
const ONLY = option('fixture') ?? TRACE;
const VERBOSE = flag('verbose');

/**
 * Tuning experiments without editing ai.ts: --set NAME=value or --set NAME=lo:hi (a pair),
 * repeatable. Only for sweeps: numbers that work are then written into the AI block.
 */
for (let i = 0; i < argv.length - 1; i++) {
  if (argv[i] !== '--set') continue;
  const eq = argv[i + 1].indexOf('=');
  const name = argv[i + 1].slice(0, eq);
  const raw = argv[i + 1].slice(eq + 1);
  const table = AI as unknown as Record<string, unknown>;
  if (!(name in table)) throw new Error(`--set: AI.${name} does not exist`);
  table[name] = raw.includes(':') ? raw.split(':').map(Number) : Number(raw);
}
/** --tune NAME=value: the same for the sim's TUNE block, to try a physics number before proposing it. */
for (let i = 0; i < argv.length - 1; i++) {
  if (argv[i] !== '--tune') continue;
  const eq = argv[i + 1].indexOf('=');
  const name = argv[i + 1].slice(0, eq);
  const table = TUNE as unknown as Record<string, unknown>;
  if (!(name in table)) throw new Error(`--tune: TUNE.${name} does not exist`);
  table[name] = Number(argv[i + 1].slice(eq + 1));
}
const fixtureIds = ONLY ? [ONLY] : Object.keys(FIXTURES);

/* ---- the stand-in home team: the same as scripts/match/simulate.ts ---- */

interface Stage {
  level: number;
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
  const attributes: Attributes = attrs(clampAttr(a + 4), clampAttr(a + 6), clampAttr(a - 2), clampAttr(a + 4), clampAttr(a - 8), clampAttr(a - 2));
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
    attributes: attrs(clampAttr(a.pace + bump), clampAttr(a.shooting + bump), clampAttr(a.passing + bump), clampAttr(a.dribbling + bump), clampAttr(a.defending + bump), clampAttr(a.stamina + bump)),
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

/* ---- one match ---- */

interface Report {
  score: [number, number];
  winner: number;
  playTime: number;
  finish: 'target' | 'time' | 'golden' | 'unfinished';
  possession: [number, number];
  loose: number;
  shots: [number, number];
  passes: [number, number];
  passesDone: [number, number];
  tackles: [number, number];
  tacklesWon: [number, number];
  tackleWhiffs: [number, number];
  interceptions: [number, number];
  skills: [number, number];
  /** Goals by how they came. */
  goalsAfterPass: number;
  goalsWalkedIn: number;
  goalsFromKickoff: number;
  ownGoals: number;
  /** Shots taken within SHOT_AFTER_PASS seconds of a completed pass by the same side. */
  shotsAfterPass: number;
  shotRangeSum: number;
  goalRangeSum: number;
  goalShots: number;
  /** The user's character: seconds on the ball, times it got the ball, passes it received and made. */
  userBall: number;
  userTouches: number;
  userReceived: number;
  userPasses: number;
  userShots: number;
  userGoals: number;
  userAssists: number;
  /** Seconds the home side had the ball while the user's character did not. */
  matesBall: number;
  failures: string[];
}

const SHOT_AFTER_PASS = 6;
const KICKOFF_GOAL = 5;

function playMatch(fixture: FixtureDef, seed: number, trace: boolean): Report {
  const pitch = pitchFor(fixture.venue, fixture.teamSize);
  const home = homeTeam(fixture);
  const away: SimTeam = MIRROR !== null ? { name: 'Mirror', members: homeTeam(fixture).members.map((m) => ({ ...m, id: `${m.id}-b`, isPlayer: false })) } : { name: fixture.opponent.name, members: fixture.opponent.members.slice(0, fixture.teamSize) };
  const sim = createMatchSim({ pitch, teamSize: fixture.teamSize, targetGoals: fixture.targetGoals, timeLimit: fixture.timeLimit, home, away, seed });
  setAiSeed(seed);
  const awayAi = AWAY_AI ?? MIRROR ?? fixture.difficulty;
  const homeAi = HOME_AI ?? MIRROR ?? Math.max(0.3, Math.min(0.7, fixture.difficulty + 0.1));
  sim.setBrain(0, createAi({ team: 0, difficulty: homeAi }));
  sim.setBrain(1, createAi({ team: 1, difficulty: awayAi, ease: fixture.ease }));
  setAiSeed(null);

  const w = sim.world;
  const players = w.players;
  const userIndex = players.findIndex((p) => p.isUser);
  const user = players[userIndex];

  // A stand-in for a passive user in 'my player' mode: a second brain plays the character on
  // the ball; off the ball it only drifts to its formation spot and calls now and then.
  const passive = USER_MODE === 'human' && fixture.teamSize > 1;
  const userBrain = passive ? createAi({ team: 0, difficulty: homeAi }) : null;
  const idle: PlayerIntent = { moveX: 0, moveZ: 0, sprint: false, action: null };
  if (passive) sim.setHuman(userIndex);

  const failures: string[] = [];
  const fail = (msg: string): void => {
    if (failures.length < 8 && !failures.includes(msg)) failures.push(msg);
  };

  const rep: Report = {
    score: [0, 0],
    winner: -1,
    playTime: 0,
    finish: 'unfinished',
    possession: [0, 0],
    loose: 0,
    shots: [0, 0],
    passes: [0, 0],
    passesDone: [0, 0],
    tackles: [0, 0],
    tacklesWon: [0, 0],
    tackleWhiffs: [0, 0],
    interceptions: [0, 0],
    skills: [0, 0],
    goalsAfterPass: 0,
    goalsWalkedIn: 0,
    goalsFromKickoff: 0,
    ownGoals: 0,
    shotsAfterPass: 0,
    shotRangeSum: 0,
    goalRangeSum: 0,
    goalShots: 0,
    userBall: 0,
    userTouches: 0,
    userReceived: 0,
    userPasses: 0,
    userShots: 0,
    userGoals: 0,
    userAssists: 0,
    matesBall: 0,
    failures,
  };

  const lastPassDone = [-99, -99];
  const lastShot = [-99, -99];
  const lastShotRange = [0, 0];
  let lastWhistle = 0;
  let wasGolden = false;
  let prevOwner = -1;
  let prevDone = [0, 0];
  let callTimer = 0;
  const maxTicks = Math.ceil((fixture.timeLimit + 360) / TUNE.STEP);
  const name = (i: number): string => (i >= 0 ? `${players[i].name}(${players[i].team === 0 ? 'H' : 'A'})` : '-');
  const log = (msg: string): void => {
    if (trace) console.log(`  ${sim.stats.playTime.toFixed(2).padStart(7)}  ${msg}`);
  };

  sim.start();
  for (let tick = 0; tick < maxTicks && w.phase !== 'ended'; tick++) {
    if (passive && userBrain) {
      if (w.phase === 'play') {
        userBrain.beginFrame(w, TUNE.STEP);
        if (user.hasBall) {
          user.human = false;
          const it = userBrain.decide(w, user);
          user.human = true;
          sim.humanIntent.moveX = it.moveX;
          sim.humanIntent.moveZ = it.moveZ;
          sim.humanIntent.sprint = it.sprint;
          sim.humanIntent.action = it.action;
        } else {
          const dx = user.homeX - user.x;
          const dz = user.homeZ - user.z;
          const d = Math.hypot(dx, dz);
          sim.humanIntent.moveX = d > 1 ? dx / d : 0;
          sim.humanIntent.moveZ = d > 1 ? dz / d : 0;
          sim.humanIntent.sprint = false;
          sim.humanIntent.action = null;
          // Call for it every few seconds while a teammate has the ball.
          callTimer -= TUNE.STEP;
          const owner = w.ball.ownerId ? players.find((p) => p.id === w.ball.ownerId) : null;
          if (callTimer <= 0 && owner && owner.team === 0) {
            sim.callForBall(userIndex);
            callTimer = 5;
          }
        }
      } else {
        Object.assign(sim.humanIntent, idle);
      }
    }

    sim.step();
    const t = sim.stats.playTime;
    const s = sim.stats;

    for (let i = 0; i < sim.eventCount; i++) {
      const e = sim.events[i];
      switch (e.type) {
        case 'whistle':
          lastWhistle = t;
          log('--- kickoff ---');
          break;
        case 'pass':
          if (e.player === userIndex) rep.userPasses++;
          log(`pass     ${name(e.player)} -> ${name(e.other)}`);
          break;
        case 'shot': {
          const p = players[e.player];
          const range = Math.hypot(w.attackSign[p.team] * pitch.halfLength - p.x, p.z);
          rep.shotRangeSum += range;
          lastShot[p.team] = t;
          lastShotRange[p.team] = range;
          if (t - lastPassDone[p.team] <= SHOT_AFTER_PASS) rep.shotsAfterPass++;
          if (e.player === userIndex) rep.userShots++;
          log(`SHOT     ${name(e.player)} from ${range.toFixed(1)} m, power ${e.value.toFixed(2)}${e.skill ? ` (${e.skill})` : ''}`);
          break;
        }
        case 'trap':
          log(`trap     ${name(e.player)}`);
          break;
        case 'block':
          log(`block    ${name(e.player)}`);
          break;
        case 'tackle':
          log(`lunge    ${name(e.player)}`);
          break;
        case 'tackleWon':
          log(`WON      ${name(e.player)} off ${name(e.other)}${e.value ? '' : ' (poked loose)'}`);
          break;
        case 'tackleMiss':
          if (e.other < 0) rep.tackleWhiffs[players[e.player].team]++;
          log(`missed   ${name(e.player)}${e.other >= 0 ? ` beaten by ${name(e.other)}` : ' (thin air)'}`);
          break;
        case 'skill':
          log(`skill    ${name(e.player)} ${e.skill}`);
          break;
        case 'stun':
          log(`stunned  ${name(e.player)} by ${name(e.other)}`);
          break;
        case 'call':
          log(`call     ${name(e.player)}`);
          break;
        case 'golden':
          wasGolden = true;
          log('--- golden goal ---');
          break;
        case 'dropBall':
          log('drop ball');
          break;
        case 'goal': {
          const team = e.team;
          if (e.player < 0) rep.ownGoals++;
          const shotAge = t - lastShot[team];
          if (shotAge > 3) rep.goalsWalkedIn++;
          else {
            rep.goalShots++;
            rep.goalRangeSum += lastShotRange[team];
          }
          if (t - lastPassDone[team] <= SHOT_AFTER_PASS + 2) rep.goalsAfterPass++;
          if (t - lastWhistle <= KICKOFF_GOAL) rep.goalsFromKickoff++;
          log(`GOAL     ${team === 0 ? 'HOME' : 'AWAY'} ${w.score[0]}-${w.score[1]}  scorer ${name(e.player)} assist ${name(e.other)}  (${(t - lastWhistle).toFixed(1)} s after kickoff${shotAge > 3 ? ', walked in' : `, shot from ${lastShotRange[team].toFixed(1)} m`})`);
          break;
        }
        default:
          break;
      }
    }
    sim.clearEvents();

    // Completed passes, from the sim's own counters.
    for (const k of [0, 1] as const) {
      if (s.team[k].passesCompleted > prevDone[k]) lastPassDone[k] = t;
    }
    prevDone = [s.team[0].passesCompleted, s.team[1].passesCompleted];

    if (w.phase === 'play') {
      const owner = w.ball.ownerId ? players.findIndex((p) => p.id === w.ball.ownerId) : -1;
      if (owner === userIndex) {
        rep.userBall += TUNE.STEP;
        if (prevOwner !== userIndex) {
          rep.userTouches++;
          if (w.ball.lastTouchTeam === 0 && s.team[0].passesCompleted > 0 && t - lastPassDone[0] < 0.05) rep.userReceived++;
        }
      } else if (owner >= 0 && players[owner].team === 0) {
        rep.matesBall += TUNE.STEP;
      }
      prevOwner = owner;
      const b = w.ball;
      if (!Number.isFinite(b.x + b.y + b.z + b.vx + b.vy + b.vz)) fail('ball is NaN');
      for (const p of players) if (!Number.isFinite(p.x + p.z + p.vx + p.vz)) fail(`player ${p.id} is NaN`);
    }
  }
  if (w.phase !== 'ended') fail('match did not end');

  const s = sim.stats;
  const played = Math.max(1e-6, s.playTime);
  const reached = w.score[0] >= fixture.targetGoals || w.score[1] >= fixture.targetGoals;
  rep.score = [w.score[0], w.score[1]];
  rep.winner = sim.winner();
  rep.playTime = s.playTime;
  rep.finish = w.phase !== 'ended' ? 'unfinished' : wasGolden ? 'golden' : reached ? 'target' : 'time';
  rep.possession = [s.team[0].possession / played, s.team[1].possession / played];
  rep.loose = s.looseTime / played;
  rep.shots = [s.team[0].shots, s.team[1].shots];
  rep.passes = [s.team[0].passes, s.team[1].passes];
  rep.passesDone = [s.team[0].passesCompleted, s.team[1].passesCompleted];
  rep.tackles = [s.team[0].tackles, s.team[1].tackles];
  rep.tacklesWon = [s.team[0].tacklesWon, s.team[1].tacklesWon];
  rep.interceptions = [s.team[0].interceptions, s.team[1].interceptions];
  rep.skills = [s.team[0].skills, s.team[1].skills];
  rep.userGoals = userIndex >= 0 ? s.goals[userIndex] : 0;
  rep.userAssists = userIndex >= 0 ? s.assists[userIndex] : 0;
  return rep;
}

/* ---- report ---- */

const sum = (xs: number[]): number => xs.reduce((a, b) => a + b, 0);
const avg = (xs: number[]): number => (xs.length ? sum(xs) / xs.length : 0);
const f1 = (v: number): string => v.toFixed(1);
const pct = (v: number): string => `${Math.round(v * 100)}%`;
const clock = (sec: number): string => `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, '0')}`;

console.log(
  `Kaki Bola AI report: ${TRACE ? 1 : MATCHES} match(es) per fixture, seed ${SEED}${HOME_AI !== null ? `, home AI ${HOME_AI}` : ''}${AWAY_AI !== null ? `, away AI ${AWAY_AI}` : ''}${MIRROR !== null ? `, mirror match at ${MIRROR}` : ''}${USER_MODE === 'human' ? ', passive user' : ''}\n`,
);

const rows: string[][] = [];
let failed = 0;
const started = Date.now();
let simulated = 0;

for (const id of fixtureIds) {
  const fixture = FIXTURES[id];
  if (!fixture) {
    console.log(`Unknown fixture "${id}". Known: ${Object.keys(FIXTURES).join(', ')}`);
    process.exit(1);
  }
  if (TRACE) {
    console.log(`=== trace of ${id} ===`);
    const r = playMatch(fixture, SEED, true);
    console.log(`\n  final ${r.score[0]}-${r.score[1]} in ${clock(r.playTime)} of play`);
    continue;
  }
  const reports: Report[] = [];
  for (let m = 0; m < MATCHES; m++) reports.push(playMatch(fixture, SEED + m * 7919 + id.length * 104729, false));
  const n = reports.length;
  const play = sum(reports.map((r) => r.playTime));
  simulated += play;
  const minutes = play / 60;
  const goalsH = sum(reports.map((r) => r.score[0]));
  const goalsA = sum(reports.map((r) => r.score[1]));
  const goals = goalsH + goalsA;
  const shotsH = sum(reports.map((r) => r.shots[0]));
  const shotsA = sum(reports.map((r) => r.shots[1]));
  const shots = shotsH + shotsA;
  const passH = sum(reports.map((r) => r.passes[0]));
  const passA = sum(reports.map((r) => r.passes[1]));
  const doneH = sum(reports.map((r) => r.passesDone[0]));
  const doneA = sum(reports.map((r) => r.passesDone[1]));
  const tackles = sum(reports.map((r) => r.tackles[0] + r.tackles[1]));
  const tacklesWon = sum(reports.map((r) => r.tacklesWon[0] + r.tacklesWon[1]));
  const whiffs = sum(reports.map((r) => r.tackleWhiffs[0] + r.tackleWhiffs[1]));
  const homeWins = reports.filter((r) => r.winner === 0).length;
  const fin = { target: 0, time: 0, golden: 0, unfinished: 0 };
  for (const r of reports) fin[r.finish]++;
  const homeBall = sum(reports.map((r) => r.userBall + r.matesBall));
  const userBall = sum(reports.map((r) => r.userBall));

  const awayAi = AWAY_AI ?? MIRROR ?? fixture.difficulty;
  const homeAi = HOME_AI ?? MIRROR ?? Math.max(0.3, Math.min(0.7, fixture.difficulty + 0.1));
  console.log(`=== ${fixture.id} (${fixture.teamSize}v${fixture.teamSize}, first to ${fixture.targetGoals}, ${fixture.timeLimit} s) home AI ${homeAi} · away AI ${awayAi} ===`);
  if (VERBOSE) console.log(`  scores       ${reports.map((r) => `${r.score[0]}-${r.score[1]}`).join('  ')}`);
  console.log(`  results      home won ${homeWins}/${n} (${pct(homeWins / n)})   goals per match home ${f1(goalsH / n)} · away ${f1(goalsA / n)}`);
  console.log(
    `  pace         a goal every ${f1(play / Math.max(1, goals))} s   match ${clock(play / n)} avg (${clock(Math.min(...reports.map((r) => r.playTime)))} to ${clock(Math.max(...reports.map((r) => r.playTime)))})   ended by target ${fin.target} · clock ${fin.time} · golden goal ${fin.golden}${fin.unfinished ? ` · UNFINISHED ${fin.unfinished}` : ''}`,
  );
  console.log(
    `  passing      completed per minute home ${f1(doneH / minutes)} · away ${f1(doneA / minutes)}   completion home ${pct(doneH / Math.max(1, passH))} · away ${pct(doneA / Math.max(1, passA))}   interceptions ${f1(sum(reports.map((r) => r.interceptions[0] + r.interceptions[1])) / n)} per match`,
  );
  console.log(
    `  shooting     per match home ${f1(shotsH / n)} · away ${f1(shotsA / n)}   ${pct(goals / Math.max(1, shots))} score   from ${f1(sum(reports.map((r) => r.shotRangeSum)) / Math.max(1, shots))} m on average (goals from ${f1(sum(reports.map((r) => r.goalRangeSum)) / Math.max(1, sum(reports.map((r) => r.goalShots))))} m)   ${pct(sum(reports.map((r) => r.shotsAfterPass)) / Math.max(1, shots))} within ${SHOT_AFTER_PASS} s of a completed pass`,
  );
  console.log(
    `  goals        ${pct(sum(reports.map((r) => r.goalsAfterPass)) / Math.max(1, goals))} after a pass · ${pct(sum(reports.map((r) => r.goalsWalkedIn)) / Math.max(1, goals))} walked in · ${pct(sum(reports.map((r) => r.goalsFromKickoff)) / Math.max(1, goals))} within ${KICKOFF_GOAL} s of a kickoff · own goals ${sum(reports.map((r) => r.ownGoals))}`,
  );
  console.log(
    `  tackling     ${f1(tackles / minutes)} lunges per minute   ${pct(tacklesWon / Math.max(1, tackles))} won · ${pct(whiffs / Math.max(1, tackles))} thin air   skill moves per match home ${f1(sum(reports.map((r) => r.skills[0])) / n)} · away ${f1(sum(reports.map((r) => r.skills[1])) / n)}`,
  );
  console.log(
    `  possession   home ${pct(avg(reports.map((r) => r.possession[0])))} · away ${pct(avg(reports.map((r) => r.possession[1])))} · loose ${pct(avg(reports.map((r) => r.loose)))}`,
  );
  console.log(
    `  user         on the ball ${f1((userBall / Math.max(1e-6, play)) * 60)} s per minute (${pct(userBall / Math.max(1e-6, homeBall))} of the home side's ball) · gets it ${f1(sum(reports.map((r) => r.userTouches)) / minutes)} times a minute, ${f1(sum(reports.map((r) => r.userReceived)) / minutes)} from a pass · ${f1(sum(reports.map((r) => r.userShots)) / n)} shots · ${f1(sum(reports.map((r) => r.userGoals)) / n)} goals · ${f1(sum(reports.map((r) => r.userAssists)) / n)} assists per match`,
  );
  const fails: string[] = [];
  reports.forEach((r, i) => r.failures.forEach((msg) => fails.push(`match ${i + 1}: ${msg}`)));
  if (fails.length) {
    failed += fails.length;
    console.log(`  FAILED       ${fails.slice(0, 6).join(' · ')}`);
  }
  console.log('');

  rows.push([
    fixture.id,
    `${awayAi}`,
    `${f1(goalsH / n)}-${f1(goalsA / n)}`,
    pct(homeWins / n),
    clock(play / n),
    `${f1(play / Math.max(1, goals))} s`,
    `${f1(doneH / minutes)} / ${f1(doneA / minutes)}`,
    `${pct((doneH + doneA) / Math.max(1, passH + passA))}`,
    `${f1(shotsH / n)} / ${f1(shotsA / n)}`,
    pct(goals / Math.max(1, shots)),
    `${f1(tackles / minutes)} (${pct(tacklesWon / Math.max(1, tackles))})`,
    `${pct(avg(reports.map((r) => r.possession[0])))} / ${pct(avg(reports.map((r) => r.possession[1])))}`,
  ]);
}

if (!TRACE && rows.length) {
  const head = ['fixture', 'AI', 'avg score', 'home wins', 'length', 'goal every', 'passes/min H / A', 'completed', 'shots H / A', 'score', 'lunges/min (won)', 'possession H / A'];
  const widths = head.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i].length)));
  const line = (cells: string[]): string => `| ${cells.map((c, i) => c.padEnd(widths[i])).join(' | ')} |`;
  console.log(line(head));
  console.log(`|${widths.map((w) => '-'.repeat(w + 2)).join('|')}|`);
  for (const r of rows) console.log(line(r));
  const elapsed = (Date.now() - started) / 1000;
  console.log(`\n${failed === 0 ? 'no failures' : `${failed} FAILURE(S)`} · ${Math.round(simulated)} s of play in ${elapsed.toFixed(1)} s (${Math.round(simulated / Math.max(0.001, elapsed))}x real time)`);
}
process.exit(failed === 0 ? 0 : 1);
