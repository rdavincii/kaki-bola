/**
 * Dialogue: a box along the bottom with a speaker plate and typewriter text.
 * First tap completes the line, the next tap moves on. Choices are large buttons.
 * Narrator lines (empty speaker) have no plate and sit on ink instead of paper.
 *
 * One box is reused for the whole game. When a conversation ends the box stays up
 * until the next frame, so a follow-up dialogue() call continues without a flicker.
 */
import type { DialogueLine } from '../../core/contracts';
import { btn, clear, el, hex, textOn } from '../dom';
import type { Modal, Shell } from '../shell';

/** Characters per second. */
const TYPE_SPEED = 52;
/** Extra pause after these characters, in seconds. */
const PAUSE: Record<string, number> = { '.': 0.16, '!': 0.16, '?': 0.16, ',': 0.07, ';': 0.07, ':': 0.07 };
/** Ignore taps this soon after the box opens, so the tap that started the talk cannot skip it. */
const OPEN_GUARD_MS = 260;

export interface Dialogue {
  run(lines: DialogueLine[], choices: string[] | undefined, finish: (choice: number) => void): void;
}

export function createDialogue(shell: Shell): Dialogue {
  const root = el('div', 'kb-modal kb-dlg');
  const choicesEl = el('div', 'kb-dlg__choices');
  const box = el('div', 'kb-dlg__box');
  const plate = el('div', 'kb-dlg__plate');
  const textEl = el('p', 'kb-dlg__text');
  const shownEl = el('span', 'kb-dlg__shown');
  const restEl = el('span', 'kb-dlg__rest');
  restEl.setAttribute('aria-hidden', 'true');
  textEl.append(shownEl, restEl);
  const nextEl = el('div', 'kb-dlg__next');
  box.append(plate, textEl, nextEl);
  root.append(choicesEl, box);

  let lines: DialogueLine[] = [];
  let choices: string[] = [];
  let finishFn: ((choice: number) => void) | null = null;
  let index = 0;
  let chars: string[] = [];
  let count = 0;
  let shown = '';
  let wait = 0;
  let typing = false;
  let choicesUp = false;
  let openedAt = 0;
  /** The conversation ended this frame; close on the next frame unless another one starts. */
  let lingering = false;

  const modal: Modal = {
    el: root,
    onPrimary: advance,
    onDigit: (n) => {
      if (choicesUp && n >= 1 && n <= choices.length) pick(n - 1);
    },
  };

  root.addEventListener('click', advance);

  function end(choice: number): void {
    const done = finishFn;
    if (!done) return;
    finishFn = null;
    typing = false;
    choicesUp = false;
    clear(choicesEl);
    root.classList.remove('has-choices');
    lingering = true;
    done(choice);
  }

  function pick(i: number): void {
    if (!finishFn || !choicesUp) return;
    shell.sfx('ui_confirm');
    end(i);
  }

  function showChoices(): void {
    choicesUp = true;
    clear(choicesEl);
    choices.forEach((label, i) => {
      choicesEl.appendChild(btn('kb-btn kb-btn--choice', label, () => pick(i)));
    });
    root.classList.add('has-choices');
  }

  function lineDone(): void {
    typing = false;
    shownEl.textContent = chars.join('');
    restEl.textContent = '';
    const last = index >= lines.length - 1;
    if (last && choices.length > 0) showChoices();
    else box.classList.add('is-waiting');
  }

  function startLine(): void {
    const line = lines[index];
    const narrator = line.speaker.length === 0;
    root.classList.toggle('kb-dlg--narrator', narrator);
    box.classList.remove('is-waiting');
    if (!narrator) {
      plate.textContent = line.speaker;
      const tint = line.look ? line.look.kitColor : 0xffc21a;
      plate.style.background = hex(tint);
      plate.style.color = textOn(tint);
    }
    chars = Array.from(line.text);
    count = 0;
    shown = '';
    wait = 0;
    shownEl.textContent = '';
    restEl.textContent = line.text;
    shell.sfx('dialogue');
    if (chars.length === 0 || shell.reducedMotion()) lineDone();
    else typing = true;
  }

  function advance(): void {
    if (!finishFn) return;
    if (performance.now() - openedAt < OPEN_GUARD_MS) return;
    if (typing) {
      lineDone();
      return;
    }
    if (choicesUp) return; // a choice must be picked
    if (index < lines.length - 1) {
      index++;
      startLine();
      return;
    }
    shell.sfx('ui_tap');
    end(-1);
  }

  // One permanent ticker: two cheap checks on frames where nothing is happening.
  shell.tick((dt) => {
    if (lingering && !finishFn) {
      lingering = false;
      shell.close(modal);
      return;
    }
    if (!typing) return;
    wait -= dt;
    let grew = false;
    let offset = shown.length;
    while (wait <= 0 && count < chars.length) {
      const ch = chars[count++];
      shown += ch;
      offset += ch.length;
      wait += 1 / TYPE_SPEED + (PAUSE[ch] ?? 0);
      grew = true;
    }
    if (!grew) return;
    if (count >= chars.length) {
      lineDone();
      return;
    }
    shownEl.textContent = shown;
    restEl.textContent = lines[index].text.slice(offset);
  });

  return {
    run(nextLines, nextChoices, finish): void {
      lines = nextLines;
      choices = nextChoices ?? [];
      index = 0;
      typing = false;
      choicesUp = false;
      lingering = false;
      clear(choicesEl);
      root.classList.remove('has-choices');

      if (lines.length === 0 && choices.length === 0) {
        // Nothing to show. Let a box left over from the previous call close on the next frame.
        lingering = shell.isOpen(modal);
        finish(-1);
        return;
      }

      finishFn = finish;
      const fresh = !shell.isOpen(modal);
      if (fresh) {
        openedAt = performance.now();
        shell.open(modal);
      }
      root.classList.toggle('is-bare', lines.length === 0);
      if (lines.length === 0) {
        // Choices with no line above them.
        chars = [];
        showChoices();
        return;
      }
      startLine();
    },
  };
}
