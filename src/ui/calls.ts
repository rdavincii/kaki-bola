/**
 * UI department: the call-outs for tricks ("PANNA! +300") at the left edge of the screen.
 * The newest is on top and the biggest; what came before it moves down and shrinks. Three
 * nodes are made once and taken in turn, so a flurry of tricks never adds to the page.
 * They run on timers, like the toasts, and never block play.
 */
import { Txt, el } from './dom';

const SLOTS = 3;
/** Must match the length of the kb-call animations in hud.css. */
const LIFE_MS = 1300;

interface Call {
  el: HTMLElement;
  word: Txt;
  points: Txt;
  timer: number;
}

export interface Calls {
  readonly el: HTMLElement;
  show(text: string, points: number, size: 0 | 1 | 2): void;
  clear(): void;
}

export function createCalls(): Calls {
  const root = el('div', 'kb-calls');
  /** Newest first. Every call lives equally long, so the ones on screen are always at the front. */
  const calls: Call[] = [];
  for (let i = 0; i < SLOTS; i++) {
    const node = el('div', 'kb-call');
    const word = el('span', 'kb-call__word');
    const points = el('span', 'kb-call__pts');
    node.append(word, points);
    root.appendChild(node);
    calls.push({ el: node, word: new Txt(word), points: new Txt(points), timer: 0 });
  }

  return {
    el: root,

    show(text: string, points: number, size: 0 | 1 | 2): void {
      const c = calls.pop();
      if (!c) return;
      calls.unshift(c);
      window.clearTimeout(c.timer);
      c.el.className = `kb-call kb-call--${size}`;
      c.word.set(text);
      c.points.set(points > 0 ? `+${points}` : '');
      for (let i = 0; i < SLOTS; i++) {
        calls[i].el.style.order = String(i);
        calls[i].el.classList.toggle('is-old', i > 0);
      }
      void c.el.offsetWidth; // restart the entrance animation
      c.el.classList.add('is-on');
      c.timer = window.setTimeout(() => c.el.classList.remove('is-on'), LIFE_MS);
    },

    clear(): void {
      for (const c of calls) {
        window.clearTimeout(c.timer);
        c.el.classList.remove('is-on');
      }
    },
  };
}
