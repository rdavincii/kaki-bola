/**
 * UI department: touch controls.
 *
 * - A joystick at the bottom left that feeds input.setMove. It is always drawn; a thumb that
 *   lands away from it brings it along.
 * - Buttons under the right thumb: they feed input.setButton, and input.setSwipe when the
 *   thumb swipes off one. In a match they sit as in the classic mobile football layout: SPRINT
 *   big in the corner, PASS left of it, SHOOT above it, SKILL MOVE between the two.
 * - SPRINT is held most of the time: in a match a swipe up on it goes out while it stays held.
 * - SKILL MOVE is a stick while the player has the ball: it feeds input.moveSkillStick.
 * - In free roam, a drag on the empty right side turns the camera through input.addLook.
 *
 * Every control tracks its own pointer id and captures it, so the stick and several
 * buttons work at the same time and each one lets go cleanly on pointercancel.
 */
import type { ButtonConfig, ButtonId, GameContext, HudMode, SwipeDir } from '../core/contracts';
import { Flag, Txt, clamp01, el, icon, type IconName } from './dom';

const IDS: ButtonId[] = ['pass', 'shoot', 'skill', 'sprint', 'interact'];

const DEFAULT_LABEL: Record<ButtonId, string> = {
  pass: 'Pass',
  shoot: 'Shoot',
  skill: 'Skill move',
  sprint: 'Sprint',
  interact: 'Action',
};

const ICON: Record<ButtonId, IconName> = {
  pass: 'pass',
  shoot: 'ball',
  skill: 'star',
  sprint: 'bolt',
  interact: 'talk',
};

/** Buttons a scene gets when it has not said otherwise through configureButtons. */
const MODE_BUTTONS: Record<HudMode, ButtonId[]> = {
  none: [],
  roam: ['interact', 'sprint'],
  match: ['pass', 'shoot', 'skill', 'sprint'],
  minigame: ['shoot'],
};

/** Stick travel below this fraction of the radius counts as no input. */
const DEADZONE = 0.14;
/** Camera yaw, in radians, for a drag across the full screen width. */
const LOOK_PER_SCREEN = Math.PI * 1.2;
/** Cooldown sweeps are drawn in this many steps so the DOM is not written every frame. */
const COOLDOWN_STEPS = 48;
/** A thumb that lands within this many radii of the resting joystick takes it where it is. */
const STICK_GRAB = 1.7;
/** A swipe is this much travel, as a fraction of the button, in less than this time. */
const SWIPE_TRAVEL = 0.42;
const SWIPE_TRAVEL_MIN = 22;
const SWIPE_MS = 220;
/** A swipe up on SPRINT is this much steeper than it is wide. */
const SPRINT_STEEP = 1.2;
/** After one, this many pixels back down and the thumb can swipe again. */
const SPRINT_BACK = 8;
/** Travel of the skill stick, as a fraction of the button. */
const SKILL_TRAVEL = 0.46;
const SKILL_TRAVEL_MIN = 26;

interface Btn {
  id: ButtonId;
  el: HTMLButtonElement;
  labelEl: HTMLElement;
  /** The tag on the top edge: what a swipe up does. */
  upText: Txt;
  upOn: Flag;
  upLit: Flag;
  pid: number | null;
  label: string;
  /** null = follow the HUD mode. */
  cfgVisible: boolean | null;
  visible: boolean;
  enabled: boolean;
  cooldown: number;
  shownStep: number;
  /** Where the current swipe is measured from, and since when. */
  swipeX: number;
  swipeY: number;
  swipeT: number;
  swiped: boolean;
  /** Size of the button when it was pressed. */
  size: number;
}

export interface Controls {
  readonly el: HTMLElement;
  setMode(mode: HudMode): void;
  configure(cfg: ButtonConfig): void;
  /** Back to default labels, visibility, enabled state and no cooldown. */
  resetConfig(): void;
  setPrompt(text: string | null): void;
  /** While blocked (a modal is open) nothing can be pressed and everything held is released. */
  setBlocked(blocked: boolean): void;
  releaseAll(): void;
  /** Called every frame. Writes to the DOM only when something moved. */
  render(): void;
}

function capture(target: Element, pointerId: number): void {
  try {
    target.setPointerCapture(pointerId);
  } catch {
    /* The pointer already ended: nothing to capture. */
  }
}

function uncapture(target: Element, pointerId: number): void {
  try {
    if (target.hasPointerCapture(pointerId)) target.releasePointerCapture(pointerId);
  } catch {
    /* Already released. */
  }
}

export function createControls(ctx: GameContext): Controls {
  const root = el('div', 'kb-controls');
  const lookZone = el('div', 'kb-look');
  const stickZone = el('div', 'kb-stickzone');
  const ghost = el('div', 'kb-stick-ghost');
  ghost.appendChild(el('div', 'kb-stick-ghost__knob'));
  const stick = el('div', 'kb-stick');
  const knob = el('div', 'kb-stick__knob');
  stick.appendChild(knob);
  const pad = el('div', 'kb-pad');
  const promptEl = el('div', 'kb-prompt');
  const promptText = el('span', 'kb-prompt__text');
  promptEl.appendChild(promptText);
  pad.appendChild(promptEl);
  const noteEl = el('div', 'kb-note');
  pad.appendChild(noteEl);
  root.append(lookZone, stickZone, ghost, stick, pad);
  root.dataset.mode = 'none';

  let mode: HudMode = 'none';
  let blocked = false;

  /* ---------------- joystick ---------------- */

  let stickPid: number | null = null;
  let radius = 60;
  let originX = 0;
  let originY = 0;
  let knobX = 0;
  let knobY = 0;
  let stickDirty = false;
  let stickShown = false;
  /** The thumb landed away from the resting stick: the base follows a long drag. */
  let stickFloats = false;

  function stickRadius(): number {
    const m = Math.min(window.innerWidth, window.innerHeight);
    return Math.max(44, Math.min(84, m * 0.14));
  }

  function moveStick(px: number, py: number): void {
    let dx = px - originX;
    let dy = py - originY;
    let len = Math.hypot(dx, dy);
    if (len > radius && !stickFloats) {
      dx *= radius / len;
      dy *= radius / len;
      len = radius;
    } else if (len > radius) {
      // The base follows the thumb, so a long drag never leaves the stick behind.
      const over = len - radius;
      originX += (dx / len) * over;
      originY += (dy / len) * over;
      dx = px - originX;
      dy = py - originY;
      len = radius;
    }
    knobX = dx;
    knobY = dy;
    stickDirty = true;

    const m = len / radius;
    if (m <= DEADZONE || len === 0) {
      ctx.input.setMove(0, 0);
      return;
    }
    const scaled = (m - DEADZONE) / (1 - DEADZONE);
    // Screen y grows downward; the stick's y is "up is forward".
    ctx.input.setMove((dx / len) * scaled, (-dy / len) * scaled);
  }

  function releaseStick(): void {
    if (stickPid === null) return;
    uncapture(stickZone, stickPid);
    stickPid = null;
    knobX = 0;
    knobY = 0;
    stickDirty = true;
    ctx.input.setMove(0, 0);
  }

  stickZone.addEventListener('pointerdown', (e) => {
    if (stickPid !== null || blocked || mode === 'none') return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    stickPid = e.pointerId;
    capture(stickZone, e.pointerId);
    radius = stickRadius();
    const rest = ghost.getBoundingClientRect();
    const restX = rest.left + rest.width / 2;
    const restY = rest.top + rest.height / 2;
    stickFloats = Math.hypot(e.clientX - restX, e.clientY - restY) > radius * STICK_GRAB;
    if (stickFloats) {
      const w = window.innerWidth;
      const h = window.innerHeight;
      const edge = radius + 6;
      originX = Math.max(edge, Math.min(w - edge, e.clientX));
      originY = Math.max(edge, Math.min(h - edge, e.clientY));
    } else {
      originX = restX;
      originY = restY;
    }
    moveStick(e.clientX, e.clientY);
  });
  stickZone.addEventListener('pointermove', (e) => {
    if (e.pointerId !== stickPid) return;
    moveStick(e.clientX, e.clientY);
  });
  const endStick = (e: PointerEvent): void => {
    if (e.pointerId === stickPid) releaseStick();
  };
  stickZone.addEventListener('pointerup', endStick);
  stickZone.addEventListener('pointercancel', endStick);
  stickZone.addEventListener('lostpointercapture', endStick);

  /* ---------------- camera drag (free roam only) ---------------- */

  let lookPid: number | null = null;
  let lookLastX = 0;

  function releaseLook(): void {
    if (lookPid === null) return;
    uncapture(lookZone, lookPid);
    lookPid = null;
  }

  lookZone.addEventListener('pointerdown', (e) => {
    if (lookPid !== null || blocked || mode !== 'roam') return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    lookPid = e.pointerId;
    lookLastX = e.clientX;
    capture(lookZone, e.pointerId);
  });
  lookZone.addEventListener('pointermove', (e) => {
    if (e.pointerId !== lookPid) return;
    const dx = e.clientX - lookLastX;
    lookLastX = e.clientX;
    // Drag right = look right. Yaw grows to the left (the Q key), so the sign flips.
    if (dx !== 0) ctx.input.addLook((-dx / Math.max(1, window.innerWidth)) * LOOK_PER_SCREEN);
  });
  const endLook = (e: PointerEvent): void => {
    if (e.pointerId === lookPid) releaseLook();
  };
  lookZone.addEventListener('pointerup', endLook);
  lookZone.addEventListener('pointercancel', endLook);
  lookZone.addEventListener('lostpointercapture', endLook);

  /* ---------------- action buttons ---------------- */

  const btns = {} as Record<ButtonId, Btn>;

  function setDown(b: Btn, down: boolean): void {
    b.el.classList.toggle('is-down', down);
    ctx.input.setButton(b.id, down);
  }

  function releaseBtn(b: Btn): void {
    if (b.pid === null) return;
    uncapture(b.el, b.pid);
    b.pid = null;
    setDown(b, false);
    if (b.id === 'skill') moveKnob(0, 0);
  }

  function holdBtn(b: Btn, e: PointerEvent): void {
    b.pid = e.pointerId;
    b.size = b.el.offsetWidth || 64;
    swipeFrom(b, e);
    b.swiped = false;
    capture(b.el, e.pointerId);
    setDown(b, true);
  }

  /* ---------------- swipes ---------------- */

  /** Measure a swipe from where the thumb is now. */
  function swipeFrom(b: Btn, e: PointerEvent): void {
    b.swipeX = e.clientX;
    b.swipeY = e.clientY;
    b.swipeT = e.timeStamp;
  }

  const swipeTravel = (b: Btn): number => Math.max(SWIPE_TRAVEL_MIN, b.size * SWIPE_TRAVEL);

  function trackSwipe(b: Btn, e: PointerEvent): void {
    if (b.swiped) return;
    const dx = e.clientX - b.swipeX;
    const dy = e.clientY - b.swipeY;
    const ax = Math.abs(dx);
    const ay = Math.abs(dy);
    if (Math.max(ax, ay) >= swipeTravel(b)) {
      b.swiped = true;
      const dir: SwipeDir = ay >= ax ? (dy < 0 ? 'up' : 'down') : dx < 0 ? 'left' : 'right';
      ctx.input.setSwipe(b.id, dir);
      return;
    }
    // A thumb that drifts while it holds is not a swipe: measure from where it is now.
    if (e.timeStamp - b.swipeT > SWIPE_MS) swipeFrom(b, e);
  }

  /**
   * SPRINT: only a quick, steep swipe up counts, and only in a match. The thumb stays down for
   * seconds, so one press can hold several swipes, but one stroke is never two of them.
   */
  function trackSprint(b: Btn, e: PointerEvent): void {
    if (mode !== 'match') return;
    const up = b.swipeY - e.clientY;
    const rested = e.timeStamp - b.swipeT > SWIPE_MS;
    if (b.swiped) {
      // The stroke is over when the thumb rests or comes back down.
      if (rested || up <= -SPRINT_BACK) {
        b.swiped = false;
        swipeFrom(b, e);
      } else if (up > 0) {
        swipeFrom(b, e);
      }
      return;
    }
    if (up >= swipeTravel(b) && up > Math.abs(e.clientX - b.swipeX) * SPRINT_STEEP) {
      b.swiped = true;
      swipeFrom(b, e);
      ctx.input.setSwipe('sprint', 'up');
      return;
    }
    // Measure from the lowest point, and from where a drifting thumb is now.
    if (rested || up < 0) swipeFrom(b, e);
  }

  /** The thumb slid from Pass onto Sprint: the pass goes, the run starts. */
  function slideToSprint(from: Btn, e: PointerEvent): boolean {
    const to = btns.sprint;
    if (!to.visible || !to.enabled || to.pid !== null) return false;
    const r = to.el.getBoundingClientRect();
    if (Math.hypot(e.clientX - r.left - r.width / 2, e.clientY - r.top - r.height / 2) > r.width / 2) return false;
    releaseBtn(from);
    holdBtn(to, e);
    // The slide itself is not a swipe: the thumb has to settle first.
    to.swiped = true;
    return true;
  }

  /* ---------------- the skill stick ---------------- */

  let skillX = 0;
  let skillY = 0;
  let isStick = true;

  function moveKnob(x: number, y: number): void {
    btns.skill.labelEl.style.transform = x === 0 && y === 0 ? '' : `translate3d(${x}px, ${y}px, 0)`;
  }

  function trackSkill(b: Btn, px: number, py: number): void {
    const travel = Math.max(SKILL_TRAVEL_MIN, b.size * SKILL_TRAVEL);
    let dx = px - skillX;
    let dy = py - skillY;
    const len = Math.hypot(dx, dy);
    if (len > travel) {
      // The centre follows, so turning back is always one short movement away.
      skillX += (dx / len) * (len - travel);
      skillY += (dy / len) * (len - travel);
      dx = px - skillX;
      dy = py - skillY;
    }
    ctx.input.moveSkillStick(dx / travel, -dy / travel);
    moveKnob(dx * 0.6, dy * 0.6);
  }

  for (const id of IDS) {
    const node = el('button', `kb-pbtn kb-pbtn--${id} is-hidden`);
    node.type = 'button';
    node.tabIndex = -1;
    const labelEl = el('span', 'kb-pbtn__label', DEFAULT_LABEL[id]);
    node.append(icon(ICON[id]), labelEl);
    if (id === 'skill') node.append(el('i', 'kb-arrow is-up'), el('i', 'kb-arrow is-right'), el('i', 'kb-arrow is-down'), el('i', 'kb-arrow is-left'));
    const upEl = el('span', 'kb-up');
    const upLabel = el('span', 'kb-up__label');
    upEl.append(el('i', 'kb-up__arrow'), upLabel);
    node.appendChild(upEl);
    const b: Btn = {
      id,
      el: node,
      labelEl,
      upText: new Txt(upLabel),
      upOn: new Flag(upEl, 'is-on'),
      upLit: new Flag(upEl, 'is-lit'),
      pid: null,
      label: DEFAULT_LABEL[id],
      cfgVisible: null,
      visible: false,
      enabled: true,
      cooldown: 0,
      shownStep: 0,
      swipeX: 0,
      swipeY: 0,
      swipeT: 0,
      swiped: false,
      size: 64,
    };
    btns[id] = b;

    node.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (b.pid !== null || blocked || !b.visible) return;
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (!b.enabled) {
        // Unavailable: answer the tap with a small shake instead of silence.
        node.classList.remove('is-nope');
        void node.offsetWidth;
        node.classList.add('is-nope');
        return;
      }
      holdBtn(b, e);
      if (id === 'skill') {
        skillX = e.clientX;
        skillY = e.clientY;
      }
    });
    if (id === 'skill') {
      node.addEventListener('pointermove', (e) => {
        if (e.pointerId !== b.pid || !isStick) return;
        // Every sample between two frames counts: a flick can be over in two of them.
        const samples = e.getCoalescedEvents?.() ?? [];
        for (const s of samples) trackSkill(b, s.clientX, s.clientY);
        if (samples.length === 0) trackSkill(b, e.clientX, e.clientY);
      });
    } else if (id === 'pass' || id === 'shoot') {
      node.addEventListener('pointermove', (e) => {
        if (e.pointerId !== b.pid) return;
        if (id === 'pass' && slideToSprint(b, e)) return;
        trackSwipe(b, e);
      });
    } else if (id === 'sprint') {
      node.addEventListener('pointermove', (e) => {
        if (e.pointerId === b.pid) trackSprint(b, e);
      });
    }
    const end = (e: PointerEvent): void => {
      if (e.pointerId === b.pid) releaseBtn(b);
    };
    node.addEventListener('pointerup', end);
    node.addEventListener('pointercancel', end);
    node.addEventListener('lostpointercapture', end);
    node.addEventListener('animationend', () => node.classList.remove('is-nope'));
    pad.appendChild(node);
  }

  function applyVisibility(): void {
    const defaults = MODE_BUTTONS[mode];
    for (let i = 0; i < IDS.length; i++) {
      const b = btns[IDS[i]];
      const want = mode !== 'none' && (b.cfgVisible ?? defaults.includes(b.id));
      if (want === b.visible) continue;
      b.visible = want;
      b.el.classList.toggle('is-hidden', !want);
      if (!want) releaseBtn(b);
    }
  }

  function setLabel(b: Btn, label: string): void {
    if (label === b.label) return;
    b.label = label;
    b.labelEl.textContent = label;
    b.el.classList.toggle('is-long', label.length > 6);
  }

  function setStick(on: boolean): void {
    if (on === isStick) return;
    isStick = on;
    btns.skill.el.classList.toggle('is-plain', !on);
    if (!on) moveKnob(0, 0);
  }

  function setNote(note: { text: string; ok: boolean } | null): void {
    if (note) noteEl.textContent = note.text;
    noteEl.classList.toggle('is-on', note !== null);
    noteEl.classList.toggle('is-no', note !== null && !note.ok);
  }

  function setUp(b: Btn, up: { label: string; lit: boolean } | null): void {
    if (up) b.upText.set(up.label);
    b.upOn.set(up !== null);
    b.upLit.set(up !== null && up.lit);
  }

  function setEnabled(b: Btn, enabled: boolean): void {
    if (enabled === b.enabled) return;
    b.enabled = enabled;
    b.el.classList.toggle('is-off', !enabled);
    if (!enabled) releaseBtn(b);
  }

  /* ---------------- interact prompt ---------------- */

  let prompt: string | null = null;

  function setPrompt(text: string | null): void {
    const next = text && text.length > 0 ? text : null;
    if (next === prompt) return;
    prompt = next;
    if (next !== null) promptText.textContent = next;
    promptEl.classList.toggle('is-on', next !== null);
    btns.interact.el.classList.toggle('has-prompt', next !== null);
  }

  function releaseAll(): void {
    releaseStick();
    releaseLook();
    for (let i = 0; i < IDS.length; i++) releaseBtn(btns[IDS[i]]);
  }

  return {
    el: root,

    setMode(next: HudMode): void {
      if (next === mode) return;
      releaseAll();
      mode = next;
      root.dataset.mode = next;
      applyVisibility();
    },

    configure(cfg: ButtonConfig): void {
      let visibilityChanged = false;
      for (let i = 0; i < IDS.length; i++) {
        const c = cfg[IDS[i]];
        if (!c) continue;
        const b = btns[IDS[i]];
        if (c.label !== undefined) setLabel(b, c.label || DEFAULT_LABEL[b.id]);
        if (c.visible !== undefined && c.visible !== b.cfgVisible) {
          b.cfgVisible = c.visible;
          visibilityChanged = true;
        }
        if (c.enabled !== undefined) setEnabled(b, c.enabled);
        if (c.cooldown !== undefined) b.cooldown = clamp01(c.cooldown);
        if (c.stick !== undefined && b.id === 'skill') setStick(c.stick);
        if (c.note !== undefined) setNote(c.note);
        if (c.lit !== undefined) b.el.classList.toggle('is-lit', c.lit);
        if (c.up !== undefined) setUp(b, c.up);
      }
      if (visibilityChanged) applyVisibility();
    },

    resetConfig(): void {
      for (let i = 0; i < IDS.length; i++) {
        const b = btns[IDS[i]];
        setLabel(b, DEFAULT_LABEL[b.id]);
        setEnabled(b, true);
        b.cfgVisible = null;
        b.cooldown = 0;
        b.el.classList.remove('is-lit');
        setUp(b, null);
      }
      setStick(true);
      setNote(null);
      applyVisibility();
    },

    setPrompt,

    setBlocked(next: boolean): void {
      if (next === blocked) return;
      blocked = next;
      if (next) releaseAll();
    },

    releaseAll,

    render(): void {
      if (stickDirty) {
        stickDirty = false;
        const active = stickPid !== null;
        if (active !== stickShown) {
          stickShown = active;
          root.classList.toggle('is-steering', active);
        }
        if (active) {
          stick.style.transform = `translate3d(${originX - radius}px, ${originY - radius}px, 0)`;
          knob.style.transform = `translate3d(${knobX}px, ${knobY}px, 0)`;
        }
      }
      for (let i = 0; i < IDS.length; i++) {
        const b = btns[IDS[i]];
        const step = Math.round(b.cooldown * COOLDOWN_STEPS);
        if (step === b.shownStep) continue;
        b.shownStep = step;
        b.el.style.setProperty('--cd', (step / COOLDOWN_STEPS).toFixed(3));
        b.el.classList.toggle('is-cooling', step > 0);
      }
    },
  };
}
