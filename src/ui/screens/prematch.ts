/**
 * Pre-match: the fixture, the rules when they are special, both teams, the starters and the control mode.
 * Ways out: Play (resolves with the choice) and Back (resolves null).
 */
import type { ControlMode, PreMatchChoice, PreMatchInfo, TeamMember } from '../../core/contracts';
import { RULES, rulesGoal } from '../../data/rules';
import { POSITION_LABEL, btn, clear, clock, el, hex, overall } from '../dom';
import type { Modal, Shell } from '../shell';

const MODE_TEXT: Record<ControlMode, { name: string; line: string }> = {
  player: { name: 'My player', line: 'You drive only your own character. Teammates think for themselves.' },
  team: { name: 'Whole team', line: 'You drive whoever is on the ball, like a classic football game.' },
};
const MODES: ControlMode[] = ['player', 'team'];

export function showPreMatch(
  shell: Shell,
  info: PreMatchInfo,
  finish: (choice: PreMatchChoice | null) => void,
): void {
  const { fixture, needed } = info;
  const squadById = new Map<string, TeamMember>();
  for (const m of info.squad) squadById.set(m.id, m);

  // Start from the saved starters, drop anyone who is gone, then fill the gaps.
  const lineup: string[] = [];
  for (const id of info.lineup) {
    if (lineup.length < needed && squadById.has(id) && !lineup.includes(id)) lineup.push(id);
  }
  for (const m of info.squad) {
    if (lineup.length < needed && !lineup.includes(m.id)) lineup.push(m.id);
  }
  let mode: ControlMode = info.controlMode;
  const canChoose = needed > 0 && info.squad.length > needed;

  const root = el('div', 'kb-modal kb-scrim kb-center');
  const sheet = el('div', 'kb-sheet kb-pre');
  sheet.appendChild(el('div', 'kb-awning'));

  const head = el('div', 'kb-pre__head');
  head.appendChild(el('h2', 'kb-h2', fixture.title));
  if (fixture.subtitle) head.appendChild(el('p', 'kb-pre__sub', fixture.subtitle));
  const rules = RULES[fixture.rules ?? 'goals'];
  const goal = rulesGoal(rules.id, fixture.targetGoals);
  const time = `${clock(fixture.timeLimit)} on the clock.`;
  const special = rules.how.length > 0;
  head.appendChild(el('p', 'kb-pre__rules', special ? time : `${goal}. ${time}`));

  const body = el('div', 'kb-scroll kb-pre__body');

  /* ---------------- the rules, when they are not the ordinary ones ---------------- */

  if (special) {
    const panel = el('div', 'kb-rules');
    const aim = el('div', 'kb-rules__aim');
    // The pickup games are named after their rules: once is enough.
    if (rules.name !== fixture.title) aim.appendChild(el('div', 'kb-rules__name', rules.name));
    aim.appendChild(el('div', 'kb-rules__goal', goal));
    const how = el('ol', 'kb-rules__how');
    for (const line of rules.how) how.appendChild(el('li', undefined, line));
    panel.append(aim, how);
    body.appendChild(panel);
  }

  /* ---------------- the two teams ---------------- */

  function teamCard(name: string, color: number, side: 'home' | 'away'): { el: HTMLElement; rows: HTMLElement } {
    const card = el('div', `kb-team kb-team--${side}`);
    const th = el('div', 'kb-team__head');
    const chip = el('span', 'kb-team__chip');
    chip.style.background = hex(color);
    th.append(chip, el('span', 'kb-team__name', name));
    const rows = el('div', 'kb-team__rows');
    card.append(th, rows);
    return { el: card, rows };
  }

  function memberRow(m: TeamMember): HTMLElement {
    const row = el('div', 'kb-team__row');
    const who = el('span', 'kb-team__who', m.name);
    if (m.isPlayer) who.appendChild(el('span', 'kb-tag kb-tag--you', 'You'));
    row.append(
      who,
      el('span', 'kb-team__pos', POSITION_LABEL[m.position]),
      el('span', 'kb-team__ovr', String(overall(m.attributes))),
    );
    return row;
  }

  const homeName = needed === 0 ? info.player.name : info.teamName;
  const homeColor = shell.ctx.state.profile?.kitColor ?? info.player.look.kitColor;
  const homeCard = teamCard(homeName, homeColor, 'home');
  const awayCard = teamCard(fixture.opponent.name, fixture.opponent.color, 'away');
  for (const m of fixture.opponent.members.slice(0, fixture.teamSize)) {
    awayCard.rows.appendChild(memberRow(m));
  }
  const versus = el('div', 'kb-versus');
  versus.append(homeCard.el, el('div', 'kb-versus__vs', 'VS'), awayCard.el);
  body.appendChild(versus);

  function renderHome(): void {
    clear(homeCard.rows);
    homeCard.rows.appendChild(memberRow(info.player));
    for (const id of lineup) {
      const m = squadById.get(id);
      if (m) homeCard.rows.appendChild(memberRow(m));
    }
    for (let i = lineup.length; i < needed; i++) {
      homeCard.rows.appendChild(el('div', 'kb-team__row kb-team__row--empty', 'Empty spot'));
    }
  }

  /* ---------------- starters ---------------- */

  const pickChips = new Map<string, HTMLButtonElement>();
  if (canChoose) {
    const pick = el('div', 'kb-pre__block');
    pick.appendChild(
      el('div', 'kb-field__label', `Starters: pick ${needed === 1 ? 'one teammate' : `${needed} teammates`}`),
    );
    const chips = el('div', 'kb-chips');
    for (const m of info.squad) {
      const chip = btn('kb-chip kb-chip--tall', '', () => toggle(m.id));
      chip.append(
        el('span', 'kb-chip__main', m.name),
        el('span', 'kb-chip__sub', `${POSITION_LABEL[m.position]} ${overall(m.attributes)}`),
      );
      pickChips.set(m.id, chip);
      chips.appendChild(chip);
    }
    pick.appendChild(chips);
    body.appendChild(pick);
  }

  function toggle(id: string): void {
    const at = lineup.indexOf(id);
    if (at >= 0) lineup.splice(at, 1);
    else {
      // Full already: the one picked longest ago makes room.
      if (lineup.length >= needed) lineup.shift();
      lineup.push(id);
    }
    shell.sfx('ui_tap');
    sync();
  }

  /* ---------------- control mode ---------------- */

  const modeBtns = new Map<ControlMode, HTMLButtonElement>();
  if (fixture.teamSize > 1) {
    const block = el('div', 'kb-pre__block');
    block.appendChild(el('div', 'kb-field__label', 'Who do you control?'));
    const opts = el('div', 'kb-opts');
    for (const id of MODES) {
      const opt = btn('kb-opt', '', () => {
        if (mode === id) return;
        mode = id;
        shell.sfx('ui_tap');
        sync();
      });
      opt.append(
        el('span', 'kb-opt__name', MODE_TEXT[id].name),
        el('span', 'kb-opt__line', MODE_TEXT[id].line),
      );
      modeBtns.set(id, opt);
      opts.appendChild(opt);
    }
    block.appendChild(opts);
    body.appendChild(block);
  }

  /* ---------------- footer ---------------- */

  const foot = el('div', 'kb-pre__foot');
  const hint = el('span', 'kb-pre__hint');
  const playBtn = btn('kb-btn kb-btn--go kb-btn--big', 'Play', play);
  foot.append(btn('kb-btn kb-btn--plain', 'Back', back), hint, playBtn);

  sheet.append(head, body, foot);
  root.appendChild(sheet);

  function ready(): boolean {
    return lineup.length === needed;
  }

  function sync(): void {
    renderHome();
    pickChips.forEach((chip, id) => {
      const on = lineup.includes(id);
      chip.classList.toggle('is-on', on);
      chip.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    modeBtns.forEach((opt, id) => {
      opt.classList.toggle('is-on', id === mode);
      opt.setAttribute('aria-pressed', id === mode ? 'true' : 'false');
    });
    const missing = needed - lineup.length;
    playBtn.disabled = !ready();
    hint.textContent = ready()
      ? ''
      : info.squad.length < needed
        ? `You need ${needed} ${needed === 1 ? 'teammate' : 'teammates'} for this match.`
        : `Pick ${missing} more ${missing === 1 ? 'teammate' : 'teammates'}.`;
  }

  function play(): void {
    if (!ready()) return;
    shell.sfx('ui_confirm');
    shell.close(modal);
    finish({ lineup: lineup.slice(), controlMode: mode });
  }

  function back(): void {
    shell.sfx('ui_back');
    shell.close(modal);
    finish(null);
  }

  const modal: Modal = { el: root, onPrimary: play, onBack: back };
  sync();
  shell.open(modal);
}
