/**
 * Every short string the story shows outside a dialogue box: button verbs, choices,
 * objectives, story cards, toasts and XP reasons.
 */
import type { StepKey } from './flavour';

export const LABELS = {
  /** Verb on the interact button. */
  prompt: {
    talk: 'Talk',
    challenge: 'Challenge',
    play: 'Play',
    train: 'Train',
    pickUp: 'Pick up',
  },

  name: {
    /** Name plate for the player when no name was entered. */
    you: 'You',
    /** What people call the player when no name was entered. */
    fallback: 'Adik',
    /** Coach Rahim before he introduces himself. */
    stranger: 'Man with a notebook',
    /** Uncle Raju before the player has met him. */
    uncle: 'Uncle at the mamak',
    ball: "Aina's ball",
  },

  choice: {
    notNow: 'Not now',
    notYet: 'Not yet',
    finalGo: "Let's settle it",
    rematch: 'Rematch',
    chat: 'Just chatting',
    /** {skill} is the move's name. */
    learn: 'Learn the {skill}',
  },

  toast: {
    teamReady: 'You have a team! Tell Uncle Raju.',
  },

  /** Reasons shown with story XP. */
  xp: {
    court: 'Asked for a game',
    mentor: 'Met Uncle Raju',
    /** {a} is the recruit's name. */
    recruit: 'Recruited {a}',
    team: 'Built a team',
    ladder: 'Story match won',
    pep: 'Ready for the final',
    endingWin: 'Beat Geng Besi',
    endingRespect: 'Earned respect',
    besi: 'Beat Geng Besi at last',
  },

  card: {
    chapter: {
      title: 'Chapter 1',
      lines: [
        'No Team, No Game',
        'Taman Harmoni. Saturday, four o\'clock.',
        'Everybody here plays. Nobody here knows your name. Yet.',
      ],
      button: 'Jom',
    },
    endingWin: {
      title: 'Chapter 1 complete',
      lines: [
        'No team, no game. Now you have both.',
        '{team} beat Geng Besi in their own cage.',
        'Coach Rahim wants {name} at the academy trials.',
        'Chapter 2, Akademi Tunas Bintang, is coming.',
        'Until then, Taman Harmoni is yours: pickup games, recruits, skills and old footballs.',
      ],
      button: 'Keep playing',
    },
    endingRespect: {
      title: 'Chapter 1 complete',
      lines: [
        'No team, no game. Now you have both.',
        'Geng Besi kept the cage. {team} won the taman.',
        'Coach Rahim wants {name} at the academy trials.',
        'Chapter 2, Akademi Tunas Bintang, is coming.',
        'Until then, Taman Harmoni is yours: a rematch, pickup games, recruits, skills and old footballs.',
      ],
      button: 'Keep playing',
    },
  },

  /** The main-line objective for each story step. */
  objective: {
    intro: { title: 'Step outside', text: 'Mak is at the door.' },
    court: { title: 'Get a game', text: 'Head up the road to Gelanggang Taman and ask to join.' },
    raju: {
      title: 'The uncle at the mamak',
      text: 'Someone at the mamak stall, west of the court, is calling you over.',
    },
    /** {n} recruited so far, {list} who is left and where. */
    recruit: { title: 'Find a team ({n}/2)', text: 'Earn two teammates: {list}.' },
    team: { title: 'Report to Uncle Raju', text: 'You have a three. Tell Uncle Raju at the mamak stall.' },
    flats: {
      title: 'Match 1: Budak Flat',
      text: 'Talk to Amin in front of Flat Seri Bayu, north-east of the court.',
    },
    otai: { title: 'Match 2: Otai Mamak', text: 'Talk to Uncle Sami at the mamak stall.' },
    school: { title: 'Match 3: Harmoni United', text: 'Find Haziq at the school gate, in the north-west.' },
    pep: { title: 'One last glass', text: 'Uncle Raju wants a word before the final.' },
    final: {
      title: 'The Final: Geng Besi',
      text: 'Face Faris at Gelanggang Besi, under the flyover in the north-east.',
    },
    free: {
      title: 'Taman Harmoni is yours',
      text: 'Chapter 1 complete. Play pickup games, earn the rest of the team, learn skills and hunt for old footballs.',
    },
  } satisfies Record<StepKey, { title: string; text: string }>,

  /** Where each recruit is, for the "find a team" objective. */
  recruitHint: {
    adi: 'Adi (north of the court)',
    meiling: 'Mei Ling (park)',
    tembok: 'Danial (park gate)',
    kavi: 'Kavi (school field)',
  } as Record<string, string>,
};
