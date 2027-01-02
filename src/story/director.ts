/**
 * The director: the few verbs the quest code is written in. Shows conversations, moves
 * the story on, hands out rewards, and tells the rest of the game when something changed.
 */
import type { GameContext, GameState, MinigameParams, SkillId } from '../core/contracts';
import { RECRUITS } from '../data/cast';
import { fill, render, baseVars, type Vars } from './cast';
import { nextTip, recall, smallTalk } from './smalltalk';
import { FLAG, clearFlag, flagOn, flagStr, hasRecruit, readStep, setFlag, type Step } from './state';
import type { Script } from './text/types';
import { LABELS } from './text/ui';

export interface StoryCard {
  title: string;
  lines: string[];
  button: string;
}

export interface Director {
  readonly ctx: GameContext;
  readonly state: GameState;

  step(): Step;
  /** Move the main line. Call flush() when the whole change is made. */
  setStep(step: Step): void;
  setFlag(key: string, value: number | boolean | string): void;
  clearFlag(key: string): void;
  /** Emit 'story:changed' if anything changed since the last flush. */
  flush(): void;
  /** Emit 'story:changed' now. */
  changed(): void;

  /** Play a conversation. */
  say(script: Script, vars?: Vars): Promise<void>;
  /** Play a conversation that ends on a choice. The last choice is always the "not now". */
  ask(script: Script, choices: string[], vars?: Vars): Promise<number>;
  /**
   * Offer a match or a challenge. The full pitch plays the first time; after that
   * (a refusal, or a retry after losing) the short one does. `key` names the offer.
   */
  offer(key: string, full: Script, again: Script, choices: string[], vars?: Vars): Promise<number>;
  /**
   * Play `id`'s flavour line and remember that it has been heard. Someone with nothing new
   * to say may repeat a tip instead, unless they have given one a moment ago (`told`).
   */
  chat(id: string, told?: boolean): Promise<void>;
  /** Play the next tip `id` has not given yet. False when there is none. */
  tip(id: string): Promise<boolean>;
  card(card: StoryCard): Promise<void>;

  /**
   * Leave the town for a match or a minigame. Anything changed so far is announced first,
   * while the town is still the active scene. The result comes back later as an event.
   */
  startFixture(fixtureId: string): Promise<boolean>;
  startMinigame(params: MinigameParams): Promise<void>;

  /** Story XP. Never blocks the story if the award fails. */
  xp(amount: number, reason: string): void;
  /** A recruit joins: roster, XP, and the move from 'recruit' to 'team' when that makes two. */
  join(recruitId: string, xp: number): void;
  /** A teacher hands over a skill move. */
  learn(skillId: SkillId): void;
}

/** `onMutate` is called every time the director changes story state. */
export function createDirector(ctx: GameContext, onMutate: () => void = () => undefined): Director {
  const state = ctx.state;
  let dirty = false;
  const touch = (): void => {
    dirty = true;
    onMutate();
  };

  const d: Director = {
    ctx,
    state,

    step: () => readStep(state),

    setStep(step) {
      if (state.story.step !== step) {
        state.story.step = step;
        touch();
      }
    },

    setFlag(key, value) {
      if (state.story.flags?.[key] !== value) {
        setFlag(state, key, value);
        touch();
      }
    },

    clearFlag(key) {
      if (state.story.flags && key in state.story.flags) {
        clearFlag(state, key);
        touch();
      }
    },

    flush() {
      if (dirty) d.changed();
    },

    changed() {
      dirty = false;
      ctx.events.emit('story:changed', {});
    },

    async say(script, vars) {
      const lines = render(state, script, vars);
      if (lines.length === 0) return;
      try {
        await ctx.ui.dialogue(lines);
      } catch (err) {
        // A broken dialogue box must not lose the player's progress.
        console.error('[story] dialogue failed', err);
      }
    },

    async ask(script, choices, vars) {
      const decline = choices.length - 1;
      const lines = render(state, script, vars);
      try {
        const pick = await ctx.ui.dialogue(lines, choices);
        return Number.isInteger(pick) && pick >= 0 && pick < choices.length ? pick : decline;
      } catch (err) {
        console.error('[story] dialogue failed', err);
        return decline;
      }
    },

    async offer(key, full, again, choices, vars) {
      const flag = FLAG.met + key;
      const heard = flagOn(state, flag);
      const pick = await d.ask(heard && again.length > 0 ? again : full, choices, vars);
      if (!heard) d.setFlag(flag, true);
      return pick;
    },

    async chat(id, told = false) {
      const talk = smallTalk(state, id);
      if (!talk) return;
      const heard = flagStr(state, talk.flag) === talk.key;
      await d.say(heard && !told ? recall(state, id, talk.script) : talk.script);
      if (!heard) d.setFlag(talk.flag, talk.key);
    },

    async tip(id) {
      const tip = nextTip(state, id);
      if (!tip) return false;
      await d.say(tip.script);
      d.setFlag(tip.flag, tip.key);
      return true;
    },

    async card(card) {
      const vars = baseVars(state);
      try {
        await ctx.ui.card(
          fill(card.title, vars),
          card.lines.map((line) => fill(line, vars)),
          card.button,
        );
      } catch (err) {
        console.error('[story] card failed', err);
      }
    },

    startFixture(fixtureId) {
      d.flush();
      return ctx.startFixture(fixtureId);
    },

    startMinigame(params) {
      d.flush();
      return ctx.startMinigame(params);
    },

    xp(amount, reason) {
      try {
        ctx.progression.addXp(amount, reason);
      } catch (err) {
        console.error('[story] xp award failed', err);
      }
    },

    join(recruitId, xp) {
      const def = RECRUITS[recruitId];
      if (!def) return;
      const wasRecruiting = d.step() === 'recruit';
      if (!hasRecruit(state, recruitId)) ctx.progression.recruit(recruitId);
      touch();
      d.xp(xp, fill(LABELS.xp.recruit, { a: def.name }));
      // readStep moves 'recruit' on to 'team' once there are two.
      if (wasRecruiting && d.step() === 'team') {
        try {
          ctx.ui.toast(LABELS.toast.teamReady, 'good');
        } catch (err) {
          console.error('[story] toast failed', err);
        }
      }
    },

    learn(skillId) {
      if (!state.unlockedSkills.includes(skillId)) ctx.progression.unlockSkill(skillId);
      touch();
    },
  };

  return d;
}
