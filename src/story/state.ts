/**
 * Story progress, as stored in ctx.state.story. Everything the story knows lives here
 * (or in the shared fields: recruits, unlockedSkills, completedFixtures), so a save
 * taken at any moment resumes correctly.
 *
 * story.step   the main-line step, one of STEPS
 * story.flags  see FLAG below
 */
import type { GameState } from '../core/contracts';
import type { StepKey } from './text/flavour';

/** The main line, in order. */
export const STEPS = [
  'intro', // stepping out of the house; Mak's send-off plays by itself
  'court', // walk to the kampung court and ask Faris for a game
  'raju', // humiliated; Uncle Raju is calling from the mamak
  'recruit', // earn two of the four recruits
  'team', // tell Uncle Raju there is a team
  'flats', // match 1, Budak Flat (Amin)
  'otai', // match 2, Otai Mamak (Uncle Sami)
  'school', // match 3, Harmoni United (Haziq)
  'pep', // Uncle Raju's last word before the final
  'final', // the final against Geng Besi (Faris at the cage)
  'free', // chapter complete; the town stays open
] as const satisfies readonly StepKey[];

export type Step = (typeof STEPS)[number];

/** Teammates needed before the ladder of matches opens. */
export const RECRUITS_NEEDED = 2;

/** Keys in story.flags. */
export const FLAG = {
  /**
   * A result waiting for its follow-up conversation, which plays when the town is
   * next entered. "fixture:<fixtureId>:<win|lose|respect|grit|forfeit>" or
   * "mg:<challengeId>:<pass|fail>".
   */
  pending: 'pending',
  /** Minigame score that goes with `pending`. */
  score: 'pendScore',
  /** Danial's favour: 0 not started, 1 looking for the ball, 2 carrying the ball. */
  favour: 'favour',
  /** Finals lost (forfeits do not count). */
  finalLosses: 'finalLosses',
  /** How the chapter ended: "win" or "respect". */
  ending: 'ending',
  /** Geng Besi have been beaten at least once. */
  besiBeaten: 'besiBeaten',
  /**
   * Prefix: the flavour line last heard from a character, e.g. h_kiah = "flats". Also what is
   * said only once: h_raju_stepover (a word about a move) and h_raju_tip_low (a tip) = "yes".
   */
  heard: 'h_',
  /**
   * Prefix: a full pitch has been heard once, so the short one is used from now on, e.g. m_adi.
   * m_pickup is Zul's menu, m_<fixture id> his explanation of a game with its own rules.
   */
  met: 'm_',
} as const;

export function stepIndex(step: Step): number {
  return STEPS.indexOf(step);
}

function isStep(value: unknown): value is Step {
  return typeof value === 'string' && (STEPS as readonly string[]).includes(value);
}

/** Best guess at the step for a save whose step this build does not know. */
function rebuildStep(state: GameState): Step {
  const won = (id: string): boolean => state.completedFixtures.includes(id);
  if (won('match_final')) return 'free';
  if (won('match_school')) return 'pep';
  if (won('match_otai')) return 'school';
  if (won('match_flats')) return 'otai';
  if (state.recruits.length >= RECRUITS_NEEDED) return 'team';
  return 'intro';
}

/**
 * The current step. Repairs the stored value when it is unknown, and moves 'recruit'
 * on to 'team' as soon as two teammates have joined, whoever recruited them.
 */
export function readStep(state: GameState): Step {
  const story = state.story;
  if (!story.flags) story.flags = {};
  let step: Step = isStep(story.step) ? story.step : rebuildStep(state);
  if (step === 'recruit' && state.recruits.length >= RECRUITS_NEEDED) step = 'team';
  if (story.step !== step) story.step = step;
  return step;
}

export function flagNum(state: GameState, key: string): number {
  const v = state.story.flags?.[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}

export function flagStr(state: GameState, key: string): string {
  const v = state.story.flags?.[key];
  return typeof v === 'string' ? v : '';
}

export function flagOn(state: GameState, key: string): boolean {
  return state.story.flags?.[key] === true;
}

export function setFlag(state: GameState, key: string, value: number | boolean | string): void {
  if (!state.story.flags) state.story.flags = {};
  state.story.flags[key] = value;
}

export function clearFlag(state: GameState, key: string): void {
  if (state.story.flags) delete state.story.flags[key];
}

export function hasRecruit(state: GameState, id: string): boolean {
  return state.recruits.includes(id);
}
