/**
 * Unified input. Touch controls (UI department) feed it through setMove / setButton / addLook.
 * The keyboard is wired here for desktop testing:
 *   move WASD or arrows · pass J · shoot K or Space · skill L · sprint Shift
 *   interact F or Enter · camera Q / E
 */
import type { ButtonId, ButtonState, InputApi } from './contracts';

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

const KEY_LOOK_SPEED = 2.2; // radians per second

interface Button extends ButtonState {
  touch: boolean;
  keys: number;
  queuedPress: boolean;
  queuedRelease: boolean;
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
    };
  }

  const held = new Set<string>();
  let touchX = 0;
  let touchY = 0;
  let lookQueued = 0;

  let moveX = 0;
  let moveY = 0;
  let lookX = 0;

  function press(b: Button): void {
    if (!b.touch && b.keys === 0) b.queuedPress = true;
  }
  function release(b: Button): void {
    if (!b.touch && b.keys === 0) b.queuedRelease = true;
  }

  window.addEventListener('keydown', (e) => {
    if (isTyping(e.target)) return;
    if (e.repeat) return;
    held.add(e.code);
    const id = KEY_TO_BUTTON[e.code];
    if (id) {
      const b = buttons[id];
      press(b);
      b.keys++;
      e.preventDefault();
    }
    if (e.code.startsWith('Arrow')) e.preventDefault();
  });

  window.addEventListener('keyup', (e) => {
    held.delete(e.code);
    const id = KEY_TO_BUTTON[e.code];
    if (id) {
      const b = buttons[id];
      b.keys = Math.max(0, b.keys - 1);
      release(b);
    }
  });

  window.addEventListener('blur', () => {
    held.clear();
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

    addLook(radians: number): void {
      if (Number.isFinite(radians)) lookQueued += radians;
    },

    beginFrame(dt: number): void {
      let kx = 0;
      let ky = 0;
      if (held.has('KeyA') || held.has('ArrowLeft')) kx -= 1;
      if (held.has('KeyD') || held.has('ArrowRight')) kx += 1;
      if (held.has('KeyW') || held.has('ArrowUp')) ky += 1;
      if (held.has('KeyS') || held.has('ArrowDown')) ky -= 1;

      let x = touchX + kx;
      let y = touchY + ky;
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
