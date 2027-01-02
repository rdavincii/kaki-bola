/**
 * KAKI BOLA — progression balance. Owned by the Systems department.
 *
 * Every tuning number of the progression lives in this file. The logic in index.ts and
 * awards.ts reads these values and holds no numbers of its own, so a designer can retune
 * the chapter here without reading the logic.
 *
 * After changing anything, run the pacing proof:
 *   npx tsx scripts/systems/pacing.ts
 * It simulates a main-story-only career and a completionist career and fails loudly when
 * a pacing target or an invariant no longer holds.
 */
import type { Attributes, FixtureKind, MatchRules, MinigameKind, Position } from '../core/contracts';
import { RULES } from '../data/rules';

/* ------------------------------------------------------------------ */
/* Levels and XP                                                       */
/* ------------------------------------------------------------------ */

/** Level cap of chapter 1. Raise it (and extend XP_TO_NEXT) when chapter 2 arrives. */
export const MAX_LEVEL = 10;

/**
 * XP_TO_NEXT[level - 1] = XP needed to go from `level` to `level + 1`.
 *
 * Intent:
 * - Level 2 costs 60 XP so the first level-up lands in the first few minutes (one story
 *   reward plus the first duel or minigame).
 * - The steps grow by 50 to 100 each time, so every level takes a bit longer than the last
 *   while the bigger story matches (140, 200, 280, 420 XP) still feel like a jump.
 * - Total to level 7 is 1360 and to level 8 is 1875: a main-story-only career earns about
 *   1800 XP and so finishes inside level 7. It reaches level 6 (the last skill requirement)
 *   before the final.
 * - Total to level 10 is 3195: only a player who also does the side content gets there.
 * - The steps from level 3 up are 4 to 8% longer than they were before matches paid for
 *   style. An ordinary player earns 6 to 8% more XP from style, so the chapter takes the
 *   same time as before, give or take a few percent, with or without tricks.
 */
export const XP_TO_NEXT: readonly number[] = [60, 110, 180, 250, 335, 425, 515, 610, 710];

/* ------------------------------------------------------------------ */
/* Attributes                                                          */
/* ------------------------------------------------------------------ */

/**
 * Attribute points granted per level-up.
 * Intent: 3 points is enough to feel a choice (one attribute three times, or spread) and
 * gives 18 points at level 7 and 27 at level 10.
 */
export const POINTS_PER_LEVEL = 3;

/**
 * How much one point adds to a base attribute.
 * Intent: with 3 points per level, a focused player puts +18 on two favourites by level 7
 * or on three favourites by level 10: about 40 up to about 60 over the chapter.
 */
export const POINT_VALUE = 2;

/**
 * Base attributes at level 1, by the position chosen in the creator.
 * Intent: every row sums to 240 (average 40), so no position starts stronger overall.
 * The spread only leans toward what the position does.
 */
export const START_ATTRIBUTES: Record<Position, Attributes> = {
  striker: { pace: 44, shooting: 46, passing: 36, dribbling: 42, defending: 30, stamina: 42 },
  playmaker: { pace: 38, shooting: 38, passing: 46, dribbling: 44, defending: 34, stamina: 40 },
  defender: { pace: 38, shooting: 32, passing: 40, dribbling: 34, defending: 48, stamina: 48 },
};

/** Used when a save has a missing or broken attribute value. */
export const FALLBACK_ATTRIBUTE = 40;

/**
 * Bonus added on top of the base attributes for the current position (effective attributes).
 * Intent: a clear identity: +8 on the signature attribute, +5 and +3 on the two that support
 * it. 16 in total, worth eight attribute points, so the position matters all chapter but
 * never outweighs how the player spent their points.
 */
export const POSITION_BONUS: Record<Position, Partial<Attributes>> = {
  striker: { shooting: 8, pace: 5, dribbling: 3 },
  playmaker: { passing: 8, dribbling: 5, stamina: 3 },
  defender: { defending: 8, stamina: 5, passing: 3 },
};

/**
 * Retraining to another position.
 *
 * What it does: the position bonus moves to the new position at once. Base attributes and
 * spent points are untouched, so the starting spread of the original position stays.
 *
 * Cost: `costPoints` unspent attribute points (one third of a level's growth). That is a
 * real price without being a punishment, and nothing already earned is ever lost.
 * `freeAtMaxLevel`: at the level cap no more points can be earned, so a point price could
 * lock a player out for good. There it is free.
 */
export const RETRAIN = {
  costPoints: 1,
  freeAtMaxLevel: true,
};

/* ------------------------------------------------------------------ */
/* Match awards                                                        */
/* ------------------------------------------------------------------ */

export const MATCH = {
  /**
   * Bonus per goal by the user's own character, as a share of the match's base XP.
   * Intent: scoring matters more in a big match than in a kickabout. Counted up to
   * `goalCap` goals so a rout of a weak team cannot balloon.
   */
  goalBonus: 0.05,
  goalCap: 5,

  /** Bonus per assist by the user's own character, same idea, slightly less than a goal. */
  assistBonus: 0.04,
  assistCap: 5,

  /** Bonus for winning without conceding, as a share of the base XP. */
  cleanWinBonus: 0.15,

  /**
   * Bonus for playing for the crowd: the style points of the user's side (src/data/style.ts),
   * as a share of the match's base XP.
   *
   *   share = styleBonus * (1 - (1 - points / styleFull) ^ styleCurve)
   *
   * Intent: felt, but never better than winning. Every trick adds a little, the first ones
   * the most, and the curve runs flat into its cap, so nobody has to chase the last points.
   *
   *   points    150   300   500   800   1500   2500 and up
   *   share      3%    6%    9%   13%    21%    25%
   *
   * A few tricks are worth about one goal, a good show about four. A defeat pays it on the
   * defeat's own base, so the showiest defeat still pays far less than the plainest win.
   */
  styleBonus: 0.25,
  styleFull: 2500,
  styleCurve: 2,

  /**
   * Multiplier on a story match or duel that has already been won once (win or lose).
   * Intent: the first win is the payday. At 0.2 even the final pays less per minute than a
   * pickup game at the same level, so grinding one match is never the best route.
   */
  replayFactor: 0.2,

  /**
   * Multiplier on the consolation XP when the user's team loses without scoring.
   * Intent: standing still and losing 0-5 should not be a fast way to farm `xpLose`.
   * A fought loss keeps the full consolation. Set to 1 to switch the rule off.
   */
  shutoutLossFactor: 0.5,

  /**
   * Extra pickup-game XP per level above 1, as a share of the fixture's XP.
   * Intent: main scales pickup opponents with the user's level, so the reward scales too.
   * This keeps "play for fun" worth playing late in the chapter (70 XP at level 1, 126 at 9).
   */
  pickupLevelScale: 0.1,

  /** Base XP when a match arrives with a fixture id that is not in src/data/fixtures.ts. */
  fallback: {
    story: { win: 150, lose: 50 },
    duel: { win: 80, lose: 25 },
    pickup: { win: 70, lose: 25 },
  } as Record<FixtureKind, { win: number; lose: number }>,
};

/* ------------------------------------------------------------------ */
/* Minigame awards                                                     */
/* ------------------------------------------------------------------ */

export interface MinigameBalance {
  /** Practice XP per point of score, paid on every finished run. */
  xpPerPoint: number;
  /** Most practice XP one run can pay. */
  practiceCap: number;
  /** Record XP per point of improvement over the previous personal best. */
  recordXpPerPoint: number;
}

export const MINIGAME: {
  byKind: Record<MinigameKind, MinigameBalance>;
  challengeBonus: number;
  recordMin: number;
  recordCap: number;
} = {
  byKind: {
    /**
     * Juggling: the score is consecutive touches, usually 5 to 25.
     * Intent: 1 XP per touch, capped at 25, so a good run is worth about a quarter of a
     * pickup win: practice, not the main source of XP.
     */
    juggle: { xpPerPoint: 1, practiceCap: 25, recordXpPerPoint: 2 },
    /**
     * Target shooting: the score is points, usually 30 to 120.
     * Intent: 1 XP per 4 points, capped at 30 (120 points), same weight as juggling.
     */
    targets: { xpPerPoint: 0.25, practiceCap: 30, recordXpPerPoint: 0.5 },
  },

  /**
   * Flat bonus for passing a challenge (a run with a goal), paid once per challenge.
   * Intent: the big part of a recruit or skill challenge reward. Once only, so pressing
   * "retry" on a challenge already passed cannot farm it.
   */
  challengeBonus: 40,

  /**
   * A new personal record pays for the improvement over the old record
   * (`recordXpPerPoint` above), at least `recordMin` and at most `recordCap` per run.
   * Intent: paying for the improvement, not a flat amount, means creeping the record up
   * one point at a time earns no more than one great run. Keep `recordMin` tiny for the
   * same reason.
   */
  recordMin: 2,
  recordCap: 30,
};

/* ------------------------------------------------------------------ */
/* Collectibles                                                        */
/* ------------------------------------------------------------------ */

/**
 * XP for each hidden old football.
 * Intent: small and flat. Ten of them are 200 XP, about one mid-game level in total,
 * enough to reward exploring without making it compulsory.
 */
export const COLLECTIBLE_XP = 20;

/* ------------------------------------------------------------------ */
/* Squad                                                               */
/* ------------------------------------------------------------------ */

/** Starting teammates beside the user. Matches are 3v3, so two. */
export const LINEUP_SIZE = 2;

/**
 * Recruits grow with the user's level so they stay useful to the end of the chapter.
 * Their data in src/data/cast.ts is their level-1 form.
 *
 * Intent: each recruit's `signatureCount` best attributes grow by `signaturePerLevel` per
 * user level above 1, the rest by `otherPerLevel`. That is 7 attribute points per level
 * against the user's 6, so recruits keep pace with the rival teams (Geng Besi averages
 * about 55; a recruit averages about 51 at level 7 and 55 at level 10) and keep their
 * personality (Adi stays the fastest, Kavi the best shot), while the user's two or three
 * favourite attributes grow faster (+3 per level each when focused).
 */
export const RECRUIT_GROWTH = {
  signatureCount: 2,
  signaturePerLevel: 1.5,
  otherPerLevel: 1,
};

/* ------------------------------------------------------------------ */
/* Text of the award lines (shown line by line on the result screens)  */
/* ------------------------------------------------------------------ */

export const LABELS = {
  win: { story: 'Match won', duel: 'Duel won', pickup: 'Pickup game won' } as Record<FixtureKind, string>,
  /** A pickup game with rules of its own is called by its name. */
  pickupRulesWin: (rules: MatchRules): string => `${RULES[rules].name} won`,
  loss: 'Fought to the end',
  heavyLoss: 'Heavy defeat',
  replayWin: 'Replay win',
  replayLoss: 'Replay defeat',
  forfeit: 'Forfeit: no XP',
  pickupLevel: (level: number): string => `Level ${level} opposition`,
  goals: (n: number): string => (n === 1 ? 'Your goal' : `Your goals x${n}`),
  assists: (n: number): string => (n === 1 ? 'Your assist' : `Your assists x${n}`),
  cleanWin: 'Clean sheet',
  style: (points: number): string => `Street style, ${points} pts`,
  practice: {
    juggle: (score: number): string => `Juggling x${score}`,
    targets: (score: number): string => `Target practice, ${score} pts`,
  } as Record<MinigameKind, (score: number) => string>,
  /** Reason sent with 'xp:gained' for a minigame run. */
  minigameReason: { juggle: 'Juggling', targets: 'Target shooting' } as Record<MinigameKind, string>,
  challenge: 'Challenge passed',
  record: 'New record',
  quit: 'Stopped early: no XP',
  collectible: 'Old football found',
  collectibleRepeat: 'Already collected',
};
