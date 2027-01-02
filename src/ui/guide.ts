/**
 * UI department: how the controls work, in pictures. The pattern of every move, for the
 * Skills tab and the Controls sheet of the pause menu.
 */
import type { GameContext, MoveId } from '../core/contracts';
import { CAST } from '../data/cast';
import { MOVES, MOVE_IDS } from '../data/moves';
import { SKILLS } from '../data/skills';
import { el } from './dom';

const SVG_NS = 'http://www.w3.org/2000/svg';

/** Stroked on a 24 x 24 grid: the line the thumb draws, ending in an arrow head. */
const PATTERN: Record<MoveId, string> = {
  lanechange: 'M3 12h18M7 8l-4 4 4 4M17 8l4 4-4 4',
  dragback: 'M12 4v16M7 15l5 5 5-5',
  feint: 'M14 18H4L20 6M12.5 5.5H20.5V13.5',
  flickup: 'M12 21V4M7 9l5-5 5 5M8 21h8',
  airbeat: 'M6 21V4M2.5 7.5L6 4l3.5 3.5M3.5 21h5M12.5 13H21M17.5 9.5L21 13l-3.5 3.5',
  fakeshot: 'M7 4v15M3.5 15.5L7 19l3.5-3.5M20.5 11.5a3 3 0 1 1-6 0 3 3 0 0 1 6 0z',
  stepover: 'M12 21V4M7 9l5-5 5 5',
  nutmeg: 'M7 20V4M3.5 7.5L7 4l3.5 3.5M17 4v16M13 16l4 4 4-4',
  roulette: 'M20 12a8 8 0 1 1-3-6.2M17.5 1.8V6h-4.2',
  rainbow: 'M7 4v15M3.5 15.5L7 19l3.5-3.5M17 20V4M13 8l4-4 4 4',
  powershot: 'M12 3v17M7 15l5 5 5-5M8 3h8',
  curveshot: 'M4 19C4 9 10 6 20 6M15 2l5 4-5 4',
};

export function patternIcon(id: MoveId): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'kb-pattern');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', PATTERN[id]);
  path.setAttribute('fill', 'none');
  path.setAttribute('stroke', 'currentColor');
  path.setAttribute('stroke-width', '2.6');
  path.setAttribute('stroke-linecap', 'round');
  path.setAttribute('stroke-linejoin', 'round');
  svg.appendChild(path);
  return svg;
}

/** What is not a move with a pattern, and everybody can do from the first match. */
const HOLDS: [string, string][] = [
  ['Wall', 'Pass lights up when you point at a wall close by. Tap it for a one-two, then run on.'],
  [
    'Street stance',
    'Hold Skill Move still on the ball to shield it. Roll it with the joystick, then draw a move. Not for long: they learn to read you.',
  ],
  ['Burst', 'Let go of the stance with the joystick pushed and you are off. Point it at a defender with open legs: a nutmeg.'],
  ['Shut legs', 'Without the ball: hold Pressure close to it. Your legs stay shut, so nobody can nutmeg you.'],
];

const BUTTONS: [string, string][] = [
  ['Pass', 'Tap to pass. Swipe up for a through ball.'],
  ['Shoot', 'Hold for power, let go to shoot. Swipe up to chip, or to lob a teammate from far out.'],
  ['Sprint', 'Hold to run. Swipe up to flick the ball up. You can slide onto it from Pass.'],
  ['Pressure', 'Without the ball: hold to chase it. Tap Tackle to win it.'],
  ...HOLDS,
];

function wordList(rows: [string, string][]): HTMLElement {
  const list = el('dl', 'kb-guide__buttons');
  for (const [name, text] of rows) list.append(el('dt', undefined, name), el('dd', undefined, text));
  return list;
}

/** For the Skills tab: the tricks that have no card there. */
export function buildHolds(): HTMLElement {
  return wordList(HOLDS);
}

/** The whole scheme on one sheet: what the buttons do, then every move. */
export function buildGuide(ctx: GameContext): HTMLElement {
  const wrap = el('div', 'kb-guide');
  const moves = el('div', 'kb-guide__moves');
  for (const id of MOVE_IDS) {
    const def = MOVES[id];
    const known = def.basic || (ctx.state.unlockedSkills as string[]).includes(id);
    const row = el('div', `kb-guide__move${known ? '' : ' is-locked'}`);
    const words = el('div', 'kb-guide__words');
    words.append(el('div', 'kb-guide__name', def.name), el('div', 'kb-guide__how', known ? def.how : lockedText(id)));
    row.append(patternIcon(id), words);
    moves.appendChild(row);
  }
  wrap.append(wordList(BUTTONS), el('h3', 'kb-guide__h', 'Moves'), moves);
  return wrap;
}

function lockedText(id: MoveId): string {
  const skill = id in SKILLS ? SKILLS[id as keyof typeof SKILLS] : null;
  const teacher = skill ? CAST[skill.teacherId]?.name : undefined;
  return skill && teacher ? `${teacher} teaches this at level ${skill.levelReq}.` : 'Not learned yet.';
}
