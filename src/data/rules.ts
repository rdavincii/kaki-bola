/**
 * KAKI BOLA — the ways to play a match. Owned by the Technical Director. READ-ONLY.
 * The match department plays them, the UI department explains them, the town offers them.
 */
import type { MatchRules } from '../core/contracts';

export interface RulesDef {
  id: MatchRules;
  name: string;
  /** What to aim for, in a few words. {n} is the fixture's targetGoals. */
  goal: string;
  /** The rules, one short line each. Empty for an ordinary match. */
  how: string[];
}

/** Panna Rules: what each way past an opponent puts in the bank, and what a goal is worth by itself. */
export const PANNA_POINTS = { beat: 1, air: 2, panna: 3, goal: 1 } as const;

export const RULES: Record<MatchRules, RulesDef> = {
  goals: { id: 'goals', name: 'Street Match', goal: 'First to {n} goals', how: [] },
  panna: {
    id: 'panna',
    name: 'Panna Rules',
    goal: 'First to {n} points',
    how: [
      'Beat a player: 1 point. Over the head: 2. Through the legs: 3.',
      'Points wait in your bank. Score a goal to cash them in, plus 1.',
      'If they score first, your bank is gone.',
    ],
  },
  lastman: {
    id: 'lastman',
    name: 'Last Man Standing',
    goal: 'Lose all {n} players first',
    how: [
      'Score a goal and one of your side walks off.',
      'The first team with nobody left wins.',
      'You stay till the end, so the last goal has to be yours.',
    ],
  },
};

export function rulesGoal(rules: MatchRules, target: number): string {
  return RULES[rules].goal.replace('{n}', String(target));
}
