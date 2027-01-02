/**
 * UI department: feedback that never blocks play: toasts, the big centre banner
 * and the screen fade. These run on timers, not on the frame loop, so a fade
 * still finishes when the tab was in the background.
 */
import { clear, el } from './dom';
import type { ToastKind } from './shell';

const TOAST_MS = 2600;
const TOAST_LEVEL_MS = 3800;
const TOAST_EXIT_MS = 220;
const MAX_TOASTS = 3;
/** The title a match gives its banner when the user's side scores: it gets the crew's colour. */
const GOAL = 'GOAL!';
/** A part of a banner's second line that is a score. Parts are divided by a middle dot. */
const SCORE = /^\d+ - \d+$/;

interface ToastItem {
  el: HTMLElement;
  key: string;
  timer: number;
}

export interface Feedback {
  readonly toastsEl: HTMLElement;
  readonly bannerEl: HTMLElement;
  readonly fadeEl: HTMLElement;
  toast(text: string, kind?: ToastKind, lead?: string): void;
  banner(title: string, sub?: string, seconds?: number): Promise<void>;
  fade(toBlack: boolean, seconds?: number): Promise<void>;
}

export function createFeedback(): Feedback {
  /* ---------------- toasts ---------------- */

  const toastsEl = el('div', 'kb-toasts');
  toastsEl.setAttribute('role', 'status');
  const toasts: ToastItem[] = [];

  function drop(item: ToastItem): void {
    const i = toasts.indexOf(item);
    if (i < 0) return;
    toasts.splice(i, 1);
    window.clearTimeout(item.timer);
    item.el.classList.add('is-out');
    window.setTimeout(() => item.el.remove(), TOAST_EXIT_MS);
  }

  function toast(text: string, kind: ToastKind = 'info', lead?: string): void {
    const key = `${kind}|${lead ?? ''}|${text}`;
    const life = kind === 'level' ? TOAST_LEVEL_MS : TOAST_MS;

    // The same message again while it is still up: keep the one on screen a little longer.
    const same = toasts.find((t) => t.key === key);
    if (same) {
      window.clearTimeout(same.timer);
      same.timer = window.setTimeout(() => drop(same), life);
      return;
    }

    const node = el('div', `kb-toast kb-toast--${kind}`);
    if (lead) node.appendChild(el('strong', 'kb-toast__lead', lead));
    node.appendChild(el('span', 'kb-toast__text', text));
    const item: ToastItem = { el: node, key, timer: 0 };
    item.timer = window.setTimeout(() => drop(item), life);
    toasts.push(item);
    toastsEl.appendChild(node);
    while (toasts.length > MAX_TOASTS) drop(toasts[0]);
  }

  /* ---------------- banner ---------------- */

  const bannerEl = el('div', 'kb-banner');
  const bannerTitle = el('div', 'kb-banner__title');
  const bannerSub = el('div', 'kb-banner__sub');
  bannerEl.append(bannerTitle, bannerSub);
  let bannerTimer = 0;
  let bannerDone: (() => void) | null = null;

  function endBanner(): void {
    window.clearTimeout(bannerTimer);
    bannerEl.classList.remove('is-on');
    const done = bannerDone;
    bannerDone = null;
    if (done) done();
  }

  function banner(title: string, sub?: string, seconds = 1.8): Promise<void> {
    // A new banner replaces the one on screen; the older promise resolves right away.
    endBanner();
    bannerTitle.textContent = title;
    bannerEl.classList.toggle('is-goal', title === GOAL);
    clear(bannerSub);
    for (const part of (sub ?? '').split('·')) {
      const text = part.trim();
      if (text) bannerSub.appendChild(el('span', SCORE.test(text) ? 'kb-banner__score' : undefined, text));
    }
    bannerSub.classList.toggle('is-on', !!sub);
    void bannerEl.offsetWidth; // restart the entrance animation
    bannerEl.style.setProperty('--life', `${Math.max(0.4, seconds)}s`);
    bannerEl.classList.add('is-on');
    return new Promise<void>((resolve) => {
      bannerDone = resolve;
      bannerTimer = window.setTimeout(endBanner, Math.max(0.4, seconds) * 1000);
    });
  }

  /* ---------------- fade ---------------- */

  // Starts black: the page opens on the ink background and main fades in from it.
  const fadeEl = el('div', 'kb-fade is-black');
  let black = true;
  let fadeTimer = 0;
  let fadeDone: (() => void) | null = null;

  function settleFade(): void {
    window.clearTimeout(fadeTimer);
    const done = fadeDone;
    fadeDone = null;
    if (done) done();
  }

  function fade(toBlack: boolean, seconds = 0.32): Promise<void> {
    // A fade that is still running is cut short; its promise resolves now.
    settleFade();
    if (toBlack === black) return Promise.resolve();
    black = toBlack;
    const s = Math.max(0, seconds);
    fadeEl.style.transitionDuration = `${s}s`;
    fadeEl.classList.toggle('is-black', toBlack);
    return new Promise<void>((resolve) => {
      fadeDone = resolve;
      fadeTimer = window.setTimeout(settleFade, s * 1000 + 40);
    });
  }

  return { toastsEl, bannerEl, fadeEl, toast, banner, fade };
}
