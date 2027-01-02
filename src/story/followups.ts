/**
 * What happens after a match or a challenge.
 *
 * 1. 'match:ended' / 'minigame:ended' arrive before the town is re-entered: the outcome
 *    is written to story.flags (record*), nothing else happens yet.
 * 2. When the town is entered, playFollowUp plays the conversation for that outcome and
 *    only then applies it (new step, recruit, skill, XP) in one go, together with
 *    clearing the pending flag. A game closed in the middle of the conversation simply
 *    plays it again next time, and nothing is ever rewarded twice.
 */
import type { MatchResult, MinigameResult, SkillId } from '../core/contracts';
import { RECRUITS } from '../data/cast';
import { PICKUP_FIXTURES } from '../data/fixtures';
import { SKILLS, SKILL_IDS } from '../data/skills';
import type { Director } from './director';
import { duelFixture } from './interactions';
import {
  FINAL_FIXTURE,
  LADDER,
  RESPECT_LOSSES,
  RESPECT_MARGIN,
  XP,
} from './quests';
import { FLAG, flagNum, flagOn, flagStr, hasRecruit } from './state';
import { MAIN } from './text/main';
import { MATCH_TEXT, PICKUP_GAMES } from './text/matches';
import { RECRUIT_TEXT } from './text/recruits';
import { SKILL_TEXT } from './text/skills';
import { LABELS } from './text/ui';

/** 'respect' = lost the final narrowly, 'grit' = lost it once too often to be ignored. */
type Outcome = 'win' | 'lose' | 'respect' | 'grit' | 'forfeit';
/** The state change a follow-up ends with. null = it was only talk. */
type Commit = (() => void) | null;

/* ------------------------------------------------------------------ */
/* Recording results                                                   */
/* ------------------------------------------------------------------ */

export function recordMatch(d: Director, result: MatchResult): void {
  let outcome: Outcome = result.won ? 'win' : result.forfeited ? 'forfeit' : 'lose';

  // The final can end the chapter on a loss, if the loss earned respect.
  if (result.fixtureId === FINAL_FIXTURE && d.step() === 'final' && outcome === 'lose') {
    const losses = flagNum(d.state, FLAG.finalLosses) + 1;
    d.setFlag(FLAG.finalLosses, losses);
    const margin = result.goalsAgainst - result.goalsFor;
    if (margin <= RESPECT_MARGIN) outcome = 'respect';
    else if (losses >= RESPECT_LOSSES) outcome = 'grit';
  }

  d.setFlag(FLAG.pending, `fixture:${result.fixtureId}:${outcome}`);
  d.clearFlag(FLAG.score);
}

export function recordMinigame(d: Director, result: MinigameResult): void {
  // Free play has nothing to follow up.
  if (!result.challengeId) return;

  const key = `mg:${result.challengeId}`;
  // Quitting from pause never passes, even with the goal reached: the pause screen says
  // the attempt will not count, and main pays no XP and keeps no record for it.
  const passed =
    !result.quit && (result.passed || (result.goal !== null && result.score >= result.goal));
  if (passed) {
    d.setFlag(FLAG.pending, `${key}:pass`);
    d.setFlag(FLAG.score, result.score);
    return;
  }
  // "Retry" can run the same challenge several times before the town is seen again:
  // a pass earlier in the run stands, and walking out says nothing about the attempt.
  if (result.quit || flagStr(d.state, FLAG.pending) === `${key}:pass`) return;
  d.setFlag(FLAG.pending, `${key}:fail`);
  d.setFlag(FLAG.score, result.score);
}

/* ------------------------------------------------------------------ */
/* Playing the follow-up                                               */
/* ------------------------------------------------------------------ */

/** Play the conversation for the pending result, if there is one, then apply it. */
export async function playFollowUp(d: Director): Promise<void> {
  const pending = flagStr(d.state, FLAG.pending);
  if (!pending) return;
  const score = flagNum(d.state, FLAG.score);

  let commit: Commit = null;
  const [kind, ...rest] = pending.split(':');
  if (kind === 'fixture' && rest.length === 2) {
    commit = await afterFixture(d, rest[0], rest[1] as Outcome);
  } else if (kind === 'mg' && rest.length === 3) {
    commit = await afterChallenge(d, rest[0], rest[1], rest[2] === 'pass', score);
  }

  // From here to the end nothing waits, so a save can never see half of it.
  d.clearFlag(FLAG.pending);
  d.clearFlag(FLAG.score);
  if (commit) commit();
  d.flush();
}

async function afterFixture(d: Director, fixtureId: string, outcome: Outcome): Promise<Commit> {
  const state = d.state;
  const won = outcome === 'win';

  /* A recruit's duel. */
  const recruitId = Object.keys(RECRUITS).find(
    (id) => RECRUITS[id].challenge === 'duel' && duelFixture(id) === fixtureId,
  );
  if (recruitId) {
    const text = RECRUIT_TEXT[recruitId];
    if (!text || hasRecruit(state, recruitId) || outcome === 'forfeit') return null;
    if (!won) {
      await d.say(text.lose);
      return null;
    }
    await d.say(text.win);
    return () => d.join(recruitId, XP.recruit);
  }

  /* A skill teacher's duel. */
  const skillId = SKILL_IDS.find((id) => SKILLS[id].challenge.fixtureId === fixtureId);
  if (skillId) return afterSkill(d, skillId, won, outcome === 'forfeit', 0);

  /* One of the three ladder matches. */
  const rung = LADDER.find((r) => r.fixture === fixtureId);
  if (rung) {
    const text = MATCH_TEXT[fixtureId];
    if (!text || outcome === 'forfeit') return null;
    if (d.step() !== rung.step) {
      await d.say(won ? text.rematchWin : text.rematchLose);
      return null;
    }
    if (!won) {
      await d.say(text.lose);
      return null;
    }
    await d.say(text.win);
    return () => {
      d.setStep(rung.next);
      d.xp(rung.xp, LABELS.xp.ladder);
    };
  }

  if (fixtureId === FINAL_FIXTURE) return afterFinal(d, outcome);

  /* One of Zul's pickup games. */
  if (PICKUP_FIXTURES.includes(fixtureId)) {
    const text = PICKUP_GAMES[fixtureId];
    if (!text || outcome === 'forfeit') return null;
    const pool = won ? text.win : text.lose;
    await d.say(pool[state.stats.matches % pool.length]);
  }
  return null;
}

/** The final against Geng Besi: the two endings, the loss, and rematches afterwards. */
async function afterFinal(d: Director, outcome: Outcome): Promise<Commit> {
  if (d.step() === 'final') {
    if (outcome === 'win' || outcome === 'respect' || outcome === 'grit') {
      const win = outcome === 'win';
      if (win) {
        await d.say(MAIN.endingWin);
      } else {
        await d.say(outcome === 'grit' ? MAIN.endingRespectGrit : MAIN.endingRespectClose);
        await d.say(MAIN.endingRespect);
      }
      await d.card(win ? LABELS.card.endingWin : LABELS.card.endingRespect);
      return () => {
        d.setFlag(FLAG.ending, win ? 'win' : 'respect');
        if (win) d.setFlag(FLAG.besiBeaten, true);
        d.setStep('free');
        d.xp(win ? XP.endingWin : XP.endingRespect, win ? LABELS.xp.endingWin : LABELS.xp.endingRespect);
      };
    }
    if (outcome === 'forfeit') await d.say(MAIN.finalForfeit);
    else await d.say(flagNum(d.state, FLAG.finalLosses) >= 2 ? MAIN.finalLoseAgain : MAIN.finalLose);
    return null;
  }

  /* A rematch, after the chapter. */
  if (outcome === 'forfeit') return null;
  if (outcome !== 'win') {
    await d.say(MAIN.rematchLose);
    return null;
  }
  if (d.step() === 'free' && !flagOn(d.state, FLAG.besiBeaten)) {
    await d.say(MAIN.rematchFirstWin);
    return () => {
      d.setFlag(FLAG.besiBeaten, true);
      d.xp(XP.besi, LABELS.xp.besi);
    };
  }
  await d.say(MAIN.rematchWin);
  return null;
}

/** A juggling or target-shooting challenge set by a recruit or a teacher. */
async function afterChallenge(
  d: Director,
  type: string,
  id: string,
  passed: boolean,
  score: number,
): Promise<Commit> {
  if (type === 'recruit') {
    const text = RECRUIT_TEXT[id];
    if (!text || !RECRUITS[id] || hasRecruit(d.state, id)) return null;
    if (!passed) {
      await d.say(text.lose, { score });
      return null;
    }
    await d.say(text.win, { score });
    return () => d.join(id, XP.recruit);
  }
  if (type === 'skill' && (SKILL_IDS as string[]).includes(id)) {
    return afterSkill(d, id as SkillId, passed, false, score);
  }
  return null;
}

async function afterSkill(
  d: Director,
  id: SkillId,
  passed: boolean,
  forfeited: boolean,
  score: number,
): Promise<Commit> {
  const text = SKILL_TEXT[id];
  if (d.state.unlockedSkills.includes(id) || forfeited) return null;
  const vars = { score, goal: SKILLS[id].challenge.goal, req: SKILLS[id].levelReq, skill: SKILLS[id].name };
  if (!passed) {
    await d.say(text.fail, vars);
    return null;
  }
  await d.say(text.pass, vars);
  return () => d.learn(id);
}
