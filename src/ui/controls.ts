/**
 * UI department: touch controls.
 *
 * - A floating joystick on the left: it appears where the thumb lands and feeds input.setMove.
 * - Action buttons in a thumb arc on the right: they feed input.setButton.
 * - In free roam, a drag on the empty right side turns the camera through input.addLook.
 *
 * Every control tracks its own pointer id and captures it, so the stick and several
 * buttons work at the same time and each one lets go cleanly on pointercancel.
 */
import type { ButtonConfig, ButtonId, GameContext, HudMode } from '../core/contracts';
import { clamp01, el, icon, type IconName } from './dom';

const IDS: ButtonId[] = ['pass', 'shoot', 'skill', 'sprint', 'interact'];

const DEFAULT_LABEL: Record<ButtonId, string> = {
  pass: 'Pass',
  shoot: 'Shoot',
  skill: 'Skill',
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

interface Btn {
  id: ButtonId;
  el: HTMLButtonElement;
  labelEl: HTMLElement;
  pid: number | null;
  label: string;
  /** null = follow the HUD mode. */
  cfgVisible: boolean | null;
  visible: boolean;
  enabled: boolean;
  cooldown: number;
  shownStep: number;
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

  function stickRadius(): number {
    const m = Math.min(window.innerWidth, window.innerHeight);
    return Math.max(44, Math.min(84, m * 0.14));
  }

  function moveStick(px: number, py: number): void {
    let dx = px - originX;
    let dy = py - originY;
    let len = Math.hypot(dx, dy);
    if (len > radius) {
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
    const w = window.innerWidth;
    const h = window.innerHeight;
    const edge = radius + 6;
    originX = Math.max(edge, Math.min(w - edge, e.clientX));
    originY = Math.max(edge, Math.min(h - edge, e.clientY));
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
  }

  for (const id of IDS) {
    const node = el('button', `kb-pbtn kb-pbtn--${id} is-hidden`);
    node.type = 'button';
    node.tabIndex = -1;
    const labelEl = el('span', 'kb-pbtn__label', DEFAULT_LABEL[id]);
    node.append(icon(ICON[id]), labelEl);
    const b: Btn = {
      id,
      el: node,
      labelEl,
      pid: null,
      label: DEFAULT_LABEL[id],
      cfgVisible: null,
      visible: false,
      enabled: true,
      cooldown: 0,
      shownStep: 0,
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
      b.pid = e.pointerId;
      capture(node, e.pointerId);
      setDown(b, true);
    });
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
      }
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
