/**
 * KAKI BOLA — UI department.
 *
 * Every screen, the HUD and the touch controls, drawn as HTML and CSS over the canvas.
 * Mounted into #ui (index.html). No framework.
 *
 * Layers, bottom to top:
 *   controls   joystick, camera drag, action buttons     (src/ui/controls.ts)
 *   hud        objective, level, scoreboard, bars        (src/ui/hud.ts)
 *              trick call-outs                           (src/ui/calls.ts)
 *   modals     title, creator, dialogue, menu, pre-match, pause, results, card
 *   feedback   toasts and the banner                     (src/ui/feedback.ts)
 *   fade       the scene-change fade
 *   rotate     "turn your phone" overlay, portrait only
 *
 * Blocking: isBlocking() is true while any modal is open, and also while the phone is
 * held in portrait (the game cannot be played that way). HUD, toasts, banners and fades
 * never block.
 *
 * The screens that return a promise (title, creator, dialogue, pre-match, results, card)
 * share one queue: a second call while one is open waits its turn, and each promise
 * resolves exactly once.
 */
// The shop signs in the town are lettered in Bungee; the interface has its own stencil.
import '@fontsource/bungee/latin-400.css';
import '@fontsource/rubik/latin-400.css';
import '@fontsource/rubik/latin-500.css';
import '@fontsource/rubik/latin-700.css';
import './styles/base.css';
import './styles/controls.css';
import './styles/hud.css';
import './styles/screens.css';

import type {
  ButtonConfig,
  DialogueLine,
  GameContext,
  HudMode,
  MatchHud,
  MatchResult,
  MenuTab,
  MinigameHud,
  MinigameResult,
  PlayerProfile,
  PreMatchChoice,
  PreMatchInfo,
  SfxId,
  UiApi,
  XpAward,
} from '../core/contracts';
import { RECRUITS } from '../data/cast';
import { MOVES } from '../data/moves';
import { createControls } from './controls';
import { brightness, CREAM, el, hex, INK, textOn } from './dom';
import { createFeedback } from './feedback';
import { createHud } from './hud';
import { paintTextures } from './paint';
import { showCard } from './screens/card';
import { showCreator } from './screens/creator';
import { createDialogue } from './screens/dialogue';
import { createMenu } from './screens/menu';
import { createPause } from './screens/pause';
import { showPreMatch } from './screens/prematch';
import { showMatchResult, showMinigameResult } from './screens/results';
import { showTitle } from './screens/title';
import type { Modal, Shell, ToastKind } from './shell';

function isTyping(target: EventTarget | null): boolean {
  const node = target as HTMLElement | null;
  if (!node || !node.tagName) return false;
  return node.tagName === 'INPUT' || node.tagName === 'TEXTAREA' || node.isContentEditable;
}

/** A kit lighter than this does not show on paper, one darker than the second not on a black button. */
const PAPER_TONE = 225;
const TAR_TONE = 60;

export function createUi(ctx: GameContext): UiApi {
  const host = document.getElementById('ui') ?? document.body;
  const root = el('div', 'kb');
  root.dataset.hud = 'none';
  paintTextures(root);

  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  // Touch devices only: a desktop window that is taller than wide can still be played with
  // the keyboard, and has nothing to turn. Keep this query the same as the one in base.css.
  const portraitQuery = window.matchMedia('(orientation: portrait) and (pointer: coarse)');

  /* ------------------------------------------------------------------ */
  /* Shell: what the screens share                                       */
  /* ------------------------------------------------------------------ */

  const tickers: ((dt: number) => void)[] = [];
  const stack: Modal[] = [];
  let portrait = portraitQuery.matches;
  let blocked = false;
  let hudMode: HudMode = 'none';

  function sfx(id: SfxId): void {
    try {
      ctx.audio.play(id);
    } catch {
      /* The audio module is not ready: stay silent. */
    }
  }

  function safe<T>(fn: () => T, fallback: T): T {
    try {
      return fn();
    } catch (err) {
      console.warn('[ui] another module failed; showing a fallback', err);
      return fallback;
    }
  }

  const feedback = createFeedback();

  let shownCrew = -1;
  /** Swap one use of the crew's colour for ink or cream. null = the crew's colour after all. */
  function paint(use: 'pick' | 'held', stand: string | null): void {
    if (stand) {
      root.style.setProperty(`--${use}`, stand);
      root.style.setProperty(`--on-${use}`, stand === INK ? CREAM : INK);
    } else {
      root.style.removeProperty(`--${use}`);
      root.style.removeProperty(`--on-${use}`);
    }
  }
  function crew(color: number): void {
    if (color === shownCrew) return;
    shownCrew = color;
    root.style.setProperty('--crew', hex(color));
    root.style.setProperty('--on-crew', textOn(color));
    const tone = brightness(color);
    paint('pick', tone > PAPER_TONE ? INK : null);
    paint('held', tone < TAR_TONE ? CREAM : null);
  }
  /** The kit the player wears in the save. */
  function syncCrew(): void {
    const kit = ctx.state.profile?.kitColor;
    if (kit !== undefined) crew(kit);
  }
  syncCrew();

  const shell: Shell = {
    ctx,
    open(modal: Modal): void {
      if (stack.includes(modal)) return;
      stack.push(modal);
      modalLayer.appendChild(modal.el);
      syncBlocked();
    },
    close(modal: Modal): void {
      const i = stack.indexOf(modal);
      if (i < 0) return;
      stack.splice(i, 1);
      modal.el.remove();
      syncBlocked();
    },
    isOpen: (modal: Modal) => stack.includes(modal),
    sfx,
    toast: (text: string, kind?: ToastKind, lead?: string) => feedback.toast(text, kind, lead),
    crew,
    tick(fn: (dt: number) => void): () => void {
      tickers.push(fn);
      return () => {
        const i = tickers.indexOf(fn);
        if (i >= 0) tickers.splice(i, 1);
      };
    },
    reducedMotion: () => reduced.matches,
    safe,
  };

  /* ------------------------------------------------------------------ */
  /* Layers                                                              */
  /* ------------------------------------------------------------------ */

  const controls = createControls(ctx);
  const hud = createHud(shell, () => menu.open(), openPause);
  const modalLayer = el('div', 'kb-modals');
  const menu = createMenu(shell, () => hud.refreshRoam());
  const pause = createPause(shell);
  const dialogueBox = createDialogue(shell);

  const rotate = el('div', 'kb-rotate');
  const phone = el('div', 'kb-rotate__phone');
  phone.appendChild(el('div', 'kb-rotate__screen'));
  rotate.append(
    phone,
    el('div', 'kb-rotate__title', 'Turn your phone sideways'),
    el('p', 'kb-rotate__text', 'Kaki Bola plays in landscape. Your game is paused until you do.'),
  );

  root.append(
    controls.el,
    hud.el,
    modalLayer,
    feedback.toastsEl,
    feedback.bannerEl,
    feedback.fadeEl,
    rotate,
  );
  host.appendChild(root);

  // Ask for the display font early so the title does not flash in a fallback face.
  try {
    void document.fonts.load("1em 'Kaki Stencil'");
    void document.fonts.load('700 1em Rubik');
  } catch {
    /* Font loading API missing: the fonts still load when first used. */
  }

  function syncBlocked(): void {
    const next = stack.length > 0 || portrait;
    if (next === blocked) return;
    blocked = next;
    root.classList.toggle('kb--blocked', next);
    controls.setBlocked(next);
  }

  function openPause(): void {
    if (stack.length > 0) return;
    if (hudMode === 'match') pause.open('match');
    else if (hudMode === 'minigame') pause.open('minigame');
  }

  /* ------------------------------------------------------------------ */
  /* The queue for promise-returning screens                             */
  /* ------------------------------------------------------------------ */

  const waiting: (() => void)[] = [];
  let flowBusy = false;

  function flow<T>(run: (finish: (value: T) => void) => void): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const start = (): void => {
        flowBusy = true;
        let settled = false;
        const finish = (value: T): void => {
          if (settled) return;
          settled = true;
          flowBusy = false;
          resolve(value);
          const next = waiting.shift();
          if (next) next();
        };
        try {
          run(finish);
        } catch (err) {
          if (settled) return;
          settled = true;
          flowBusy = false;
          reject(err);
          const next = waiting.shift();
          if (next) next();
        }
      };
      if (flowBusy) waiting.push(start);
      else start();
    });
  }

  /* ------------------------------------------------------------------ */
  /* Orientation, focus and the keyboard                                 */
  /* ------------------------------------------------------------------ */

  const onOrientation = (): void => {
    portrait = portraitQuery.matches;
    syncBlocked();
  };
  if (typeof portraitQuery.addEventListener === 'function') {
    portraitQuery.addEventListener('change', onOrientation);
  } else {
    portraitQuery.addListener(onOrientation);
  }
  syncBlocked();

  // A finger that was down when the page lost focus never sends pointerup.
  window.addEventListener('blur', () => {
    controls.releaseAll();
    swallowed.clear();
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) return;
    controls.releaseAll();
    // Coming back from another app should not drop the player straight into live play.
    openPause();
  });

  root.addEventListener('contextmenu', (e) => {
    if (!isTyping(e.target)) e.preventDefault();
  });

  /*
   * Keyboard, for desktop testing. While a modal is open the keys belong to it:
   * they are stopped here, in the capture phase, so the game input (src/core/input.ts)
   * never sees a press that was meant for a menu. The matching keyup is stopped too.
   */
  const swallowed = new Set<string>();
  window.addEventListener(
    'keydown',
    (e) => {
      if (stack.length === 0) {
        // This press goes to the game, so its release must reach the game as well.
        swallowed.delete(e.code);
        if (e.code === 'Escape' && !e.repeat && !portrait) {
          if (hudMode === 'roam') menu.open();
          else openPause();
        }
        return;
      }
      if (isTyping(e.target)) {
        if (e.code === 'Enter' || e.code === 'Escape') (e.target as HTMLElement).blur();
        return;
      }
      if (e.code === 'Tab') return;
      e.stopPropagation();
      const primary = e.code === 'Enter' || e.code === 'NumpadEnter' || e.code === 'Space' || e.code === 'KeyF';
      if (primary || e.code.startsWith('Arrow')) e.preventDefault();
      // A repeat belongs to a key that went down before the modal opened: the game input
      // saw that press, so it must also see the release. Only fresh presses are swallowed.
      if (e.repeat) return;
      swallowed.add(e.code);
      const top = stack[stack.length - 1];
      if (primary) top.onPrimary?.();
      else if (e.code === 'Escape' || e.code === 'Backspace') top.onBack?.();
      else if (e.code.startsWith('Digit')) top.onDigit?.(Number(e.code.slice(5)));
    },
    { capture: true },
  );
  window.addEventListener(
    'keyup',
    (e) => {
      if (swallowed.delete(e.code)) e.stopPropagation();
    },
    { capture: true },
  );

  /* ------------------------------------------------------------------ */
  /* Events from the rest of the game                                    */
  /* ------------------------------------------------------------------ */

  ctx.events.on('story:changed', () => {
    if (hudMode === 'roam') hud.refreshObjective();
  });
  ctx.events.on('scene:entered', ({ id }) => {
    if (id !== 'roam') return;
    hud.refreshObjective();
    hud.refreshRoam();
  });
  ctx.events.on('state:changed', () => {
    syncCrew();
    menu.invalidate();
    if (hudMode === 'roam') hud.refreshRoam();
  });
  ctx.events.on('settings:changed', () => menu.invalidate());

  // After a match or a minigame the result screen shows the XP, so toasts are for free roam only.
  ctx.events.on('xp:gained', ({ amount, reason }) => {
    if (hudMode !== 'roam' || amount <= 0) return;
    feedback.toast(reason, 'xp', `+${amount} XP`);
    hud.refreshRoam();
  });
  ctx.events.on('level:up', ({ level, points }) => {
    menu.invalidate();
    // After a match or a minigame the result screen plays the sound with its level-up block.
    if (hudMode !== 'roam') return;
    sfx('levelup');
    feedback.toast(
      points > 0
        ? `+${points} attribute ${points === 1 ? 'point' : 'points'}. Open the menu to spend ${points === 1 ? 'it' : 'them'}.`
        : 'You are getting better.',
      'level',
      `Level ${level}`,
    );
    hud.refreshRoam();
  });
  ctx.events.on('skill:unlocked', ({ id }) => {
    menu.invalidate();
    const move = MOVES[id];
    feedback.toast(move ? `${move.name}. ${move.how}.` : 'A new move.', 'good', 'New skill');
  });
  ctx.events.on('recruit:joined', ({ id }) => {
    menu.invalidate();
    const who = RECRUITS[id];
    feedback.toast(
      who ? `${who.name} “${who.nickname}” joined your team.` : 'Someone new joined your team.',
      'good',
      'New teammate',
    );
  });

  /* ------------------------------------------------------------------ */
  /* The API                                                             */
  /* ------------------------------------------------------------------ */

  return {
    update(dt: number): void {
      // Backwards, so a ticker can remove itself while the list is walked.
      for (let i = tickers.length - 1; i >= 0; i--) tickers[i](dt);
      controls.render();
      hud.render();
    },

    isBlocking: () => blocked,

    titleScreen(hasSave: boolean): Promise<'new' | 'continue'> {
      return flow((finish) => showTitle(shell, hasSave, finish));
    },

    characterCreator(initial: PlayerProfile, onChange: (p: PlayerProfile) => void): Promise<PlayerProfile> {
      return flow((finish) => showCreator(shell, initial, onChange, finish));
    },

    dialogue(lines: DialogueLine[], choices?: string[]): Promise<number> {
      return flow((finish) => dialogueBox.run(lines, choices, finish));
    },

    preMatch(info: PreMatchInfo): Promise<PreMatchChoice | null> {
      return flow((finish) => showPreMatch(shell, info, finish));
    },

    matchResult(result: MatchResult, award: XpAward): Promise<void> {
      return flow<void>((finish) => showMatchResult(shell, result, award, () => finish()));
    },

    minigameResult(result: MinigameResult, award: XpAward): Promise<'retry' | 'done'> {
      return flow((finish) => showMinigameResult(shell, result, award, finish));
    },

    card(title: string, lines: string[], buttonLabel?: string): Promise<void> {
      return flow<void>((finish) => showCard(shell, title, lines, buttonLabel, () => finish()));
    },

    showHud(mode: HudMode): void {
      if (mode === 'none') {
        // A scene is being left: forget its button setup and its numbers.
        controls.resetConfig();
        hud.resetScene();
        pause.dismiss();
      }
      hudMode = mode;
      root.dataset.hud = mode;
      controls.setMode(mode);
      hud.setMode(mode);
      if (mode === 'roam') {
        hud.refreshRoam();
        hud.refreshObjective();
      }
    },

    configureButtons(cfg: ButtonConfig): void {
      controls.configure(cfg);
    },

    setPrompt(text: string | null): void {
      controls.setPrompt(text);
    },

    setMatchHud(h: Partial<MatchHud>): void {
      hud.setMatch(h);
    },

    setMinigameHud(h: Partial<MinigameHud>): void {
      hud.setMini(h);
    },

    toast(text: string, kind: 'info' | 'good' | 'bad' | 'xp' = 'info'): void {
      feedback.toast(text, kind);
    },

    banner(title: string, sub?: string, seconds?: number): Promise<void> {
      return feedback.banner(title, sub, seconds);
    },

    styleCall(text: string, points: number, size: 0 | 1 | 2): void {
      hud.styleCall(text, points, size);
    },

    fade(toBlack: boolean, seconds?: number): Promise<void> {
      return feedback.fade(toBlack, seconds);
    },

    openMenu(tab?: MenuTab): void {
      menu.open(tab);
    },
  };
}
