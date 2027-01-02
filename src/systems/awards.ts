/**
 * KAKI BOLA — award calculators. Owned by the Systems department.
 *
 * Pure functions: a result goes in, itemised XP lines come out. Nothing here touches the
 * game state or the event bus; index.ts applies the lines. Every number comes from
 * balance.ts.
 */
import type { FixtureDef, MatchResult, MatchRules, MinigameResult } from '../core/contracts';
import { RULES } from '../data/rules';
import { LABELS, MATCH, MINIGAME } from './balance';

export interface AwardLine {
  label: string;
  xp: number;
}

/** A whole number of at least 0. Anything that is not a finite number counts as 0. */
function count(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
}

/** The rules the match was played by. Anything unknown counts as an ordinary match. */
function rulesOf(result: MatchResult, fixture: FixtureDef | undefined): MatchRules {
  const rules = result.rules ?? fixture?.rules ?? 'goals';
  return Object.prototype.hasOwnProperty.call(RULES, rules) ? rules : 'goals';
}

/** What a number of style points is worth, as a share of the match's base XP. */
export function styleShare(points: number): number {
  const filled = Math.min(1, count(points) / MATCH.styleFull);
  return MATCH.styleBonus * (1 - Math.pow(1 - filled, MATCH.styleCurve));
}

export interface MatchAwardInput {
  result: MatchResult;
  /** undefined when the fixture id is not in src/data/fixtures.ts. */
  fixture: FixtureDef | undefined;
  /** The user's level when the match ended. */
  level: number;
  /** True when this fixture had been won before this match. */
  alreadyWon: boolean;
}

/**
 * XP lines for a finished match. The first line is always the base line
 * (win, defeat, replay or forfeit); bonus lines follow.
 *
 * The scores in a result are goals, except in Panna Rules, where they are points. Points are
 * only ever paid out by a goal, and a goal pays at least one, so a score of 0 means the same
 * in every mode: that side never scored. Those are the only questions asked of the scores
 * here. How many goals somebody scored comes from `playerGoals`, which counts goals in every
 * mode.
 */
export function matchLines(input: MatchAwardInput): AwardLine[] {
  const { result, fixture, level, alreadyWon } = input;
  if (result.forfeited) return [{ label: LABELS.forfeit, xp: 0 }];

  const kind = fixture?.kind ?? result.kind;
  const fallback = MATCH.fallback[kind] ?? MATCH.fallback.pickup;
  const xpWin = fixture ? fixture.xpWin : fallback.win;
  const xpLose = fixture ? fixture.xpLose : fallback.lose;
  const won = result.won === true;
  const replay = kind !== 'pickup' && alreadyWon;
  const rules = rulesOf(result, fixture);

  let base = won ? xpWin : xpLose;
  let label = won ? (LABELS.win[kind] ?? LABELS.win.story) : LABELS.loss;
  if (won && kind === 'pickup' && rules !== 'goals') label = LABELS.pickupRulesWin(rules);
  if (replay) {
    base *= MATCH.replayFactor;
    label = won ? LABELS.replayWin : LABELS.replayLoss;
  }
  if (!won && count(result.goalsFor) === 0) {
    base *= MATCH.shutoutLossFactor;
    if (!replay) label = LABELS.heavyLoss;
  }
  base = count(Math.round(base));

  const lines: AwardLine[] = [{ label, xp: base }];

  // Pickup opponents scale with the user's level (main does that), so the reward does too.
  let value = base;
  if (kind === 'pickup' && level > 1) {
    const extra = count(Math.round(base * MATCH.pickupLevelScale * (level - 1)));
    if (extra > 0) {
      lines.push({ label: LABELS.pickupLevel(level), xp: extra });
      value += extra;
    }
  }
  if (value <= 0) return lines;

  const goals = Math.min(count(result.playerGoals), MATCH.goalCap);
  if (goals > 0) {
    lines.push({ label: LABELS.goals(goals), xp: goals * Math.max(1, Math.round(value * MATCH.goalBonus)) });
  }
  const assists = Math.min(count(result.playerAssists), MATCH.assistCap);
  if (assists > 0) {
    lines.push({
      label: LABELS.assists(assists),
      xp: assists * Math.max(1, Math.round(value * MATCH.assistBonus)),
    });
  }
  if (won && count(result.goalsAgainst) === 0) {
    lines.push({ label: LABELS.cleanWin, xp: Math.max(1, Math.round(value * MATCH.cleanWinBonus)) });
  }
  const style = count(result.style);
  const styleXp = count(Math.round(value * styleShare(style)));
  if (styleXp > 0) lines.push({ label: LABELS.style(style), xp: styleXp });
  return lines;
}

export interface MinigameAwardInput {
  result: MinigameResult;
  /** The personal best before this run. null when it is not known. */
  previousBest: number | null;
  /** True when the pass bonus of this challenge has already been paid. */
  challengePaid: boolean;
}

/**
 * XP lines for a finished minigame run. The first line is always the practice line.
 * `paysChallenge` tells the caller to remember that this challenge has now been paid.
 */
export function minigameLines(input: MinigameAwardInput): { lines: AwardLine[]; paysChallenge: boolean } {
  const { result, previousBest, challengePaid } = input;
  if (result.quit) return { lines: [{ label: LABELS.quit, xp: 0 }], paysChallenge: false };

  const kind = result.kind === 'targets' ? 'targets' : 'juggle';
  const cfg = MINIGAME.byKind[kind];
  const score = count(result.score);

  const lines: AwardLine[] = [
    {
      label: LABELS.practice[kind](score),
      xp: Math.min(cfg.practiceCap, count(Math.round(score * cfg.xpPerPoint))),
    },
  ];

  const isChallenge = typeof result.goal === 'number';
  const paysChallenge = isChallenge && result.passed === true && !challengePaid;
  if (paysChallenge) lines.push({ label: LABELS.challenge, xp: MINIGAME.challengeBonus });

  if (result.best === true && score > 0) {
    const improvement = previousBest === null ? 0 : score - previousBest;
    const xp = Math.round(improvement * cfg.recordXpPerPoint);
    lines.push({
      label: LABELS.record,
      xp: Math.min(MINIGAME.recordCap, Math.max(MINIGAME.recordMin, count(xp))),
    });
  }
  return { lines, paysChallenge };
}
