/**
 * Small talk: which flavour line a character has right now, and whether the player
 * has heard it yet (an unheard line shows a talk marker over the character).
 */
import type { GameState } from '../core/contracts';
import { RECRUITS } from '../data/cast';
import { SKILLS, SKILL_IDS } from '../data/skills';
import { FLAG, STEPS, flagNum, flagStr, hasRecruit, readStep, stepIndex, type Step } from './state';
import { AINA, CREW, FLAVOUR, type ByStep } from './text/flavour';
import { RECRUIT_TEXT } from './text/recruits';
import { SKILL_TEXT } from './text/skills';
import { TIPS, type Tip } from './text/tips';
import type { Script } from './text/types';

export interface SmallTalk {
  /** The flag in story.flags that remembers this line was heard. */
  flag: string;
  /** The value that flag takes once it has been. */
  key: string;
  script: Script;
}

const line = (id: string, key: string, script: Script): SmallTalk => ({ flag: FLAG.heard + id, key, script });

/** The line for `step`, or for the nearest earlier step that has one. */
function byStep(id: string, table: ByStep | undefined, step: Step, prefix: string): SmallTalk | null {
  if (!table) return null;
  for (let i = stepIndex(step); i >= 0; i--) {
    const script = table[STEPS[i]];
    if (script && script.length > 0) return line(id, prefix + STEPS[i], script);
  }
  return null;
}

/** A teacher's word about a move the player has learned from them. Said once per move. */
function afterLesson(state: GameState, id: string): SmallTalk | null {
  for (const skill of SKILL_IDS) {
    if (SKILLS[skill].teacherId !== id || !state.unlockedSkills.includes(skill)) continue;
    const flag = `${FLAG.heard}${id}_${skill}`;
    const script = SKILL_TEXT[skill].learned;
    if (script.length > 0 && flagStr(state, flag) !== 'yes') return { flag, key: 'yes', script };
  }
  return null;
}

/** The tips `id` can give at this point of the story, heard or not. */
function tipsOf(state: GameState, id: string): readonly Tip[] {
  const now = stepIndex(readStep(state));
  return (TIPS[id] ?? []).filter((tip) => stepIndex(tip.from) <= now);
}

/** The next tip `id` has not given yet. Each is given once. */
export function nextTip(state: GameState, id: string): SmallTalk | null {
  for (const tip of tipsOf(state, id)) {
    const flag = `${FLAG.heard}${id}_tip_${tip.key}`;
    if (flagStr(state, flag) !== 'yes') return { flag, key: 'yes', script: tip.script };
  }
  return null;
}

/** For someone with nothing new to say: `usual` or one of their tips, in turn, one per match played. */
export function recall(state: GameState, id: string, usual: Script): Script {
  const tips = tipsOf(state, id);
  const turn = state.stats.matches % (tips.length + 1);
  return turn === 0 ? usual : tips[turn - 1].script;
}

/** What `id` says when the player just talks to them. null when they have nothing to say. */
export function smallTalk(state: GameState, id: string): SmallTalk | null {
  const step = readStep(state);

  if (RECRUITS[id]) {
    if (hasRecruit(state, id)) return byStep(id, CREW[id], step, 'crew_');
    const brush = RECRUIT_TEXT[id]?.brush;
    return brush && brush.length > 0 ? line(id, 'brush', brush) : null;
  }

  if (id === 'aina') {
    if (hasRecruit(state, 'tembok')) return byStep(id, AINA.coach, step, 'coach_') ?? line(id, 'before', AINA.before);
    const favour = flagNum(state, FLAG.favour);
    if (favour === 1) return line(id, 'search', AINA.search);
    if (favour >= 2) return line(id, 'found', AINA.found);
    return line(id, 'before', AINA.before);
  }

  // Only for teachers who also make small talk (Uncle Raju). The others say it in their own menu.
  const table = FLAVOUR[id];
  if (!table) return nextTip(state, id);
  const lesson = afterLesson(state, id);
  if (lesson) return lesson;
  const flavour = byStep(id, table, step, '');
  if (flavour && flagStr(state, flavour.flag) !== flavour.key) return flavour;
  return nextTip(state, id) ?? flavour;
}

/** True when `id` has a line the player has not heard yet. */
export function hasNews(state: GameState, id: string): boolean {
  const talk = smallTalk(state, id);
  return talk !== null && flagStr(state, talk.flag) !== talk.key;
}
