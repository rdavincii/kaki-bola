/**
 * Quest tuning: the numbers and the order of things. No text here (see ./text).
 */
import type { Step } from './state';

/** The three street matches before the final, in order. */
export interface Rung {
  /** The story step at which this match is the next thing to do. */
  step: Step;
  fixture: string;
  /** Entity the player talks to. */
  giver: string;
  /** Step after the first win. */
  next: Step;
  /** Story bonus XP for the first win, on top of the match XP. */
  xp: number;
}

export const LADDER: Rung[] = [
  { step: 'flats', fixture: 'match_flats', giver: 'amin', next: 'otai', xp: 40 },
  { step: 'otai', fixture: 'match_otai', giver: 'sami', next: 'school', xp: 50 },
  { step: 'school', fixture: 'match_school', giver: 'haziq', next: 'pep', xp: 60 },
];

export const FINAL_FIXTURE = 'match_final';
export const PICKUP_FIXTURE = 'pickup';

/** Order the "find a team" objective suggests the recruits in: nearest to Uncle Raju first. */
export const RECRUIT_ORDER = ['adi', 'meiling', 'tembok', 'kavi'];

/**
 * Score a recruit's minigame challenge asks for.
 * Juggling: consecutive touches (first tries 5 to 12). Targets: points in a round (first tries 30 to 50).
 */
export const RECRUIT_GOALS: Record<string, number> = { meiling: 10, kavi: 40 };

/**
 * "Respect earned": the final also ends the chapter on a loss when the player pushed
 * Geng Besi close (lost by RESPECT_MARGIN goals or fewer), or would not stay down
 * (RESPECT_LOSSES finals lost). A forfeit never counts. Either way the town then offers
 * a rematch, and the first win over Geng Besi still gets its own scene and XP.
 */
export const RESPECT_MARGIN = 2;
export const RESPECT_LOSSES = 3;

/** Story XP, on top of what matches and minigames award by themselves. */
export const XP = {
  court: 25,
  mentor: 35,
  recruit: 50,
  /** The favour has no match or minigame behind it, so it pays more. */
  favour: 90,
  team: 60,
  pep: 40,
  endingWin: 200,
  endingRespect: 120,
  /** First win over Geng Besi after the respect ending. */
  besi: 100,
};
