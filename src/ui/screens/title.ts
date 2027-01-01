/**
 * Title screen. The 3D showcase fills the right half, so everything here stays on the left.
 * Ways out: Continue, New game (with a confirm when a save would be replaced).
 */
import { btn, clear, el } from '../dom';
import type { Modal, Shell } from '../shell';

export function showTitle(
  shell: Shell,
  hasSave: boolean,
  finish: (choice: 'new' | 'continue') => void,
): void {
  const root = el('div', 'kb-modal kb-title');
  const col = el('div', 'kb-title__col');

  const logo = el('h1', 'kb-logo');
  logo.setAttribute('aria-label', 'Kaki Bola');
  logo.append(
    el('span', 'kb-logo__kaki', 'Kaki'),
    el('span', 'kb-logo__bola', 'Bola'),
    el('span', 'kb-logo__sticker', 'Taman Harmoni'),
  );
  const tag = el('p', 'kb-title__tag', 'From the taman court to the academy gates.');
  const actions = el('div', 'kb-title__actions');
  col.append(logo, tag, actions);
  root.appendChild(col);

  let confirming = false;

  function done(choice: 'new' | 'continue'): void {
    shell.sfx('ui_confirm');
    shell.close(modal);
    finish(choice);
  }

  function askNew(): void {
    if (!hasSave) {
      done('new');
      return;
    }
    shell.sfx('ui_tap');
    confirming = true;
    render();
  }

  function cancelNew(): void {
    if (!confirming) return;
    shell.sfx('ui_back');
    confirming = false;
    render();
  }

  function render(): void {
    clear(actions);
    // The confirm needs the room on a short screen, so the tag line steps aside.
    tag.hidden = confirming;
    if (confirming) {
      const note = el(
        'p',
        'kb-title__note',
        'Start a new career? Your saved one will be replaced.',
      );
      const row = el('div', 'kb-row');
      row.append(
        btn('kb-btn kb-btn--plain', 'Keep my save', cancelNew),
        btn('kb-btn kb-btn--danger', 'Start over', () => done('new')),
      );
      actions.append(note, row);
      return;
    }
    if (hasSave) {
      actions.append(
        btn('kb-btn kb-btn--big', 'Continue', () => done('continue')),
        btn('kb-btn kb-btn--plain', 'New game', askNew),
      );
    } else {
      actions.append(btn('kb-btn kb-btn--big', 'New game', askNew));
    }
  }

  const modal: Modal = {
    el: root,
    onPrimary: () => {
      if (confirming) return;
      if (hasSave) done('continue');
      else done('new');
    },
    onBack: cancelNew,
  };

  render();
  shell.open(modal);
}
