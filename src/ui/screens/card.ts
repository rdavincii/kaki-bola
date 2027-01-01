/**
 * Full-screen story card: chapter titles and the ending.
 * Way out: the button (or Enter on a keyboard).
 */
import { btn, el } from '../dom';
import type { Modal, Shell } from '../shell';

export function showCard(
  shell: Shell,
  title: string,
  lines: string[],
  buttonLabel: string | undefined,
  finish: () => void,
): void {
  const root = el('div', 'kb-modal kb-card');
  root.appendChild(el('div', 'kb-bunting'));

  const inner = el('div', 'kb-scroll kb-card__inner');
  inner.appendChild(el('h2', 'kb-card__title', title));
  lines.forEach((text, i) => {
    const p = el('p', 'kb-card__line', text);
    p.style.setProperty('--i', String(i));
    inner.appendChild(p);
  });

  function done(): void {
    shell.sfx('ui_confirm');
    shell.close(modal);
    finish();
  }

  const go = btn('kb-btn kb-btn--big kb-card__btn', buttonLabel || 'Continue', done);
  go.style.setProperty('--i', String(lines.length));
  inner.appendChild(go);
  root.appendChild(inner);

  const modal: Modal = { el: root, onPrimary: done };
  shell.open(modal);
}
