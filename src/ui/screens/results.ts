/**
 * Result screens for matches and minigames. The XP lines count up one by one,
 * then the level bar fills and a level-up gets its own celebration.
 * A tap while the numbers are still counting jumps to the end.
 * Ways out: Continue (match), Retry or Done (minigame).
 */
import type { MatchResult, MatchRules, MinigameResult, XpAward } from '../../core/contracts';
import { FIXTURES } from '../../data/fixtures';
import { RULES } from '../../data/rules';
import { btn, clamp01, el } from '../dom';
import type { Modal, Shell } from '../shell';

const COUNT_SECONDS = 0.5;
const GAP_SECONDS = 0.16;
/** Taps this soon after the screen opens are ignored: the player may still be mashing Shoot. */
const OPEN_GUARD_MS = 650;

interface Step {
  el: HTMLElement;
  /** Number to count up, with the element that shows it. */
  num?: HTMLElement;
  target?: number;
  format?: (n: number) => string;
  /** Extra seconds to hold after this step. */
  hold?: number;
  /** Runs once when the step is revealed, also when the player skips to the end. */
  onReveal?: () => void;
}

interface Sequence {
  skip(): void;
  readonly running: boolean;
}

function runSequence(shell: Shell, steps: Step[], onDone: () => void): Sequence {
  let index = -1;
  let t = 0;
  let duration = 0;
  let shown = -1;
  let running = true;
  let stop: (() => void) | null = null;

  function write(step: Step, value: number): void {
    if (!step.num || value === shown) return;
    shown = value;
    step.num.textContent = step.format ? step.format(value) : String(value);
  }

  function enter(i: number): void {
    index = i;
    t = 0;
    shown = -1;
    const step = steps[i];
    step.el.classList.add('is-in');
    // On a short screen the list scrolls: keep the line being counted in view.
    step.el.scrollIntoView({ block: 'nearest' });
    const counts = step.num !== undefined && (step.target ?? 0) !== 0;
    duration = (counts ? COUNT_SECONDS : 0) + GAP_SECONDS + (step.hold ?? 0);
    write(step, counts ? 0 : (step.target ?? 0));
    step.onReveal?.();
  }

  function finishAll(): void {
    if (!running) return;
    running = false;
    if (stop) stop();
    // Steps the sequence never reached are revealed now.
    for (let i = index + 1; i < steps.length; i++) steps[i].onReveal?.();
    for (const step of steps) {
      step.el.classList.add('is-in');
      shown = -1;
      write(step, step.target ?? 0);
    }
    if (steps.length > 0) steps[steps.length - 1].el.scrollIntoView({ block: 'nearest' });
    onDone();
  }

  if (steps.length === 0 || shell.reducedMotion()) {
    finishAll();
  } else {
    enter(0);
    stop = shell.tick((dt) => {
      if (!running) return;
      t += dt;
      const step = steps[index];
      if (step.num && step.target) {
        const k = clamp01(t / COUNT_SECONDS);
        // Ease out: fast at first, settling on the final number.
        write(step, Math.round(step.target * (1 - (1 - k) * (1 - k))));
      }
      if (t < duration) return;
      write(step, step.target ?? 0);
      if (index + 1 < steps.length) enter(index + 1);
      else finishAll();
    });
  }

  return {
    skip: finishAll,
    get running() {
      return running;
    },
  };
}

const xpText = (n: number): string => `${n >= 0 ? '+' : ''}${n} XP`;

/** The XP lines, the total, the level bar and the level-up block. Adds its steps to `steps`. */
function awardBlock(shell: Shell, award: XpAward, steps: Step[]): HTMLElement {
  const { ctx } = shell;
  const box = el('div', 'kb-award');

  for (const line of award.lines) {
    const row = el('div', 'kb-award__row kb-reveal');
    const num = el('span', 'kb-award__xp', xpText(0));
    row.append(el('span', 'kb-award__label', line.label), num);
    box.appendChild(row);
    steps.push({ el: row, num, target: line.xp, format: xpText });
  }

  const total = el('div', 'kb-award__row kb-award__row--total kb-reveal');
  const totalNum = el('span', 'kb-award__xp', xpText(0));
  total.append(el('span', 'kb-award__label', award.total === 0 ? 'No XP this time' : 'Total'), totalNum);
  box.appendChild(total);
  steps.push({ el: total, num: totalNum, target: award.total, format: xpText });

  const level = ctx.state.level;
  const need = shell.safe(() => ctx.progression.xpNeeded(level), 0);
  const maxed = shell.safe(() => level >= ctx.progression.maxLevel, false);
  const fraction = maxed ? 1 : need > 0 ? clamp01(ctx.state.xp / need) : 0;

  const lvl = el('div', 'kb-award__level kb-reveal');
  const bar = el('div', 'kb-bar kb-bar--xp kb-bar--grow');
  const fill = el('div', 'kb-bar__fill');
  fill.style.setProperty('--to', String(fraction));
  bar.appendChild(fill);
  lvl.append(
    el('span', 'kb-award__lvl', `Level ${level}`),
    bar,
    el('span', 'kb-award__need', maxed ? 'Top level' : `${ctx.state.xp} / ${need} XP`),
  );
  box.appendChild(lvl);
  steps.push({ el: lvl, hold: 0.25 });

  if (award.levelAfter > award.levelBefore) {
    const up = el('div', 'kb-levelup kb-reveal');
    const num = el('span', 'kb-levelup__num', String(award.levelAfter));
    const words = el('div', 'kb-levelup__words');
    words.appendChild(el('div', 'kb-levelup__title', 'Level up!'));
    words.appendChild(
      el(
        'div',
        'kb-levelup__line',
        award.pointsGained > 0
          ? `+${award.pointsGained} attribute ${award.pointsGained === 1 ? 'point' : 'points'}. Spend them in the menu.`
          : `You reached level ${award.levelAfter}.`,
      ),
    );
    up.append(num, words);
    box.appendChild(up);
    steps.push({ el: up, onReveal: () => shell.sfx('levelup') });
  }
  return box;
}

/** A modal whose first tap, while numbers are counting, jumps to the end. */
function resultShell(extraClass: string): { root: HTMLElement; sheet: HTMLElement; head: HTMLElement; body: HTMLElement; foot: HTMLElement } {
  const root = el('div', 'kb-modal kb-wall');
  const sheet = el('div', `kb-result ${extraClass}`);
  const head = el('div', 'kb-result__head');
  // The paper stays put while the text on it scrolls.
  const poster = el('div', 'kb-poster kb-result__poster');
  const body = el('div', 'kb-scroll kb-result__body');
  poster.appendChild(body);
  const foot = el('div', 'kb-result__foot');
  sheet.append(head, poster, foot);
  root.appendChild(sheet);
  return { root, sheet, head, body, foot };
}

/** What the two scores count. */
const SCORE_UNIT: Record<MatchRules, string> = { goals: 'goals', panna: 'points', lastman: 'goals' };

const count = (n: number, one: string, more: string): string => `${n} ${n === 1 ? one : more}`;

/** One line under the score. Empty when there is nothing to add. */
function matchMood(result: MatchResult, rules: MatchRules, target: number): string {
  if (result.forfeited) return 'The court will still be there tomorrow.';
  if (rules === 'lastman' && Math.max(result.goalsFor, result.goalsAgainst) >= target) {
    return result.won ? 'Your whole side scored and walked off.' : 'Their whole side walked off first.';
  }
  return result.won ? '' : 'Shake it off. Every loss teaches the feet something.';
}

export function showMatchResult(
  shell: Shell,
  result: MatchResult,
  award: XpAward,
  finish: () => void,
): void {
  const { ctx } = shell;
  const outcome = result.won ? 'win' : 'loss';
  const ui = resultShell(`is-${outcome}`);
  const openedAt = performance.now();

  const headline = result.won ? 'You win!' : result.forfeited ? 'Forfeited' : 'You lost';
  ui.head.appendChild(el('div', `kb-stamp kb-stamp--${outcome}`, headline));

  const fixture = FIXTURES[result.fixtureId];
  const duel = fixture ? fixture.teamSize === 1 : false;
  const homeName = duel ? (ctx.state.profile?.name ?? 'You') : ctx.state.teamName;
  const line = el('div', 'kb-result__line');
  line.append(
    el('span', 'kb-result__team', homeName),
    el('span', 'kb-result__score', `${result.goalsFor} - ${result.goalsAgainst}`),
    el('span', 'kb-result__team', fixture ? fixture.opponent.name : 'Opponents'),
  );
  ui.head.appendChild(line);
  const rules = result.rules ?? 'goals';
  if (rules !== 'goals') {
    ui.head.appendChild(el('p', 'kb-result__unit', `${SCORE_UNIT[rules]} · ${RULES[rules].name}`));
  }

  const stats = el('div', 'kb-result__stats');
  const addStat = (n: number | undefined, one: string, more: string): void => {
    if (!n || n <= 0) return;
    const stat = el('span', 'kb-result__stat');
    stat.append(el('b', undefined, String(n)), el('span', undefined, n === 1 ? one : more));
    stats.appendChild(stat);
  };
  addStat(result.style, 'style point', 'style points');
  addStat(result.beats, 'opponent beaten', 'opponents beaten');
  addStat(result.pannas, 'panna', 'pannas');
  if (stats.childElementCount > 0) ui.head.appendChild(stats);

  const parts: string[] = [];
  if (result.playerGoals > 0) parts.push(count(result.playerGoals, 'goal', 'goals'));
  if (result.playerAssists > 0) parts.push(count(result.playerAssists, 'assist', 'assists'));
  const mine = parts.length > 0 ? `You: ${parts.join(' and ')}.` : '';
  const mood = matchMood(result, rules, fixture?.targetGoals ?? Infinity);
  const sub = [mine, mood].filter((s) => s.length > 0).join(' ');
  if (sub) ui.head.appendChild(el('p', 'kb-result__sub', sub));

  const steps: Step[] = [];
  ui.body.appendChild(awardBlock(shell, award, steps));

  const seq = runSequence(shell, steps, () => ui.sheet.classList.add('is-done'));

  function press(): void {
    if (performance.now() - openedAt < OPEN_GUARD_MS) return;
    if (seq.running) {
      seq.skip();
      return;
    }
    shell.sfx('ui_confirm');
    shell.close(modal);
    finish();
  }

  ui.foot.appendChild(btn('kb-btn kb-btn--big', 'Continue', press));
  ui.root.addEventListener('click', () => {
    if (seq.running && performance.now() - openedAt >= OPEN_GUARD_MS) seq.skip();
  });

  const modal: Modal = { el: ui.root, onPrimary: press };
  shell.open(modal);
}

const MINIGAME_NAME: Record<MinigameResult['kind'], string> = {
  juggle: 'Juggling',
  targets: 'Target practice',
};

export function showMinigameResult(
  shell: Shell,
  result: MinigameResult,
  award: XpAward,
  finish: (choice: 'retry' | 'done') => void,
): void {
  const challenge = result.goal !== null;
  const ui = resultShell(challenge ? (result.passed ? 'is-win' : 'is-loss') : 'is-win');
  const openedAt = performance.now();
  const steps: Step[] = [];

  ui.head.appendChild(el('div', 'kb-result__kind', MINIGAME_NAME[result.kind]));
  const scoreRow = el('div', 'kb-result__line kb-reveal');
  const scoreNum = el('span', 'kb-result__score kb-result__score--solo', '0');
  scoreRow.appendChild(scoreNum);
  if (challenge) scoreRow.appendChild(el('span', 'kb-result__goal', `of ${result.goal} needed`));
  ui.head.appendChild(scoreRow);
  steps.push({ el: scoreRow, num: scoreNum, target: result.score });

  const badges = el('div', 'kb-result__badges');
  if (challenge) {
    const stamp = el(
      'div',
      `kb-stamp kb-stamp--small kb-reveal ${result.passed ? 'kb-stamp--win' : 'kb-stamp--loss'}`,
      result.passed ? 'Passed' : 'Not yet',
    );
    badges.appendChild(stamp);
    steps.push({ el: stamp });
  }
  if (result.best) {
    const record = el('div', 'kb-stamp kb-stamp--small kb-stamp--record kb-reveal', 'New record!');
    badges.appendChild(record);
    steps.push({ el: record });
  }
  if (badges.childElementCount > 0) ui.head.appendChild(badges);

  ui.body.appendChild(awardBlock(shell, award, steps));

  const seq = runSequence(shell, steps, () => ui.sheet.classList.add('is-done'));

  function choose(choice: 'retry' | 'done'): void {
    if (performance.now() - openedAt < OPEN_GUARD_MS) return;
    if (seq.running) {
      seq.skip();
      return;
    }
    shell.sfx(choice === 'retry' ? 'ui_tap' : 'ui_confirm');
    shell.close(modal);
    finish(choice);
  }

  ui.foot.append(
    btn('kb-btn kb-btn--plain', 'Retry', () => choose('retry')),
    btn('kb-btn kb-btn--big', 'Done', () => choose('done')),
  );
  ui.root.addEventListener('click', () => {
    if (seq.running && performance.now() - openedAt >= OPEN_GUARD_MS) seq.skip();
  });

  const modal: Modal = { el: ui.root, onPrimary: () => choose('done') };
  shell.open(modal);
}
