/**
 * Unified input. Touch controls (UI department) feed it through setMove / setButton / addLook.
 * The keyboard is wired here for desktop testing:
 *   move WASD or arrows · pass J · shoot K or Space · sprint Shift
 *   skill moves: hold L, draw the pattern with the move keys, let go of L
 *   swipes: through ball U · chip or lob I · curve shot O · power shot P · flick up H
 *   interact F or Enter · camera Q / E
 */
import type { ButtonId, ButtonState, InputApi, SwipeDir } from './contracts';
import { createPatternReader } from './gesture';

const BUTTON_IDS: ButtonId[] = ['pass', 'shoot', 'skill', 'sprint', 'interact'];

const KEY_TO_BUTTON: Record<string, ButtonId> = {
  KeyJ: 'pass',
  KeyK: 'shoot',
  Space: 'shoot',
  KeyL: 'skill',
  ShiftLeft: 'sprint',
  ShiftRight: 'sprint',
  KeyF: 'interact',
  Enter: 'interact',
};

/** One key for a press and a swipe on a button. */
const KEY_TO_SWIPE: Record<string, [ButtonId, SwipeDir]> = {
  KeyU: ['pass', 'up'],
  KeyI: ['shoot', 'up'],
  KeyO: ['shoot', 'right'],
  KeyP: ['shoot', 'down'],
  KeyH: ['sprint', 'up'],
};

const KEY_LOOK_SPEED = 2.2; // radians per second

interface Button extends ButtonState {
  touch: boolean;
  keys: number;
  queuedPress: boolean;
  queuedRelease: boolean;
  queuedSwipe: SwipeDir | null;
}

export interface InputImpl extends InputApi {
  /** Called by main at the start of every frame. */
  beginFrame(dt: number): void;
}

function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || !el.tagName) return false;
  return el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable;
}

export function createInput(): InputImpl {
  const buttons = {} as Record<ButtonId, Button>;
  for (const id of BUTTON_IDS) {
    buttons[id] = {
      down: false,
      pressed: false,
      released: false,
      heldTime: 0,
      touch: false,
      keys: 0,
      queuedPress: false,
      queuedRelease: false,
      swipe: null,
      queuedSwipe: null,
    };
  }

  const held = new Set<string>();
  let touchX = 0;
  let touchY = 0;
  let lookQueued = 0;

  let moveX = 0;
  let moveY = 0;
  let lookX = 0;

  const pattern = createPatternReader();
  /** The move keys draw a skill pattern while L is held; the player keeps running as before. */
  let keysDraw = false;
  let heldX = 0;
  let heldY = 0;

  function press(b: Button): void {
    if (b.touch || b.keys > 0) return;
    b.queuedPress = true;
    b.queuedSwipe = null;
    if (b === buttons.skill) pattern.begin();
  }

  function keyX(): number {
    return (held.has('KeyD') || held.has('ArrowRight') ? 1 : 0) - (held.has('KeyA') || held.has('ArrowLeft') ? 1 : 0);
  }
  function keyY(): number {
    return (held.has('KeyW') || held.has('ArrowUp') ? 1 : 0) - (held.has('KeyS') || held.has('ArrowDown') ? 1 : 0);
  }
  function release(b: Button): void {
    if (!b.touch && b.keys === 0) b.queuedRelease = true;
  }

  window.addEventListener('keydown', (e) => {
    if (isTyping(e.target)) return;
    if (e.repeat) return;
    held.add(e.code);
    const swipe = KEY_TO_SWIPE[e.code];
    const id = swipe ? swipe[0] : KEY_TO_BUTTON[e.code];
    if (id) {
      const b = buttons[id];
      if (id === 'skill' && !b.touch && b.keys === 0) {
        keysDraw = true;
        heldX = keyX();
        heldY = keyY();
      }
      press(b);
      b.keys++;
      if (swipe) b.queuedSwipe = swipe[1];
      e.preventDefault();
    } else if (keysDraw) {
      pattern.add(keyX(), keyY());
    }
    if (e.code.startsWith('Arrow')) e.preventDefault();
  });

  window.addEventListener('keyup', (e) => {
    held.delete(e.code);
    const id = KEY_TO_SWIPE[e.code]?.[0] ?? KEY_TO_BUTTON[e.code];
    if (id) {
      const b = buttons[id];
      b.keys = Math.max(0, b.keys - 1);
      release(b);
      if (id === 'skill' && b.keys === 0) keysDraw = false;
    } else if (keysDraw) {
      // Letting go of one key of a diagonal is not a new direction; letting go of all is the centre.
      if (keyX() === 0 && keyY() === 0) pattern.add(0, 0);
    }
  });

  window.addEventListener('blur', () => {
    held.clear();
    keysDraw = false;
    for (const id of BUTTON_IDS) {
      const b = buttons[id];
      if (b.keys > 0) {
        b.keys = 0;
        release(b);
      }
    }
  });

  return {
    get moveX() {
      return moveX;
    },
    get moveY() {
      return moveY;
    },
    get lookX() {
      return lookX;
    },

    button(id: ButtonId): ButtonState {
      return buttons[id];
    },
    skillPattern: pattern,

    setMove(x: number, y: number): void {
      touchX = Number.isFinite(x) ? x : 0;
      touchY = Number.isFinite(y) ? y : 0;
    },

    setButton(id: ButtonId, down: boolean): void {
      const b = buttons[id];
      if (down === b.touch) return;
      if (down) {
        press(b);
        b.touch = true;
      } else {
        b.touch = false;
        release(b);
      }
    },

    setSwipe(id: ButtonId, dir: SwipeDir): void {
      if (buttons[id].touch) buttons[id].queuedSwipe = dir;
    },

    moveSkillStick(x: number, y: number): void {
      if (buttons.skill.touch && Number.isFinite(x) && Number.isFinite(y)) pattern.add(x, y);
    },

    addLook(radians: number): void {
      if (Number.isFinite(radians)) lookQueued += radians;
    },

    beginFrame(dt: number): void {
      let x = touchX + (keysDraw ? heldX : keyX());
      let y = touchY + (keysDraw ? heldY : keyY());
      const len = Math.hypot(x, y);
      if (len > 1) {
        x /= len;
        y /= len;
      }
      moveX = x;
      moveY = y;

      let keyLook = 0;
      if (held.has('KeyQ')) keyLook += 1;
      if (held.has('KeyE')) keyLook -= 1;
      lookX = lookQueued + keyLook * KEY_LOOK_SPEED * dt;
      lookQueued = 0;

      for (const id of BUTTON_IDS) {
        const b = buttons[id];
        b.down = b.touch || b.keys > 0;
        b.pressed = b.queuedPress;
        b.queuedPress = false;
        b.swipe = b.queuedSwipe;
        b.queuedSwipe = null;
        if (b.pressed) b.heldTime = 0;
        else if (b.down) b.heldTime += dt;

        if (b.queuedRelease && !b.down) {
          // A tap that went down and up inside one frame reports pressed now and released next frame.
          if (b.pressed) {
            b.released = false;
          } else {
            b.released = true;
            b.queuedRelease = false;
          }
        } else {
          b.released = false;
          b.queuedRelease = false;
        }
      }
    },
  };
}
