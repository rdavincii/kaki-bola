/**
 * Headless walk through chapter 1. Run: npx tsx scripts/story/walk.ts [--print]
 *
 * Builds a mocked GameContext (dialogue picks a choice by itself; matches and minigames
 * report a planned result through the same events src/main.ts fires) and plays the story.
 *
 *   lint     every line of text: speaker exists, fits a phone box, two sentences at most
 *   route A  a bot that only follows the objective marker, wins everything
 *   route B  other recruits, refusals, lost matches and retries, three lost finals,
 *            a reload from JSON after every single action, two simulated crashes
 *   route C  the bot again, stopping to chat, losing the final narrowly; then the late
 *            favour and friendlies
 *   route D  each recruit as the very first teammate
 *   route E  Zul's three pickup games: the choice, the rules told once, every follow-up
 *   tips     the one-on-one tips, told once each, also in a save from before they existed
 *   repair   saves with an unknown or stale step
 *
 * After every action it asserts there is an objective and at least one way forward.
 * --print dumps everything that was said, in order.
 */
import assert from 'node:assert/strict';
import type {
  DialogueLine,
  GameContext,
  GameState,
  MarkerKind,
  MatchResult,
  MinigameParams,
  MinigameResult,
  ProgressionApi,
  SceneId,
  SkillId,
  StoryApi,
  UiApi,
  WorldEntity,
  XpAward,
} from '../../src/core/contracts';
import { createEvents } from '../../src/core/events';
import { defaultState } from '../../src/core/state';
import { RECRUITS, RECRUIT_IDS } from '../../src/data/cast';
import { FIXTURES, PICKUP_FIXTURES, STORY_MATCH_ORDER } from '../../src/data/fixtures';
import { TOWN } from '../../src/data/locations';
import { SKILLS, SKILL_IDS } from '../../src/data/skills';
import { createStory } from '../../src/story';
import { person } from '../../src/story/cast';
import { FINAL_FIXTURE, LADDER, RECRUIT_GOALS } from '../../src/story/quests';
import { STEPS, readStep, type Step } from '../../src/story/state';
import { AINA, CREW, FLAVOUR } from '../../src/story/text/flavour';
import { MAIN } from '../../src/story/text/main';
import { MATCH_TEXT, MATE, PICKUP, PICKUP_GAMES } from '../../src/story/text/matches';
import { FAVOUR, RECRUIT_TEXT } from '../../src/story/text/recruits';
import { PRACTICE, RAJU_MENU, SKILL_TEXT } from '../../src/story/text/skills';
import { TIPS } from '../../src/story/text/tips';
import type { Script } from '../../src/story/text/types';
import { LABELS } from '../../src/story/text/ui';

const PRINT = process.argv.includes('--print');

// The event bus and the story both catch errors and log them, so a logged error is a failure.
const logged: string[] = [];
const realError = console.error;
console.error = (...args: unknown[]): void => {
  logged.push(args.map((a) => (a instanceof Error ? a.message : String(a))).join(' '));
  realError(...args);
};

/* ------------------------------------------------------------------ */
/* Text lint                                                           */
/* ------------------------------------------------------------------ */

/** Longest box that still reads comfortably on a phone in landscape. */
const MAX_CHARS = 120;
const TOKENS = ['name', 'team', 'level', 'req', 'goal', 'score', 'a', 'b', 'skill', 'n', 'list'];

/** Sentences of three words or more. "Hahaha!" and "Off." are free. */
function sentences(text: string): number {
  return text.split(/(?<=[.!?])\s+/).filter((part) => part.trim().split(/\s+/).length >= 3).length;
}

function lintText(where: string, text: string, problems: string[]): void {
  if (text.trim().length === 0) problems.push(`${where}: empty line`);
  if (text.length > MAX_CHARS) problems.push(`${where}: ${text.length} chars (max ${MAX_CHARS}): ${text}`);
  if (sentences(text) > 2) problems.push(`${where}: more than two sentences: ${text}`);
  for (const m of text.matchAll(/\{(\w+)\}/g)) {
    if (!TOKENS.includes(m[1])) problems.push(`${where}: unknown token {${m[1]}}`);
  }
}

/** Every script in the text files, with a readable path. */
function allScripts(): Array<[string, Script]> {
  const out: Array<[string, Script]> = [];
  const add = (path: string, script: Script | undefined): void => {
    if (script) out.push([path, script]);
  };
  for (const [k, s] of Object.entries(MAIN)) add(`MAIN.${k}`, s);
  for (const [id, t] of Object.entries(RECRUIT_TEXT)) {
    for (const k of ['brush', 'offer', 'again', 'later', 'win', 'lose'] as const) add(`RECRUIT.${id}.${k}`, t[k]);
  }
  for (const [k, s] of Object.entries(FAVOUR)) add(`FAVOUR.${k}`, s);
  for (const [id, t] of Object.entries(MATCH_TEXT)) {
    for (const k of ['offer', 'again', 'later', 'win', 'lose', 'rematch', 'rematchWin', 'rematchLose'] as const) {
      add(`MATCH.${id}.${k}`, t[k]);
    }
  }
  add('PICKUP.offer', PICKUP.offer);
  PICKUP.again.forEach((s, i) => add(`PICKUP.again.${i}`, s));
  add('PICKUP.later', PICKUP.later);
  for (const [id, t] of Object.entries(PICKUP_GAMES)) {
    add(`PICKUP_GAMES.${id}.explain`, t.explain);
    t.win.forEach((s, i) => add(`PICKUP_GAMES.${id}.win.${i}`, s));
    t.lose.forEach((s, i) => add(`PICKUP_GAMES.${id}.lose.${i}`, s));
  }
  for (const [id, tips] of Object.entries(TIPS)) for (const t of tips) add(`TIPS.${id}.${t.key}`, t.script);
  for (const [id, t] of Object.entries(SKILL_TEXT)) {
    for (const k of ['short', 'offer', 'again', 'later', 'pass', 'fail', 'learned'] as const) add(`SKILL.${id}.${k}`, t[k]);
  }
  add('RAJU_MENU', RAJU_MENU);
  for (const [id, t] of Object.entries(PRACTICE)) add(`PRACTICE.${id}.open`, t.open);
  for (const [id, table] of Object.entries(FLAVOUR)) {
    for (const [k, s] of Object.entries(table)) add(`FLAVOUR.${id}.${k}`, s);
  }
  for (const [id, table] of Object.entries(CREW)) {
    for (const [k, s] of Object.entries(table)) add(`CREW.${id}.${k}`, s);
  }
  add('AINA.before', AINA.before);
  add('AINA.search', AINA.search);
  add('AINA.found', AINA.found);
  for (const [k, s] of Object.entries(AINA.coach)) add(`AINA.coach.${k}`, s);
  return out;
}

function lintAllText(): { scripts: number; boxes: number } {
  const problems: string[] = [];
  const probe = defaultState();
  probe.profile = { name: 'Test', skinTone: 0, hairStyle: 'short', hairColor: 0, kitColor: 0, position: 'striker' };
  let boxes = 0;

  const scripts = allScripts();
  for (const [path, script] of scripts) {
    script.forEach(([who, text], i) => {
      const where = `${path}[${i}]`;
      boxes++;
      if (who === '@mate') {
        const table = MATE[text];
        if (!table) problems.push(`${where}: no MATE table "${text}"`);
        return;
      }
      if (who !== '' && !person(probe, who)) problems.push(`${where}: unknown speaker "${who}"`);
      lintText(where, text, problems);
    });
  }
  for (const [key, table] of Object.entries(MATE)) {
    for (const id of RECRUIT_IDS) {
      const lines = table[id];
      if (!lines || lines.length === 0) problems.push(`MATE.${key}: no line for ${id}`);
      else for (const text of typeof lines === 'string' ? [lines] : lines) lintText(`MATE.${key}.${id}`, text, problems);
    }
  }
  for (const id of RECRUIT_IDS) {
    if (!RECRUIT_TEXT[id]) problems.push(`RECRUIT_TEXT: no entry for ${id}`);
    if (!CREW[id]?.recruit) problems.push(`CREW.${id}: needs a line from step "recruit"`);
    if (!LABELS.recruitHint[id]) problems.push(`LABELS.recruitHint: no entry for ${id}`);
  }
  for (const id of SKILL_IDS) if (!SKILL_TEXT[id]) problems.push(`SKILL_TEXT: no entry for ${id}`);
  for (const rung of LADDER) if (!MATCH_TEXT[rung.fixture]) problems.push(`MATCH_TEXT: no entry for ${rung.fixture}`);
  for (const id of PICKUP_FIXTURES) {
    const t = PICKUP_GAMES[id];
    if (!t || t.win.length === 0 || t.lose.length === 0) problems.push(`PICKUP_GAMES: no follow-ups for ${id}`);
    if ((FIXTURES[id].rules ?? 'goals') !== 'goals' && !t?.explain) problems.push(`PICKUP_GAMES.${id}: nobody explains the rules`);
  }
  for (const [id, tips] of Object.entries(TIPS)) {
    if (new Set(tips.map((t) => t.key)).size !== tips.length) problems.push(`TIPS.${id}: two tips share a key`);
    for (const t of tips) if (t.script.some(([who]) => who !== id)) problems.push(`TIPS.${id}.${t.key}: somebody else speaks`);
  }
  for (const step of STEPS) {
    const o = LABELS.objective[step];
    if (!o) problems.push(`LABELS.objective: no entry for ${step}`);
    else if (o.text.length > 130) problems.push(`LABELS.objective.${step}: text is ${o.text.length} chars`);
  }

  assert.deepEqual(problems, [], `text lint:\n  ${problems.join('\n  ')}`);
  assert.deepEqual([...LADDER.map((r) => r.fixture), FINAL_FIXTURE], STORY_MATCH_ORDER, 'ladder follows STORY_MATCH_ORDER');
  for (const id of Object.keys(RECRUIT_GOALS)) assert.ok(RECRUITS[id], `RECRUIT_GOALS: unknown recruit ${id}`);
  return { scripts: scripts.length, boxes };
}

/* ------------------------------------------------------------------ */
/* Mock game                                                           */
/* ------------------------------------------------------------------ */

interface MatchPlan {
  won: boolean;
  gf: number;
  ga: number;
  forfeited?: boolean;
}
interface Attempt {
  score: number;
  quit?: boolean;
  /** Press "retry" on the result screen instead of "done". */
  retry?: boolean;
}

/** What survives a reload: the record of everything the player saw. */
interface Tape {
  lines: string[];
  texts: string[];
  xp: string[];
  cards: string[];
  toasts: string[];
  boxes: number;
  fixtures: string[];
  minigames: string[];
}
const newTape = (): Tape => ({ lines: [], texts: [], xp: [], cards: [], toasts: [], boxes: 0, fixtures: [], minigames: [] });

const settle = async (): Promise<void> => {
  for (let i = 0; i < 6; i++) await new Promise<void>((resolve) => setImmediate(resolve));
};

const DECLINES = [LABELS.choice.notNow, LABELS.choice.notYet];

class Game {
  readonly events = createEvents();
  readonly story: StoryApi;
  readonly ctx: GameContext;
  sceneId: SceneId | null = null;
  /** Results waiting to be delivered, as main would after the match or minigame is played. */
  private jobs: Array<() => Promise<void>> = [];
  /** Answers for the next dialogues that end on a choice: a label or an index. Default: the first choice. */
  picks: Array<string | number> = [];
  nextMatch: MatchPlan | null = null;
  nextMinigame: Attempt[] | null = null;
  /** Dialogue boxes never close: the app was killed in the middle of a conversation. */
  hang = false;
  hangOnRoam = false;
  /** Stop after 'match:ended' / 'minigame:ended', before the town is entered. */
  crashBeforeRoam = false;
  /** The last dialogue that ended on a choice, to prove every match was offered with a way out. */
  private lastOffer: { choices: string[]; pick: number } | null = null;
  storyChanged = 0;

  constructor(
    readonly state: GameState,
    readonly tape: Tape,
  ) {
    const game = this;
    const events = this.events;
    let constructing = true;

    // A plausible curve: the main line alone ends around level 6.
    const xpNeeded = (level: number): number => 150 + (level - 1) * 60;
    const addXp = (amount: number, reason: string): XpAward => {
      const levelBefore = state.level;
      state.xp += amount;
      let pointsGained = 0;
      while (state.xp >= xpNeeded(state.level) && state.level < 20) {
        state.xp -= xpNeeded(state.level);
        state.level += 1;
        state.attributePoints += 3;
        pointsGained += 3;
        events.emit('level:up', { level: state.level, points: 3 });
      }
      tape.xp.push(`${reason}: ${amount}`);
      events.emit('xp:gained', { amount, reason });
      events.emit('state:changed', {});
      return { total: amount, lines: [{ label: reason, xp: amount }], levelBefore, levelAfter: state.level, pointsGained };
    };

    const progression = {
      maxLevel: 20,
      xpNeeded,
      addXp,
      awardMatch: (r: MatchResult) => addXp(r.won ? FIXTURES[r.fixtureId].xpWin : FIXTURES[r.fixtureId].xpLose, `match ${r.fixtureId}`),
      awardMinigame: (r: MinigameResult) => addXp(10 + Math.min(r.score, 60), `minigame ${r.kind}`),
      canLearnSkill: (id: SkillId) => state.level >= SKILLS[id].levelReq && !state.unlockedSkills.includes(id),
      unlockSkill: (id: SkillId) => {
        if (state.unlockedSkills.includes(id)) return;
        state.unlockedSkills.push(id);
        if (!state.equippedSkill) state.equippedSkill = id;
        events.emit('skill:unlocked', { id });
        events.emit('state:changed', {});
      },
      recruit: (id: string) => {
        if (state.recruits.includes(id)) return;
        state.recruits.push(id);
        if (state.lineup.length < 2) state.lineup.push(id);
        events.emit('recruit:joined', { id });
        events.emit('state:changed', {});
      },
      setLineup: (ids: string[]) => {
        state.lineup = ids.slice(0, 2);
      },
      squad: () => state.recruits.map((id) => ({ id })),
    } as unknown as ProgressionApi;

    const ui = {
      isBlocking: () => false,
      dialogue: (lines: DialogueLine[], choices?: string[]): Promise<number> => {
        if (game.hang) return new Promise<number>(() => undefined);
        assert.ok(lines.length > 0, 'a dialogue has at least one line');
        for (const line of lines) {
          assert.ok(line.text.trim().length > 0, 'no empty boxes');
          assert.ok(!/[{}]/.test(line.text), `unfilled token in "${line.text}"`);
          assert.ok(!/undefined|NaN|\[object/.test(line.text), `bad value in "${line.text}"`);
          assert.ok(line.text.length <= MAX_CHARS + 16, `box too long after filling: "${line.text}"`);
          assert.ok(line.speaker.length > 0, `narrator line slipped in: "${line.text}"`);
          assert.ok(line.look, `speaker ${line.speaker} has no look`);
          tape.lines.push(`${line.speaker}: ${line.text}`);
          tape.texts.push(line.text);
          tape.boxes++;
        }
        if (!choices) return Promise.resolve(-1);
        assert.ok(choices.length >= 2, 'a choice has at least two options');
        assert.ok(new Set(choices).size === choices.length, 'choices are distinct');
        const want = game.picks.length > 0 ? game.picks.shift()! : 0;
        const pick = typeof want === 'number' ? want : choices.indexOf(want);
        assert.ok(pick >= 0 && pick < choices.length, `no choice "${want}" in [${choices.join(' | ')}]`);
        game.lastOffer = { choices, pick };
        tape.lines.push(`    [ ${choices.map((c, i) => (i === pick ? `>${c}<` : c)).join(' | ')} ]`);
        return Promise.resolve(pick);
      },
      card: (title: string, lines: string[], button?: string): Promise<void> => {
        if (game.hang) return new Promise<void>(() => undefined);
        for (const text of [title, ...lines]) assert.ok(!/[{}]/.test(text), `unfilled token in card "${text}"`);
        tape.cards.push(title);
        tape.lines.push(`  ### ${title} ###`, ...lines.map((l) => `  #   ${l}`), `  #   [${button ?? 'OK'}]`);
        return Promise.resolve();
      },
      toast: (text: string): void => {
        tape.toasts.push(text);
        tape.lines.push(`  (toast) ${text}`);
      },
    } as unknown as UiApi;

    /* The flows below mirror src/main.ts. */
    const go = async (id: SceneId): Promise<void> => {
      game.sceneId = id;
      if (id === 'roam' && game.hangOnRoam) game.hang = true;
      events.emit('scene:entered', { id });
    };

    const offeredWithAWayOut = (what: string): void => {
      const offer = game.lastOffer;
      assert.ok(offer, `${what} started without a choice`);
      assert.ok(DECLINES.includes(offer.choices[offer.choices.length - 1]), `${what}: the last choice must be a "not now"`);
      assert.ok(offer.pick !== offer.choices.length - 1, `${what} started after the player said not now`);
      game.lastOffer = null;
    };

    const finishMatch = async (result: MatchResult): Promise<void> => {
      state.stats.matches += 1;
      if (result.won) state.stats.wins += 1;
      if (result.won && !state.completedFixtures.includes(result.fixtureId)) state.completedFixtures.push(result.fixtureId);
      progression.awardMatch(result);
      tape.lines.push(`  -- ${FIXTURES[result.fixtureId].title}: ${result.forfeited ? 'forfeit' : `${result.goalsFor}-${result.goalsAgainst}`} --`);
      events.emit('match:ended', result);
      if (game.crashBeforeRoam) return;
      await go('roam');
    };

    const startFixture = async (fixtureId: string): Promise<boolean> => {
      const fixture = FIXTURES[fixtureId];
      assert.ok(fixture, `story asked for unknown fixture "${fixtureId}"`);
      offeredWithAWayOut(`fixture ${fixtureId}`);
      const needed = fixture.teamSize - 1;
      assert.ok(state.recruits.length >= needed, `fixture ${fixtureId} offered without ${needed} teammates`);
      tape.fixtures.push(fixtureId);
      const plan = game.nextMatch ?? { won: true, gf: fixture.targetGoals, ga: 2 };
      game.nextMatch = null;
      await go('match');
      game.jobs.push(() =>
        finishMatch({
          fixtureId,
          kind: fixture.kind,
          won: plan.won,
          forfeited: plan.forfeited ?? false,
          goalsFor: plan.gf,
          goalsAgainst: plan.ga,
          playerGoals: Math.min(plan.gf, 2),
          playerAssists: 1,
          duration: 180,
        }),
      );
      return true;
    };

    const startMinigame = async (params: MinigameParams): Promise<void> => {
      offeredWithAWayOut(`minigame ${params.challengeId ?? params.kind}`);
      assert.ok(params.title, 'a minigame has a title');
      tape.minigames.push(`${params.kind}:${params.challengeId ?? 'free'}:${params.goal ?? '-'}`);
      const goal = params.goal ?? null;
      const attempts = game.nextMinigame ?? [{ score: (goal ?? 10) + 2 }];
      game.nextMinigame = null;
      await go(params.kind);
      game.jobs.push(async () => {
        for (let i = 0; i < attempts.length; i++) {
          const a = attempts[i];
          const quit = a.quit ?? false;
          const result: MinigameResult = {
            kind: params.kind,
            score: a.score,
            goal,
            challengeId: params.challengeId ?? null,
            passed: quit ? false : goal === null ? true : a.score >= goal,
            quit,
            best: false,
          };
          tape.lines.push(`  -- ${params.title}: ${quit ? 'quit' : a.score}${goal === null ? '' : ` / ${goal}`} --`);
          if (!quit) progression.awardMinigame(result);
          events.emit('minigame:ended', result);
          if (game.crashBeforeRoam) return;
          if (!quit && a.retry && i < attempts.length - 1) {
            await go(params.kind);
            continue;
          }
          await go('roam');
          return;
        }
      });
    };

    const guarded = <T>(name: string, value: T): T => {
      assert.ok(!constructing, `createStory touched ctx.${name} while being built (handbook rule 4)`);
      return value;
    };
    this.ctx = {
      engine: {},
      input: {},
      events,
      state,
      get ui() {
        return guarded('ui', ui);
      },
      get progression() {
        return guarded('progression', progression);
      },
      get art() {
        return guarded('art', {});
      },
      get audio() {
        return guarded('audio', {});
      },
      get sceneId() {
        return game.sceneId;
      },
      save: () => undefined,
      go,
      startFixture,
      startMinigame,
      finishMatch,
      finishMinigame: async () => undefined,
    } as unknown as GameContext;

    events.on('story:changed', () => {
      game.storyChanged++;
      // The town scene listens to this; it must never fire while a match or a minigame is on.
      assert.ok(game.sceneId === 'roam', `story:changed fired during scene "${game.sceneId}"`);
    });
    this.story = createStory(this.ctx);
    constructing = false;
    this.go = go;
  }

  private go: (id: SceneId) => Promise<void>;

  /** A new career: title screen and creator are done, the player stands outside the house. */
  static async fresh(name: string): Promise<Game> {
    const state = defaultState();
    state.profile = { name, skinTone: 0xdba670, hairStyle: 'short', hairColor: 0x1c1c22, kitColor: 0xe23d28, position: 'striker' };
    const game = new Game(state, newTape());
    await game.go('roam');
    await settle();
    return game;
  }

  /** Close the app and continue from the save: new bus, new story module, state from JSON. */
  async reload(): Promise<Game> {
    const next = new Game(JSON.parse(JSON.stringify(this.state)) as GameState, this.tape);
    await next.go('roam');
    await settle();
    return next;
  }

  /** Walk up to someone and press the button; then play whatever was started. */
  async act(id: string): Promise<void> {
    const from = this.tape.texts.length;
    await this.story.interact(id);
    const said = this.tape.texts.slice(from);
    assert.equal(new Set(said).size, said.length, `${id} says the same thing twice in one conversation: ${said.join(' / ')}`);
    await this.play();
  }

  async play(): Promise<void> {
    await settle();
    while (this.jobs.length > 0) {
      const job = this.jobs.shift()!;
      await job();
      await settle();
    }
  }

  get step(): Step {
    return readStep(this.state);
  }
  entity(id: string): WorldEntity | undefined {
    return this.story.getEntities().find((e) => e.id === id);
  }
  marker(id: string): MarkerKind | null | undefined {
    return this.entity(id)?.marker;
  }
  flag(key: string): number | boolean | string | undefined {
    return this.state.story.flags[key];
  }
}

/* ------------------------------------------------------------------ */
/* Invariants, checked after every action                              */
/* ------------------------------------------------------------------ */

let checks = 0;

function check(g: Game, where: string): void {
  checks++;
  const state = g.state;
  const step = g.step;
  assert.ok((STEPS as readonly string[]).includes(state.story.step), `${where}: step "${state.story.step}" is known`);
  assert.deepEqual(JSON.parse(JSON.stringify(state.story)), state.story, `${where}: story state survives JSON`);
  for (const [key, value] of Object.entries(state.story.flags)) {
    assert.ok(['number', 'boolean', 'string'].includes(typeof value), `${where}: flag ${key} is a primitive`);
  }

  /* Entities are well formed. */
  const entities = g.story.getEntities();
  const ids = new Set<string>();
  for (const e of entities) {
    assert.ok(!ids.has(e.id), `${where}: duplicate entity ${e.id}`);
    ids.add(e.id);
    assert.ok(e.name.length > 0 && e.prompt.length > 0, `${where}: ${e.id} has a name and a prompt`);
    assert.ok(Number.isFinite(e.x) && Number.isFinite(e.z) && Number.isFinite(e.yaw), `${where}: ${e.id} has a position`);
    assert.ok(Math.abs(e.x) < TOWN.half - 2 && Math.abs(e.z) < TOWN.half - 2, `${where}: ${e.id} is inside the town`);
    if (e.kind === 'npc') assert.ok(e.look, `${where}: npc ${e.id} has a look`);
  }
  for (const a of entities) {
    for (const b of entities) {
      if (a.id < b.id) assert.ok(Math.hypot(a.x - b.x, a.z - b.z) > 1.2, `${where}: ${a.id} and ${b.id} stand on each other`);
    }
  }
  assert.ok(entities.length <= 30, `${where}: ${entities.length} entities is too many for a phone`);

  /* There is always an objective. */
  const objective = g.story.getObjective();
  assert.ok(objective, `${where}: there is an objective`);
  assert.ok(objective.title.length > 0 && objective.text.length > 0, `${where}: the objective has words`);
  assert.ok(!/[{}]/.test(objective.title + objective.text), `${where}: unfilled token in the objective`);
  assert.ok(objective.title.length <= 40, `${where}: objective title fits the HUD`);

  /* There is always a way forward, and the objective points at it. */
  const quests = entities.filter((e) => e.marker === 'quest');
  const recruitable = entities.filter((e) => e.marker === 'recruit');
  if (step === 'free') {
    assert.equal(quests.length, 0, `${where}: no quest marker after the chapter`);
    assert.equal(objective.target, null, `${where}: the free objective points nowhere`);
    assert.equal(g.marker('zul'), 'match', `${where}: pickup games are open`);
    assert.equal(g.marker('faris'), 'match', `${where}: Geng Besi offer a rematch`);
  } else if (step === 'recruit') {
    assert.equal(quests.length, 0, `${where}: recruiting has no single quest marker`);
    assert.ok(recruitable.length >= 3, `${where}: at least three recruits are available`);
    assert.ok(objective.target, `${where}: the recruit objective has a target`);
    assert.ok(
      recruitable.some((e) => e.x === objective.target!.x && e.z === objective.target!.z),
      `${where}: the objective points at a recruit`,
    );
  } else {
    assert.equal(quests.length, 1, `${where}: exactly one quest marker (found ${quests.map((e) => e.id).join(',')})`);
    assert.ok(objective.target, `${where}: the objective has a target`);
    assert.deepEqual(objective.target, { x: quests[0].x, z: quests[0].z }, `${where}: the objective points at the quest marker`);
  }
  /* Recruits left over stay available. */
  for (const id of RECRUIT_IDS) {
    const joined = state.recruits.includes(id);
    if (!joined && STEPS.indexOf(step) >= STEPS.indexOf('recruit')) {
      assert.equal(g.marker(id), 'recruit', `${where}: ${id} can still be recruited`);
    }
    if (joined) assert.notEqual(g.marker(id), 'recruit', `${where}: ${id} has joined`);
  }
}

/** Talk to everyone with a fresh flavour line; the marker must then go away. */
async function hearTheNews(g: Game, where: string): Promise<number> {
  let heard = 0;
  for (const e of g.story.getEntities()) {
    if (e.marker !== 'talk') continue;
    const before = g.tape.boxes;
    await g.act(e.id);
    assert.ok(g.tape.boxes > before, `${where}: ${e.id} had a talk marker but said nothing`);
    assert.equal(g.marker(e.id), null, `${where}: ${e.id} keeps a talk marker after talking`);
    heard++;
  }
  check(g, `${where} after small talk`);
  return heard;
}

/* ------------------------------------------------------------------ */
/* Route A and C: follow the objective, nothing else                    */
/* ------------------------------------------------------------------ */

async function followTheObjective(g: Game, label: string, finalPlan?: MatchPlan, chatty = false): Promise<number> {
  let actions = 0;
  const seen: Step[] = [];
  while (g.step !== 'free') {
    assert.ok(actions < 40, `${label}: the objective marker leads in circles`);
    check(g, `${label} #${actions} (${g.step})`);
    if (seen[seen.length - 1] !== g.step) seen.push(g.step);
    const target = g.story.getObjective()!.target!;
    const here = g.story.getEntities().find((e) => e.x === target.x && e.z === target.z);
    assert.ok(here, `${label}: nobody stands at the objective target`);
    if (g.step === 'final' && finalPlan) g.nextMatch = finalPlan;
    await g.act(here.id);
    actions++;
    if (chatty) {
      // Stop and talk to everybody with something new to say, Uncle Raju included.
      await hearTheNews(g, `${label} #${actions}`);
      if (g.marker('raju') === 'skill') {
        g.picks = [LABELS.choice.chat];
        await g.act('raju');
      }
    }
  }
  check(g, `${label} end`);
  assert.deepEqual(seen, STEPS.filter((s) => s !== 'intro' && s !== 'free'), `${label}: every step was visited in order`);
  return actions;
}

async function routeA(): Promise<Game> {
  const g = await Game.fresh('Aiman');
  assert.equal(g.step, 'court', 'A: the intro plays by itself and sends the player to the court');
  assert.deepEqual(g.tape.cards, ['Chapter 1'], 'A: the chapter card opens the game');
  assert.ok(g.tape.lines.some((l) => l.startsWith('Mak: Aiman!')), 'A: Mak uses the player name');

  const actions = await followTheObjective(g, 'A');

  assert.deepEqual(g.state.recruits, ['adi', 'meiling'], 'A: the first two recruits in objective order');
  for (const id of ['duel_adi', ...STORY_MATCH_ORDER]) assert.ok(g.state.completedFixtures.includes(id), `A: ${id} won`);
  assert.deepEqual(g.tape.fixtures, ['duel_adi', ...STORY_MATCH_ORDER], 'A: matches played in the agreed order');
  assert.equal(g.flag('ending'), 'win');
  assert.equal(g.flag('besiBeaten'), true);
  assert.equal(g.flag('pending'), undefined, 'A: nothing left pending');
  assert.deepEqual(g.tape.cards, ['Chapter 1', 'Chapter 1 complete']);
  assert.ok(g.tape.lines.includes('Faris: Aiman. Next time, I win.'), 'A: Faris says the name at the end');
  assert.ok(g.tape.toasts.includes(LABELS.toast.teamReady));
  assert.equal(g.entity('rahim')?.name, 'Coach Rahim', 'A: the scout has a name now');
  console.log(`route A  ok  ${actions} interactions, ${g.tape.boxes} boxes, level ${g.state.level}`);
  return g;
}

/* ------------------------------------------------------------------ */
/* Route B: the long way round, reloading after every action           */
/* ------------------------------------------------------------------ */

async function routeB(): Promise<Game> {
  // No name entered: people say "Adik".
  let g = await Game.fresh('   ');
  assert.ok(g.tape.lines.some((l) => l.startsWith('Mak: Adik!')), 'B: fallback name');
  assert.ok(g.tape.lines.some((l) => l.startsWith('You: ')), 'B: fallback name plate');

  /** One action, checked, then closed and reopened from JSON. */
  const act = async (id: string, where: string): Promise<void> => {
    await g.act(id);
    check(g, `B ${where}`);
    const before = JSON.stringify(g.state);
    g = await g.reload();
    assert.equal(JSON.stringify(g.state), before, `B ${where}: reloading changes nothing`);
    check(g, `B ${where} (reloaded)`);
  };
  const xpCount = (reason: string): number => g.tape.xp.filter((x) => x.startsWith(reason)).length;

  /* -- before the humiliation: poke around -- */
  check(g, 'B start');
  assert.equal(g.step, 'court');
  assert.equal(g.entity('raju')?.name, LABELS.name.uncle, 'B: Raju is a stranger at first');
  assert.equal(g.entity('rahim'), undefined, 'B: no scout yet');
  assert.equal(g.entity('item_ball'), undefined, 'B: no ball yet');
  const silent = g.tape.boxes;
  await g.story.interact('nobody_here');
  await g.story.interact('item_ball');
  assert.equal(g.tape.boxes, silent, 'B: unknown ids are ignored');
  for (const id of RECRUIT_IDS) assert.notEqual(g.marker(id), 'recruit', 'B: recruits are not open yet');
  await hearTheNews(g, 'B court');
  for (const id of ['adi', 'zul', 'raju', 'amin', 'sami', 'haziq']) await act(id, `early ${id}`);
  assert.equal(g.tape.fixtures.length + g.tape.minigames.length, 0, 'B: nothing can be started before the story allows it');
  assert.equal(g.step, 'court');

  /* -- humiliation, mentor -- */
  await act('faris', 'humiliation');
  assert.equal(g.step, 'raju');
  assert.equal(g.marker('faris'), 'talk');
  assert.equal(g.entity('faris')?.x, 0, 'B: Geng Besi still hold the court');
  await hearTheNews(g, 'B raju');
  await act('raju', 'mentor');
  assert.equal(g.step, 'recruit');
  assert.equal(g.entity('raju')?.name, 'Uncle Raju');
  assert.ok(g.entity('faris')!.z < -30, 'B: Geng Besi went back to their cage');
  await hearTheNews(g, 'B recruit');

  /* -- Raju's skills: too early -- */
  assert.equal(g.state.level, 1);
  g.picks = ['Learn the Step-over'];
  await act('raju', 'stepover too early');
  assert.ok(g.tape.texts.some((t) => t.includes('Level 2, then we talk')), 'B: the teacher names the level needed');
  g.picks = ['Learn the Curve Shot'];
  await act('raju', 'curve shot too early');
  g.picks = ['Learn the Power Shot'];
  await act('joe', 'power shot too early');
  g.picks = ['Learn the Nutmeg'];
  await act('ijat', 'nutmeg too early');
  // Ijat only brings up the rainbow flick to someone who has learned the nutmeg.
  g.state.unlockedSkills.push('nutmeg');
  g.picks = ['Learn the Rainbow Flick'];
  await act('ijat', 'rainbow too early');
  g.state.unlockedSkills.pop();
  await act('yana', 'roulette too early');
  for (const id of SKILL_IDS) {
    assert.ok(g.tape.texts.some((t) => new RegExp(`[Ll]evel ${SKILLS[id].levelReq}\\b`).test(t)), `B: ${id} teacher names level ${SKILLS[id].levelReq}`);
  }
  assert.equal(g.tape.minigames.length + g.tape.fixtures.length, 0, 'B: no challenge below the level');
  g.picks = [LABELS.choice.chat];
  await act('raju', 'just chatting');
  assert.ok(g.tape.texts.includes('Any two, adik. Then come back.'), 'B: Raju repeats where the recruits are');

  /* -- Adi: refuse, then lose the duel -- */
  g.picks = [LABELS.choice.notNow];
  await act('adi', 'adi refused');
  assert.equal(g.tape.fixtures.length, 0, 'B: "not now" starts nothing');
  g.nextMatch = { won: false, gf: 1, ga: 3 };
  const pitch = g.tape.boxes;
  await act('adi', 'adi lost');
  assert.equal(g.tape.boxes - pitch, 1 + 2, 'B: the second time the pitch is one box (then two for the loss)');
  assert.ok(g.tape.texts.includes('Back for more? First to three, and try to keep up this time.'));
  assert.deepEqual(g.state.recruits, []);
  assert.ok(g.tape.lines.includes('Adi: Three! Too easy. Did you see me? I barely saw me.'));

  /* -- Danial: the favour -- */
  g.picks = [LABELS.choice.notNow];
  await act('tembok', 'favour refused');
  assert.equal(g.entity('item_ball'), undefined);
  await act('tembok', 'favour accepted');
  assert.equal(g.flag('favour'), 1);
  const ballAt = g.entity('item_ball');
  assert.ok(ballAt && ballAt.kind === 'item' && ballAt.z < -30, 'B: the ball lies up by the rival cage');
  await act('tembok', 'favour waiting');
  await act('aina', 'aina waiting');
  assert.deepEqual(g.state.recruits, []);
  await act('item_ball', 'ball picked up');
  assert.equal(g.flag('favour'), 2);
  assert.equal(g.entity('item_ball'), undefined, 'B: the ball is gone once picked up');
  await act('aina', 'aina sees the ball');
  await act('tembok', 'favour done');
  assert.deepEqual(g.state.recruits, ['tembok']);
  assert.equal(g.step, 'recruit');
  assert.equal(xpCount('Recruited Danial'), 1);
  assert.ok(g.entity('tembok')!.z > 10 && g.entity('tembok')!.z < 20, 'B: Danial now waits on the court');
  await hearTheNews(g, 'B one recruit');
  await act('zul', 'pickup needs a team');
  assert.ok(!g.tape.fixtures.includes('pickup'), 'B: no pickup game with one teammate');

  /* -- Kavi: fail twice in one run, then fail and pass in the next -- */
  g.picks = [LABELS.choice.notNow];
  await act('kavi', 'kavi refused');
  assert.equal(g.tape.minigames.length, 0);
  g.nextMinigame = [{ score: 22, retry: true }, { score: 31 }];
  await act('kavi', 'kavi failed');
  assert.deepEqual(g.state.recruits, ['tembok']);
  assert.ok(g.tape.texts.some((t) => t.startsWith('31. Your angle is off')), 'B: the loss line quotes the last score');
  g.nextMinigame = [{ score: 35, retry: true }, { score: 58, retry: true }, { score: 12 }];
  await act('kavi', 'kavi passed then played on');
  assert.deepEqual(g.state.recruits, ['tembok', 'kavi'], 'B: a pass stands even if a later retry is worse');
  assert.ok(g.tape.texts.some((t) => t.startsWith('58 points.')));
  assert.equal(g.step, 'team');
  assert.equal(g.tape.toasts.filter((t) => t === LABELS.toast.teamReady).length, 1);
  assert.deepEqual(g.tape.minigames, ['targets:recruit:kavi:40', 'targets:recruit:kavi:40']);
  await hearTheNews(g, 'B team');

  /* -- a pickup game, for fun, before the ladder -- */
  g.picks = [LABELS.choice.notNow];
  await act('zul', 'pickup refused');
  assert.ok(!g.tape.fixtures.includes('pickup'));
  for (let i = 0; i < 12; i++) {
    if (i % 4 >= 2) g.nextMatch = { won: false, gf: 3, ga: 5 };
    await act('zul', `pickup ${i}`);
  }
  assert.equal(g.tape.fixtures.filter((f) => f === 'pickup').length, 12);
  assert.equal(g.step, 'team', 'B: pickup games move nothing');

  await act('raju', 'team report');
  assert.equal(g.step, 'flats');
  assert.ok(g.tape.lines.includes('Uncle Raju: So. You left here alone, and you come back with Danial and Kavi.'));
  await hearTheNews(g, 'B flats');

  /* -- match 1: lose, walk out, then win -- */
  g.nextMatch = { won: false, gf: 2, ga: 5 };
  await act('amin', 'flats lost');
  assert.equal(g.step, 'flats', 'B: a loss is not a dead end');
  assert.equal(g.marker('amin'), 'quest');
  assert.ok(g.tape.lines.some((l) => l.startsWith('Amin: You were close lah.')), 'B: the loss line invites a retry');
  assert.ok(g.tape.lines.includes('Danial: My fault. I was being too gentle. Next time, a bit less gentle.'), 'B: the first starter speaks');
  const quiet = g.tape.boxes;
  g.nextMatch = { won: false, gf: 0, ga: 1, forfeited: true };
  await act('amin', 'flats forfeited');
  assert.equal(g.tape.boxes - quiet, 1, 'B: a forfeit gets the short offer and no lecture');
  assert.equal(g.step, 'flats');
  await act('amin', 'flats won');
  assert.equal(g.step, 'otai');
  assert.equal(g.marker('amin'), 'match', 'B: beaten teams offer friendlies');
  await hearTheNews(g, 'B otai');

  /* -- a friendly against the team just beaten -- */
  g.picks = [LABELS.choice.rematch];
  g.nextMatch = { won: false, gf: 3, ga: 5 };
  await act('amin', 'flats friendly lost');
  assert.equal(g.step, 'otai');
  assert.ok(g.tape.lines.includes('Amin: WE WON! Chong, write down the date! Use the keropok bag!'));

  /* -- match 2: the app dies between the result screen and the town -- */
  g.nextMatch = { won: false, gf: 4, ga: 5 };
  await act('sami', 'otai lost');
  assert.equal(g.step, 'otai');
  assert.ok(g.tape.lines.some((l) => l.startsWith("Uncle Raju: Don't sulk.")), 'B: losing to the uncles is education');
  g.crashBeforeRoam = true;
  await g.act('sami');
  assert.equal(g.flag('pending'), 'fixture:match_otai:win', 'B: the result is recorded before the town is entered');
  assert.equal(g.step, 'otai', 'B: nothing is applied before the follow-up');
  g = await g.reload();
  assert.equal(g.step, 'school', 'B: the follow-up plays after the reload');
  assert.equal(g.flag('pending'), undefined);
  assert.ok(g.tape.lines.includes('Uncle Lim: You moved us around. Nobody has moved me around since 1998.'));
  check(g, 'B otai won after crash');
  assert.equal(g.entity('rahim')?.name, LABELS.name.stranger, 'B: a man with a notebook turns up at the school');
  await hearTheNews(g, 'B school');

  /* -- match 3: the app dies in the middle of the follow-up conversation -- */
  g.nextMatch = { won: false, gf: 1, ga: 5 };
  await act('haziq', 'school lost');
  assert.equal(g.step, 'school');
  assert.equal(g.marker('haziq'), 'quest');
  g.hangOnRoam = true;
  await g.act('haziq');
  assert.equal(g.step, 'school', 'B: the win is not applied while the conversation is open');
  assert.equal(g.flag('pending'), 'fixture:match_school:win');
  const frozen = g.tape.boxes;
  await Promise.race([g.story.interact('mak'), settle()]);
  assert.equal(g.tape.boxes, frozen, 'B: the interact button does nothing during a conversation');
  g = await g.reload();
  assert.equal(g.step, 'pep', 'B: the conversation plays again and the win is applied once');
  assert.equal(xpCount(LABELS.xp.ladder), 3, 'B: three ladder wins, three bonuses, no more');
  check(g, 'B school won after crash');
  await hearTheNews(g, 'B pep');

  await act('raju', 'pep talk');
  assert.equal(g.step, 'final');
  assert.ok(g.entity('raju')!.z < -30, 'B: Uncle Raju closed the stall to watch');
  assert.ok(g.entity('rahim')!.z < -30, 'B: the scout is at the cage');
  await hearTheNews(g, 'B final');

  /* -- the final: not yet, a hammering, a walk-out, another hammering, and the third -- */
  g.picks = [LABELS.choice.notYet];
  await act('faris', 'final not yet');
  assert.ok(!g.tape.fixtures.includes(FINAL_FIXTURE));
  g.nextMatch = { won: false, gf: 1, ga: 5 };
  await act('faris', 'final lost 1');
  assert.equal(g.step, 'final');
  assert.equal(g.flag('finalLosses'), 1);
  assert.ok(g.tape.lines.includes('Uncle Raju: The cage is still there. So are you. Go again.'));
  g.nextMatch = { won: false, gf: 0, ga: 2, forfeited: true };
  await act('faris', 'final forfeited');
  assert.equal(g.flag('finalLosses'), 1, 'B: a forfeit earns nothing');
  g.nextMatch = { won: false, gf: 2, ga: 5 };
  await act('faris', 'final lost 2');
  assert.equal(g.step, 'final');
  assert.ok(g.tape.texts.includes('Again? You must like the view from the floor.'), 'B: a second loss has its own words');
  g.nextMatch = { won: false, gf: 0, ga: 5 };
  await act('faris', 'final lost 3');
  assert.equal(g.step, 'free', 'B: the third loss earns respect and ends the chapter');
  assert.equal(g.flag('ending'), 'respect');
  assert.ok(g.tape.texts.includes('You do not know how to stay down. I hate that, and I respect it.'));
  assert.equal(g.tape.texts.filter((t) => t === 'So it is true. The wall kid found a team.').length, 1, 'B: the long pitch for the final played once');
  assert.equal(g.flag('besiBeaten'), undefined);
  assert.ok(g.tape.lines.includes('Faris: Adik. Rematch whenever you want. I will still win.'));
  assert.deepEqual(g.tape.cards, ['Chapter 1', 'Chapter 1 complete']);
  assert.equal(xpCount(LABELS.xp.endingRespect), 1);
  await hearTheNews(g, 'B free');

  /* -- after the chapter: settle it properly -- */
  g.picks = [LABELS.choice.notNow];
  await act('faris', 'rematch refused');
  g.nextMatch = { won: false, gf: 4, ga: 5 };
  await act('faris', 'rematch lost');
  assert.equal(g.step, 'free');
  await act('faris', 'rematch won');
  assert.equal(g.flag('besiBeaten'), true);
  assert.ok(g.tape.lines.includes('Faris: ...Fine. One each. Do not tell Jet I am keeping count.'));
  await act('faris', 'rematch won again');
  assert.equal(xpCount(LABELS.xp.besi), 1, 'B: the first win over Geng Besi pays once');
  assert.deepEqual(g.tape.cards, ['Chapter 1', 'Chapter 1 complete'], 'B: the ending never plays twice');

  /* -- the other two recruits are still there -- */
  await act('adi', 'adi late');
  g.picks = [LABELS.choice.notNow];
  await act('meiling', 'mei ling refused');
  g.nextMinigame = [{ score: 6 }];
  await act('meiling', 'mei ling failed');
  assert.ok(g.tape.texts.includes("6. You're kicking it. Don't kick it."));
  await act('meiling', 'mei ling passed');
  assert.deepEqual(g.state.recruits, ['tembok', 'kavi', 'adi', 'meiling']);
  assert.equal(g.tape.toasts.filter((t) => t === LABELS.toast.teamReady).length, 1, 'B: the team toast shows once');
  for (const id of RECRUIT_IDS) assert.equal(xpCount(`Recruited ${RECRUITS[id].name}`), 1, `B: ${id} paid once`);
  await hearTheNews(g, 'B full squad');

  /* -- free practice in the park -- */
  g.picks = ['Free juggling'];
  await act('ijat', 'free juggling');
  g.picks = ['Target practice'];
  g.nextMinigame = [{ score: 0, quit: true }];
  await act('joe', 'target practice, walked out');
  g.picks = [LABELS.choice.notNow];
  await act('joe', 'joe not now');
  assert.equal(g.flag('pending'), undefined, 'B: free play leaves nothing pending');

  /* -- pickup games until level 6, then every skill -- */
  let games = 0;
  while (g.state.level < 6) {
    assert.ok(games++ < 40, 'B: levelling by pickup games');
    if (games % 3 === 0) g.nextMatch = { won: false, gf: 3, ga: 5 };
    await g.act('zul');
  }
  check(g, 'B levelled');
  g.picks = ['Learn the Nutmeg', LABELS.choice.notNow];
  await act('ijat', 'nutmeg not now');
  g.picks = ['Learn the Nutmeg'];
  g.nextMinigame = [{ score: 7 }];
  await act('ijat', 'nutmeg failed');
  assert.ok(!g.state.unlockedSkills.includes('nutmeg'));
  g.picks = ['Learn the Nutmeg'];
  await act('ijat', 'nutmeg passed');
  assert.ok(g.state.unlockedSkills.includes('nutmeg'));
  assert.equal(g.marker('ijat'), 'skill', 'B: Ijat has a second skill to teach');
  g.picks = ['Learn the Rainbow Flick', LABELS.choice.notNow];
  await act('ijat', 'rainbow not now');
  g.picks = ['Learn the Rainbow Flick'];
  g.nextMinigame = [{ score: 14 }];
  await act('ijat', 'rainbow failed');
  assert.ok(g.tape.texts.includes('14. Not bad for an old person. 20, then we talk.'));
  assert.equal(g.marker('ijat'), 'skill');
  g.picks = ['Learn the Rainbow Flick'];
  await act('ijat', 'rainbow passed');
  assert.equal(g.marker('ijat'), 'minigame', 'B: Ijat is free practice once his skill is learned');
  g.picks = ['Free juggling'];
  await act('ijat', 'ijat afterwards');
  assert.ok(g.tape.texts.some((t) => t.startsWith('Your rainbow flick video')), 'B: Ijat greets a student');

  g.picks = ['Learn the Power Shot', LABELS.choice.notNow];
  await act('joe', 'power shot not now');
  g.picks = ['Learn the Power Shot'];
  g.nextMinigame = [{ score: 44 }];
  await act('joe', 'power shot failed');
  assert.ok(!g.state.unlockedSkills.includes('powershot'));
  g.picks = ['Learn the Power Shot'];
  g.nextMinigame = [{ score: 71, retry: true }, { score: 40 }];
  await act('joe', 'power shot passed then played on');
  assert.ok(g.state.unlockedSkills.includes('powershot'));
  g.picks = [LABELS.choice.notNow];
  await act('joe', 'joe afterwards');

  g.picks = [LABELS.choice.notNow];
  await act('yana', 'roulette not now');
  g.nextMatch = { won: false, gf: 2, ga: 3 };
  await act('yana', 'roulette duel lost');
  assert.ok(!g.state.unlockedSkills.includes('roulette'));
  assert.equal(g.marker('yana'), 'skill');
  await act('yana', 'roulette duel won');
  assert.ok(g.state.unlockedSkills.includes('roulette'));
  await act('yana', 'yana afterwards');
  assert.ok(g.tape.fixtures.filter((f) => f === 'duel_yana').length === 2, 'B: no third duel once learned');

  g.picks = ['Learn the Step-over', LABELS.choice.notNow];
  await act('raju', 'stepover not now');
  g.picks = ['Learn the Step-over'];
  g.nextMinigame = [{ score: 3 }];
  await act('raju', 'stepover failed');
  g.picks = ['Learn the Step-over', 'Count them, Uncle'];
  await act('raju', 'stepover');
  g.picks = [LABELS.choice.chat];
  await act('raju', 'raju on the stepover');
  assert.ok(g.tape.texts.some((t) => t.startsWith('Remember, the lie is in the shoulder')), 'B: Raju has a word about the move he taught');
  g.picks = ['Learn the Curve Shot', LABELS.choice.notNow];
  await act('raju', 'curve shot not now');
  g.picks = ['Learn the Curve Shot'];
  g.nextMinigame = [{ score: 80 }];
  await act('raju', 'curve shot failed');
  g.picks = ['Learn the Curve Shot'];
  await act('raju', 'curve shot');
  assert.deepEqual([...g.state.unlockedSkills].sort(), [...SKILL_IDS].sort(), 'B: every skill learned');
  assert.equal(g.marker('raju'), 'talk', 'B: Raju has one more thing to say');
  await act('raju', 'raju on the curve shot');
  assert.ok(g.tape.texts.some((t) => t.startsWith('When you bend one in')));
  await act('raju', 'raju with nothing left to teach');
  assert.equal(g.marker('raju'), null, 'B: and then he has said it all');
  for (const id of SKILL_IDS) {
    const c = SKILLS[id].challenge;
    if (c.type !== 'duel') {
      assert.ok(g.tape.minigames.includes(`${c.type}:skill:${id}:${c.goal}`), `B: ${id} used the challenge from the data file`);
    }
  }
  await hearTheNews(g, 'B the end');
  check(g, 'B end');

  console.log(`route B  ok  ${g.tape.fixtures.length} matches, ${g.tape.minigames.length} minigames, ${g.tape.boxes} boxes, level ${g.state.level}`);
  return g;
}

/* ------------------------------------------------------------------ */
/* Route C: a narrow loss in the final, then the late favour            */
/* ------------------------------------------------------------------ */

async function routeC(): Promise<Game> {
  const g = await Game.fresh('Siti');
  await followTheObjective(g, 'C', { won: false, gf: 4, ga: 5 }, true);
  assert.equal(g.flag('ending'), 'respect', 'C: a narrow loss earns respect the first time');
  assert.equal(g.flag('finalLosses'), 1);
  assert.ok(!g.state.completedFixtures.includes(FINAL_FIXTURE));
  assert.ok(g.tape.lines.includes('Faris: ...You made me work. Nobody makes me work in this cage.'));
  assert.ok(g.tape.lines.includes('Adi: We lost. So why is everyone clapping? ...Okay. I\'ll take it.'));

  // The favour after the chapter: Geng Besi no longer sneer.
  await g.act('tembok');
  await g.act('item_ball');
  assert.ok(g.tape.lines.some((l) => l.includes('We thought it was a cat')));
  await g.act('tembok');
  await g.act('kavi');
  assert.deepEqual(g.state.recruits, ['adi', 'meiling', 'tembok', 'kavi']);
  check(g, 'C full squad');

  // Friendlies against the ladder teams.
  for (const rung of LADDER) {
    const played = g.tape.fixtures.length;
    g.picks = [LABELS.choice.rematch];
    await g.act(rung.giver);
    g.picks = [LABELS.choice.rematch];
    g.nextMatch = { won: false, gf: 2, ga: 5 };
    await g.act(rung.giver);
    g.picks = [LABELS.choice.notNow];
    await g.act(rung.giver);
    assert.equal(g.tape.fixtures.length, played + 2);
    assert.equal(g.step, 'free');
  }
  check(g, 'C end');
  console.log(`route C  ok  ${g.tape.boxes} boxes, level ${g.state.level}`);
  return g;
}

/* ------------------------------------------------------------------ */
/* Route D: each recruit as the very first teammate                    */
/* ------------------------------------------------------------------ */

async function routeD(): Promise<Tape[]> {
  const tapes: Tape[] = [];
  for (const first of RECRUIT_IDS) {
    const g = await Game.fresh('Wei');
    await g.act('faris');
    await g.act('raju');
    assert.equal(g.step, 'recruit');
    await g.act(first);
    if (RECRUITS[first].challenge === 'favour') {
      await g.act('item_ball');
      await g.act(first);
    }
    assert.deepEqual(g.state.recruits, [first], `D: ${first} joins first`);
    assert.equal(g.step, 'recruit', 'D: one teammate is not a team');
    assert.equal(g.story.getObjective()!.title, 'Find a team (1/2)');
    assert.equal(g.marker('zul'), 'talk', 'D: no pickup games yet');
    check(g, `D ${first}`);
    await hearTheNews(g, `D ${first}`);
    tapes.push(g.tape);
  }
  console.log(`route D  ok  each of the ${RECRUIT_IDS.length} recruits as the first teammate`);
  return tapes;
}

/* ------------------------------------------------------------------ */
/* Route E: Zul's three games                                          */
/* ------------------------------------------------------------------ */

async function routeE(): Promise<Game> {
  let g = await Game.fresh('Farid');
  for (const id of ['faris', 'raju', 'adi', 'meiling']) await g.act(id);
  assert.equal(g.step, 'team');

  const menu = [...PICKUP_FIXTURES.map((id) => FIXTURES[id].title), LABELS.choice.notNow];
  const shown = `    [ >${menu[0]}< | ${menu.slice(1).join(' | ')} ]`;
  const played = (): number => g.tape.fixtures.length;
  /** Talk to Zul and answer with `picks`; returns what was said, without the choices and the score. */
  const talk = async (...picks: string[]): Promise<string[]> => {
    const from = g.tape.texts.length;
    g.picks = [...picks];
    await g.act('zul');
    assert.equal(g.picks.length, 0, 'E: every answer was asked for');
    check(g, `E ${picks.join(', ')}`);
    return g.tape.texts.slice(from);
  };

  /* The menu: the ordinary game first and "not now" last. One box, and the game starts. */
  let before = played();
  let said = await talk(menu[0]);
  assert.ok(g.tape.lines.includes(shown), `E: the menu is ${menu.join(' | ')}`);
  assert.equal(said[0], PICKUP.offer[0][1], 'E: the first time Zul introduces himself');
  assert.equal(said.length, 1 + 1, 'E: the ordinary game needs no explanation (one box, one follow-up)');
  assert.deepEqual(g.tape.fixtures.slice(before), ['pickup']);
  before = played();
  said = await talk(LABELS.choice.notNow);
  assert.equal(said.length, 2, 'E: "not now" gets one box back');
  assert.equal(played(), before, 'E: "not now" starts nothing');

  for (const id of PICKUP_FIXTURES.slice(1)) {
    const title = FIXTURES[id].title;
    const text = PICKUP_GAMES[id];
    const explain = text.explain!.map(([, line]) => line);

    /* The rules come first, once, with a way out. A reload does not bring them back. */
    before = played();
    said = await talk(title, LABELS.choice.notNow);
    assert.deepEqual(said.slice(1, 1 + explain.length), explain, `E: ${id} is explained the first time`);
    assert.equal(played(), before, `E: ${id} can be refused after the explanation`);
    g = await g.reload();
    said = await talk(title);
    assert.ok(!said.includes(explain[0]), `E: ${id} is explained once`);
    assert.equal(said.length, 1 + 1, `E: ${id} then starts from the menu (one box, one follow-up)`);
    assert.deepEqual(g.tape.fixtures.slice(before), [id]);

    /* Every follow-up, and nothing after walking out. */
    const ends = (pool: Script[]): string[] => pool.map(([[, line]]) => line.replace('{team}', g.state.teamName)).sort();
    const heard: Record<'win' | 'lose', string[]> = { win: [], lose: [] };
    for (const outcome of ['win', 'lose'] as const) {
      for (let i = 0; i < text[outcome].length; i++) {
        g.nextMatch = outcome === 'win' ? { won: true, gf: 3, ga: 1 } : { won: false, gf: 1, ga: 3 };
        heard[outcome].push((await talk(title)).pop()!);
      }
      assert.deepEqual(heard[outcome].sort(), ends(text[outcome]), `E: ${id} has its own words after a ${outcome}`);
    }
    g.nextMatch = { won: false, gf: 1, ga: 2, forfeited: true };
    assert.equal((await talk(title)).length, 1, `E: walking out of ${id} gets no comment`);
    assert.equal(g.flag('pending'), undefined, `E: ${id} leaves nothing pending`);
    assert.equal(g.step, 'team', `E: ${id} moves nothing`);
  }

  /* Said yes to the rules the first time: the game starts at once. */
  g.state.story.flags = {};
  g = await g.reload();
  before = played();
  await talk(FIXTURES.pickup_panna.title, PICKUP.go);
  assert.deepEqual(g.tape.fixtures.slice(before), ['pickup_panna'], 'E: the explanation leads into the game');

  console.log(`route E  ok  ${g.tape.fixtures.length} matches, ${PICKUP_FIXTURES.length} pickup games`);
  return g;
}

/* ------------------------------------------------------------------ */
/* Tips, in a finished save from before they existed                   */
/* ------------------------------------------------------------------ */

async function oldSave(): Promise<Game> {
  const fresh = await Game.fresh('Lama');
  const s = fresh.state;
  s.story.step = 'free';
  s.level = 12;
  s.recruits = [...RECRUIT_IDS];
  s.lineup = s.recruits.slice(0, 2);
  s.unlockedSkills = [...SKILL_IDS];
  s.completedFixtures = ['duel_adi', 'duel_yana', ...STORY_MATCH_ORDER, 'pickup'];
  s.stats.matches = 30;
  s.story.flags = { ending: 'win', besiBeaten: true, h_raju: 'free', h_raju_stepover: 'yes', h_raju_curveshot: 'yes', h_mak: 'free' };
  const g = await fresh.reload();
  check(g, 'old save');

  for (const id of ['raju', 'yana']) {
    for (const tip of TIPS[id]) {
      assert.equal(g.marker(id), 'talk', `old save: ${id} has something new to say`);
      const from = g.tape.texts.length;
      await g.act(id);
      assert.deepEqual(g.tape.texts.slice(from), tip.script.map(([, line]) => line), `old save: ${id} tells "${tip.key}" and nothing else`);
    }
    assert.equal(g.marker(id), null, `old save: ${id} has said it all`);
    // After that the usual line and the tips take turns, one per match played.
    const openers = new Set<string>();
    for (let i = 0; i <= TIPS[id].length; i++) {
      const from = g.tape.texts.length;
      await g.act(id);
      openers.add(g.tape.texts[from]);
      assert.equal(g.marker(id), null, `old save: ${id} repeats without a talk marker`);
      g.state.stats.matches++;
    }
    assert.equal(openers.size, TIPS[id].length + 1, `old save: ${id} repeats every tip`);
  }

  /* Ijat gives his before his menu, which then still works. */
  g.picks = ['Free juggling'];
  await g.act('ijat');
  assert.ok(g.tape.texts.includes(TIPS.ijat[0].script[0][1]));
  const from = g.tape.texts.length;
  g.picks = [LABELS.choice.notNow];
  await g.act('ijat');
  assert.equal(g.tape.texts.length - from, 1, 'old save: the tip is not repeated in the menu');

  g.picks = [FIXTURES.pickup_lastman.title, PICKUP.go];
  await g.act('zul');
  assert.deepEqual(g.tape.fixtures, ['pickup_lastman'], 'old save: the new games are open');
  assert.equal(g.step, 'free');
  await hearTheNews(g, 'old save');
  check(g, 'old save end');
  console.log('tips     ok  told once each, repeated on request, also in a finished save');
  return g;
}

/* ------------------------------------------------------------------ */
/* Saves this build does not recognise                                 */
/* ------------------------------------------------------------------ */

async function repairs(): Promise<void> {
  const cases: Array<[string, (s: GameState) => void, Step]> = [
    ['unknown step, nothing done', (s) => void (s.story.step = 'chapter_zero'), 'court'],
    ['unknown step, two recruits', (s) => void ((s.story.step = '??'), (s.recruits = ['adi', 'kavi'])), 'team'],
    ['unknown step, two matches won', (s) => void ((s.story.step = ''), (s.recruits = ['adi', 'kavi']), (s.completedFixtures = ['match_flats', 'match_otai'])), 'school'],
    ['recruiting with a full team', (s) => void ((s.story.step = 'recruit'), (s.recruits = ['meiling', 'tembok'])), 'team'],
    ['a stale pending flag', (s) => void ((s.story.step = 'otai'), (s.recruits = ['adi', 'kavi']), (s.story.flags.pending = 'fixture:gone:win')), 'otai'],
    ['a garbled pending flag', (s) => void ((s.story.step = 'otai'), (s.recruits = ['adi', 'kavi']), (s.story.flags.pending = 'mg:x')), 'otai'],
  ];
  for (const [name, damage, want] of cases) {
    const fresh = await Game.fresh('Test');
    damage(fresh.state);
    const g = await fresh.reload();
    assert.equal(g.step, want, `repair: ${name}`);
    assert.equal(g.flag('pending'), undefined, `repair: ${name} leaves nothing pending`);
    check(g, `repair: ${name}`);
  }
  console.log(`repairs  ok  ${cases.length} damaged saves`);
}

/* ------------------------------------------------------------------ */

/** Which lines of the text files were never shown in any route. */
function coverage(tapes: Tape[]): { total: number; unseen: string[] } {
  const shown = new Set(tapes.flatMap((t) => t.texts));
  const escape = (s: string): string => s.replace(/[.*+?^$()|[\]\\]/g, '\\$&');
  const seen = (template: string): boolean => {
    if (!template.includes('{')) return shown.has(template);
    const re = new RegExp(`^${escape(template).replace(/\{\w+\}/g, '.+')}$`);
    for (const text of shown) if (re.test(text)) return true;
    return false;
  };
  const unseen: string[] = [];
  let total = 0;
  for (const [path, script] of allScripts()) {
    script.forEach(([who, text], i) => {
      if (who === '@mate') return;
      total++;
      if (!seen(text)) unseen.push(`${path}[${i}]`);
    });
  }
  return { total, unseen };
}

async function main(): Promise<void> {
  const lint = lintAllText();
  console.log(`lint     ok  ${lint.scripts} scripts, ${lint.boxes} boxes, all within ${MAX_CHARS} chars and two sentences`);

  const a = await routeA();
  const b = await routeB();
  const c = await routeC();
  const d = await routeD();
  const e = await routeE();
  const old = await oldSave();
  await repairs();

  const cover = coverage([a.tape, b.tape, c.tape, ...d, e.tape, old.tape]);
  console.log(`coverage     ${cover.total - cover.unseen.length}/${cover.total} lines of dialogue were spoken in at least one route`);
  if (cover.unseen.length > 0) console.log(`  never spoken: ${cover.unseen.join(', ')}`);
  assert.deepEqual(cover.unseen, [], 'every line that was written can be reached in play');

  assert.deepEqual(logged, [], 'nothing was logged as an error');
  console.log(`checks       ${checks} times: an objective, a way forward, a clean entity list`);
  if (PRINT) {
    for (const [name, g] of [['A', a], ['B', b], ['C', c], ['E', e], ['old save', old]] as const) {
      console.log(`\n================ route ${name} ================`);
      console.log(g.tape.lines.join('\n'));
    }
  }
  console.log('\nALL GOOD: chapter 1 plays from the front door to the ending on every route.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
