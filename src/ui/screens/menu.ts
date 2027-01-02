/**
 * The menu: Player, Skills, Squad and Settings.
 * It re-reads the save state whenever 'state:changed' fires while it is open.
 * Ways out: the close button (or Escape on a keyboard).
 */
import type { AttributeKey, ControlMode, MenuTab, Position, Quality, SkillId } from '../../core/contracts';
import { ATTRIBUTE_KEYS, ATTR_MAX, POSITIONS } from '../../core/contracts';
import { CAST, RECRUITS, RECRUIT_IDS } from '../../data/cast';
import { MOVES, MOVE_IDS } from '../../data/moves';
import { SKILLS } from '../../data/skills';
import {
  ATTR_LABEL,
  POSITION_BLURB,
  POSITION_LABEL,
  bonusLabels,
  btn,
  clamp01,
  clear,
  el,
  icon,
  overall,
} from '../dom';
import { buildHolds, patternIcon } from '../guide';
import type { Modal, Shell } from '../shell';

const TABS: { id: MenuTab; label: string }[] = [
  { id: 'player', label: 'Player' },
  { id: 'skills', label: 'Skills' },
  { id: 'squad', label: 'Squad' },
  { id: 'settings', label: 'Settings' },
];

const MAX_STARTERS = 2;
/** Hidden old footballs in the town (team handbook). */
const TOTAL_OLD_BALLS = 10;

export interface Menu {
  open(tab?: MenuTab): void;
  isOpen(): boolean;
  /** Something the menu shows has changed: rebuild on the next frame. */
  invalidate(): void;
}

export function createMenu(shell: Shell, onChanged: () => void): Menu {
  const { ctx } = shell;

  const root = el('div', 'kb-modal kb-wall kb-menu');
  const sheet = el('div', 'kb-menu__sheet');
  const head = el('div', 'kb-menu__head');
  const tabsEl = el('div', 'kb-tabs');
  tabsEl.setAttribute('role', 'tablist');
  const body = el('div', 'kb-scroll kb-menu__body');

  let tab: MenuTab = 'player';
  let dirty = false;
  let retrainOpen = false;
  let retrainTarget: Position | null = null;
  /** Last base attribute values drawn, so a bar grows from where it was. */
  const drawn: Partial<Record<AttributeKey, number>> = {};

  const tabBtns = new Map<MenuTab, HTMLButtonElement>();
  const pointsBadge = el('span', 'kb-tab__badge');
  for (const t of TABS) {
    const b = btn('kb-tab', t.label, () => switchTo(t.id));
    b.setAttribute('role', 'tab');
    if (t.id === 'player') b.appendChild(pointsBadge);
    tabBtns.set(t.id, b);
    tabsEl.appendChild(b);
  }
  const closeBtn = btn('kb-iconbtn kb-iconbtn--close', '', close);
  closeBtn.setAttribute('aria-label', 'Close menu');
  closeBtn.appendChild(icon('close'));
  head.append(tabsEl, closeBtn);
  // The paper stays put while the text on it scrolls.
  const poster = el('div', 'kb-poster kb-menu__poster');
  poster.appendChild(body);
  sheet.append(head, poster);
  root.appendChild(sheet);

  const modal: Modal = {
    el: root,
    onBack: close,
    onDigit: (n) => {
      const t = TABS[n - 1];
      if (t) switchTo(t.id);
    },
  };

  function close(): void {
    if (!shell.isOpen(modal)) return;
    shell.sfx('ui_back');
    shell.close(modal);
  }

  function switchTo(next: MenuTab): void {
    if (next === tab) return;
    shell.sfx('ui_tap');
    tab = next;
    retrainOpen = false;
    retrainTarget = null;
    render(false);
  }

  /** Our own action changed the state: redraw, and let the HUD catch up too. */
  function touched(): void {
    dirty = true;
    onChanged();
  }

  /* ------------------------------------------------------------------ */
  /* Player                                                              */
  /* ------------------------------------------------------------------ */

  function section(title: string): HTMLElement {
    const s = el('section', 'kb-sec');
    s.appendChild(el('h3', 'kb-h3', title));
    return s;
  }

  function spend(key: AttributeKey): void {
    const ok = shell.safe(() => ctx.progression.spendPoint(key), false);
    if (ok) {
      shell.sfx('ui_confirm');
    } else {
      shell.sfx('ui_back');
      shell.toast(
        ctx.state.attributePoints > 0
          ? `${ATTR_LABEL[key]} is already as high as it goes.`
          : 'No points left. Level up to earn more.',
        'bad',
      );
    }
    touched();
  }

  function buildPlayer(): HTMLElement {
    const st = ctx.state;
    const position: Position = st.profile?.position ?? 'striker';
    const wrap = el('div', 'kb-pl');
    const main = el('div', 'kb-pl__main');
    const side = el('div', 'kb-pl__side');

    /* Who you are. */
    const id = el('div', 'kb-pl__id');
    id.appendChild(el('div', 'kb-pl__name', st.profile?.name ?? 'Player'));
    id.appendChild(el('div', 'kb-pl__role', `Level ${st.level} ${POSITION_LABEL[position].toLowerCase()}`));
    const need = shell.safe(() => ctx.progression.xpNeeded(st.level), 0);
    const maxed = shell.safe(() => st.level >= ctx.progression.maxLevel, false);
    const xpRow = el('div', 'kb-pl__xp');
    const xpBar = el('div', 'kb-bar kb-bar--xp');
    const xpFill = el('div', 'kb-bar__fill');
    xpFill.style.transform = `scaleX(${maxed ? 1 : need > 0 ? clamp01(st.xp / need) : 0})`;
    xpBar.appendChild(xpFill);
    xpRow.append(xpBar, el('span', 'kb-pl__xptext', maxed ? 'Top level' : `${st.xp} / ${need} XP`));
    id.appendChild(xpRow);
    main.appendChild(id);

    /* Attributes. */
    const points = st.attributePoints;
    const pts = el(
      'div',
      `kb-pl__points${points > 0 ? ' is-on' : ''}`,
      points > 0
        ? `${points} ${points === 1 ? 'point' : 'points'} to spend`
        : 'No points to spend. Level up to earn more.',
    );
    main.appendChild(pts);

    const eff = shell.safe(() => ctx.progression.effectiveAttributes(), st.attributes);
    const grow: { node: HTMLElement; to: number }[] = [];
    const list = el('div', 'kb-attrs');
    for (const key of ATTRIBUTE_KEYS) {
      const base = st.attributes[key];
      const bonus = Math.max(0, eff[key] - base);
      const row = el('div', 'kb-attr');
      row.appendChild(el('span', 'kb-attr__label', ATTR_LABEL[key]));

      const track = el('div', 'kb-attr__track');
      const baseSeg = el('div', 'kb-attr__base');
      const from = drawn[key] ?? base;
      baseSeg.style.width = `${(from / ATTR_MAX) * 100}%`;
      if (from !== base) grow.push({ node: baseSeg, to: base });
      drawn[key] = base;
      track.appendChild(baseSeg);
      if (bonus > 0) {
        const bonusSeg = el('div', 'kb-attr__bonus');
        bonusSeg.style.width = `${(bonus / ATTR_MAX) * 100}%`;
        track.appendChild(bonusSeg);
      }
      row.appendChild(track);

      const value = el('span', 'kb-attr__value', String(eff[key]));
      if (bonus > 0) value.appendChild(el('span', 'kb-attr__plus', `+${bonus}`));
      row.appendChild(value);

      const plus = btn('kb-plus', '+', () => spend(key));
      plus.setAttribute('aria-label', `Add a point to ${ATTR_LABEL[key]}`);
      plus.disabled = points <= 0 || base >= ATTR_MAX;
      row.appendChild(plus);
      list.appendChild(row);
    }
    main.appendChild(list);
    if (grow.length > 0) {
      requestAnimationFrame(() => {
        for (const g of grow) g.node.style.width = `${(g.to / ATTR_MAX) * 100}%`;
      });
    }

    /* Position and retraining. */
    const posSec = section('Position');
    const posCard = el('div', 'kb-poscard kb-poscard--static');
    posCard.appendChild(el('span', 'kb-poscard__name', POSITION_LABEL[position]));
    posCard.appendChild(el('span', 'kb-poscard__blurb', POSITION_BLURB[position]));
    const tags = el('span', 'kb-tags');
    const myBonus = shell.safe(() => ctx.progression.positionBonus(position), {});
    for (const label of bonusLabels(myBonus)) tags.appendChild(el('span', 'kb-tag kb-tag--good', label));
    if (tags.childElementCount > 0) posCard.appendChild(tags);
    posSec.appendChild(posCard);

    if (!retrainOpen) {
      posSec.appendChild(
        btn('kb-btn kb-btn--plain kb-btn--small', 'Retrain', () => {
          shell.sfx('ui_tap');
          retrainOpen = true;
          retrainTarget = null;
          dirty = true;
        }),
      );
    } else {
      const opts = el('div', 'kb-opts kb-opts--stack');
      for (const pos of POSITIONS) {
        if (pos === position) continue;
        const opt = btn(`kb-opt${retrainTarget === pos ? ' is-on' : ''}`, '', () => {
          shell.sfx('ui_tap');
          retrainTarget = pos;
          dirty = true;
        });
        opt.setAttribute('aria-pressed', retrainTarget === pos ? 'true' : 'false');
        const bonus = shell.safe(() => ctx.progression.positionBonus(pos), {});
        opt.append(
          el('span', 'kb-opt__name', POSITION_LABEL[pos]),
          el('span', 'kb-opt__line', bonusLabels(bonus).join(', ') || POSITION_BLURB[pos]),
        );
        opts.appendChild(opt);
      }
      posSec.appendChild(opts);
      const row = el('div', 'kb-row');
      row.appendChild(
        btn('kb-btn kb-btn--plain kb-btn--small', 'Cancel', () => {
          shell.sfx('ui_back');
          retrainOpen = false;
          retrainTarget = null;
          dirty = true;
        }),
      );
      const target = retrainTarget;
      const go = btn(
        'kb-btn kb-btn--small',
        target ? `Retrain as ${POSITION_LABEL[target].toLowerCase()}` : 'Pick a position',
        () => {
          if (!target) return;
          const ok = shell.safe(() => ctx.progression.retrainPosition(target), false);
          if (ok) {
            shell.sfx('ui_confirm');
            shell.toast(`You now play as a ${POSITION_LABEL[target].toLowerCase()}.`, 'good');
            retrainOpen = false;
            retrainTarget = null;
          } else {
            shell.sfx('ui_back');
            shell.toast("You can't retrain right now.", 'bad');
          }
          touched();
        },
      );
      go.disabled = !target;
      row.appendChild(go);
      posSec.appendChild(row);
    }
    side.appendChild(posSec);

    /* Career numbers. */
    const stats = section('Career');
    const tiles = el('div', 'kb-tiles');
    const tile = (label: string, value: string): void => {
      const t = el('div', 'kb-tile');
      t.append(el('span', 'kb-tile__value', value), el('span', 'kb-tile__label', label));
      tiles.appendChild(t);
    };
    tile('Matches', String(st.stats.matches));
    tile('Wins', String(st.stats.wins));
    tile('Goals', String(st.stats.goals));
    tile('Assists', String(st.stats.assists));
    stats.appendChild(tiles);
    side.appendChild(stats);

    const records = section('Records');
    const recTiles = el('div', 'kb-tiles kb-tiles--three');
    const rec = (label: string, value: string): void => {
      const t = el('div', 'kb-tile');
      t.append(el('span', 'kb-tile__value', value), el('span', 'kb-tile__label', label));
      recTiles.appendChild(t);
    };
    rec('Best juggle', String(st.records.bestJuggle));
    rec('Best targets', String(st.records.bestTargets));
    rec('Old footballs', `${st.collectibles.length}/${TOTAL_OLD_BALLS}`);
    records.appendChild(recTiles);
    side.appendChild(records);

    wrap.append(main, side);
    return wrap;
  }

  /* ------------------------------------------------------------------ */
  /* Skills                                                              */
  /* ------------------------------------------------------------------ */

  function buildSkills(): HTMLElement {
    const st = ctx.state;
    const wrap = el('div', 'kb-skillswrap');
    wrap.appendChild(
      el(
        'p',
        'kb-lede',
        'Draw a pattern on the SKILL MOVE stick in a match. Every move you know is ready, and you can chain them. Up is the way you are running. These four everybody can do as well:',
      ),
    );
    wrap.appendChild(buildHolds());
    const grid = el('div', 'kb-skills');
    for (const moveId of MOVE_IDS) {
      const move = MOVES[moveId];
      const id = moveId in SKILLS ? (moveId as SkillId) : null;
      const unlocked = id === null || st.unlockedSkills.includes(id);
      // A plain tap on the stick does one favourite; shots are swipes, so they cannot be it.
      const equipped = id !== null && move.on === 'stick' && st.equippedSkill === id;
      const card = el(
        'div',
        `kb-skill ${unlocked ? 'is-unlocked' : 'is-locked'}${equipped ? ' is-equipped' : ''}`,
      );
      const top = el('div', 'kb-skill__top');
      top.append(
        el('span', 'kb-skill__name', move.name),
        el(
          'span',
          `kb-tag kb-tag--${move.on === 'shoot' ? 'shot' : 'dribble'}`,
          move.on === 'shoot' ? 'Shot' : id === null ? 'Basic' : 'Dribble',
        ),
      );
      card.appendChild(top);
      const how = el('div', 'kb-skill__how');
      how.append(patternIcon(moveId), el('span', undefined, move.how));
      card.appendChild(how);
      card.appendChild(el('p', 'kb-skill__desc', move.desc));

      const foot = el('div', 'kb-skill__foot');
      if (id === null || (unlocked && (move.on === 'shoot' || move.prompted))) {
        foot.hidden = true;
      } else if (unlocked && equipped) {
        const on = el('span', 'kb-skill__state');
        on.append(icon('check'), el('span', undefined, 'On a plain tap'));
        foot.appendChild(on);
      } else if (unlocked) {
        foot.appendChild(
          btn('kb-btn kb-btn--small', 'Put on tap', () => {
            shell.safe(() => ctx.progression.equipSkill(id), undefined);
            shell.sfx('ui_confirm');
            touched();
          }),
        );
      } else {
        const def = SKILLS[id];
        const teacher = CAST[def.teacherId]?.name ?? 'Someone in town';
        const ready = shell.safe(() => ctx.progression.canLearnSkill(id), st.level >= def.levelReq);
        const lock = el('span', `kb-skill__lock${ready ? ' is-ready' : ''}`);
        lock.append(
          icon('lock'),
          el(
            'span',
            undefined,
            ready
              ? `Ready to learn. Go and find ${teacher}.`
              : `${teacher} teaches this at level ${def.levelReq}.`,
          ),
        );
        foot.appendChild(lock);
      }
      card.appendChild(foot);
      grid.appendChild(card);
    }
    wrap.appendChild(grid);
    return wrap;
  }

  /* ------------------------------------------------------------------ */
  /* Squad                                                               */
  /* ------------------------------------------------------------------ */

  function toggleStarter(id: string): void {
    const next = ctx.state.lineup.slice();
    const at = next.indexOf(id);
    if (at >= 0) next.splice(at, 1);
    else {
      // Both places taken: the starter picked longest ago goes to the bench.
      if (next.length >= MAX_STARTERS) next.shift();
      next.push(id);
    }
    shell.safe(() => ctx.progression.setLineup(next), undefined);
    shell.sfx('ui_tap');
    touched();
  }

  function buildSquad(): HTMLElement {
    const st = ctx.state;
    const wrap = el('div', 'kb-squadwrap');
    const members = shell.safe(() => ctx.progression.squad(), []);

    if (members.length === 0) {
      const empty = el('div', 'kb-empty');
      empty.append(
        el('div', 'kb-empty__title', 'No teammates yet'),
        el(
          'p',
          'kb-empty__text',
          'Win people over around Taman Harmoni. Everyone who joins your team shows up here.',
        ),
      );
      wrap.appendChild(empty);
    } else {
      const starting = st.lineup.filter((id) => members.some((m) => m.id === id)).length;
      wrap.appendChild(
        el(
          'p',
          'kb-lede',
          `Starters: ${starting} of ${MAX_STARTERS}. They play beside you in 3v3 matches.`,
        ),
      );
    }

    const grid = el('div', 'kb-squad');
    for (const m of members) {
      const def = RECRUITS[m.id];
      const starter = st.lineup.includes(m.id);
      const card = el('div', `kb-mate${starter ? ' is-starter' : ''}`);

      const top = el('div', 'kb-mate__top');
      const names = el('div', 'kb-mate__names');
      names.appendChild(el('span', 'kb-mate__name', m.name));
      if (def?.nickname) names.appendChild(el('span', 'kb-mate__nick', `“${def.nickname}”`));
      top.append(names, el('span', 'kb-mate__ovr', String(overall(m.attributes))));
      card.appendChild(top);
      card.appendChild(el('div', 'kb-mate__pos', POSITION_LABEL[m.position]));

      const stats = el('div', 'kb-mate__attrs');
      for (const key of ATTRIBUTE_KEYS) {
        const cell = el('div', 'kb-mate__attr');
        const bar = el('span', 'kb-mate__bar');
        const fill = el('span', 'kb-mate__fill');
        fill.style.width = `${(m.attributes[key] / ATTR_MAX) * 100}%`;
        bar.appendChild(fill);
        cell.append(
          el('span', 'kb-mate__attrlabel', ATTR_LABEL[key]),
          el('span', 'kb-mate__attrvalue', String(m.attributes[key])),
          bar,
        );
        stats.appendChild(cell);
      }
      card.appendChild(stats);
      if (def?.bio) card.appendChild(el('p', 'kb-mate__bio', def.bio));

      const foot = el('div', 'kb-mate__foot');
      foot.appendChild(el('span', `kb-tag ${starter ? 'kb-tag--good' : 'kb-tag--quiet'}`, starter ? 'Starter' : 'On the bench'));
      foot.appendChild(
        btn('kb-btn kb-btn--small' + (starter ? ' kb-btn--plain' : ''), starter ? 'Bench' : 'Start', () =>
          toggleStarter(m.id),
        ),
      );
      card.appendChild(foot);
      grid.appendChild(card);
    }

    // Empty places for the teammates still out there. No names: meeting them is the fun part.
    const missing = RECRUIT_IDS.filter((id) => !members.some((m) => m.id === id)).length;
    for (let i = 0; i < missing; i++) {
      const slot = el('div', 'kb-mate kb-mate--open');
      slot.append(
        el('span', 'kb-mate__q', '?'),
        el('p', 'kb-mate__bio', 'Someone in Taman Harmoni could fill this spot.'),
      );
      grid.appendChild(slot);
    }
    wrap.appendChild(grid);
    return wrap;
  }

  /* ------------------------------------------------------------------ */
  /* Settings                                                            */
  /* ------------------------------------------------------------------ */

  function seg<T>(
    options: { value: T; label: string }[],
    current: T,
    choose: (value: T) => void,
  ): HTMLElement {
    const box = el('div', 'kb-seg');
    for (const o of options) {
      const on = o.value === current;
      const b = btn(`kb-seg__opt${on ? ' is-on' : ''}`, o.label, () => {
        if (o.value === current) return;
        choose(o.value);
        ctx.events.emit('settings:changed', {});
        shell.sfx('ui_tap');
        touched();
      });
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
      box.appendChild(b);
    }
    return box;
  }

  function settingRow(title: string, line: string, control: HTMLElement): HTMLElement {
    const row = el('div', 'kb-set');
    const words = el('div', 'kb-set__words');
    words.append(el('div', 'kb-set__title', title), el('div', 'kb-set__line', line));
    row.append(words, control);
    return row;
  }

  function buildSettings(): HTMLElement {
    const s = ctx.state.settings;
    const wrap = el('div', 'kb-settings');
    wrap.appendChild(
      settingRow(
        'Sound',
        s.sfx ? 'Kicks, whistles and the crowd are on.' : 'The game is silent.',
        seg<boolean>(
          [
            { value: true, label: 'On' },
            { value: false, label: 'Off' },
          ],
          s.sfx,
          (v) => (s.sfx = v),
        ),
      ),
    );
    wrap.appendChild(
      settingRow(
        'Graphics',
        s.quality === 'high'
          ? 'Sharper picture with shadows.'
          : 'No shadows and a softer picture. Smoother on older phones, easier on the battery.',
        seg<Quality>(
          [
            { value: 'high', label: 'High' },
            { value: 'low', label: 'Low' },
          ],
          s.quality,
          (v) => (s.quality = v),
        ),
      ),
    );
    wrap.appendChild(
      settingRow(
        'Match control',
        s.controlMode === 'player'
          ? 'My player: you drive only your own character. You can still change it before each match.'
          : 'Whole team: you drive whoever is on the ball. You can still change it before each match.',
        seg<ControlMode>(
          [
            { value: 'player', label: 'My player' },
            { value: 'team', label: 'Whole team' },
          ],
          s.controlMode,
          (v) => (s.controlMode = v),
        ),
      ),
    );
    return wrap;
  }

  /* ------------------------------------------------------------------ */

  function render(keepScroll: boolean): void {
    const y = keepScroll ? body.scrollTop : 0;
    tabBtns.forEach((b, id) => {
      b.classList.toggle('is-on', id === tab);
      b.setAttribute('aria-selected', id === tab ? 'true' : 'false');
    });
    const points = ctx.state.attributePoints;
    pointsBadge.textContent = points > 0 ? `+${points}` : '';
    pointsBadge.classList.toggle('is-on', points > 0);

    clear(body);
    body.appendChild(
      tab === 'player'
        ? buildPlayer()
        : tab === 'skills'
          ? buildSkills()
          : tab === 'squad'
            ? buildSquad()
            : buildSettings(),
    );
    body.scrollTop = y;
  }

  shell.tick(() => {
    if (!dirty) return;
    dirty = false;
    if (shell.isOpen(modal)) render(true);
  });

  return {
    open(next?: MenuTab): void {
      const wasOpen = shell.isOpen(modal);
      if (next) tab = next;
      if (!wasOpen) {
        retrainOpen = false;
        retrainTarget = null;
        for (const key of ATTRIBUTE_KEYS) delete drawn[key];
        shell.sfx('ui_tap');
      }
      dirty = false;
      render(false);
      if (!wasOpen) shell.open(modal);
    },
    isOpen: () => shell.isOpen(modal),
    invalidate(): void {
      dirty = true;
    },
  };
}
