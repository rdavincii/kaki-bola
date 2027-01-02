/**
 * KAKI BOLA — style points. Owned by the Technical Director. READ-ONLY.
 *
 * Football played for the crowd pays: every trick and every opponent beaten earns style points,
 * and the Systems department turns them into XP after the match. The match department counts
 * them (src/match/style.ts), the UI department calls them out.
 */
import type { MoveId } from '../core/contracts';

/** Things worth points that are not a move of moves.ts. */
export type StyleExtra = 'beat' | 'air' | 'panna' | 'onetwo' | 'volley' | 'overhead' | 'fancyGoal';
export type StyleId = MoveId | StyleExtra;

export interface StyleDef {
  points: number;
  /** What the call-out says. */
  call: string;
  /** See UiApi.styleCall. */
  size: 0 | 1 | 2;
}

export const STYLE: Record<StyleId, StyleDef> = {
  lanechange: { points: 20, call: 'Lane change', size: 0 },
  feint: { points: 20, call: 'Feint', size: 0 },
  flickup: { points: 20, call: 'Flick up', size: 0 },
  stepover: { points: 20, call: 'Step-over', size: 0 },
  dragback: { points: 50, call: 'Drag back', size: 0 },
  fakeshot: { points: 50, call: 'Fake shot', size: 0 },
  roulette: { points: 100, call: 'Roulette', size: 0 },
  rainbow: { points: 100, call: 'Rainbow', size: 0 },
  nutmeg: { points: 0, call: 'Nutmeg', size: 0 },
  airbeat: { points: 0, call: 'Over the head', size: 0 },
  powershot: { points: 50, call: 'Power shot', size: 0 },
  curveshot: { points: 50, call: 'Curve shot', size: 0 },
  volley: { points: 100, call: 'Volley', size: 0 },
  overhead: { points: 175, call: 'Overhead kick!', size: 1 },
  onetwo: { points: 100, call: 'One-two', size: 0 },
  /** These three are an opponent left behind with the ball still at your feet. */
  beat: { points: 100, call: 'Beaten!', size: 1 },
  air: { points: 200, call: 'Over the head!', size: 1 },
  panna: { points: 300, call: 'PANNA!', size: 2 },
  /** A goal within a few seconds of beating somebody or out of the air. */
  fancyGoal: { points: 250, call: 'What a goal!', size: 2 },
};

/** The same thing again within this many seconds is worth half each time. */
export const STYLE_REPEAT_TIME = 12;
