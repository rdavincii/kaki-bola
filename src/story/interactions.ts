/**
 * What happens when the player walks up to someone and presses the button.
 *
 * Every match and challenge is offered as a choice whose last option is "not now".
 * Starting one returns straight away; the result comes back later as an event and is
 * handled in followups.ts.
 */
import type { MinigameKind, SkillId } from '../core/contracts';
import { RECRUITS } from '../data/cast';
import { FIXTURES, PICKUP_FIXTURES } from '../data/fixtures';
import { SKILLS } from '../data/skills';
import { fill } from './cast';
import type { Director } from './director';
import { BALL_ID, skillsToLearn } from './entities';
import {
  FINAL_FIXTURE,
  LADDER,
  RECRUIT_GOALS,
  XP,
  type Rung,
} from './quests';
import { recall } from './smalltalk';
import { FLAG, RECRUITS_NEEDED, flagNum, flagOn, hasRecruit, stepIndex } from './state';
import { MAIN } from './text/main';
import { MATCH_TEXT, PICKUP, PICKUP_GAMES } from './text/matches';
import { FAVOUR, RECRUIT_TEXT } from './text/recruits';
import { PRACTICE, RAJU_MENU, SKILL_TEXT } from './text/skills';
import { LABELS } from './text/ui';

type Handler = (d: Director) => Promise<void>;

/** Fixture id of a recruit's 1v1 duel. */
export function duelFixture(recruitId: string): string {
  return `duel_${recruitId}`;
}

/* ------------------------------------------------------------------ */
/* Main line                                                           */
/* ------------------------------------------------------------------ */

/** Faris: the humiliation, small talk in between, the final, and rematches afterwards. */
const faris: Handler = async (d) => {
  const step = d.step();

  if (step === 'court') {
    await d.say(MAIN.court);
    d.setStep('raju');
    d.xp(XP.court, LABELS.xp.court);
    return;
  }

  if (step === 'final') {
    const pick = await d.offer('final', MAIN.finalOffer, MAIN.finalAgain, [
      LABELS.choice.finalGo,
      LABELS.choice.notYet,
    ]);
    if (pick !== 0) {
      await d.say(MAIN.finalLater);
      return;
    }
    await d.startFixture(FINAL_FIXTURE);
    return;
  }

  if (step === 'free') {
    const offer = flagOn(d.state, FLAG.besiBeaten) ? MAIN.rematchOfferBeaten : MAIN.rematchOffer;
    const pick = await d.ask(offer, [LABELS.choice.rematch, LABELS.choice.notNow]);
    if (pick !== 0) {
      await d.say(MAIN.rematchLater);
      return;
    }
    await d.startFixture(FINAL_FIXTURE);
    return;
  }

  await d.chat('faris');
};

/** Uncle Raju: the mentor beats of the main line, and otherwise his tips and his two skills. */
const raju: Handler = async (d) => {
  const step = d.step();

  if (step === 'raju') {
    await d.say(MAIN.mentor);
    d.setStep('recruit');
    d.xp(XP.mentor, LABELS.xp.mentor);
    return;
  }
  if (step === 'team') {
    await d.say(MAIN.team);
    d.setStep('flats');
    d.xp(XP.team, LABELS.xp.team);
    return;
  }
  if (step === 'pep') {
    await d.say(MAIN.pep);
    d.setStep('final');
    d.xp(XP.pep, LABELS.xp.pep);
    return;
  }

  // Before he has taken the player on, he only sells tea.
  if (stepIndex(step) < stepIndex('recruit')) {
    await d.chat('raju');
    return;
  }

  const open = skillsToLearn(d.state, 'raju');
  if (open.length === 0) {
    await d.chat('raju');
    return;
  }
  const choices = [
    ...open.map((id) => fill(LABELS.choice.learn, { skill: SKILLS[id].name })),
    LABELS.choice.chat,
  ];
  const told = await d.tip('raju');
  const pick = await d.ask(RAJU_MENU, choices);
  if (pick < open.length) await teach(d, open[pick]);
  else await d.chat('raju', told);
};

/** One of the three ladder opponents: small talk, then the match, then friendlies. */
function ladder(rung: Rung): Handler {
  return async (d) => {
    const text = MATCH_TEXT[rung.fixture];
    const here = stepIndex(d.step());
    const theirs = stepIndex(rung.step);

    if (here < theirs) {
      await d.chat(rung.giver);
      return;
    }
    const pick =
      here === theirs
        ? await d.offer(rung.fixture, text.offer, text.again, [text.go, LABELS.choice.notNow])
        : await d.ask(text.rematch, [LABELS.choice.rematch, LABELS.choice.notNow]);
    if (pick !== 0) {
      await d.say(text.later);
      return;
    }
    await d.startFixture(rung.fixture);
  };
}

/* ------------------------------------------------------------------ */
/* Recruits                                                            */
/* ------------------------------------------------------------------ */

/** A recruit: brush-off, then their challenge, then small talk as a teammate. */
function recruit(id: string): Handler {
  return async (d) => {
    const def = RECRUITS[id];
    const text = RECRUIT_TEXT[id];
    const open = stepIndex(d.step()) >= stepIndex('recruit');
    if (!def || !text || hasRecruit(d.state, id) || !open) {
      await d.chat(id);
      return;
    }

    if (def.challenge === 'favour') {
      await favour(d, id);
      return;
    }

    const goal = RECRUIT_GOALS[id] ?? 0;
    const pick = await d.offer(id, text.offer, text.again, [text.go, LABELS.choice.notNow], { goal });
    if (pick !== 0) {
      await d.say(text.later, { goal });
      return;
    }
    if (def.challenge === 'duel') {
      await d.startFixture(duelFixture(id));
      return;
    }
    await d.startMinigame({
      kind: def.challenge,
      goal,
      challengeId: `recruit:${id}`,
      title: text.title,
    });
  };
}

/** Danial's favour: fetch his sister's ball from beside the rival cage. */
async function favour(d: Director, id: string): Promise<void> {
  const text = RECRUIT_TEXT[id];
  const stage = flagNum(d.state, FLAG.favour);

  if (stage <= 0) {
    const pick = await d.offer(id, text.offer, text.again, [text.go, LABELS.choice.notNow]);
    if (pick !== 0) {
      await d.say(text.later);
      return;
    }
    await d.say(FAVOUR.accepted);
    d.setFlag(FLAG.favour, 1);
    return;
  }
  if (stage === 1) {
    await d.say(FAVOUR.waiting);
    return;
  }
  await d.say(text.win);
  d.join(id, XP.favour);
}

/** Aina's ball, lying beside the rival cage. */
const ball: Handler = async (d) => {
  if (flagNum(d.state, FLAG.favour) !== 1) return;
  await d.say(d.step() === 'free' ? FAVOUR.foundLate : FAVOUR.found);
  d.setFlag(FLAG.favour, 2);
};

/* ------------------------------------------------------------------ */
/* Skills and practice                                                 */
/* ------------------------------------------------------------------ */

/** A teacher and one skill: too early, the challenge, or "you already know it". */
async function teach(d: Director, id: SkillId): Promise<void> {
  const def = SKILLS[id];
  const text = SKILL_TEXT[id];
  const vars = { req: def.levelReq, goal: def.challenge.goal, skill: def.name };

  if (d.state.unlockedSkills.includes(id)) {
    await d.say(recall(d.state, def.teacherId, text.learned), vars);
    return;
  }
  if (!d.ctx.progression.canLearnSkill(id)) {
    await d.say(text.short, vars);
    return;
  }

  const pick = await d.offer(`skill_${id}`, text.offer, text.again, [text.go, LABELS.choice.notNow], vars);
  if (pick !== 0) {
    await d.say(text.later, vars);
    return;
  }
  const challenge = def.challenge;
  if (challenge.type === 'duel') {
    if (challenge.fixtureId && FIXTURES[challenge.fixtureId]) await d.startFixture(challenge.fixtureId);
    return;
  }
  await d.startMinigame({
    kind: challenge.type,
    goal: challenge.goal,
    challengeId: `skill:${id}`,
    title: text.title,
  });
}

/** Someone who teaches a single skill and has nothing else to offer but a tip. */
function teacher(id: string): Handler {
  return async (d) => {
    const told = await d.tip(id);
    const open = skillsToLearn(d.state, id)[0];
    // To someone who already knows the move, the tip was the whole conversation.
    if (told && !open) return;
    const skill = open ?? skillOf(id);
    if (skill) await teach(d, skill);
    else await d.chat(id);
  };
}

/** The first skill `teacherId` teaches, learned or not. */
function skillOf(teacherId: string): SkillId | undefined {
  return (Object.keys(SKILLS) as SkillId[]).find((id) => SKILLS[id].teacherId === teacherId);
}

/** A teacher in the park who also hosts free practice. */
function host(id: keyof typeof PRACTICE, kind: MinigameKind): Handler {
  return async (d) => {
    const text = PRACTICE[id];
    const skill = skillsToLearn(d.state, id)[0];
    const taught = (Object.keys(SKILLS) as SkillId[]).filter((s) => SKILLS[s].teacherId === id && d.state.unlockedSkills.includes(s)).pop();

    const choices: string[] = [];
    if (skill) choices.push(fill(LABELS.choice.learn, { skill: SKILLS[skill].name }));
    const free = choices.length;
    choices.push(text.free, LABELS.choice.notNow);

    await d.tip(id);
    // Once a move is taught they greet the player as a student, by the latest one.
    const pick = await d.ask(taught ? SKILL_TEXT[taught].learned : text.open, choices);
    if (skill && pick === 0) {
      await teach(d, skill);
      return;
    }
    if (pick === free) {
      await d.startMinigame({ kind, goal: null, challengeId: null, title: text.title });
    }
  };
}

/**
 * Zul, the referee: pickup games once the player has a team and the court is free. One
 * choice picks the game and starts it. The first time, a game with its own rules is
 * explained before it starts.
 */
const zul: Handler = async (d) => {
  const mates = d.state.recruits.length;
  const courtFree = stepIndex(d.step()) >= stepIndex('recruit');
  const games = PICKUP_FIXTURES.filter((id) => FIXTURES[id] && FIXTURES[id].teamSize - 1 <= mates);
  if (!courtFree || mates < RECRUITS_NEEDED || games.length === 0) {
    await d.chat('zul');
    return;
  }

  const again = PICKUP.again[d.state.stats.matches % PICKUP.again.length];
  const choices = [...games.map((id) => FIXTURES[id].title), LABELS.choice.notNow];
  const game = games[await d.offer('pickup', PICKUP.offer, again, choices)];
  const explain = PICKUP_GAMES[game]?.explain;
  let play = game !== undefined;
  if (explain && !flagOn(d.state, FLAG.met + game)) {
    play = (await d.offer(game, explain, explain, [PICKUP.go, LABELS.choice.notNow])) === 0;
  }
  if (!play) {
    await d.say(PICKUP.later);
    return;
  }
  await d.startFixture(game);
};

/* ------------------------------------------------------------------ */

const HANDLERS: Record<string, Handler> = {
  faris,
  raju,
  zul,
  yana: teacher('yana'),
  joe: host('joe', 'targets'),
  ijat: host('ijat', 'juggle'),
  [BALL_ID]: ball,
};
for (const rung of LADDER) HANDLERS[rung.giver] = ladder(rung);
for (const id of Object.keys(RECRUITS)) HANDLERS[id] = recruit(id);

/** Run the conversation for an entity. Anyone without special business just chats. */
export async function interactWith(d: Director, entityId: string): Promise<void> {
  const handler = HANDLERS[entityId];
  if (handler) await handler(d);
  else await d.chat(entityId);
}
