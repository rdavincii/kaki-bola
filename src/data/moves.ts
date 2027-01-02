/**
 * KAKI BOLA — every move in a match and the thumb pattern that does it.
 * Owned by the Technical Director. READ-ONLY.
 *
 * Basic moves are known from the first match. The others are the skills of skills.ts, which
 * have to be learned in the town. All known moves are available at once: the pattern picks.
 * "Up" on the SKILL MOVE stick is always the way the player is running.
 */
import type { BasicMoveId, MoveId, SkillId } from '../core/contracts';
import type { PatternView } from '../core/gesture';
import { SKILLS } from './skills';

export interface MoveDef {
  id: MoveId;
  name: string;
  /** Known from the start, nobody teaches it. */
  basic: boolean;
  /** 'stick' = a pattern on the SKILL MOVE stick. 'shoot' = done with SHOOT. 'flick' = starts with a swipe up on SPRINT. */
  on: 'stick' | 'shoot' | 'flick';
  /** How to do it, as shown to the player. */
  how: string;
  desc: string;
  /** Seconds before the user can do this same move again. Other moves stay ready. */
  cooldown: number;
  /** Offered by the game at the right moment: the stick lights up and a plain tap does it. */
  prompted?: boolean;
}

const taught = (id: SkillId, on: MoveDef['on'], how: string, cooldown: number): MoveDef => ({
  id,
  name: SKILLS[id].name,
  basic: false,
  on,
  how,
  desc: SKILLS[id].desc,
  cooldown,
});

export const MOVES: Record<MoveId, MoveDef> = {
  lanechange: {
    id: 'lanechange',
    name: 'Lane Change',
    basic: true,
    on: 'stick',
    how: 'Push left or right',
    desc: 'Hop sideways with the ball without turning.',
    cooldown: 1.6,
  },
  dragback: {
    id: 'dragback',
    name: 'Drag Back',
    basic: true,
    on: 'stick',
    how: 'Pull down',
    desc: 'Roll it back under your foot and let them run past.',
    cooldown: 2,
  },
  feint: {
    id: 'feint',
    name: 'Feint',
    basic: true,
    on: 'stick',
    how: 'Push left, then right (or right, then left)',
    desc: 'Show them one way and leave the other.',
    cooldown: 3,
  },
  flickup: {
    id: 'flickup',
    name: 'Flick Up',
    basic: true,
    on: 'flick',
    how: 'Swipe up on SPRINT',
    desc: 'Flick it up and keep it up. SHOOT is a volley now, with your back to goal an overhead kick.',
    cooldown: 1.5,
  },
  airbeat: {
    id: 'airbeat',
    name: 'Over the Head',
    basic: true,
    on: 'flick',
    how: 'Flick up, then push the joystick at a defender',
    desc: 'The answer to shut legs: scoop it over them and collect it behind.',
    cooldown: 3,
  },
  fakeshot: {
    id: 'fakeshot',
    name: 'Fake Shot',
    basic: true,
    on: 'shoot',
    how: 'Near goal, pull the joystick back and tap SHOOT',
    desc: 'They throw themselves at a shot that never comes. Leave the way the joystick points.',
    cooldown: 3.5,
  },
  stepover: taught('stepover', 'stick', 'Push up. Slide to a top corner to pick the side', 4),
  nutmeg: { ...taught('nutmeg', 'stick', 'Tap when the stick says NUTMEG. Not through shut legs', 5), prompted: true },
  roulette: taught('roulette', 'stick', 'Draw a circle', 5),
  rainbow: taught('rainbow', 'stick', 'Pull down, then flick up', 7),
  powershot: taught('powershot', 'shoot', 'Press SHOOT and swipe down', 8),
  curveshot: taught('curveshot', 'shoot', 'Press SHOOT and swipe left or right', 8),
};

export const MOVE_IDS = Object.keys(MOVES) as MoveId[];

export function isBasicMove(id: MoveId): id is BasicMoveId {
  return MOVES[id].basic;
}

/** -1 left, +1 right, 0 straight, as the running player sees it. */
export type MoveSide = -1 | 0 | 1;

/** This much of a turn along the rim is a circle. */
const CIRCLE = (Math.PI / 180) * 225;

const SIDE: readonly MoveSide[] = [0, 1, 1, 1, 0, -1, -1, -1];
const isUp = (d: number): boolean => d === 0 || d === 1 || d === 7;
const isDown = (d: number): boolean => d >= 3 && d <= 5;

/**
 * Which move a pattern on the stick asks for, or null for a plain tap. Forgiving on purpose:
 * only the first direction, the last one and the turn count, so a sloppy thumb still gets a move.
 * `out.side` receives the side.
 */
export function readPattern(p: PatternView, out: { side: MoveSide }): MoveId | null {
  out.side = 0;
  if (p.count === 0) return null;
  let first: number = p.dirs[0];
  // A thumb often sets off a little askew: a diagonal that straightens out at once was not meant.
  if (first % 2 === 1 && p.count > 1 && [1, 7].includes((p.dirs[1] - first + 8) % 8)) first = p.dirs[1];
  const last = p.dirs[p.count - 1];
  if (Math.abs(p.sweep) >= CIRCLE) {
    out.side = p.sweep > 0 ? 1 : -1;
    return 'roulette';
  }
  if (isDown(first)) return isUp(last) ? 'rainbow' : 'dragback';
  if (isUp(first)) {
    if (isDown(last)) return 'nutmeg';
    out.side = SIDE[last];
    return 'stepover';
  }
  // Started sideways. Ending on the other side is a feint, anything else a lane change.
  const from = SIDE[first];
  if (SIDE[last] === -from) {
    out.side = SIDE[last];
    return 'feint';
  }
  out.side = from;
  return 'lanechange';
}
