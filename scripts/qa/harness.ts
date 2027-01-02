/**
 * QA harness (throwaway). Real createProgression + real createStory + real event bus +
 * real core/state, wired exactly like src/main.ts (the flows below are copied from it).
 * UI, scenes, art and audio are faked: a match or a minigame is a planned result handed
 * back through ctx.finishMatch / ctx.finishMinigame.
 */
import type {
  DialogueLine,
  GameContext,
  GameState,
  MatchResult,
  MatchSetup,
  MinigameParams,
  MinigameResult,
  PreMatchChoice,
  PreMatchInfo,
  ProgressionApi,
  SceneId,
  StoryApi,
  TeamMember,
  XpAward,
} from '../../src/core/contracts';
import { createEvents } from '../../src/core/events';
import { KIT_COLORS } from '../../src/data/cast';
import { FIXTURES } from '../../src/data/fixtures';

/* localStorage shim, installed before core/state is used. */
const store = new Map<string, string>();
(globalThis as unknown as Record<string, unknown>).localStorage = {
  getItem: (k: string) => (store.has(k) ? (store.get(k) as string) : null),
  setItem: (k: string, v: string) => void store.set(k, String(v)),
  removeItem: (k: string) => void store.delete(k),
};
export const rawSave = (): string | null => store.get('kakibola.save.v1') ?? null;
export const wipeSave = (): void => void store.clear();

import { defaultState, loadState, resetState, saveState } from '../../src/core/state';
import { createStory } from '../../src/story';
import { createProgression } from '../../src/systems';

export { defaultState, loadState, resetState, saveState };

export interface MatchPlan {
  won: boolean;
  gf: number;
  ga: number;
  forfeited?: boolean;
  playerGoals?: number;
  playerAssists?: number;
}
export interface MiniPlan {
  score: number;
  quit?: boolean;
  retry?: boolean;
}

export const settle = async (): Promise<void> => {
  for (let i = 0; i < 12; i++) await new Promise<void>((resolve) => setImmediate(resolve));
};

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

let current: Game | null = null;
const realError = console.error;
console.error = (...args: unknown[]): void => {
  current?.errors.push(args.map((a) => (a instanceof Error ? (a.stack ?? a.message) : String(a))).join(' '));
  realError(...args);
};

export class Game {
  readonly events = createEvents();
  readonly ctx: GameContext;
  readonly progression: ProgressionApi;
  readonly story: StoryApi;
  sceneId: SceneId | null = null;

  /** Scripted answers. */
  picks: Array<string | number> = [];
  nextMatch: MatchPlan | null = null;
  nextMini: MiniPlan[] | null = null;
  /** preMatch: 'play' (default) or 'back'. */
  preMatchAnswer: 'play' | 'back' = 'play';
  /** Stop finishMatch/finishMinigame while the result screen is up (app killed there). */
  dieOnResultScreen = false;
  /** Dialogue never closes (app killed mid conversation). */
  hang = false;
  /** Runs once, on the next roam entry, between "scene is live" and 'scene:entered' (the fade-in). */
  duringFadeIn: (() => void) | null = null;

  /** Records. */
  log: string[] = [];
  toasts: string[] = [];
  said: string[] = [];
  errors: string[] = [];
  setups: MatchSetup[] = [];
  miniParams: MinigameParams[] = [];
  awards: XpAward[] = [];
  emitted: Record<string, number> = {};
  lastChoices: string[] | null = null;
  preMatchInfos: PreMatchInfo[] = [];

  private jobs: Array<() => Promise<void>> = [];
  private transition: Promise<void> = Promise.resolve();
  private lastMinigame: MinigameParams | null = null;

  constructor(readonly state: GameState) {
    const game = this;
    const events = this.events;
    const state_ = state;

    for (const type of [
      'scene:entered',
      'match:ended',
      'match:forfeit',
      'minigame:ended',
      'minigame:quit',
      'collectible:found',
      'xp:gained',
      'level:up',
      'skill:unlocked',
      'recruit:joined',
      'story:changed',
      'state:changed',
      'settings:changed',
    ] as const) {
      events.on(type, () => {
        game.emitted[type] = (game.emitted[type] ?? 0) + 1;
      });
    }
    events.on('xp:gained', ({ amount, reason }) => game.log.push(`xp +${amount} (${reason}) -> L${state_.level} ${state_.xp}xp`));
    events.on('level:up', ({ level }) => game.log.push(`LEVEL ${level}`));

    const ui = {
      update: () => undefined,
      isBlocking: () => false,
      dialogue: (lines: DialogueLine[], choices?: string[]): Promise<number> => {
        if (game.hang) return new Promise<number>(() => undefined);
        for (const l of lines) {
          game.said.push(`${l.speaker}: ${l.text}`);
          if (/[{}]|undefined|NaN|\[object/.test(l.text)) game.errors.push(`bad text: ${l.text}`);
        }
        if (!choices) return Promise.resolve(-1);
        game.lastChoices = choices;
        const want = game.picks.length > 0 ? (game.picks.shift() as string | number) : 0;
        let pick = typeof want === 'number' ? want : choices.indexOf(want);
        if (pick < 0 || pick >= choices.length) {
          game.errors.push(`no choice "${want}" in [${choices.join(' | ')}]`);
          pick = choices.length - 1;
        }
        game.said.push(`   [${choices.map((c, i) => (i === pick ? `>${c}<` : c)).join(' | ')}]`);
        return Promise.resolve(pick);
      },
      /* Mirrors src/ui/screens/prematch.ts: saved starters, drop the gone, fill the gaps. */
      preMatch: (info: PreMatchInfo): Promise<PreMatchChoice | null> => {
        game.preMatchInfos.push(info);
        if (game.preMatchAnswer === 'back') return Promise.resolve(null);
        const ids = info.squad.map((m) => m.id);
        const lineup: string[] = [];
        for (const id of info.lineup) if (lineup.length < info.needed && ids.includes(id) && !lineup.includes(id)) lineup.push(id);
        for (const id of ids) if (lineup.length < info.needed && !lineup.includes(id)) lineup.push(id);
        if (lineup.length !== info.needed) {
          game.errors.push(`preMatch for ${info.fixture.id} cannot be played: ${lineup.length}/${info.needed}`);
          return Promise.resolve(null);
        }
        return Promise.resolve({ lineup, controlMode: info.controlMode });
      },
      matchResult: (): Promise<void> => (game.dieOnResultScreen ? new Promise<void>(() => undefined) : Promise.resolve()),
      minigameResult: (): Promise<'retry' | 'done'> => {
        if (game.dieOnResultScreen) return new Promise<'retry' | 'done'>(() => undefined);
        return Promise.resolve(game.retryNext ? 'retry' : 'done');
      },
      card: (title: string): Promise<void> => {
        if (game.hang) return new Promise<void>(() => undefined);
        game.said.push(`### ${title}`);
        return Promise.resolve();
      },
      titleScreen: () => Promise.resolve('new' as const),
      characterCreator: () => Promise.reject(new Error('not faked')),
      showHud: () => undefined,
      configureButtons: () => undefined,
      setPrompt: () => undefined,
      setMatchHud: () => undefined,
      styleCall: () => undefined,
      setMinigameHud: () => undefined,
      toast: (text: string) => void game.toasts.push(text),
      banner: () => Promise.resolve(),
      fade: () => Promise.resolve(),
      openMenu: () => undefined,
    };

    /* ---------------- copied from src/main.ts ---------------- */

    const go = (id: SceneId, params?: unknown): Promise<void> => {
      game.transition = game.transition
        .then(() => doGo(id, params))
        .catch((err) => {
          game.errors.push(`could not enter scene ${id}: ${String(err)}`);
        });
      return game.transition;
    };

    const doGo = async (id: SceneId, params: unknown): Promise<void> => {
      game.sceneId = null;
      await Promise.resolve();
      // scene.enter(params): a fake scene that reports a planned result later.
      if (id === 'match') game.enterMatch(params as MatchSetup);
      else if (id === 'juggle' || id === 'targets') game.enterMini(params as MinigameParams);
      game.sceneId = id;
      // main.ts: `await ctx.ui.fade(false)` sits here. The new scene already updates and takes
      // input during that fade (the fade layer has pointer-events: none, isBlocking() is false).
      if (id === 'roam' && game.duringFadeIn) {
        const f = game.duringFadeIn;
        game.duringFadeIn = null;
        f();
      }
      events.emit('scene:entered', { id });
    };

    const scaleForPickup = (member: TeamMember, level: number): TeamMember => {
      const bump = (level - 1) * 2;
      const attributes = { ...member.attributes };
      for (const key of Object.keys(attributes) as (keyof typeof attributes)[]) {
        attributes[key] = clamp(attributes[key] + bump, 1, 99);
      }
      return { ...member, attributes };
    };

    const save = (): void => saveState(state_);

    const startFixture = async (fixtureId: string): Promise<boolean> => {
      const fixture = FIXTURES[fixtureId];
      if (!fixture) {
        game.errors.push(`unknown fixture "${fixtureId}"`);
        return false;
      }
      const needed = fixture.teamSize - 1;
      const squad = ctx.progression.squad();
      if (squad.length < needed) {
        ctx.ui.toast(`You need ${needed} teammate${needed === 1 ? '' : 's'} for this match.`, 'bad');
        return false;
      }
      const choice = await ctx.ui.preMatch({
        fixture,
        player: ctx.progression.playerMember(),
        squad,
        lineup: state_.lineup.slice(0, needed),
        needed,
        controlMode: state_.settings.controlMode,
        teamName: state_.teamName,
      });
      if (!choice) return false;

      if (needed > 0) ctx.progression.setLineup(choice.lineup);
      state_.settings.controlMode = choice.controlMode;

      let awayMembers = fixture.opponent.members.slice(0, fixture.teamSize);
      let difficulty = fixture.difficulty;
      if (fixture.kind === 'pickup') {
        awayMembers = awayMembers.map((m) => scaleForPickup(m, state_.level));
        difficulty = clamp(fixture.difficulty + (state_.level - 1) * 0.05, 0, 0.85);
      }
      const setup: MatchSetup = {
        fixtureId: fixture.id,
        title: fixture.title,
        kind: fixture.kind,
        venue: fixture.venue,
        sky: fixture.sky,
        teamSize: fixture.teamSize,
        home: {
          name: fixture.teamSize === 1 ? (state_.profile?.name ?? 'You') : state_.teamName,
          color: state_.profile?.kitColor ?? KIT_COLORS[0],
          members: ctx.progression.buildTeam(fixture.teamSize),
        },
        away: { ...fixture.opponent, members: awayMembers },
        rules: fixture.rules ?? 'goals',
        difficulty,
        targetGoals: fixture.targetGoals,
        timeLimit: fixture.timeLimit,
        controlMode: choice.controlMode,
      };
      save();
      await go('match', setup);
      return true;
    };

    const finishMatch = async (result: MatchResult): Promise<void> => {
      state_.stats.matches += 1;
      if (result.won) state_.stats.wins += 1;
      state_.stats.goals += result.playerGoals;
      state_.stats.assists += result.playerAssists;
      if (result.won && !state_.completedFixtures.includes(result.fixtureId)) {
        state_.completedFixtures.push(result.fixtureId);
      }
      const award = ctx.progression.awardMatch(result);
      game.awards.push(award);
      game.log.push(
        `match ${result.fixtureId} ${result.forfeited ? 'FORFEIT' : `${result.goalsFor}-${result.goalsAgainst}`} ` +
          `award ${award.total} [${award.lines.map((l) => `${l.label}:${l.xp}`).join(', ')}]`,
      );
      // Mirrors main.ts after the fix: the story hears the result before the result screen.
      events.emit('match:ended', result);
      save();
      await ctx.ui.matchResult(result, award);
      await go('roam', { spawn: 'saved' });
    };

    const startMinigame = async (params: MinigameParams): Promise<void> => {
      game.lastMinigame = params;
      save();
      await go(params.kind, params);
    };

    const finishMinigame = async (result: MinigameResult): Promise<void> => {
      const records = state_.records;
      let best = false;
      if (!result.quit) {
        if (result.kind === 'juggle' && result.score > records.bestJuggle) {
          records.bestJuggle = result.score;
          best = true;
        }
        if (result.kind === 'targets' && result.score > records.bestTargets) {
          records.bestTargets = result.score;
          best = true;
        }
      }
      const final: MinigameResult = { ...result, best };

      if (final.quit) {
        events.emit('minigame:ended', final);
        save();
        await go('roam', { spawn: 'saved' });
        return;
      }

      const award = ctx.progression.awardMinigame(final);
      game.awards.push(award);
      game.log.push(
        `minigame ${final.kind} ${final.score}/${final.goal ?? '-'} (${final.challengeId ?? 'free'}) ` +
          `award ${award.total} [${award.lines.map((l) => `${l.label}:${l.xp}`).join(', ')}]`,
      );
      events.emit('minigame:ended', final);
      save();
      const choice = await ctx.ui.minigameResult(final, award);
      if (choice === 'retry' && game.lastMinigame) await go(game.lastMinigame.kind, game.lastMinigame);
      else await go('roam', { spawn: 'saved' });
    };

    const ctx = {
      engine: {},
      input: {},
      events,
      state: state_,
      get sceneId() {
        return game.sceneId;
      },
      save,
      go,
      startFixture,
      startMinigame,
      finishMatch,
      finishMinigame,
    } as unknown as GameContext;
    const wire = ctx as unknown as Record<string, unknown>;
    wire.audio = { unlock: () => undefined, play: () => undefined, setAmbience: () => undefined };
    wire.art = {};
    wire.progression = createProgression(ctx);
    wire.ui = ui;
    wire.story = createStory(ctx);

    events.on('settings:changed', save);
    events.on('state:changed', save);
    events.on('story:changed', save);

    this.ctx = ctx;
    this.progression = ctx.progression;
    this.story = ctx.story;

    current = game;
  }

  private retryNext = false;

  private enterMatch(setup: MatchSetup): void {
    this.setups.push(setup);
    const fixture = FIXTURES[setup.fixtureId];
    const plan = this.nextMatch ?? { won: true, gf: fixture.targetGoals, ga: 2 };
    this.nextMatch = null;
    const duel = setup.teamSize === 1;
    this.jobs.push(() =>
      this.ctx.finishMatch({
        fixtureId: setup.fixtureId,
        kind: setup.kind,
        won: plan.forfeited ? false : plan.won,
        forfeited: plan.forfeited ?? false,
        goalsFor: plan.gf,
        goalsAgainst: plan.ga,
        playerGoals: plan.playerGoals ?? (duel ? plan.gf : Math.min(plan.gf, 2)),
        playerAssists: plan.playerAssists ?? (duel ? 0 : 1),
        duration: 170,
      }),
    );
  }

  private miniQueue: MiniPlan[] = [];

  private enterMini(params: MinigameParams): void {
    this.miniParams.push(params);
    if (this.miniQueue.length === 0) {
      const goal = params.goal ?? null;
      this.miniQueue = (this.nextMini ?? [{ score: (goal ?? 10) + 2 }]).slice();
      this.nextMini = null;
    }
    const a = this.miniQueue.shift() as MiniPlan;
    const goal = params.goal ?? null;
    const quit = a.quit ?? false;
    this.retryNext = !!a.retry && this.miniQueue.length > 0;
    if (!this.retryNext) this.miniQueue = [];
    /* Mirrors src/minigames/shared.ts reportResult. */
    this.jobs.push(() =>
      this.ctx.finishMinigame({
        kind: params.kind,
        score: a.score,
        goal,
        challengeId: params.challengeId ?? null,
        passed: quit ? false : goal === null ? true : a.score >= goal,
        quit,
        best: false,
      }),
    );
  }

  /* ---------------- driving ---------------- */

  /** Boot like main: a new career through startCareer, or Continue. */
  static async fresh(position: 'striker' | 'playmaker' | 'defender' = 'striker', name = 'Aiman'): Promise<Game> {
    wipeSave();
    const g = new Game(defaultState());
    resetState(g.state);
    g.progression.startCareer({ name, skinTone: 0xdba670, hairStyle: 'short', hairColor: 0x1c1c22, kitColor: 0xe23d28, position });
    saveState(g.state);
    await g.ctx.go('roam', { spawn: 'home_door' });
    await g.play();
    return g;
  }

  /** Page reload: real loadState from the shimmed localStorage, brand-new modules. */
  static async continueFromSave(): Promise<Game> {
    const loaded = loadState();
    if (!loaded) throw new Error('no usable save');
    const g = new Game(loaded);
    await g.ctx.go('roam', { spawn: 'saved' });
    await g.play();
    return g;
  }

  async act(id: string): Promise<void> {
    await this.story.interact(id);
    await this.play();
  }

  async play(): Promise<void> {
    await settle();
    let guard = 0;
    while (this.jobs.length > 0) {
      if (++guard > 50) throw new Error('jobs never drain');
      const job = this.jobs.shift() as () => Promise<void>;
      if (this.dieOnResultScreen) {
        void job();
        await settle();
        return;
      }
      await job();
      await settle();
    }
  }

  get step(): string {
    return this.state.story.step;
  }
  marker(id: string): string | null | undefined {
    return this.story.getEntities().find((e) => e.id === id)?.marker;
  }
  has(id: string): boolean {
    return this.story.getEntities().some((e) => e.id === id);
  }
  totalXp(): number {
    let t = this.state.xp;
    for (let l = 1; l < this.state.level; l++) t += this.progression.xpNeeded(l);
    return t;
  }
}

export function line(...parts: unknown[]): void {
  console.log(parts.join(' '));
}
