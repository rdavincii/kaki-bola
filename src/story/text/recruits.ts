/**
 * The four recruits. Each is earned through the challenge named in RECRUITS (src/data/cast.ts).
 *
 * brush   before Uncle Raju has sent the player to find a team
 * offer   the pitch, ends on a choice: `go` or "Not now"
 * again   the short pitch, every time after the first (a refusal, or a retry after losing)
 * later   the player said not now
 * win     the challenge is beaten and they join
 * lose    the challenge was failed: always leave the door open
 */
import type { Script } from './types';

export interface RecruitText {
  brush: Script;
  offer: Script;
  again: Script;
  /** Button label that starts the challenge. */
  go: string;
  later: Script;
  win: Script;
  lose: Script;
  /** Title shown on the minigame screen. */
  title: string;
}

export const RECRUIT_TEXT: Record<string, RecruitText> = {
  /* Adi "Kilat": a 1v1 duel, first to three. */
  adi: {
    title: 'Adi Kilat: first to three',
    brush: [
      ['adi', "Don't look at me. I'm waiting for someone fast enough to be worth my time."],
      ['adi', '...Still waiting.'],
    ],
    offer: [
      ['adi', 'I know you. The whole taman is talking about you, weh.'],
      ['you', "I'm building a team. Uncle Raju says you're fast."],
      ['adi', "Fast? I'm Adi Kilat. I outran the ice cream motor. Twice. In slippers."],
      ['adi', "I don't do teams. Teams slow me down."],
      ['adi', "But beat me one-on-one, first to three, and I'll carry your water bottle all season."],
    ],
    again: [['adi', 'Back for more? First to three, and try to keep up this time.']],
    go: "Let's go, Kilat",
    later: [['adi', 'Smart. Stretch first. Maybe for a year.']],
    win: [
      ['adi', 'Okay. Okay! Nobody saw that, right?'],
      ['adi', "...Fine, a deal is a deal. But forget the water bottle, I'm your striker."],
      ['adi', 'Next big game, give me the ball and get out of the way.'],
    ],
    lose: [
      ['adi', 'Three! Too easy. Did you see me? I barely saw me.'],
      ['adi', "Not bad! Come again and I'll go slower. Joking, I won't."],
    ],
  },

  /* Mei Ling "Maestro": juggling. She respects touch, not talk. */
  meiling: {
    title: "Mei Ling's test: keep it up",
    brush: [['meiling', 'Forty-one, forty-two... You nearly made me lose count. Nearly.']],
    offer: [
      ['meiling', "You're watching my feet, not my face. Good. Feet don't lie."],
      ['you', 'I need a playmaker. Uncle Raju sent me.'],
      ['meiling', 'Everyone needs a playmaker. Mostly they want someone to pass to them and clap.'],
      ['meiling', 'Show me your touch first. {goal} juggles, no drops.'],
      ['meiling', 'Talk is cheap. The ball is honest.'],
    ],
    again: [['meiling', '{goal} juggles, no drops. Whenever you are ready.']],
    go: 'Watch this',
    later: [['meiling', 'Take your time. The ball will still be honest tomorrow.']],
    win: [
      ['meiling', '{score} touches. Soft feet. You listen to the ball.'],
      ['meiling', "I'm in. I'll find the pass. You just be where the pass is going."],
    ],
    lose: [
      ['meiling', "{score}. You're kicking it. Don't kick it."],
      ['meiling', "Catch it with your foot, like an egg. Again when you're ready."],
    ],
  },

  /* Danial "Tembok": a favour. His little sister's ball is lost near the rival cage. */
  tembok: {
    title: "Aina's ball",
    brush: [['tembok', "Sorry, can't talk, I'm counting my sister. One. Okay, still one."]],
    offer: [
      ['tembok', "Oh. Hello. Am I in your way? People say I'm always in the way."],
      ['you', "That's exactly what I need. A defender. Join my team?"],
      ['tembok', "I'd like that. But I can't leave Aina, and Aina won't leave without her ball."],
      ['aina', 'It rolled away by the big bridge. Where the scary boys play in the cage.'],
      ['tembok', "Gelanggang Besi, up north past the flats. If I go she's alone, and if she goes... no."],
    ],
    again: [['tembok', 'Changed your mind? Her ball is still up by the steel cage, past the flats.']],
    go: "I'll get her ball",
    later: [['tembok', "No problem. We'll be here. She isn't moving, so I'm not moving."]],
    win: [
      ['aina', 'MY TIGER BALL!'],
      ['tembok', "You walked past Geng Besi for a little girl's ball. You didn't have to."],
      ['tembok', 'Nobody gets past me. From today, nobody gets past me for you.'],
      ['aina', "Abang Danial is the wall. I'm the coach."],
    ],
    /* A favour cannot be failed. Kept so every recruit has the same shape. */
    lose: [],
  },

  /* Kavi "Meriam": target shooting. Physics nerd with a cannon for a right foot. */
  kavi: {
    title: "Kavi's range test",
    brush: [['kavi', "Careful. You're standing in my firing line. Statistically, that's a mistake."]],
    offer: [
      ['kavi', 'Force equals mass times acceleration. My right foot has both, so I call it the cannon.'],
      ['you', "I'm putting a team together. I need someone who can finish."],
      ['kavi', "A team means running. I've done the maths on running, and I'm against it."],
      ['kavi', "But I respect accuracy. Score {goal} on the targets and I'll accept you have a brain in your boots."],
    ],
    again: [['kavi', 'Round two? The number is still {goal}. Numbers do not negotiate.']],
    go: 'Set them up',
    later: [['kavi', "Fine. The targets aren't going anywhere, and neither am I. See above, regarding running."]],
    win: [
      ['kavi', "{score} points. I checked it twice. The data doesn't lie."],
      ['kavi', "I'm in. You do the running, I do the physics. From twenty metres, I don't miss."],
    ],
    lose: [
      ['kavi', '{score}. Your angle is off. Plant your foot beside the ball and look at the target.'],
      ['kavi', 'Try again. Science is just failing, with notes.'],
    ],
  },
};

/** Danial's favour, beat by beat. */
export const FAVOUR = {
  /** The player agreed to look for the ball. */
  accepted: [
    ['tembok', "Really? It's pink. There's a cat drawn on it. She drew the cat."],
    ['aina', "It's a TIGER."],
  ],
  /** Talking to Danial again before the ball is found. */
  waiting: [
    ['tembok', 'Any luck? By the flyover, near the steel cage. Pink. Cat on it.'],
    ['aina', 'TIGER.'],
  ],
  /** Picking the ball up beside the rival cage, before the final. */
  found: [
    ['you', 'Pink ball. One... tiger. Found it.'],
    ['jet', 'Hahaha! Faris, look! The wall kid collects toys now!'],
    ['faris', 'Let it go, Jet. Fetching balls is a good job for someone with no game.'],
  ],
  /** Picking it up after the chapter has ended. */
  foundLate: [
    ['you', 'Pink ball. One... tiger. Found it.'],
    ['jet', 'Hahaha! Eh, that was here the whole time? We thought it was a cat.'],
  ],
} satisfies Record<string, Script>;
