/**
 * KAKI BOLA — character bible. Owned by the Technical Director. READ-ONLY.
 *
 * Names, looks and stats of every named character. The Narrative department
 * writes their dialogue; it may add extra flavour characters inside src/story.
 */
import type {
  Accessory,
  Attributes,
  Build,
  CharacterLook,
  HairStyle,
  Outfit,
  Position,
  SkillId,
} from '../core/contracts';

/* Creator palettes (also used by the UI character creator). */
export const SKIN_TONES = [0xf3cfa5, 0xdba670, 0xb97d48, 0x8f5a30, 0x5f3b20];
export const HAIR_COLORS = [0x1c1c22, 0x3b2416, 0x7a4a21, 0xd9d9d9, 0xc0392b, 0xe2b13c];
export const KIT_COLORS = [0xe23d28, 0xffc21a, 0x2fa866, 0x3aa7e0, 0x7d4fd1, 0xf57c1f, 0xf5f5f5, 0x26263a];
export const HAIR_STYLES: HairStyle[] = ['short', 'fade', 'spiky', 'curly', 'long', 'bald'];

export function attrs(
  pace: number,
  shooting: number,
  passing: number,
  dribbling: number,
  defending: number,
  stamina: number,
): Attributes {
  return { pace, shooting, passing, dribbling, defending, stamina };
}

function look(
  skinTone: number,
  hairStyle: HairStyle,
  hairColor: number,
  kitColor: number,
  shortsColor: number,
  extra: { outfit?: Outfit; accessory?: Accessory; build?: Build; scale?: number } = {},
): CharacterLook {
  return {
    skinTone,
    hairStyle,
    hairColor,
    kitColor,
    shortsColor,
    outfit: extra.outfit ?? 'kit',
    accessory: extra.accessory ?? 'none',
    build: extra.build ?? 'normal',
    scale: extra.scale ?? 1,
  };
}

const [SKIN_LIGHT, SKIN_TAN, SKIN_BROWN, SKIN_DARK, SKIN_DEEP] = SKIN_TONES;
const [HAIR_BLACK, HAIR_DARK, HAIR_BROWN, HAIR_GREY, HAIR_RED, HAIR_BLEACH] = HAIR_COLORS;

export interface CastMember {
  id: string;
  name: string;
  look: CharacterLook;
  /** One line for writers and for the squad screen. */
  bio: string;
}

export type RecruitChallenge = 'duel' | 'juggle' | 'favour' | 'targets';

export interface RecruitDef extends CastMember {
  nickname: string;
  position: Position;
  /** Attributes when the user is level 1. */
  attributes: Attributes;
  skills: SkillId[];
  /** How the user earns this teammate. */
  challenge: RecruitChallenge;
}

/** The four teammates the user can recruit in the hometown. */
export const RECRUITS: Record<string, RecruitDef> = {
  adi: {
    id: 'adi',
    name: 'Adi',
    nickname: 'Kilat',
    position: 'striker',
    attributes: attrs(60, 46, 36, 50, 26, 44),
    skills: ['stepover'],
    challenge: 'duel',
    look: look(SKIN_TAN, 'spiky', HAIR_BLACK, 0xffc21a, 0x26263a, { build: 'slim' }),
    bio: 'Fastest legs in Taman Harmoni and he will tell you so. Cocky, loyal once you beat him.',
  },
  meiling: {
    id: 'meiling',
    name: 'Mei Ling',
    nickname: 'Maestro',
    position: 'playmaker',
    attributes: attrs(42, 40, 62, 52, 38, 46),
    skills: [],
    challenge: 'juggle',
    look: look(SKIN_LIGHT, 'long', HAIR_BLACK, 0x7d4fd1, 0xf5f5f5, { build: 'slim', accessory: 'headband' }),
    bio: 'Calm, sharp, sees the pass before anyone moves. Respects touch, not talk.',
  },
  tembok: {
    id: 'tembok',
    name: 'Danial',
    nickname: 'Tembok',
    position: 'defender',
    attributes: attrs(38, 32, 44, 34, 64, 54),
    skills: [],
    challenge: 'favour',
    look: look(SKIN_BROWN, 'fade', HAIR_BLACK, 0x2fa866, 0x26263a, { build: 'stocky', scale: 1.06 }),
    bio: 'Big, gentle, impossible to get past. Looks after his little sister before anything else.',
  },
  kavi: {
    id: 'kavi',
    name: 'Kavi',
    nickname: 'Meriam',
    position: 'striker',
    attributes: attrs(36, 64, 44, 40, 34, 40),
    skills: ['powershot'],
    challenge: 'targets',
    look: look(SKIN_DARK, 'curly', HAIR_BLACK, 0xf57c1f, 0xf5f5f5, { accessory: 'glasses' }),
    bio: 'Slow over ten metres, deadly from twenty. Calls his right foot "the cannon". A physics nerd.',
  },
};

export const RECRUIT_IDS = Object.keys(RECRUITS);

/** Named characters who are not recruitable. */
export const CAST: Record<string, CastMember> = {
  mak: {
    id: 'mak',
    name: 'Mak',
    look: look(SKIN_TAN, 'long', HAIR_DARK, 0x3aa7e0, 0x7d4fd1, { outfit: 'elder', scale: 0.95 }),
    bio: 'The player\'s mother. Warm, practical. "Balik sebelum Maghrib."',
  },
  raju: {
    id: 'raju',
    name: 'Uncle Raju',
    look: look(SKIN_DARK, 'short', HAIR_GREY, 0xf5f5f5, 0x26263a, { outfit: 'casual', build: 'stocky' }),
    bio: 'Runs the mamak stall. Ex state winger whose knee ended it early. The mentor. Dry humour, teh tarik metaphors.',
  },
  yana: {
    id: 'yana',
    name: 'Kak Yana',
    look: look(SKIN_TAN, 'long', HAIR_RED, 0xe23d28, 0x26263a, { accessory: 'headband', build: 'slim' }),
    bio: 'Futsal league player who trains at the flats. Teaches the roulette. Blunt, fair.',
  },
  joe: {
    id: 'joe',
    name: 'Abang Joe',
    look: look(SKIN_BROWN, 'short', HAIR_BLACK, 0x3aa7e0, 0x26263a, { outfit: 'casual', accessory: 'cap', build: 'stocky' }),
    bio: 'Motorbike mechanic who smashes balls at the park wall after work. Teaches the power shot.',
  },
  ijat: {
    id: 'ijat',
    name: 'Ijat',
    look: look(SKIN_TAN, 'curly', HAIR_BLEACH, 0xf5f5f5, 0xe23d28, { scale: 0.86, build: 'slim' }),
    bio: 'Twelve-year-old freestyler with a phone full of trick videos. Teaches the rainbow flick.',
  },
  faris: {
    id: 'faris',
    name: 'Faris',
    look: look(SKIN_TAN, 'fade', HAIR_BLEACH, 0x26263a, 0x26263a, { accessory: 'headband' }),
    bio: 'Captain of Geng Besi, the rival crew. Gifted, arrogant, secretly afraid of being ordinary.',
  },
  keong: {
    id: 'keong',
    name: 'Ah Keong',
    look: look(SKIN_LIGHT, 'spiky', HAIR_BLACK, 0x26263a, 0x26263a, { build: 'stocky' }),
    bio: 'Geng Besi enforcer. Few words, hard tackles.',
  },
  jet: {
    id: 'jet',
    name: 'Jet',
    look: look(SKIN_DEEP, 'short', HAIR_BLACK, 0x26263a, 0x26263a, { build: 'slim' }),
    bio: 'Geng Besi playmaker. Laughs at everything, passes like a knife.',
  },
  amin: {
    id: 'amin',
    name: 'Amin',
    look: look(SKIN_TAN, 'short', HAIR_BLACK, 0x3aa7e0, 0xf5f5f5, { scale: 0.88 }),
    bio: 'Captain of Budak Flat, the kids from Flat Seri Bayu. All heart, no plan.',
  },
  siva: {
    id: 'siva',
    name: 'Siva',
    look: look(SKIN_DARK, 'curly', HAIR_BLACK, 0x3aa7e0, 0xf5f5f5, { scale: 0.86, build: 'slim' }),
    bio: 'Budak Flat. Runs everywhere, all the time.',
  },
  chong: {
    id: 'chong',
    name: 'Chong',
    look: look(SKIN_LIGHT, 'fade', HAIR_BLACK, 0x3aa7e0, 0xf5f5f5, { scale: 0.9, build: 'stocky' }),
    bio: 'Budak Flat. Stands near goal and eats keropok.',
  },
  lim: {
    id: 'lim',
    name: 'Uncle Lim',
    look: look(SKIN_LIGHT, 'bald', HAIR_GREY, 0xf5f5f5, 0x26263a, { build: 'stocky', accessory: 'glasses' }),
    bio: 'Otai Mamak. Has not run since 1998, has not misplaced a pass either.',
  },
  din: {
    id: 'din',
    name: 'Pak Din',
    look: look(SKIN_TAN, 'short', HAIR_GREY, 0xf5f5f5, 0x26263a, { accessory: 'songkok' }),
    bio: 'Otai Mamak. Retired postman with a sneaky left foot.',
  },
  sami: {
    id: 'sami',
    name: 'Uncle Sami',
    look: look(SKIN_DEEP, 'fade', HAIR_GREY, 0xf5f5f5, 0x26263a, { build: 'stocky' }),
    bio: 'Otai Mamak. Uncle Raju\'s old strike partner. Still shoots on sight.',
  },
  haziq: {
    id: 'haziq',
    name: 'Haziq',
    look: look(SKIN_TAN, 'fade', HAIR_BLACK, 0x2fa866, 0xf5f5f5, {}),
    bio: 'Captain of Harmoni United, the school first team. Disciplined, polite, ruthless.',
  },
  darren: {
    id: 'darren',
    name: 'Darren',
    look: look(SKIN_LIGHT, 'short', HAIR_BROWN, 0x2fa866, 0xf5f5f5, { build: 'slim' }),
    bio: 'Harmoni United winger. Trains twice a day.',
  },
  prakash: {
    id: 'prakash',
    name: 'Prakash',
    look: look(SKIN_DARK, 'short', HAIR_BLACK, 0x2fa866, 0xf5f5f5, { build: 'stocky', scale: 1.05 }),
    bio: 'Harmoni United centre-back. School shot-put champion.',
  },
  rahim: {
    id: 'rahim',
    name: 'Coach Rahim',
    look: look(SKIN_BROWN, 'short', HAIR_DARK, 0x26263a, 0x26263a, { outfit: 'coach', accessory: 'cap' }),
    bio: 'Scout for Akademi Tunas Bintang. Says little, writes everything down.',
  },
};

export const ACADEMY_NAME = 'Akademi Tunas Bintang';
export const RIVAL_CREW_NAME = 'Geng Besi';
