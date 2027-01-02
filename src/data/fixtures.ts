/**
 * KAKI BOLA — match fixtures. Owned by the Technical Director. READ-ONLY.
 *
 * Start one with ctx.startFixture(id). Attribute guide: the user starts near 40
 * on average and ends the chapter near 58.
 */
import type { Attributes, FixtureDef, Position, SkillId, TeamMember } from '../core/contracts';
import { CAST, RECRUITS, attrs } from './cast';

function member(
  id: string,
  position: Position,
  attributes: Attributes,
  skills: SkillId[] = [],
): TeamMember {
  const who = CAST[id] ?? RECRUITS[id];
  return { id, name: who.name, look: who.look, position, attributes, isPlayer: false, skills };
}

export const FIXTURES: Record<string, FixtureDef> = {
  /* ---------------- Recruit and teacher duels (1v1) ---------------- */
  duel_adi: {
    id: 'duel_adi',
    title: 'Adi vs You',
    subtitle: '1v1 · first to 3',
    kind: 'duel',
    venue: 'kampungCourt',
    sky: 'day',
    teamSize: 1,
    opponent: {
      name: 'Adi',
      color: 0xffc21a,
      // Easier to rob and to beat than the Adi who joins the team.
      members: [member('adi', 'striker', { ...RECRUITS.adi.attributes, dribbling: 34, defending: 18 }, ['stepover'])],
    },
    // The first match most players meet, so Adi goes easy on them. Measured with a clumsy
    // beginner on the stick, not with an AI: scripts/match/beginner.ts.
    difficulty: 0,
    ease: 0.85,
    targetGoals: 3,
    timeLimit: 150,
    xpWin: 90,
    xpLose: 30,
  },
  duel_yana: {
    id: 'duel_yana',
    title: 'Kak Yana vs You',
    subtitle: '1v1 · first to 3',
    kind: 'duel',
    venue: 'rooftopCage',
    sky: 'evening',
    teamSize: 1,
    opponent: {
      name: 'Kak Yana',
      color: 0xe23d28,
      members: [member('yana', 'playmaker', attrs(52, 50, 56, 60, 48, 52), ['roulette'])],
    },
    difficulty: 0.5,
    targetGoals: 3,
    timeLimit: 150,
    xpWin: 130,
    xpLose: 40,
  },

  /* ---------------- Story matches (3v3) ---------------- */
  match_flats: {
    id: 'match_flats',
    title: 'Budak Flat',
    subtitle: 'Rooftop cage · Flat Seri Bayu',
    kind: 'story',
    venue: 'rooftopCage',
    sky: 'day',
    teamSize: 3,
    opponent: {
      name: 'Budak Flat',
      color: 0x3aa7e0,
      members: [
        member('amin', 'striker', attrs(40, 36, 32, 36, 28, 40)),
        member('siva', 'playmaker', attrs(44, 28, 34, 34, 30, 46)),
        member('chong', 'defender', attrs(28, 30, 32, 26, 40, 30)),
      ],
    },
    difficulty: 0.2,
    targetGoals: 5,
    timeLimit: 240,
    xpWin: 140,
    xpLose: 50,
  },
  match_otai: {
    id: 'match_otai',
    title: 'Otai Mamak',
    subtitle: 'Gelanggang Taman',
    kind: 'story',
    venue: 'kampungCourt',
    sky: 'day',
    teamSize: 3,
    opponent: {
      name: 'Otai Mamak',
      color: 0xf5f5f5,
      members: [
        member('sami', 'striker', attrs(30, 58, 46, 42, 34, 28)),
        member('lim', 'playmaker', attrs(26, 44, 66, 48, 40, 26)),
        member('din', 'defender', attrs(32, 40, 52, 40, 52, 30)),
      ],
    },
    difficulty: 0.42,
    targetGoals: 5,
    timeLimit: 240,
    xpWin: 200,
    xpLose: 70,
  },
  match_school: {
    id: 'match_school',
    title: 'Harmoni United',
    subtitle: 'Padang SK Taman Harmoni',
    kind: 'story',
    venue: 'schoolField',
    sky: 'day',
    teamSize: 3,
    opponent: {
      name: 'Harmoni United',
      color: 0x2fa866,
      members: [
        member('darren', 'striker', attrs(58, 52, 46, 52, 38, 54)),
        member('haziq', 'playmaker', attrs(50, 50, 58, 52, 48, 54)),
        member('prakash', 'defender', attrs(44, 40, 46, 38, 62, 56)),
      ],
    },
    difficulty: 0.62,
    targetGoals: 5,
    timeLimit: 240,
    xpWin: 280,
    xpLose: 90,
  },
  match_final: {
    id: 'match_final',
    title: 'Geng Besi',
    subtitle: 'The Final · Gelanggang Besi',
    kind: 'story',
    venue: 'rivalTurf',
    sky: 'evening',
    teamSize: 3,
    opponent: {
      name: 'Geng Besi',
      color: 0x26263a,
      members: [
        member('faris', 'striker', attrs(64, 66, 54, 66, 40, 58), ['stepover', 'powershot']),
        member('jet', 'playmaker', attrs(56, 52, 66, 58, 46, 56), ['roulette']),
        member('keong', 'defender', attrs(50, 44, 50, 42, 68, 60)),
      ],
    },
    difficulty: 0.82,
    targetGoals: 5,
    timeLimit: 240,
    xpWin: 420,
    xpLose: 120,
  },

  /* ---------------- Play for fun ---------------- */
  pickup: {
    id: 'pickup',
    title: 'Pickup Game',
    subtitle: 'Gelanggang Taman · just for fun',
    kind: 'pickup',
    venue: 'kampungCourt',
    sky: 'evening',
    teamSize: 3,
    /* Main scales these attributes and the difficulty with the user's level. */
    opponent: {
      name: 'Budak Taman Sebelah',
      color: 0xf57c1f,
      members: [
        member('siva', 'striker', attrs(40, 38, 34, 38, 28, 40)),
        member('amin', 'playmaker', attrs(38, 34, 40, 36, 32, 40)),
        member('chong', 'defender', attrs(32, 30, 34, 28, 42, 36)),
      ],
    },
    difficulty: 0.3,
    targetGoals: 5,
    timeLimit: 180,
    xpWin: 70,
    xpLose: 25,
  },
  pickup_panna: {
    id: 'pickup_panna',
    title: 'Panna Rules',
    subtitle: 'Gelanggang Taman · 2v2',
    kind: 'pickup',
    rules: 'panna',
    venue: 'kampungCourt',
    sky: 'evening',
    teamSize: 2,
    opponent: {
      name: 'Budak Panna',
      color: 0x7a3fb0,
      members: [
        member('siva', 'striker', attrs(40, 36, 32, 44, 28, 40), ['stepover', 'nutmeg']),
        member('amin', 'playmaker', attrs(38, 34, 38, 42, 32, 40), ['roulette']),
      ],
    },
    difficulty: 0.3,
    targetGoals: 15,
    timeLimit: 180,
    xpWin: 80,
    xpLose: 30,
  },
  pickup_lastman: {
    id: 'pickup_lastman',
    title: 'Last Man Standing',
    subtitle: 'Gelanggang Taman · score and walk off',
    kind: 'pickup',
    rules: 'lastman',
    venue: 'kampungCourt',
    sky: 'evening',
    teamSize: 3,
    opponent: {
      name: 'Budak Taman Sebelah',
      color: 0xf57c1f,
      members: [
        member('siva', 'striker', attrs(40, 38, 34, 38, 28, 40)),
        member('amin', 'playmaker', attrs(38, 34, 40, 36, 32, 40)),
        member('chong', 'defender', attrs(32, 30, 34, 28, 42, 36)),
      ],
    },
    difficulty: 0.3,
    targetGoals: 3,
    timeLimit: 240,
    xpWin: 80,
    xpLose: 30,
  },
};

/** The games Zul runs on the town court, the ordinary one first. */
export const PICKUP_FIXTURES = ['pickup', 'pickup_panna', 'pickup_lastman'];

/** The four story matches, in order. */
export const STORY_MATCH_ORDER = ['match_flats', 'match_otai', 'match_school', 'match_final'];
