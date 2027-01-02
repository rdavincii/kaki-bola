/**
 * Pause menu for matches and minigames.
 * Controls shows how every button and skill pattern works.
 * Ways out: Resume, or Forfeit / Quit after a confirm (which tells the scene to end).
 */
import { btn, clear, el } from '../dom';
import { buildGuide } from '../guide';
import type { Modal, Shell } from '../shell';

export type PauseKind = 'match' | 'minigame';

export interface Pause {
  open(kind: PauseKind): void;
  /** Close without a sound, for when the scene ends underneath the menu. */
  dismiss(): void;
}

export function createPause(shell: Shell): Pause {
  const root = el('div', 'kb-modal kb-scrim kb-center');
  const sheet = el('div', 'kb-sheet kb-pause');
  sheet.appendChild(el('div', 'kb-awning'));
  const title = el('h2', 'kb-h2 kb-pause__title', 'Paused');
  const note = el('p', 'kb-pause__note');
  const guide = el('div', 'kb-pause__guide');
  const actions = el('div', 'kb-pause__actions');
  sheet.append(title, note, guide, actions);
  root.appendChild(sheet);

  let kind: PauseKind = 'match';
  let confirming = false;
  let reading = false;

  const modal: Modal = { el: root, onPrimary: resume, onBack: back };

  function resume(): void {
    if (!shell.isOpen(modal)) return;
    shell.sfx('ui_back');
    shell.close(modal);
  }

  function back(): void {
    if (confirming || reading) {
      shell.sfx('ui_back');
      confirming = false;
      reading = false;
      render();
    } else {
      resume();
    }
  }

  function leave(): void {
    if (!shell.isOpen(modal)) return;
    shell.sfx('ui_confirm');
    shell.close(modal);
    if (kind === 'match') shell.ctx.events.emit('match:forfeit', {});
    else shell.ctx.events.emit('minigame:quit', {});
  }

  function render(): void {
    clear(actions);
    clear(guide);
    sheet.classList.toggle('is-wide', reading);
    if (reading) {
      title.textContent = 'Controls';
      note.hidden = true;
      guide.appendChild(buildGuide(shell.ctx));
      actions.append(btn('kb-btn kb-btn--big', 'Back', back));
      return;
    }
    const leaveWord = kind === 'match' ? 'Forfeit' : 'Quit';
    if (confirming) {
      title.textContent = kind === 'match' ? 'Forfeit the match?' : 'Quit this round?';
      note.textContent =
        kind === 'match' ? 'It goes down as a loss.' : "This attempt won't count.";
      note.hidden = false;
      actions.append(
        btn('kb-btn kb-btn--plain', 'Keep playing', back),
        btn('kb-btn kb-btn--danger', leaveWord, leave),
      );
      return;
    }
    title.textContent = 'Paused';
    note.hidden = true;
    actions.append(
      btn('kb-btn kb-btn--big', 'Resume', resume),
      ...(kind === 'match'
        ? [
            btn('kb-btn kb-btn--plain', 'Controls', () => {
              shell.sfx('ui_tap');
              reading = true;
              render();
            }),
          ]
        : []),
      btn('kb-btn kb-btn--plain', leaveWord, () => {
        shell.sfx('ui_tap');
        confirming = true;
        render();
      }),
    );
  }

  return {
    open(nextKind: PauseKind): void {
      if (shell.isOpen(modal)) return;
      kind = nextKind;
      confirming = false;
      reading = false;
      render();
      shell.sfx('ui_tap');
      shell.open(modal);
    },
    dismiss(): void {
      if (shell.isOpen(modal)) shell.close(modal);
    },
  };
}
