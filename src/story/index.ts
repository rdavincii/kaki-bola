/**
 * KAKI BOLA — Narrative department. Chapter 1: "No Team, No Game".
 *
 * A nobody is laughed off the kampung court, finds a mentor, earns a team, climbs a
 * ladder of three street matches and faces the rival crew in their own cage.
 *
 *   index.ts         wiring: events in, StoryApi out
 *   state.ts         the steps of the main line and the flags kept in the save
 *   quests.ts        tuning: match order, challenge goals, XP
 *   entities.ts      who stands where, with which marker
 *   objective.ts     the next main-line step and where it is
 *   interactions.ts  what each character does when talked to
 *   followups.ts     what happens after a match or a challenge
 *   director.ts      the verbs the quest code is written in
 *   smalltalk.ts     flavour lines that follow the story, and each character's tips
 *   cast.ts          speakers, extra characters, {token} filling
 *   text/            every word of dialogue and every label (data only)
 */
import type { GameContext, GameState, Objective, StoryApi, WorldEntity } from '../core/contracts';
import { createDirector } from './director';
import { buildEntities } from './entities';
import { playFollowUp, recordMatch, recordMinigame } from './followups';
import { interactWith } from './interactions';
import { buildObjective } from './objective';
import { FLAG, flagStr, readStep } from './state';
import { MAIN } from './text/main';
import { LABELS } from './text/ui';

/**
 * The entity list and the objective, rebuilt only when the story has moved. The HUD may
 * ask for the objective every frame, and that must not allocate.
 */
function createView(state: GameState): {
  invalidate(): void;
  entities(): WorldEntity[];
  objective(): Objective;
} {
  let stale = true;
  let story: object | null = null;
  let step = '';
  let recruits = -1;
  let skills = -1;
  let entities: WorldEntity[] = [];
  let objective: Objective | null = null;

  /** Cheap checks for changes nobody announced (a new career, a repaired step, a cheat). */
  function refresh(): void {
    const now = readStep(state);
    if (
      !stale &&
      story === state.story &&
      step === now &&
      recruits === state.recruits.length &&
      skills === state.unlockedSkills.length
    ) {
      return;
    }
    stale = false;
    story = state.story;
    step = now;
    recruits = state.recruits.length;
    skills = state.unlockedSkills.length;
    entities = buildEntities(state);
    objective = buildObjective(state);
  }

  return {
    invalidate() {
      stale = true;
    },
    entities() {
      refresh();
      return entities;
    },
    objective() {
      refresh();
      return objective as Objective;
    },
  };
}

export function createStory(ctx: GameContext): StoryApi {
  const view = createView(ctx.state);
  const d = createDirector(ctx, view.invalidate);

  /** A conversation is running: ignore the interact button, queue town entries. */
  let busy = false;
  let roamQueued = false;

  async function exclusive(job: () => Promise<void>): Promise<void> {
    busy = true;
    try {
      await job();
    } catch (err) {
      console.error('[story]', err);
    } finally {
      d.flush();
      busy = false;
      if (roamQueued) {
        roamQueued = false;
        if (ctx.sceneId === 'roam') void onRoamEntered();
      }
    }
  }

  /** The chapter card and Mak's send-off. Plays again if the game was closed during it. */
  async function intro(): Promise<void> {
    await d.card(LABELS.card.chapter);
    await d.say(MAIN.intro);
    d.setStep('court');
  }

  /** Automatic scenes: the intro, and the conversation after a match or a challenge. */
  async function onRoamEntered(): Promise<void> {
    if (busy) {
      roamQueued = true;
      return;
    }
    await exclusive(async () => {
      if (!ctx.state.profile) return;
      if (d.step() === 'intro') await intro();
      else await playFollowUp(d);
    });
  }

  ctx.events.on('scene:entered', ({ id }) => {
    if (id === 'roam') void onRoamEntered();
  });
  ctx.events.on('match:ended', (result) => recordMatch(d, result));
  ctx.events.on('minigame:ended', (result) => recordMinigame(d, result));
  // Markers depend on the roster and the skills, whoever changed them.
  ctx.events.on('recruit:joined', () => {
    view.invalidate();
    d.changed();
  });
  ctx.events.on('skill:unlocked', () => {
    view.invalidate();
    d.changed();
  });

  return {
    /** Treat the list as read-only: the same array is returned until the story moves. */
    getEntities: () => view.entities(),

    getObjective: () => view.objective(),

    async interact(entityId: string): Promise<void> {
      if (busy || !ctx.state.profile) return;
      // The town may have changed since the button was drawn.
      if (!view.entities().some((e) => e.id === entityId)) return;
      // A result is still waiting for its conversation (the town is fading in): play that
      // first. Starting another match here would overwrite the result that is waiting.
      if (flagStr(ctx.state, FLAG.pending)) {
        await exclusive(() => playFollowUp(d));
        return;
      }
      await exclusive(() => interactWith(d, entityId));
    },
  };
}
