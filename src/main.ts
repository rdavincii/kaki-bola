/**
 * KAKI BOLA — boot and game flow. Owned by the Technical Director.
 *
 * Builds the GameContext, asks every department for its module, runs the frame loop
 * and owns the flows that cross departments: scene changes, starting a fixture,
 * finishing a match or a minigame.
 */
import type {
  GameContext,
  GameScene,
  HudMode,
  MatchResult,
  MatchSetup,
  MinigameParams,
  MinigameResult,
  PlayerProfile,
  SceneId,
  ShowcaseScene,
  TeamMember,
} from './core/contracts';
import { profileToLook } from './core/contracts';
import { createEngine } from './core/engine';
import { createEvents } from './core/events';
import { createInput } from './core/input';
import { defaultState, loadState, resetState, saveState } from './core/state';
import { HAIR_COLORS, KIT_COLORS, SKIN_TONES } from './data/cast';
import { FIXTURES } from './data/fixtures';

import { createArt, createShowcaseScene, loadArt } from './art';
import { createAudio } from './audio';
import { createMatchScene } from './match';
import { createJuggleScene, createTargetsScene } from './minigames';
import { createStory } from './story';
import { createProgression } from './systems';
import { createUi } from './ui';
import { createRoamScene } from './world';

const HUD_FOR: Record<SceneId, HudMode> = {
  showcase: 'none',
  roam: 'roam',
  match: 'match',
  juggle: 'minigame',
  targets: 'minigame',
};

const DEFAULT_PROFILE: PlayerProfile = {
  name: '',
  skinTone: SKIN_TONES[1],
  hairStyle: 'short',
  hairColor: HAIR_COLORS[0],
  kitColor: KIT_COLORS[0],
  position: 'striker',
};

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

async function boot(): Promise<void> {
  const artReady = loadArt();
  const canvas = document.getElementById('game') as HTMLCanvasElement;

  const loaded = loadState();
  const state = loaded ?? defaultState();
  const hasSave = loaded !== null;

  const events = createEvents();
  const input = createInput();
  const engine = createEngine(canvas, state.settings.quality);

  const scenes = {} as Record<SceneId, GameScene<any>>;
  let current: GameScene<any> | null = null;
  let currentId: SceneId | null = null;
  let transition: Promise<void> = Promise.resolve();
  let lastMinigame: MinigameParams | null = null;

  /* ---------------- scene changes ---------------- */

  function go(id: SceneId, params?: unknown): Promise<void> {
    // Chain transitions so two requests can never overlap.
    transition = transition.then(() => doGo(id, params)).catch((err) => {
      console.error(`[main] could not enter scene "${id}"`, err);
    });
    return transition;
  }

  async function doGo(id: SceneId, params: unknown): Promise<void> {
    await ctx.ui.fade(true);
    if (current) {
      const leaving = current;
      current = null;
      currentId = null;
      engine.setActive(null, null);
      leaving.exit();
    }
    ctx.ui.setPrompt(null);
    ctx.ui.showHud('none');

    const next = scenes[id];
    await next.enter(params);
    current = next;
    currentId = id;
    engine.setActive(next.scene, next.camera);
    ctx.ui.showHud(HUD_FOR[id]);
    ctx.audio.setAmbience(id === 'roam' ? 'town' : id === 'showcase' ? 'menu' : 'match');
    await ctx.ui.fade(false);
    events.emit('scene:entered', { id });
  }

  /* ---------------- cross-department flows ---------------- */

  function scaleForPickup(member: TeamMember, level: number): TeamMember {
    const bump = (level - 1) * 2;
    const attributes = { ...member.attributes };
    for (const key of Object.keys(attributes) as (keyof typeof attributes)[]) {
      attributes[key] = clamp(attributes[key] + bump, 1, 99);
    }
    return { ...member, attributes };
  }

  /** Losses in a row per fixture since the game was opened. An eased opponent eases off further. */
  const lossesInARow = new Map<string, number>();
  const EASE_PER_LOSS = 0.15;

  async function startFixture(fixtureId: string): Promise<boolean> {
    const fixture = FIXTURES[fixtureId];
    if (!fixture) {
      console.error(`[main] unknown fixture "${fixtureId}"`);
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
      lineup: state.lineup.slice(0, needed),
      needed,
      controlMode: state.settings.controlMode,
      teamName: state.teamName,
    });
    if (!choice) return false;

    if (needed > 0) ctx.progression.setLineup(choice.lineup);
    state.settings.controlMode = choice.controlMode;

    let awayMembers = fixture.opponent.members.slice(0, fixture.teamSize);
    let difficulty = fixture.difficulty;
    if (fixture.kind === 'pickup') {
      awayMembers = awayMembers.map((m) => scaleForPickup(m, state.level));
      difficulty = clamp(fixture.difficulty + (state.level - 1) * 0.05, 0, 0.85);
    }

    const setup: MatchSetup = {
      fixtureId: fixture.id,
      title: fixture.title,
      kind: fixture.kind,
      venue: fixture.venue,
      sky: fixture.sky,
      teamSize: fixture.teamSize,
      home: {
        name: fixture.teamSize === 1 ? (state.profile?.name ?? 'You') : state.teamName,
        color: state.profile?.kitColor ?? KIT_COLORS[0],
        members: ctx.progression.buildTeam(fixture.teamSize),
      },
      away: { ...fixture.opponent, members: awayMembers },
      rules: fixture.rules ?? 'goals',
      difficulty,
      ease: fixture.ease === undefined ? 0 : clamp(fixture.ease + EASE_PER_LOSS * (lossesInARow.get(fixture.id) ?? 0), 0, 1),
      targetGoals: fixture.targetGoals,
      timeLimit: fixture.timeLimit,
      controlMode: choice.controlMode,
    };
    save();
    await go('match', setup);
    return true;
  }

  async function finishMatch(result: MatchResult): Promise<void> {
    if (result.won) lossesInARow.delete(result.fixtureId);
    else if (!result.forfeited) lossesInARow.set(result.fixtureId, (lossesInARow.get(result.fixtureId) ?? 0) + 1);
    state.stats.matches += 1;
    if (result.won) state.stats.wins += 1;
    state.stats.goals += result.playerGoals;
    state.stats.assists += result.playerAssists;
    if (result.won && !state.completedFixtures.includes(result.fixtureId)) {
      state.completedFixtures.push(result.fixtureId);
    }
    const award = ctx.progression.awardMatch(result);
    // Tell the story and save before the result screen: the award is already saved, and
    // an app closed on that screen must not keep the XP while the story forgets the match.
    events.emit('match:ended', result);
    save();
    await ctx.ui.matchResult(result, award);
    await go('roam', { spawn: 'saved' });
  }

  async function startMinigame(params: MinigameParams): Promise<void> {
    lastMinigame = params;
    save();
    await go(params.kind, params);
  }

  async function finishMinigame(result: MinigameResult): Promise<void> {
    const records = state.records;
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
    // Same order as a match: the story hears the result before the screen can be closed on.
    events.emit('minigame:ended', final);
    save();
    const choice = await ctx.ui.minigameResult(final, award);
    if (choice === 'retry' && lastMinigame) await go(lastMinigame.kind, lastMinigame);
    else await go('roam', { spawn: 'saved' });
  }

  function save(): void {
    saveState(state);
  }

  /* ---------------- context and departments ---------------- */

  const ctx = {
    engine,
    input,
    events,
    state,
    get sceneId() {
      return currentId;
    },
    save,
    go,
    startFixture,
    startMinigame,
    finishMatch,
    finishMinigame,
  } as unknown as GameContext;
  const wire = ctx as unknown as Record<string, unknown>;

  await artReady;

  // Order matters only for construction; departments must not call each other until the game runs.
  wire.audio = createAudio(ctx);
  wire.art = createArt(ctx);
  wire.progression = createProgression(ctx);
  wire.ui = createUi(ctx);
  wire.story = createStory(ctx);

  const showcase: ShowcaseScene = createShowcaseScene(ctx);
  scenes.showcase = showcase;
  scenes.roam = createRoamScene(ctx);
  scenes.match = createMatchScene(ctx);
  scenes.juggle = createJuggleScene(ctx);
  scenes.targets = createTargetsScene(ctx);

  events.on('settings:changed', () => {
    engine.setQuality(state.settings.quality);
    save();
  });
  events.on('state:changed', save);
  events.on('story:changed', save);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) save();
  });
  window.addEventListener('pagehide', save);
  window.addEventListener('pointerdown', () => ctx.audio.unlock(), { capture: true });
  window.addEventListener('keydown', () => ctx.audio.unlock(), { capture: true });

  /* ---------------- frame loop ---------------- */

  engine.start((dt) => {
    input.beginFrame(dt);
    if (current) current.update(dt);
    ctx.ui.update(dt);
  });

  if (import.meta.env.DEV) {
    // Debug handle for playtesting from the console.
    (window as unknown as Record<string, unknown>).__kb = { ctx, go, scenes, FIXTURES };
  }

  /* ---------------- title, creator, into the town ---------------- */

  const startLook = profileToLook(state.profile ?? DEFAULT_PROFILE);
  await go('showcase', { look: startLook });

  const choice = await ctx.ui.titleScreen(hasSave);
  if (choice === 'new') {
    resetState(state);
    const profile = await ctx.ui.characterCreator({ ...DEFAULT_PROFILE }, (p) =>
      showcase.setLook(profileToLook(p)),
    );
    ctx.progression.startCareer(profile);
    save();
    await go('roam', { spawn: 'home_door' });
  } else {
    await go('roam', { spawn: 'saved' });
  }
}

boot().catch((err) => {
  console.error('[main] boot failed', err);
  const ui = document.getElementById('ui');
  if (ui) {
    const box = document.createElement('pre');
    box.style.cssText =
      'position:absolute;inset:0;margin:0;padding:24px;color:#fff4dc;background:#1b1a2e;font:14px/1.5 monospace;white-space:pre-wrap;overflow:auto';
    box.textContent = `Kaki Bola could not start.\n\n${err instanceof Error ? (err.stack ?? err.message) : String(err)}`;
    ui.appendChild(box);
  }
});
