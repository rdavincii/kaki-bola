/**
 * UI department: the heads-up display for free roam, matches and minigames.
 * Everything sits at the screen edges and lets touches through to the controls,
 * except the menu and pause buttons.
 *
 * Scenes may call setMatch / setMini every frame: values are cached and the DOM
 * is written once per frame, and only for what changed.
 */
import type { HudMode, MatchHud, MinigameHud } from '../core/contracts';
import { createCalls } from './calls';
import { Flag, Num, Txt, btn, clamp01, clock, el, hex, icon } from './dom';
import type { Shell } from './shell';

export interface Hud {
  readonly el: HTMLElement;
  setMode(mode: HudMode): void;
  setMatch(hud: Partial<MatchHud>): void;
  setMini(hud: Partial<MinigameHud>): void;
  /** A short call-out for a trick. See UiApi.styleCall. */
  styleCall(text: string, points: number, size: 0 | 1 | 2): void;
  /** Forget the last scene's numbers. Called when a scene is left. */
  resetScene(): void;
  /** Level, XP bar and unspent points, from the save state. */
  refreshRoam(): void;
  /** Ask the story for the current objective. */
  refreshObjective(): void;
  /** Called every frame. */
  render(): void;
}

/** Players per side, at most. */
const MAX_PIPS = 3;

function defaultMatch(): MatchHud {
  return {
    homeName: '',
    awayName: '',
    homeColor: 0xffc21a,
    awayColor: 0xe23d28,
    homeScore: 0,
    awayScore: 0,
    timeLeft: 0,
    goldenGoal: false,
    stamina: 1,
    charge: 0,
    controlledName: '',
    hint: null,
    style: 0,
    homeBank: null,
    awayBank: null,
    homeLeft: null,
    awayLeft: null,
  };
}

function defaultMini(): MinigameHud {
  return {
    title: '',
    score: 0,
    goal: null,
    timeLeft: null,
    ballsLeft: null,
    combo: null,
    charge: 0,
    hint: null,
  };
}

/** A bar whose fill is scaled, in whole percent, only when the percent changes. */
class Bar {
  readonly el: HTMLElement;
  private readonly fill: HTMLElement;
  private shown = -1;
  constructor(className: string) {
    this.el = el('div', `kb-bar ${className}`);
    this.fill = el('div', 'kb-bar__fill');
    this.el.appendChild(this.fill);
  }
  /** Returns the percent now shown. */
  set(fraction: number): number {
    const pct = Math.round(clamp01(fraction) * 100);
    if (pct !== this.shown) {
      this.shown = pct;
      this.fill.style.transform = `scaleX(${pct / 100})`;
    }
    return pct;
  }
}

/** Panna Rules: the points that wait under a score, and could still be lost. */
class Bank {
  readonly el: HTMLElement;
  private readonly numEl: HTMLElement;
  private readonly num: Num;
  private readonly on: Flag;
  private readonly risk: Flag;
  private shown = 0;
  constructor() {
    this.el = el('span', 'kb-under kb-bank', 'Bank');
    this.numEl = el('span', 'kb-bank__num');
    this.el.appendChild(this.numEl);
    this.num = new Num(this.numEl, (n) => (n > 0 ? `+${n}` : '0'));
    this.on = new Flag(this.el, 'is-on');
    this.risk = new Flag(this.el, 'is-risk');
    this.numEl.addEventListener('animationend', () => this.numEl.classList.remove('is-pop'));
  }
  set(points: number | null): void {
    this.on.set(points !== null);
    const n = points ?? 0;
    this.num.set(n);
    this.risk.set(n > 0);
    if (n > this.shown) this.numEl.classList.add('is-pop');
    this.shown = n;
  }
}

/** Last Man Standing: a little figure for everyone who started, faded as they leave. */
class Pips {
  readonly el: HTMLElement;
  private readonly here: Flag[] = [];
  private readonly used: Flag[] = [];
  private readonly on: Flag;
  private readonly last: Flag;
  private shown: number | null = null;
  /** The most seen since the match began: the size of the team. */
  private total = 0;
  constructor() {
    this.el = el('span', 'kb-under kb-left');
    for (let i = 0; i < MAX_PIPS; i++) {
      const pip = el('span', 'kb-left__pip');
      pip.appendChild(icon('person'));
      this.here.push(new Flag(pip, 'is-here'));
      this.used.push(new Flag(pip, 'is-on'));
      this.el.appendChild(pip);
    }
    this.on = new Flag(this.el, 'is-on');
    this.last = new Flag(this.el, 'is-last');
  }
  set(left: number | null): void {
    if (left === this.shown) return;
    this.shown = left;
    this.on.set(left !== null);
    if (left === null) return;
    this.total = Math.max(this.total, left);
    for (let i = 0; i < MAX_PIPS; i++) {
      this.used[i].set(i < this.total);
      this.here[i].set(i < left);
    }
    this.last.set(left === 1);
  }
  reset(): void {
    this.total = 0;
    this.set(null);
  }
}

export function createHud(shell: Shell, onMenu: () => void, onPause: () => void): Hud {
  const { ctx } = shell;
  const root = el('div', 'kb-hud');
  root.dataset.mode = 'none';

  let mode: HudMode = 'none';
  let dirty = false;
  const match = defaultMatch();
  const mini = defaultMini();

  /* ---------------- free roam ---------------- */

  const obj = el('div', 'kb-obj');
  const objTitleEl = el('div', 'kb-obj__title');
  const objTextEl = el('div', 'kb-obj__text');
  obj.append(objTitleEl, objTextEl);
  const objOn = new Flag(obj, 'is-on');
  const objTitle = new Txt(objTitleEl);
  const objText = new Txt(objTextEl);
  let objKey = '';
  obj.addEventListener('animationend', () => obj.classList.remove('is-new'));

  const lvl = el('div', 'kb-lvl');
  const lvlBadge = el('div', 'kb-lvl__badge');
  lvlBadge.appendChild(el('span', 'kb-lvl__word', 'Lv'));
  const lvlNumEl = el('span', 'kb-lvl__num', '1');
  lvlBadge.appendChild(lvlNumEl);
  const lvlNum = new Num(lvlNumEl);
  const xpBar = new Bar('kb-bar--xp');
  lvl.append(lvlBadge, xpBar.el);

  const menuBtn = btn('kb-iconbtn kb-iconbtn--menu', '', onMenu);
  menuBtn.setAttribute('aria-label', 'Menu');
  menuBtn.tabIndex = -1;
  menuBtn.appendChild(icon('menu'));
  const pointsEl = el('span', 'kb-iconbtn__badge');
  menuBtn.appendChild(pointsEl);
  const pointsNum = new Num(pointsEl, (n) => `+${n}`);
  const pointsOn = new Flag(pointsEl, 'is-on');

  /* ---------------- match ---------------- */

  const score = el('div', 'kb-score');
  const home = el('div', 'kb-score__side kb-score__side--home');
  const homeChip = el('span', 'kb-score__chip');
  const homeNameEl = el('span', 'kb-score__name');
  const homeScoreEl = el('span', 'kb-score__num', '0');
  home.append(homeChip, homeNameEl, homeScoreEl);
  const mid = el('div', 'kb-score__mid');
  const clockEl = el('span', 'kb-score__clock', '0:00');
  const goldenEl = el('span', 'kb-score__golden', 'Golden goal');
  mid.append(clockEl, goldenEl);
  const away = el('div', 'kb-score__side kb-score__side--away');
  const awayScoreEl = el('span', 'kb-score__num', '0');
  const awayNameEl = el('span', 'kb-score__name');
  const awayChip = el('span', 'kb-score__chip');
  away.append(awayScoreEl, awayNameEl, awayChip);
  const homeBank = new Bank();
  const awayBank = new Bank();
  const homeLeft = new Pips();
  const awayLeft = new Pips();
  home.append(homeBank.el, homeLeft.el);
  away.append(awayBank.el, awayLeft.el);
  const styleEl = el('div', 'kb-style');
  styleEl.appendChild(icon('star'));
  const styleNumEl = el('span', 'kb-style__num');
  styleEl.appendChild(styleNumEl);
  score.append(home, mid, away, styleEl);

  const homeName = new Txt(homeNameEl);
  const awayName = new Txt(awayNameEl);
  const homeScore = new Num(homeScoreEl);
  const awayScore = new Num(awayScoreEl);
  const matchClock = new Num(clockEl, clock);
  const styleNum = new Num(styleNumEl);
  const styleOn = new Flag(styleEl, 'is-on');
  let shownStyle = 0;
  styleEl.addEventListener('animationend', () => styleEl.classList.remove('is-pop'));
  /** Something hangs under the scores: the hint and the call-outs make room. */
  const under = new Flag(score, 'is-under');
  const golden = new Flag(score, 'is-golden');
  const clockLow = new Flag(score, 'is-low');
  let shownHomeColor = -1;
  let shownAwayColor = -1;
  homeScoreEl.addEventListener('animationend', () => homeScoreEl.classList.remove('is-bump'));
  awayScoreEl.addEventListener('animationend', () => awayScoreEl.classList.remove('is-bump'));

  /* ---------------- minigame ---------------- */

  const miniTitleEl = el('div', 'kb-minititle');
  const miniTitle = new Txt(miniTitleEl);
  const miniTitleOn = new Flag(miniTitleEl, 'is-on');

  const miniEl = el('div', 'kb-mini');
  const miniScoreEl = el('span', 'kb-mini__score', '0');
  const miniGoalEl = el('span', 'kb-mini__goal');
  const miniScore = new Num(miniScoreEl);
  const miniGoal = new Num(miniGoalEl, (n) => `/ ${n}`);
  const miniGoalOn = new Flag(miniGoalEl, 'is-on');
  const miniReached = new Flag(miniEl, 'is-reached');

  function chip(label: string): { el: HTMLElement; value: HTMLElement; on: Flag } {
    const c = el('span', 'kb-mini__chip');
    c.appendChild(el('span', 'kb-mini__chiplabel', label));
    const value = el('span', 'kb-mini__chipvalue');
    c.appendChild(value);
    return { el: c, value, on: new Flag(c, 'is-on') };
  }
  const timeChip = chip('Time');
  const ballsChip = chip('Balls');
  const comboChip = chip('Combo');
  comboChip.el.classList.add('kb-mini__chip--combo');
  const miniTime = new Num(timeChip.value, clock);
  const miniBalls = new Num(ballsChip.value);
  const miniCombo = new Num(comboChip.value, (n) => `x${n}`);
  miniEl.append(miniScoreEl, miniGoalEl, timeChip.el, ballsChip.el, comboChip.el);

  /* ---------------- shared by match and minigame ---------------- */

  const hintEl = el('div', 'kb-hint');
  const hint = new Txt(hintEl);
  const hintOn = new Flag(hintEl, 'is-on');

  const vitals = el('div', 'kb-vitals');
  const whoEl = el('div', 'kb-vitals__name');
  const who = new Txt(whoEl);
  const charge = new Bar('kb-bar--charge');
  const chargeOn = new Flag(charge.el, 'is-on');
  const chargeFull = new Flag(charge.el, 'is-full');
  const stamina = new Bar('kb-bar--stamina');
  const staminaLow = new Flag(stamina.el, 'is-low');
  vitals.append(charge.el, whoEl, stamina.el);

  const pauseBtn = btn('kb-iconbtn kb-iconbtn--pause', '', onPause);
  pauseBtn.setAttribute('aria-label', 'Pause');
  pauseBtn.tabIndex = -1;
  pauseBtn.appendChild(icon('pause'));

  const topRight = el('div', 'kb-tr');
  topRight.append(lvl, menuBtn, pauseBtn);

  const calls = createCalls();

  root.append(obj, score, miniTitleEl, miniEl, hintEl, calls.el, vitals, topRight);

  function showCharge(value: number): void {
    const pct = charge.set(value);
    chargeOn.set(pct > 0);
    chargeFull.set(pct >= 100);
  }

  function showHint(text: string | null): void {
    const on = text !== null && text.length > 0;
    if (on) hint.set(text);
    hintOn.set(on);
  }

  function renderMatch(): void {
    homeName.set(match.homeName);
    awayName.set(match.awayName);
    if (match.homeColor !== shownHomeColor) {
      shownHomeColor = match.homeColor;
      homeChip.style.background = hex(match.homeColor);
    }
    if (match.awayColor !== shownAwayColor) {
      shownAwayColor = match.awayColor;
      awayChip.style.background = hex(match.awayColor);
    }
    if (homeScore.set(match.homeScore) && match.homeScore > 0) homeScoreEl.classList.add('is-bump');
    if (awayScore.set(match.awayScore) && match.awayScore > 0) awayScoreEl.classList.add('is-bump');

    styleOn.set(match.style > 0);
    styleNum.set(match.style);
    if (match.style > shownStyle) styleEl.classList.add('is-pop');
    shownStyle = match.style;
    // null for either side hides both.
    const banks = match.homeBank !== null && match.awayBank !== null;
    homeBank.set(banks ? match.homeBank : null);
    awayBank.set(banks ? match.awayBank : null);
    const left = match.homeLeft !== null && match.awayLeft !== null;
    homeLeft.set(left ? match.homeLeft : null);
    awayLeft.set(left ? match.awayLeft : null);
    under.set(banks || left);

    const seconds = Math.max(0, Math.ceil(match.timeLeft));
    matchClock.set(seconds);
    golden.set(match.goldenGoal);
    clockLow.set(!match.goldenGoal && seconds <= 10);

    who.set(match.controlledName);
    staminaLow.set(stamina.set(match.stamina) < 25);
    showCharge(match.charge);
    showHint(match.hint);
  }

  function renderMini(): void {
    miniTitle.set(mini.title);
    miniTitleOn.set(mini.title.length > 0);
    miniScore.set(mini.score);
    const hasGoal = mini.goal !== null;
    if (mini.goal !== null) miniGoal.set(mini.goal);
    miniGoalOn.set(hasGoal);
    miniReached.set(mini.goal !== null && mini.score >= mini.goal);

    if (mini.timeLeft !== null) miniTime.set(Math.max(0, Math.ceil(mini.timeLeft)));
    timeChip.on.set(mini.timeLeft !== null);
    if (mini.ballsLeft !== null) miniBalls.set(mini.ballsLeft);
    ballsChip.on.set(mini.ballsLeft !== null);
    const combo = mini.combo !== null && mini.combo >= 2;
    if (mini.combo !== null && combo) miniCombo.set(mini.combo);
    comboChip.on.set(combo);

    showCharge(mini.charge);
    showHint(mini.hint);
  }

  return {
    el: root,

    setMode(next: HudMode): void {
      if (next === mode) return;
      mode = next;
      root.dataset.mode = next;
      dirty = true;
    },

    setMatch(h: Partial<MatchHud>): void {
      if (h.homeName !== undefined) match.homeName = h.homeName;
      if (h.awayName !== undefined) match.awayName = h.awayName;
      if (h.homeColor !== undefined) match.homeColor = h.homeColor;
      if (h.awayColor !== undefined) match.awayColor = h.awayColor;
      if (h.homeScore !== undefined) match.homeScore = h.homeScore;
      if (h.awayScore !== undefined) match.awayScore = h.awayScore;
      if (h.timeLeft !== undefined) match.timeLeft = h.timeLeft;
      if (h.goldenGoal !== undefined) match.goldenGoal = h.goldenGoal;
      if (h.stamina !== undefined) match.stamina = h.stamina;
      if (h.charge !== undefined) match.charge = h.charge;
      if (h.controlledName !== undefined) match.controlledName = h.controlledName;
      if (h.hint !== undefined) match.hint = h.hint;
      if (h.style !== undefined) match.style = h.style;
      if (h.homeBank !== undefined) match.homeBank = h.homeBank;
      if (h.awayBank !== undefined) match.awayBank = h.awayBank;
      if (h.homeLeft !== undefined) match.homeLeft = h.homeLeft;
      if (h.awayLeft !== undefined) match.awayLeft = h.awayLeft;
      dirty = true;
    },

    setMini(h: Partial<MinigameHud>): void {
      if (h.title !== undefined) mini.title = h.title;
      if (h.score !== undefined) mini.score = h.score;
      if (h.goal !== undefined) mini.goal = h.goal;
      if (h.timeLeft !== undefined) mini.timeLeft = h.timeLeft;
      if (h.ballsLeft !== undefined) mini.ballsLeft = h.ballsLeft;
      if (h.combo !== undefined) mini.combo = h.combo;
      if (h.charge !== undefined) mini.charge = h.charge;
      if (h.hint !== undefined) mini.hint = h.hint;
      dirty = true;
    },

    styleCall: calls.show,

    resetScene(): void {
      Object.assign(match, defaultMatch());
      Object.assign(mini, defaultMini());
      // The next match may have other team sizes, and starts without old call-outs.
      homeLeft.reset();
      awayLeft.reset();
      // A minigame shares the hint line, and has nothing under its score.
      under.set(false);
      shownStyle = 0;
      calls.clear();
      dirty = true;
    },

    refreshRoam(): void {
      const st = ctx.state;
      lvlNum.set(st.level);
      const need = shell.safe(() => ctx.progression.xpNeeded(st.level), 0);
      const maxed = shell.safe(() => st.level >= ctx.progression.maxLevel, false);
      xpBar.set(maxed ? 1 : need > 0 ? st.xp / need : 0);
      if (st.attributePoints > 0) pointsNum.set(st.attributePoints);
      pointsOn.set(st.attributePoints > 0);
    },

    refreshObjective(): void {
      const o = shell.safe(() => ctx.story.getObjective(), null);
      if (o) {
        objTitle.set(o.title);
        objText.set(o.text);
        const key = `${o.title}\n${o.text}`;
        if (key !== objKey) {
          // Restart the "new objective" pop, but not for the very first one shown.
          if (objKey !== '') {
            obj.classList.remove('is-new');
            void obj.offsetWidth;
            obj.classList.add('is-new');
          }
          objKey = key;
        }
      }
      objOn.set(o !== null);
    },

    render(): void {
      if (!dirty) return;
      dirty = false;
      if (mode === 'match') renderMatch();
      else if (mode === 'minigame') renderMini();
    },
  };
}
