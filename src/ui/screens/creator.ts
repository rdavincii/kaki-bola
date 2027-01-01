/**
 * Character creator, in three short steps: look, hair, position.
 * Three steps rather than one long sheet, so a phone screen shows each with little or no scrolling.
 * The 3D preview stands in the right half, so the panel keeps to the left.
 * Way out: "Start career" on the last step (there is nothing to go back to before a career exists).
 */
import type { HairStyle, PlayerProfile, Position } from '../../core/contracts';
import { POSITIONS } from '../../core/contracts';
import { HAIR_COLORS, HAIR_STYLES, KIT_COLORS, SKIN_TONES } from '../../data/cast';
import { HAIR_LABEL, POSITION_BLURB, POSITION_LABEL, bonusLabels, btn, clear, el, hex } from '../dom';
import type { Modal, Shell } from '../shell';

export const NAME_MAX = 12;
/** Used when the name is left empty: "new kid". */
export const NAME_FALLBACK = 'Budak Baru';

const SKIN_NAMES = ['Light', 'Tan', 'Brown', 'Dark', 'Deep'];
const HAIR_COLOR_NAMES = ['Black', 'Dark brown', 'Brown', 'Grey', 'Red', 'Blonde'];
const KIT_NAMES = ['Red', 'Yellow', 'Green', 'Blue', 'Purple', 'Orange', 'White', 'Ink'];

type Step = 1 | 2 | 3;
const STEP_LABEL: Record<Step, string> = { 1: '1 Look', 2: '2 Hair', 3: '3 Position' };
const STEP_HEADING: Record<Step, string> = {
  1: "Who's the new kid?",
  2: 'Sort out the hair',
  3: 'Where do you play?',
};
const STEPS: Step[] = [1, 2, 3];

export function cleanName(raw: string): string {
  const tidy = raw.replace(/\s+/g, ' ').trim();
  return Array.from(tidy).slice(0, NAME_MAX).join('').trim();
}

export function showCreator(
  shell: Shell,
  initial: PlayerProfile,
  onChange: (p: PlayerProfile) => void,
  finish: (p: PlayerProfile) => void,
): void {
  const p: PlayerProfile = { ...initial, name: cleanName(initial.name) };
  let step: Step = 1;

  function snapshot(): PlayerProfile {
    return { ...p, name: cleanName(p.name) || NAME_FALLBACK };
  }

  function changed(): void {
    try {
      onChange(snapshot());
    } catch (err) {
      console.error('[ui] character preview failed', err);
    }
  }

  const root = el('div', 'kb-modal kb-creator');
  const panel = el('div', 'kb-sheet kb-creator__panel');
  panel.appendChild(el('div', 'kb-awning'));

  const head = el('div', 'kb-steps');
  const stepBtns = STEPS.map((s) => btn('kb-step', STEP_LABEL[s], () => goTo(s)));
  head.append(...stepBtns);

  const body = el('div', 'kb-scroll kb-creator__body');
  const heading = el('h2', 'kb-h2');
  const lookPage = el('div', 'kb-creator__page');
  const hairPage = el('div', 'kb-creator__page');
  const posPage = el('div', 'kb-creator__page');
  const pages: Record<Step, HTMLElement> = { 1: lookPage, 2: hairPage, 3: posPage };
  body.append(heading, lookPage, hairPage, posPage);
  const foot = el('div', 'kb-creator__foot');
  panel.append(head, body, foot);
  root.appendChild(panel);

  /* ---------------- step 1: look, step 2: hair ---------------- */

  function field(label: string, control: HTMLElement): HTMLElement {
    const f = el('div', 'kb-field');
    f.append(el('div', 'kb-field__label', label), control);
    return f;
  }

  const nameInput = el('input', 'kb-input');
  nameInput.type = 'text';
  nameInput.maxLength = NAME_MAX;
  nameInput.placeholder = NAME_FALLBACK;
  nameInput.value = p.name;
  nameInput.autocomplete = 'off';
  nameInput.spellcheck = false;
  nameInput.setAttribute('autocapitalize', 'words');
  nameInput.setAttribute('autocorrect', 'off');
  nameInput.setAttribute('enterkeyhint', 'done');
  nameInput.setAttribute('aria-label', 'Your name');
  nameInput.addEventListener('input', () => {
    p.name = nameInput.value;
    changed();
  });
  lookPage.appendChild(field('Name', nameInput));

  /** A row of choices where exactly one is selected. */
  function picker<T>(
    className: string,
    values: readonly T[],
    current: () => T,
    build: (value: T, index: number) => HTMLButtonElement,
    choose: (value: T) => void,
  ): HTMLElement {
    const row = el('div', className);
    const nodes: HTMLButtonElement[] = [];
    const sync = (): void => {
      const now = current();
      values.forEach((v, i) => {
        const on = v === now;
        nodes[i].classList.toggle('is-on', on);
        nodes[i].setAttribute('aria-pressed', on ? 'true' : 'false');
      });
    };
    values.forEach((v, i) => {
      const b = build(v, i);
      b.addEventListener('click', (e) => {
        e.stopPropagation();
        if (current() === v) return;
        choose(v);
        shell.sfx('ui_tap');
        sync();
        changed();
      });
      nodes.push(b);
      row.appendChild(b);
    });
    sync();
    return row;
  }

  function swatch(color: number, name: string): HTMLButtonElement {
    const b = el('button', 'kb-swatch');
    b.type = 'button';
    b.setAttribute('aria-label', name);
    const dot = el('span', 'kb-swatch__dot');
    dot.style.background = hex(color);
    b.appendChild(dot);
    return b;
  }

  function chipBtn(label: string): HTMLButtonElement {
    const b = el('button', 'kb-chip', label);
    b.type = 'button';
    return b;
  }

  lookPage.append(
    field(
      'Skin',
      picker(
        'kb-swatches',
        SKIN_TONES,
        () => p.skinTone,
        (c, i) => swatch(c, SKIN_NAMES[i] ?? `Skin ${i + 1}`),
        (c) => (p.skinTone = c),
      ),
    ),
    field(
      'Kit colour',
      picker(
        'kb-swatches',
        KIT_COLORS,
        () => p.kitColor,
        (c, i) => swatch(c, KIT_NAMES[i] ?? `Kit colour ${i + 1}`),
        (c) => (p.kitColor = c),
      ),
    ),
  );

  hairPage.append(
    field(
      'Style',
      picker<HairStyle>(
        'kb-chips',
        HAIR_STYLES,
        () => p.hairStyle,
        (s) => chipBtn(HAIR_LABEL[s]),
        (s) => (p.hairStyle = s),
      ),
    ),
    field(
      'Colour',
      picker(
        'kb-swatches',
        HAIR_COLORS,
        () => p.hairColor,
        (c, i) => swatch(c, HAIR_COLOR_NAMES[i] ?? `Hair colour ${i + 1}`),
        (c) => (p.hairColor = c),
      ),
    ),
  );

  /* ---------------- step 3: position ---------------- */

  posPage.appendChild(
    picker<Position>(
      'kb-poscards',
      POSITIONS,
      () => p.position,
      (pos) => {
        const card = el('button', 'kb-poscard');
        card.type = 'button';
        card.appendChild(el('span', 'kb-poscard__name', POSITION_LABEL[pos]));
        card.appendChild(el('span', 'kb-poscard__blurb', POSITION_BLURB[pos]));
        const tags = el('span', 'kb-tags');
        const bonus = shell.safe(() => shell.ctx.progression.positionBonus(pos), {});
        for (const label of bonusLabels(bonus)) tags.appendChild(el('span', 'kb-tag kb-tag--good', label));
        if (tags.childElementCount > 0) card.appendChild(tags);
        return card;
      },
      (pos) => (p.position = pos),
    ),
  );
  posPage.appendChild(
    el('p', 'kb-fine', 'You can retrain to another position later, from the menu.'),
  );

  /* ---------------- steps ---------------- */

  function goTo(next: Step): void {
    if (next === step) return;
    shell.sfx(next > step ? 'ui_tap' : 'ui_back');
    step = next;
    nameInput.blur();
    render();
  }

  function done(): void {
    shell.sfx('ui_confirm');
    shell.close(modal);
    finish(snapshot());
  }

  function render(): void {
    heading.textContent = STEP_HEADING[step];
    for (const s of STEPS) {
      pages[s].hidden = s !== step;
      stepBtns[s - 1].classList.toggle('is-on', s === step);
      stepBtns[s - 1].setAttribute('aria-current', s === step ? 'step' : 'false');
    }
    body.scrollTop = 0;
    clear(foot);
    if (step > 1) foot.append(btn('kb-btn kb-btn--plain', 'Back', back));
    if (step === 1) foot.append(btn('kb-btn', 'Next: hair', next));
    else if (step === 2) foot.append(btn('kb-btn', 'Next: position', next));
    else foot.append(btn('kb-btn kb-btn--go', 'Start career', done));
  }

  function next(): void {
    if (step < 3) goTo((step + 1) as Step);
    else done();
  }

  function back(): void {
    if (step > 1) goTo((step - 1) as Step);
  }

  const modal: Modal = {
    el: root,
    onPrimary: next,
    onBack: back,
  };

  render();
  shell.open(modal);
  // Show the starting look right away, in case it differs from what the showcase was given.
  changed();
}
