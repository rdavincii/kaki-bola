/** Save state: defaults, load and save on the device. */
import type { GameState } from './contracts';

const SAVE_KEY = 'kakibola.save.v1';
export const STATE_VERSION = 1;

export function defaultState(): GameState {
  return {
    version: STATE_VERSION,
    profile: null,
    teamName: 'Budak Taman',
    level: 1,
    xp: 0,
    attributePoints: 0,
    attributes: { pace: 40, shooting: 40, passing: 40, dribbling: 40, defending: 40, stamina: 40 },
    unlockedSkills: [],
    equippedSkill: null,
    recruits: [],
    lineup: [],
    story: { chapter: 1, step: 'intro', flags: {} },
    collectibles: [],
    records: { bestJuggle: 0, bestTargets: 0 },
    stats: { matches: 0, wins: 0, goals: 0, assists: 0 },
    completedFixtures: [],
    roamPos: null,
    settings: { sfx: true, quality: 'high', controlMode: 'player' },
  };
}

/** Returns null when there is no usable save. */
export function loadState(): GameState | null {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<GameState>;
    if (!parsed || parsed.version !== STATE_VERSION || !parsed.profile) return null;
    // Merge over defaults so a save from an older build still has every field.
    const base = defaultState();
    return {
      ...base,
      ...parsed,
      story: { ...base.story, ...parsed.story, flags: { ...(parsed.story?.flags ?? {}) } },
      records: { ...base.records, ...parsed.records },
      stats: { ...base.stats, ...parsed.stats },
      settings: { ...base.settings, ...parsed.settings },
      attributes: { ...base.attributes, ...parsed.attributes },
    };
  } catch (err) {
    console.warn('[save] could not read the save', err);
    return null;
  }
}

export function saveState(state: GameState): void {
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(state));
  } catch (err) {
    console.warn('[save] could not write the save', err);
  }
}

/** Reset `state` in place to a fresh career, keeping the settings. */
export function resetState(state: GameState): void {
  const settings = state.settings;
  const fresh = defaultState();
  for (const key of Object.keys(state) as (keyof GameState)[]) delete state[key];
  Object.assign(state, fresh, { settings });
}
