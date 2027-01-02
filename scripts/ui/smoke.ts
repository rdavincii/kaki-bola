/**
 * Throwaway smoke test (UI department). No browser: a tiny fake DOM, a stub game
 * context, and every UiApi member driven the way main and the scenes drive it.
 * It checks behaviour (promises resolve once, blocking, input feeding), not looks.
 *
 * Run: npx tsx --import ./scripts/ui/css-stub.mjs scripts/ui/smoke.ts
 */
/* eslint-disable @typescript-eslint/no-explicit-any */

/* ------------------------------------------------------------------ */
/* Fake DOM                                                            */
/* ------------------------------------------------------------------ */

class FakeClassList {
  set = new Set<string>();
  add(...c: string[]): void {
    for (const x of c) this.set.add(x);
  }
  remove(...c: string[]): void {
    for (const x of c) this.set.delete(x);
  }
  contains(c: string): boolean {
    return this.set.has(c);
  }
  toggle(c: string, force?: boolean): boolean {
    const on = force === undefined ? !this.set.has(c) : force;
    if (on) this.set.add(c);
    else this.set.delete(c);
    return on;
  }
}

class FakeNode {
  tagName: string;
  children: FakeNode[] = [];
  parentNode: FakeNode | null = null;
  classList = new FakeClassList();
  style: any = {
    setProperty(k: string, v: string) {
      this[k] = v;
    },
  };
  dataset: Record<string, string> = {};
  attrs = new Map<string, string>();
  listeners = new Map<string, ((e: any) => void)[]>();
  own = '';
  hidden = false;
  disabled = false;
  value = '';
  scrollTop = 0;
  offsetWidth = 0;
  captured = new Set<number>();
  /** Centre and size of the box, where a test needs one. */
  box = { x: 0, y: 0, size: 0 };
  getBoundingClientRect(): { left: number; top: number; width: number; height: number } {
    const { x, y, size } = this.box;
    return { left: x - size / 2, top: y - size / 2, width: size, height: size };
  }
  [key: string]: any;

  constructor(tag: string) {
    this.tagName = tag.toUpperCase();
  }
  get className(): string {
    return [...this.classList.set].join(' ');
  }
  set className(v: string) {
    this.classList.set = new Set(v.split(/\s+/).filter(Boolean));
  }
  get textContent(): string {
    return this.own + this.children.map((c) => c.textContent).join('');
  }
  set textContent(v: string) {
    for (const c of this.children) c.parentNode = null;
    this.children = [];
    this.own = v;
  }
  get childElementCount(): number {
    return this.children.length;
  }
  appendChild(n: FakeNode): FakeNode {
    n.remove();
    n.parentNode = this;
    this.children.push(n);
    return n;
  }
  append(...nodes: FakeNode[]): void {
    for (const n of nodes) this.appendChild(n);
  }
  remove(): void {
    const p = this.parentNode;
    if (!p) return;
    p.children.splice(p.children.indexOf(this), 1);
    this.parentNode = null;
  }
  replaceChildren(...nodes: FakeNode[]): void {
    for (const c of this.children) c.parentNode = null;
    this.children = [];
    this.own = '';
    this.append(...nodes);
  }
  setAttribute(k: string, v: string): void {
    this.attrs.set(k, v);
  }
  getAttribute(k: string): string | null {
    return this.attrs.get(k) ?? null;
  }
  addEventListener(type: string, fn: (e: any) => void): void {
    const list = this.listeners.get(type) ?? [];
    list.push(fn);
    this.listeners.set(type, list);
  }
  removeEventListener(): void {}
  setPointerCapture(id: number): void {
    this.captured.add(id);
  }
  releasePointerCapture(id: number): void {
    this.captured.delete(id);
  }
  hasPointerCapture(id: number): boolean {
    return this.captured.has(id);
  }
  scrollIntoView(): void {}
  blur(): void {}
  focus(): void {}
  get attached(): boolean {
    let n: FakeNode | null = this;
    while (n) {
      if (n === host) return true;
      n = n.parentNode;
    }
    return false;
  }
}

function fire(target: FakeNode, type: string, init: Record<string, unknown> = {}): any {
  const ev: any = {
    type,
    target,
    button: 0,
    pointerType: 'touch',
    pointerId: 1,
    clientX: 0,
    clientY: 0,
    stopped: false,
    prevented: false,
    preventDefault() {
      this.prevented = true;
    },
    stopPropagation() {
      this.stopped = true;
    },
    ...init,
  };
  let n: FakeNode | null = target;
  while (n && !ev.stopped) {
    for (const fn of [...(n.listeners.get(type) ?? [])]) fn(ev);
    n = n.parentNode;
  }
  return ev;
}

const host = new FakeNode('div');
const windowListeners = new Map<string, { fn: (e: any) => void; capture: boolean }[]>();
let fakeNow = 1000;
let portraitMatches = false;
const portraitListeners: (() => void)[] = [];

const g = globalThis as any;
g.document = {
  createElement: (t: string) => new FakeNode(t),
  createElementNS: (_ns: string, t: string) => new FakeNode(t),
  getElementById: (id: string) => (id === 'ui' ? host : null),
  addEventListener: () => {},
  hidden: false,
  fonts: { load: async () => [] },
  body: host,
};
g.window = g;
g.innerWidth = 800;
g.innerHeight = 400;
g.addEventListener = (type: string, fn: (e: any) => void, opts?: any) => {
  const list = windowListeners.get(type) ?? [];
  list.push({ fn, capture: !!(opts && opts.capture) });
  windowListeners.set(type, list);
};
g.matchMedia = (q: string) => ({
  get matches() {
    return q.includes('portrait') ? portraitMatches : false;
  },
  addEventListener: (_t: string, fn: () => void) => {
    if (q.includes('portrait')) portraitListeners.push(fn);
  },
});
g.requestAnimationFrame = (fn: () => void) => setTimeout(fn, 0);
Object.defineProperty(g, 'performance', { value: { now: () => fakeNow }, configurable: true });

/** Sends a key to window listeners: capture first, then bubble, like a browser. Returns true if the game input saw it. */
function key(type: 'keydown' | 'keyup', code: string): boolean {
  const ev: any = { type, code, repeat: false, target: host, stopped: false, preventDefault() {}, stopPropagation() { this.stopped = true; } };
  const list = windowListeners.get(type) ?? [];
  for (const l of list) if (l.capture) l.fn(ev);
  return !ev.stopped;
}

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

let failures = 0;
function check(name: string, ok: boolean, detail = ''): void {
  if (!ok) failures++;
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}${ok || !detail ? '' : `  (${detail})`}`);
}

function all(root: FakeNode, pred: (n: FakeNode) => boolean, out: FakeNode[] = []): FakeNode[] {
  if (pred(root)) out.push(root);
  for (const c of root.children) all(c, pred, out);
  return out;
}
const byClass = (cls: string, root: FakeNode = host): FakeNode[] => all(root, (n) => n.classList.contains(cls));
function button(text: string, root: FakeNode = host): FakeNode {
  const found = all(root, (n) => n.tagName === 'BUTTON' && n.textContent.trim() === text);
  if (found.length === 0) throw new Error(`no button "${text}"`);
  return found[found.length - 1];
}
const click = (n: FakeNode): void => void fire(n, 'click');
const tick = (ui: any, seconds: number): void => {
  for (let t = 0; t < seconds; t += 1 / 60) ui.update(1 / 60);
};
const settle = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

/** Tracks how many times a promise settled. */
function watch<T>(p: Promise<T>): { count: number; value: T | undefined } {
  const w = { count: 0, value: undefined as T | undefined };
  void p.then((v) => {
    w.count++;
    w.value = v;
  });
  return w;
}

/* ------------------------------------------------------------------ */
/* Stub game context                                                   */
/* ------------------------------------------------------------------ */

import { ATTRIBUTE_KEYS } from '../../src/core/contracts';
import { defaultState } from '../../src/core/state';
import { RECRUITS } from '../../src/data/cast';
import { FIXTURES } from '../../src/data/fixtures';
import { createUi } from '../../src/ui/index';

const state = defaultState();
state.profile = { name: 'Amir', skinTone: 0xdba670, hairStyle: 'short', hairColor: 0x1c1c22, kitColor: 0xe23d28, position: 'striker' };
state.attributePoints = 2;
state.recruits = ['adi', 'meiling', 'tembok'];
state.lineup = ['adi', 'meiling'];
state.unlockedSkills = ['stepover', 'roulette'];
state.equippedSkill = 'stepover';

const handlers = new Map<string, ((p: any) => void)[]>();
const emitted: string[] = [];
const events = {
  on(type: string, fn: (p: any) => void) {
    const list = handlers.get(type) ?? [];
    list.push(fn);
    handlers.set(type, list);
    return () => {};
  },
  emit(type: string, payload: any) {
    emitted.push(type);
    for (const fn of handlers.get(type) ?? []) fn(payload);
  },
};

const inputLog: string[] = [];
const stickLog: [number, number][] = [];
let move = { x: 0, y: 0 };
let look = 0;
const input = {
  moveX: 0,
  moveY: 0,
  lookX: 0,
  button: () => ({ down: false, pressed: false, released: false, heldTime: 0 }),
  setMove(x: number, y: number) {
    move = { x, y };
  },
  setButton(id: string, down: boolean) {
    inputLog.push(`${id}:${down ? 'down' : 'up'}`);
  },
  setSwipe(id: string, dir: string) {
    inputLog.push(`${id}:swipe:${dir}`);
  },
  moveSkillStick(x: number, y: number) {
    stickLog.push([x, y]);
  },
  addLook(r: number) {
    look += r;
  },
};

const member = (id: string): any => ({ id, name: RECRUITS[id].name, look: RECRUITS[id].look, position: RECRUITS[id].position, attributes: RECRUITS[id].attributes, isPlayer: false, skills: [] });
const sfx: string[] = [];
let departmentsReady = false;
const guard = <T extends object>(name: string, api: T): T =>
  new Proxy(api, {
    get(target, prop) {
      if (!departmentsReady) throw new Error(`ctx.${name}.${String(prop)} used inside createUi (handbook rule 4)`);
      return (target as any)[prop];
    },
  });

const progression = guard('progression', {
  maxLevel: 10,
  pointValue: 1,
  xpNeeded: (level: number) => 100 * level,
  positionBonus: (p: string) => (p === 'striker' ? { shooting: 4, pace: 2 } : p === 'playmaker' ? { passing: 4, dribbling: 2 } : { defending: 4, stamina: 2 }),
  effectiveAttributes: () => ({ ...state.attributes, shooting: state.attributes.shooting + 4, pace: state.attributes.pace + 2 }),
  spendPoint(attr: keyof typeof state.attributes) {
    if (state.attributePoints <= 0) return false;
    state.attributePoints--;
    state.attributes[attr]++;
    events.emit('state:changed', {});
    return true;
  },
  retrainPosition(p: any) {
    state.profile!.position = p;
    events.emit('state:changed', {});
    return true;
  },
  canLearnSkill: () => false,
  equipSkill(id: any) {
    state.equippedSkill = id;
    events.emit('state:changed', {});
  },
  setLineup(ids: string[]) {
    state.lineup = ids.slice();
    events.emit('state:changed', {});
  },
  squad: () => state.recruits.map(member),
  playerMember: () => ({ id: 'player', name: 'Amir', look: { kitColor: 0xe23d28 }, position: 'striker', attributes: state.attributes, isPlayer: true, skills: [] }),
});
const story = guard('story', {
  getObjective: () => ({ title: 'Find Uncle Raju', text: 'He runs the mamak stall by the court.', target: null }),
});
const audio = guard('audio', {
  play(id: string) {
    sfx.push(id);
  },
});

const ctx: any = { engine: {}, input, events, state, audio, progression, story };

/* ------------------------------------------------------------------ */
/* The run                                                             */
/* ------------------------------------------------------------------ */

async function run(): Promise<void> {
  const ui = createUi(ctx);
  departmentsReady = true;
  const root = host.children[0];
  check('mounts one root into #ui', host.children.length === 1 && root.classList.contains('kb'));
  check('not blocking at rest', ui.isBlocking() === false);
  for (const m of Object.keys(ui)) void m;

  /* fade */
  const f1 = watch(ui.fade(true));
  await settle();
  check('fade(true) when already black resolves at once', f1.count === 1);
  await ui.fade(false, 0.01);
  await ui.fade(true, 0.01);
  const f2 = ui.fade(false, 5);
  const w2 = watch(f2);
  const f3 = ui.fade(true, 0.01);
  await f3;
  check('an interrupted fade still resolves, once', w2.count === 1);
  await ui.fade(false, 0.01);
  check('fade never blocks', ui.isBlocking() === false);

  /* title, with a save: New game must confirm */
  const title = watch(ui.titleScreen(true));
  check('title blocks', ui.isBlocking() === true);
  check('title offers Continue', byClass('kb-title').length === 1 && !!button('Continue'));
  click(button('New game'));
  await settle();
  check('New game asks before replacing a save', title.count === 0 && !!button('Start over'));
  click(button('Keep my save'));
  click(button('New game'));
  const startOver = button('Start over');
  click(startOver);
  click(startOver); // a second tap on a button that is already gone must change nothing
  await settle();
  check('title resolves "new" exactly once', title.count === 1 && title.value === 'new');
  check('title closed', ui.isBlocking() === false && byClass('kb-title').length === 0);

  /* creator */
  const edits: any[] = [];
  const creator = watch(ui.characterCreator({ name: '', skinTone: 0xdba670, hairStyle: 'short', hairColor: 0x1c1c22, kitColor: 0xe23d28, position: 'striker' }, (p) => edits.push(p)));
  const before = edits.length;
  click(byClass('kb-swatch')[0]);
  check('creator calls onChange on an edit', edits.length === before + 1 && edits[edits.length - 1].skinTone === 0xf3cfa5);
  const nameInput = all(host, (n) => n.tagName === 'INPUT')[0];
  nameInput.value = '  Zul   the Great One  ';
  fire(nameInput, 'input');
  check('name is tidied and cut to 12', edits[edits.length - 1].name === 'Zul the Grea');
  nameInput.value = '   ';
  fire(nameInput, 'input');
  click(button('Next: hair'));
  click(button('Spiky'));
  click(button('Next: position'));
  check('position cards show the bonus', byClass('kb-poscard').length === 3 && byClass('kb-poscard')[1].textContent.includes('+4 Passing'));
  click(byClass('kb-poscard')[2]);
  click(button('Start career'));
  await settle();
  check('creator resolves once with a fallback name', creator.count === 1 && creator.value!.name === 'Budak Baru' && creator.value!.position === 'defender' && creator.value!.hairStyle === 'spiky');
  check('creator closed', ui.isBlocking() === false);

  /* dialogue: two calls at once, the second waits */
  const d1 = watch(ui.dialogue([{ speaker: 'Uncle Raju', text: 'Eh, new kid!' }, { speaker: '', text: 'He pours the tea from very high up.' }]));
  const d2 = watch(ui.dialogue([{ speaker: 'Uncle Raju', text: 'You play or not?' }], ['Of course', 'Maybe later']));
  check('dialogue blocks at once', ui.isBlocking() === true);
  const dlg = byClass('kb-dlg')[0];
  check('one dialogue box for two calls', byClass('kb-dlg').length === 1);
  click(dlg);
  check('a tap right after opening is ignored', byClass('kb-dlg__shown')[0].textContent === '');
  fakeNow += 1000;
  tick(ui, 0.05);
  const partial = byClass('kb-dlg__shown')[0].textContent;
  check('typewriter types', partial.length > 0 && partial.length < 'Eh, new kid!'.length, partial);
  check('speaker plate shows the name', byClass('kb-dlg__plate')[0].textContent === 'Uncle Raju');
  click(dlg);
  check('first tap completes the line', byClass('kb-dlg__shown')[0].textContent === 'Eh, new kid!');
  click(dlg);
  check('second tap moves to the narrator line', dlg.classList.contains('kb-dlg--narrator'));
  tick(ui, 3);
  check('line finishes on its own', byClass('kb-dlg__shown')[0].textContent === 'He pours the tea from very high up.');
  click(dlg);
  await settle();
  check('first dialogue resolves -1, second not yet', d1.count === 1 && d1.value === -1 && d2.count === 0);
  check('still blocking between the two', ui.isBlocking() === true);
  tick(ui, 3);
  check('choices appear after the last line', byClass('kb-btn--choice').length === 2);
  click(dlg);
  await settle();
  check('a tap on the box does not skip a choice', d2.count === 0);
  const later = button('Maybe later');
  click(later);
  click(later);
  await settle();
  check('choice resolves its index, once', d2.count === 1 && d2.value === 1);
  tick(ui, 0.05);
  check('dialogue closed a frame later', ui.isBlocking() === false && byClass('kb-dlg').length === 0);
  const d3 = watch(ui.dialogue([]));
  await settle();
  check('empty dialogue resolves -1 without opening', d3.count === 1 && d3.value === -1 && ui.isBlocking() === false);

  /* free roam HUD and controls */
  ui.showHud('none');
  ui.showHud('roam');
  ui.update(1 / 60);
  check('objective comes from the story', byClass('kb-obj__title')[0].textContent === 'Find Uncle Raju');
  check('level badge and unspent points', byClass('kb-lvl__num')[0].textContent === '1' && byClass('kb-iconbtn__badge')[0].textContent === '+2');
  const visible = (id: string): boolean => !byClass(`kb-pbtn--${id}`)[0].classList.contains('is-hidden');
  check('roam shows Action and Sprint only', visible('interact') && visible('sprint') && !visible('pass') && !visible('shoot') && !visible('skill'));
  ui.setPrompt('Talk');
  check('prompt shows', byClass('kb-prompt')[0].classList.contains('is-on') && byClass('kb-prompt__text')[0].textContent === 'Talk');
  ui.setPrompt(null);
  check('prompt hides', !byClass('kb-prompt')[0].classList.contains('is-on'));

  const zone = byClass('kb-stickzone')[0];
  fire(zone, 'pointerdown', { pointerId: 7, clientX: 120, clientY: 300 });
  fire(zone, 'pointermove', { pointerId: 7, clientX: 120 + 56, clientY: 300 });
  check('stick right gives +x', move.x > 0.99 && Math.abs(move.y) < 0.01, JSON.stringify(move));
  fire(zone, 'pointermove', { pointerId: 7, clientX: 176, clientY: 300 - 300 });
  check('stick follows a long drag and up is +y', move.y > 0.9 && Math.hypot(move.x, move.y) <= 1.0001, JSON.stringify(move));
  const sprint = byClass('kb-pbtn--sprint')[0];
  fire(sprint, 'pointerdown', { pointerId: 8 });
  check('button works while the stick is held', inputLog.at(-1) === 'sprint:down' && sprint.classList.contains('is-down'));
  fire(zone, 'pointermove', { pointerId: 8, clientX: 0, clientY: 0 });
  check('stick ignores another finger', move.y > 0.9);
  const lookZone = byClass('kb-look')[0];
  fire(lookZone, 'pointerdown', { pointerId: 9, clientX: 500, clientY: 100 });
  fire(lookZone, 'pointermove', { pointerId: 9, clientX: 600, clientY: 100 });
  check('drag right turns the camera right (negative yaw)', look < 0, String(look));
  fire(zone, 'pointercancel', { pointerId: 7 });
  check('pointercancel centres the stick', move.x === 0 && move.y === 0);
  fire(sprint, 'pointercancel', { pointerId: 8 });
  check('pointercancel releases the button', inputLog.at(-1) === 'sprint:up' && !sprint.classList.contains('is-down'));
  fire(lookZone, 'pointerup', { pointerId: 9 });

  /* match controls: swipes, the slide from Pass to Sprint, the skill stick */
  ui.showHud('match');
  ui.update(1 / 60);
  check('a match shows Pass, Shoot, Skill move and Sprint', visible('pass') && visible('shoot') && visible('skill') && visible('sprint') && !visible('interact'));
  const shootBtn = byClass('kb-pbtn--shoot')[0];
  const passBtn = byClass('kb-pbtn--pass')[0];
  const skillBtn = byClass('kb-pbtn--skill')[0];
  fire(shootBtn, 'pointerdown', { pointerId: 21, clientX: 700, clientY: 200, timeStamp: 0 });
  fire(shootBtn, 'pointermove', { pointerId: 21, clientX: 702, clientY: 165, timeStamp: 60 });
  check('swipe up on Shoot', inputLog.at(-1) === 'shoot:swipe:up', inputLog.at(-1));
  fire(shootBtn, 'pointerup', { pointerId: 21 });
  fire(shootBtn, 'pointerdown', { pointerId: 21, clientX: 700, clientY: 200, timeStamp: 1000 });
  for (let i = 1; i <= 20; i++) fire(shootBtn, 'pointermove', { pointerId: 21, clientX: 700, clientY: 200 - i * 2, timeStamp: 1000 + i * 100 });
  check('a slow drift while charging is not a swipe', inputLog.at(-1) === 'shoot:down', inputLog.at(-1));
  fire(shootBtn, 'pointerup', { pointerId: 21 });
  sprint.box = { x: 760, y: 320, size: 74 };
  fire(passBtn, 'pointerdown', { pointerId: 22, clientX: 690, clientY: 330, timeStamp: 0 });
  fire(passBtn, 'pointermove', { pointerId: 22, clientX: 745, clientY: 325, timeStamp: 80 });
  check('sliding from Pass to Sprint passes, then runs', inputLog.slice(-3).join() === 'pass:down,pass:up,sprint:down', inputLog.slice(-3).join());
  fire(sprint, 'pointerup', { pointerId: 22 });
  check('...and lets go of Sprint', inputLog.at(-1) === 'sprint:up');
  fire(skillBtn, 'pointerdown', { pointerId: 23, clientX: 700, clientY: 260, timeStamp: 0 });
  fire(skillBtn, 'pointermove', { pointerId: 23, clientX: 700, clientY: 200, timeStamp: 40 });
  check('the skill stick reports up', stickLog.at(-1)![1] > 0.99, JSON.stringify(stickLog.at(-1)));
  fire(skillBtn, 'pointermove', { pointerId: 23, clientX: 700, clientY: 245, timeStamp: 80 });
  check('...and turning back is a short way', stickLog.at(-1)![1] < -0.5, JSON.stringify(stickLog.at(-1)));
  fire(skillBtn, 'pointerup', { pointerId: 23 });
  ui.configureButtons({ skill: { note: { text: 'Roulette', ok: true } } });
  check('the move note shows', byClass('kb-note')[0].classList.contains('is-on') && byClass('kb-note')[0].textContent === 'Roulette');
  ui.configureButtons({ skill: { note: null } });
  ui.showHud('roam');
  ui.update(1 / 60);

  /* XP and level-up toasts in roam */
  events.emit('xp:gained', { amount: 40, reason: 'Found an old football' });
  events.emit('level:up', { level: 2, points: 3 });
  events.emit('skill:unlocked', { id: 'roulette' });
  events.emit('recruit:joined', { id: 'adi' });
  ui.toast('Saved', 'info');
  check('toasts are capped at three', byClass('kb-toast').filter((t) => !t.classList.contains('is-out')).length === 3);
  check('toasts never block', ui.isBlocking() === false);

  /* menu */
  click(byClass('kb-iconbtn--menu')[0]);
  check('menu button opens the menu', ui.isBlocking() === true && byClass('kb-menu').length === 1);
  const logged = inputLog.length;
  fire(sprint, 'pointerdown', { pointerId: 11 });
  check('controls are dead while a modal is open', inputLog.length === logged);
  check('player tab lists six attributes', byClass('kb-attr').length === 6);
  const paceBefore = state.attributes.pace;
  click(byClass('kb-plus')[0]);
  ui.update(1 / 60);
  check('spending a point goes through progression and redraws', state.attributes.pace === paceBefore + 1 && state.attributePoints === 1 && byClass('kb-pl__points')[0].textContent.startsWith('1 point'));
  click(button('Retrain'));
  ui.update(1 / 60);
  click(button('Playmaker+4 Passing, +2 Dribbling'));
  ui.update(1 / 60);
  click(button('Retrain as playmaker'));
  ui.update(1 / 60);
  check('retraining goes through progression', state.profile!.position === 'playmaker');
  click(button('Skills'));
  check('skills tab shows all eight moves', byClass('kb-skill').length === 8 && byClass('kb-skill').filter((s) => s.classList.contains('is-locked')).length === 3);
  check('a locked skill names its teacher and level', byClass('kb-skill__lock')[0].textContent.includes('Abang Joe') || byClass('kb-skill__lock')[0].textContent.includes('Ijat'), byClass('kb-skill__lock')[0].textContent);
  click(button('Put on tap'));
  ui.update(1 / 60);
  check('choosing the tap move goes through progression', state.equippedSkill === 'roulette');
  click(button('Squad'));
  check('squad shows recruits and one open place', byClass('kb-mate').length === 4 && byClass('kb-mate--open').length === 1);
  click(button('Start'));
  ui.update(1 / 60);
  check('picking a third starter benches the oldest', state.lineup.join() === 'meiling,tembok', state.lineup.join());
  click(button('Settings'));
  const before2 = emitted.filter((e) => e === 'settings:changed').length;
  click(button('Off'));
  click(button('Low'));
  click(button('Whole team'));
  ui.update(1 / 60);
  check('settings write the state and emit settings:changed', state.settings.sfx === false && state.settings.quality === 'low' && state.settings.controlMode === 'team' && emitted.filter((e) => e === 'settings:changed').length === before2 + 3);
  check('keys are kept from the game while a modal is open', key('keydown', 'KeyK') === false && key('keyup', 'KeyK') === false);
  key('keydown', 'Escape');
  check('Escape closes the menu', ui.isBlocking() === false && byClass('kb-menu').length === 0);
  check('keys reach the game again', key('keydown', 'KeyK') === true && key('keyup', 'KeyK') === true);
  ui.openMenu('squad');
  check('openMenu(tab) opens on that tab', byClass('kb-squad').length === 1);
  click(byClass('kb-iconbtn--close')[0]);

  /* pre-match */
  const info = (): any => ({ fixture: FIXTURES.match_flats, player: progression.playerMember(), squad: progression.squad(), lineup: state.lineup.slice(0, 2), needed: 2, controlMode: 'player', teamName: 'Budak Taman' });
  const pre1 = watch(ui.preMatch(info()));
  check('pre-match shows both teams', byClass('kb-team').length === 2 && byClass('kb-team__row').length === 6);
  click(button('Adi' + 'Striker ' + Math.round(ATTRIBUTE_KEYS.reduce((s, k) => s + RECRUITS.adi.attributes[k], 0) / 6)));
  click(button('Whole teamYou drive whoever is on the ball, like a classic football game.'));
  click(button('Play'));
  await settle();
  check('pre-match resolves the choice once', pre1.count === 1 && pre1.value!.lineup.join() === 'tembok,adi' && pre1.value!.controlMode === 'team', JSON.stringify(pre1.value));
  const pre2 = watch(ui.preMatch(info()));
  click(button('Back'));
  await settle();
  check('Back resolves null', pre2.count === 1 && pre2.value === null && ui.isBlocking() === false);
  const duel = watch(ui.preMatch({ ...info(), fixture: FIXTURES.duel_adi, needed: 0, lineup: [] }));
  check('a duel has no lineup or control picker', byClass('kb-opt').length === 0 && byClass('kb-chip').length === 0);
  click(button('Play'));
  await settle();
  check('a duel resolves an empty lineup', duel.count === 1 && duel.value!.lineup.length === 0);

  /* match HUD */
  ui.showHud('none');
  ui.configureButtons({ skill: { label: 'Roulette', cooldown: 1 }, pass: { enabled: false } });
  ui.setMatchHud({ homeName: 'Budak Taman', awayName: 'Budak Flat', homeColor: 0xe23d28, awayColor: 0x3aa7e0, timeLeft: 185.2 });
  ui.showHud('match');
  ui.setMatchHud({ homeScore: 2, stamina: 0.1, charge: 0.5, controlledName: 'Amir', hint: 'Hold Shoot to charge' });
  ui.update(1 / 60);
  check('setup done in enter() survives showHud(match)', byClass('kb-score__name')[0].textContent === 'Budak Taman' && byClass('kb-pbtn--skill')[0].textContent === 'Roulette');
  check('scoreboard merges partial updates', byClass('kb-score__num')[0].textContent === '2' && byClass('kb-score__clock')[0].textContent === '3:06');
  check('stamina, charge, name and hint', byClass('kb-bar--stamina')[0].classList.contains('is-low') && byClass('kb-bar--charge')[0].classList.contains('is-on') && byClass('kb-vitals__name')[0].textContent === 'Amir' && byClass('kb-hint')[0].textContent === 'Hold Shoot to charge');
  check('match shows Pass, Shoot, Skill, Sprint', visible('pass') && visible('shoot') && visible('skill') && visible('sprint') && !visible('interact'));
  check('cooldown sweep is drawn', byClass('kb-pbtn--skill')[0].classList.contains('is-cooling') && byClass('kb-pbtn--skill')[0].style['--cd'] === '1.000');
  const n = inputLog.length;
  fire(byClass('kb-pbtn--pass')[0], 'pointerdown', { pointerId: 21 });
  check('a disabled button feeds nothing', inputLog.length === n && byClass('kb-pbtn--pass')[0].classList.contains('is-nope'));
  ui.setMatchHud({ goldenGoal: true, hint: null });
  ui.update(1 / 60);
  check('golden goal and hidden hint', byClass('kb-score')[0].classList.contains('is-golden') && !byClass('kb-hint')[0].classList.contains('is-on'));
  const shoot = byClass('kb-pbtn--shoot')[0];
  fire(shoot, 'pointerdown', { pointerId: 22 });

  /* pause and forfeit */
  click(byClass('kb-iconbtn--pause')[0]);
  check('pause blocks and lets go of held buttons', ui.isBlocking() === true && inputLog.at(-1) === 'shoot:up');
  click(button('Resume'));
  check('Resume closes pause', ui.isBlocking() === false);
  click(byClass('kb-iconbtn--pause')[0]);
  click(button('Forfeit'));
  check('Forfeit asks first', !emitted.includes('match:forfeit') && ui.isBlocking() === true);
  click(button('Forfeit'));
  check('Forfeit emits match:forfeit and closes', emitted.filter((e) => e === 'match:forfeit').length === 1 && ui.isBlocking() === false);

  /* XP toasts stay quiet in a match: the result screen shows them */
  const toastsBefore = byClass('kb-toast').length;
  events.emit('xp:gained', { amount: 140, reason: 'Win' });
  check('no XP toast outside free roam', byClass('kb-toast').length === toastsBefore);

  /* match result */
  state.level = 2;
  state.xp = 30;
  const award = { total: 190, lines: [{ label: 'Win', xp: 140 }, { label: 'Two goals', xp: 50 }], levelBefore: 1, levelAfter: 2, pointsGained: 3 };
  const result = { fixtureId: 'match_flats', kind: 'story' as const, won: true, forfeited: false, goalsFor: 5, goalsAgainst: 3, playerGoals: 2, playerAssists: 1, duration: 200 };
  const mr = watch(ui.matchResult(result, award));
  check('result shows the score', byClass('kb-result__score')[0].textContent === '5 - 3' && byClass('kb-stamp')[0].textContent === 'You win!');
  click(button('Continue'));
  await settle();
  check('an early tap cannot close the result', mr.count === 0 && ui.isBlocking() === true);
  fakeNow += 1000;
  tick(ui, 0.3);
  const xpNow = byClass('kb-award__xp')[0].textContent;
  check('XP counts up', xpNow !== '+0 XP' && xpNow !== '+140 XP', xpNow);
  tick(ui, 6);
  check('every XP line lands on its value', byClass('kb-award__xp').map((x) => x.textContent).join('|') === '+140 XP|+50 XP|+190 XP');
  check('level-up celebration with points', byClass('kb-levelup')[0].classList.contains('is-in') && byClass('kb-levelup')[0].textContent.includes('+3 attribute points'));
  const cont = button('Continue');
  click(cont);
  click(cont);
  await settle();
  check('match result resolves once', mr.count === 1 && ui.isBlocking() === false);

  /* minigame HUD, quit, result */
  ui.showHud('none');
  ui.showHud('minigame');
  ui.setMinigameHud({ title: 'Juggling', score: 7, goal: 8, timeLeft: null, ballsLeft: 3, combo: 4, charge: 0, hint: 'Tap Shoot as the ball drops' });
  ui.update(1 / 60);
  check('minigame HUD', byClass('kb-mini__score')[0].textContent === '7' && byClass('kb-mini__goal')[0].textContent === '/ 8' && byClass('kb-mini__chip--combo')[0].textContent === 'Combox4' && !byClass('kb-mini__chip')[0].classList.contains('is-on'));
  check('minigame shows Shoot only', visible('shoot') && !visible('pass') && !visible('sprint') && !visible('interact'));
  check('match values were forgotten', byClass('kb-pbtn--skill')[0].textContent === 'Skill move');
  click(byClass('kb-iconbtn--pause')[0]);
  click(button('Quit'));
  click(button('Quit'));
  check('Quit emits minigame:quit', emitted.filter((e) => e === 'minigame:quit').length === 1 && ui.isBlocking() === false);
  const mg = watch(ui.minigameResult({ kind: 'juggle', score: 12, goal: 8, challengeId: null, passed: true, quit: false, best: true }, { total: 30, lines: [{ label: 'Juggling', xp: 30 }], levelBefore: 2, levelAfter: 2, pointsGained: 0 }));
  fakeNow += 1000;
  click(button('Retry'));
  await settle();
  check('first press only skips the counting', mg.count === 0 && byClass('kb-result__score')[0].textContent === '12');
  check('passed and record stamps', byClass('kb-stamp').map((s) => s.textContent).join('|') === 'Passed|New record!');
  click(button('Retry'));
  await settle();
  check('minigame result resolves "retry" once', mg.count === 1 && mg.value === 'retry' && ui.isBlocking() === false);

  /* card, banner */
  const card = watch(ui.card('Chapter 1', ['Taman Harmoni.', 'One ball, no plan.'], 'Begin'));
  check('card blocks and shows its lines', ui.isBlocking() === true && byClass('kb-card__line').length === 2);
  click(button('Begin'));
  await settle();
  check('card resolves once', card.count === 1 && ui.isBlocking() === false);
  const b1 = watch(ui.banner('GOAL!', 'Amir', 0.4));
  check('banner never blocks', ui.isBlocking() === false && byClass('kb-banner')[0].classList.contains('is-on'));
  const b2 = ui.banner('GOAL!', undefined, 0.4);
  await settle();
  check('a new banner resolves the old one', b1.count === 1);
  await b2;
  check('banner resolves when it has gone', !byClass('kb-banner')[0].classList.contains('is-on'));

  /* portrait pauses play */
  portraitMatches = true;
  for (const fn of portraitListeners) fn();
  check('portrait blocks play', ui.isBlocking() === true);
  portraitMatches = false;
  for (const fn of portraitListeners) fn();
  check('landscape resumes', ui.isBlocking() === false);

  check('UI sounds were requested', sfx.includes('ui_tap') && sfx.includes('ui_confirm') && sfx.includes('ui_back') && sfx.includes('dialogue'));
  console.log(failures === 0 ? '\nALL PASSED' : `\n${failures} FAILED`);
  process.exit(failures === 0 ? 0 : 1);
}

run().catch((err) => {
  console.error('smoke test crashed', err);
  process.exit(1);
});
