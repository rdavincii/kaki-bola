/**
 * The skill teachers (src/data/skills.ts says who teaches what, at which level,
 * and which challenge they set).
 *
 * short    the player's level is too low: say the level they need ({req}, {level})
 * offer    the pitch, ends on a choice: `go` or "Not now" ({goal} is the score needed)
 * again    the short pitch, every time after the first (a refusal, or a retry)
 * later    the player said not now
 * pass     challenge beaten: teach the move
 * fail     challenge failed ({score}): always leave the door open
 * learned  afterwards. Uncle Raju says it once, as small talk. Kak Yana says it whenever
 *          she is asked, in turn with her tips (tips.ts). Abang Joe and Ijat use it as their greeting, and it then ends
 *          on the practice choice, so it should invite another go.
 */
import type { SkillId } from '../../core/contracts';
import type { Script } from './types';

export interface SkillText {
  short: Script;
  offer: Script;
  again: Script;
  go: string;
  later: Script;
  pass: Script;
  fail: Script;
  learned: Script;
  /** Title shown on the minigame screen. */
  title: string;
}

export const SKILL_TEXT: Record<SkillId, SkillText> = {
  /* Uncle Raju: the trick that sold every full-back in the state. */
  stepover: {
    title: "Uncle Raju's test: know the ball",
    short: [['raju', "Step-over? You can't fake what you can't feel yet. Level {req}, then we talk."]],
    offer: [
      ['raju', 'The step-over. I sold that trick to every full-back in the state, and they all bought it.'],
      ['raju', 'First, show me {goal} juggles. The foot that lies must know the ball.'],
    ],
    again: [['raju', '{goal} juggles, adik. Then the step-over is yours.']],
    go: 'Count them, Uncle',
    later: [['raju', 'No rush. The trick is thirty years old. It can wait one more day.']],
    pass: [
      ['raju', 'Good. Now: foot goes around the ball, shoulder drops, and you leave the other way.'],
      ['raju', "The lie is in the shoulder. That's the step-over: thirty years old and still fresh, like my roti."],
    ],
    fail: [['raju', '{score}. The ball is not hot, adik, you can keep it longer. {goal}, then I teach.']],
    learned: [['raju', 'Remember, the lie is in the shoulder. The feet are only the decoration.']],
  },

  /* Kak Yana: blunt, fair. You learn the roulette by having it done to you. */
  roulette: {
    title: 'Kak Yana vs You',
    short: [['yana', "Roulette? At level {level}? You'd get dizzy and fall over. Level {req}. Then come."]],
    offer: [
      ['yana', "I don't teach for free and I don't teach in a classroom."],
      ['yana', 'One-on-one, rooftop cage, first to three. Beat me and the roulette is yours.'],
      ['yana', "You'll learn it the honest way. By watching me do it to you."],
    ],
    again: [['yana', 'Again? Rooftop cage, first to three. Watch my standing foot this time.']],
    go: 'Rooftop. Now.',
    later: [['yana', "Fine. I'm here most evenings. The cage doesn't book itself."]],
    pass: [
      ['yana', 'Hm. You watched my hips, not the ball. Most people never work that out.'],
      ['yana', "Drag it back, spin over it, come out the other side. You've earned the roulette."],
    ],
    fail: [
      ['yana', 'Three. You bit on every spin.'],
      ['yana', "That's not an insult, it's a lesson. Watch my standing foot next time."],
    ],
    learned: [['yana', 'Still spinning? Good. Come try futsal league one day. We need people who can turn.']],
  },

  /* Abang Joe: the mechanic at the park wall. */
  powershot: {
    title: "Abang Joe's wall: aim first",
    short: [['joe', 'Power shot? Your legs are still 70cc, adik. Come back at level {req}.']],
    offer: [
      ['joe', 'Power is nothing without aim. A motor with no steering is just a loud accident.'],
      ['joe', '{goal} points on the wall. Then I show you how to put your whole body through the ball.'],
    ],
    again: [['joe', '{goal} points on the wall, then the power shot. Ready?']],
    go: 'Start the engine',
    later: [['joe', "No problem. The wall's not going anywhere. I've tried."]],
    pass: [
      ['joe', 'There. Laces, lock the ankle, land on your kicking foot. Like kick-starting an old Honda.'],
      ['joe', "The power shot is yours. Don't aim at windows, I speak from experience."],
    ],
    fail: [['joe', "{score}. Engine's fine, steering's off. {goal} points, then we talk."]],
    learned: [['joe', 'Heard your power shot from my workshop, nice sound. The wall is free if you want a go.']],
  },

  /* Ijat: twelve, freestyler, films everything. */
  nutmeg: {
    title: "Ijat's video: through the legs",
    short: [
      ['ijat', "The nutmeg is level {req} stuff. You're level {level}, I checked."],
      ['ijat', "Play a bit more, I'll be here. I'm always here, ask my mother."],
    ],
    offer: [
      ['ijat', 'Nutmeg. Ball through their legs, you go round, everybody screams.'],
      ['ijat', 'Show me {goal} juggles so I know your feet listen to you. Then I teach.'],
    ],
    again: [['ijat', '{goal} juggles, then the nutmeg. Recording in three, two...']],
    go: 'Film this',
    later: [['ijat', "Okay. I'll practise my commentary."]],
    pass: [
      ['ijat', 'Okay, secret: wait until they come to you. Legs open, small poke, then RUN.'],
      ['ijat', "Nutmeg unlocked! Don't do it to the uncles at the mamak, I'm banned till Thursday."],
    ],
    fail: [['ijat', '{score}. The ball is round, not angry. {goal} and we film.']],
    learned: [['ijat', "Somebody's cousin saw your nutmeg, that's basically fame. Wanna film another?"]],
  },

  rainbow: {
    title: "Ijat's video: keep it up",
    short: [
      ['ijat', "Rainbow flick? That's level {req} stuff, and you're level {level}."],
      ['ijat', "Come back when you've grown a bit. ...Says the twelve-year-old."],
    ],
    offer: [
      ['ijat', 'You want the rainbow flick. Heel it up, over their head, they cry, I post it.'],
      ['ijat', "But first, {goal} juggles. If you can't keep it up, you can't flick it up."],
    ],
    again: [['ijat', "{goal} juggles, then the rainbow flick. Camera's rolling."]],
    go: 'Film this',
    later: [['ijat', "Okay. I've got battery till Maghrib."]],
    pass: [
      ['ijat', 'OKAY OKAY OKAY. Now roll it up your heel, flick, and run under it. Like this. See? Easy.'],
      ['ijat', "You got it! Rainbow flick unlocked, and I'm tagging you."],
    ],
    fail: [['ijat', '{score}. Not bad for an old person. {goal}, then we talk.']],
    learned: [['ijat', 'Your rainbow flick video has forty-one likes, thirty of them me. Wanna film another?']],
  },

  /* Uncle Raju again: the shot that took him to the state team. */
  curveshot: {
    title: "Uncle Raju's test: hit what you see",
    short: [['raju', 'The curve shot is the last thing I have left to teach. Level {req}. Patience, like good tea.']],
    offer: [
      ['raju', 'This one took me to the state team. Bend it round the last man, into the far corner.'],
      ['raju', '{goal} on the targets first. You must hit what you see before you can hit what you cannot.'],
    ],
    again: [['raju', '{goal} on the targets, adik. Then the curve shot is yours.']],
    go: "I'm ready, Uncle",
    later: [['raju', 'It waited thirty years for a student. It can wait for you to finish your tea.']],
    pass: [
      ['raju', '{score}. Hah. I was older than you before I managed that.'],
      ['raju', 'Inside of the boot, strike it off-centre, and let it come home.'],
      ['raju', "That shot was mine. Now it's yours, so look after it."],
    ],
    fail: [['raju', '{score}. Almost. That is also how I describe my knee, adik. {goal}, then I teach.']],
    learned: [['raju', 'When you bend one in, think of number eleven. That is my whole pension.']],
  },
};

/** Uncle Raju, when there is no main-line business: ends on a choice of what to learn. */
export const RAJU_MENU: Script = [['raju', 'Teh tarik, or football? I pull both.']];

/**
 * Free practice in the park. Ijat films juggling; Abang Joe shares his wall.
 * `open` ends on a choice: learn their skill (until it is learned), practise, or not now.
 */
export const PRACTICE = {
  ijat: {
    open: [['ijat', 'Wanna see a video? No wait, we MAKE one: you juggle, I film.']],
    free: 'Free juggling',
    title: 'Free juggling',
  },
  joe: {
    open: [['joe', 'Eight hours fixing other people\'s motors, then I come here and hit the wall. Want a go?']],
    free: 'Target practice',
    title: 'Target practice',
  },
} satisfies Record<string, { open: Script; free: string; title: string }>;
