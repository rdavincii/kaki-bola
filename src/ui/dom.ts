/**
 * UI department: DOM helpers, icons and the words shared by several screens.
 * Game text always goes in through textContent, never through innerHTML.
 */
import type { AttributeKey, Attributes, HairStyle, Position } from '../core/contracts';
import { ATTRIBUTE_KEYS } from '../core/contracts';

const SVG_NS = 'http://www.w3.org/2000/svg';

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/** A real <button>. The tap never bubbles to the screen behind it. */
export function btn(className: string, label: string, onTap: () => void): HTMLButtonElement {
  const b = el('button', className);
  b.type = 'button';
  if (label) b.textContent = label;
  b.addEventListener('click', (e) => {
    e.stopPropagation();
    if (b.disabled) return;
    onTap();
  });
  return b;
}

export function clear(node: Element): void {
  node.replaceChildren();
}

/* ------------------------------------------------------------------ */
/* Colour                                                              */
/* ------------------------------------------------------------------ */

export const INK = '#17181c';
export const CREAM = '#f6f4ee';

export function hex(color: number): string {
  return '#' + (color & 0xffffff).toString(16).padStart(6, '0');
}

/** How light a colour looks, 0 (black) to 255 (white). */
export function brightness(color: number): number {
  const r = (color >> 16) & 255;
  const g = (color >> 8) & 255;
  const b = color & 255;
  return (r * 299 + g * 587 + b * 114) / 1000;
}

/** Ink on light colours, cream on dark ones. */
export function textOn(color: number): string {
  return brightness(color) > 150 ? INK : CREAM;
}

/* ------------------------------------------------------------------ */
/* Cached writers: the HUD calls these every frame, the DOM is only    */
/* touched when the value really changed.                              */
/* ------------------------------------------------------------------ */

export class Txt {
  private last: string | null = null;
  constructor(readonly el: HTMLElement) {}
  set(value: string): void {
    if (value === this.last) return;
    this.last = value;
    this.el.textContent = value;
  }
}

export class Num {
  private last = Number.NaN;
  constructor(
    readonly el: HTMLElement,
    private readonly format: (n: number) => string = String,
  ) {}
  /** Returns true when the shown value changed. */
  set(value: number): boolean {
    if (value === this.last) return false;
    this.last = value;
    this.el.textContent = this.format(value);
    return true;
  }
}

/** Toggle a class only when the wanted state differs from what is cached. */
export class Flag {
  private on: boolean | null = null;
  constructor(
    readonly el: Element,
    private readonly className: string,
  ) {}
  set(on: boolean): void {
    if (on === this.on) return;
    this.on = on;
    this.el.classList.toggle(this.className, on);
  }
}

/* ------------------------------------------------------------------ */
/* Icons: 24 x 24, filled with currentColor                            */
/* ------------------------------------------------------------------ */

const ICONS = {
  menu: 'M3 5h18v3H3zM3 10.5h18v3H3zM3 16h18v3H3z',
  pause: 'M6 4h4.5v16H6zM13.5 4H18v16h-4.5z',
  close:
    'M5.6 3.5 12 9.9l6.4-6.4 2.1 2.1L14.1 12l6.4 6.4-2.1 2.1L12 14.1l-6.4 6.4-2.1-2.1L9.9 12 3.5 5.6z',
  lock: 'M7 10V7.5a5 5 0 0 1 10 0V10h1.5v11h-13V10zm2.5 0h5V7.5a2.5 2.5 0 0 0-5 0z',
  check: 'M9.2 16.6 4.9 12.3l-2.1 2.1 6.4 6.4L21.2 8.8l-2.1-2.1z',
  bolt: 'M13.5 2 4.5 13.5H10L8.5 22l10-12.5h-6z',
  star: 'M12 2l2.47 6.6 7.04.31-5.52 4.39 1.89 6.79L12 16.2l-5.88 3.89 1.89-6.79-5.52-4.39 7.04-.31z',
  ball:
    'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm0 2.2a7.8 7.8 0 1 1 0 15.6 7.8 7.8 0 0 1 0-15.6z' +
    'M12 8.2l3.61 2.63-1.38 4.24H9.77l-1.38-4.24z',
  pass: 'M3 10.2h10.5V5.5L21.5 12l-8 6.5v-4.7H3z',
  talk: 'M4 4h16v11.5h-8.2L7 20v-4.5H4z',
  person: 'M12 2.5a4.6 4.6 0 1 0 0 9.2 4.6 4.6 0 0 0 0-9.2zM3.5 21.5c0-5 3.6-8 8.5-8s8.5 3 8.5 8z',
} as const;

export type IconName = keyof typeof ICONS;

export function icon(name: IconName): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'kb-ico');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', ICONS[name]);
  path.setAttribute('fill', 'currentColor');
  path.setAttribute('fill-rule', 'evenodd');
  svg.appendChild(path);
  return svg;
}

/* ------------------------------------------------------------------ */
/* Words                                                               */
/* ------------------------------------------------------------------ */

export const ATTR_LABEL: Record<AttributeKey, string> = {
  pace: 'Pace',
  shooting: 'Shooting',
  passing: 'Passing',
  dribbling: 'Dribbling',
  defending: 'Defending',
  stamina: 'Stamina',
};

export const POSITION_LABEL: Record<Position, string> = {
  striker: 'Striker',
  playmaker: 'Playmaker',
  defender: 'Defender',
};

export const POSITION_BLURB: Record<Position, string> = {
  striker: 'Plays furthest up and finishes the chances.',
  playmaker: 'Runs the middle and picks the pass.',
  defender: 'Stays back and wins the ball.',
};

export const HAIR_LABEL: Record<HairStyle, string> = {
  short: 'Short',
  fade: 'Fade',
  spiky: 'Spiky',
  curly: 'Curly',
  long: 'Long',
  bald: 'Bald',
};

/** "+4 Shooting" for each attribute a position boosts. */
export function bonusLabels(bonus: Partial<Attributes>): string[] {
  const out: string[] = [];
  for (const key of ATTRIBUTE_KEYS) {
    const v = bonus[key];
    if (v) out.push(`${v > 0 ? '+' : ''}${v} ${ATTR_LABEL[key]}`);
  }
  return out;
}

/** One number for how good someone is: the rounded average of the six attributes. */
export function overall(a: Attributes): number {
  let sum = 0;
  for (const key of ATTRIBUTE_KEYS) sum += a[key];
  return Math.round(sum / ATTRIBUTE_KEYS.length);
}

/** Whole seconds as m:ss. */
export function clock(seconds: number): string {
  const s = Math.max(0, Math.ceil(seconds));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${r < 10 ? '0' : ''}${r}`;
}

export function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}
