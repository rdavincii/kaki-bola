/**
 * Who is speaking. Resolves the speaker ids used in the text files to a display name and
 * a look, fills the {tokens}, and adds the flavour characters the Narrative department
 * invented beyond the character bible (src/data/cast.ts).
 */
import type { CharacterLook, DialogueLine, GameState } from '../core/contracts';
import { profileToLook } from '../core/contracts';
import { CAST, RECRUITS, type CastMember } from '../data/cast';
import { MATE } from './text/matches';
import type { Script } from './text/types';
import { LABELS } from './text/ui';

/** Characters that exist only in the story. Same shape as the bible. */
export const EXTRAS: Record<string, CastMember> = {
  zul: {
    id: 'zul',
    name: 'Zul',
    look: {
      skinTone: 0xb97d48,
      hairStyle: 'short',
      hairColor: 0x1c1c22,
      // Referee yellow-green: must not read as Geng Besi's black kit.
      kitColor: 0xd7f03a,
      shortsColor: 0x26263a,
      outfit: 'kit',
      accessory: 'cap',
      build: 'slim',
      scale: 0.8,
    },
    bio: 'Ten years old, self-appointed referee of Gelanggang Taman. Takes the whistle very seriously. Runs the pickup games.',
  },
  aina: {
    id: 'aina',
    name: 'Aina',
    look: {
      skinTone: 0xb97d48,
      hairStyle: 'long',
      hairColor: 0x1c1c22,
      kitColor: 0xf28fb5,
      shortsColor: 0xf5f5f5,
      outfit: 'casual',
      accessory: 'none',
      build: 'slim',
      scale: 0.68,
    },
    bio: "Danial's six-year-old sister. Owns a pink ball with a tiger on it. Coach of the team, by her own appointment.",
  },
  kiah: {
    id: 'kiah',
    name: 'Makcik Kiah',
    look: {
      skinTone: 0xdba670,
      hairStyle: 'long',
      hairColor: 0xd9d9d9,
      kitColor: 0x2fa866,
      shortsColor: 0xf57c1f,
      outfit: 'elder',
      accessory: 'glasses',
      build: 'stocky',
      scale: 0.93,
    },
    bio: 'The neighbour across the road. Knows everything in Taman Harmoni, sometimes before it happens.',
  },
};

/** Speaker ids that show another name on the plate until the player knows better. */
const ALIASES: Record<string, { of: string; name: string }> = {
  stranger: { of: 'rahim', name: LABELS.name.stranger },
  uncle: { of: 'raju', name: LABELS.name.uncle },
};

export interface Person {
  name: string;
  look: CharacterLook;
}

/** A named character from the bible or the extras. */
export function castMember(id: string): CastMember | null {
  return CAST[id] ?? RECRUITS[id] ?? EXTRAS[id] ?? null;
}

/** What people call the player. */
export function playerName(state: GameState): string {
  const name = state.profile?.name?.trim();
  return name ? name : LABELS.name.fallback;
}

/** Name and look for a speaker id. null when the id is unknown. */
export function person(state: GameState, id: string): Person | null {
  if (id === 'you') {
    const name = state.profile?.name?.trim();
    return {
      name: name ? name : LABELS.name.you,
      look: state.profile ? profileToLook(state.profile) : CAST.mak.look,
    };
  }
  const alias = ALIASES[id];
  if (alias) {
    const real = castMember(alias.of);
    return real ? { name: alias.name, look: real.look } : null;
  }
  const who = castMember(id);
  return who ? { name: who.name, look: who.look } : null;
}

/** The teammate who speaks the ['@mate', key] lines: the first starter, else the first recruit. */
export function mateId(state: GameState): string | null {
  for (const id of state.lineup) if (RECRUITS[id] && state.recruits.includes(id)) return id;
  for (const id of state.recruits) if (RECRUITS[id]) return id;
  return null;
}

export type Vars = Record<string, string | number>;

/** Replace {tokens}. Unknown tokens are left as written so a typo is easy to spot. */
export function fill(text: string, vars: Vars): string {
  return text.replace(/\{(\w+)\}/g, (whole, key: string) => (key in vars ? String(vars[key]) : whole));
}

/** Tokens every line may use. */
export function baseVars(state: GameState): Vars {
  const [a, b] = state.recruits.filter((id) => RECRUITS[id]).map((id) => RECRUITS[id].name);
  return {
    name: playerName(state),
    team: state.teamName,
    level: state.level,
    a: a ?? '',
    b: b ?? '',
  };
}

/** Turn a script from the text files into boxes for ctx.ui.dialogue. */
export function render(state: GameState, script: Script, extra: Vars = {}): DialogueLine[] {
  const vars = { ...baseVars(state), ...extra };
  const out: DialogueLine[] = [];
  for (const [who, text] of script) {
    if (who === '@mate') {
      const mate = mateId(state);
      const lines = mate ? MATE[text]?.[mate] : undefined;
      // A list of lines is used in turn, one per match played.
      const line = typeof lines === 'string' ? lines : lines?.[state.stats.matches % lines.length];
      if (!mate || !line) continue;
      out.push({ speaker: RECRUITS[mate].name, text: fill(line, vars), look: RECRUITS[mate].look });
      continue;
    }
    if (who === '') {
      out.push({ speaker: '', text: fill(text, vars) });
      continue;
    }
    const p = person(state, who);
    out.push({ speaker: p ? p.name : who, text: fill(text, vars), look: p?.look });
  }
  return out;
}
