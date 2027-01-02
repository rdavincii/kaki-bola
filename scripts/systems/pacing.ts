/**
 * KAKI BOLA — pacing proof for the Systems department. Throwaway test script.
 *
 *   npx tsx scripts/systems/pacing.ts
 *
 * Runs the real progression module headless against a mocked GameContext (the default
 * state and the real event bus; every other department throws when touched). It plays a
 * main-story-only career and a completionist career, prints level and attributes after
 * every step, and checks the pacing targets and the invariants. Exits 1 when a check fails.
 *
 * The harness copies what src/main.ts does around an award: it updates
 * `completedFixtures`, `stats` and `records` BEFORE asking for the award, like main does.
 */
import type {
  AttributeKey,
  GameContext,
  GameState,
  MatchRules,
  MinigameKind,
  Position,
  ProgressionApi,
  SkillId,
  XpAward,
} from '../../src/core/contracts';
import { ATTRIBUTE_KEYS, ATTR_MAX, ATTR_MIN } from '../../src/core/contracts';
import { createEvents } from '../../src/core/events';
import { defaultState } from '../../src/core/state';
import { RECRUITS, RECRUIT_IDS } from '../../src/data/cast';
import { FIXTURES } from '../../src/data/fixtures';
import { SKILLS, SKILL_IDS } from '../../src/data/skills';
import { createProgression } from '../../src/systems';
import { styleShare } from '../../src/systems/awards';
import {
  COLLECTIBLE_XP,
  LABELS,
  MATCH,
  MAX_LEVEL,
  MINIGAME,
  POINTS_PER_LEVEL,
  POINT_VALUE,
  RETRAIN,
  START_ATTRIBUTES,
  XP_TO_NEXT,
} from '../../src/systems/balance';

declare const process: { exitCode?: number };

/* ------------------------------------------------------------------ */
/* Checks                                                              */
/* ------------------------------------------------------------------ */

let checks = 0;
const failures: string[] = [];

function check(ok: boolean, what: string): void {
  checks += 1;
  if (!ok) {
    failures.push(what);
    console.log(`  FAIL  ${what}`);
  }
}

function section(title: string): void {
  console.log(`\n=== ${title} ===`);
}

/* ------------------------------------------------------------------ */
/* Harness                                                             */
/* ------------------------------------------------------------------ */

interface Game {
  name: string;
  state: GameState;
  p: ProgressionApi;
  /** Attributes the simulated player puts every point into, lowest first. */
  favourites: AttributeKey[];
  totalXp: number;
  /** Total XP after every step of the route. */
  totals: number[];
  spentPoints: number;
  retrainPoints: number;
  seen: { xp: number; levelUps: number[]; levelUpPoints: number; skills: string[]; recruits: string[]; changed: number };
  step: number;
  rows: string[];
  firstLevelUpStep: number | null;
  reachedMaxAtStep: number | null;
  quiet: boolean;
}

const OTHER_DEPARTMENTS = ['ui', 'art', 'audio', 'story', 'progression', 'engine', 'input'];

function newGame(name: string, position: Position, favourites: AttributeKey[], state = defaultState()): Game {
  const events = createEvents();
  const seen: Game['seen'] = { xp: 0, levelUps: [], levelUpPoints: 0, skills: [], recruits: [], changed: 0 };
  events.on('xp:gained', (e) => (seen.xp += e.amount));
  events.on('level:up', (e) => {
    seen.levelUps.push(e.level);
    seen.levelUpPoints += e.points;
  });
  events.on('skill:unlocked', (e) => seen.skills.push(e.id));
  events.on('recruit:joined', (e) => seen.recruits.push(e.id));
  events.on('state:changed', () => (seen.changed += 1));

  // The progression module may use the state and the event bus, nothing else.
  const base = { state, events };
  const ctx = new Proxy(base, {
    get(target, key: string) {
      if (OTHER_DEPARTMENTS.includes(key)) throw new Error(`systems touched ctx.${key}`);
      return (target as Record<string, unknown>)[key];
    },
  }) as unknown as GameContext;

  const p = createProgression(ctx);
  const game: Game = {
    name,
    state,
    p,
    favourites,
    totalXp: 0,
    totals: [],
    spentPoints: 0,
    retrainPoints: 0,
    seen,
    step: 0,
    rows: [],
    firstLevelUpStep: null,
    reachedMaxAtStep: null,
    quiet: false,
  };
  if (state.profile === null) {
    p.startCareer({
      name: 'Aiman',
      skinTone: 0xdba670,
      hairStyle: 'short',
      hairColor: 0x1c1c22,
      kitColor: 0xe23d28,
      position,
    });
  }
  return game;
}

function xpToReach(level: number, p: ProgressionApi): number {
  let sum = 0;
  for (let l = 1; l < level; l++) sum += p.xpNeeded(l);
  return sum;
}

function invariants(g: Game, where: string): void {
  const { state: s, p } = g;
  const at = `[${g.name} · ${where}]`;

  check(Number.isInteger(s.xp) && s.xp >= 0, `${at} XP is a whole number, never negative (${s.xp})`);
  check(Number.isInteger(s.level) && s.level >= 1 && s.level <= p.maxLevel, `${at} level inside 1..${p.maxLevel} (${s.level})`);
  if (s.level < p.maxLevel) check(s.xp < p.xpNeeded(s.level), `${at} XP bar below the next level (${s.xp}/${p.xpNeeded(s.level)})`);
  else check(s.xp === 0, `${at} XP bar empty at the level cap (${s.xp})`);

  const earned = POINTS_PER_LEVEL * (s.level - 1);
  check(
    Number.isInteger(s.attributePoints) && s.attributePoints >= 0 && earned === s.attributePoints + g.spentPoints + g.retrainPoints,
    `${at} points conserved: earned ${earned} = unspent ${s.attributePoints} + spent ${g.spentPoints} + retrain ${g.retrainPoints}`,
  );

  const effective = p.effectiveAttributes();
  const bonus = s.profile ? p.positionBonus(s.profile.position) : {};
  for (const key of ATTRIBUTE_KEYS) {
    const base = s.attributes[key];
    check(Number.isInteger(base) && base >= ATTR_MIN && base <= ATTR_MAX, `${at} base ${key} inside ${ATTR_MIN}..${ATTR_MAX} (${base})`);
    const want = Math.min(ATTR_MAX, Math.max(ATTR_MIN, base + (bonus[key] ?? 0)));
    check(effective[key] === want, `${at} effective ${key} = base + position bonus, clamped (${effective[key]} vs ${want})`);
  }

  check(s.lineup.length <= 2, `${at} lineup has at most two (${s.lineup.length})`);
  check(new Set(s.lineup).size === s.lineup.length, `${at} lineup has no duplicates`);
  check(s.lineup.every((id) => s.recruits.includes(id) && id in RECRUITS), `${at} lineup only holds recruits`);
  check(s.recruits.every((id) => id in RECRUITS), `${at} recruits are all known ids`);
  check(s.equippedSkill === null || s.unlockedSkills.includes(s.equippedSkill), `${at} equipped skill is unlocked`);

  if (s.level < p.maxLevel) {
    check(xpToReach(s.level, p) + s.xp === g.totalXp, `${at} XP conserved: ${xpToReach(s.level, p)} + ${s.xp} = ${g.totalXp}`);
  }
  check(g.seen.xp === g.totalXp, `${at} 'xp:gained' events add up to the awards (${g.seen.xp} vs ${g.totalXp})`);
  check(g.seen.levelUps.length === s.level - 1, `${at} one 'level:up' per level gained (${g.seen.levelUps.length})`);
  check(g.seen.levelUpPoints === earned, `${at} 'level:up' points add up (${g.seen.levelUpPoints} vs ${earned})`);
}

/** Put every unspent point into the lowest favourite attribute. */
function spendAll(g: Game): void {
  if (g.favourites.length === 0) return;
  let guard = 500;
  while (g.state.attributePoints > 0 && guard-- > 0) {
    const pick = [...g.favourites].sort((a, b) => g.state.attributes[a] - g.state.attributes[b])[0];
    const before = g.state.attributes[pick];
    if (!g.p.spendPoint(pick)) break;
    g.spentPoints += 1;
    check(g.state.attributes[pick] === Math.min(ATTR_MAX, before + g.p.pointValue), `[${g.name}] a point adds pointValue to ${pick}`);
  }
}

const pad = (v: string | number, n: number): string => String(v).padEnd(n);
const lpad = (v: string | number, n: number): string => String(v).padStart(n);

const HEADER =
  `${lpad('#', 3)}  ${pad('step', 42)} ${lpad('+XP', 5)} ${lpad('total', 6)}  ${pad('Lv', 3)} ${pad('bar', 9)} ` +
  `${ATTRIBUTE_KEYS.map((k) => k.slice(0, 3).toUpperCase()).join(' ')}   lines`;

/** Record one step of a route: apply the bookkeeping, check the award, spend points, print. */
function record(g: Game, label: string, award: XpAward | null): XpAward | null {
  g.step += 1;
  const s = g.state;
  if (award) {
    g.totalXp += award.total;
    const sum = award.lines.reduce((a, l) => a + l.xp, 0);
    check(sum === award.total, `[${g.name} · ${label}] award total equals the sum of its lines`);
    check(award.lines.every((l) => Number.isInteger(l.xp) && l.xp >= 0 && l.label.length > 0), `[${g.name} · ${label}] lines are labelled whole numbers, none negative`);
    check(award.levelAfter === s.level, `[${g.name} · ${label}] award.levelAfter matches the state`);
    check(award.levelAfter >= award.levelBefore, `[${g.name} · ${label}] the level never goes down`);
    check(award.pointsGained === POINTS_PER_LEVEL * (award.levelAfter - award.levelBefore), `[${g.name} · ${label}] award.pointsGained matches the level-ups`);
    if (g.firstLevelUpStep === null && s.level > 1) g.firstLevelUpStep = g.step;
    if (g.reachedMaxAtStep === null && s.level >= g.p.maxLevel) g.reachedMaxAtStep = g.step;
  }
  g.totals.push(g.totalXp);
  spendAll(g);
  invariants(g, label);

  const eff = g.p.effectiveAttributes();
  const bar = s.level >= g.p.maxLevel ? 'MAX' : `${s.xp}/${g.p.xpNeeded(s.level)}`;
  const row =
    `${lpad(g.step, 3)}  ${pad(label, 42)} ${lpad(award ? `+${award.total}` : '', 5)} ${lpad(g.totalXp, 6)}  ${pad(s.level, 3)} ${pad(bar, 9)} ` +
    `${ATTRIBUTE_KEYS.map((k) => lpad(eff[k], 3)).join(' ')}   ${award ? award.lines.map((l) => `${l.label} ${l.xp}`).join(' | ') : ''}`;
  g.rows.push(row);
  if (!g.quiet) console.log(row);
  return award;
}

interface Score {
  won: boolean;
  gf: number;
  ga: number;
  goals: number;
  assists: number;
  forfeited?: boolean;
  style?: number;
  rules?: MatchRules;
}

/** What main.finishMatch does, then the award. */
function match(g: Game, fixtureId: string, sc: Score, label?: string): XpAward {
  const s = g.state;
  const fixture = FIXTURES[fixtureId];
  s.stats.matches += 1;
  if (sc.won) s.stats.wins += 1;
  s.stats.goals += sc.goals;
  s.stats.assists += sc.assists;
  if (sc.won && !s.completedFixtures.includes(fixtureId)) s.completedFixtures.push(fixtureId);
  const award = g.p.awardMatch({
    fixtureId,
    kind: fixture?.kind ?? 'story',
    won: sc.won,
    forfeited: sc.forfeited ?? false,
    goalsFor: sc.gf,
    goalsAgainst: sc.ga,
    playerGoals: sc.goals,
    playerAssists: sc.assists,
    rules: sc.rules,
    style: sc.style,
    duration: 180,
  });
  const text = label ?? `${fixture?.title ?? fixtureId} ${sc.won ? 'WIN' : 'loss'} ${sc.gf}-${sc.ga}`;
  record(g, text, award);
  return award;
}

/** What main.finishMinigame does, then the award. */
function minigame(g: Game, kind: MinigameKind, score: number, goal: number | null, challengeId: string | null, label: string): XpAward {
  const records = g.state.records;
  let best = false;
  if (kind === 'juggle' && score > records.bestJuggle) {
    records.bestJuggle = score;
    best = true;
  }
  if (kind === 'targets' && score > records.bestTargets) {
    records.bestTargets = score;
    best = true;
  }
  const award = g.p.awardMinigame({ kind, score, goal, challengeId, passed: goal === null || score >= goal, quit: false, best });
  record(g, label, award);
  return award;
}

function story(g: Game, xp: number, label: string): XpAward {
  const award = g.p.addXp(xp, label);
  record(g, label, award);
  return award;
}

function collect(g: Game, id: string): XpAward {
  // Order used by the caller is not fixed by the contract: push first, like main does for fixtures.
  if (!g.state.collectibles.includes(id)) g.state.collectibles.push(id);
  const award = g.p.awardCollectible(id);
  record(g, `Old football ${id}`, award);
  return award;
}

function learn(g: Game, id: SkillId): void {
  check(g.p.canLearnSkill(id), `[${g.name}] level ${g.state.level} is enough to learn ${id} (needs ${SKILLS[id].levelReq})`);
  g.p.unlockSkill(id);
  check(g.state.unlockedSkills.includes(id), `[${g.name}] ${id} is unlocked`);
  check(!g.p.canLearnSkill(id), `[${g.name}] ${id} cannot be learned twice`);
}

const WIN = (gf: number, ga: number, goals: number, assists: number): Score => ({ won: true, gf, ga, goals, assists });
const LOSS = (gf: number, ga: number, goals: number, assists: number): Score => ({ won: false, gf, ga, goals, assists });

/* ------------------------------------------------------------------ */
/* Routes                                                              */
/* ------------------------------------------------------------------ */

/** Style points of the simulated player's side in each match. A fixture that is not in the table has none. */
type StylePlan = Record<string, number>;
const PLAIN: StylePlan = {};
/**
 * A few tricks a match, one or two more as the moves are learned. The match department expects
 * 300 to 800 points from a beginner and 1500 to 3000 from somebody good.
 */
const SOME_TRICKS: StylePlan = {
  duel_adi: 300,
  match_flats: 400,
  duel_yana: 500,
  pickup: 600,
  match_otai: 600,
  match_school: 700,
  match_final: 800,
};
const SHOWMAN: StylePlan = Object.fromEntries(Object.keys(FIXTURES).map((id) => [id, 3000]));

interface MainOptions {
  /** Story rewards from the Narrative department, 30 to 80 XP each. */
  storyXp: number[];
  /** Goals and assists by the user in each 3v3 story match. */
  goals: number;
  assists: number;
  /** Goals conceded in each story match. */
  conceded: number;
  juggleScore: number;
  style: StylePlan;
}

const TYPICAL: MainOptions = { storyXp: [40, 50, 50, 60, 80], goals: 2, assists: 1, conceded: 3, juggleScore: 12, style: SOME_TRICKS };
const LEAN: MainOptions = { storyXp: [30, 30, 30], goals: 0, assists: 0, conceded: 4, juggleScore: 10, style: PLAIN };
const RICH: MainOptions = { storyXp: [80, 80, 80, 80, 80, 80], goals: 4, assists: 2, conceded: 1, juggleScore: 25, style: SHOWMAN };

/**
 * Main story only: two recruit challenges (Adi's duel, Mei Ling's juggling), three matches
 * and the final, all won first time, plus the story rewards. Returns the level before the final.
 */
function mainRoute(g: Game, o: MainOptions): number {
  const rewards = [...o.storyXp];
  const reward = (label: string): void => {
    const xp = rewards.shift();
    if (xp !== undefined) story(g, xp, `Story: ${label}`);
  };
  const play = (id: string, sc: Score): XpAward => match(g, id, { ...sc, style: o.style[id] });

  reward('Uncle Raju takes you in');
  play('duel_adi', WIN(3, 1, 3, 0));
  g.p.recruit('adi');
  if (o.storyXp.length > 3) reward('first teammate');
  minigame(g, 'juggle', o.juggleScore, 10, 'recruit_meiling', `Mei Ling's juggling challenge (${o.juggleScore})`);
  g.p.recruit('meiling');
  check(g.p.buildTeam(3).length === 3, `[${g.name}] two recruits make a full 3v3 team`);

  play('match_flats', WIN(5, o.conceded, o.goals, o.assists));
  reward('the flats respect you');
  play('match_otai', WIN(5, o.conceded, o.goals, o.assists));
  if (o.storyXp.length > 4) reward("Uncle Raju's old boots");
  play('match_school', WIN(5, o.conceded, o.goals, o.assists));
  if (o.storyXp.length > 5) reward('Geng Besi calls you out');
  const beforeFinal = g.state.level;
  play('match_final', WIN(5, Math.max(o.conceded, 1), Math.min(o.goals + 1, 5), o.assists));
  reward("the scout's invitation");
  return beforeFinal;
}

/** Everything: the main story with all the side content woven in where a player would meet it. */
function completionistRoute(g: Game, style: StylePlan): { beforeRepeatables: number; pickupsAfterStory: number } {
  let ball = 0;
  const football = (): XpAward => collect(g, `ball_${++ball}`);
  const play = (id: string, sc: Score, label?: string): XpAward => match(g, id, { ...sc, style: style[id] }, label);
  const pickupWin = (): XpAward => play('pickup', WIN(5, 3, 2, 1), `Pickup game WIN 5-3 (Lv ${g.state.level})`);

  story(g, 40, 'Story: Uncle Raju takes you in');
  football();
  minigame(g, 'juggle', 6, null, null, 'Juggling practice (6)');
  play('duel_adi', WIN(3, 1, 3, 0));
  g.p.recruit('adi');
  minigame(g, 'juggle', 9, SKILLS.stepover.challenge.goal, 'skill_stepover', 'Step-over challenge: juggle 8 (9)');
  learn(g, 'stepover');
  story(g, 50, 'Story: first teammate');
  football();
  football();
  minigame(g, 'juggle', 12, 10, 'recruit_meiling', "Mei Ling's juggling challenge (12)");
  g.p.recruit('meiling');
  minigame(g, 'juggle', 11, SKILLS.nutmeg.challenge.goal, 'skill_nutmeg', 'Nutmeg challenge: juggle 10 (11)');
  learn(g, 'nutmeg');

  play('match_flats', WIN(5, 1, 2, 1));
  pickupWin();
  story(g, 50, 'Story: the flats respect you');
  minigame(g, 'targets', 45, null, null, 'Target practice (45)');
  story(g, 60, "Story: Danial's favour done");
  g.p.recruit('tembok');
  play('duel_yana', WIN(3, 2, 3, 0));
  learn(g, 'roulette');
  football();
  football();

  play('match_otai', WIN(5, 3, 2, 1));
  story(g, 60, "Story: Uncle Raju's old boots");
  minigame(g, 'targets', 60, 50, 'recruit_kavi', "Kavi's target challenge (60)");
  g.p.recruit('kavi');
  minigame(g, 'targets', 70, SKILLS.powershot.challenge.goal, 'skill_powershot', 'Power shot challenge: 60 pts (70)');
  learn(g, 'powershot');
  pickupWin();
  play('pickup', LOSS(3, 5, 1, 1), `Pickup game loss 3-5 (Lv ${g.state.level})`);
  football();
  football();

  play('match_school', WIN(5, 3, 2, 1));
  minigame(g, 'juggle', 21, SKILLS.rainbow.challenge.goal, 'skill_rainbow', 'Rainbow flick challenge: juggle 20 (21)');
  learn(g, 'rainbow');
  football();
  football();
  football();
  minigame(g, 'targets', 95, SKILLS.curveshot.challenge.goal, 'skill_curveshot', 'Curve shot challenge: 90 pts (95)');
  learn(g, 'curveshot');
  pickupWin();
  minigame(g, 'juggle', 24, null, null, 'Juggling practice (24, record)');
  minigame(g, 'targets', 110, null, null, 'Target practice (110, record)');

  play('match_final', WIN(5, 4, 3, 1));
  story(g, 80, "Story: the scout's invitation");
  const beforeRepeatables = g.state.level;

  // After the story: keep playing for fun until the cap.
  let pickupsAfterStory = 0;
  while (g.state.level < g.p.maxLevel && pickupsAfterStory < 40) {
    pickupWin();
    pickupsAfterStory += 1;
    if (pickupsAfterStory % 3 === 0 && g.state.level < g.p.maxLevel) {
      minigame(g, 'juggle', 18, null, null, 'Juggling practice (18)');
    }
  }
  return { beforeRepeatables, pickupsAfterStory };
}

/* ------------------------------------------------------------------ */
/* 1. The curve                                                        */
/* ------------------------------------------------------------------ */

section('XP curve');
{
  const g = newGame('curve', 'striker', []);
  let total = 0;
  console.log(`${pad('level', 8)}${pad('to next', 10)}${pad('total to reach', 16)}points earned`);
  for (let level = 1; level <= MAX_LEVEL; level++) {
    console.log(`${pad(level, 8)}${pad(level < MAX_LEVEL ? g.p.xpNeeded(level) : '-', 10)}${pad(total, 16)}${POINTS_PER_LEVEL * (level - 1)}`);
    if (level < MAX_LEVEL) total += g.p.xpNeeded(level);
  }
  check(g.p.maxLevel === 10, 'level cap is 10 for this chapter');
  check(XP_TO_NEXT.length >= MAX_LEVEL - 1, 'XP_TO_NEXT covers every level below the cap');
  for (let level = 1; level < MAX_LEVEL - 1; level++) {
    check(g.p.xpNeeded(level + 1) > g.p.xpNeeded(level), `level ${level + 1} costs more than level ${level}`);
  }
  for (const bad of [0, -5, 11, 999, NaN, Infinity]) {
    check(Number.isFinite(g.p.xpNeeded(bad)) && g.p.xpNeeded(bad) > 0, `xpNeeded(${bad}) is a positive number`);
  }
  const lowest = Math.min(...SKILL_IDS.map((id) => SKILLS[id].levelReq));
  const highest = Math.max(...SKILL_IDS.map((id) => SKILLS[id].levelReq));
  check(lowest >= 2 && highest <= 6, `skill requirements run from 2 to 6 (${lowest}..${highest})`);
}

/* ------------------------------------------------------------------ */
/* 2. Career start                                                     */
/* ------------------------------------------------------------------ */

section('Career start');
for (const position of ['striker', 'playmaker', 'defender'] as Position[]) {
  const g = newGame(`start ${position}`, position, []);
  const base = g.state.attributes;
  const avg = ATTRIBUTE_KEYS.reduce((a, k) => a + base[k], 0) / ATTRIBUTE_KEYS.length;
  const bonus = g.p.positionBonus(position);
  const bonusKeys = Object.keys(bonus) as AttributeKey[];
  const eff = g.p.effectiveAttributes();
  console.log(
    `${pad(position, 10)} base ${ATTRIBUTE_KEYS.map((k) => `${k.slice(0, 3)} ${base[k]}`).join('  ')}  avg ${avg.toFixed(1)}   ` +
      `bonus ${bonusKeys.map((k) => `${k} +${bonus[k]}`).join(', ')}   effective ${ATTRIBUTE_KEYS.map((k) => eff[k]).join(' ')}`,
  );
  check(g.state.profile?.position === position, `${position}: profile set`);
  check(g.state.level === 1 && g.state.xp === 0 && g.state.attributePoints === 0, `${position}: starts at level 1 with nothing banked`);
  check(Math.abs(avg - 40) <= 1, `${position}: starting attributes average about 40 (${avg.toFixed(1)})`);
  check(bonusKeys.length >= 2 && bonusKeys.length <= 3, `${position}: the bonus covers two or three attributes`);
  check(bonusKeys.every((k) => (bonus[k] ?? 0) >= 3), `${position}: every bonus is clear (3 or more)`);
  const top = [...ATTRIBUTE_KEYS].sort((a, b) => base[b] - base[a]).slice(0, 2);
  check(top.some((k) => bonusKeys.includes(k)), `${position}: the starting spread leans toward the position`);
  invariants(g, 'start');
}

/* ------------------------------------------------------------------ */
/* 3. Main story only                                                  */
/* ------------------------------------------------------------------ */

section('Route A: main story only, typical play (striker, points into shooting and pace)');
console.log(HEADER);
const mainGame = newGame('main', 'striker', ['shooting', 'pace']);
const mainBeforeFinal = mainRoute(mainGame, TYPICAL);
{
  const s = mainGame.state;
  check(s.level === 7, `main story only ends at level 7 (level ${s.level}, ${mainGame.totalXp} XP)`);
  check(mainGame.firstLevelUpStep !== null && mainGame.firstLevelUpStep <= 2, `first level-up inside the first two steps (step ${mainGame.firstLevelUpStep})`);
  check(mainBeforeFinal >= 6, `main story reaches level 6, the last skill requirement, before the final (level ${mainBeforeFinal})`);
  check(s.level < mainGame.p.maxLevel, 'main story alone does not reach the cap');
  for (const key of mainGame.favourites) {
    const from = START_ATTRIBUTES.striker[key];
    check(s.attributes[key] >= 56 && s.attributes[key] <= 66, `focused ${key} went from ${from} to about 60 (base ${s.attributes[key]})`);
  }
  console.log(`-> level ${s.level}, ${mainGame.totalXp} XP, level ${mainBeforeFinal} before the final, favourites ${mainGame.favourites.map((k) => `${k} ${START_ATTRIBUTES.striker[k]} -> ${s.attributes[k]}`).join(', ')}`);
}

section('Route A bounds: the same story with the least and the most XP a player could take from it');
const leanGame = newGame('main lean', 'defender', ['defending', 'stamina']);
leanGame.quiet = true;
mainRoute(leanGame, LEAN);
const richGame = newGame('main rich', 'playmaker', ['passing', 'dribbling']);
richGame.quiet = true;
mainRoute(richGame, RICH);
console.log(`lean    (3 story rewards of 30, no goals, assists or tricks):  level ${leanGame.state.level}, ${leanGame.totalXp} XP`);
console.log(`typical (5 story rewards, 2 goals and 1 assist a match):       level ${mainGame.state.level}, ${mainGame.totalXp} XP`);
console.log(`rich    (6 rewards of 80, 4 goals, 2 assists, 3000 style each):  level ${richGame.state.level}, ${richGame.totalXp} XP`);
check(leanGame.state.level >= 6 && leanGame.state.level <= 7, `lean main story ends at level 6 or 7 (${leanGame.state.level})`);
check(richGame.state.level >= 7 && richGame.state.level <= 8, `rich main story ends at level 7 or 8 (${richGame.state.level})`);

/* ------------------------------------------------------------------ */
/* 4. Completionist                                                    */
/* ------------------------------------------------------------------ */

section('Route B: completionist (striker, points into shooting, pace and dribbling)');
console.log(HEADER);
const fullGame = newGame('full', 'striker', ['shooting', 'pace', 'dribbling']);
const full = completionistRoute(fullGame, SOME_TRICKS);
{
  const s = fullGame.state;
  check(s.level === fullGame.p.maxLevel, `completionist reaches level ${fullGame.p.maxLevel} (level ${s.level})`);
  check(full.beforeRepeatables >= 8, `one-time side content carries the completionist to level 8 or more by the end of the story (level ${full.beforeRepeatables})`);
  check(full.pickupsAfterStory >= 1 && full.pickupsAfterStory <= 8, `the cap takes a few pickup games after the story, not a grind (${full.pickupsAfterStory})`);
  check(s.unlockedSkills.length === SKILL_IDS.length, 'completionist learned every skill, each at a level that allowed it');
  check(s.recruits.length === RECRUIT_IDS.length, 'completionist recruited all four');
  check(s.collectibles.length === 10, 'completionist found ten old footballs');
  check(fullGame.seen.skills.length === SKILL_IDS.length, "one 'skill:unlocked' per skill");
  check(fullGame.seen.recruits.length === RECRUIT_IDS.length, "one 'recruit:joined' per recruit");
  for (const key of fullGame.favourites) {
    const from = START_ATTRIBUTES.striker[key];
    check(s.attributes[key] >= 56 && s.attributes[key] <= 66, `focused ${key} went from ${from} to about 60 (base ${s.attributes[key]})`);
  }
  console.log(
    `-> level ${s.level}, ${fullGame.totalXp} XP, level ${full.beforeRepeatables} when the story ended, ${full.pickupsAfterStory} pickup games after it, ` +
      `favourites ${fullGame.favourites.map((k) => `${k} ${START_ATTRIBUTES.striker[k]} -> ${s.attributes[k]}`).join(', ')}`,
  );
}

/* ------------------------------------------------------------------ */
/* 4b. Style must not shorten the chapter                              */
/* ------------------------------------------------------------------ */

section('Chapter length: when each level is reached, against the game before style paid');
{
  /** Total XP to reach levels 1 to 10 before matches paid for style. */
  const OLD_TOTALS = [0, 60, 170, 340, 580, 900, 1300, 1780, 2360, 3020];
  const g = newGame('length', 'striker', []);
  const newTotals = OLD_TOTALS.map((_, i) => xpToReach(i + 1, g.p));

  /** Where in a route the total passes `xp`, in steps, a part of a step included. null = never. */
  const stepOf = (totals: number[], xp: number): number | null => {
    for (let i = 0; i < totals.length; i++) {
      const before = i === 0 ? 0 : totals[i - 1];
      if (totals[i] >= xp) return i + (xp - before) / Math.max(1, totals[i] - before);
    }
    return null;
  };
  const run = (route: (game: Game) => void): number[] => {
    const game = newGame('length run', 'striker', ['shooting', 'pace', 'dribbling']);
    game.quiet = true;
    route(game);
    return game.totals;
  };
  const routes: { name: string; end: number; run: (style: StylePlan) => number[] }[] = [
    { name: 'main story', end: 7, run: (style) => run((game) => void mainRoute(game, { ...TYPICAL, style })) },
    { name: 'completionist', end: 10, run: (style) => run((game) => void completionistRoute(game, style)) },
  ];
  for (const r of routes) {
    const plain = r.run(PLAIN);
    const tricks = r.run(SOME_TRICKS);
    console.log(`${r.name}: step at which the level is reached`);
    console.log(`  ${pad('level', 26)}${[2, 3, 4, 5, 6, 7, 8, 9, 10].filter((l) => l <= r.end).map((l) => lpad(l, 7)).join('')}`);
    const row = (label: string, totals: number[], need: number[]): (number | null)[] => {
      const steps = need.slice(1, r.end).map((xp) => stepOf(totals, xp));
      console.log(`  ${pad(label, 26)}${steps.map((s) => lpad(s === null ? '-' : s.toFixed(1), 7)).join('')}`);
      return steps;
    };
    const was = row('before', plain, OLD_TOTALS);
    const now = row('now, some tricks', tricks, newTotals);
    const dry = row('now, no tricks at all', plain, newTotals);
    for (let i = 3; i < was.length; i++) {
      const a = was[i];
      const b = now[i];
      if (a === null || b === null) continue;
      check(Math.abs(1 - b / a) <= 0.05, `${r.name}: level ${i + 2} comes within 5% of where it came before (step ${a.toFixed(1)}, now ${b.toFixed(1)})`);
      const c = dry[i];
      if (c !== null) check(c / a - 1 <= 0.05, `${r.name}: level ${i + 2} is at most 5% later without any tricks (step ${a.toFixed(1)}, now ${c.toFixed(1)})`);
    }
    // The same by XP alone, which no single big step can hide: income against the price of the levels.
    const steps = Math.min(plain.length, tricks.length) - 1;
    const income = tricks[steps] / plain[steps];
    const price = newTotals[r.end - 1] / OLD_TOTALS[r.end - 1];
    const shorter = 1 - price / income;
    console.log(`  income +${((income - 1) * 100).toFixed(1)}%, levels +${((price - 1) * 100).toFixed(1)}%: the same levels take ${(shorter * 100).toFixed(1)}% less play`);
    check(shorter <= 0.05, `${r.name}: the chapter is at most 5% shorter than before (${(shorter * 100).toFixed(1)}%)`);
  }
}

/* ------------------------------------------------------------------ */
/* 5. Award rules                                                      */
/* ------------------------------------------------------------------ */

section('Award rules');
{
  const g = newGame('rules', 'striker', []);
  g.quiet = true;
  g.p.recruit('adi');
  g.p.recruit('meiling');

  // Forfeit pays nothing and fires nothing.
  const eventsBefore = g.seen.changed;
  const forfeit = match(g, 'match_flats', { won: false, gf: 1, ga: 2, goals: 1, assists: 0, forfeited: true });
  check(forfeit.total === 0 && forfeit.lines.length === 1, 'a forfeit pays no XP and says so in one line');
  check(g.seen.changed === eventsBefore, 'a forfeit fires no events');

  // Losses.
  const fought = match(g, 'match_flats', LOSS(3, 5, 1, 0));
  const shutout = match(g, 'match_flats', LOSS(0, 5, 0, 0));
  check(fought.lines[0].xp === FIXTURES.match_flats.xpLose, `a fought loss pays the fixture's xpLose (${fought.lines[0].xp})`);
  check(shutout.total === Math.round(FIXTURES.match_flats.xpLose * MATCH.shutoutLossFactor), `a 0-5 loss pays less (${shutout.total})`);

  // First win, then replays.
  const first = match(g, 'match_flats', WIN(5, 0, 5, 0));
  check(first.lines[0].xp === FIXTURES.match_flats.xpWin, `the first win pays the fixture's xpWin (${first.lines[0].xp})`);
  check(first.lines.length === 3, 'goals and a clean sheet are itemised (no assist line without assists)');
  const withAssist = newGame('rules assist', 'striker', []);
  withAssist.quiet = true;
  const a = match(withAssist, 'match_otai', WIN(5, 2, 2, 2));
  check(a.lines.length === 3 && a.lines[1].xp === 2 * 10 && a.lines[2].xp === 2 * 8, `goals and assists are itemised (${a.lines.map((l) => `${l.label} ${l.xp}`).join(' | ')})`);

  const replay = match(g, 'match_flats', WIN(5, 0, 5, 0));
  check(replay.lines[0].xp === Math.round(FIXTURES.match_flats.xpWin * MATCH.replayFactor), `a replay win pays ${MATCH.replayFactor * 100}% (${replay.lines[0].xp})`);
  check(replay.total < first.total * 0.3, `a perfect replay (${replay.total}) is far below the first win (${first.total})`);
  const replayLoss = match(g, 'match_flats', LOSS(2, 5, 1, 0));
  check(replayLoss.lines[0].xp === Math.round(FIXTURES.match_flats.xpLose * MATCH.replayFactor), `losing a replay is reduced too (${replayLoss.lines[0].xp})`);

  console.log(`first win of Budak Flat, 5-0 with 5 goals: ${first.total} XP   replay of the same: ${replay.total} XP   fought loss: ${fought.total} XP   0-5 loss: ${shutout.total} XP`);

  // Grinding one story match is never the best strategy. Same scoreline in both, and a full-length
  // match in both (the time limit), which flatters the replay: a pickup game is also far easier to win.
  console.log('\nFarming: the best-paying replay against a pickup game, each won 5-3 with 2 goals and 1 assist by you');
  console.log(`${pad('level', 7)}${pad('best replay of a match already won', 40)}${pad('pickup game', 24)}`);
  for (let level = 1; level <= MAX_LEVEL; level++) {
    let bestReplay = 0;
    let bestRate = 0;
    let bestId = '';
    for (const id of Object.keys(FIXTURES)) {
      const fixture = FIXTURES[id];
      if (fixture.kind === 'pickup') continue;
      const probe = newGame(`probe ${id}`, 'striker', []);
      probe.quiet = true;
      probe.state.completedFixtures.push(id);
      const again = createProbe(probe, level).awardMatch({
        fixtureId: id,
        kind: fixture.kind,
        won: true,
        forfeited: false,
        goalsFor: fixture.targetGoals,
        goalsAgainst: fixture.targetGoals - 2,
        playerGoals: fixture.teamSize === 1 ? fixture.targetGoals : 2,
        playerAssists: fixture.teamSize === 1 ? 0 : 1,
        duration: fixture.timeLimit,
      });
      const rate = again.total / (fixture.timeLimit / 60);
      if (rate > bestRate) {
        bestReplay = again.total;
        bestRate = rate;
        bestId = id;
      }
    }
    const farm = newGame(`farm L${level}`, 'striker', []);
    farm.quiet = true;
    farm.state.level = level;
    const pick = farm.p.awardMatch({
      fixtureId: 'pickup',
      kind: 'pickup',
      won: true,
      forfeited: false,
      goalsFor: 5,
      goalsAgainst: 3,
      playerGoals: 2,
      playerAssists: 1,
      duration: FIXTURES.pickup.timeLimit,
    });
    const pickupRate = pick.total / (FIXTURES.pickup.timeLimit / 60);
    console.log(
      `${pad(level, 7)}${pad(`${bestReplay} XP = ${bestRate.toFixed(0)}/min (${bestId})`, 40)}${pad(`${pick.total} XP = ${pickupRate.toFixed(0)}/min`, 24)}`,
    );
    check(pickupRate > bestRate, `level ${level}: a pickup game (${pickupRate.toFixed(0)}/min) pays better than the best replay (${bestRate.toFixed(0)}/min)`);
    check(bestReplay < FIXTURES[bestId].xpWin * 0.3, `level ${level}: the best replay (${bestReplay}) is far under its first win (${FIXTURES[bestId].xpWin})`);

    // Losing on purpose: standing still against an unbeaten story team, 0-5 in about two minutes.
    // A story match worth losing is only open to a player of about its level (4 and up here).
    if (level === 4 || level === 6) {
      const id = level === 4 ? 'match_school' : 'match_final';
      const thrown = newGame(`thrown ${id}`, 'striker', []);
      thrown.quiet = true;
      thrown.state.level = level;
      const lost = thrown.p.awardMatch({ fixtureId: id, kind: 'story', won: false, forfeited: false, goalsFor: 0, goalsAgainst: 5, playerGoals: 0, playerAssists: 0, duration: 120 });
      console.log(`${pad('', 7)}losing ${id} 0-5 on purpose in 2 minutes: ${lost.total} XP = ${(lost.total / 2).toFixed(0)}/min`);
      check(lost.total / 2 < pickupRate, `level ${level}: throwing ${id} (${(lost.total / 2).toFixed(0)}/min) pays less than a pickup game (${pickupRate.toFixed(0)}/min)`);
    }
  }

  // Unknown fixture: still an award, no crash.
  const odd = g.p.awardMatch({ fixtureId: 'not_a_fixture', kind: 'duel', won: true, forfeited: false, goalsFor: 3, goalsAgainst: 1, playerGoals: 3, playerAssists: 0, duration: 90 });
  g.totalXp += odd.total;
  check(odd.total > 0 && odd.lines[0].xp === MATCH.fallback.duel.win, `an unknown fixture falls back to a default award (${odd.total})`);
}

/** A second progression module over the same game, as after a reload with this save. */
function createProbe(g: Game, level: number): ProgressionApi {
  g.state.level = level;
  const events = createEvents();
  return createProgression({ state: g.state, events } as unknown as GameContext);
}

section('Style and the three sets of rules');
{
  const POINTS = [20, 100, 150, 300, 500, 800, 1500, 2000, 2500, 6000];
  console.log(`${pad('style points', 30)}${POINTS.map((p) => lpad(p, 6)).join('')}`);
  console.log(`${pad('share of the base', 30)}${POINTS.map((p) => lpad(`${(styleShare(p) * 100).toFixed(1)}%`, 6)).join('')}`);
  const styleXp = (fixtureId: string, sc: Score): number => {
    const g = newGame('style', 'striker', []);
    g.quiet = true;
    const award = match(g, fixtureId, sc);
    const line = award.lines.find((l) => l.label === LABELS.style(Math.floor(sc.style ?? 0)));
    check((line?.xp ?? 0) >= 0 && award.lines.every((l, i) => i === 0 || l.xp > 0), `${fixtureId}: no bonus line of 0 XP`);
    return line?.xp ?? 0;
  };
  for (const [label, id, sc] of [
    ['Budak Flat won (140)', 'match_flats', WIN(5, 3, 2, 1)],
    ['Budak Flat lost (50)', 'match_flats', LOSS(3, 5, 1, 1)],
    ['Geng Besi won (420)', 'match_final', WIN(5, 3, 2, 1)],
    ['Geng Besi lost (120)', 'match_final', LOSS(3, 5, 1, 1)],
    ['Panna Rules won (80)', 'pickup_panna', { ...WIN(13, 7, 2, 1), rules: 'panna' }],
    ['Last Man Standing won (80)', 'pickup_lastman', { ...WIN(3, 2, 2, 1), rules: 'lastman' }],
  ] as [string, string, Score][]) {
    console.log(`${pad(label, 30)}${POINTS.map((style) => lpad(`+${styleXp(id, { ...sc, style })}`, 6)).join('')}`);
  }

  check(styleShare(0) === 0 && styleShare(-50) === 0 && styleShare(NaN) === 0, 'no style, no share');
  check(Math.abs(styleShare(2500) - 0.25) < 1e-9 && styleShare(1e9) === styleShare(2500), 'the share is 25% at 2500 points and stays there');
  for (let p = 100; p <= 2400; p += 100) {
    const step = styleShare(p + 100) - styleShare(p);
    check(step > 0 && step < styleShare(p) - styleShare(p - 100), `the share still rises at ${p} points, but less steeply`);
  }
  check(styleXp('match_flats', { ...WIN(5, 3, 2, 1), style: 0 }) === 0, 'no style line without style');
  check(styleXp('match_flats', WIN(5, 3, 2, 1)) === 0, 'no style line when the result says nothing about style');

  for (const id of Object.keys(FIXTURES)) {
    const fixture = FIXTURES[id];
    const rules = fixture.rules;
    const fresh = (sc: Score): XpAward => {
      const g = newGame(`style ${id}`, 'striker', []);
      g.quiet = true;
      return match(g, id, { rules, ...sc });
    };
    const target = fixture.targetGoals;
    const gone = fresh({ won: false, gf: 2, ga: 1, goals: 2, assists: 0, forfeited: true, style: 3000 });
    check(gone.total === 0 && gone.lines.length === 1, `${id}: a forfeit pays nothing, whatever the style`);

    // The plainest win against the best defeat there can be: one short, every goal yours, all the style.
    const plain = fresh(WIN(target, target - 1, 0, 0));
    const showy = fresh({ ...LOSS(target - 1, target, target - 1, 0), style: 9999 });
    check(showy.total < plain.total * 0.65, `${id}: the showiest defeat (${showy.total}) pays far less than the plainest win (${plain.total})`);

    // A score of 0 means no goal, whether the score counts goals or points.
    const blank = fresh(LOSS(0, target, 0, 0));
    check(blank.lines[0].label === LABELS.heavyLoss && blank.total === Math.round(fixture.xpLose * MATCH.shutoutLossFactor), `${id}: losing without a goal pays half (${blank.total})`);
    const one = fresh(LOSS(1, target, 1, 0));
    check(one.lines[0].label === LABELS.loss && one.lines[0].xp === fixture.xpLose, `${id}: one goal is enough for the whole consolation (${one.lines[0].xp})`);
    const clean = fresh(WIN(target, 0, 0, 0));
    check(clean.lines.length === 2 && clean.lines[1].label === LABELS.cleanWin, `${id}: conceding nothing is a clean sheet`);
    check(fresh(WIN(target, 1, 0, 0)).lines.length === 1, `${id}: conceding once is not`);
    const many = fresh(WIN(target + 4, 1, 12, 0));
    check(many.lines[1].xp === MATCH.goalCap * Math.round(fixture.xpWin * MATCH.goalBonus), `${id}: twelve goals pay like ${MATCH.goalCap}`);
  }

  // Points are not goals: 14 points out of two goals pay for two goals.
  const g = newGame('panna', 'striker', []);
  g.quiet = true;
  const panna = match(g, 'pickup_panna', { ...WIN(14, 3, 2, 1), rules: 'panna', style: 2500 });
  console.log(`\nPanna Rules, 14-3 with two goals: ${panna.lines.map((l) => `${l.label} ${l.xp}`).join(' | ')}`);
  check(panna.lines.map((l) => l.label).join('|') === ['Panna Rules won', LABELS.goals(2), LABELS.assists(1), LABELS.style(2500)].join('|'), 'Panna Rules pays for goals, not points');
  check(panna.lines[1].xp === 2 * 4 && panna.lines[3].xp === 20, `Panna Rules: two goals ${panna.lines[1].xp}, 2500 style ${panna.lines[3].xp}`);
  const last = match(g, 'pickup_lastman', { ...WIN(3, 2, 1, 1), style: 600 });
  console.log(`Last Man Standing, 3-2: ${last.lines.map((l) => `${l.label} ${l.xp}`).join(' | ')}`);
  check(last.lines[0].label === 'Last Man Standing won', 'the rules come from the fixture when the result does not name them');
  const odd = match(g, 'pickup', { ...WIN(5, 3, 0, 0), rules: 'toString' as MatchRules });
  check(odd.lines[0].label === LABELS.win.pickup, 'unknown rules count as an ordinary match');
}

section('Minigame rules');
{
  const g = newGame('minigames', 'striker', []);
  g.quiet = true;
  const j = MINIGAME.byKind.juggle;
  const t = MINIGAME.byKind.targets;

  console.log(`${pad('juggling touches', 18)}${[5, 10, 15, 20, 25, 40].map((s) => lpad(s, 5)).join('')}`);
  console.log(`${pad('practice XP', 18)}${[5, 10, 15, 20, 25, 40].map((s) => lpad(Math.min(j.practiceCap, Math.round(s * j.xpPerPoint)), 5)).join('')}`);
  console.log(`${pad('target points', 18)}${[30, 60, 90, 120, 150, 300].map((s) => lpad(s, 5)).join('')}`);
  console.log(`${pad('practice XP', 18)}${[30, 60, 90, 120, 150, 300].map((s) => lpad(Math.min(t.practiceCap, Math.round(s * t.xpPerPoint)), 5)).join('')}`);

  const firstRun = minigame(g, 'juggle', 6, null, null, 'first juggle');
  check(firstRun.total === 6 + 12, `a first run of 6 pays practice and a record (${firstRun.total})`);
  const failed = minigame(g, 'juggle', 5, 8, 'c1', 'failed challenge');
  check(failed.total === 5 && failed.lines.length === 1, `a failed challenge pays practice only (${failed.total})`);
  const passed = minigame(g, 'juggle', 9, 8, 'c1', 'passed challenge');
  check(passed.lines.some((l) => l.xp === MINIGAME.challengeBonus), `passing a challenge pays the bonus (${passed.total})`);
  check(passed.total > failed.total + MINIGAME.challengeBonus, 'passing pays more than failing');
  const again = minigame(g, 'juggle', 9, 8, 'c1', 'retry of a passed challenge');
  check(again.total === 9, `retrying a passed challenge pays practice only (${again.total})`);
  const other = minigame(g, 'juggle', 9, 8, 'c2', 'a different challenge');
  check(other.lines.some((l) => l.xp === MINIGAME.challengeBonus), 'a different challenge pays its own bonus');
  const free = minigame(g, 'juggle', 9, null, null, 'free play');
  check(free.total === 9, 'free play is always "passed" but pays no challenge bonus');

  const huge = minigame(g, 'juggle', 9999, 20, 'c3', 'absurd juggle');
  check(huge.total <= j.practiceCap + MINIGAME.challengeBonus + MINIGAME.recordCap, `a juggling award is capped (${huge.total})`);
  const hugeT = minigame(g, 'targets', 99999, 90, 'c4', 'absurd targets');
  check(hugeT.total <= t.practiceCap + MINIGAME.challengeBonus + MINIGAME.recordCap, `a targets award is capped (${hugeT.total})`);
  const weird = g.p.awardMinigame({ kind: 'juggle', score: NaN, goal: null, challengeId: null, passed: true, quit: false, best: false });
  check(weird.total === 0, 'a broken score pays nothing and does not crash');
  const quit = g.p.awardMinigame({ kind: 'targets', score: 80, goal: 60, challengeId: 'c5', passed: true, quit: true, best: false });
  check(quit.total === 0, 'a quit run pays nothing');

  // Creeping a record up one touch at a time earns no more than the improvement is worth.
  const creep = newGame('creep', 'striker', []);
  creep.quiet = true;
  minigame(creep, 'juggle', 5, null, null, 'start');
  let recordXp = 0;
  for (let score = 6; score <= 25; score++) {
    const run = minigame(creep, 'juggle', score, null, null, `creep ${score}`);
    recordXp += run.total - Math.min(j.practiceCap, score);
  }
  check(recordXp <= 20 * j.recordXpPerPoint, `creeping a record from 5 to 25 pays ${recordXp} record XP, no more than the improvement`);

  // A record is judged against the save after a reload.
  const saved = newGame('reload', 'striker', []);
  saved.quiet = true;
  minigame(saved, 'targets', 80, null, null, 'first targets');
  const afterReload = createProbe(saved, saved.state.level);
  saved.state.records.bestTargets = 100; // main writes the record before it asks for the award
  const better = afterReload.awardMinigame({ kind: 'targets', score: 100, goal: null, challengeId: null, passed: true, quit: false, best: true });
  check(
    better.lines.length === 2 && better.lines[1].xp === Math.round(20 * t.recordXpPerPoint),
    `a record after a reload pays for the improvement only (${better.lines.map((l) => `${l.label} ${l.xp}`).join(' | ')})`,
  );

  const c = newGame('collectibles', 'striker', []);
  c.quiet = true;
  const one = collect(c, 'ball_a');
  check(one.total === COLLECTIBLE_XP, `an old football pays a flat ${COLLECTIBLE_XP} XP`);
  const dup = c.p.awardCollectible('ball_a');
  check(dup.total === 0, 'the same football is not paid twice in a session');
}

/* ------------------------------------------------------------------ */
/* 6. Points, position, skills                                         */
/* ------------------------------------------------------------------ */

section('Attribute points and retraining');
{
  const g = newGame('points', 'striker', []);
  g.quiet = true;
  check(g.p.pointValue === POINT_VALUE, `one point adds ${POINT_VALUE}`);
  check(g.p.spendPoint('pace') === false, 'no points, no spend');
  check(g.p.retrainPosition('defender') === false, 'cannot pay for a retrain at level 1');
  story(g, 60, 'to level 2');
  check(g.state.attributePoints === POINTS_PER_LEVEL, `a level-up grants ${POINTS_PER_LEVEL} points`);
  check(g.p.spendPoint('speed' as AttributeKey) === false, 'an unknown attribute is refused');

  const baseBefore = { ...g.state.attributes };
  check(g.p.retrainPosition('striker') === false, 'retraining to the same position is refused');
  check(g.p.retrainPosition('keeper' as Position) === false, 'an unknown position is refused');
  check(g.p.retrainPosition('defender') === true, 'retraining works once there is a point to pay');
  g.retrainPoints += RETRAIN.costPoints;
  check(g.state.attributePoints === POINTS_PER_LEVEL - RETRAIN.costPoints, `retraining costs ${RETRAIN.costPoints} unspent point`);
  check(ATTRIBUTE_KEYS.every((k) => g.state.attributes[k] === baseBefore[k]), 'retraining leaves the base attributes alone');
  check(g.p.effectiveAttributes().defending === baseBefore.defending + 8, 'the new position bonus applies at once');
  check(g.p.effectiveAttributes().shooting === baseBefore.shooting, 'the old position bonus is gone');
  check(g.p.playerMember().position === 'defender', 'the team member shows the new position');
  invariants(g, 'after retrain');

  check(g.p.spendPoint('defending') && g.p.spendPoint('defending'), 'the remaining points can be spent');
  g.spentPoints += 2;
  check(g.p.retrainPosition('playmaker') === false, 'no unspent point, no retrain (below the cap)');
  invariants(g, 'points spent');

  // At the cap there are no more points to earn, so it is free.
  story(g, 99999, 'to the cap');
  check(g.state.level === MAX_LEVEL && g.state.xp === 0, 'a huge award stops at the cap with an empty bar');
  while (g.state.attributePoints > 0) {
    g.p.spendPoint('stamina');
    g.spentPoints += 1;
  }
  check(g.p.retrainPosition('playmaker') === true, 'retraining is free at the level cap');
  const capped = g.p.addXp(500, 'after the cap');
  g.totalXp += capped.total;
  check(capped.levelAfter === MAX_LEVEL && g.state.xp === 0 && capped.pointsGained === 0, 'XP at the cap changes nothing');
  invariants(g, 'at the cap');

  // An attribute never passes ATTR_MAX.
  const m = newGame('max attr', 'striker', []);
  m.quiet = true;
  m.state.attributes.shooting = 98;
  m.state.attributePoints = 3;
  check(m.p.spendPoint('shooting') && m.state.attributes.shooting === ATTR_MAX, 'a point near the top stops at ATTR_MAX');
  check(m.p.spendPoint('shooting') === false && m.state.attributePoints === 2, 'a capped attribute refuses the point and keeps it');
  check(m.p.effectiveAttributes().shooting === ATTR_MAX, 'the position bonus cannot push past ATTR_MAX');

  for (const bad of [0, -20, NaN, Infinity]) {
    const r = m.p.addXp(bad, 'bad');
    check(r.total === 0 && m.state.xp >= 0, `addXp(${bad}) adds nothing`);
  }
}

section('Skills');
{
  const g = newGame('skills', 'playmaker', []);
  g.quiet = true;
  check(SKILL_IDS.every((id) => !g.p.canLearnSkill(id)), 'nothing can be learned at level 1');
  for (const id of SKILL_IDS) {
    const probe = newGame(`skill ${id}`, 'striker', []);
    probe.quiet = true;
    probe.state.level = SKILLS[id].levelReq - 1;
    check(!probe.p.canLearnSkill(id), `${id}: not at level ${SKILLS[id].levelReq - 1}`);
    probe.state.level = SKILLS[id].levelReq;
    check(probe.p.canLearnSkill(id), `${id}: yes at level ${SKILLS[id].levelReq}`);
  }
  check(g.p.canLearnSkill('backheel' as SkillId) === false, 'an unknown skill cannot be learned');
  g.p.unlockSkill('backheel' as SkillId);
  check(g.state.unlockedSkills.length === 0, 'an unknown skill is not added');
  g.p.equipSkill('roulette');
  check(g.state.equippedSkill === null, 'a locked skill cannot be equipped');

  g.p.unlockSkill('stepover');
  check(g.state.equippedSkill === 'stepover', 'the first skill is equipped automatically');
  g.p.unlockSkill('roulette');
  g.p.unlockSkill('powershot');
  g.p.unlockSkill('roulette');
  check(g.state.unlockedSkills.length === 3 && g.seen.skills.length === 3, "unlocking twice adds once and fires 'skill:unlocked' once");
  check(g.state.equippedSkill === 'stepover', 'a later skill does not replace the equipped one');
  g.p.equipSkill('powershot');
  check(g.p.playerMember().skills.join(',') === 'powershot,stepover,roulette', `the equipped skill comes first (${g.p.playerMember().skills.join(',')})`);
  g.p.equipSkill(null);
  check(g.state.equippedSkill === null && g.p.playerMember().skills.length === 3, 'unequipping keeps the skills');
  invariants(g, 'skills');
}

/* ------------------------------------------------------------------ */
/* 7. Squad                                                            */
/* ------------------------------------------------------------------ */

section('Squad');
{
  const g = newGame('squad', 'defender', []);
  g.quiet = true;
  const ids = (team: { id: string }[]): string => team.map((m) => m.id).join(',');

  check(g.p.buildTeam(3).length === 1 && g.p.buildTeam(1)[0].isPlayer, 'alone, the team is just the user');
  g.p.recruit('nobody');
  check(g.state.recruits.length === 0 && g.seen.recruits.length === 0, 'an unknown recruit is ignored');
  g.p.recruit('adi');
  g.p.recruit('adi');
  check(g.state.recruits.length === 1 && g.seen.recruits.length === 1, "recruiting twice adds once and fires 'recruit:joined' once");
  check(ids(g.state.lineup.map((id) => ({ id }))) === 'adi', 'the first recruit fills a lineup slot');
  g.p.recruit('meiling');
  g.p.recruit('tembok');
  g.p.recruit('kavi');
  check(g.state.lineup.join(',') === 'adi,meiling', 'the first two recruits start; later ones wait on the bench');
  check(g.p.squad().length === 4 && g.p.squad().every((m) => !m.isPlayer), 'the squad is every recruit, never the user');

  g.p.setLineup(['kavi', 'kavi', 'nobody', 'tembok', 'adi']);
  check(g.state.lineup.join(',') === 'kavi,tembok', `setLineup drops duplicates, strangers and extras (${g.state.lineup.join(',')})`);
  check(ids(g.p.buildTeam(3)) === 'player,kavi,tembok', `the team is the user, then the lineup (${ids(g.p.buildTeam(3))})`);
  check(ids(g.p.buildTeam(2)) === 'player,kavi' && ids(g.p.buildTeam(1)) === 'player', 'the team is cut to the team size');
  g.p.setLineup(['meiling']);
  check(ids(g.p.buildTeam(3)) === 'player,meiling,adi', `a short lineup is filled from the other recruits (${ids(g.p.buildTeam(3))})`);
  g.p.setLineup([]);
  check(ids(g.p.buildTeam(3)) === 'player,adi,meiling', 'an empty lineup is filled in joining order');
  g.p.setLineup('adi' as unknown as string[]);
  check(g.state.lineup.length === 0, 'a lineup that is not a list is treated as empty');
  invariants(g, 'squad');

  const me = g.p.playerMember();
  check(me.isPlayer && me.name === 'Aiman' && me.position === 'defender', 'the user is a team member with their own name and position');
  check(ATTRIBUTE_KEYS.every((k) => me.attributes[k] === g.p.effectiveAttributes()[k]), 'the user plays with effective attributes');
  const stand = g.p.recruitMember('nobody');
  check(!stand.isPlayer && ATTRIBUTE_KEYS.every((k) => Number.isInteger(stand.attributes[k])), 'an unknown recruit id gives a stand-in, not a crash');

  console.log('Recruits by user level (average of six attributes, then the two signature attributes):');
  for (const id of RECRUIT_IDS) {
    const cells: string[] = [];
    for (const level of [1, 4, 7, 10]) {
      g.state.level = level;
      const m = g.p.recruitMember(id);
      const avg = ATTRIBUTE_KEYS.reduce((a, k) => a + m.attributes[k], 0) / 6;
      const top = [...ATTRIBUTE_KEYS].sort((a, b) => RECRUITS[id].attributes[b] - RECRUITS[id].attributes[a]).slice(0, 2);
      cells.push(`L${level}: ${avg.toFixed(1)} (${top.map((k) => `${k.slice(0, 3)} ${m.attributes[k]}`).join(', ')})`);
      check(ATTRIBUTE_KEYS.every((k) => m.attributes[k] >= ATTR_MIN && m.attributes[k] <= ATTR_MAX && Number.isInteger(m.attributes[k])), `${id} at level ${level}: attributes inside bounds`);
      if (level === 1) check(ATTRIBUTE_KEYS.every((k) => m.attributes[k] === RECRUITS[id].attributes[k]), `${id} at level 1 is exactly the cast data`);
      if (level === 10) check(avg >= 50 && avg <= 60, `${id} at level 10 keeps pace with the final opponents (average ${avg.toFixed(1)})`);
    }
    g.state.level = 1;
    console.log(`  ${pad(RECRUITS[id].name, 9)} ${cells.join('   ')}`);
  }
}

/* ------------------------------------------------------------------ */
/* 8. Damaged and old saves                                            */
/* ------------------------------------------------------------------ */

section('Damaged saves');
{
  const bad = defaultState();
  const raw = bad as unknown as Record<string, unknown>;
  bad.profile = { name: '', skinTone: 1, hairStyle: 'short', hairColor: 1, kitColor: 1, position: 'goalkeeper' as Position };
  bad.level = 42;
  bad.xp = -300;
  bad.attributePoints = -2;
  raw.attributes = { pace: 500, shooting: -4, passing: NaN, dribbling: 'fast', defending: 40.6 };
  raw.unlockedSkills = ['stepover', 'stepover', 'moonwalk', 7];
  raw.equippedSkill = 'moonwalk';
  raw.recruits = ['adi', 'ghost', 'adi', null, 'kavi', 'toString'];
  raw.lineup = ['ghost', 'meiling', 'kavi', 'kavi', 'adi'];
  raw.completedFixtures = ['match_flats', 12, 'old_fixture'];
  raw.records = undefined;

  let threw = '';
  try {
    const g = newGame('damaged', 'striker', [], bad);
    g.quiet = true;
    const p = g.p;
    const s = g.state;
    check(s.level === MAX_LEVEL && s.xp === 0, `a level beyond the cap is pulled back to ${MAX_LEVEL}`);
    check(s.attributePoints === 0, 'negative points become 0');
    check(ATTRIBUTE_KEYS.every((k) => Number.isInteger(s.attributes[k]) && s.attributes[k] >= ATTR_MIN && s.attributes[k] <= ATTR_MAX), `broken attributes are repaired (${ATTRIBUTE_KEYS.map((k) => s.attributes[k]).join(' ')})`);
    check(s.unlockedSkills.join(',') === 'stepover' && s.equippedSkill === null, 'unknown and repeated skills are dropped');
    check(s.recruits.join(',') === 'adi,kavi', `unknown and repeated recruits are dropped (${s.recruits.join(',')})`);
    check(s.lineup.join(',') === 'kavi,adi', `the lineup keeps only recruits (${s.lineup.join(',')})`);
    check(s.profile?.position === 'striker', 'an unknown position falls back to striker');

    // Every method still works.
    p.xpNeeded(s.level);
    p.effectiveAttributes();
    p.playerMember();
    p.squad();
    p.buildTeam(3);
    p.buildTeam(7 as 3);
    p.recruitMember('ghost');
    p.positionBonus('goalkeeper' as Position);
    p.canLearnSkill('roulette');
    p.unlockSkill('roulette');
    p.equipSkill('roulette');
    p.setLineup(['ghost', 'adi']);
    p.spendPoint('pace');
    p.retrainPosition('defender');
    p.recruit('tembok');
    p.awardCollectible('x');
    p.addXp(100, 'after the cap');
    p.awardMatch({ fixtureId: 'match_flats', kind: 'story', won: true, forfeited: false, goalsFor: 5, goalsAgainst: 0, playerGoals: NaN, playerAssists: -3, duration: 100 });
    p.awardMinigame({ kind: 'bowling' as MinigameKind, score: 12, goal: null, challengeId: null, passed: true, quit: false, best: true });
    check(p.playerMember().name === 'You', 'an empty name shows as "You"');
    check(s.level === MAX_LEVEL && s.xp === 0, 'still at the cap afterwards');
    check(s.lineup.every((id) => s.recruits.includes(id)) && s.lineup.length <= 2, 'the lineup is still valid afterwards');

    // The state is hit again mid-session (another module writes something odd).
    s.lineup.push('ghost', 'adi', 'adi');
    s.level = -3;
    p.setLineup(s.lineup.slice());
    check(s.lineup.every((id) => s.recruits.includes(id)) && new Set(s.lineup).size === s.lineup.length && s.lineup.length <= 2, 'a lineup damaged mid-session is repaired on the next change');
    check(s.level === 1, 'a level below 1 is pulled back to 1');

    // A replay is recognised from the save after a reload.
    const replayAfterReload = p.awardMatch({ fixtureId: 'match_flats', kind: 'story', won: true, forfeited: false, goalsFor: 5, goalsAgainst: 2, playerGoals: 0, playerAssists: 0, duration: 100 });
    check(replayAfterReload.lines[0].xp === Math.round(FIXTURES.match_flats.xpWin * MATCH.replayFactor), 'a fixture won in the save counts as a replay');
  } catch (err) {
    threw = err instanceof Error ? (err.stack ?? err.message) : String(err);
  }
  check(threw === '', `a damaged save never throws${threw ? `: ${threw}` : ''}`);

  // No profile at all (a call before the creator).
  let threwEmpty = '';
  try {
    const events = createEvents();
    const empty = defaultState();
    const p = createProgression({ state: empty, events } as unknown as GameContext);
    check(p.playerMember().isPlayer && p.buildTeam(3).length === 1, 'without a profile the user is still a valid team member');
    check(p.retrainPosition('defender') === false, 'without a profile there is nothing to retrain');
    p.effectiveAttributes();
  } catch (err) {
    threwEmpty = err instanceof Error ? err.message : String(err);
  }
  check(threwEmpty === '', `no profile never throws${threwEmpty ? `: ${threwEmpty}` : ''}`);
}

/* ------------------------------------------------------------------ */
/* 9. Every position, same invariants                                  */
/* ------------------------------------------------------------------ */

section('Both routes again for every position (invariants only)');
for (const position of ['striker', 'playmaker', 'defender'] as Position[]) {
  const bonusKeys = Object.keys(START_ATTRIBUTES[position]) as AttributeKey[];
  const favourites = [...bonusKeys].sort((a, b) => START_ATTRIBUTES[position][b] - START_ATTRIBUTES[position][a]);
  const a = newGame(`main ${position}`, position, favourites.slice(0, 2));
  a.quiet = true;
  mainRoute(a, TYPICAL);
  const b = newGame(`full ${position}`, position, favourites.slice(0, 3));
  b.quiet = true;
  completionistRoute(b, SOME_TRICKS);
  const show = (g: Game): string => g.favourites.map((k) => `${k} ${START_ATTRIBUTES[position][k]} -> ${g.state.attributes[k]}`).join(', ');
  console.log(`${pad(position, 10)} main: level ${a.state.level} (${show(a)})   completionist: level ${b.state.level} (${show(b)})`);
  check(a.state.level === 7, `${position}: main story ends at level 7`);
  check(b.state.level === MAX_LEVEL, `${position}: completionist reaches the cap`);
  for (const g of [a, b]) {
    for (const key of g.favourites) {
      check(g.state.attributes[key] >= 52 && g.state.attributes[key] <= 68, `${g.name}: favourite ${key} ends near 60 (${g.state.attributes[key]})`);
    }
  }
}

/* ------------------------------------------------------------------ */
/* Result                                                              */
/* ------------------------------------------------------------------ */

section('Result');
if (failures.length === 0) {
  console.log(`All ${checks} checks passed.`);
} else {
  console.log(`${failures.length} of ${checks} checks FAILED:`);
  for (const f of failures) console.log(`  - ${f}`);
  process.exitCode = 1;
}
